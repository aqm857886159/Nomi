// 「去剪映接着改」的渲染层：取数、调主进程、把结果留给顶栏的回执。
// 不住在按钮组件里：切页面、顶栏重排时进行中的状态和回执都不丢。
import { create } from 'zustand'

import type { JianyingSendResult, JianyingTextLayer } from '../../../../electron/shared/contracts/jianyingTypes'
import { getDesktopBridge } from '../../../desktop/bridge'
import { logRendererWarn } from '../../../desktop/rendererLog'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { withProjectAction } from '../../project/projectCanvasReadSurface'
import { declareStoreLifetime } from '../../project/storeLifetime'
import { selectCompositionAspectRatio, selectCompositionQuality, selectCompositionResolution } from '../../timeline/composition'
import { useWorkbenchStore } from '../../workbenchStore'
import { createTimelineRenderPlan } from '../exportApi'
import { layoutTextOverlays } from '../textOverlayPng'

type JianyingHandoffState = {
  sending: boolean
  /** 做完或失败后留着给回执；取消不留。 */
  result: (JianyingSendResult & { projectId: string }) | null
}

export const useJianyingHandoff = create<JianyingHandoffState>(() => ({ sending: false, result: null }))

declareStoreLifetime({
  store: 'useJianyingHandoff',
  fields: { sending: 'process', result: 'window' },
})

export function dismissJianyingReceipt(): void {
  useJianyingHandoff.setState({ result: null })
}

export function cancelJianyingHandoff(): void {
  void getDesktopBridge()?.exports?.cancelJianying?.()
}

export function openJianying(): void {
  void getDesktopBridge()?.exports?.openJianying?.()
}

export async function startJianyingHandoff(projectName: string): Promise<void> {
  const send = getDesktopBridge()?.exports?.sendToJianying
  if (!send || useJianyingHandoff.getState().sending) return
  const projectId = withProjectAction((project) => project.binding.projectId) ?? ''
  const workbench = useWorkbenchStore.getState()
  useJianyingHandoff.setState({ sending: true, result: null })
  try {
    const { timeline, manifest } = createTimelineRenderPlan({
      timeline: workbench.timeline,
      aspectRatio: selectCompositionAspectRatio(workbench),
      projectId,
      resolution: selectCompositionResolution(workbench),
      quality: selectCompositionQuality(workbench),
      generationNodes: useGenerationCanvasStore.getState().nodes,
    })
    const textLayers: JianyingTextLayer[] = layoutTextOverlays(timeline, manifest.profile.width, manifest.profile.height)
      .map(({ clip, box }) => ({
        id: clip.id,
        startFrame: clip.startFrame,
        endFrame: clip.endFrame,
        text: clip.text.trim(),
        fontFamily: clip.fontFamily,
        box: { fontSizePx: box.fontSizePx, centerX: box.centerX, centerY: box.centerY, rotation: box.rotation, hasBackdrop: box.hasBackdrop },
      }))
    const result = await send({ projectId, title: projectName, manifest, textLayers })
    useJianyingHandoff.setState({
      sending: false,
      result: !result.ok && result.code === 'cancelled' ? null : { ...result, projectId },
    })
  } catch (error) {
    logRendererWarn('jianying-send-failed', undefined, error)
    useJianyingHandoff.setState({ sending: false, result: { ok: false, code: 'failed', projectId } })
  }
}
