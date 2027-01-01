import React from 'react'
import type { VendorPricePreview, VendorPriceRequest } from '../../../../electron/shared/contracts/vendorPricePreview'
import { spokenLineSeconds } from '../../../../electron/shared/audioCapabilities/seedAudio15WireFacts'
import { getDesktopBridge } from '../../../desktop/bridge'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { getGenerationNodeExecutionKind, isGenerationNodeKind } from '../model/generationNodeKinds'
import { hasUsableModelForGenerationNode } from '../adapters/modelOptionsAdapter'
import type { ComposerGraph } from '../nodes/composerGraphSnapshot'
import { buildCatalogTaskRequest } from '../runner/catalogTaskActions'
import { builtinVendorKeyOfKey } from '../../../../electron/shared/builtinVendorIdentity'
import { projectChannelFacts } from '../../../../electron/shared/modelArchetypes'
import { dispatchedAttempt, resolveTaskArchetype } from '../runner/catalogTaskResolve'
import { declaredShotDurationSeconds } from '../nodes/director/model/directorPreviewState'
import { holdRelayFirstFrame, resolveGenerationReferences } from '../runner/generationReferenceResolver'
import { layerSplitComposerState } from '../nodes/layerSplitComposerState'
import { regionEditExecutionNode, type RegionEditRequest } from '../regionEdit/regionEdit'
import { sampleByTaskId, type SampleFacts, type SampleFinalRequest } from '../model/sampleFacts'
import type { PricedItem } from '../../../../electron/shared/contracts/vendorPriceTotals'
import type { GenerationCanvasState } from '../store/canvasStoreTypes'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { selectCanvasNodeById } from '../store/canvasNodeGenerationIndex'
import { createComposerGraphSelector } from '../nodes/composerGraphSnapshot'
import { STARTER_VIDEO_RESOLUTIONS } from '../../../../electron/shared/contracts/generationModelDefaultsContract'
import { starterResolutionOfNode, withStarterResolution } from './starterResolutionOfNode'
import { printableCost } from './sendCostFormat'

/** 改参数后等这么久再问价（连着改只问最后一次）。 */
export const PRICE_DEBOUNCE_MS = 100
/** 改参数后旧数最多再留这么久：新价在这之内回来就直接换，不闪成箭头；过了还没回来就收成只剩箭头。 */
export const PRICE_HOLD_MS = 300

/** 图层分离还没放图时，问价用的占位输入图（只进约价请求、不上传不发；价目只数张数，不看图）。 */
const LAYER_SPLIT_PRICE_PLACEHOLDER = 'nomi-local://asset/layer-split-price-placeholder.png'

/**
 * 约价只读发送那一刻的最终请求（交接处 `archetype-panel-request` 的产出，`buildCatalogTaskRequest`），
 * 不另拼一份；提示词清掉再交主进程（不让正文过 IPC，改一个字也不重问）。只读、不上传、不发。
 * 只有选了嗓子念台词的，价跟着念多久走：先折成整秒带过去（`spokenLineSeconds`，主进程从真发的报文折的也是它），秒数没变就不重问。
 * 图层分离一次只拆 1 张：还没放图（发送键灰着）时按「放进那一张之后」要发的请求问价——价只随层数 / 清晰度变，
 * 键上的数不因参考被拿掉而消失（板 2026-11-26-layer-split · layers.no-image-hint「价照印」）。
 */
function generationPriceCandidate(node: GenerationCanvasNode, graph: ComposerGraph, rowId: string, regionEdit?: RegionEditRequest): PriceCandidate {
  // 目录行能带用户填价的媒体节点都问价目主人，由它判断自填价和官方价目是否适用。
  // 按节点登记表的出图 / 出视频 / 出音频种类认，不按 kind 字面：角色卡、场景卡、首帧卡也是出图节点（旧写法只认 image / video，
  // 它们的发送键、确认卡上永远是「价未知」）。
  const execution = isGenerationNodeKind(node.kind) ? getGenerationNodeExecutionKind(node.kind) : undefined
  if (execution !== 'image' && execution !== 'video' && execution !== 'audio') return { rowId, request: null }
  if (!hasUsableModelForGenerationNode(node, graph)) return { rowId, request: null }
  return projectPriceCandidate(node, graph, rowId, regionEdit)
}

