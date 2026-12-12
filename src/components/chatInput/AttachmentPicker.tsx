import { useId, useLayoutEffect, useRef, useState, type ChangeEvent } from 'react'
import { createPortal } from 'react-dom'
import { useTranslate } from '../../i18n/index.js'
import { ACCEPT } from '../../services/attachments.js'
import { IconButton } from '../base/IconButton.js'
import { IconCameraOutline16, IconImageOutline16, IconPaperclipOutline16 } from '../base/icons.js'
import { useAnchoredPosition, useDismiss } from '../base/anchored.js'
import styles from './AttachmentPicker.module.css'

export const AttachmentPicker = ({
  disabled,
  onChoose,
  onFiles,
}: {
  disabled: boolean
  onChoose: () => boolean
  onFiles: (files: File[]) => void
}) => {
  const t = useTranslate()
  const id = useId()
  const [open, setOpen] = useState(false)
  const { anchorRef, floatingRef, position } = useAnchoredPosition<HTMLSpanElement, HTMLDivElement>(
    open && !disabled,
    { side: 'top', offset: 8, maxHeight: 180, minSpace: 138 }
  )
  const camera = useRef<HTMLInputElement>(null)
  const photos = useRef<HTMLInputElement>(null)
  const files = useRef<HTMLInputElement>(null)
  const showCamera = 'DSNative' in window || window.matchMedia('(pointer: coarse)').matches

  const focusTrigger = () => {
    anchorRef.current?.querySelector('button')?.focus({ preventScroll: true })
  }
  useDismiss(
    open && !disabled,
    [anchorRef, floatingRef],
    () => {
      if (floatingRef.current?.contains(document.activeElement)) {
        focusTrigger()
      }
      setOpen(false)
    },
    { captureEscape: true }
  )

  useLayoutEffect(() => {
    if (disabled) {
      setOpen(false)
    }
    if (open && !disabled) {
      floatingRef.current?.querySelector('button')?.focus({ preventScroll: true })
    }
  }, [open, disabled, floatingRef])

  const choose = (input: HTMLInputElement | null) => {
    setOpen(false)
    focusTrigger()
    // 必须留在点击事件里打开系统选择器，浏览器会校验用户手势。
    if (!disabled && onChoose()) {
      input?.click()
    }
  }
  const change = (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget
    const picked = Array.from(input.files ?? [])
    input.value = ''
    if (!disabled && picked.length) {
      onFiles(picked)
    }
  }

  return (
    <span ref={anchorRef} className={styles.trigger}>
      <IconButton
        size="m"
        tone="primary"
        icon={<IconPaperclipOutline16 />}
        tooltip={t('addAttachment')}
        disabled={disabled}
        aria-expanded={open && !disabled}
        aria-controls={open && !disabled ? id : undefined}
        onClick={() => setOpen((value) => !value)}
      />
      {showCamera ? (
        <input
          ref={camera}
          type="file"
          accept="image/*"
          capture="environment"
          hidden
          onChange={change}
        />
      ) : null}
      <input ref={photos} type="file" accept="image/*" multiple hidden onChange={change} />
      <input ref={files} type="file" accept={ACCEPT} multiple hidden onChange={change} />
      {open && !disabled
        ? createPortal(
            <div
              ref={floatingRef}
              id={id}
              className={styles.panel}
              style={position ?? undefined}
              role="group"
              aria-label={t('addAttachment')}
            >
              {showCamera ? (
                <button
                  type="button"
                  className={styles.option}
                  onClick={() => choose(camera.current)}
                >
                  <IconCameraOutline16 />
                  {t('attachmentCamera')}
                </button>
              ) : null}
              <button
                type="button"
                className={styles.option}
                onClick={() => choose(photos.current)}
              >
                <IconImageOutline16 />
                {t('attachmentPhotos')}
              </button>
              <button type="button" className={styles.option} onClick={() => choose(files.current)}>
                <IconPaperclipOutline16 />
                {t('attachmentFiles')}
              </button>
            </div>,
            document.body
          )
        : null}
    </span>
  )
}
