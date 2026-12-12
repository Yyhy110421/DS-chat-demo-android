import { translate } from '../i18n/index.js'

/** 导出结果的处理方式 */
export type SaveMethod = 'share' | 'download' | 'native' | 'cancelled'

type ShareNavigator = Navigator & {
  canShare?: (data?: ShareData) => boolean
  share?: (data?: ShareData) => Promise<void>
}

/** Android 壳（MainActivity）注入的 JS 桥；纯浏览器里没有这个对象 */
type NativeSaver = {
  ensureDownloadAccess: () => boolean
  beginSave: (name: string, mime: string, size: number) => string
  appendSave: (base64: string) => string
  finishSave: () => string
  cancelSave: () => void
}

const nativeSaver = (): NativeSaver | undefined => {
  const bridge = (window as unknown as Record<string, NativeSaver | undefined>)['DSNative']
  return bridge && typeof bridge.beginSave === 'function' ? bridge : undefined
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

const requestAccess = (bridge: NativeSaver) =>
  new Promise<void>((resolve, reject) => {
    const finish = (granted: boolean) => {
      clearTimeout(timer)
      window.removeEventListener('ds-download-access', onAccess)
      if (granted) {
        resolve()
      } else {
        reject(new Error(translate('downloadAccessDenied')))
      }
    }
    const onAccess = (event: Event) => finish((event as CustomEvent<boolean>).detail === true)
    const timer = setTimeout(() => finish(false), 120_000)
    window.addEventListener('ds-download-access', onAccess)
    try {
      if (bridge.ensureDownloadAccess()) {
        finish(true)
      }
    } catch {
      finish(false)
    }
  })

// 192 KiB 编码后最多为 256 KiB，避免整份 ZIP 在 WebView 与 Java 中同时展开。
const CHUNK_BYTES = 192 * 1024
let transferring = false

export const hasNativeSaver = () => Boolean(nativeSaver())

const saveViaNative = async (blob: Blob, name: string): Promise<SaveMethod | undefined> => {
  const bridge = nativeSaver()
  if (!bridge) {
    return undefined
  }
  if (transferring) {
    throw new Error(translate('downloadBusy'))
  }
  transferring = true
  let started = false
  try {
    await requestAccess(bridge)
    const check = (status: string) => {
      if (status !== 'ok') {
        throw new Error(translate('downloadWriteFailed'))
      }
    }
    check(bridge.beginSave(name, blob.type || 'application/octet-stream', blob.size))
    started = true
    for (let offset = 0; offset < blob.size; offset += CHUNK_BYTES) {
      check(bridge.appendSave(await toBase64(blob.slice(offset, offset + CHUNK_BYTES))))
    }
    check(bridge.finishSave())
    started = false
    return 'native'
  } finally {
    transferring = false
    if (started) {
      bridge.cancelSave()
    }
  }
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
      // 取消分享不代表文件已经保存。
      if (error instanceof DOMException && error.name === 'AbortError') {
        return 'cancelled'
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
