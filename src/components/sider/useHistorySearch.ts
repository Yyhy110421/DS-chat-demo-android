import { useEffect, useState } from 'react'
import { searchHistory, type HistoryMatch } from '../../services/chat/historySearch.js'
import { useChatStore } from '../../services/chat/store.js'
import type { SessionSummary } from '../../services/chat/types.js'

type SearchState = {
  query: string
  status: 'pending' | 'done' | 'failed'
  matches: HistoryMatch[]
}

export const useHistorySearch = (sessions: SessionSummary[], query: string, paused: boolean) => {
  const [results, setResults] = useState<SearchState | null>(null)
  const streaming = useChatStore((state) => state.streaming)

  useEffect(() => {
    if (!query || paused) {
      return
    }

    const controller = new AbortController()
    const matches: HistoryMatch[] = []
    setResults({ query, status: 'pending', matches: [] })
    const timer = setTimeout(async () => {
      try {
        await searchHistory(sessions, query, {
          signal: controller.signal,
          getCachedSession: (id) => {
            const { sessionCache } = useChatStore.getState()
            return Object.hasOwn(sessionCache, id) ? sessionCache[id] : undefined
          },
          isStreaming: (id) => Object.hasOwn(useChatStore.getState().streaming, id),
          onMatch: (match) => {
            matches.push(match)
            if (matches.length % 20 === 0) {
              setResults({ query, status: 'pending', matches: matches.slice() })
            }
          },
        })
        if (!controller.signal.aborted) {
          setResults({ query, status: 'done', matches })
        }
      } catch {
        if (!controller.signal.aborted) {
          setResults({ query, status: 'failed', matches })
        }
      }
    }, 250)

    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [paused, query, sessions, streaming])

  return !paused && results?.query === query ? results : null
}
