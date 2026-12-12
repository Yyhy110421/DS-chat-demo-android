import type { Message, Session } from './types.js'

/** 移除旧版合成摘要节点，并从可用的原始消息接续其链接。 */
const removeLegacySummaries = (session: Session): Session => {
  const summaries = new Map(
    session.messages.filter((message) => message.isSummary).map((message) => [message.id, message])
  )
  if (!summaries.size && !session.compressed && !session.compactionPoints) {
    return session
  }

  const skipSummary = (id: string | null | undefined, link: 'parentId' | 'selectedChildId') => {
    let remaining = summaries.size
    while (id && summaries.has(id)) {
      if (remaining-- === 0) {
        return undefined
      }
      id = summaries.get(id)?.[link]
    }
    return id
  }
  const history = { ...session }
  delete history.compressed
  delete history.compactionPoints
  return {
    ...history,
    rootMessageId:
      session.rootMessageId === undefined
        ? undefined
        : (skipSummary(session.rootMessageId, 'selectedChildId') ?? null),
    messages: session.messages.flatMap((message) => {
      if (summaries.has(message.id)) {
        return []
      }
      const parentId = skipSummary(message.parentId, 'parentId')
      const selectedChildId = skipSummary(message.selectedChildId, 'selectedChildId') ?? undefined
      return [
        message.parentId === parentId && message.selectedChildId === selectedChildId
          ? message
          : { ...message, parentId, selectedChildId },
      ]
    }),
  }
}

/** 将线性消息列表规范化为单分支，保留消息 ID、内容及时间。 */
export const normalizeSession = (session: Session): Session =>
  session.rootMessageId !== undefined
    ? session
    : {
        ...session,
        rootMessageId: session.messages[0]?.id ?? null,
        messages: session.messages.map((message, index, messages) => ({
          ...message,
          parentId: messages[index - 1]?.id ?? null,
          selectedChildId: messages[index + 1]?.id,
        })),
      }

/** 展示内容与请求上下文共用当前选中的分支路径。 */
export const getVisibleMessages = (session: Session): Message[] => {
  if (session.rootMessageId === undefined) {
    return session.messages
  }
  const byId = new Map(session.messages.map((message) => [message.id, message]))
  const path: Message[] = []
  let id = session.rootMessageId
  while (id) {
    const message = byId.get(id)
    if (!message) {
      break
    }
    path.push(message)
    byId.delete(id)
    id = message.selectedChildId ?? null
  }
  return path
}

export type MessageVersions = { ids: string[]; index: number }

/** 一次遍历收集兄弟版本；版本列表未变化时复用旧对象与索引，避免流式正文更新重绘历史消息。 */
export const buildMessageVersions = (
  session: Session,
  previous: ReadonlyMap<string, MessageVersions>
): ReadonlyMap<string, MessageVersions> => {
  const groups = new Map<string | null | undefined, string[]>()
  for (const message of session.messages) {
    const key = session.rootMessageId === undefined ? message.id : message.parentId
    const ids = groups.get(key)
    if (ids) {
      ids.push(message.id)
    } else {
      groups.set(key, [message.id])
    }
  }

  const versions = new Map<string, MessageVersions>()
  let unchanged = previous.size === session.messages.length
  for (const ids of groups.values()) {
    const cachedIds = previous.get(ids[0])?.ids
    const stableIds =
      cachedIds?.length === ids.length && ids.every((id, index) => id === cachedIds[index])
        ? cachedIds
        : ids
    ids.forEach((id, index) => {
      const cached = previous.get(id)
      const version =
        cached?.ids === stableIds && cached.index === index ? cached : { ids: stableIds, index }
      versions.set(id, version)
      if (version !== cached) {
        unchanged = false
      }
    })
  }
  return unchanged ? previous : versions
}

/** 新消息挂在指定父节点下，并选择新分支；原节点与其后续对话保持不变。 */
export const appendBranch = (
  original: Session,
  parentId: string | null,
  messages: Message[]
): Session => {
  const session = normalizeSession(original)
  const first = messages[0]
  if (!first) {
    return session
  }
  return {
    ...session,
    rootMessageId: parentId === null ? first.id : session.rootMessageId,
    messages: [
      ...session.messages.map((message) =>
        message.id === parentId ? { ...message, selectedChildId: first.id } : message
      ),
      ...messages.map((message, index) => ({
        ...message,
        parentId: messages[index - 1]?.id ?? parentId,
        selectedChildId: messages[index + 1]?.id,
      })),
    ],
  }
}

/** 仅允许切换当前路径上某一节点的兄弟版本，恢复该版本已选中的后续分支。 */
export const selectVersion = (original: Session, messageId: string): Session => {
  const session = normalizeSession(original)
  const message = session.messages.find((item) => item.id === messageId)
  if (!message || !getVisibleMessages(session).some((item) => item.parentId === message.parentId)) {
    return original
  }
  return {
    ...session,
    rootMessageId: message.parentId === null ? message.id : session.rootMessageId,
    messages: session.messages.map((item) =>
      item.id === message.parentId ? { ...item, selectedChildId: message.id } : item
    ),
  }
}

/** 旧版在未回答的提问后发送，会写成 USER → USER → ASSISTANT。
 * 两个问题都保留为同级版本，当前路径沿用原先的选择。其他不合法结构不猜测修复。 */
export const recoverQuestionVersions = (session: Session): Session => {
  const byId = new Map(session.messages.map((message) => [message.id, message]))
  const answered = new Set(
    session.messages.filter((m) => m.role === 'assistant').map((m) => m.parentId)
  )
  const parents = new Map<string, string | null>()
  const selection = new Map<string, string>()
  for (const question of session.messages) {
    if (question.role !== 'user' || !question.parentId || !answered.has(question.id)) {
      continue
    }
    const previous = byId.get(question.parentId)
    if (previous?.role !== 'user' || previous.id === question.id) {
      continue
    }
    if (previous.parentId && byId.get(previous.parentId)?.role !== 'assistant') {
      continue
    }
    parents.set(question.id, previous.parentId ?? null)
    if (previous.selectedChildId === question.id) {
      selection.set(previous.id, question.id)
    }
  }
  if (!parents.size) {
    return session
  }
  return {
    ...session,
    rootMessageId: selection.get(session.rootMessageId ?? '') ?? session.rootMessageId,
    messages: session.messages.map((message) => {
      if (parents.has(message.id)) {
        return { ...message, parentId: parents.get(message.id) ?? null }
      }
      if (selection.has(message.id)) {
        return { ...message, selectedChildId: undefined }
      }
      const selectedChildId = selection.get(message.selectedChildId ?? '')
      return selectedChildId ? { ...message, selectedChildId } : message
    }),
  }
}

export const restoreOriginalMessages = (session: Session) =>
  recoverQuestionVersions(normalizeSession(removeLegacySummaries(session)))
