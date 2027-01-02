import type { TFunction } from 'i18next'
import type { WorkspaceConflictNotice } from '../../../electron/shared/workspaceSyncContracts'
import { getDesktopBridge } from '../../desktop/bridge'
import { toast, useToastStore } from '../../ui/toast'
import { announceSettled } from './projectCopyNotice'

type Saved = { id: string } & WorkspaceConflictNotice

/** 清单里只能拿到主进程返回的副本标识。文件名、绝对路径都不交给按钮。 */
export function savedCopyIds(record: WorkspaceConflictNotice): string[] {
  return [...new Set(record.syncConflictIds?.filter(id => /^[a-f0-9]{64}$/.test(id)))]
}

/** 项目卡片与保存提醒都只打开那份留档的独立项目，不确认或替换原件。 */
export async function syncCopyProjectId(projectId: string, conflictId: string): Promise<string> {
  const target = await getDesktopBridge()?.workspace?.syncOpenConflict?.({ projectId, conflictId })
  if (!target || typeof target.id !== 'string' || !target.id.trim() || target.id === projectId) throw new Error('invalid-copy-id')
  announceSettled({ key: 'studio.saveCopied', name: target.name, omitted: target.omitted })
  return target.id
}

const toastKey = (projectId: string) => 'workspace-copy:' + projectId
export function dismissSavedCopy(projectId: string): void {
  useToastStore.getState().remove(toastKey(projectId))
}

/** 自动保存只带本次新留的副本。点过或关过仍能从项目库找到每一份。 */
export function announceSavedCopy(saved: Saved, t: TFunction, open: (project: () => Promise<string>) => Promise<unknown>): void {
  if (!saved.syncConflictIds?.length || !getDesktopBridge()?.workspace?.syncOpenConflict) return
  const copies = savedCopyIds(saved)
  const [first] = copies
  if (!first) return
  const id = toastKey(saved.id)
  const multiple = copies.length > 1
  useToastStore.getState().push({
    id, type: 'warning', ttl: false, occurrence: first,
    message: multiple ? t('library.syncConflictMultiple', { count: copies.length }) : t('library.syncConflictNotice'),
    actionLabel: multiple ? t('library.syncOpenConflictNumber', { number: 1 }) : t('library.syncOpenConflict'),
    onAction: () => {
      void open(() => syncCopyProjectId(saved.id, first)).catch(() => {
        toast(t('library.syncOpenConflictFailed'), 'error', id + ':error')
      })
    },
  })
}
