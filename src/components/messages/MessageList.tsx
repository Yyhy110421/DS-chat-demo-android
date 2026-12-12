import { useNativeBack } from '../../app/nativeBack.js'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useIsMobile } from '../../app/viewport.js'
import { useTranslate } from '../../i18n/index.js'
import {
  buildMessageVersions,
  getVisibleMessages,
  type MessageVersions,
} from '../../services/chat/branches.js'
import { clearDraft, startEditDraft } from '../../services/chat/drafts.js'
import { selectMessageVersion, useChatStore } from '../../services/chat/store.js'
import type { Session, UserMessage as UserMessageType } from '../../services/chat/types.js'
import { ChatInput } from '../chatInput/ChatInput.js'
import { Button } from '../base/Button.js'
import { closeSearchPanel } from '../search/searchPanelState.js'
import { AssistantMessage } from './AssistantMessage.js'
import { ScrollToBottomContext } from './scrollContext.js'
import { UserMessage } from './UserMessage.js'
import type { Message } from '../../services/chat/types.js'

/**
 * 会话共用可重试的附件上传失败入口，覆盖当前提问与历史消息中的附件。
 * 点击后按失败的回答重新补传附件并请求。
 */
const getUploadRetryId = (messages: Message[], streaming: boolean) => {
  const last = messages.at(-1)
  return !streaming &&
    last?.role === 'assistant' &&
    last.status === 'error' &&
    last.error?.kind === 'upload' &&
    last.error.retryable
    ? last.id
    : null
}
import styles from './MessageList.module.css'

/** 距底部小于该值时视为在底部，流式内容增长时跟随 */
const STICKY_THRESHOLD = 40
const HISTORY_PAGE_SIZE = 32
const EMPTY_VERSIONS: MessageVersions = { ids: [], index: -1 }

