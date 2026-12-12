import { useNativeBack } from '../../app/nativeBack.js'
import clsx from 'clsx'
import { useEffect, useMemo, useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import {
  IconCloseOutline16,
  IconPanelLeftOutline16,
  IconSearchOutline16,
  IconSettingsOutline16,
  NewChatIcon,
} from '../base/icons.js'
import { setSessionPinned, setSiderCollapsed, useSettings } from '../../services/settings.js'
import { groupSessions } from '../../services/chat/sessionGroups.js'
import { newChat, removeSessions, useChatStore } from '../../services/chat/store.js'
import type { SessionSummary } from '../../services/chat/types.js'
import { Button } from '../base/Button.js'
import { IconButton } from '../base/IconButton.js'
import { Modal } from '../base/Modal.js'
import { showToast } from '../base/toastState.js'
import { openSettings } from '../settings/settingsDialogState.js'
import { closeMobileSider, useMobileSider } from './mobileSiderState.js'
import { SessionItem } from './SessionItem.js'
import { useHistorySearch } from './useHistorySearch.js'
import styles from './Sider.module.css'

/** 展开的侧边栏：名称与收起按钮、开启新对话、按时间分组的会话列表、底部设置；移动端放在抽屉里，收起按钮关闭抽屉 */
export const Sider = ({ mobile = false }: { mobile?: boolean }) => {
  const t = useTranslate()
  const sessions = useChatStore((state) => state.sessions)
  const activeId = useChatStore((state) => state.activeId)
  const importing = useChatStore((state) => state.importingHistory)
  const pinnedIds = useSettings((state) => state.pinnedSessionIds)
  const [now, setNow] = useState(Date.now)
  const [query, setQuery] = useState('')
  const [selectedIds, setSelectedIds] = useState<Set<string> | null>(null)
  const [deleting, setDeleting] = useState<string[] | null>(null)
  const [deletePending, setDeletePending] = useState(false)
  const selectionMode = selectedIds !== null
  useNativeBack(mobile, 50, () => {
    if (deletePending) {
      return
    }
    if (selectionMode) {
      setSelectedIds(null)
    } else if (query) {
      setQuery('')
    } else {
      closeMobileSider()
    }
  })
  const selectedCount = selectedIds?.size ?? 0
  const searching = query.trim()
  const results = useHistorySearch(sessions, searching, importing || deletePending)
  const sessionById = useMemo(
    () => new Map(sessions.map((session) => [session.id, session])),
    [sessions]
  )
  const pinnedIdSet = useMemo(() => new Set(pinnedIds), [pinnedIds])
  const searchStatus = results?.status ?? 'pending'
  const groups = useMemo(() => {
    const pinned = pinnedIds.flatMap((id) => {
      const session = sessionById.get(id)
      return session ? [session] : []
    })
    const dated = groupSessions(
      sessions.filter((session) => !pinnedIdSet.has(session.id)),
      now,
      t
    )
    return pinned.length
      ? [{ key: 'pinned', label: t('historyPinned'), sessions: pinned }, ...dated]
      : dated
  }, [now, pinnedIds, pinnedIdSet, sessionById, sessions, t])

  useEffect(() => {
    setSelectedIds((ids) => {
      if (!ids || importing) {
        return null
      }
      const existing = new Set([...ids].filter((id) => sessionById.has(id)))
      return existing.size === ids.size ? ids : existing
    })
    if (importing) {
      setDeleting(null)
    }
  }, [importing, sessionById])

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const refresh = () => {
      clearTimeout(timer)
      const time = Date.now()
      setNow(time)
      const midnight = new Date(time).setHours(24, 0, 0, 0)
      timer = setTimeout(refresh, midnight - time)
    }
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        refresh()
      }
    }
    refresh()
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('focus', refresh)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('focus', refresh)
    }
  }, [])

  const renderSession = (session: SessionSummary, excerpt?: string) => {
    const { id } = session
    const pinned = pinnedIdSet.has(id)
    return (
      <SessionItem
        key={id}
        session={session}
        active={id === activeId}
        pinned={pinned}
        excerpt={excerpt}
        selected={selectedIds?.has(id)}
        onTogglePin={() => setSessionPinned(id, !pinned)}
        onSelectMany={() => setSelectedIds(new Set([id]))}
        onToggleSelected={() =>
          setSelectedIds((ids) => {
            if (!ids) {
              return ids
            }
            const next = new Set(ids)
            if (next.has(id)) {
              next.delete(id)
            } else {
              next.add(id)
            }
            return next
          })
        }
        onDelete={() => setDeleting([id])}
      />
    )
  }

  const confirmDelete = async () => {
    if (!deleting || deletePending || importing) {
      return
    }
    setDeletePending(true)
    try {
      const failed = await removeSessions(deleting)
      if (failed.length) {
        showToast(
          deleting.length === 1
            ? { key: 'sessionDeleteFailed', type: 'error' }
            : { key: 'historyBatchDeleteFailed', params: { count: failed.length }, type: 'error' }
        )
      }
      if (selectionMode) {
        setSelectedIds((ids) => (ids && failed.length ? new Set(failed) : null))
      }
      setDeleting(null)
    } finally {
      setDeletePending(false)
    }
  }

  return (
    <div className={clsx(styles.sider, mobile && styles.mobile)}>
      <div className={styles.top}>
        <div className={styles.appName}>{t('appName')}</div>
        <IconButton
          size="m"
          icon={<IconPanelLeftOutline16 />}
          tooltip={t('collapseSiderbarButton')}
          tooltipPlacement="bottom"
          onClick={() => (mobile ? closeMobileSider() : setSiderCollapsed(true))}
        />
      </div>
      <button
        type="button"
        className={styles.newChat}
        onClick={() => {
          newChat()
          closeMobileSider()
        }}
      >
        <span className={styles.newChatIcon}>
          <NewChatIcon />
        </span>
        {t('newChat')}
      </button>
      <div className={styles.historyTools}>
        <div className={styles.search}>
          <span className={styles.searchIcon} aria-hidden="true">
            <IconSearchOutline16 />
          </span>
          <input
            type="text"
            inputMode="search"
            enterKeyHint="search"
            autoComplete="off"
            spellCheck={false}
            className={styles.searchInput}
            aria-label={t('historySearch')}
            placeholder={t('historySearch')}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
                setQuery('')
              }
            }}
          />
          {query ? (
            <IconButton
              icon={<IconCloseOutline16 />}
              aria-label={t('historyClearSearch')}
              onClick={() => setQuery('')}
            />
          ) : null}
        </div>
        {!selectionMode && sessions.length ? (
          <Button
            size="s"
            variant="outlined"
            disabled={importing}
            onClick={() => setSelectedIds(new Set())}
          >
            {t('historySelectMany')}
          </Button>
        ) : null}
      </div>
      <div className={styles.listWrap}>
        <div className={styles.list}>
          {searching ? (
            <div className={styles.section}>
              <div className={styles.sectionHeader}>{t('historySearchResults')}</div>
              {results?.matches.map(({ id, excerpt }) => {
                const session = sessionById.get(id)
                return session ? renderSession(session, excerpt) : null
              })}
              {searchStatus !== 'done' || !results?.matches.length ? (
                <div className={styles.historyStatus} role="status">
                  {t(
                    searchStatus === 'failed'
                      ? 'historySearchFailed'
                      : searchStatus === 'done'
                        ? 'historySearchEmpty'
                        : 'historySearching'
                  )}
                </div>
              ) : null}
            </div>
          ) : (
            groups.map((group) => (
              <div key={group.key} className={styles.section}>
                <div className={styles.sectionHeader}>{group.label}</div>
                {group.sessions.map((session) => renderSession(session))}
              </div>
            ))
          )}
        </div>
      </div>
      {selectionMode ? (
        <div className={styles.selectionBar}>
          <span aria-live="polite">{t('historySelectedCount', { count: selectedCount })}</span>
          <Button
            size="s"
            variant="outlined"
            disabled={deletePending}
            onClick={() => setSelectedIds(null)}
          >
            {t('cancel')}
          </Button>
          <Button
            size="s"
            variant="dangerOutlined"
            disabled={!selectedCount || importing || deletePending}
            onClick={() => setDeleting([...(selectedIds ?? [])])}
          >
            {t('delete')}
          </Button>
        </div>
      ) : null}
      <div className={styles.bottom}>
        <button type="button" className={styles.settings} onClick={() => openSettings()}>
          <span className={styles.settingsIcon}>
            <IconSettingsOutline16 />
          </span>
          <span className={styles.settingsLabel}>{t('settings')}</span>
        </button>
      </div>
      {deleting ? (
        <Modal
          title={t(deleting.length === 1 ? 'deleteSessionModalContentTitle' : 'historyDeleteTitle')}
          onClose={() => {
            if (!deletePending) {
              setDeleting(null)
            }
          }}
          footer={
            <>
              <Button variant="outlined" disabled={deletePending} onClick={() => setDeleting(null)}>
                {t('cancel')}
              </Button>
              <Button
                variant="danger"
                disabled={deletePending || importing}
                onClick={confirmDelete}
              >
                {t('delete')}
              </Button>
            </>
          }
        >
          {deleting.length === 1
            ? t('deleteSessionWithFilesDescription')
            : t('historyDeleteDescription', { count: deleting.length })}
        </Modal>
      ) : null}
    </div>
  )
}

/** 移动端抽屉：浮在页面上方，点空白区域关闭。 */
export const MobileSider = () => {
  const open = useMobileSider((state) => state.open)
  if (!open) {
    return null
  }
  return (
    <>
      <div className={styles.drawerMask} onClick={closeMobileSider} />
      <div className={styles.drawer}>
        <Sider mobile />
      </div>
    </>
  )
}
