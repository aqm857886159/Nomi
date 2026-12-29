// 画布只决定何时铺视频比例，档位选择与外部起草共用 deriveVideoAspectDefault。
//
// 为什么收到这里（2026-10-22，R-d2-defaults #1）：这条默认以前有两个 owner——选模型时铺一次
// （buildNodeModelChangePatch），生成框挂载时再按它「纠正」一次（NodeParameterControls 的 effect）。
// 后者不认 Agent 写的值：Agent 写 9:16，节点一点开就被改成 16:9，之后在节点上点生成发的就是 16:9。
// 「打开节点」不是用户改参数的手势，数据不该因为它变。现在只有三个手势会铺这条默认：
//   ① 选模型（buildNodeModelChangePatch）——换模型本来就重铺全部默认值；
//   ② 新卡自动选模型（useNodeModelAutoSelect）——用户手建的卡第一次拿到模型；
//   ③ 连线（store/canvasConnectDerivations，单连 / 组连线 / Agent 计划连线 / 3D 站位连线共用）——
//      只改**没被明确选过**比例的视频节点（用户 2026-10-22 Q2 拍板）；断线、删上游不回头改；
//   ④ 切方式（NodeParameterControls.handleModeSwitch）——未明确选过比例时按目标方式重算（视频编辑默认跟随原视频 auto，
//      参考 / 文生维持 07-17 的 16:9 / 9:16 规则）。
// 「明确选过」只有一个标记 `aspect_ratio_user_set`：用户在比例控件上选、或落地时 Agent / 分镜写了合法比例。
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import type { ModelOption } from '../../../config/models'
import { toAspectSeedControl, type DynamicModelControl } from './controls/parameterControlModel'
import { resolveRenderedControls, resolveRenderedMode } from './nodeModelArchetype'
import {
  applyVideoAspectSeed, videoAspectSeedPatch as seedPatch, type VideoAspectSeedInput as SeedInput,
} from '../../../../electron/shared/canvas/videoAspectSeed'
export { applyVideoAspectSeed, firstFrameResultAspect } from '../../../../electron/shared/canvas/videoAspectSeed'

export type VideoAspectSeedInput = Omit<SeedInput, 'controls' | 'nodes' | 'edges'> & {
  controls: readonly DynamicModelControl[]
  nodes: readonly GenerationCanvasNode[]
  edges: readonly GenerationCanvasEdge[]
}

export function videoAspectSeedPatch(input: VideoAspectSeedInput): Record<string, unknown> {
  return seedPatch({ ...input, controls: input.controls.map(toAspectSeedControl) })
}

/** 切视频生成方式后按新方式重铺未明确选过的比例默认（编辑方式让位给 auto，参考/文生维持 16:9/9:16）。 */
export function seedVideoAspectForModeSwitch(input: {
  node: GenerationCanvasNode
  nextMeta: Record<string, unknown>
  nodes: readonly GenerationCanvasNode[]
  edges: readonly GenerationCanvasEdge[]
  option: ModelOption | null
  isImageLike: boolean
}): Record<string, unknown> {
  const nextNode = { ...input.node, meta: input.nextMeta }
  const nextNodes = input.nodes.map((item) => (item.id === input.node.id ? nextNode : item))
  const nextGraph = { nodes: nextNodes, edges: input.edges }
  const mode = resolveRenderedMode(input.option, input.nextMeta, true, { node: nextNode, graph: nextGraph })
  const controls = resolveRenderedControls(input.option, input.nextMeta, input.isImageLike, true, { node: nextNode, graph: nextGraph })
  const patch = videoAspectSeedPatch({
    nodeId: input.node.id,
    nodes: nextNodes,
    edges: input.edges,
    controls,
    meta: input.nextMeta,
    mode,
    respectExplicit: true,
  })
  return applyVideoAspectSeed(input.nextMeta, patch)
}