function projectPriceCandidate(node: GenerationCanvasNode, graph: ComposerGraph, rowId: string, regionEdit?: RegionEditRequest): PriceCandidate {
  try {
    const prompted = node.prompt?.trim() ? node : { ...node, prompt: '…' }
    const draft = layerSplitComposerState(node, graph)?.inputCount === 0
      ? { ...prompted, meta: { ...(prompted.meta ?? {}), referenceImageUrls: [LAYER_SPLIT_PRICE_PLACEHOLDER] } }
      : prompted
    const references = resolveGenerationReferences(draft, { nodes: graph.nodes, edges: graph.edges })
    holdRelayFirstFrame(references)
    // 改一块的比例按源图定（建请求时从这张图里读源图尺寸），问价和真发给的是同一张图，约价才不会按方图报。
    const { vendor, request, outputCount } = buildCatalogTaskRequest(draft, { references, ...(regionEdit ? { regionEdit, referenceContext: graph } : {}) })
    const spokenSeconds = node.prompt?.trim() && request.extras?.preset_voice ? spokenLineSeconds(request.prompt, request.extras.speech_rate) : null
    return { rowId, ...(outputCount ? { outputCount } : {}),
      request: { vendorKey: vendor, request: { ...request, prompt: '', negativePrompt: undefined }, ...(spokenSeconds ? { spokenSeconds } : {}) } }
  } catch {
    return { rowId, request: null }
  }
}

export function priceRequest(node: GenerationCanvasNode, graph: ComposerGraph): VendorPriceRequest | null {
  return generationPriceCandidate(node, graph, node.id).request
}

export type CanvasConnectShot = Readonly<{ kind: 'image' | 'video'; prompt: string; seconds?: number; price: PriceCandidate }>

/** 连接页只读本地价目，不要求已连 Key。仅对原卡明确指定的 APIMart 模型问价，未选不猜；原话只在本窗显示。 */
export function canvasConnectShot(node: GenerationCanvasNode, graph: ComposerGraph): CanvasConnectShot | undefined {
  const kind = isGenerationNodeKind(node.kind) ? getGenerationNodeExecutionKind(node.kind) : undefined
  if (kind !== 'image' && kind !== 'video') return undefined
  const vendor = dispatchedAttempt(node)?.vendorKey
  const archetype = kind === 'video' && node.meta ? resolveTaskArchetype(node.meta) : null
  const fixedSeconds = archetype ? projectChannelFacts(archetype, vendor).fixedOutput?.durationSeconds : undefined
  const seconds = kind === 'video' ? fixedSeconds ?? declaredShotDurationSeconds(node) : undefined
  const price = builtinVendorKeyOfKey(vendor) === 'apimart' && (kind === 'image' || seconds)
    ? projectPriceCandidate(node, graph, node.id)
    : { rowId: node.id, request: null }
  return { kind, prompt: node.prompt?.trim() ?? '', seconds, price }
}

/**
 * 出高清要约的价：问的是「真要发出去的那个出高清请求体」（样片号 + 清晰度，走样片行的出高清方式）。
 * 价目主人认请求体里的 `draft_task_id`：官方 Billing 写明样片转成片「Settlement uses the corresponding token unit price」，
 * 所以这颗钮印「价未知 · 按 token」，不靠界面特判。不走公开价的那家由价目主人回 null（钮上不印数）。
 */
export function sampleFinalPriceRequest(sample: SampleFacts, resolution: string): VendorPriceRequest | null {
  const final = sample.archetype.sampleOf?.final
  if (!final || !sample.vendorKey) return null
  return {
    vendorKey: sample.vendorKey,
    request: {
      kind: (final.transportTaskKind ?? 'text_to_video') as VendorPriceRequest['request']['kind'],
      prompt: '',
      extras: { modelKey: sample.modelKey, modelAlias: sample.modelKey, archetype: { id: sample.archetype.id, modeId: final.id }, draft_task_id: sample.draftTaskId, resolution },
    },
  }
}

/** 一次性读一份约价（确认框按钮上那个数）：读不到 / 不约价 → null。和下面的钩子走同一条 IPC。 */
export async function readPricePreviewOnce(input: VendorPriceRequest | null): Promise<VendorPricePreview | null> {
  const read = getDesktopBridge()?.onboarding?.vendorPricePreview
  if (!input || !read) return null
  return read(input).catch(() => null)
}

