const THUMBNAIL_EDGE = 256
const CACHE_LIMIT = 64
const PNG_HEADER_LIMIT = 64 * 1024
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const PNG_ANIMATION = 0x6163544c
const PNG_IMAGE_DATA = 0x49444154

const cache = new Map<string, Blob>()
let generation = 0
let queue = Promise.resolve()

export const clearImageThumbnails = () => {
  generation++
  cache.clear()
}

const readCached = (key: string) => {
  const blob = cache.get(key)
  if (blob) {
    cache.delete(key)
    cache.set(key, blob)
  }
  return blob
}

const isStillImage = async (blob: Blob, type: string) => {
  if (type === 'image/jpeg') {
    const header = new Uint8Array(await blob.slice(0, 3).arrayBuffer())
    return header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff
  }
  // 动画 PNG 在第一段图像数据前声明 acTL；无法确定时保留原图。
  const header = new Uint8Array(await blob.slice(0, PNG_HEADER_LIMIT).arrayBuffer())
  if (!PNG_SIGNATURE.every((byte, index) => header[index] === byte)) {
    return false
  }
  const chunks = new DataView(header.buffer)
  for (let offset = PNG_SIGNATURE.length; offset + 8 <= header.length; ) {
    const kind = chunks.getUint32(offset + 4)
    if (kind === PNG_ANIMATION) {
      return false
    }
    if (kind === PNG_IMAGE_DATA) {
      return true
    }
    offset += 12 + chunks.getUint32(offset)
  }
  return false
}

const createThumbnail = async (image: Blob, type: string, signal: AbortSignal) => {
  if (!(await isStillImage(image, type)) || signal.aborted) {
    return null
  }
  const bitmap = await createImageBitmap(image)
  let canvas: HTMLCanvasElement
  try {
    if (signal.aborted || Math.max(bitmap.width, bitmap.height) <= THUMBNAIL_EDGE) {
      return null
    }
    const side = Math.min(bitmap.width, bitmap.height)
    const edge = Math.min(side, THUMBNAIL_EDGE)
    canvas = document.createElement('canvas')
    canvas.width = canvas.height = edge
    const drawing = canvas.getContext('2d')
    if (!drawing) {
      return null
    }
    // 与聊天列表的 object-fit: cover 一致，使用居中的正方形区域。
    drawing.drawImage(
      bitmap,
      (bitmap.width - side) / 2,
      (bitmap.height - side) / 2,
      side,
      side,
      0,
      0,
      edge,
      edge
    )
  } finally {
    bitmap.close()
  }
  return new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.85))
}

/** 缩略图仅存于内存。冷加载时一次解码一张，避免多张大图同一时刻占满内存。 */
export const loadImageThumbnail = (
  id: string,
  type: string,
  readOriginal: () => Promise<Blob | undefined>,
  signal: AbortSignal
): Promise<{ blob: Blob; isThumbnail: boolean } | undefined> => {
  if (typeof createImageBitmap !== 'function' || (type !== 'image/jpeg' && type !== 'image/png')) {
    return readOriginal().then((blob) => (blob ? { blob, isThumbnail: false } : undefined))
  }
  const key = `${type}:${id}`
  const cached = readCached(key)
  if (cached) {
    return Promise.resolve({ blob: cached, isThumbnail: true })
  }

  const currentGeneration = generation
  const job = queue.then(async () => {
    if (signal.aborted || currentGeneration !== generation) {
      return undefined
    }
    const cached = readCached(key)
    if (cached) {
      return { blob: cached, isThumbnail: true }
    }
    const original = await readOriginal()
    if (!original || signal.aborted || currentGeneration !== generation) {
      return undefined
    }
    const thumbnail = await createThumbnail(original, type, signal).catch(() => null)
    if (signal.aborted || currentGeneration !== generation) {
      return undefined
    }
    if (!thumbnail) {
      return { blob: original, isThumbnail: false }
    }
    cache.set(key, thumbnail)
    if (cache.size > CACHE_LIMIT) {
      const oldest = cache.keys().next().value
      if (oldest !== undefined) {
        cache.delete(oldest)
      }
    }
    return { blob: thumbnail, isThumbnail: true }
  })
  queue = job.then(
    () => undefined,
    () => undefined
  )
  return job
}
