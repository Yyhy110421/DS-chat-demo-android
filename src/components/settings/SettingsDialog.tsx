import clsx from 'clsx'
import { useRef, useState, type ReactNode } from 'react'
import {
  IconDarkOutline16,
  IconDataOutline16,
  IconDownloadOutline16,
  IconFollowsystemOutline16,
  IconLightOutline16,
  IconLoadingOutline16,
  IconSettingsOutline16,
  IconUploadOutline14,
} from '../base/icons.js'
import {
  BackupError,
  clearHistory,
  exportHistory,
  importHistory,
  inspectHistoryImport,
} from '../../services/chat/backup.js'
import { useIsMobile } from '../../app/viewport.js'
import { useChatStore } from '../../services/chat/store.js'
import { regionCodes, getRegionName, provinces } from '../../services/location.js'
import {
  isChineseBrowser,
  setLocale,
  setLocation,
  setThemePreference,
  setTtsVoice,
  useSettings,
  type ThemePreference,
} from '../../services/settings.js'
import { useTranslate, type TranslationKey, type TranslationMessage } from '../../i18n/index.js'
import { Button } from '../base/Button.js'
import { Modal } from '../base/Modal.js'
import { Select } from '../base/Select.js'
import { showToast } from '../base/toastState.js'
import { ApiKeyConfirm, ApiKeyField, useApiKeyEditor } from './ApiKeyField.js'
import {
  closeSettings,
  hasNativeSettings,
  selectSettingsSection,
  useSettingsDialog,
  type SettingsSection,
} from './settingsDialogState.js'
import { SettingsAbout, SettingsHome, SettingsScreen } from './SettingsScreen.js'
import styles from './Settings.module.css'
import { saveBlob } from '../../utils/saveBlob.js'

export const SettingsDialog = () => {
  const open = useSettingsDialog((state) => state.open)
  const historyImport = useHistoryImport()
  const historyExport = useHistoryExport()
  return open ? (
    <SettingsContent historyImport={historyImport} historyExport={historyExport} />
  ) : null
}

const webSections: { value: 'general' | 'data'; label: TranslationKey; icon: ReactNode }[] = [
  {
    value: 'general',
    label: 'settingDialogAsideGeneralOptionLabel',
    icon: <IconSettingsOutline16 />,
  },
  { value: 'data', label: 'settingDialogAsideDataOptionLabel', icon: <IconDataOutline16 /> },
]

