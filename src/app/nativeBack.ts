import { useEffect, useRef } from 'react'

type BackHandler = { priority: number; close: () => void }
const handlers = new Set<BackHandler>()

const onBack = (event: Event) => {
  let top: BackHandler | undefined
  for (const handler of handlers) {
    if (!top || handler.priority >= top.priority) {
      top = handler
    }
  }
  if (top) {
    event.preventDefault()
    top.close()
  }
}

/** Android 系统返回一次只处理最上方的交互层，页面根部仍由系统处理。 */
export const useNativeBack = (open: boolean, priority: number, close: () => void) => {
  const closeRef = useRef(close)
  closeRef.current = close
  useEffect(() => {
    if (!open) {
      return undefined
    }
    const handler = { priority, close: () => closeRef.current() }
    if (!handlers.size) {
      window.addEventListener('ds-native-back', onBack)
    }
    handlers.add(handler)
    return () => {
      handlers.delete(handler)
      if (!handlers.size) {
        window.removeEventListener('ds-native-back', onBack)
      }
    }
  }, [open, priority])
}
