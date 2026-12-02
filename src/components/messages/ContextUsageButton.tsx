import { memo, useState } from 'react'
import type { CSSProperties } from 'react'
import type { MessageUsage } from '../../services/api/types.js'
import {
  formatCost,
  formatPrice,
  formatTokens,
  readContextSnapshot,
} from '../../services/chat/contextUsage.js'
import { IconButton } from '../base/IconButton.js'

/** 小图标：叠起来的硬币，对应 DeepSeek APP 里的「本轮消耗额度」入口。 */
const IconCoins16 = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <ellipse cx="8" cy="3.6" rx="5" ry="1.9" stroke="currentColor" strokeWidth="1.1" />
    <path d="M3 3.6v4.2c0 1.05 2.24 1.9 5 1.9s5-.85 5-1.9V3.6" stroke="currentColor" strokeWidth="1.1" />
    <path d="M3 7.8V12c0 1.05 2.24 1.9 5 1.9s5-.85 5-1.9V7.8" stroke="currentColor" strokeWidth="1.1" />
  </svg>
)

/**
 * 消息操作区里的「本轮消耗额度」按钮。
 * 样式全部走内联，不依赖 CSS module 与主题变量：WebView 里变量缺失会导致面板透明、排版散掉。
 */
export const ContextUsageButton = memo(function ContextUsageButton({ usage }: { usage?: MessageUsage }) {
  const [open, setOpen] = useState(false)
  const snapshot = readContextSnapshot(usage)
  const usedPercent = snapshot ? Math.round(snapshot.ratio * 100) : 0

  const mask: CSSProperties = {
    position: 'fixed',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    background: 'rgba(0,0,0,0.28)',
    zIndex: 9000,
  }
  const panel: CSSProperties = {
    position: 'fixed',
    left: '50%',
    bottom: 24,
    transform: 'translateX(-50%)',
    width: 'min(92vw, 420px)',
    maxHeight: '72vh',
    overflowY: 'auto',
    boxSizing: 'border-box',
    padding: '16px 18px 12px',
    borderRadius: 18,
    background: '#ffffff',
    boxShadow: '0 12px 40px rgba(0,0,0,0.22)',
    fontFamily: 'inherit',
    fontSize: 14,
    lineHeight: 1.5,
    color: '#111111',
    zIndex: 9001,
  }
  const hair: CSSProperties = { height: 1, background: '#ececf0', margin: '10px 0' }
  const lineRow: CSSProperties = {
    display: 'flex',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 12,
  }
  const key: CSSProperties = { color: '#8b8b93', fontSize: 12, flex: '0 0 auto' }
  const val: CSSProperties = { fontVariantNumeric: 'tabular-nums', textAlign: 'right' }

  return (
    <span style={{ position: 'relative', display: 'inline-flex', alignItems: 'center' }}>
      <IconButton
        icon={<IconCoins16 />}
        tooltip="本轮消耗额度"
        tooltipPlacement="bottom"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      />
      {open ? (
        <>
          <div style={mask} onClick={() => setOpen(false)} />
          <div style={panel} role="dialog" aria-label="本轮消耗额度">
            <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: '#6b6b73' }}>
                <IconCoins16 />
                <span style={{ fontWeight: 600, color: '#111111' }}>本轮消耗额度</span>
                <span
                  style={{
                    padding: '1px 6px',
                    borderRadius: 999,
                    background: '#f2f3f5',
                    color: '#8b8b93',
                    fontSize: 11,
                  }}
                >
                  免费
                </span>
              </span>
              <span style={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                {snapshot ? formatCost(snapshot.cost) : '--'}
              </span>
            </div>
            <div style={{ marginTop: 2, color: '#9a9aa2', fontSize: 12 }}>按「空闲时段」价格估算</div>
            {snapshot ? (
              <div>
                <div style={hair} />
                {snapshot.lines.map((row) => (
                  <div
                    key={`${row.label}-${row.sub ?? ''}`}
                    style={{
                      display: 'flex',
                      gap: 14,
                      padding: '10px 0',
                      borderBottom: '1px solid #ececf0',
                    }}
                  >
                    <div style={{ flex: '0 0 62px', color: '#6b6b73', fontSize: 13 }}>
                      <div>{row.label}</div>
                      {row.sub ? <div style={{ color: '#9a9aa2', fontSize: 11 }}>{row.sub}</div> : null}
                    </div>
                    <div style={{ flex: '1 1 auto', display: 'flex', flexDirection: 'column', gap: 3 }}>
                      <div style={lineRow}>
                        <span style={key}>单价</span>
                        <span style={val}>{formatPrice(row.price)}</span>
                      </div>
                      <div style={lineRow}>
                        <span style={key}>用量</span>
                        <span style={val}>{formatTokens(row.tokens)} tokens</span>
                      </div>
                      <div style={lineRow}>
                        <span style={key}>金额</span>
                        <span style={val}>{formatCost(row.amount)}</span>
                      </div>
                    </div>
                  </div>
                ))}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    paddingTop: 10,
                    color: '#9a9aa2',
                    fontSize: 12,
                  }}
                >
                  <span
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: '50%',
                      border: '1px solid #9a9aa2',
                      display: 'inline-block',
                    }}
                  />
                  <span>截止到本轮，上下文已占用 {usedPercent}%</span>
                </div>
              </div>
            ) : (
              <div style={{ padding: '14px 0 6px', color: '#9a9aa2' }}>本轮还没有用量数据</div>
            )}
          </div>
        </>
      ) : null}
    </span>
  )
})
