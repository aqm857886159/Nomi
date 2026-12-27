import {
  awaitedFrameToken, awaitedIn, awaitedMediaToken, awaitedWordsToken, sameApprovableRequest,
  type ApprovedRequest, type ApprovedRequestAwait,
} from '../../../../electron/shared/canvas/approvedRequest'
import type { GenerationScopePlan } from '../../../../electron/shared/agentCapabilities/generationShotScope'
import { readAspectRatioGeometry } from '../../../../electron/shared/aspectRatioValue'
import { NODE_LANDED_META_KEYS } from '../../../../electron/shared/canvas/landedNodeFields'
import { tiptapDocFromPlainText } from '../../../../electron/shared/canvas/textNodeBody'
import type { ProjectBinding } from '../../../../electron/shared/projectBinding'
import type { CanvasConsentShot, TaskRequestDto } from '../../api/taskApi'
import { isComfyuiVendorKey } from '../model/comfyuiVendor'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { getGenerationNodeCatalogKind, getGenerationNodeExecutionKind } from '../model/generationNodeKinds'
import { isAspectRatioControl, optionValue } from '../nodes/controls/parameterControlModel'
import { resolveRenderedControls } from '../nodes/nodeModelArchetype'
import { generationNodeLedger } from '../spend/spendConfirm'
import { connectedVideoAspectMeta } from '../store/canvasConnectDerivations'
import { createRunId } from '../store/canvasIds'
import { prepareCatalogTaskRequest } from './catalogTaskActions'
import { catalogReadOnce, selectedModelKey, selectedVendor } from './catalogTaskResolve'
import { catalogTaskOf, sendPromptSuffix } from './canvasNodeTask'
import type { RunGraph } from './runProjectDelivery'

// 卡上点了确认的那一刻，把这一批每一镜要发的那一份请求造出来（造法和真发是同一条：`catalogTaskOf` → `prepareCatalogTaskRequest`），
// 交主进程封住。轮到它时主进程发的就是这一份，渲染层只交占位里该填的产物（`catalogTaskActions.canvasRunSubmitter`）。

/** 一镜手里的同意：运行记录号 + 点头的那一份请求。两样一起来，不会有号没有请求。 */
export type CanvasConsent = Readonly<{ runRecordId: string; approved: ApprovedRequest }>
export type CanvasConsents = ReadonlyMap<string, CanvasConsent>

/** 节点 → 运行记录号：收回同意、任务列表只认号。 */
export const consentRecordIds = (consents: CanvasConsents | undefined): Map<string, string> =>
  new Map([...consents ?? []].map(([nodeId, consent]) => [nodeId, consent.runRecordId]))

export const consentsOf = (shots: readonly CanvasConsentShot[]): CanvasConsents =>
  new Map(shots.map(({ nodeId, runRecordId, approved }) => [nodeId, { runRecordId, approved }]))

type Size = Readonly<{ width: number; height: number }>

/** 同一批里还没出的上一步，先换成一张「会出在这里」的占位：文字是一段占位的字，别的是一个占位地址。 */
export function asAwaited(node: GenerationCanvasNode, size: Size | null = null): GenerationCanvasNode {
  const kind = getGenerationNodeExecutionKind(node.kind)
  if (kind === 'text') return { ...node, contentJson: tiptapDocFromPlainText(awaitedWordsToken(node.id)) }
  if (kind !== 'image' && kind !== 'video' && kind !== 'audio' && kind !== 'model3d') return node
  // 上一次出的图的尺寸不算数：新的一张出来才知道。
  const meta: Record<string, unknown> = { ...(node.meta ?? {}) }
  for (const key of NODE_LANDED_META_KEYS) delete meta[key]
  const url = awaitedMediaToken(node.id, kind)
  return {
    ...node,
    meta: size && kind === 'image' ? { ...meta, imageWidth: size.width, imageHeight: size.height } : meta,
    result: { id: url, type: kind, url, createdAt: 0 },
  }
}

/** 这里只用规划里的先后和用到的连线。 */
export type BatchOrder = Pick<GenerationScopePlan, 'waves' | 'edgesUsed'>

/** 同一批里排在它前面、这次才出的上一步。 */
export function upstreamInBatch(plan: BatchOrder, nodeId: string): string[] {
  const planned = new Set(plan.waves.flat())
  return plan.edgesUsed.filter((edge) => edge.target === nodeId && planned.has(edge.source)).map((edge) => edge.source)
}

/** 轮到这一镜时它会看到的那张图：等着的那几步都按「出好了」算。报价和点头封请求用同一张。 */
export function graphAwaiting(graph: RunGraph, waiting: readonly string[], size: Size | null = null): RunGraph {
  if (!waiting.length) return graph
  const ids = new Set(waiting)
  return { ...graph, nodes: graph.nodes.map((node) => ids.has(node.id) ? asAwaited(node, size) : node) }
}

const slotsOf = (node: GenerationCanvasNode): ApprovedRequestAwait[] => {
  const kind = getGenerationNodeExecutionKind(node.kind)
  if (kind === 'text') return [{ token: awaitedWordsToken(node.id), from: node.id, gives: 'words' }]
  if (kind !== 'image' && kind !== 'video' && kind !== 'audio' && kind !== 'model3d') return []
  const media: ApprovedRequestAwait = { token: awaitedMediaToken(node.id, kind), from: node.id, gives: 'media' }
  return kind === 'video' ? [media, { token: awaitedFrameToken(node.id), from: node.id, gives: 'frame' }] : [media]
}