const SettingsContent = ({
  historyImport,
  historyExport,
}: {
  historyImport: ReturnType<typeof useHistoryImport>
  historyExport: ReturnType<typeof useHistoryExport>
}) => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const section = useSettingsDialog((state) => state.section)
  // 切换分组不丢失正在输入的 API Key
  const apiKeyEditor = useApiKeyEditor()
  const historyDelete = useHistoryDelete()
  const replacingHistory = useChatStore((state) => state.importingHistory)
  const historyBusy =
    historyImport.busy || historyExport.busy || historyDelete.busy || replacingHistory
  const webSection = section === 'data' || section === 'apiKey' ? 'data' : 'general'
  const historySettings = (
    <>
      <ImportHistory historyImport={historyImport} disabled={historyBusy} />
      <ExportHistory historyExport={historyExport} disabled={historyBusy} />
      <SettingCell
        label={t('deleteAllSessions')}
        status={null}
        action={
          <Button
            variant="dangerOutlined"
            size="m"
            className={styles.cellButton}
            disabled={historyBusy}
            onClick={historyDelete.open}
          >
            {t('delete')}
          </Button>
        }
      />
    </>
  )

  const close = () => {
    if (historyDelete.busy) {
      return
    }
    historyImport.dismiss()
    historyExport.dismiss()
    closeSettings()
  }
  const back = () => {
    if (historyBusy) {
      return
    }
    if (section === 'home') {
      close()
    } else {
      selectSettingsSection('home')
    }
  }
  const screenContent: Record<SettingsSection, ReactNode> = {
    home: <SettingsHome />,
    general: (
      <>
        <ThemeSetting />
        <LocaleSetting />
        <LocationSetting />
      </>
    ),
    voice: <TtsVoiceSetting />,
    apiKey: (
      <>
        <ApiKeyField editor={apiKeyEditor} />
        {isMobile ? <ApiKeyConfirm editor={apiKeyEditor} /> : null}
      </>
    ),
    data: historySettings,
    about: <SettingsAbout />,
  }

  return (
    <>
      {hasNativeSettings() ? (
        <SettingsScreen
          section={section}
          onBack={back}
          backDisabled={historyBusy}
          confirming={Boolean(historyImport.file || historyDelete.opened)}
        >
          {screenContent[section]}
        </SettingsScreen>
      ) : (
        <Modal
          title={t('settings')}
          closable
          className={styles.dialog}
          mainClassName={styles.dialogMain}
          onClose={close}
        >
          <div role="tablist" className={styles.navigation}>
            {webSections.map((item) => (
              <button
                key={item.value}
                type="button"
                role="tab"
                aria-selected={webSection === item.value}
                className={clsx(styles.navItem, webSection === item.value && styles.navItemActive)}
                onClick={() => selectSettingsSection(item.value)}
              >
                {item.icon}
                {t(item.label)}
              </button>
            ))}
          </div>
          <div role="tabpanel" className={styles.content}>
            {webSection === 'general' ? (
              <>
                <ThemeSetting />
                <LocaleSetting />
                <TtsVoiceSetting />
                <LocationSetting />
              </>
            ) : (
              <>
                <ApiKeyField editor={apiKeyEditor} />
                {historySettings}
                {isMobile ? <ApiKeyConfirm editor={apiKeyEditor} /> : null}
              </>
            )}
          </div>
        </Modal>
      )}
      {historyImport.file ? <ImportConfirm historyImport={historyImport} /> : null}
      {historyDelete.opened ? <DeleteAllConfirm historyDelete={historyDelete} /> : null}
    </>
  )
}

/** 删除确认保留在设置之上；失败可重试，成功只关闭确认弹窗。 */
const DeleteAllConfirm = ({
  historyDelete,
}: {
  historyDelete: ReturnType<typeof useHistoryDelete>
}) => {
  const t = useTranslate()
  return (
    <Modal
      title={t('deleteAllSessionsModalTitle')}
      className={styles.deleteConfirm}
      onClose={historyDelete.cancel}
      footer={
        <div className={styles.deleteActions} aria-busy={historyDelete.busy}>
          <Button
            variant="outlined"
            autoFocus
            disabled={historyDelete.busy}
            onClick={historyDelete.cancel}
          >
            {t('cancel')}
          </Button>
          <Button
            variant="danger"
            disabled={historyDelete.busy}
            onClick={() => void historyDelete.confirm()}
          >
            {t(historyDelete.busy ? 'historyDeleting' : 'deleteAllSessions')}
          </Button>
        </div>
      }
    >
      {t('deleteAllSessionsModalDescription')}
    </Modal>
  )
}

const useHistoryDelete = () => {
  const [opened, setOpened] = useState(false)
  const [busy, setBusy] = useState(false)
  const deleting = useRef(false)

  const confirm = async () => {
    if (deleting.current) {
      return
    }
    deleting.current = true
    setBusy(true)
    try {
      await clearHistory()
      setOpened(false)
      showToast({ key: 'historyDeleted' })
    } catch {
      showToast({ key: 'historyDeleteFailed', type: 'error' })
    } finally {
      deleting.current = false
      setBusy(false)
    }
  }

  return {
    opened,
    busy,
    open: () => setOpened(true),
    cancel: () => {
      if (!deleting.current) {
        setOpened(false)
      }
    },
    confirm,
  }
}

