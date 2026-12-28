import { getDesktopBridge } from '../../desktop/bridge'
import { revealNotificationTarget } from '../../ui/notificationPolicy'
import { buildNomiLocalAssetUrl } from '../../media/nomiLocalAssetUrl'
import type { AssetRef } from '../assets/assetTypes'
import { exportMarkers } from '../export/exportCopy'
import { withProjectAction } from '../project/projectCanvasReadSurface'
import type { ExportJobTaskCenterProjection } from './taskCenterProjection'

export type ExportPlayback = {
  asset: AssetRef
  markers: ReturnType<typeof exportMarkers>
  signal: AbortSignal
}

export function loadExportPlayback(row: ExportJobTaskCenterProjection) {
  return withProjectAction(async (project): Promise<ExportPlayback | null | undefined> => {
    const { action, jobId } = row
    if (action.kind !== 'reveal_export_output' || project.binding.projectId !== action.projectId) return
    const verified = await getDesktopBridge()?.exports.verify(jobId).catch(error => {
      if (!project.signal.aborted) throw error
    })
    if (project.signal.aborted) return null
    project.assertCurrent()
    if (!verified || !verified.verified || verified.jobId !== jobId || verified.status !== 'succeeded'
      || verified.relativeOutputPath !== action.relativePath) return
    const { projectId, relativePath } = action
    const renderUrl = buildNomiLocalAssetUrl(projectId, relativePath)
    return {
      asset: {
        id: relativePath, source: 'project', kind: 'video', renderUrl,
        name: relativePath.split('/').pop() || row.title,
        origin: { source: 'project', projectId, relativePath },
      },
      markers: exportMarkers(verified.selfCheck, verified.pictureGaps),
      signal: project.signal,
    }
  })
}

/** Use the existing output and project-navigation owners, including their failure acknowledgement. */
export async function runExportJobTaskAction(action: ExportJobTaskCenterProjection['action']): Promise<boolean> {
  if (action.kind === 'return_to_export') {
    return revealNotificationTarget({ projectId: action.projectId, workspaceMode: 'preview' })
  }
  const bridge = getDesktopBridge()
  if (!bridge) return false
  if (action.kind === 'reveal_export_output') {
    return (await bridge.exports.showInFolder({ projectId: action.projectId, relativePath: action.relativePath })).ok
  }
  return (await bridge.exports.cancel(action.jobId)).ok
}
