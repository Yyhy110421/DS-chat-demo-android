import { loadFile } from '../../services/chat/db.js'
import { saveBlob } from '../../utils/saveBlob.js'
import { showToast } from '../base/toastState.js'

/** 只从本地取原件。缩略图与上传时压缩过的副本都不能替代原文件。 */
export const saveOriginalFile = async (source: File | string, name: string) => {
  try {
    const file = typeof source === 'string' ? await loadFile(source) : source
    if (!file) {
      showToast({ key: 'fileMissing', type: 'error' })
      return
    }
    if ((await saveBlob(file, name)) === 'native') {
      showToast({ key: 'downloadSaved', params: { name } })
    }
  } catch (error) {
    showToast(
      error instanceof Error ? error.message : { key: 'downloadWriteFailed', type: 'error' }
    )
  }
}
