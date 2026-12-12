import type { Root } from 'mdast'
import type { toMdAst } from './parse.js'

export type MarkdownParseOptions = Parameters<typeof toMdAst>[1]
export type ParseRequest = { id: number; content: string; options: MarkdownParseOptions }
export type ParseResponse = { kind: 'ready' } | { kind: 'result'; id: number; ast: Root | null }

const tasks = new Map<number, { request: ParseRequest; finish: (ast: Root | null) => void }>()
let worker: Worker | undefined
let starting: Promise<void> | undefined
let running: number | undefined
let nextId = 0
let disableWorker: (() => void) | undefined

const sendNext = () => {
  if (!worker || running !== undefined) {
    return
  }
  const task = tasks.values().next().value
  if (!task) {
    return
  }
  running = task.request.id
  try {
    worker.postMessage(task.request)
  } catch {
    disableWorker?.()
  }
}

const startWorker = () =>
  new Promise<void>((ready) => {
    if (typeof Worker === 'undefined' || typeof __MARKDOWN_WORKER_SOURCE__ !== 'string') {
      ready()
      return
    }

    // Blob 脚本避免 WebView 的 file:// 页面再加载独立 Worker 文件。
    const url = URL.createObjectURL(
      new Blob([__MARKDOWN_WORKER_SOURCE__], { type: 'text/javascript' })
    )
    let instance: Worker
    try {
      instance = new Worker(url)
    } catch {
      URL.revokeObjectURL(url)
      ready()
      return
    }

    const fail = () => {
      clearTimeout(timeout)
      URL.revokeObjectURL(url)
      instance.terminate()
      worker = undefined
      running = undefined
      disableWorker = undefined
      for (const task of tasks.values()) {
        task.finish(null)
      }
      ready()
    }
    const timeout = setTimeout(fail, 3000)
    instance.onerror = fail
    instance.onmessageerror = fail
    instance.onmessage = ({ data }: MessageEvent<ParseResponse>) => {
      if (data.kind === 'ready') {
        clearTimeout(timeout)
        URL.revokeObjectURL(url)
        worker = instance
        disableWorker = fail
        ready()
        return
      }
      if (running === data.id) {
        running = undefined
        tasks.get(data.id)?.finish(data.ast)
        sendNext()
      }
    }
  })

export const parseMarkdownInWorker = async (
  content: string,
  options: MarkdownParseOptions,
  signal: AbortSignal
): Promise<Root | null> => {
  starting ??= startWorker()
  await starting
  if (!worker || signal.aborted) {
    return null
  }
  return new Promise((resolve) => {
    const id = ++nextId
    const finish = (ast: Root | null) => {
      tasks.delete(id)
      signal.removeEventListener('abort', abort)
      resolve(ast)
    }
    const abort = () => finish(null)
    signal.addEventListener('abort', abort, { once: true })
    tasks.set(id, { request: { id, content, options }, finish })
    sendNext()
  })
}