/** 一批问价请求一起读回来，排成合计函数要的那一份（`priceTotalsForDisplay` 的入参）。批量条、确认卡同一个读法；只串一层 then，回来的那一拍和改前一样。 */
function readPricedItems(requests: readonly (VendorPriceRequest | null)[], onItems: (items: PricedItem[]) => void): void {
  void Promise.all(requests.map((request) => readPricePreviewOnce(request))).then((prices) => {
    onItems(requests.map((request, index) => ({ vendorKey: request?.vendorKey ?? '', price: prices[index] ?? null })))
  })
}

/**
 * 付费确认卡上的一项要问的价：这一笔属于卡上哪一行（逐项勾选按行过滤；一行可以有几笔，比如分镜的首帧 + 镜头），
 * 问的就是发送那一刻的那一份请求。`request: null` = 这一笔不约价（计入估不出，不当 0）。
 */
export type PriceCandidate = Readonly<{ rowId: string; quoteId?: string; request: VendorPriceRequest | null; outputCount?: number }>

/**
 * 一个要发出去的节点的问价单——确认卡唯一的造法（画布批量、列表「生成全部」、单节点、任务中心重试、分镜批量都从这里造）：
 * 普通生成问的是发送键那一份（`priceRequest`）；出高清问的是出高清钮那一份（`sampleFinalPriceRequest`，按样片号）；
 * 改一块问的是写字框那一份（带圈图、比例照源图）。
 * `graph` 是这个节点读参考的那张图（还没落到画布上的草稿传草稿图）。
 */
export function priceCandidateOf(
  node: GenerationCanvasNode,
  graph: ComposerGraph,
  options: { rowId?: string; sampleFinal?: SampleFinalRequest; regionEdit?: RegionEditRequest } = {},
): PriceCandidate {
  const rowId = options.rowId ?? node.id
  if (options.regionEdit) {
    const edited = regionEditExecutionNode(node, options.regionEdit)
    return generationPriceCandidate(edited, { nodes: [edited], edges: [] }, rowId, options.regionEdit)
  }
  if (!options.sampleFinal) return generationPriceCandidate(node, graph, rowId)
  const sample = sampleByTaskId(node, options.sampleFinal.draftTaskId)
  return { rowId, request: sample ? sampleFinalPriceRequest(sample, options.sampleFinal.resolution) : null }
}

/**
 * 确认卡上一组问价单读回来的价：卡开着时要发的东西不变，开卡读一次；还没全部回来 = undefined（不印半截合计）。
 * 勾选变了不重问——调用方按行过滤这一份再求和，所以勾掉一项合计当场变。
 */
export function usePriceCandidates(candidates: readonly PriceCandidate[]): readonly PricedItem[] | undefined {
  const key = JSON.stringify(candidates.map((candidate) => candidate.request))
  const [result, setResult] = React.useState<{ key: string; items: readonly PricedItem[] }>()
  React.useEffect(() => {
    let active = true
    readPricedItems(JSON.parse(key) as (VendorPriceRequest | null)[], (items) => { if (active) setResult({ key, items }) })
    return () => { active = false }
  }, [key])
  return result?.key === key ? result.items : undefined
}

export type NodePricePreview = {
  /** 发起约价询问的供应商连接键。 */
  vendorKey?: string
  /** 和**当前**参数对得上的公开估价；改参数后 300 毫秒内仍是上一次的数（`pending` 为真）。null = 没有可印的数。 */
  quote: VendorPricePreview | null
  /** 新价还没回来：`quote` 是上一次的数（暂留），或已收成 null。 */
  pending: boolean
}

/**
 * 节点当前参数的公开估价。只采用和当前参数对得上的那一次响应（旧响应后到不倒灌）；
 * 改参数后旧数暂留 `PRICE_HOLD_MS`，新数回来直接替换，中间不闪箭头、不闪 0。
 */
export function useNodePricePreview(node: GenerationCanvasNode, graph: ComposerGraph): NodePricePreview {
  const usableModel = hasUsableModelForGenerationNode(node, graph)
  return usePricePreview(React.useMemo(() => (usableModel ? priceRequest(node, graph) : null), [node, graph, usableModel]))
}