/** 上一步的图出来以后，这一镜的画幅可能是哪几种：它自己那个比例控件上的每一档。没有比例控件 → 不跟着图走。 */
function possibleSizes(node: GenerationCanvasNode, graph: RunGraph): Size[] {
  const meta = node.meta ?? {}
  const modelKey = selectedModelKey(node)
  const option = { modelKey, vendor: selectedVendor(node), value: modelKey, label: modelKey, kind: getGenerationNodeCatalogKind(node.kind), meta }
  const kind = getGenerationNodeExecutionKind(node.kind)
  return resolveRenderedControls(option, meta, kind === 'image', kind === 'video', { node, graph })
    .filter(isAspectRatioControl)
    .flatMap((control) => control.options.map(optionValue))
    .flatMap((value) => {
      const ratio = readAspectRatioGeometry(value)
      return ratio ? [{ width: ratio.width * 100, height: ratio.height * 100 }] : []
    })
}

/**
 * 这一批要花钱的每一镜，点头时要发的那一份。`unsendable` = 这一刻就造不出请求的（没写提示词、模型停用了……）：
 * 不为它开同意，轮到时照这个原因记失败；等着它的那几镜也一样。别的镜照常。
 * `known` = 出卡前就查出来发不出去的（卡上已经写明不算在内）：点头之后就算又能发了，也不替他补发。
 */
export async function approveCanvasRequests(input: {
  plan: BatchOrder
  graph: RunGraph
  projectTarget: ProjectBinding
  production?: (nodeId: string) => CanvasConsentShot['production']
  known?: ReadonlyMap<string, Error>
}): Promise<{ shots: CanvasConsentShot[]; unsendable: Map<string, Error> }> {
  return buildBatch(input, 'approve')
}

/**
 * 出卡之前先看一眼：这一批里哪几个此刻就发不出去、为什么。和点头时造请求同一条路，只看不写——接上一条视频的那几镜不真抽尾帧。
 * `unticked` = 卡上默认没勾的（已经有图）：它自己重出不了，不连累接在它后面的，那几镜用它现在的图。
 */
export async function unsendableNow(input: { plan: BatchOrder; graph: RunGraph; projectTarget: ProjectBinding; unticked?: ReadonlySet<string> }): Promise<ReadonlyMap<string, Error>> {
  return (await buildBatch(input, 'look')).unsendable
}

async function buildBatch(input: Parameters<typeof approveCanvasRequests>[0] & { unticked?: ReadonlySet<string> }, purpose: 'approve' | 'look'): Promise<{ shots: CanvasConsentShot[]; unsendable: Map<string, Error> }> {
  const { plan, projectTarget } = input
  const byId = new Map(input.graph.nodes.map((node) => [node.id, node]))
  const planned = new Set(plan.waves.flat())
  const catalog = catalogReadOnce()
  const shots: CanvasConsentShot[] = []
  const unsendable = new Map<string, Error>(input.known)
  // 按波次造：等着的那一步自己就发不出去的，这一镜也不用造。
  for (const nodeId of planned) {
    const target = byId.get(nodeId)
    if (!target || generationNodeLedger(target) !== 'run' || unsendable.has(nodeId)) continue
    const upstream = upstreamInBatch(plan, nodeId)
    const broken = upstream.filter((source) => !input.unticked?.has(source)).map((source) => unsendable.get(source)).find(Boolean)
    if (broken) { unsendable.set(nodeId, broken); continue }
    const runRecordId = createRunId(nodeId)
    const comfyPromptId = crypto.randomUUID()
    const build = async (size: Size | null): Promise<{ vendor: string; request: TaskRequestDto }> => {
      const seen = graphAwaiting(input.graph, upstream, size)
      // 首帧落地时画布会按它的画幅重铺这一镜的默认比例（`reseedChangedFirstFrames`）：点头时用同一个函数先算出来。
      const meta = size ? connectedVideoAspectMeta(seen, target) : undefined
      const node = meta ? { ...target, meta } : target
      const graph = meta ? { ...seen, nodes: seen.nodes.map((entry) => entry.id === nodeId ? node : entry) } : seen
      const suffix = sendPromptSuffix(node, graph)
      const task = catalogTaskOf(node, { projectTarget, nodes: graph.nodes, edges: graph.edges, idempotencyKey: runRecordId, promptSuffix: suffix })
      const { vendor, request } = await prepareCatalogTaskRequest(task.node, { ...task.options, ...catalog, lookOnly: purpose === 'look' })
      return { vendor, request: isComfyuiVendorKey(vendor) ? { ...request, extras: { ...request.extras, comfyPromptId } } : request }
    }
    try {
      const first = await build(null)
      const requests: [TaskRequestDto, ...TaskRequestDto[]] = [first.request]
      const followsPicture = upstream.some((source) => getGenerationNodeExecutionKind(byId.get(source)!.kind) === 'image')
      for (const size of followsPicture && purpose === 'approve' ? possibleSizes(target, input.graph) : []) {
        const { request } = await build(size)
        if (!requests.some((known) => sameApprovableRequest(known, request))) requests.push(request)
      }
      const slots = upstream.flatMap((source) => slotsOf(byId.get(source)!))
      const used = new Set(requests.flatMap((request) => [...awaitedIn(request, slots.map((slot) => slot.token))]))
      const production = input.production?.(nodeId)
      shots.push({
        nodeId, runRecordId, vendor: first.vendor,
        approved: { requests, awaits: slots.filter((slot) => used.has(slot.token)) },
        ...(production ? { production } : {}),
      })
    } catch (error) {
      unsendable.set(nodeId, error instanceof Error ? error : new Error(String(error)))
    }
  }
  return { shots, unsendable }
}
