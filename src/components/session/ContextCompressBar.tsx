import { useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import {
  CONTEXT_LIMIT,
  coveredCount,
  estimateTokens,
  roundsTokens,
  type Compressed,
} from '../../services/chat/compress.js'
import { formatTokens } from '../../services/chat/contextUsage.js'
import { getContextRounds } from '../../services/chat/reply.js'
import { clearCompressionNow, compressSessionNow } from '../../services/chat/store.js'
import type { Session } from '../../services/chat/types.js'

/** 上下文占用 + 手动压缩入口：实时显示占用，点开后自己选压缩到哪一轮。样式走内联，WebView 里更稳。 */
export const ContextCompressBar = ({ session }: { session: Session }) => {
  const [open, setOpen] = useState(false)
  const [picked, setPicked] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const selectedRef = useRef<HTMLLabelElement>(null)

  // 压缩成功后父组件可能还没拿到新 session，先用本地结果，面板立刻反映压缩状态
  const [localCompressed, setLocalCompressed] = useState<Compressed | undefined>(undefined)
  const rounds = getContextRounds(session.messages)
  const compressed: Compressed | undefined = session.compressed ?? localCompressed
  const coveredTo = compressed?.covered ?? 0
  const autoKeep = coveredCount(rounds)
  /** 实际发给模型的量：已压缩的部分只算摘要，后面的轮次算原文 */
  const tokens = compressed
    ? estimateTokens(compressed.summary) + roundsTokens(rounds.slice(coveredTo))
    : roundsTokens(rounds)
  const percent = Math.min(100, Math.round((tokens / CONTEXT_LIMIT) * 100))
  /** 选中的压缩点永远不超过实际轮数，避免旧状态越界 */
  const target = Math.max(0, Math.min(picked, rounds.length))

  useEffect(() => {
    const base = autoKeep > 0 ? autoKeep : Math.max(0, rounds.length - 1)
    // 压缩点必须落在已压缩轮次之后，否则按钮会一直是灰的
    setPicked(Math.min(rounds.length, Math.max(base, coveredTo + 1)))
  }, [rounds.length, autoKeep, coveredTo])

  // 列表倒序显示（最新在上），打开面板后把选中的那一行滚进视野
  useEffect(() => {
    if (!open) return
    const timer = window.setTimeout(() => {
      selectedRef.current?.scrollIntoView({ block: 'center' })
    }, 30)
    return () => window.clearTimeout(timer)
  }, [open, target, rounds.length])

  const mask: CSSProperties = {
    position: 'fixed',
    inset: 0,
    background: 'rgba(0,0,0,0.28)',
    zIndex: 9000,
  }
  const panel: CSSProperties = {
    position: 'fixed',
    left: '50%',
    top: '50%',
    transform: 'translate(-50%, -50%)',
    width: 'min(92vw, 460px)',
    maxHeight: '84vh',
    display: 'flex',
    flexDirection: 'column',
    boxSizing: 'border-box',
    padding: '16px 18px',
    borderRadius: 18,
    background: '#ffffff',
    boxShadow: '0 12px 40px rgba(0,0,0,0.22)',
    fontFamily: 'inherit',
    fontSize: 14,
    lineHeight: 1.5,
    color: '#111111',
    zIndex: 9001,
  }
  const row: CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    padding: '8px 0',
    borderBottom: '1px solid #ececf0',
    cursor: 'pointer',
  }

  const canPick = target > 0 && target > coveredTo

  const compress = async () => {
    setBusy(true)
    setError('')
    setProgress(null)
    try {
      const result = await compressSessionNow(session.id, target, (done, total) => {
        setProgress({ done, total })
      })
      if (result.ok) {
        setLocalCompressed(result.compressed)
        setOpen(false)
      } else {
        setError(result.error || '摘要请求失败')
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
      setProgress(null)
    }
  }

  return (
    <div style={{ display: 'flex', justifyContent: 'flex-end', padding: '0 4px 6px' }}>
      <button
        type="button"
        onClick={() => setOpen(true)}
        style={{
          border: '1px solid #e4e4ea',
          background: '#ffffff',
          borderRadius: 999,
          padding: '4px 10px',
          fontSize: 12,
          color: '#6b6b73',
          fontVariantNumeric: 'tabular-nums',
          cursor: 'pointer',
        }}
      >
        上下文 {formatTokens(tokens)} / 100万 · {percent}%{compressed ? ' · 已压缩' : ''}
      </button>
      {open ? (
        <>
          <div style={mask} onClick={() => (busy ? undefined : setOpen(false))} />
          <div style={panel} role="dialog" aria-label="压缩上下文">
            {/* 顶部：标题 + 主按钮，不用滚到底就能点到 */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 }}>
              <span style={{ fontWeight: 600 }}>压缩上下文</span>
              <span style={{ color: '#9a9aa2', fontSize: 12 }}>{percent}% / 100万</span>
            </div>
            <div style={{ display: 'flex', gap: 10, marginTop: 10 }}>
              <button
                type="button"
                disabled={busy || !canPick}
                onClick={compress}
                style={{
                  flex: '1 1 auto',
                  border: 'none',
                  borderRadius: 12,
                  padding: '10px 0',
                  background: busy || !canPick ? '#c9c9d1' : '#4d6bfe',
                  color: '#ffffff',
                  fontSize: 14,
                  cursor: busy || !canPick ? 'default' : 'pointer',
                }}
              >
                {busy
                  ? progress && progress.total > 0
                    ? `压缩中 ${progress.done}/${progress.total} 段…`
                    : '压缩中…'
                  : `压缩前 ${target} 轮，保留 ${Math.max(0, rounds.length - target)} 轮`}
              </button>
              {compressed ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    clearCompressionNow(session.id)
                    setLocalCompressed(undefined)
                    setOpen(false)
                  }}
                  style={{
                    border: '1px solid #e4e4ea',
                    background: '#ffffff',
                    borderRadius: 12,
                    padding: '10px 14px',
                    color: '#6b6b73',
                    cursor: busy ? 'default' : 'pointer',
                  }}
                >
                  取消压缩
                </button>
              ) : null}
            </div>
            <div style={{ color: '#9a9aa2', fontSize: 12, marginTop: 8 }}>
              选一处，它之前的对话会换成摘要：摘要发给模型，原文你自己还能看到。到 100 万 token 会自动压到最近十条对话内。
              {coveredTo > 0 ? ` 已压缩到第 ${coveredTo} 轮。` : ''}
            </div>
            {error ? (
              <div style={{ color: '#d03050', fontSize: 12, marginTop: 8, wordBreak: 'break-word' }}>{error}</div>
            ) : null}
            {/* 下面这块单独滚，按钮始终留在上面 */}
            <div style={{ marginTop: 10, flex: '1 1 auto', overflowY: 'auto', overscrollBehavior: 'contain' }}>
              {rounds.length - coveredTo <= 0 ? (
                <div style={{ color: '#9a9aa2', padding: '12px 0' }}>
                  {coveredTo > 0 ? '已经压缩过全部对话了' : '还没有可压缩的对话'}
                </div>
              ) : (
                // 已压缩的轮次不再列出：它们已经变成摘要，留着只会让人以为没压成功
                Array.from({ length: rounds.length - coveredTo }, (_, reversed) => rounds.length - 1 - reversed)
                  .map((index) => {
                    const [user] = rounds[index]
                    return (
                      <label
                        key={user.id}
                        ref={target === index + 1 ? selectedRef : undefined}
                        style={row}
                      >
                        <input
                          type="radio"
                          name="compress-point"
                          checked={target === index + 1}
                          onChange={() => setPicked(index + 1)}
                        />
                        <span style={{ color: '#9a9aa2', fontSize: 12, flex: '0 0 52px' }}>
                          第{index + 1}轮
                        </span>
                        <span
                          style={{
                            flex: '1 1 auto',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {user.content.slice(0, 40) || '[附件消息]'}
                        </span>
                      </label>
                    )
                  })
              )}
            </div>
          </div>
        </>
      ) : null}
    </div>
  )
}
