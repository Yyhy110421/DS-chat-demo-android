import clsx from 'clsx'
import { memo, useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import {
  IconCheckOutline16,
  IconEditOutline16,
  IconEllipsisOutline16,
  IconTrashOutline16,
} from '../base/icons.js'
import { renameSession, selectSession } from '../../services/chat/store.js'
import type { SessionSummary } from '../../services/chat/types.js'
import { IconButton } from '../base/IconButton.js'
import { Menu } from '../base/Menu.js'
import { closeMobileSider } from './mobileSiderState.js'
import styles from './SessionItem.module.css'

const PinIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <path
      d="m9.5 2.5 4 4-2 1-2 2v2l-5-5h2l2-2 1-2ZM7 9l-4 4"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
)

export const SessionItem = memo(function SessionItem({
  session,
  active,
  pinned,
  excerpt,
  selected,
  onTogglePin,
  onSelectMany,
  onToggleSelected,
  onDelete,
}: {
  session: SessionSummary
  active: boolean
  pinned: boolean
  excerpt?: string
  selected?: boolean
  onTogglePin: () => void
  onSelectMany: () => void
  onToggleSelected: () => void
  onDelete: () => void
}) {
  const t = useTranslate()
  const [editing, setEditing] = useState(false)
  const displayTitle = session.title || t('untitledChat')

  if (editing) {
    const finish = (title: string) => {
      setEditing(false)
      if (title.trim() && title.trim() !== displayTitle) {
        renameSession(session.id, title.trim())
      }
    }
    return (
      <input
        className={styles.renameInput}
        aria-label={t('sessionItemMenuRenameOption')}
        defaultValue={displayTitle}
        autoFocus
        onFocus={(event) => event.target.select()}
        onBlur={(event) => finish(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
            finish(event.currentTarget.value)
          } else if (event.key === 'Escape') {
            setEditing(false)
          }
        }}
      />
    )
  }

  const content = (
    <span className={styles.content}>
      <span className={styles.title}>{displayTitle}</span>
      {excerpt ? <span className={styles.excerpt}>{excerpt}</span> : null}
    </span>
  )

  if (selected !== undefined) {
    return (
      <label className={clsx(styles.item, selected && styles.selected)}>
        <span className={styles.row}>
          <input
            type="checkbox"
            className={styles.checkbox}
            checked={selected}
            onChange={onToggleSelected}
            aria-label={displayTitle}
          />
          {content}
        </span>
      </label>
    )
  }

  return (
    <div className={clsx(styles.item, active && styles.active)}>
      <button
        type="button"
        className={styles.row}
        aria-current={active ? 'true' : undefined}
        onClick={() => {
          selectSession(session.id)
          closeMobileSider()
        }}
      >
        {content}
      </button>
      <div className={styles.action}>
        <Menu
          options={[
            {
              key: 'rename',
              label: t('sessionItemMenuRenameOption'),
              icon: <IconEditOutline16 />,
              onSelect: () => setEditing(true),
            },
            {
              key: 'pin',
              label: t(pinned ? 'historyUnpin' : 'historyPin'),
              icon: <PinIcon />,
              onSelect: onTogglePin,
            },
            {
              key: 'select',
              label: t('historySelectMany'),
              icon: <IconCheckOutline16 />,
              onSelect: onSelectMany,
            },
            {
              key: 'delete',
              label: t('delete'),
              icon: <IconTrashOutline16 />,
              danger: true,
              onSelect: onDelete,
            },
          ]}
        >
          {({ open, toggle }) => (
            <IconButton
              icon={<IconEllipsisOutline16 />}
              aria-label={t('more')}
              aria-haspopup="menu"
              aria-expanded={open}
              onClick={toggle}
            />
          )}
        </Menu>
      </div>
    </div>
  )
})
