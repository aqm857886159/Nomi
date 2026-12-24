import React from 'react'
import { readIpcFailureMessage } from '../../../../electron/shared/contracts/ipcInvokeFailure'
import { notify } from '../../../ui/notificationPolicy'
import { exportFailureStands, isExportCancelledError, readExportFailure, type ExportFailure } from '../../export/exportApi'
import type { TimelineState } from '../../timeline/timelineTypes'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { readClipNodeMeta } from './clipNodeModel'
import { clipNodeTimelineFromMeta } from './clipNodeSequence'

/** 剪辑节点自己说的那一句，全都从这里出。导出没成的那句，片段改了就收掉。 */
export function useClipNodeFeedback(nodeId: string, timeline: TimelineState) {
  const [said, setSaid] = React.useState<{ message: string; failure?: ExportFailure } | null>(null)
  const reportFeedback = React.useCallback((message: string, failure?: ExportFailure) => {
    notify({ identity: `ClipNode:${nodeId}`, reason: 'interaction', message, level: 'inline', present: (text) => setSaid({ message: text, failure }) })
  }, [nodeId])
  const reportExportFailure = (error: unknown, exported: TimelineState): void => {
    // 在任务中心取消的不是失败。
    if (isExportCancelledError(error)) return
    const now = useGenerationCanvasStore.getState().nodes.find(({ id }) => id === nodeId)
    const failure = readExportFailure(error, exported, now && clipNodeTimelineFromMeta(readClipNodeMeta(now.meta)))
    reportFeedback(failure.sentence ?? readIpcFailureMessage(error), failure)
  }
  const stands = said && (!said.failure || exportFailureStands(said.failure, timeline))
  return {
    feedback: stands ? <p role="status" className="m-0 px-2 py-1 text-caption text-nomi-ink-60">{said.message}</p> : null,
    reportFeedback,
    reportExportFailure,
    clearFeedback: () => setSaid(null),
  }
}
