import type { JSX } from 'react'
import ImageQuickActionsToolbar, { type ImageQuickActionsToolbarProps } from './ImageQuickActionsToolbar'
import { createConnectedNode } from './nodeInputActions'
import { useQuickActionHost } from './useQuickActionHost'

/**
 * 生产里的图片浮条：`ImageQuickActionsToolbar`（纯展示，实验室也用它）+ 一键派生的宿主逻辑。
 * 只在浮条真的显示（选中、有图）时才挂载，所以模型目录 / 效果库的读取不会落到每张卡上。
 */
export function ImageQuickActionsToolbarHost({ onRegionEdit, ...toolbar }: Omit<ImageQuickActionsToolbarProps, 'quickActionBlocked' | 'quickActionGuides' | 'onQuickAction' | 'onCreateVideo' | 'regionEdit'> & {
  /** 打开「改一块」；能不能开、第二行说什么由宿主按已连的模型算。 */
  onRegionEdit: () => void
}): JSX.Element {
  const { quickActionBlocked, quickActionGuides, onQuickAction, regionEdit } = useQuickActionHost({
    node: toolbar.node,
    reportFeedback: toolbar.reportFeedback,
    onRegionEdit,
  })
  const onCreateVideo = () => createConnectedNode({
    anchorNodeId: toolbar.node.id, side: 'right', sourceKind: 'node', kind: 'video',
    position: toolbar.node.position, exactPosition: false,
  })
  return <ImageQuickActionsToolbar {...toolbar} onCreateVideo={onCreateVideo} quickActionBlocked={quickActionBlocked} quickActionGuides={quickActionGuides} regionEdit={regionEdit} onQuickAction={onQuickAction} />
}
