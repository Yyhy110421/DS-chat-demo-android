import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
const bundled = await build({
  stdin: {
    contents: `
    export * from './src/services/chat/store.ts'
    export * from './src/services/chat/reply.ts'
    export * from './src/services/chat/compress.ts'
    export * from './src/services/settings.ts'
    export * from './src/services/chat/compressionMemory.ts'
    export * from './src/services/chat/memoryResponse.ts'
  `,
    resolveDir: process.cwd(),
  },
  bundle: true,
  write: false,
  platform: 'node',
  format: 'cjs',
  define: { __API_ORIGIN__: '"https://mock.invalid"' },
  plugins: [
    {
      name: 'mock-storage',
      setup(b) {
        b.onLoad({ filter: /[\\/]chat[\\/]db\.ts$/ }, async (args) => ({
          loader: 'ts',
          contents: (await (await import('node:fs/promises')).readFile(args.path, 'utf8')).replace(
            'export const saveSession =',
            'export const saveSession = (session) => globalThis.saveSession(session)\nconst originalSave ='
          ),
        }))
      },
    },
  ],
})
const mod = { exports: {} }
new Function('module', 'require', bundled.outputFiles[0].text)(mod, createRequire(import.meta.url))
const api = mod.exports
api.setApiKey('test-key')
function session(size = 99, n = 20, width = 840) {
  const messages = []
  for (let i = 1; i <= size * n; i++) {
    messages.push(
      { id: 'u' + i, role: 'user', files: [], content: '测试问题#' + i, createdAt: i },
      {
        id: 'a' + i,
        role: 'assistant',
        status: 'done',
        stopReason: 'end_turn',
        createdAt: i,
        blocks: [{ type: 'text', text: '回答#' + i + '\n' + '字'.repeat(width) }],
      }
    )
  }
  return { id: 'demo', messages, title: 'mock', createdAt: 1, updatedAt: 1 }
}
const events = (text, reason = 'end_turn', complete = true) =>
  new Response(
    [
      { type: 'message_start', message: { id: 'test-request-id' } },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text } },
      { type: 'message_delta', delta: { stop_reason: reason } },
      ...(complete ? [{ type: 'message_stop' }] : []),
    ]
      .map((e) => 'data: ' + JSON.stringify(e) + '\n\n')
      .join(''),
    { headers: { 'Content-Type': 'text/event-stream' } }
  )
const load = (s) => api.useChatStore.setState({ activeId: s.id, sessionCache: { demo: s } })
const current = () => api.useChatStore.getState().sessionCache.demo
const run = (progress, note) =>
  api.compressSessionNow('demo', current().messages.at(-1).id, progress, note)
const facts = (ongoing = '继续', profile = '用户', preferences = '中文') =>
  JSON.stringify({ profile, preferences, ongoing })
const context = () => api.getHistoryContext(current().messages, current().contextCheckpoints)
let saves
test.beforeEach(() => {
  saves = 0
  globalThis.saveSession = async () => {
    saves++
  }
  globalThis.fetch = async () => events(facts())
})

test('99 个批次只需 99 次提取。无单独的例子请求，也不反复发送旧记忆', async () => {
  load(session())
  const calls = []
  globalThis.fetch = async (_, init) => {
    const req = JSON.parse(init.body)
    calls.push(req)
    return events(facts('已经提取的事实' + calls.length))
  }
  const result = await run()
  assert.equal(result.ok, true)
  assert.equal(calls.length, 99)
  assert.equal(saves, 99)
  assert.equal(context().covered, 1980)
  assert.equal(current().contextCheckpoints.length, 1)
  for (const req of calls) {
    assert.equal(req.safety_check.level, 'high')
    assert.doesNotMatch(JSON.stringify(req.messages), /已经提取的事实/)
    for (const msg of req.messages) if (msg.role === 'user') assert.ok(msg.content.length <= 9000)
  }
  assert.match(result.summary, /已经提取的事实1\n/)
  assert.match(result.summary, /已经提取的事实99/)
  assert.equal(result.summary.split('助手原文摘录：').length - 1, 5)
  for (const i of [1978, 1979, 1980]) assert.ok(result.summary.includes('### 第 ' + i + ' 轮'))
})

