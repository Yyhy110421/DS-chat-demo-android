import { en } from '../src/i18n/en.ts'
import { zh } from '../src/i18n/zh.ts'
import { toSessionFile } from '../src/services/chat/history/toArchive.ts'
import { toLocalSession } from '../src/services/chat/history/toLocal.ts'
import { restoreOriginalMessages } from '../src/services/chat/branches.ts'
// scripts/test-workflows.ps1 bundles this fixture in a new browser profile. No external API calls.
import { createRoot } from 'react-dom/client'
import * as chat from '../src/services/chat/store.ts'
import * as db from '../src/services/chat/db.ts'
import * as draft from '../src/services/chat/drafts.ts'
import { getVisibleMessages } from '../src/services/chat/branches.ts'
import { exportHistory, importHistory, inspectHistoryImport } from '../src/services/chat/backup.ts'
import { searchHistory } from '../src/services/chat/historySearch.ts'
import { setApiKey, setPinnedSessions, useSettings } from '../src/services/settings.ts'
import { useUploads } from '../src/services/attachments.ts'
import { saveBlob } from '../src/utils/saveBlob.ts'
import { ImagePreview } from '../src/components/base/ImagePreview.tsx'
import { useVoiceInput } from '../src/components/chatInput/useVoiceInput.ts'
import { useToast } from '../src/components/base/toastState.ts'
import { useReadAloud, toggleReadAloud } from '../src/services/speech/readAloud.ts'
import { ContextCompressBar } from '../src/components/session/ContextCompressBar.tsx'
import { useNativeBack } from '../src/app/nativeBack.ts'
import { streamMessage } from '../src/services/api/client.ts'
const log = document.querySelector('#result')
let passed = 0
function check(value, name) {
  if (!value) throw new Error(name)
  passed++
  log.textContent += ' ' + name
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 20))
async function wait(until, name) {
  for (let i = 0; i < 350; i++) {
    if (await until()) return
    await tick()
  }
  throw Error('timeout ' + name)
}
async function failureOf(run) {
  try {
    await run()
  } catch (error) {
    return error
  }
  throw Error('missing rejection')
}
const state = chat.useChatStore.getState
const current = (id) => state().sessionCache[id]
const path = (id) => getVisibleMessages(current(id))
const finishReply = async (id) => {
  await wait(() => !state().streaming[id], 'reply')
  const last = path(id).at(-1)
  if (last.status !== 'done') throw Error('unexpected status: ' + JSON.stringify(last))
}
const apiKey = 'test-only-synthetic-secret'
const requests = []
let uploads = 0
const events = (complete = true) =>
  new Response(
    [
      { type: 'message_start', message: { id: 'mock-id' } },
      {
        type: 'content_block_start',
        index: 0,
        content_block: { type: 'text', text: '回答内容 独特关键词' },
      },
      { type: 'message_delta', delta: { stop_reason: 'end_turn' } },
      ...(complete ? [{ type: 'message_stop' }] : []),
    ]
      .map((e) => 'data: ' + JSON.stringify(e) + '\n\n')
      .join(''),
    { headers: { 'Content-Type': 'text/event-stream' } }
  )
