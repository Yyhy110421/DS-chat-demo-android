import { create } from 'zustand'
import type { TranslationMessage } from '../../i18n/index.js'
import { createId } from '../../utils/id.js'
import {
  cancelUpload,
  isImage,
  resolveMimeType,
  uploadAttachment,
  validateFiles,
  type UploadTask,
} from '../attachments.js'
import type { FileAttachment, UserMessage } from './types.js'

type NewAttachment = {
  /** 本地标识，也是 IndexedDB 原件与上传任务的 key */
  id: string
  file: File
  isImage: boolean
}

export type DraftAttachment = NewAttachment | FileAttachment
type DraftKey = string | symbol | null
type Draft = { text: string; attachments: DraftAttachment[] }

export const EMPTY_DRAFT: Draft = { text: '', attachments: [] }

/** 草稿只保存在本次页面的内存中，独立于会话详情缓存；null 是新对话的草稿。 */
export const useDrafts = create<{ drafts: Map<DraftKey, Draft> }>(() => ({
  drafts: new Map(),
}))

export const getDraft = (key: DraftKey): Draft => useDrafts.getState().drafts.get(key) ?? EMPTY_DRAFT

const updateDraft = (key: DraftKey, update: (draft: Draft) => Draft) =>
  useDrafts.setState((state) => {
    const draft = update(state.drafts.get(key) ?? EMPTY_DRAFT)
    const drafts = new Map(state.drafts)
    if (draft.text || draft.attachments.length > 0) {
      drafts.set(key, draft)
    } else {
      drafts.delete(key)
    }
    return { drafts }
  })

export const setDraftText = (key: DraftKey, text: string) =>
  updateDraft(key, (draft) => ({ ...draft, text }))

export const startEditDraft = (message: UserMessage) => {
  const key = Symbol(message.id)
  updateDraft(key, () => ({ text: message.content, attachments: message.files }))
  return key
}

const upload = (attachment: NewAttachment, apiKey: string) => {
  // 上传任务负责记录错误，输入框的附件卡片展示失败及重试入口。
  void uploadAttachment(
    apiKey,
    attachment.id,
    attachment.file,
    attachment.file.name,
    attachment.isImage
  ).catch(() => {})
}

/** 整批校验通过后才加入草稿并开始上传。 */
export const addDraftFiles = (
  key: DraftKey,
  files: File[],
  apiKey: string
): TranslationMessage | null => {
  if (files.length === 0) {
    return null
  }
  const error = validateFiles(files, getDraft(key).attachments.length)
  if (error) {
    return error
  }
  const added = files.map(
    (file): NewAttachment => ({
      id: createId(),
      file,
      isImage: isImage(resolveMimeType(file)),
    })
  )
  updateDraft(key, (draft) => ({ ...draft, attachments: [...draft.attachments, ...added] }))
  added.forEach((attachment) => upload(attachment, apiKey))
  return null
}

export const retryDraftAttachment = (
  key: DraftKey,
  attachmentId: string,
  apiKey: string
) => {
  const attachment = getDraft(key).attachments.find((item) => item.id === attachmentId)
  if (attachment && 'file' in attachment) {
    upload(attachment, apiKey)
  }
}

/** 发送按钮和实际提交共用规则：有内容，且新增附件已上传成功。 */
export const prepareDraftMessage = (draft: Draft, tasks: Record<string, UploadTask>) => {
  const text = draft.text.trim()
  if (!text && draft.attachments.length === 0) {
    return null
  }
  const files: FileAttachment[] = []
  const newFiles: { id: string; blob: Blob }[] = []
  for (const attachment of draft.attachments) {
    if (!('file' in attachment)) {
      files.push(attachment)
      continue
    }
    const task = tasks[attachment.id]
    if (task?.status !== 'done' || !task.serverId) {
      return null
    }
    files.push({
      id: attachment.id,
      serverId: task.serverId,
      // 上传前已检查图片长边，并缩小超限图片。
      imageSizeChecked: attachment.isImage,
      name: attachment.file.name,
      size: attachment.file.size,
      isImage: attachment.isImage,
      mimeType: resolveMimeType(attachment.file),
    })
    newFiles.push({ id: attachment.id, blob: attachment.file })
  }
  return { text, files, newFiles }
}

export const removeDraftAttachment = (key: DraftKey, attachmentId: string) => {
  const attachment = getDraft(key).attachments.find((item) => item.id === attachmentId)
  if (!attachment) {
    return
  }
  if ('file' in attachment) {
    cancelUpload(attachment.id)
  }
  updateDraft(key, (draft) => ({
    ...draft,
    attachments: draft.attachments.filter((item) => item.id !== attachmentId),
  }))
}

/** 发送成功后原件与 serverId 已交给会话，保留上传完成态。 */
export const clearSentDraft = (key: DraftKey) => {
  updateDraft(key, () => EMPTY_DRAFT)
}

/** 删除会话或替换历史成功后，释放尚未发送的草稿及上传任务。 */
export const clearDraft = (key: DraftKey) => {
  cancelDraftUploads(getDraft(key))
  clearSentDraft(key)
}

const cancelDraftUploads = (draft: Draft) => {
  for (const attachment of draft.attachments) {
    if ('file' in attachment) {
      cancelUpload(attachment.id)
    }
  }
}

export const clearAllDrafts = () => {
  for (const draft of useDrafts.getState().drafts.values()) {
    cancelDraftUploads(draft)
  }
  useDrafts.setState({ drafts: new Map() })
}
