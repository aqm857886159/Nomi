import React from 'react'
import { useTranslation } from 'react-i18next'
import { acceptAttrForKinds } from '../../../electron/shared/contracts/mediaImportPolicy'
import { useEditingImport } from '../assets/assetEditingImport'
import { withProjectAction } from '../project/projectCanvasReadSurface'
import { useWorkbenchStore } from '../workbenchStore'
import { refusedWhileLookingBack } from './timelineCommit'
import { isTimelineFileMissing } from './timelineFiles'
import type { TimelineClip } from './timelineTypes'
import { TimelineFileInput, type FilePickerTarget } from './TimelineFileInput'

/** 右键菜单会在选文件前卸载。选择器归时间轴面板，目标在点菜单时固定。 */
export function useTimelineFilePicker(report: (message: string) => void) {
  const { t } = useTranslation()
  const editing = useEditingImport()
  const ref = React.useRef<HTMLInputElement>(null)
  const pending = React.useRef<FilePickerTarget | null>(null)
  const open = (clip: TimelineClip, trackId: string) => withProjectAction(project => {
    const state = useWorkbenchStore.getState()
    if (refusedWhileLookingBack(state)) return
    if (editing?.busy || ref.current?.disabled) return report(t('assetLibrary.importBusy'))
    if (!ref.current) return
    pending.current = { project, clip, trackId, fps: state.timeline.fps, relink: isTimelineFileMissing(clip) }
    ref.current.accept = acceptAttrForKinds([clip.type])
    ref.current.click()
  }, () => report(t('timelineEditor.fileTargetChanged')))

  const take = () => {
    const target = pending.current
    pending.current = null
    return target
  }
  return { open, input: <TimelineFileInput inputRef={ref} take={take} report={report} /> }
}