test('首批 HTTP 522 自动恢复。第 21 批拒答后保存剩余 78 批，重载后只提取缺口', async () => {
  const sizes = [10, ...Array(8).fill(20), ...Array(11).fill(19), 20, ...Array(78).fill(20)]
  const s = session(
    1,
    sizes.reduce((a, b) => a + b, 0)
  )
  let k = 0
  for (const count of sizes)
    for (let j = 0; j < count; j++) {
      s.messages[2 * k + 1].blocks[0].text =
        '答复' + (k + 1) + '文'.repeat(Math.floor(17100 / count))
      k++
    }
  load(s)
  const plan = api.planCompressionBatches(context().rounds, 0, k)
  assert.equal(plan.length, 99)
  assert.deepEqual([plan[20].fromRound, plan[20].toRound], [380, 399])
  let calls = 0
  globalThis.fetch = async () => {
    calls++
    if (calls === 1) return new Response('timeout', { status: 522 })
    if (calls === 22) return events('不应保存的文本', 'refusal')
    return events(facts('事实#' + (calls - 1)))
  }
  const failed = await run()
  assert.equal(failed.ok, false)
  assert.equal(failed.failure.reason, 'refusal')
  assert.equal(calls, 100)
  assert.equal(current().compressionDrafts.length, 78)
  assert.equal(context().covered, 379)
  assert.equal(current().compressionIssue.batchIndex, 21)
  assert.doesNotMatch(JSON.stringify(current()), /不应保存的文本/)
  const messages = api.toRequestMessages(context())
  assert.ok(messages.some((m) => m.content === '测试问题#380'))
  assert.ok(messages.some((m) => m.content === '测试问题#' + k))
  assert.ok(!messages.some((m) => m.content === '测试问题#379'))
  load(structuredClone(current()))
  globalThis.fetch = async (_, init) => {
    calls++
    const body = JSON.stringify(JSON.parse(init.body).messages)
    assert.match(body, /测试问题#380/)
    assert.doesNotMatch(body, /测试问题#400/)
    return events(facts('事实#21'))
  }
  const result = await run()
  assert.equal(result.ok, true)
  assert.equal(calls, 101)
  assert.equal(context().covered, k)
  assert.equal(current().compressionDrafts.length, 0)
  assert.equal(current().compressionIssue, undefined)
  assert.match(result.summary, /事实#20\n事实#21\n事实#22/)
  assert.match(result.summary, /事实#99/)
})

test('超长单轮每段单独保存，停止后续压不重复已完成的段', async () => {
  load(session(1, 1, 42000))
  let calls = 0
  globalThis.fetch = async () => {
    calls++
    return events(facts('第' + calls + '部分'))
  }
  const stopped = await run((done) => {
    if (done === 1) api.stopCompressionNow('demo')
  })
  assert.equal(stopped.ok, false)
  assert.equal(calls, 1)
  assert.equal(context().covered, 0)
  assert.equal(current().compressionDrafts.length, 1)
  load(structuredClone(current()))
  const result = await run()
  assert.equal(calls, 3)
  assert.equal(result.ok, true)
  assert.match(result.summary, /第1部分\n第2部分\n第3部分/)
  assert.equal(context().covered, 1)
})

test('用户可以明确补写拒答段，其余批次直接复用，不重发该段', async () => {
  load(session(3))
  let calls = 0
  globalThis.fetch = async () =>
    ++calls === 1 ? events('未完成', 'refusal') : events(facts('后段' + calls))
  assert.equal((await run()).ok, false)
  const report = current().compressionIssue
  const result = await run(undefined, { report, text: '交付结果待验证' })
  assert.equal(result.ok, true)
  assert.equal(calls, 3)
  assert.match(result.summary, /交付结果待验证/)
  assert.match(result.summary, /后段3/)
})

test('连续断流不能采纳半成品。认证失败立即停止，保存失败不提前生效', async () => {
  load(session(3))
  let calls = 0
  globalThis.fetch = async () => {
    calls++
    return new Response('auth', { status: 401 })
  }
  assert.equal((await run()).failure.httpStatus, 401)
  assert.equal(calls, 1)
  assert.equal(context().covered, 0)
  globalThis.fetch = async () =>
    ++calls === 2 ? events(facts('不完整'), 'end_turn', false) : events(facts('新内容'))
  const result = await run()
  assert.equal(result.ok, true)
  assert.doesNotMatch(result.summary, /不完整/)
  assert.equal(calls, 5)
  load(session(1))
  const old = console.error
  try {
    console.error = () => {}
    globalThis.saveSession = async () => {
      throw new Error('test quota')
    }
    assert.equal((await run()).failure.reason, 'storage')
    assert.equal(context().covered, 0)
    assert.equal(current().compressionDrafts, undefined)
  } finally {
    console.error = old
  }
})

test('多分支切换不能混用缓存。清除摘要同时清除暂存和诊断，原消息保留', async () => {
  const s = session(2)
  load(s)
  let calls = 0
  globalThis.fetch = async () => (++calls === 1 ? events('', 'refusal') : events(facts('旧分支')))
  await run()
  assert.equal(current().compressionDrafts.length, 1)
  const other = structuredClone(current())
  other.messages[79].id = 'other-leaf'
  load(other)
  globalThis.fetch = async () => {
    calls++
    return events(facts('新分支'))
  }
  const result = await run()
  assert.equal(calls, 4)
  assert.doesNotMatch(result.summary, /旧分支/)
  assert.equal(current().compressionDrafts.length, 1)
  load({ ...current(), messages: s.messages })
  api.clearCompressionNow('demo')
  assert.equal(current().compressionDrafts.length, 0)
  assert.equal(current().compressionIssue, undefined)
  assert.equal(context().covered, 0)
  assert.equal(current().messages.length, 80)
})

test('拒答及无效格式不能覆盖旧的有效记忆，停止后可清除暂存', async () => {
  const s = session(3)
  s.contextCheckpoints = [{ boundaryMessageId: 'a20', summary: '旧记忆' }]
  load(s)
  let calls = 0
  globalThis.fetch = async () => (++calls <= 2 ? events('{"profile":"x"}') : events(facts()))
  assert.equal((await run()).failure.reason, 'protocol')
  assert.equal(context().covered, 20)
  assert.equal(current().compressionDrafts.length, 1)
  const result = await run()
  assert.equal(result.ok, true)
  assert.match(result.summary, /旧记忆/)
  assert.equal(calls, 4)
  api.clearCompressionNow('demo')
  assert.equal(context().covered, 0)
  assert.equal(current().messages.length, 120)
})

test('仅限制总长。最近三轮、回复例子与省略标识均可溯源，超长表情不断码', async () => {
  const s = session(1, 6, 320)
  s.messages[2].content = '很好，下一步'
  s.messages[11].blocks[0].text = '开头' + '🙂'.repeat(28000) + '末尾'
  load(s)
  const { rounds } = context()
  const examples = api.selectExamples(rounds, 5)
  assert.match(examples, /第 1 轮/)
  assert.match(examples, /用户随后说：很好，下一步/)
  assert.doesNotMatch(examples, /第 6 轮|末尾/)
  const memory = api.buildMemory(
    { profile: '个人信息'.repeat(16000), preferences: '习惯', ongoing: '项目' },
    examples,
    rounds,
    6
  )
  assert.equal(memory.shortened, true)
  assert.ok(memory.summary.length <= 50000)
  assert.ok(memory.summary.isWellFormed())
  assert.match(memory.summary, /开头.*\n…（中间内容见原对话）…\n.*末尾/)
  for (const i of [4, 5, 6]) assert.match(memory.summary, new RegExp('### 第 ' + i + ' 轮'))
  const large = '个'.repeat(46000)
  const full = api.buildMemory({ profile: large, preferences: '', ongoing: '' }, '', rounds, 1)
  assert.equal(full.shortened, false)
  assert.equal(api.readFacts(full).profile, large)
})
test('旧版已有摘要在本地恢复例子与最近三轮，不需要 API Key 或重新压缩', async () => {
  load(session(1, 8, 50))
  const { rounds } = context()
  const old = api.buildMemory(
    { profile: '旧版身份', preferences: '保留命令', ongoing: '未完成事项' },
    '过时的例子',
    rounds,
    6
  )
  load({ ...current(), contextCheckpoints: [{ ...old, boundaryMessageId: 'a6' }] })
  let calls = 0
  globalThis.fetch = async () => {
    calls++
    throw Error('offline')
  }
  api.setApiKey('')
  try {
    const result = await api.refreshLocalExamples('demo')
    assert.ok(result.ok)
    assert.equal(calls, 0)
    assert.equal(context().covered, 6)
    assert.match(result.summary, /旧版身份/)
    assert.match(result.summary, /保留命令/)
    assert.match(result.summary, /未完成事项/)
    assert.match(result.summary, /助手原文摘录/)
    assert.match(result.summary, /### 第 6 轮/)
    assert.doesNotMatch(result.summary, /过时的例子|测试问题#7/)
  } finally {
    api.setApiKey('test-key')
  }
})

test('整份超限后精简遇到拒答，完整提取结果已保存，下一次不会使用截短的展示稿', async () => {
  load(session(1, 5, 50))
  let calls = 0
  const important = '跨批次保留'
  globalThis.fetch = async () => {
    calls++
    if (calls === 1) return events(facts('甲'.repeat(28000) + important + '乙'.repeat(28000)))
    assert.equal(context().covered, 5)
    assert.ok(context().checkpoint.sourceFacts.ongoing.includes(important))
    return events('丢弃', 'refusal')
  }
  const result = await run()
  assert.equal(result.ok, true)
  assert.equal(calls, 2)
  assert.equal(result.shortened, true)
  assert.ok(result.summary.length <= 50000)
  assert.doesNotMatch(result.summary, /丢弃/)
  const s = session(1, 6, 50)
  load({ ...s, contextCheckpoints: structuredClone(current().contextCheckpoints) })
  let refined = ''
  globalThis.fetch = async (_, init) => {
    calls++
    if (calls === 3) return events(facts('新增'))
    refined = JSON.parse(init.body)
      .messages.filter((m) => m.role === 'user')
      .map((m) => m.content)
      .join('')
    return events(facts(important + '新增'))
  }
  const retry = await run()
  assert.equal(calls, 4)
  assert.match(refined, /跨批次保留/)
  assert.match(retry.summary, /跨批次保留新增/)
  assert.equal(retry.shortened, false)
})

test('连续 522 在两批后暂停，期间未发出后续批次，重试计数准确', async (t) => {
  load(session(6))
  let calls = 0
  globalThis.fetch = async () => {
    calls++
    return new Response('timeout', { status: 522 })
  }
  const defer = globalThis.setTimeout
  t.mock.method(globalThis, 'setTimeout', (fn, ms, ...rest) =>
    defer(fn, ms <= 2000 ? 0 : ms, ...rest)
  )
  const failed = await run()
  assert.equal(calls, 6)
  assert.equal(failed.failure.attempts, 3)
  assert.equal(failed.failure.httpStatus, 522)
  assert.equal(context().covered, 0)
  assert.equal(current().compressionIssue.fromRound, 1)
})

const tagged = (value) =>
  [
    '【用户信息】',
    '用户说“保留原文”',
    '【聊天偏好】',
    '中文',
    '【接续事项】',
    value,
    '【记忆结束】',
  ].join('\n')

test('三项文本可以包括换行、引号、代码和路径。兼容旧 JSON、列表及代码围栏', () => {
  const value = '他说“去看 "README"”\nE:\\目录\\新建\n```ts\nlet x=1\n```'
  assert.equal(api.parseMemoryResponse(tagged(value)).facts.ongoing, value)
  assert.equal(api.parseMemoryResponse(facts(value)).facts.ongoing, value)
  assert.deepEqual(
    api.parseMemoryResponse(
      '返回如下：\n```json\n{"profile":["甲","乙"],"preferences":[],"ongoing":"a\nb"}\n```'
    ).facts,
    { profile: '甲\n乙', preferences: '', ongoing: 'a\nb' }
  )
  for (const invalid of [
    '',
    '{"profile":"甲"}',
    '{"profile":"甲","preferences":null,"ongoing":""}',
    facts().slice(0, -1),
    tagged('注').replace('【记忆结束】', ''),
    tagged('【聊天偏好】'),
    tagged('x') + tagged('y'),
  ]) {
    assert.ok(api.parseMemoryResponse(invalid).issue)
  }
})
test('完整流格式错误只改用另一种格式重提当前段，错误输出不进入下一次请求', async () => {
  load(session(2))
  const calls = []
  globalThis.fetch = async (_, init) => {
    calls.push(JSON.parse(init.body))
    if (calls.length === 1) return events('{"profile":"未完成的模型输出"}')
    if (calls.length === 2) return events(facts('已补齐'))
    return events(tagged('下一段'))
  }
  const result = await run()
  assert.ok(result.ok)
  assert.equal(calls.length, 3)
  assert.match(calls[0].system, /【记忆结束】/)
  assert.match(calls[1].system, /只输出一个 JSON/)
  assert.deepEqual(calls[0].messages, calls[1].messages)
  assert.doesNotMatch(JSON.stringify(calls[1]), /未完成的模型输出/)
  assert.match(result.summary, /已补齐\n下一段/)
  assert.doesNotMatch(result.summary, /未完成的模型输出/)
})
test('两种格式均损坏会停在缺口，保留请求编号。拒答不能触发格式重试', async () => {
  load(session(1))
  let calls = 0
  globalThis.fetch = async () => events(++calls === 1 ? '' : '{"profile":"私有内容"}')
  const result = await run()
  assert.equal(result.ok, false)
  assert.equal(calls, 2)
  assert.equal(result.failure.formatIssue, 'fields')
  assert.equal(result.failure.requestId, 'test-request-id')
  assert.equal(result.failure.attempts, 2)
  assert.equal(context().covered, 0)
  assert.doesNotMatch(JSON.stringify(current()), /私有内容/)
  globalThis.fetch = async () => {
    calls++
    return events(tagged('不能采用'), 'refusal')
  }
  assert.equal((await run()).failure.reason, 'refusal')
  assert.equal(calls, 3)
  assert.equal(context().covered, 0)
})
test('恢复旧版 435 轮断点和 70 段。1814 轮目标只请求构造的 7 个缺口，完成后还有 4 轮原文', async () => {
  const s = session(1, 1818, 940)
  for (let i = 1696; i <= 1814; i++)
    s.messages[2 * i - 1].blocks[0].text = '回答#' + i + '文'.repeat(990)
  s.contextCheckpoints = [{ boundaryMessageId: 'a435', summary: '之前的记忆' }]
  load(s)
  const { rounds } = context()
  const plan = api.planCompressionBatches(rounds, 381, 1814)
  assert.equal(plan.length, 80)
  assert.deepEqual([plan[3].fromRound, plan[3].toRound], [436, 453])
  const gaps = [3, 9, 24, 33, 45, 59, 71]
  s.compressionDrafts = plan.flatMap((batch, i) =>
    i < 3 || gaps.includes(i)
      ? []
      : [{ ...api.batchPart(rounds, batch, 0), facts: JSON.parse(facts('已保存批次#' + (i + 1))) }]
  )
  s.compressionIssue = {
    fromRound: 436,
    toRound: 453,
    batchIndex: 4,
    batchCount: 80,
    savedThrough: 435,
    firstReplyId: 'a436',
    lastReplyId: 'a453',
    targetReplyId: 'a1814',
    error: '模型没有返回完整的三项记忆，原文已保留',
    failure: { reason: 'protocol', stage: { name: '提取本批新增记忆', part: 1, total: 1 } },
  }
  load(structuredClone(s))
  assert.equal(s.compressionDrafts.length, 70)
  assert.equal(api.countMissingParts(rounds, 435, 1814, s.compressionDrafts), 7)
  const sent = []
  globalThis.fetch = async (_, init) => {
    const text = JSON.parse(init.body)
      .messages.filter((m) => m.role === 'user')
      .map((m) => m.content)
      .join('')
    sent.push(text)
    return events(tagged('补齐#' + sent.length))
  }
  const result = await api.compressSessionNow('demo', 'a1814')
  assert.equal(result.ok, true)
  assert.deepEqual(
    sent,
    gaps.map((i) => plan[i].parts[0])
  )
  assert.equal(context().covered, 1814)
  assert.equal(current().compressionDrafts.length, 0)
  assert.equal(current().compressionIssue, undefined)
  assert.equal((result.summary.match(/已保存批次#/g) || []).length, 70)
  assert.match(result.summary, /之前的记忆/)
  assert.match(result.summary, /补齐#1\n已保存批次#5/)
  assert.equal(current().messages.length, 3636)
  assert.equal(
    api
      .toRequestMessages(context())
      .filter((m) => m.role === 'user' && m.content.startsWith('测试问题#')).length,
    4
  )
})
test('延长截止轮次时保留已缓存的末批边界，不重新提取已完成的半批', async () => {
  load(session(3))
  let n = 0
  globalThis.fetch = async () => (++n === 1 ? events('', 'refusal') : events(facts('原末批')))
  await api.compressSessionNow('demo', 'a25')
  assert.equal(current().compressionDrafts.length, 1)
  const sent = []
  globalThis.fetch = async (_, init) => {
    sent.push(JSON.stringify(JSON.parse(init.body).messages))
    return events(tagged('补齐'))
  }
  const result = await run()
  assert.ok(result.ok)
  assert.match(result.summary, /原末批/)
  assert.doesNotMatch(sent.join(''), /测试问题#2[1-5]/)
  assert.equal(current().compressionDrafts.length, 0)
  assert.equal(context().covered, 60)
})
