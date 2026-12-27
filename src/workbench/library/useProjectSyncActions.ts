import React from 'react'
import { getDesktopBridge } from '../../desktop/bridge'
import type { LocalProjectSummary } from './localProjectStore'
import { syncCopyProjectId } from '../project/workspaceConflictCopies'
import { librarySyncInspect } from './projectSyncInspectStore'

/** 原件和副本共用一次打开意图。打开副本不构成对原件新版本的确认。 */
export function useProjectSyncActions(
  projects: readonly LocalProjectSummary[],
  onOpenProject: (id: string) => void,
  setOpenSyncProjectId: React.Dispatch<React.SetStateAction<string | null>>,
) {
  // 「重新检查」这一下自己失败了（≠ 检查跑完发现还没就绪）。不记它的话，两种情况在界面上
  // 长得一模一样：弹层原样不动——用户会以为检查跑过了、文件夹还是坏的。
  const [syncRecheckFailedId, setSyncRecheckFailedId] = React.useState<string | null>(null)
  const openAttempt = React.useRef(0)

  const recheckSync = React.useCallback(async (projectId: string): Promise<void> => {
    const api = getDesktopBridge()?.workspace?.syncInspect
    if (!api) return
    const attempt = ++openAttempt.current
    setSyncRecheckFailedId(null)
    try {
      const inspection = await api({ projectId, adopt: true })
      if (attempt !== openAttempt.current) return
      librarySyncInspect.set(projects.find((project) => project.id === projectId) ?? { id: projectId }, inspection)
      if (inspection.status === 'ready') setOpenSyncProjectId(current => current === projectId ? null : current)
    } catch {
      // 用户点的「重新检查」——不能静默：弹层原样不动会被读成「检查跑完了，还是坏的」。
      if (attempt === openAttempt.current) setSyncRecheckFailedId(projectId)
    }
  }, [projects, setOpenSyncProjectId])

  const openConflict = getDesktopBridge()?.workspace?.syncOpenConflict && (async (project: LocalProjectSummary, conflictId: string): Promise<void> => {
    const attempt = ++openAttempt.current
    const id = await syncCopyProjectId(project.id, conflictId)
    if (attempt !== openAttempt.current) return
    setOpenSyncProjectId(null)
    onOpenProject(id)
  })
  return { openAttempt, recheckSync, syncRecheckFailedId, openConflict }
}
