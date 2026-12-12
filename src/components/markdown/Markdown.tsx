import { memo, useEffect, useMemo, useRef, useState } from 'react'
import type { Root } from 'mdast'
import type { Source } from '../../services/chat/view.js'
import { toMdAst } from '../../services/markdown/parse.js'
import { useScrollToBottom } from '../messages/scrollContext.js'
import { MarkdownAstRenderer } from './MarkdownAstRenderer.js'
import { useThrottleMarkdownRender } from './useThrottleMarkdownRender.js'
import './markdown.css'
import './highlight.css'

const LONG_MARKDOWN_LENGTH = 8000

/**
 * 渲染链路：节流 → 解析 AST → 渲染。
 * 传入 sources 时把正文里的 [citation:N] 渲染为角标。
 */
export const Markdown = memo(function Markdown({
  content,
  loading,
  cacheKey,
  className,
  disableLink,
  sources,
}: {
  content: string
  loading: boolean
  cacheKey: string
  className?: string
  disableLink: boolean
  sources?: Source[]
}) {
  const scrollToBottom = useScrollToBottom()
  const throttledMarkdown = useThrottleMarkdownRender(content, loading)
  const options = useMemo(() => ({ sources, disableLink }), [sources, disableLink])
  const request = useMemo(
    () => ({ content: throttledMarkdown, options }),
    [throttledMarkdown, options]
  )
  const [parsed, setParsed] = useState<{ request: typeof request; ast: Root }>()
  const [workerFailed, setWorkerFailed] = useState(false)
  const pendingRef = useRef<AbortController>()
  const useWorker =
    request.content.length >= LONG_MARKDOWN_LENGTH && !workerFailed && typeof Worker === 'function'

  useEffect(() => () => pendingRef.current?.abort(), [])
  useEffect(() => {
    if (!useWorker) {
      pendingRef.current?.abort()
      pendingRef.current = undefined
      return
    }
    // 流式片段不断增加，只提交一个任务。完成后直接处理最新正文。
    if (pendingRef.current || parsed?.request === request) {
      return
    }
    const pending = new AbortController()
    pendingRef.current = pending
    void import('../../services/markdown/worker.js')
      .then(({ parseMarkdownInWorker }) =>
        parseMarkdownInWorker(request.content, request.options, pending.signal)
      )
      .catch(() => null)
      .then((ast) => {
        if (pending.signal.aborted) {
          return
        }
        pendingRef.current = undefined
        if (ast) {
          setParsed({ request, ast })
        } else {
          setWorkerFailed(true)
        }
      })
  }, [request, parsed, useWorker])

  const localAst = useMemo(
    () => (!useWorker && request.content ? toMdAst(request.content, request.options) : null),
    [request, useWorker]
  )
  const compatible =
    useWorker && parsed?.request.options === options && content.startsWith(parsed.request.content)
      ? parsed
      : undefined
  const ast = useWorker ? compatible?.ast : localAst
  const unparsed = useWorker ? content.slice(compatible?.request.content.length ?? 0) : ''
  const rendered = ast ? (
    <MarkdownAstRenderer
      key={cacheKey}
      className={className}
      ast={ast}
      loading={loading}
      onUpdate={scrollToBottom}
    />
  ) : null
  return unparsed ? (
    <>
      {rendered}
      <div className={className} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
        {unparsed}
      </div>
    </>
  ) : (
    rendered
  )
})
