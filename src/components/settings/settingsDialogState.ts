import { create } from 'zustand'
import { useSettings } from '../../services/settings.js'

export type SettingsSection = 'home' | 'general' | 'voice' | 'apiKey' | 'data' | 'about'

export const useSettingsDialog = create(() => ({
  open: false,
  section: 'home' as SettingsSection,
}))

export const openSettings = (section: SettingsSection = 'home') =>
  useSettingsDialog.setState({ open: true, section })

export const selectSettingsSection = (section: SettingsSection) =>
  useSettingsDialog.setState({ section })

export const closeSettings = () => useSettingsDialog.setState({ open: false })

export const hasNativeSettings = () => 'DSNative' in window

/** 没有 API Key 时打开设置并选中 API Key 所在的「数据管理」，返回是否已有 Key */
export const ensureApiKey = () => {
  if (useSettings.getState().apiKey) {
    return true
  }
  openSettings('apiKey')
  return false
}