const mockFetch = async (url, init) => {
  if (url.endsWith('/files')) return Response.json({ id: 'upload-' + ++uploads })
  if (url.endsWith('/messages')) {
    requests.push(JSON.parse(init.body))
    return events()
  }
  throw Error('unexpected request ' + url)
}
function testImage(color) {
  const canvas = document.createElement('canvas')
  canvas.width = 4
  canvas.height = 4
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = color
  ctx.fillRect(0, 0, 4, 4)
  const bytes = Uint8Array.from(atob(canvas.toDataURL().split(',')[1]), (c) => c.charCodeAt(0))
  return new File([bytes], color + '.png', { type: 'image/png' })
}
async function attach(key, file) {
  const error = draft.addDraftFiles(key, [file], apiKey)
  if (error) throw Error(error.key)
  const { id } = draft.getDraft(key).attachments.at(-1)
  await wait(() => useUploads.getState().tasks[id]?.status === 'done', 'file upload')
  return id
}
async function search(term) {
  const hits = []
  await searchHistory(state().sessions, term, {
    signal: new AbortController().signal,
    getCachedSession: current,
    isStreaming: (id) => Boolean(state().streaming[id]),
    onMatch: (m) => hits.push(m),
  })
  return hits
}
async function archive() {
  const { blob, name } = await exportHistory()
  if (!name.startsWith('chat-DS-') || !name.endsWith('.zip')) throw Error('archive filename')
  return new File([blob], name, { type: 'application/zip' })
}
async function history() {
  log.textContent += ' boot'
  check(en.appName === 'chat-DS' && zh.appName === 'chat-DS', 'brand-locales')
  await chat.initChat()
  log.textContent += ' ready'
  if (state().sessions.length || useSettings.getState().apiKey)
    throw Error('requires fresh profile')
  setApiKey(apiKey)
  const original = testImage('red'),
    replacement = testImage('blue')
  const red = await attach(null, original)
  check(chat.sendMessage(null), 'image-send')
  const a = state().activeId
  await finishReply(a)
  const [first, reply] = path(a)
  const edit = draft.startEditDraft(first)
  draft.removeDraftAttachment(edit, red)
  check(!chat.editMessage(a, first.id, edit), 'empty-blocked')
  const blue = await attach(edit, replacement)
  check(chat.editMessage(a, first.id, edit), 'image-edit')
  await finishReply(a)
  const second = path(a)[0]
  check(
    second.files[0].id === blue &&
      first.files[0].id === red &&
      requests.length === 2 &&
      JSON.stringify(requests[1].messages).includes('upload-2') &&
      !JSON.stringify(requests[1].messages).includes('upload-1'),
    'independent-branches'
  )
  chat.selectMessageVersion(a, first.id)
  check(path(a)[1].id === reply.id && path(a)[0].files[0].id === red, 'original')
  chat.selectMessageVersion(a, second.id)
  chat.regenerateReply(a)
  await finishReply(a)
  check(current(a).messages.length === 5 && path(a).length === 2, 'regenerate')
  draft.setDraftText(a, '再问一句')
  check(chat.sendMessage(a), 'followup')
  await finishReply(a)
  check(
    requests.at(-1).messages.filter((m) => m.role !== 'latest_reminder').length === 3,
    'context'
  )
  chat.renameSession(a, '标题测试')
  check(
    (await search('标题测试'))[0]?.id === a &&
      (await search('独特关键词'))[0]?.excerpt.includes('独特关键词'),
    'search'
  )

  const b = crypto.randomUUID()
  const u = {
    id: 'pending',
    role: 'user',
    content: '导入时还没有回答',
    files: [],
    createdAt: Date.now(),
  }
  const session = {
    id: b,
    title: '孤立提问',
    createdAt: u.createdAt,
    updatedAt: u.createdAt,
    messages: [u],
  }
  await db.saveSession(session)
  chat.useChatStore.setState((s) => ({
    sessions: [
      { id: b, title: session.title, createdAt: u.createdAt, updatedAt: u.createdAt },
      ...s.sessions,
    ],
  }))
  setPinnedSessions([a, b])
  const file = await archive()
  check(
    (await inspectHistoryImport(file, new AbortController().signal)) === 0 &&
      !(await file.text()).includes(apiKey),
    'archive'
  )
  setPinnedSessions([])
  useUploads.setState({ tasks: { [red]: { status: 'done', serverId: 'stale' } } })
  check((await importHistory(file)) === 2, 'restore')
  check(
    useSettings.getState().pinnedSessionIds.join() === [a, b].join() &&
      !useUploads.getState().tasks[red],
    'pins-and-task-reset'
  )
  const restored = await db.loadSession(a)
  const selected = getVisibleMessages(restored)
  check(
    selected.length === 4 && selected[0].files[0].id === blue && restored.messages.length === 7,
    'branch-restored'
  )
  const bytes = async (blob) => Array.from(new Uint8Array(await blob.arrayBuffer())).join(',')
  check(
    (await bytes(await db.loadFile(blue))) === (await bytes(replacement)) &&
      (await bytes(await db.loadFile(red))) === (await bytes(original)),
    'original-bytes'
  )
  await failureOf(() => importHistory(new File(['broken'], 'broken.zip')))
  check(
    state().sessions.length === 2 && (await db.loadSession(a)).messages.length === 7,
    'bad-archive-rollback'
  )
  chat.selectSession(b)
  await wait(() => current(b), 'open')
  draft.setDraftText(b, '恢复后继续提问')
  check(chat.sendMessage(b), 'resume-question')
  await finishReply(b)
  check(current(b).messages.length === 3 && path(b).length === 2, 'no-double-user')
  const source = current(b)
  const [unanswered, question, reply2] = source.messages
  const damaged = {
    ...source,
    rootMessageId: unanswered.id,
    messages: [
      { ...unanswered, selectedChildId: question.id },
      { ...question, parentId: unanswered.id },
      reply2,
    ],
  }
  const restoredLocal = restoreOriginalMessages(damaged)
  check(
    restoredLocal.messages.length === 3 &&
      restoredLocal.messages[1].parentId === null &&
      getVisibleMessages(restoredLocal)[0].id === question.id &&
      getVisibleMessages(restoredLocal).length === 2,
    'repair-local'
  )
  const exported = toSessionFile(damaged, () => null)
  check(exported.messages[1].parent_id === null, 'repair-export')
  exported.messages[1].parent_id = exported.messages[0].id
  const recovery = toLocalSession(exported)
  check(
    recovery.recoveredQuestions &&
      recovery.session.messages.length === 3 &&
      getVisibleMessages(recovery.session)[0].content === question.content,
    'repair-legacy-zip'
  )
  exported.messages[1].parent_id = 999
  check(Boolean(await failureOf(() => toLocalSession(exported))), 'reject-missing-parent')
  const reexport = await archive()
  check(
    (await importHistory(reexport)) === 2 && (await db.loadSession(b)).messages.length === 3,
    'second-restore'
  )
  check(
    (await chat.removeSessions([b, a])).length === 0 &&
      !(await db.loadSessionSummaries()).length &&
      !useSettings.getState().pinnedSessionIds.length &&
      !(await db.loadFile(blue)),
    'multi-delete'
  )
}

