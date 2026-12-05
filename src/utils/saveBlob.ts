/** 导出结果的处理方式 */
export type SaveMethod = 'share' | 'download' | 'native'

type ShareNavigator = Navigator & {
  canShare?: (data?: ShareData) => boolean
  share?: (data?: ShareData) => Promise<void>
}

/** Android 壳（MainActivity）注入的 JS 桥；纯浏览器里没有这个对象 */
type NativeSaver = {
  saveFile: (base64: string, name: string, mime: string) => string
}

const nativeSaver = (): NativeSaver | undefined => {
  const bridge = (window as unknown as Record<string, NativeSaver | undefined>)['DSNative']
  return bridge && typeof bridge.saveFile === 'function' ? bridge : undefined
}

const toBase64 = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const text = String(reader.result ?? '')
      const comma = text.indexOf(',')
      resolve(comma >= 0 ? text.slice(comma + 1) : text)
    }
    reader.onerror = () => reject(reader.error ?? new Error('读取文件失败'))
    reader.readAsDataURL(blob)
  })

/**
 * 把字节交给 Android 壳写进系统的「下载」目录。
 * 只要装了 APK 就必须走这条通道：WebView 没有下载管理器，<a download> 点了永远没反应，
 * 所以原生桥失败时要立刻抛错让用户看见真实原因，绝不静默降级成「什么都没发生」。
 */
const saveViaNative = async (blob: Blob, name: string): Promise<SaveMethod | undefined> => {
  const bridge = nativeSaver()
  if (!bridge) return undefined
  const mime = blob.type || 'application/octet-stream'
  let result: string
  try {
    result = bridge.saveFile(await toBase64(blob), name, mime)
  } catch (error) {
    throw new Error(describe(error))
  }
  if (typeof result === 'string' && result.startsWith('ok')) return 'native'
  throw new Error(typeof result === 'string' && result.length > 0 ? result : '原生保存未返回结果')
}

const describe = (error: unknown): string => {
  if (error instanceof Error) return error.message
  const text = String(error ?? '')
  return text.length > 0 ? text : '未知错误'
}

/**
 * 保存一段二进制内容。
 * 顺序：Android 原生桥（写进「下载」目录）→ 系统分享（可“保存到文件”或发微信）→ <a download>。
 * WebView 没有下载管理器，<a download> 点了没反应，所以它只能是最后兜底。
 */
export const saveBlob = async (blob: Blob, name: string): Promise<SaveMethod> => {
  const native = await saveViaNative(blob, name)
  if (native) {
    return native
  }
  const nav = navigator as ShareNavigator
  if (typeof File === 'function' && nav.share) {
    try {
      const file = new File([blob], name, { type: blob.type || 'application/octet-stream' })
      if (nav.canShare?.({ files: [file] })) {
        await nav.share({ files: [file], title: name })
        return 'share'
      }
    } catch (error) {
      // 用户点了取消不算失败，继续往下走没有意义，直接当作已处理
      if (error instanceof DOMException && error.name === 'AbortError') {
        return 'share'
      }
    }
  }
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.rel = 'noopener'
  link.style.display = 'none'
  // 必须挂到 DOM 上，否则部分 WebView / Safari 里 click() 不触发下载
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
  return 'download'
}
