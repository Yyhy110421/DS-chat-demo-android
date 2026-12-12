import type { MouseEvent } from 'react'
import { hasNativeSaver } from '../../utils/saveBlob.js'
import { saveOriginalFile } from './saveOriginal.js'
import { useEffect, useState } from 'react'
import { getFileViewType, isImage } from '../../services/attachments.js'
import { loadFile } from '../../services/chat/db.js'
import { loadImageThumbnail } from '../../services/imageThumbnail.js'

const createViewUrl = (original: Blob, type: string) => {
  const blob = original.slice(0, original.size, type || 'application/octet-stream')
  if (type !== 'image/svg+xml') {
    return URL.createObjectURL(blob)
  }
  // SVG 缩略图用 data: 地址，单独打开图片时也与应用隔离。
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

type FileViewOptions = { mimeType?: string; loadImage?: boolean; thumbnail?: boolean }

/** 草稿传 File，已发送的附件传 IndexedDB 原件 ID。 */
export const useFileView = (
  source: File | string,
  name: string,
  { mimeType, loadImage = true, thumbnail = false }: FileViewOptions = {}
) => {
  const type = getFileViewType(name, mimeType)
  const image = isImage(type)
  const shouldLoad = !image || loadImage
  const [state, setState] = useState<{
    source: File | string
    type: string
    url: string | null
    isThumbnail: boolean
  }>()
  useEffect(() => {
    if (!shouldLoad) {
      return undefined
    }
    const controller = new AbortController()
    const { signal } = controller
    const readOriginal = () =>
      typeof source === 'string' ? loadFile(source) : Promise.resolve(source)
    const file =
      thumbnail && image && typeof source === 'string'
        ? loadImageThumbnail(source, type, readOriginal, signal)
        : readOriginal().then((blob) => (blob ? { blob, isThumbnail: false } : undefined))
    const pending = file
      .then(async (view) => ({
        url: view && !signal.aborted ? await createViewUrl(view.blob, type) : null,
        isThumbnail: view?.isThumbnail ?? false,
      }))
      .catch(() => ({ url: null, isThumbnail: false }))
    void pending.then((view) => {
      if (!signal.aborted) {
        setState({ source, type, ...view })
      }
    })
    return () => {
      controller.abort()
      void pending.then(({ url }) => {
        if (url?.startsWith('blob:')) {
          URL.revokeObjectURL(url)
        }
      })
    }
  }, [source, type, shouldLoad, image, thumbnail])

  const current = shouldLoad && state?.source === source && state.type === type ? state : undefined
  const url = current?.url
  // 图片改在应用内预览：WebView 里 target="_blank" 会新开标签且没有返回路径。
  const saveOriginal = (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault()
    void saveOriginalFile(source, name)
  }
  const action = hasNativeSaver()
    ? { onClick: saveOriginal, download: name }
    : type === 'application/pdf'
      ? { target: '_blank', rel: 'noreferrer' }
      : { download: name }
  return {
    url,
    image,
    isThumbnail: current?.isThumbnail ?? false,
    link:
      url === null
        ? { href: '#', onClick: saveOriginal }
        : url && !image
          ? { href: url, ...action }
          : undefined,
  }
}