let voice
const transcripts = []
function Voice() {
  voice = useVoiceInput((value) => transcripts.push(value))
  return <button onClick={() => void voice.toggle()}>{voice.status}</button>
}
async function media(root) {
  let processor
  let permission,
    stopped = 0,
    requested = 0,
    wav
  const stream = {
    getTracks: () => [
      {
        stop() {
          stopped++
        },
      },
    ],
  }
  const node = () => ({ connect() {}, disconnect() {} })
  let played = false
  window.AudioContext = class {
    currentTime = 0
    state = 'running'
    createMediaStreamSource = node
    createAnalyser = node
    createScriptProcessor() {
      processor = node()
      return processor
    }
    close() {
      return Promise.resolve()
    }
    createBuffer() {
      return { duration: 0.1, copyToChannel() {} }
    }
    createBufferSource() {
      return {
        ...node(),
        start() {
          played = true
          this.onended()
        },
      }
    }
  }
  Object.defineProperty(navigator, 'mediaDevices', {
    value: {
      getUserMedia() {
        requested++
        return new Promise((resolve, reject) => {
          permission = { resolve, reject }
        })
      },
    },
  })
  window.fetch = async (url, init) => {
    if (!url.endsWith('/asr')) throw Error('wrong audio endpoint')
    wav = init.body.get('file')
    return Response.json({ text: '  语音测试  ' })
  }
  const click = () => document.querySelector('#root button').click()
  root.render(<Voice />)
  await wait(() => voice, 'voice')
  check(requested === 0 && voice.available, 'no-auto-mic')
  click()
  await wait(() => voice.status === 'requesting', 'permission')
  permission.reject(new DOMException('Denied', 'NotAllowedError'))
  await wait(() => voice.status === 'idle', 'denial')
  check(
    requested === 1 && useToast.getState().message.key === 'voiceInputPermissionDenied',
    'denied'
  )
  click()
  await wait(() => voice.status === 'requesting', 'request2')
  window.DSNative = {}
  permission.reject(new DOMException('Denied', 'NotAllowedError'))
  await wait(() => voice.status === 'idle', 'android denial')
  check(useToast.getState().message.key === 'voiceInputAndroidDenied', 'android-denied')
  delete window.DSNative
  click()
  await wait(() => voice.status === 'requesting', 'request3')
  click()
  await wait(() => voice.status === 'idle', 'cancel request')
  permission.resolve(stream)
  await wait(() => stopped === 1, 'late permission release')
  check(!wav && !transcripts.length, 'cancelled-request')
  const record = async () => {
    click()
    await wait(() => voice.status === 'requesting', 'request')
    permission.resolve(stream)
    await wait(() => voice.status === 'recording', 'record')
    await tick()
    processor.onaudioprocess({ inputBuffer: { getChannelData: () => new Float32Array(4096) } })
  }
  await record()
  window.dispatchEvent(new Event('ds-app-hidden'))
  await wait(() => voice.status === 'idle', 'background')
  check(stopped === 2 && !wav && !transcripts.length, 'background-stop')
  await record()
  click()
  await wait(() => voice.status === 'idle', 'asr')
  check(
    wav?.size === 44 + 4096 * 2 &&
      wav.type === 'audio/wav' &&
      (await wav.slice(0, 4).text()) === 'RIFF' &&
      transcripts.join() === '语音测试' &&
      stopped === 3,
    'wav-asr'
  )
  let answer
  window.fetch = async () =>
    new Promise((resolve) => {
      answer = resolve
    })
  await record()
  click()
  await wait(() => voice.status === 'transcribing', 'pending asr')
  root.render(<div id="nextChat" />)
  await wait(() => document.querySelector('#nextChat'), 'switch chat')
  await tick()
  answer(Response.json({ text: '切换会话后的迟到识别' }))
  await tick()
  check(transcripts.length === 1 && stopped === 4, 'no-late-text')
  let audioError
  window.fetch = async () =>
    new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array(100))
          setTimeout(() => controller.close(), 80)
        },
      })
    )
  toggleReadAloud('test', '测试', (e) => (audioError = e))
  await wait(() => useReadAloud.getState().status === 'idle', 'tts idle')
  check(played && !audioError, 'slow-tts-end')
}
async function files(root) {
  let parts = [],
    finished = false,
    cancelled = false
  const native = (window.DSNative = {
    ensureDownloadAccess() {
      return true
    },
    beginSave() {
      parts = []
      finished = false
      return 'ok'
    },
    appendSave(data) {
      parts.push(atob(data))
      return 'ok'
    },
    finishSave() {
      finished = true
      return 'ok'
    },
    cancelSave() {
      cancelled = true
    },
  })
  check(
    (await saveBlob(new Blob([new Uint8Array(600000)]), 'test.zip')) === 'native' &&
      finished &&
      parts.length === 4 &&
      parts.join('').length === 600000,
    'chunked-download'
  )
  const file = testImage('green')
  const url = URL.createObjectURL(file)
  let closed = 0,
    under = 0
  function Dialog() {
    useNativeBack(true, 20, () => under++)
    return <ImagePreview url={url} name={file.name} source={file} onClose={() => closed++} />
  }
  root.render(<Dialog />)
  await wait(() => document.querySelector('[role=dialog] button'), 'image preview')
  finished = false
  document.querySelector('[role=dialog] button').click()
  await wait(() => finished, 'image save')
  check(parts.join('').length === file.size, 'save-original')
  await tick()
  const back = () => !window.dispatchEvent(new Event('ds-native-back', { cancelable: true }))
  check(back() && closed === 1 && under === 0, 'top-layer-back')
  URL.revokeObjectURL(url)
  native.appendSave = () => 'failed'
  await failureOf(() => saveBlob(file, file.name))
  check(cancelled && !finished, 'failed-download-cleanup')
  native.ensureDownloadAccess = () => {
    setTimeout(
      () => window.dispatchEvent(new CustomEvent('ds-download-access', { detail: false })),
      10
    )
    return false
  }
  cancelled = false
  await failureOf(() => saveBlob(file, file.name))
  check(!cancelled && !finished, 'denied-write')
  delete window.DSNative
}

