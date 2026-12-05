import { useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import {
  CONTEXT_LIMIT,
  coveredCount,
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
  const selectedRef = useRef<HTMLLabelElement>(null)

  const rounds = getContextRounds(session.messages)
  const tokens = roundsTokens(rounds)
  const percent = Math.min(100, Math.round((tokens / CONTEXT_LIMIT) * 100))
  const autoKeep = coveredCount(rounds)
  const compressed: Compressed | undefined = session.compressed
  const coveredTo = compressed?.covered ?? 0

  useEffect(() => {
    const next = autoKeep > 0 ? autoKeep : Math.max(0, rounds.length - 1)
    setPicked(next)
  }, [rounds.length, autoKeep])

  // 列表倒序显示（最新在上），打开面板后把选中的那一行滚进视野
  useEffect(() => {
    if (!open) return
    const timer = window.setTimeout(() => {
      selectedRef.current?.scrollIntoView({ block: 'center' })
    }, 30)
    return () => window.clearTimeout(timer)
  }, [open, picked, rounds.length])

  const mask: CSSProperties = {
    position: 'fixed',
    inset: 0,
    background: 'rgba(0,0,0,0.28)',
    zIndex: 9000,
  }
  const panel: CSSProperties = {
    position: 'fixed',
    left: '50%',
    bottom: 24,
    transform: 'translateX(-50%)',
    width: 'min(92vw, 460px)',
    maxHeight: '72vh',
    overflowY: 'auto',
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

  const canPick = picked > 0 && picked > coveredTo

  const compress = async () => {
    setBusy(true)
    setError('')
    try {
      const result = await compressSessionNow(session.id, picked)
      if (result.ok) {
        setOpen(false)
      } else {
        setError(result.error || '摘要请求失败')
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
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
          <div style={mask} onClick={() => setOpen(false)} />
          <div style={panel} role="dialog" aria-label="压缩上下文">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 }}>
              <span style={{ fontWeight: 600 }}>压缩上下文</span>
              <span style={{ color: '#9a9aa2', fontSize: 12 }}>{percent}% / 100万</span>
            </div>
            <div style={{ color: '#9a9aa2', fontSize: 12, marginTop: 4 }}>
              选一处，它之前的对话会换成摘要：摘要发给模型，原文你自己还能看到。到 100 万 token 会自动压到最近十条对话内。
              {coveredTo > 0 ? ` 已压缩到第 ${coveredTo} 轮。` : ''}
            </div>
            <div style={{ marginTop: 10 }}>
              {rounds.length === 0 ? (
                <div style={{ color: '#9a9aa2', padding: '12px 0' }}>还没有可压缩的对话</div>
              ) : (
                Array.from(rounds)
                  .map((_, reversed) => rounds.length - 1 - reversed)
                  .map((index) => {
                    const [user] = rounds[index]
                    const done = index + 1 <= coveredTo
                    return (
                      <label
                        key={user.id}
                        ref={picked === index + 1 ? selectedRef : undefined}
                        style={{ ...row, cursor: done ? 'default' : 'pointer', opacity: done ? 0.45 : 1 }}
                      >
                        <input
                          type="radio"
                          name="compress-point"
                          disabled={done}
                          checked={picked === index + 1}
                          onChange={() => setPicked(index + 1)}
                        />
                        <span style={{ color: '#9a9aa2', fontSize: 12, flex: '0 0 52px' }}>
                          第{index + 1}轮{done ? '·已压' : ''}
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
            {error ? (
              <div style={{ color: '#d03050', fontSize: 12, marginTop: 8, wordBreak: 'break-word' }}>{error}</div>
            ) : null}
            <div style={{ display: 'flex', gap: 10, marginTop: 14 }}>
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
                {busy ? '压缩中…' : `压缩前 ${picked} 轮`}
              </button>
              {compressed ? (
                <button
                  type="button"
                  onClick={() => {
                    clearCompressionNow(session.id)
                    setOpen(false)
                  }}
                  style={{
                    border: '1px solid #e4e4ea',
                    background: '#ffffff',
                    borderRadius: 12,
                    padding: '10px 14px',
                    color: '#6b6b73',
                    cursor: 'pointer',
                  }}
                >
                  取消压缩
                </button>
              ) : null}
            </div>
          </div>
        </>
      ) : null}
    </div>
  )
}
