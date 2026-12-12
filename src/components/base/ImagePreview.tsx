import { useNativeBack } from '../../app/nativeBack.js'
import { saveOriginalFile } from '../files/saveOriginal.js'
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslate } from '../../i18n/index.js'
import { IconCloseOutline16, IconDownloadOutline16 } from './icons.js'
import { IconButton } from './IconButton.js'
import styles from './ImagePreview.module.css'

/** 应用内图片预览：移动端 WebView 里新开标签没有返回路径，所以不走 target=_blank。 */
export const ImagePreview = ({
  url,
  source,
  name,
  onClose,
}: {
  url?: string | null
  source: string | File
  name: string
  onClose: () => void
}) => {
  const [saving, setSaving] = useState(false)
  const t = useTranslate()
  useNativeBack(true, 85, onClose)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  return createPortal(
    <div
      className={styles.overlay}
      role="dialog"
      aria-modal="true"
      aria-label={name}
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      {url && (
        <IconButton
          className={styles.close}
          style={{ right: 56 }}
          icon={<IconDownloadOutline16 />}
          aria-label={t('saveOriginal')}
          disabled={saving}
          onClick={async () => {
            setSaving(true)
            try {
              await saveOriginalFile(source, name)
            } finally {
              setSaving(false)
            }
          }}
        />
      )}
      <IconButton
        className={styles.close}
        icon={<IconCloseOutline16 />}
        aria-label={t('close')}
        onClick={onClose}
      />
      {url ? (
        <img className={styles.image} src={url} alt={name} />
      ) : (
        <p className={styles.status} role="status">
          {t(url === undefined ? 'imagePreviewLoading' : 'imagePreviewUnavailable')}
        </p>
      )}
    </div>,
    document.body
  )
}
