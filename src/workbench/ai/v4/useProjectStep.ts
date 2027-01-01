// 「这个项目拍到哪了、现在该做哪一步」的 React 读口，外加本机就能做的两步（剪成一条、看片）。
// 判断在 agentPanelV4EmptyState；输入框上的卡和分镜页右上那颗钮读的是同一个。
import React from 'react'
import { isGenerationNodeBusy } from '../../generationCanvas/components/canvasProductionScope'
import { useGenerationQueueStore } from '../../generationCanvas/runner/generationQueueStore'
import { useProductionCanvasLandingStore } from '../../production/productionCanvasLandingStore'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { selectStableCanvasNodes } from '../../generationCanvas/store/canvasNodeProjection'
import { arrangeShots } from '../../timeline/arrangeShots'
import { useWorkbenchStore } from '../../workbenchStore'
import { nextStep, projectGlance } from './agentPanelV4EmptyState'

function openFilm(): boolean {
  const store = useWorkbenchStore.getState()
  store.setTimelinePlayhead(0)
  store.setWorkspaceMode('preview')
  return true
}

/** 「看片」点了就放：翻到预览页、从头放。 */
function watchFilm(): boolean {
  openFilm()
  useWorkbenchStore.getState().setTimelinePlaying(true)
  return true
}

export function useProjectStep(materials: Readonly<{ images: number; script: boolean }>) {
  const nodes = useGenerationCanvasStore(selectStableCanvasNodes)
  const designs = useWorkbenchStore((state) => state.storyboardDesignsByDocumentId)
  const activeStoryboardId = useWorkbenchStore((state) => state.activeStoryboardId)
  const timeline = useWorkbenchStore((state) => state.timeline)
  const glance = React.useMemo(
    // 连线只用来认「这张首帧是哪一镜的」，出图出视频都会换节点，跟着节点一起重读就够。
    () => projectGlance({ nodes, edges: useGenerationCanvasStore.getState().edges }, designs, activeStoryboardId, timeline),
    [nodes, designs, activeStoryboardId, timeline],
  )
  // 差的那几镜里有正在拍 / 排着队 / 制作流程占着的，就不再给「拍完」那一步（再派一次是重复扣费）。
  const runs = useProductionCanvasLandingStore((state) => state.runs)
  useGenerationQueueStore((state) => state)
  const filming = glance.shots.some((shot) => !shot.done && isGenerationNodeBusy(nodes.find((node) => node.id === shot.nodeId), runs))
  /** 只排数过、还没上时间轴的那几镜；排成了才翻到预览页。 */
  const cut = React.useCallback(async (refuse: (message: string) => void): Promise<boolean> => {
    const nodeIds = glance.shots.flatMap((shot) => (shot.done && !shot.placed && shot.nodeId ? [shot.nodeId] : []))
    if (!nodeIds.length) return false
    const ok = await arrangeShots(
      { nodeIds, ...(glance.designId ? { storyboardDesignId: glance.designId } : {}) },
      { receipt: () => undefined, refuse },
    )
    return ok && openFilm()
  }, [glance])
  return { glance, step: filming ? null : nextStep(glance.shots, materials), cut, watch: watchFilm }
}