async function longChat(root) {
  const messages = []
  for (let i = 1; i <= 1980; i++)
    messages.push(
      { id: 'u' + i, role: 'user', files: [], content: '测试#' + i, createdAt: i },
      {
        id: 'a' + i,
        role: 'assistant',
        status: 'done',
        stopReason: 'end_turn',
        createdAt: i,
        blocks: [{ type: 'text', text: '回答#' + i + '文'.repeat(500) }],
      }
    )
  const session = { id: 'demo', messages, title: 'mock', createdAt: 1, updatedAt: 1 }
  root.render(<ContextCompressBar session={session} streaming={false} />)
  await wait(() => document.querySelector('#root button'), 'long chat')
  document.querySelector('#root button').click()
  const rows = () => [...document.querySelectorAll('input[name=compress-point]')]
  await wait(() => rows().length, 'range picker')
  check(rows().length <= 64, 'virtual-1980')
  const list = rows()[0].closest('label').parentElement.parentElement
  const find = (n) =>
    rows().find((el) => el.closest('label').textContent.startsWith('第' + n + '轮'))
  list.scrollTop = list.scrollHeight
  list.dispatchEvent(new Event('scroll'))
  await wait(() => find(1), 'oldest')
  find(1).click()
  await wait(() => find(1)?.checked, 'pick first')
  check(list.clientHeight > 0 && list.scrollTop > 0 && find(1).checked, 'oldest-round')
  list.scrollTop = 0
  list.dispatchEvent(new Event('scroll'))
  await wait(() => find(1980), 'newest')
  find(1980).click()
  await wait(() => find(1980)?.checked, 'pick newest')
  check(!window.dispatchEvent(new Event('ds-native-back', { cancelable: true })), 'close-range')
  await wait(() => !document.querySelector('[role=dialog]'), 'close')
  await tick()
  check(window.dispatchEvent(new Event('ds-native-back', { cancelable: true })), 'return-to-system')
}
async function interruptions() {
  const controller = new AbortController()
  const consume = async (signal) => {
    for await (const event of streamMessage(apiKey, { messages: [] }, signal)) {
      if (event.type === 'message_stop') throw Error('unexpected completion')
    }
  }
  window.fetch = async () => events(false)
  const interrupted = await failureOf(() => consume(controller.signal))
  check(interrupted.localMessage?.key === 'replyInterrupted', 'truncated-stream')
  let cancelCount = 0
  window.fetch = async () =>
    new Response(
      new ReadableStream({
        cancel() {
          cancelCount++
        },
      }),
      { headers: { 'Content-Type': 'text/event-stream' } }
    )
  const running = failureOf(() => consume(controller.signal))
  await tick()
  controller.abort()
  check((await running).name === 'AbortError' && cancelCount === 1, 'user-stop')
  const timer = window.setTimeout
  try {
    window.setTimeout = (fn, ms, ...args) => timer(fn, ms === 120000 ? 50 : ms, ...args)
    const timeout = await failureOf(() => consume(new AbortController().signal))
    check(timeout.localMessage?.key === 'replyTimeout' && cancelCount === 2, 'stalled-stream')
  } finally {
    window.setTimeout = timer
  }
}
async function run() {
  if (!window.testProfile || location.protocol !== 'file:')
    throw Error('Run using test-workflows.ps1')
  window.fetch = mockFetch
  await history()
  const root = createRoot(document.querySelector('#root'))
  await media(root)
  await files(root)
  await longChat(root)
  root.unmount()
  await interruptions()
  log.textContent = 'PASS ' + passed + ' ' + log.textContent
}
run().catch((error) => {
  log.textContent = 'FAIL ' + error.message + ' ' + log.textContent
  console.error(error)
})
