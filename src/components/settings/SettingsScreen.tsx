import { useNativeBack } from '../../app/nativeBack.js'
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useTranslate, type TranslationKey } from '../../i18n/index.js'
import { useSettings } from '../../services/settings.js'
import {
  IconChevronRightOutline14,
  IconDataOutline16,
  IconPlayMediaOutline16,
  IconSettingsOutline16,
} from '../base/icons.js'
import { selectSettingsSection, type SettingsSection } from './settingsDialogState.js'
import styles from './SettingsScreen.module.css'

const labels: Record<SettingsSection, TranslationKey> = {
  home: 'settings',
  general: 'settingsAppSection',
  voice: 'settingsVoiceSection',
  apiKey: 'settingsApiKeySection',
  data: 'settingDialogAsideDataOptionLabel',
  about: 'settingsAboutSection',
}

const KeyIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <path
      d="M8.2 6.2a3.1 3.1 0 1 1 2.2 4.1l-2.6 2.6H5.4v-2.2l2.8-2.8a3.1 3.1 0 0 1 0-1.7Z"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinejoin="round"
    />
    <circle cx="11.4" cy="7" r=".7" fill="currentColor" />
  </svg>
)

const InfoIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <circle cx="8" cy="8" r="6" stroke="currentColor" strokeWidth="1.25" />
    <circle cx="8" cy="5.3" r=".7" fill="currentColor" />
    <path d="M8 7.7v3.4" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
  </svg>
)

const pages = [
  { section: 'general', icon: <IconSettingsOutline16 /> },
  { section: 'voice', icon: <IconPlayMediaOutline16 /> },
  { section: 'apiKey', icon: <KeyIcon /> },
  { section: 'data', icon: <IconDataOutline16 /> },
  { section: 'about', icon: <InfoIcon /> },
] as const

export const SettingsHome = () => {
  const t = useTranslate()
  const voice = useSettings((state) => state.ttsVoice)

  return (
    <nav className={styles.groups} aria-label={t('settings')}>
      {pages.map(({ section, icon }) => (
        <button
          key={section}
          type="button"
          className={styles.group}
          onClick={() => selectSettingsSection(section)}
        >
          <span className={styles.groupIcon} aria-hidden="true">
            {icon}
          </span>
          <span className={styles.groupLabel}>
            {t(labels[section])}
            {section === 'voice' ? (
              <span className={styles.groupDetail}>
                {t(voice === 'tide' ? 'settingsTtsVoiceTide' : 'settingsTtsVoiceStella')}
              </span>
            ) : null}
          </span>
          <span className={styles.chevron} aria-hidden="true">
            <IconChevronRightOutline14 />
          </span>
        </button>
      ))}
    </nav>
  )
}

const readVersionName = () => {
  const { DSNative } = window as Window & { DSNative?: { getVersionName?: () => string } }
  try {
    return (
      DSNative?.getVersionName?.() ||
      document.querySelector<HTMLMetaElement>('meta[name="application-version"]')?.content ||
      ''
    )
  } catch {
    return ''
  }
}

export const SettingsAbout = () => {
  const t = useTranslate()
  const [version] = useState(readVersionName)

  return (
    <dl className={styles.version}>
      <dt>
        {t('appName')} · {t('settingsAppVersion')}
      </dt>
      <dd>{version || t('settingsVersionUnavailable')}</dd>
    </dl>
  )
}

export const SettingsScreen = ({
  section,
  onBack,
  backDisabled,
  confirming,
  children,
}: {
  section: SettingsSection
  onBack: () => void
  backDisabled: boolean
  confirming: boolean
  children: ReactNode
}) => {
  const t = useTranslate()
  useNativeBack(true, 80, onBack)
  const titleId = useId()
  const title = useRef<HTMLHeadingElement>(null)
  const scroller = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    scroller.current?.scrollTo(0, 0)
    title.current?.focus({ preventScroll: true })
  }, [section])

  useEffect(() => {
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.isComposing && !confirming) {
        onBack()
      }
    }
    document.addEventListener('keydown', handleEscape)
    return () => {
      document.removeEventListener('keydown', handleEscape)
    }
  }, [confirming, onBack])

  return createPortal(
    <div className={styles.screen} role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <header className={styles.header}>
        <div className={styles.toolbar}>
          <button
            type="button"
            className={styles.back}
            aria-label={t('settingsBack')}
            disabled={backDisabled}
            onClick={onBack}
          >
            <IconChevronRightOutline14 />
          </button>
          <h1 ref={title} id={titleId} tabIndex={-1}>
            {t(labels[section])}
          </h1>
        </div>
      </header>
      <div ref={scroller} className={styles.scroll}>
        <div className={styles.page}>{children}</div>
      </div>
    </div>,
    document.body
  )
}
