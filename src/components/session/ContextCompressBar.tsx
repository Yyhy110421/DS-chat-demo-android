import { useNativeBack } from '../../app/nativeBack.js'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import {
  CONTEXT_LIMIT,
  countMissingParts,
  coveredCount,
  estimateTokens,
  roundsTokens,
} from '../../services/chat/compress.js'
import { getVisibleMessages } from '../../services/chat/branches.js'
import { formatTokens } from '../../services/chat/contextUsage.js'
import { getHistoryContext } from '../../services/chat/reply.js'
import {
  clearCompressionNow,
  compressSessionNow,
  refreshLocalExamples,
  stopCompressionNow,
} from '../../services/chat/store.js'
import type { CompressionReport, Session } from '../../services/chat/types.js'
import { copyText } from '../../utils/clipboard.js'
import { showToast } from '../base/toastState.js'

/** 上下文占用 + 手动压缩入口：实时显示占用，点开后自己选压缩到哪一轮。样式走内联，WebView 里更稳。 */
export const ContextCompressBar = ({
  session,
  streaming,
}: {
  session: Session
  streaming: boolean
}) => {
  const [open, setOpen] = useState(false)
  const [pickedId, setPickedId] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  const [progress, setProgress] = useState<{
    done: number
    total: number
    batch?: { index: number; count: number }
  } | null>(null)
  useNativeBack(open, 70, () => {
    if (!busy && !refreshing) {
      setOpen(false)
    }
  })
  const listRef = useRef<HTMLDivElement>(null)
  const [offset, setOffset] = useState(0)
  const task = useRef(0)
  const [note, setNote] = useState<{ report: CompressionReport; text: string }>()
  const sessionReport = session.compressionIssue
  const {
    rounds,
    covered: coveredTo,
    checkpoint,
  } = useMemo(
    () => getHistoryContext(getVisibleMessages(session), session.contextCheckpoints),
    [session]
  )
  const pending = useMemo(() => {
    if (!session.compressionDrafts?.length) {
      return 0
    }
    const path = new Set(rounds.slice(coveredTo).map(([, reply]) => reply.id))
    return session.compressionDrafts.filter((part) => path.has(part.lastReplyId)).length
  }, [rounds, coveredTo, session.compressionDrafts])
  const report =
    sessionReport &&
    sessionReport.fromRound === coveredTo + 1 &&
    rounds[sessionReport.fromRound - 1]?.[1].id === sessionReport.firstReplyId &&
    rounds[sessionReport.toRound - 1]?.[1].id === sessionReport.lastReplyId
      ? sessionReport
      : undefined
  const diagnostic = report
    ? [
        '上下文压缩诊断',
        `批次 ${report.batchIndex}/${report.batchCount}（第 ${report.fromRound}–${report.toRound} 轮）`,
        `阶段 ${report.failure.stage.name} · ${report.failure.stage.part}/${report.failure.stage.total} 段`,
        `状态 ${report.failure.reason}${report.failure.httpStatus ? ` · HTTP ${report.failure.httpStatus}` : ''}`,
        ...(report.failure.formatIssue ? ['格式检查 ' + report.failure.formatIssue] : []),
        ...(report.failure.attempts ? [`本阶段请求次数 ${report.failure.attempts}`] : []),
        ...(report.failure.requestId ? [`请求 ID ${report.failure.requestId}`] : []),
        `连续摘要至第 ${coveredTo} 轮，另存 ${pending} 段`,
      ].join('\n')
    : ''

  const tokens = roundsTokens(rounds, coveredTo) + estimateTokens(checkpoint?.summary ?? '')
  const percent = Math.min(100, Math.round((tokens / CONTEXT_LIMIT) * 100))
  const picked =
    pickedId === undefined ? 0 : rounds.findIndex(([, reply]) => reply.id === pickedId) + 1
  const defaultTarget = Math.min(
    rounds.length,
    Math.max(coveredCount(rounds) || rounds.length - 1, coveredTo + 1)
  )
  const resumeTarget = report
    ? rounds.findIndex(([, reply]) => reply.id === report.targetReplyId) + 1
    : 0
  const target =
    picked > coveredTo ? picked : resumeTarget > coveredTo ? resumeTarget : defaultTarget

  const missing = useMemo(() => {
    if (!open || busy || streaming || (!pending && !report) || target <= coveredTo) {
      return undefined
    }
    return countMissingParts(rounds, coveredTo, target, session.compressionDrafts)
  }, [open, busy, streaming, pending, report, rounds, coveredTo, target, session.compressionDrafts])

  // 只渲染可视区域附近的轮次，避免打开几千轮对话或每次进度更新时重建整个表单。
  const rowHeight = 42
  const remaining = rounds.length - coveredTo
  const start = Math.min(Math.max(0, remaining - 64), Math.max(0, offset - 16))
  const end = Math.min(remaining, start + 64)
  useEffect(() => {
    if (!open) {
      return
    }
    const list = listRef.current
    if (!list) {
      return undefined
    }
    const top = (rounds.length - target) * rowHeight
    if (top < list.scrollTop || top + rowHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = Math.max(0, top - (list.clientHeight - rowHeight) / 2)
    }
    setOffset(Math.floor(list.scrollTop / rowHeight))
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy && !refreshing) {
        setOpen(false)
      }
    }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  }, [open, target, rounds.length, busy, refreshing])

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
    overflowY: 'auto',
    display: 'flex',
    flexDirection: 'column',
    boxSizing: 'border-box',
    padding: '16px 18px',
    borderRadius: 18,
    background: 'var(--dsw-alias-bg-layer-2, #ffffff)',
    boxShadow: '0 12px 40px rgba(0,0,0,0.22)',
    fontFamily: 'inherit',
    fontSize: 14,
    lineHeight: 1.5,
    color: 'var(--dsw-alias-label-primary, inherit)',
    zIndex: 9001,
  }
  const row: CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    height: rowHeight,
    boxSizing: 'border-box',
    padding: '8px 0',
    borderBottom: '1px solid var(--dsw-alias-border-l1, #ececf0)',
    cursor: 'pointer',
  }

  const canPick = !streaming && !refreshing && target > coveredTo

  const compress = async (useNote = false) => {
    const boundary = rounds[target - 1]?.[1]
    if (!boundary || !canPick || busy) {
      return
    }
    const operation = ++task.current
    setPickedId(boundary.id)
    setBusy(true)
    setError('')
    setProgress(null)
    try {
      const result = await compressSessionNow(
        session.id,
        boundary.id,
        (done, total, batch) => {
          if (operation === task.current) {
            setProgress({ done, total, batch })
          }
        },
        useNote && note && note.report === report ? note : undefined
      )
      if (operation !== task.current) {
        return
      }
      if (result.ok) {
        setPickedId(undefined)
        setNote(undefined)
        if (!result.shortened) {
          setOpen(false)
        }
      } else {
        setError(result.error || '摘要请求失败')
      }
    } catch (cause) {
      if (operation === task.current) {
        setError(cause instanceof Error ? cause.message : String(cause))
      }
    } finally {
      if (operation === task.current) {
        setBusy(false)
        setStopping(false)
        setProgress(null)
      }
    }
  }

  return (
    <div style={{ display: 'flex', justifyContent: 'flex-end', padding: '0 4px 6px' }}>
      <button
        type="button"
        onClick={() => setOpen(true)}
        style={{
          border: '1px solid var(--dsw-alias-border-l2, #e4e4ea)',
          background: 'var(--dsw-alias-bg-layer-2, #ffffff)',
          borderRadius: 999,
          padding: '4px 10px',
          fontSize: 12,
          color: 'var(--dsw-alias-label-secondary, #84848c)',
          fontVariantNumeric: 'tabular-nums',
          cursor: 'pointer',
        }}
      >
        上下文 {formatTokens(tokens)} / 100万 · {percent}%
        {report || pending ? ' · 待完成' : checkpoint ? ' · 已压缩' : ''}
      </button>
      {open ? (
        <>
          <div style={mask} onClick={() => (busy ? undefined : setOpen(false))} />
          <div style={panel} role="dialog" aria-label="压缩上下文">
            {/* 顶部：标题 + 主按钮，不用滚到底就能点到 */}
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'baseline',
                gap: 12,
              }}
            >
              <span style={{ fontWeight: 600 }}>压缩上下文</span>
              <span style={{ color: 'var(--dsw-alias-label-secondary, #84848c)', fontSize: 12 }}>
                {percent}% / 100万
              </span>
            </div>
            <div style={{ display: 'flex', gap: 10, marginTop: 10 }}>
              <button
                type="button"
                disabled={busy || !canPick}
                onClick={() => compress()}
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
                {stopping
                  ? '正在停止…'
                  : busy
                    ? progress && progress.total > 0
                      ? `压缩中 ${progress.batch ? `第 ${progress.batch.index}/${progress.batch.count} 批 · ` : ''}${progress.done}/${progress.total} 段…`
                      : '压缩中…'
                    : report && target === resumeTarget
                      ? '重试未完成的部分'
                      : coveredTo > 0 && target > coveredTo
                        ? `从第 ${coveredTo + 1} 轮继续到第 ${target} 轮`
                        : `压缩前 ${target} 轮，保留 ${Math.max(0, rounds.length - target)} 轮`}
              </button>
              {checkpoint || pending || report || busy ? (
                <button
                  type="button"
                  disabled={stopping || refreshing}
                  onClick={() => {
                    if (busy) {
                      setStopping(true)
                      stopCompressionNow(session.id)
                      return
                    }
                    task.current++
                    clearCompressionNow(session.id)
                    setNote(undefined)
                    setPickedId(undefined)
                    setBusy(false)
                    setProgress(null)
                    setError('')
                    setOpen(false)
                  }}
                  style={{
                    border: '1px solid var(--dsw-alias-border-l2, #e4e4ea)',
                    background: 'var(--dsw-alias-bg-layer-2, #ffffff)',
                    borderRadius: 12,
                    padding: '10px 14px',
                    color: 'var(--dsw-alias-label-secondary, #84848c)',
                    cursor: stopping ? 'default' : 'pointer',
                  }}
                >
                  {busy ? '停止本次' : '清除摘要'}
                </button>
              ) : null}
            </div>
            <div
              style={{
                color: 'var(--dsw-alias-label-secondary, #84848c)',
                fontSize: 12,
                marginTop: 8,
              }}
            >
              选择截止轮次。发送时用摘要替换截至该轮的内容，聊天记录里保留原文。占用为估算值，到 100
              万 token 时自动压缩。
              {coveredTo > 0 ? ` 已压缩到第 ${coveredTo} 轮。` : ''}
            </div>
            {pending > 0 ? (
              <div
                style={{
                  fontSize: 12,
                  marginTop: 6,
                  color: 'var(--dsw-alias-brand-text, #365493)',
                }}
              >
                另存了 {pending} 段。
                {missing !== undefined && (
                  <>
                    到第 {target} 轮还需处理 {missing} 段。
                  </>
                )}
                已完成的段会在本地合并，合并前仍使用原文。
              </div>
            ) : null}
            {checkpoint?.shortened ? (
              <div style={{ fontSize: 12, marginTop: 6, color: '#915810' }}>
                整份摘要超过 50,000 字，部分内容已省略，可在聊天记录中查看原文。
              </div>
            ) : null}
            {checkpoint?.memoryIndex && !checkpoint.localExamples ? (
              <button
                type="button"
                disabled={streaming || busy || refreshing}
                onClick={async () => {
                  setRefreshing(true)
                  setError('')
                  try {
                    const result = await refreshLocalExamples(session.id)
                    if (!result.ok) {
                      setError(result.error)
                    }
                  } finally {
                    setRefreshing(false)
                  }
                }}
                style={{
                  marginTop: 8,
                  padding: '7px 8px',
                  color: 'var(--dsw-alias-brand-text, #365493)',
                  cursor: 'pointer',
                }}
              >
                {refreshing ? '更新中…' : '用本地原文更新旧版例子和最近三轮'}
              </button>
            ) : null}
            {checkpoint ? (
              <details style={{ marginTop: 8, fontSize: 12, color: 'inherit' }}>
                <summary style={{ cursor: 'pointer', color: '#4d6bfe' }}>
                  查看整理出的压缩内容（{checkpoint.summary.length} 字）
                </summary>
                <div
                  style={{
                    marginTop: 6,
                    maxHeight: 240,
                    overflowY: 'auto',
                    whiteSpace: 'pre-wrap',
                    lineHeight: 1.6,
                    background: 'var(--dsw-alias-interactive-bg-hover, #f7f7fa)',
                    borderRadius: 10,
                    padding: '8px 10px',
                  }}
                >
                  {checkpoint.summary}
                </div>
              </details>
            ) : null}
            {error || report ? (
              <div
                role="status"
                style={{ color: '#b52a3e', fontSize: 12, marginTop: 8, wordBreak: 'break-word' }}
              >
                {error ||
                  (report?.failure.reason === 'protocol' && !report.failure.formatIssue
                    ? '上次未能识别记忆格式。重试时会改用分段文本，原文已保留。'
                    : report?.error)}
              </div>
            ) : null}
            {report ? (
              <div style={{ marginTop: 8, fontSize: 12, lineHeight: 1.5 }}>
                <div>
                  第 {report.batchIndex}/{report.batchCount} 批（第 {report.fromRound}–
                  {report.toRound} 轮） ·{report.failure.stage.name} · 第{' '}
                  {report.failure.stage.part}/{report.failure.stage.total} 段
                </div>
                <div>
                  {report.savedThrough > 0
                    ? `已保存至第 ${report.savedThrough} 轮`
                    : '当前保留对话原文'}
                </div>
                {report.failure.attempts ? (
                  <div>本阶段已尝试 {report.failure.attempts} 次</div>
                ) : null}
                {report.failure.requestId ? (
                  <div style={{ overflowWrap: 'anywhere' }}>请求 ID {report.failure.requestId}</div>
                ) : null}
                <button
                  type="button"
                  style={{ marginTop: 6, padding: '4px 8px', cursor: 'pointer' }}
                  onClick={async () => {
                    showToast({ key: (await copyText(diagnostic)) ? 'copied' : 'copyFailed' })
                  }}
                >
                  复制诊断
                </button>
                {!busy && !streaming && target === resumeTarget ? (
                  <details style={{ marginTop: 6 }}>
                    <summary
                      style={{ color: 'var(--dsw-alias-brand-text, #365493)', cursor: 'pointer' }}
                    >
                      手动补写第 {report.fromRound}–{report.toRound} 轮的第{' '}
                      {report.failure.stage.part} 段
                    </summary>
                    <textarea
                      aria-label="补充本段记忆"
                      placeholder="写下需要保留的事实、决定或待办，代替这段的自动提取。"
                      rows={3}
                      style={{ width: '100%', boxSizing: 'border-box', marginTop: 6 }}
                      value={note?.report === report ? note.text : ''}
                      onChange={(event) => setNote({ report, text: event.target.value })}
                    />
                    <button
                      type="button"
                      disabled={note?.report !== report || !note.text.trim()}
                      onClick={() => compress(true)}
                    >
                      采用补充并继续
                    </button>
                  </details>
                ) : null}
              </div>
            ) : null}
            {/* 下面这块单独滚，按钮始终留在上面 */}
            <div
              ref={listRef}
              onScroll={(event) => setOffset(Math.floor(event.currentTarget.scrollTop / rowHeight))}
              style={{
                marginTop: 10,
                minHeight: remaining > 0 ? rowHeight : 0,
                flex: '1 1 auto',
                overflowY: 'auto',
                overscrollBehavior: 'contain',
              }}
            >
              {rounds.length - coveredTo <= 0 ? (
                <div
                  style={{ color: 'var(--dsw-alias-label-secondary, #84848c)', padding: '12px 0' }}
                >
                  {coveredTo > 0 ? '已经压缩过全部对话了' : '还没有可压缩的对话'}
                </div>
              ) : (
                <div
                  style={{
                    paddingTop: start * rowHeight,
                    paddingBottom: (remaining - end) * rowHeight,
                  }}
                >
                  {Array.from(
                    { length: end - start },
                    (_, reversed) => rounds.length - 1 - start - reversed
                  ).map((index) => {
                    const [user, reply] = rounds[index]
                    return (
                      <label key={user.id} style={row}>
                        <input
                          type="radio"
                          name="compress-point"
                          disabled={busy || refreshing}
                          checked={target === index + 1}
                          onChange={() => setPickedId(reply.id)}
                        />
                        <span
                          style={{
                            color: 'var(--dsw-alias-label-secondary, #84848c)',
                            fontSize: 12,
                            flex: '0 0 52px',
                          }}
                        >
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
                  })}
                </div>
              )}
            </div>
          </div>
        </>
      ) : null}
    </div>
  )
}
