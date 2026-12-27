import { projectAgentPartitionKey, type ProjectBinding } from '../../../../electron/shared/projectBinding'
import { isProjectBindingOpen } from '../../project/projectCanvasReadSurface'
import { getDesktopBridge } from '../../../desktop/bridge'
import i18n from '../../../i18n'
import { notify } from '../../../ui/notificationPolicy'
import type { GenerationNodeResult } from '../model/generationCanvasTypes'

/**
 * 自动另存（设置页「文件与保存」里开着时）：新生成的图、视频各复制一份到用户选的文件夹，一次交回几张就存几张。
 * 不 await——不拖慢生成收尾，存不上也不影响生成；没存上要说一句，不然用户会一直以为文件夹里有。
 * 只对新生成：找回（recoverTaskActions）不走这里，免得重复另存。
 */
export function autoSaveGenerated(results: readonly GenerationNodeResult[], title: string, target: ProjectBinding): void {
  const autoSave = getDesktopBridge()?.assets?.autoSave
  if (!autoSave) return
  const save = async (url: string): Promise<void> => {
    let reason: 'folder-missing' | 'failed'
    try {
      const outcome = await autoSave({ url, suggestedName: title || undefined })
      if (outcome.ok || outcome.reason === 'off') return
      reason = outcome.reason
    } catch {
      // IPC 断开也没存成。保持生成结果，和主进程明确回报失败走同一条提示。
      reason = 'failed'
    }
    const shot = title || i18n.t('generationList.untitled')
    const source = isProjectBindingOpen(target) ? shot : i18n.t('settings.autoSave.otherProject', { shot })
    notify({
      identity: `auto-save:${projectAgentPartitionKey(target)}`,
      reason,
      level: 'background',
      type: 'error',
      message: reason === 'folder-missing'
        ? i18n.t('settings.autoSave.missedFolder', { source })
        : i18n.t('settings.autoSave.missed', { source }),
      actionLabel: i18n.t('settings.autoSave.openSettings'),
      onAction: () => { window.dispatchEvent(new CustomEvent('nomi-open-settings', { detail: { tab: 'file' } })) },
    })
  }
  for (const result of results) {
    const url = (result.url || '').trim()
    if ((result.type === 'image' || result.type === 'video') && url) void save(url)
  }
}
