import { APIMART_CONNECT_VENDOR_KEY } from './apimartConnectRoute'
import { builtinVendorKeyOfKey } from '../../../electron/shared/builtinVendorIdentity'
import { projectChannelFacts } from '../../../electron/shared/modelArchetypes'
import { getCatalogStoreState, type RendererCatalogSnapshot } from '../../config/modelCatalogCache'
import { toCatalogModelOptions } from '../../config/modelOptionMappers'
import { recommendationTaskForNode } from '../../workbench/generationCanvas/nodes/defaultNodeModelSelection'
import { readCandidateNodeIdentity } from '../../workbench/generationCanvas/agent/candidateNodeMeta'
import type { GenerationCanvasNode } from '../../workbench/generationCanvas/model/generationCanvasTypes'
import { generationModelDefaultsLoaded } from '../../workbench/generationCanvas/model/generationModelDefaults'
import { getGenerationNodeExecutionKind, isGenerationNodeKind } from '../../workbench/generationCanvas/model/generationNodeKinds'
import type { ComposerGraph } from '../../workbench/generationCanvas/nodes/composerGraphSnapshot'
import { nodeSelectedModelAddress } from '../../workbench/generationCanvas/nodes/controls/parameterControlModel'
import { declaredShotDurationSeconds } from '../../workbench/generationCanvas/nodes/director/model/directorPreviewState'
import { initialNodeModelMeta } from '../../workbench/generationCanvas/nodes/initialNodeModelMeta'
import { dispatchedAttempt, resolveTaskArchetype } from '../../workbench/generationCanvas/runner/catalogTaskResolve'
import { projectPriceCandidate, type PriceCandidate } from '../../workbench/generationCanvas/spend/useNodePricePreview'
import { isLiveGenerationStatus } from '../../workbench/generationCanvas/store/runRecordHelpers'

export type CanvasConnectShot = Readonly<{ kind: 'image' | 'video'; prompt: string; seconds?: number; price: PriceCandidate; defaultModel?: true }>

type ConnectCatalog = Pick<RendererCatalogSnapshot, 'models' | 'connectionPreview'>

function liveConnectCatalog(): ConnectCatalog | undefined {
  const catalog = getCatalogStoreState()
  return catalog.status === 'ready' && catalog.data.fullModelsLoaded ? catalog.data : undefined
}

/** 主进程已投影连接后的首选模型；这里仅为原卡副本读取其参数。 */
function modelMetaAfterConnect(node: GenerationCanvasNode, graph: ComposerGraph, kind: CanvasConnectShot['kind'], catalog?: ConnectCatalog) {
  const { modelKey, vendorKey } = nodeSelectedModelAddress(node.meta)
  if (!catalog || !generationModelDefaultsLoaded() || modelKey || (vendorKey && vendorKey !== APIMART_CONNECT_VENDOR_KEY)
    || readCandidateNodeIdentity(node.meta ?? {})?.modelKey || isLiveGenerationStatus(node.status)) return
  const recommendations = catalog.connectionPreview?.vendorKey === APIMART_CONNECT_VENDOR_KEY
    ? catalog.connectionPreview.recommendations : null
  const task = recommendationTaskForNode(node, graph)
  const choices = task ? recommendations?.[task] : undefined
  const addresses = choices ? [...(choices.saved ? [choices.saved] : []), ...choices.short, ...choices.long] : []
  const options = toCatalogModelOptions(catalog.models.filter(row => row.kind === kind && addresses.some(address =>
    row.vendorKey === address.vendorKey && row.modelKey === address.modelKey)))
  return initialNodeModelMeta(node, graph, options, {
    isImageLike: kind === 'image', isVideoLike: kind === 'video', recommendations,
  })
}

/** 使用原卡的选择，或在只读副本上应用它接通后会用的默认模型和参数。 */
export function canvasConnectShot(node: GenerationCanvasNode, graph: ComposerGraph, catalog = liveConnectCatalog()): CanvasConnectShot | undefined {
  const kind = isGenerationNodeKind(node.kind) ? getGenerationNodeExecutionKind(node.kind) : undefined
  if (kind !== 'image' && kind !== 'video') return undefined
  const defaultMeta = modelMetaAfterConnect(node, graph, kind, catalog)
  const pricedNode = defaultMeta ? { ...node, meta: defaultMeta } : node
  const vendor = dispatchedAttempt(pricedNode)?.vendorKey
  const price = builtinVendorKeyOfKey(vendor) === 'apimart'
    ? projectPriceCandidate(pricedNode, graph, node.id)
    : { rowId: node.id, request: null }
  const archetype = kind === 'video' && pricedNode.meta ? resolveTaskArchetype(pricedNode.meta) : null
  const fixedSeconds = archetype ? projectChannelFacts(archetype, vendor).fixedOutput?.durationSeconds : undefined
  const seconds = kind === 'video' ? fixedSeconds ?? declaredShotDurationSeconds(pricedNode) : undefined
  return {
    kind, prompt: node.prompt?.trim() ?? '', seconds,
    price: kind === 'video' && !seconds ? { rowId: node.id, request: null } : price,
    ...(defaultMeta ? { defaultModel: true as const } : {}),
  }
}
