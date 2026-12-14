import React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from '../../../ui/toast'
import { frameTimelineDisabledReason } from '../agent/sendFrameToTimeline'
import type { GenerationCanvasNode, NodeGroup } from '../model/generationCanvasTypes'
import type { GroupArrangeMode } from '../model/groupArrange'
import { useProductionCanvasLandingStore } from '../../production/productionCanvasLandingStore'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { groupGenerateDisabledReason } from './groupGenerate'
import { downloadGroupResults, groupDownloadTargets } from './groupDownload'
import type { CanvasGroupToolbarModel } from './CanvasGroupToolbar'
import type { FrameContextMenuAction } from './FrameContextMenu'

export function useCanvasGroupToolbar({
  selectedGroup,
  allNodes,
  visibleNodeIds,
  canvasZoom,
  canvasOffsetX,
  canvasOffsetY,
  stageWidth,
  stageHeight,
  readOnly,
  runFrameAction,
}: {
  selectedGroup: NodeGroup | null
  allNodes: readonly GenerationCanvasNode[]
  visibleNodeIds: ReadonlySet<string>
  canvasZoom: number
  canvasOffsetX: number
  canvasOffsetY: number
  stageWidth: number
  stageHeight: number
  readOnly: boolean
  runFrameAction: (groupId: string, action: FrameContextMenuAction) => void
}): CanvasGroupToolbarModel | undefined {
  const { t } = useTranslation()
  const arrangeGroup = useGenerationCanvasStore((state) => state.arrangeGroup)
  const setGroupColor = useGenerationCanvasStore((state) => state.setGroupColor)
  const productionRuns = useProductionCanvasLandingStore((store) => store.runs)
  const base = React.useMemo((): Omit<CanvasGroupToolbarModel, 'canvasOffsetX' | 'canvasOffsetY' | 'stageWidth' | 'stageHeight'> | undefined => {
    if (!selectedGroup || selectedGroup.collapsed || !selectedGroup.nodeIds.length || readOnly) return undefined
    const targets = groupDownloadTargets(allNodes, selectedGroup.nodeIds)
    // 与点击后真正派发的集合同一份推导（共用主人的 group 意图）；置灰时原因也从主人的分行来。
    const generateDisabledReason = groupGenerateDisabledReason(selectedGroup.nodeIds, allNodes, productionRuns)
    const timelineDisabledReason = frameTimelineDisabledReason(selectedGroup.nodeIds, allNodes)
    return {
      group: selectedGroup,
      canvasZoom,
      memberCount: selectedGroup.nodeIds.filter((nodeId) => visibleNodeIds.has(nodeId)).length,
      canGenerate: generateDisabledReason === undefined,
      generateDisabledReason,
      canSendToTimeline: timelineDisabledReason === undefined,
      timelineDisabledReason,
      canDownload: targets.length > 0,
      onGenerate: () => runFrameAction(selectedGroup.id, 'generate'),
      onSendToTimeline: () => runFrameAction(selectedGroup.id, 'timeline'),
      onDissolve: () => runFrameAction(selectedGroup.id, 'dissolve'),
      onArrange: (mode: GroupArrangeMode) => arrangeGroup(selectedGroup.id, mode),
      onColor: (color: string) => setGroupColor(selectedGroup.id, color),
      // 改名 / 说明、折叠成卡、删除：≤3 个动作直接摆图标，不藏进「⋯」（10-10 拍板）；与右键菜单同一个执行口。
      onEdit: () => runFrameAction(selectedGroup.id, 'edit'),
      onCollapse: () => runFrameAction(selectedGroup.id, 'collapse'),
      onDelete: () => runFrameAction(selectedGroup.id, 'delete'),
      onDownload: () => {
        void downloadGroupResults(targets, selectedGroup.name || 'group', (count) => toast(t('generationCommon.canvas.group.toolbarDownloadSaved', { count }), 'success'))
      },
    }
  }, [allNodes, arrangeGroup, canvasZoom, productionRuns, readOnly, runFrameAction, selectedGroup, setGroupColor, t, visibleNodeIds])
  // 平移时 offsetY 每帧都在变：只在这一层把它拼进去，上面那份（含下载目标的遍历）不跟着重算。
  return React.useMemo(() => (base ? { ...base, canvasOffsetX, canvasOffsetY, stageWidth, stageHeight } : undefined), [base, canvasOffsetX, canvasOffsetY, stageWidth, stageHeight])
}