/** 一份约价请求的公开估价（节点发送键、出高清按钮共用这一套暂留 / 防抖 / 防倒灌）。null = 不约价。 */
export function usePricePreview(input: VendorPriceRequest | null): NodePricePreview {
  const identity = input && JSON.stringify(input)
  const [result, setResult] = React.useState<{ identity: string; quote: VendorPricePreview | null }>()
  const [expiredFor, setExpiredFor] = React.useState<string | null>(null)
  const current = result && result.identity === identity ? result : undefined
  // 上一次键上印着的数，和参数变了的那一刻要暂留的数——都在渲染里同步定，不等 effect（否则会闪一帧箭头）。
  const shown = React.useRef<VendorPricePreview | null>(null)
  const change = React.useRef<{ identity: string | null; prior: VendorPricePreview | null }>({ identity: null, prior: null })
  if (change.current.identity !== identity) change.current = { identity, prior: shown.current }
  const held = identity && expiredFor !== identity ? change.current.prior : null
  shown.current = current ? current.quote : held

  React.useEffect(() => {
    if (!identity) return
    const hold = window.setTimeout(() => setExpiredFor(identity), PRICE_HOLD_MS)
    const read = getDesktopBridge()?.onboarding?.vendorPricePreview
    if (!read) return () => window.clearTimeout(hold)
    let active = true
    const timer = window.setTimeout(() => {
      void read(JSON.parse(identity) as VendorPriceRequest).then(
        quote => { if (active) setResult({ identity, quote }) },
        () => { if (active) setResult({ identity, quote: null }) },
      )
    }, PRICE_DEBOUNCE_MS)
    return () => { active = false; window.clearTimeout(timer); window.clearTimeout(hold) }
  }, [identity])

  if (!input) return { quote: null, pending: false }
  if (current) return { vendorKey: input.vendorKey, quote: current.quote, pending: false }
  return { vendorKey: input.vendorKey, quote: held, pending: true }
}

/** 一个节点要问的那几份价：平常就是发送键那一份；停在便宜档的那一镜是两档各一份（`STARTER_VIDEO_RESOLUTIONS` 的次序）。 */
/** 调用者提供本批上游投影，公开报价不接触任务执行或授权。 */
type PriceBatch = Readonly<{
  ids: readonly string[]
  prepare: (canvas: ComposerGraph) => (id: string, graph: ComposerGraph) => ComposerGraph
}>

type NodePriceRequests = (node: GenerationCanvasNode, graph: ComposerGraph) => (VendorPriceRequest | null)[]

const sendRequestOnly: NodePriceRequests = (node, graph) => [priceRequest(node, graph)]

const bothStarterRequests: NodePriceRequests = (node, graph) => (starterResolutionOfNode(node)
  ? STARTER_VIDEO_RESOLUTIONS.map((resolution) => priceRequest(withStarterResolution(node, resolution), graph))
  : sendRequestOnly(node, graph))

/**
 * 一组节点各自此刻要发的那份请求（和发送键同一个 `priceRequest`、同一份依赖面快照），压成一个字符串给订阅比对：
 * 节点或它读得到的那一小片图没换就不重算；请求内容没变（拖动、改提示词）就不重渲、不重问。
 */
function createPriceRequestsSelector(nodeIds: readonly string[], requestsOf: NodePriceRequests, context?: PriceBatch): (state: Pick<GenerationCanvasState, 'nodes' | 'edges'>) => string {
  const graphOf = nodeIds.map((id) => createComposerGraphSelector(id))
  let last: { nodes: readonly (GenerationCanvasNode | undefined)[]; graphs: readonly ComposerGraph[]; key: string } | null = null
  return (state) => {
    const nodes = nodeIds.map((id) => selectCanvasNodeById(state, id))
    const graphs = graphOf.map((select) => select(state))
    if (last && nodes.every((node, index) => node === last!.nodes[index]) && graphs.every((graph, index) => graph === last!.graphs[index])) return last.key
    const prepare = context?.prepare(state)
    const key = JSON.stringify(nodes.map((node, index) => {
      if (!node) return [null]
      const graph = graphs[index]!
      return requestsOf(node, prepare ? prepare(node.id, graph) : graph)
    }))
    last = { nodes, graphs, key }
    return key
  }
}

/**
 * 一组节点各自的约价（Agent 卡逐镜、批量条读它）：每一镜问的都是发送键问的那一份请求、走同一条 IPC、同一个价目主人，
 * 所以同一份请求在卡上、批量条上、发送键上是同一个数。节点不在 / 不约价 → 那一项 `price: null`（计入估不出，不当 0）。
 * 还没全部回来 = undefined（不印半截合计）。
 * 某一镜改了参数、新价还没回来：和发送键同一条暂留规则（`PRICE_HOLD_MS`）——同一组镜头上一次的整组价先留着，
 * 新价回来直接换；过了还没回来才收成 undefined。否则卡上的逐镜明细会在每次改参数时先消失一下（展开的也被收起）。
 */
