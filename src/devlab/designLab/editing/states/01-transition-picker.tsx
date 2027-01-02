// 设计实验室 · 剪辑面 · 右侧属性栏接缝转场三态
//
// 顺序有意义：`labStates.mjs` 按本屏目录（screens/editing/）里 `NN-*.tsx` 的文件名排序解析，
// 同目录的 `index.tsx` 按同样顺序拼接，走查再拿活页面的 `window.__designLabStates`
// 与解析结果逐项比对——三者对不上当场红。加状态时别打乱文件名的数字前缀。
//
// 转场选择器已从接缝浮层（TimelineTransitionPicker）迁入右侧属性栏（PreviewInspector 接缝视图），
// 这里的 3 个状态用现役真实 PreviewInspector + selectedTimelineSeam 渲染。
import React, { type JSX } from 'react'
import PreviewInspector from '../../../../workbench/preview/inspector/PreviewInspector'
import type { TimelineTransitionType } from '../../../../workbench/timeline/timelineTypes'
import { loadTimeline } from '../../../../workbench/timeline/kernel/timelineSavedForm'
import { useWorkbenchStore } from '../../../../workbench/workbenchStore'
import { LAB_TRANSITION, LAB_VIDEO_A_ID, LAB_VIDEO_B_ID, labTimeline } from '../editingFixtures'
import { InspectorStage } from '../editingLabKit'
import type { LabState } from '../../labScreen'

function SeamInspectorCell({ type }: { type: TimelineTransitionType }): JSX.Element {
  React.useMemo(() => {
    const base = labTimeline()
    const transitions = type === 'cut' ? [] : [{ ...LAB_TRANSITION, type }]
    const timeline = loadTimeline({ ...base, transitions }).timeline
    useWorkbenchStore.setState({
      timeline,
      selectedTimelineClipIds: [],
      selectedTimelineSeam: { fromClipId: LAB_VIDEO_A_ID, toClipId: LAB_VIDEO_B_ID },
    })
    return null
  }, [type])
  return (
    <InspectorStage>
      <PreviewInspector />
    </InspectorStage>
  )
}

export const TRANSITION_PICKER_STATES: readonly LabState[] = [
  {
    id: 'picker-01-dissolve',
    name: '右侧接缝转场 · 叠化（带时长步进）',
    source: '现役 PreviewInspector.tsx 接缝视图：叠化 + 时长步进',
    coverage: 'shell',
    render: () => <SeamInspectorCell type="dissolve" />,
  },
  {
    id: 'picker-02-cut',
    name: '右侧接缝转场 · 直接切（无时长行）',
    source: '现役 PreviewInspector.tsx 接缝视图：直接切（空接缝默认态）',
    coverage: 'shell',
    render: () => <SeamInspectorCell type="cut" />,
  },
  {
    id: 'picker-03-fade',
    name: '右侧接缝转场 · 闪黑（带时长步进）',
    source: '现役 PreviewInspector.tsx 接缝视图：闪黑 + 时长步进',
    coverage: 'shell',
    render: () => <SeamInspectorCell type="fade" />,
  },
]