export const MessageList = ({
  session,
  streaming,
  footer,
}: {
  session: Session
  streaming: boolean
  footer: (composer: React.ReactNode) => React.ReactNode
}) => {
  const isMobile = useIsMobile()
  const t = useTranslate()
  const scrollRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const stickyRef = useRef(true)
  const scrollTopRef = useRef(0)
  const restoreScrollRef = useRef<{ messageId: string; top: number } | null>(null)
  const restoreHistoryRef = useRef<{ top: number; height: number } | null>(null)
  const [historyStart, setHistoryStart] = useState<{ sessionId: string; messageId: string }>()
  const [edit, setEdit] = useState<{ sessionId: string; messageId: string; draftKey: symbol }>()
  const lastEditedSession = useRef<string>()
  const messages = useMemo(() => getVisibleMessages(session), [session])
  const latestStart = Math.max(0, messages.length - HISTORY_PAGE_SIZE)
  const savedStart =
    historyStart?.sessionId === session.id
      ? messages.findIndex((message) => message.id === historyStart.messageId)
      : -1
  const editIndex =
    edit?.sessionId === session.id
      ? messages.findIndex((message) => message.id === edit.messageId)
      : -1
  const pageStart = savedStart < 0 ? latestStart : Math.min(latestStart, savedStart)
  const start = editIndex < 0 ? pageStart : Math.min(editIndex, pageStart)
  const firstMessageId = messages[start]?.id
  const activeEdit = editIndex < 0 ? undefined : edit
  if (edit && !activeEdit) {
    setEdit(undefined)
  }
  const draftKey = activeEdit?.draftKey
  useEffect(
    () => () => {
      if (draftKey !== undefined) {
        clearDraft(draftKey)
      }
    },
    [draftKey]
  )
  const beginEdit = useCallback(
    (message: UserMessageType) => {
      if (streaming || useChatStore.getState().importingHistory) {
        return
      }
      lastEditedSession.current = session.id
      setEdit({ sessionId: session.id, messageId: message.id, draftKey: startEditDraft(message) })
    },
    [session.id, streaming]
  )
  const closeEdit = useCallback(() => setEdit(undefined), [])
  useNativeBack(Boolean(activeEdit), 20, closeEdit)
  const showEarlier = () => {
    const scroll = scrollRef.current
    const content = contentRef.current
    const first = messages[Math.max(0, start - HISTORY_PAGE_SIZE)]
    if (scroll && content && first && start > 0) {
      restoreHistoryRef.current = { top: scroll.scrollTop, height: content.offsetHeight }
      stickyRef.current = false
      setHistoryStart({ sessionId: session.id, messageId: first.id })
    }
  }
  const [previousVersions, setPreviousVersions] = useState(() =>
    buildMessageVersions(session, new Map())
  )
  const versions = useMemo(
    () => buildMessageVersions(session, previousVersions),
    [session, previousVersions]
  )
  if (versions !== previousVersions) {
    setPreviousVersions(versions)
  }
  const firstVersions = firstMessageId ? versions.get(firstMessageId)?.ids : undefined
  const lastMessageId = messages.at(-1)?.id
  const scrollToBottom = useCallback(() => {
    const el = scrollRef.current
    if (el && stickyRef.current) {
      el.scrollTop = el.scrollHeight
      scrollTopRef.current = el.scrollTop
    }
  }, [])

  // 内容、键盘和输入框高度变化时，继续遵循当前跟随状态。
  useLayoutEffect(() => {
    const content = contentRef.current
    const scroll = scrollRef.current
    if (!content || !scroll) {
      return
    }
    const observer = new ResizeObserver(scrollToBottom)
    observer.observe(content)
    observer.observe(scroll)
    return () => observer.disconnect()
  }, [isMobile, scrollToBottom])

  useLayoutEffect(() => {
    const history = restoreHistoryRef.current
    const scroll = scrollRef.current
    const content = contentRef.current
    if (history && scroll && content) {
      scroll.scrollTop = history.top + content.offsetHeight - history.height
      scrollTopRef.current = scroll.scrollTop
      restoreHistoryRef.current = null
    }
  }, [firstMessageId, session.id])

  // 切换版本后将选择器留在原位置，避免回答长短变化导致操作区跳出视口。
  useLayoutEffect(() => {
    const anchor = restoreScrollRef.current
    const scroll = scrollRef.current
    if (anchor && scroll) {
      const switcher = scroll.querySelector<HTMLElement>(
        `[data-message-version="${CSS.escape(anchor.messageId)}"]`
      )
      if (switcher) {
        scroll.scrollTop += switcher.getBoundingClientRect().top - anchor.top
      }
      restoreScrollRef.current = null
      return
    }
    stickyRef.current = true
    scrollToBottom()
  }, [session.id, lastMessageId, scrollToBottom])

  useEffect(closeSearchPanel, [session.id, lastMessageId])

  const selectVersion = useCallback(
    (messageId: string, anchorTop: number) => {
      if (streaming) {
        return
      }
      restoreScrollRef.current = { messageId, top: anchorTop }
      stickyRef.current = false
      const startId =
        firstMessageId && !firstVersions?.includes(messageId) ? firstMessageId : messageId
      setHistoryStart({ sessionId: session.id, messageId: startId })
      closeSearchPanel()
      selectMessageVersion(session.id, messageId)
    },
    [firstMessageId, firstVersions, session.id, streaming]
  )

  // 跨移动端断点时切换滚动层，并保持输入框及当前阅读位置。
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) {
      return
    }
    if (stickyRef.current) {
      scrollToBottom()
    } else {
      el.scrollTop = scrollTopRef.current
    }
    const onScroll = () => {
      const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < STICKY_THRESHOLD
      // 仅在用户向上滚动时停止跟随底部，布局或内容增高时保持跟随状态。
      if (nearBottom) {
        stickyRef.current = true
      } else if (el.scrollTop < scrollTopRef.current) {
        stickyRef.current = false
      }
      scrollTopRef.current = el.scrollTop
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => el.removeEventListener('scroll', onScroll)
  }, [isMobile, scrollToBottom])

  const lastIndex = messages.length - 1
  const uploadRetryId = getUploadRetryId(messages, streaming)
  return (
    <ScrollToBottomContext.Provider value={scrollToBottom}>
      <div ref={isMobile ? undefined : scrollRef} className={styles.container}>
        <div ref={isMobile ? scrollRef : undefined} className={styles.scroll}>
          <div ref={contentRef} className={styles.column}>
            {start > 0 ? (
              <div className={styles.history}>
                <Button size="s" variant="outlined" onClick={showEarlier}>
                  {t('showEarlierMessages')}
                </Button>
              </div>
            ) : null}
            {messages.slice(start).map((message, offset) => {
              const index = start + offset
              return message.role === 'user' ? (
                <UserMessage
                  key={message.id}
                  sessionId={session.id}
                  message={message}
                  retryUploadId={uploadRetryId}
                  isFirst={index === 0}
                  isLast={index === lastIndex || index === lastIndex - 1}
                  busy={streaming}
                  versions={versions.get(message.id) ?? EMPTY_VERSIONS}
                  onSelectVersion={selectVersion}
                  editor={
                    activeEdit?.messageId === message.id ? (
                      <ChatInput
                        sessionId={session.id}
                        edit={{ ...activeEdit, onClose: closeEdit }}
                      />
                    ) : undefined
                  }
                  onEdit={beginEdit}
                />
              ) : (
                <AssistantMessage
                  key={message.id}
                  sessionId={session.id}
                  message={message}
                  isLast={index === lastIndex}
                  streaming={streaming && index === lastIndex}
                  busy={streaming}
                  versions={versions.get(message.id) ?? EMPTY_VERSIONS}
                  onSelectVersion={selectVersion}
                />
              )
            })}
          </div>
        </div>
        {footer(
          activeEdit ? null : (
            <ChatInput
              sessionId={session.id}
              autoFocus={lastEditedSession.current !== session.id}
            />
          )
        )}
      </div>
    </ScrollToBottomContext.Provider>
  )
}