const LocationSetting = () => {
  const t = useTranslate()
  const locale = useSettings((state) => state.locale)
  const location = useSettings((state) => state.location)
  const province =
    location?.region === 'CN'
      ? provinces.find((item) => item.code === location.province)
      : undefined

  return (
    <SettingCell
      label={t('settingsLocation')}
      status={null}
      className={styles.locationCell}
      action={
        <div className={styles.locationSelectors}>
          {isChineseBrowser() ? (
            <>
              <Select
                ariaLabel={t('settingsLocationProvince')}
                className={styles.provinceSelect}
                value={province?.code ?? ''}
                placeholder={t('settingsLocationProvince')}
                options={provinces.map((item) => ({ value: item.code, label: item.name }))}
                onChange={(value) => {
                  if (value !== province?.code) {
                    setLocation({ region: 'CN', province: value })
                  }
                }}
              />
              <Select
                ariaLabel={t('settingsLocationCity')}
                className={styles.citySelect}
                value={province ? (location?.city ?? '') : ''}
                disabled={!province?.cities.length}
                placeholder={t('settingsLocationCity')}
                options={
                  province?.cities.map((item) => ({ value: item.code, label: item.name })) ?? []
                }
                onChange={(value) => {
                  if (province) {
                    setLocation({ region: 'CN', province: province.code, city: value })
                  }
                }}
              />
            </>
          ) : (
            <Select
              ariaLabel={t('settingsLocationRegion')}
              className={styles.regionSelect}
              value={location?.region ?? ''}
              placeholder={t('settingsLocationRegion')}
              options={regionCodes
                .map((code) => ({ value: code, label: getRegionName(code, locale) }))
                .sort((a, b) => a.label.localeCompare(b.label, locale))}
              onChange={(value) => setLocation({ region: value })}
            />
          )}
        </div>
      }
    />
  )
}

const LocaleSetting = () => {
  const t = useTranslate()
  const locale = useSettings((state) => state.locale)
  return (
    <SettingCell
      label={t('settingsLocalePreference')}
      status={null}
      action={
        <Select
          ariaLabel={t('settingsLocalePreference')}
          value={locale}
          options={[
            { value: 'zh-CN', label: t('settingsLocaleZhCN'), lang: 'zh-CN' },
            { value: 'en-US', label: t('settingsLocaleEnUS'), lang: 'en' },
          ]}
          onChange={setLocale}
        />
      }
    />
  )
}

/** 朗读音色：stella（海星，女声）/ tide（暗潮，男声） */
const TtsVoiceSetting = () => {
  const t = useTranslate()
  const ttsVoice = useSettings((state) => state.ttsVoice)
  return (
    <SettingCell
      label={t('settingsTtsVoice')}
      status={null}
      action={
        <Select
          ariaLabel={t('settingsTtsVoice')}
          value={ttsVoice}
          options={[
            { value: 'stella', label: t('settingsTtsVoiceStella') },
            { value: 'tide', label: t('settingsTtsVoiceTide') },
          ]}
          onChange={setTtsVoice}
        />
      }
    />
  )
}

/** 覆盖导入的二次确认，叠在设置弹窗上 */
const ImportConfirm = ({
  historyImport,
}: {
  historyImport: ReturnType<typeof useHistoryImport>
}) => {
  const t = useTranslate()
  return (
    <Modal
      title={t('historyImportConfirmTitle')}
      className={styles.importConfirm}
      onClose={historyImport.cancel}
      footer={
        <>
          <Button variant="outlined" size="m" autoFocus onClick={historyImport.cancel}>
            {t('cancel')}
          </Button>
          <Button variant="dangerOutlined" size="m" onClick={() => void historyImport.confirm()}>
            {t('historyImportConfirm')}
          </Button>
        </>
      }
    >
      <div className={styles.importConfirmText}>{t('historyImportConfirmDescription')}</div>
      {historyImport.recovered > 0 ? (
        <p className={styles.importConfirmText}>
          {t('historyImportRecoverSummaries', { count: historyImport.recovered })}
        </p>
      ) : null}
    </Modal>
  )
}

