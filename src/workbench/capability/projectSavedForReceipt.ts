import { SurfacePortWireError } from '../../../electron/shared/surfacePortBinding'
import { persistActiveWorkbenchProjectNow } from '../project/workbenchProjectSession'

/**
 * 外部写进窗口的东西，存到盘上了才许回「已应用」。平时的保存有防抖；这里跨了进程，要等这一次真的存完。
 * 存不成、或存的不是这个项目 = 说不准，不是成功。
 */
export async function projectSavedForReceipt(projectId: string): Promise<void> {
  const saved = await persistActiveWorkbenchProjectNow().catch(() => null)
  if (saved?.id !== projectId || !Number.isInteger(saved.revision)) throw new SurfacePortWireError('capability_receipt_unresolved')
}