export function useNodesPricePreview(nodeIds: readonly string[]) {
  const { prices, currentFor } = useHeldNodePrices(nodeIds, sendRequestOnly)
  const items = React.useMemo(() => prices?.map(([item]) => ({ vendorKey: item!.vendorKey, price: item!.price })), [prices])
  return { items, currentFor }
}

/**
 * 确认卡的逐镜价。`bothTiers`（没定过默认视频模型的新装的人）时，停在便宜档的那几镜两档一起问，所以换一格不用重问、当场就对，
 * 格子上的数和换过去以后要扣的数是同一份回答；`settled` = 此刻写的就是节点此刻参数的回答，旧数字过期只收起，不代表新询价已完成。
 */
export function useSpendCardPrices(nodeIds: readonly string[], bothTiers: boolean, context: PriceBatch): HeldNodePrices {
  return useHeldNodePrices(nodeIds, bothTiers ? bothStarterRequests : sendRequestOnly, context)
}

/** 每个节点一组价，次序和张数跟着 `NodePriceRequests`；还没有能印的 = undefined。 */
type HeldItem = PricedItem & Readonly<{ request: VendorPriceRequest | null }>
type Batch = Readonly<{ key: string; revision: number; items: readonly (readonly HeldItem[])[] }>
type HeldNodePrices = Readonly<{
  prices: Batch['items'] | undefined
  settled: boolean
  refreshPrices: () => void
  currentFor: (selected: ReadonlySet<string>) => boolean
}>

function useHeldNodePrices(nodeIds: readonly string[], requestsOf: NodePriceRequests, context?: PriceBatch): HeldNodePrices {
  const idsKey = nodeIds.join('\n')
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const selector = React.useMemo(() => createPriceRequestsSelector(nodeIds, requestsOf, context), [idsKey, requestsOf, context])
  const key = useGenerationCanvasStore(selector)
  const [result, setResult] = React.useState<Batch>()
  const [revision, refreshPrices] = React.useReducer((n: number) => n + 1, 0)
  const [expiredFor, setExpiredFor] = React.useState<string | null>(null)
  // 和 usePricePreview 同一个写法：上一次印着的整组、请求变了那一刻要暂留的整组，都在渲染里同步定（不等 effect，否则闪一帧）。
  const shown = React.useRef<{ idsKey: string; batch: Batch } | null>(null)
  const change = React.useRef<{ key: string | null; prior?: Batch }>({ key: null })
  if (change.current.key !== key) change.current = { key, prior: shown.current?.idsKey === idsKey ? shown.current.batch : undefined }
  const batch = result?.key === key ? (result.revision === revision ? result : undefined) : expiredFor !== key ? change.current.prior : undefined
  shown.current = batch ? { idsKey, batch } : null
  React.useEffect(() => {
    let active = true
    // 用 globalThis 的计时器：卡的钩子也在没有 window 的测试渲染器里跑（useAgentPanelSpendCard.test.ts）。
    const hold = globalThis.setTimeout(() => setExpiredFor(key), PRICE_HOLD_MS)
    const groups = JSON.parse(key) as (VendorPriceRequest | null)[][]
    readPricedItems(groups.flat(), (items) => {
      let from = 0
      if (active) setResult({ key, revision, items: groups.map(group => group.map(request => ({ ...items[from++]!, request }))) })
    })
    return () => { active = false; globalThis.clearTimeout(hold) }
  }, [key, revision])
  // 只在点击时核对。用问价的同一个选择器，带上上游参考。暂留的数只属于原来的请求。
  // 两档同问时，换档不会改变这组请求。当前选中哪一档由确认卡的 shownInputs 对照节点 meta。
  const currentFor = (selected: ReadonlySet<string>) => {
    if (context && (selected.size !== context.ids.length || context.ids.some(id => !selected.has(id)))) return false
    const live = selector(useGenerationCanvasStore.getState())
    if (live === key && (!batch || batch.key === key)) return true
    const requests = (value: string) => (JSON.parse(value) as unknown[]).map(request => JSON.stringify(request))
    const rendered = requests(key)
    const latest = live === key ? rendered : requests(live)
    const priced = batch && batch.key !== key ? requests(batch.key) : rendered
    return nodeIds.every((id, index) => !selected.has(id) || (latest[index] === rendered[index]
      && (priced[index] === rendered[index] || !batch?.items[index]?.some(item => printableCost(item.price)))))
  }
  return { prices: batch?.items, settled: result?.key === key && result.revision === revision, currentFor, refreshPrices }
}