const themeOptions: { value: ThemePreference; label: TranslationKey; icon: ReactNode }[] = [
  {
    value: 'light',
    label: 'avatarMenuSettingsDialogThemeSelectLightOption',
    icon: <IconLightOutline16 />,
  },
  {
    value: 'dark',
    label: 'avatarMenuSettingsDialogThemeSelectDarkOption',
    icon: <IconDarkOutline16 />,
  },
  {
    value: 'system',
    label: 'avatarMenuSettingsDialogThemeSelectSystemOption',
    icon: <IconFollowsystemOutline16 />,
  },
]

/**
 * 主题项：标题下方浅色 / 深色 / 跟随系统三个选块。
 * 与下方语言选项连续排列。
 */
const ThemeSetting = () => {
  const t = useTranslate()
  const themePreference = useSettings((state) => state.themePreference)
  const label = t('avatarMenuSettingsDialogThemeItemLabel')
  return (
    <div className={styles.theme}>
      {label}
      <div role="radiogroup" aria-label={label} className={styles.themeOptions}>
        {themeOptions.map((option) => (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={themePreference === option.value}
            className={clsx(
              styles.themeOption,
              themePreference === option.value && styles.themeOptionSelected
            )}
            onClick={() => setThemePreference(option.value)}
          >
            {option.icon}
            {t(option.label)}
          </button>
        ))}
      </div>
    </div>
  )
}

/** `reason` 为失败原因的文案 key，展示时按当前语言翻译后填入 `message` 参数。 */
type Status = (TranslationMessage & { error?: boolean; reason?: TranslationKey }) | null

/** 导出失败附带原因：预期的错误用对应文案作原因，其他错误用错误信息。 */
const errorStatus = (key: TranslationKey, error: unknown): Status => ({
  key,
  ...(error instanceof BackupError
    ? { reason: error.key }
    : { params: { message: error instanceof Error ? error.message : String(error) } }),
  error: true,
})

const SettingCell = ({
  label,
  description,
  status,
  action,
  className,
}: {
  label: string
  description?: string
  status: Status
  action: ReactNode
  className?: string
}) => {
  const t = useTranslate()
  return (
    <div className={clsx(styles.cell, styles.row, className)}>
      <div className={styles.text}>
        <div className={styles.label}>{label}</div>
        {status || description ? (
          <div className={clsx(styles.description, status?.error && styles.error)}>
            {status
              ? t(status.key, status.reason ? { message: t(status.reason) } : status.params)
              : description}
          </div>
        ) : null}
      </div>
      {action}
    </div>
  )
}

/** 先预检原始消息树，确认后才在暂存区写入历史。 */
const useHistoryImport = () => {
  const [selection, setSelection] = useState<{ file: File; recovered: number } | null>(null)
  const [progress, setProgress] = useState<{ processed: number; total?: number } | null>(null)
  const [checking, setChecking] = useState(false)
  const [status, setStatus] = useState<Status>(null)
  const importing = useRef(false)
  const inspection = useRef<AbortController | null>(null)
  const failureStatus = (error: unknown): Status => ({
    key: error instanceof BackupError ? error.key : 'historyImportFailed',
    error: true,
  })

  const select = async (file: File) => {
    if (importing.current) {
      return
    }
    inspection.current?.abort()
    const controller = new AbortController()
    inspection.current = controller
    setChecking(true)
    setSelection(null)
    setStatus({ key: 'historyImportChecking' })
    try {
      const recovered = await inspectHistoryImport(file, controller.signal)
      if (!controller.signal.aborted) {
        setSelection({ file, recovered })
        setStatus(null)
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        setStatus(failureStatus(error))
      }
    } finally {
      if (inspection.current === controller) {
        inspection.current = null
        setChecking(false)
      }
    }
  }

  const confirm = async () => {
    if (!selection || importing.current) {
      return
    }
    importing.current = true
    setSelection(null)
    setProgress({ processed: 0 })
    setStatus(null)
    try {
      const count = await importHistory(selection.file, (processed, total) =>
        setProgress({ processed, total })
      )
      setStatus({ key: count === 1 ? 'historyImportedOne' : 'historyImported', params: { count } })
    } catch (error) {
      setStatus(failureStatus(error))
    } finally {
      importing.current = false
      setProgress(null)
    }
  }

  return {
    file: selection?.file,
    recovered: selection?.recovered ?? 0,
    busy: checking || progress !== null,
    progress,
    status,
    select,
    cancel: () => setSelection(null),
    dismiss: () => {
      inspection.current?.abort()
      inspection.current = null
      setChecking(false)
      setSelection(null)
      setStatus(null)
    },
    confirm,
  }
}

