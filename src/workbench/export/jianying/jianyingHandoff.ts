// 「去剪映接着改」的渲染层：取数、调主进程、把结果留给顶栏的回执。
// 不住在按钮组件里：切页面、顶栏重排时进行中的状态和回执都不丢。
import { create } from 'zustand'

import type { JianyingSendResult, JianyingTextLayer, JianyingFailureCode } from '../../../../electron/shared/contracts/jianyingTypes'
import { getDesktopBridge } from '../../../desktop/bridge'
import { logRendererWarn } from '../../../desktop/rendererLog'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { withProjectAction } from '../../project/projectCanvasReadSurface'
import { declareStoreLifetime } from '../../project/storeLifetime'
import { selectCompositionAspectRatio, selectCompositionQuality, selectCompositionResolution } from '../../timeline/composition'
import { useWorkbenchStore } from '../../workbenchStore'
import { isExportCancelledError, prepareTimelineRenderPlan, readExportFailure } from '../exportApi'
import { TimelineMediaError } from '../timelineMedia'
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

/** 回执按码分样子：只有「素材没拿到」和「磁盘满」能从这一步抛出来，别的都算没做成。 */
const failureCodeOf = (error: unknown): JianyingFailureCode =>
  !(error instanceof TimelineMediaError) ? 'failed' : error.diskFull ? 'disk_full' : 'asset_missing'

/** 正在做的那一次：素材还在往本机存的时候，取消要停在这一层。 */
let current: AbortController | null = null

export function cancelJianyingHandoff(): void {
  current?.abort()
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
  const controller = new AbortController()
  current = controller
  try {
    const { timeline, manifest } = await prepareTimelineRenderPlan({
      timeline: workbench.timeline,
      aspectRatio: selectCompositionAspectRatio(workbench),
      projectId,
      resolution: selectCompositionResolution(workbench),
      quality: selectCompositionQuality(workbench),
      generationNodes: useGenerationCanvasStore.getState().nodes,
      signal: controller.signal,
    })
    controller.signal.throwIfAborted()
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
    if (controller.signal.aborted || isExportCancelledError(error)) {
      useJianyingHandoff.setState({ sending: false, result: null })
      return
    }
    logRendererWarn('jianying-send-failed', undefined, error)
    // 素材没存下来：说的和 MP4 导出失败同一句（点名哪几段）。
    const failure = readExportFailure(error, workbench.timeline, useWorkbenchStore.getState().timeline)
    // 回执窄：点名最多三段。
    const sentence = error instanceof TimelineMediaError && failure.sentence === error.message ? error.brief : failure.sentence
    useJianyingHandoff.setState({
      sending: false,
      result: { ok: false, code: failureCodeOf(error), ...(sentence ? { sentence } : {}), projectId },
    })
  }
}
