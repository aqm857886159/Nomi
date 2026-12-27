import React, { type JSX } from 'react'
import { createPortal } from 'react-dom'
import { useWorkbenchStore } from '../../workbenchStore'
import { TimelinePlanPreviewLayer } from '../../timeline/agent/TimelinePlanPreviewLayer'
import { timelineEditBands } from '../../timeline/agent/timelinePlanPreview'
import { useLiveTimelineAgentStep } from '../../timeline/agent/timelineAgentEdits'

/**
 * Marks what the last Agent turn changed, as a read-only overlay inside the
 * timeline's own scroll container. It lasts exactly as long as that step can
 * still be undone in one click: any later edit, or the undo itself, removes it.
 */
export function useTimelineAgentEditHighlight(surface: string, label: string): JSX.Element | null {
  const step = useLiveTimelineAgentStep()
  const scale = useWorkbenchStore((state) => state.timeline.scale)
  const bands = React.useMemo(() => timelineEditBands(step?.changes ?? []), [step])
  const [host, setHost] = React.useState<HTMLElement | null>(null)
  const wanted = surface === 'preview' && bands.length > 0
  React.useEffect(() => {
    // 必须限定在**剪辑面**那棵树里找宿主。WorkbenchShell 把去过的工作区都留在 DOM 里
    // （WorkspaceSlot 只是 `hidden`，为的是切回去时状态还在），所以生成画布那条时间轴
    // 同时也挂着 `[data-timeline-content]`——而且它排在剪辑面前面。
    // 裸 `document.querySelector` 于是稳稳地拿到那条**隐藏的**（0×0）内容层，
    // 色带被 Portal 进一个看不见的宿主里：功能"跑通了"，用户什么都看不到。
    setHost(wanted ? document.querySelector<HTMLElement>('.workbench-preview [data-timeline-content]') : null)
  }, [wanted])
  return host && wanted
    ? createPortal(<TimelinePlanPreviewLayer bands={bands} scale={scale} label={label} />, host)
    : null
}