/** 导入 = 覆盖：用选中文件替换本地全部会话与附件。 */
const ImportHistory = ({
  historyImport,
  disabled,
}: {
  historyImport: ReturnType<typeof useHistoryImport>
  disabled: boolean
}) => {
  const t = useTranslate()
  const inputRef = useRef<HTMLInputElement>(null)
  const { progress } = historyImport

  return (
    <SettingCell
      className={historyImport.busy ? styles.importing : undefined}
      label={t('historyImport')}
      description={t('historyImportDescription')}
      status={historyImport.status}
      action={
        <>
          <Button
            variant="outlined"
            size="m"
            className={clsx(styles.cellButton, styles.uploadButton)}
            aria-busy={historyImport.busy}
            aria-label={historyImport.busy ? t('historyImport') : undefined}
            disabled={disabled}
            onClick={() => inputRef.current?.click()}
          >
            {historyImport.busy ? (
              <IconLoadingOutline16 />
            ) : (
              <>
                <IconUploadOutline14 />
                {t('upload')}
              </>
            )}
          </Button>
          <input
            ref={inputRef}
            type="file"
            accept=".zip,application/zip,application/x-zip-compressed"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file) {
                void historyImport.select(file)
              }
            }}
          />
          {progress?.total !== undefined && (
            <div className={styles.importProgress}>
              <div
                className={styles.importTrack}
                role="progressbar"
                aria-label={t('historyImport')}
                aria-valuemin={0}
                aria-valuemax={progress.total}
                aria-valuenow={progress.processed}
              >
                <span
                  style={{
                    width: `${progress.total ? (progress.processed / progress.total) * 100 : 0}%`,
                  }}
                />
              </div>
              <span>
                {progress.processed} / {progress.total}
              </span>
            </div>
          )}
        </>
      }
    />
  )
}

const useHistoryExport = () => {
  const t = useTranslate()
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<Status>(null)
  const [saved, setSaved] = useState('')

  const onExport = async () => {
    if (busy) {
      return
    }
    setBusy(true)
    setStatus(null)
    setSaved('')
    try {
      const { name, blob } = await exportHistory()
      const method = await saveBlob(blob, name)
      if (method !== 'cancelled') {
        setSaved(
          method === 'native'
            ? t('downloadSaved', { name })
            : t('historyExportSaved', { name, method })
        )
      }
    } catch (error) {
      setStatus(errorStatus('historyExportFailed', error))
    } finally {
      setBusy(false)
    }
  }

  const dismiss = () => {
    setStatus(null)
    setSaved('')
  }

  return { busy, status, saved, onExport, dismiss }
}

/** 将全部会话及图片导出为 ZIP 文件并下载 */
const ExportHistory = ({
  disabled,
  historyExport: { busy, status, saved, onExport },
}: {
  disabled: boolean
  historyExport: ReturnType<typeof useHistoryExport>
}) => {
  const t = useTranslate()
  const empty = useChatStore((state) => state.sessions.length === 0)

  return (
    <SettingCell
      label={t('exportAllLabel')}
      description={saved || t('historyExportDescription')}
      status={status}
      action={
        <Button
          variant="outlined"
          size="m"
          className={styles.cellButton}
          disabled={disabled || busy || empty}
          onClick={() => void onExport()}
        >
          <IconDownloadOutline16 />
          {t('exportAllDownload')}
        </Button>
      }
    />
  )
}
