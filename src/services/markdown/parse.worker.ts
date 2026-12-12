import { toMdAst } from './parse.js'
import type { ParseRequest, ParseResponse } from './worker.js'

const port = globalThis as {
  onmessage: ((event: MessageEvent<ParseRequest>) => void) | null
  postMessage: (message: ParseResponse) => void
}

port.onmessage = ({ data: { id, content, options } }) => {
  try {
    port.postMessage({ kind: 'result', id, ast: toMdAst(content, options) })
  } catch {
    port.postMessage({ kind: 'result', id, ast: null })
  }
}
port.postMessage({ kind: 'ready' })
