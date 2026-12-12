import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import { throwIfAborted } from '../../utils/abort.js'
import { loadSession } from './db.js'
import { getReplyText } from './reply.js'
import type { Session, SessionSummary } from './types.js'

type SearchDocument = Pick<SessionSummary, 'id' | 'createdAt' | 'updatedAt'> & {
  texts: string[]
}

interface SearchDB extends DBSchema {
  documents: { key: string; value: SearchDocument }
}

export type HistoryMatch = { id: string; excerpt?: string }

let connection: Promise<IDBPDatabase<SearchDB> | null> | undefined
let generation = 0
let resetting = Promise.resolve()

const getSearchDB = () =>
  (connection ??= Promise.resolve()
    .then(() =>
      openDB<SearchDB>('chat-demo-history-search', 1, {
        upgrade(db) {
          db.createObjectStore('documents', { keyPath: 'id' })
        },
      })
    )
    .catch(() => null))

export const clearHistorySearch = () => {
  generation++
  resetting = resetting.then(async () => {
    const db = await getSearchDB()
    try {
      await db?.clear('documents')
    } catch {
      // 不再读取可能属于上一次导入的索引；聊天记录仍可实时搜索。
      db?.close()
      connection = Promise.resolve(null)
    }
  })
}

export const removeHistorySearchDocument = async (id: string) => {
  generation++
  const db = await getSearchDB()
  await db?.delete('documents', id).catch(() => {})
}

const excerptAt = (text: string, index: number, length: number) => {
  const start = Math.max(0, index - 18)
  const end = Math.min(text.length, Math.max(start + 70, index + Math.min(length, 62)))
  return `${start > 0 ? '…' : ''}${text.slice(start, end).replace(/\s+/g, ' ')}${end < text.length ? '…' : ''}`
}

type SearchOptions = {
  signal: AbortSignal
  getCachedSession: (id: string) => Session | undefined
  isStreaming: (id: string) => boolean
  onMatch: (match: HistoryMatch) => void
}

/** 索引只保留问答正文，首次按需逐会话建立，后续搜索复用本地索引。 */
export const searchHistory = async (
  sessions: SessionSummary[],
  query: string,
  { signal, getCachedSession, isStreaming, onMatch }: SearchOptions
) => {
  const needle = query.trim().toLowerCase()
  if (!needle) {
    return
  }

  const activeGeneration = generation
  await resetting
  const db = await getSearchDB()
  for (const [index, summary] of sessions.entries()) {
    throwIfAborted(signal)
    if (activeGeneration !== generation) {
      return
    }
    if (index > 0 && index % 8 === 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
      throwIfAborted(signal)
      if (activeGeneration !== generation) {
        return
      }
    }

    if (summary.title.toLowerCase().includes(needle)) {
      onMatch({ id: summary.id })
      continue
    }
    const streaming = isStreaming(summary.id)
    const document = streaming
      ? undefined
      : await db?.get('documents', summary.id).catch(() => undefined)
    throwIfAborted(signal)
    if (activeGeneration !== generation) {
      return
    }
    const valid =
      document?.createdAt === summary.createdAt && document.updatedAt === summary.updatedAt
    let texts = valid ? document.texts : undefined
    if (!texts) {
      const session = getCachedSession(summary.id) ?? (await loadSession(summary.id))
      throwIfAborted(signal)
      if (activeGeneration !== generation) {
        return
      }
      if (!session) {
        continue
      }
      texts = session.messages.flatMap((message) => {
        const text = message.role === 'user' ? message.content : getReplyText(message)
        return text ? [text] : []
      })
      if (
        !streaming &&
        !isStreaming(summary.id) &&
        session.createdAt === summary.createdAt &&
        session.updatedAt === summary.updatedAt
      ) {
        const document = {
          id: summary.id,
          createdAt: session.createdAt,
          updatedAt: session.updatedAt,
          texts,
        }
        await db?.put('documents', document).catch(() => {})
      }
    }
    throwIfAborted(signal)
    if (activeGeneration !== generation) {
      return
    }
    for (const text of texts) {
      const offset = text.toLowerCase().indexOf(needle)
      if (offset >= 0) {
        onMatch({ id: summary.id, excerpt: excerptAt(text, offset, needle.length) })
        break
      }
    }
  }
}
