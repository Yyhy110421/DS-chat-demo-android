import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { useTranslate } from '../../i18n/index.js'
import { IconCloseOutline16 } from './icons.js'
import { IconButton } from './IconButton.js'
import styles from './ImagePreview.module.css'

/** 应用内图片预览：移动端 WebView 里新开标签没有返回路径，所以不走 target=_blank。 */
export const ImagePreview = ({
  url,
  name,
  onClose,
}: {
  url: string
  name: string
  onClose: () => void
}) => {
  const t = useTranslate()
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
      <IconButton
        className={styles.close}
        icon={<IconCloseOutline16 />}
        aria-label={t('close')}
        onClick={onClose}
      />
      <img className={styles.image} src={url} alt={name} />
    </div>,
    document.body
  )
}
