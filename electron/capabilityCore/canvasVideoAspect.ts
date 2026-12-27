import { parameterReferenceModelIdentity } from '../shared/contracts/parameterReferenceContract'
import { referenceDemandForEdge } from '../shared/canvas/edgeAdmission'
import { ASPECT_EXPLICIT_META_KEY } from '../shared/canvas/aspectExplicit'
import { sameExternalLink } from '../shared/canvas/externalCanvasWrite'
import { applyVideoAspectSeed, isAspectInputEdgeMode, videoAspectSeedPatch } from '../shared/canvas/videoAspectSeed'
import { aspectRatioControlsOf } from '../shared/aspectRatioValue'
import { resolveModelArchetype, variantRecordedInMeta } from '../shared/modelArchetypes'
import { modeForInputs, readModePreference, slotCountsForMode } from '../shared/modelArchetypes/modeForInputs'
import { constrainParameterControls } from '../shared/videoCapabilities/crossFieldConstraints'
import type { CanvasSnapshot } from './canvasGraph'
import { catalogRowSnapshot, type CatalogRowIdentity } from './modelAdmissionSchema'

type PreparedModel = ReturnType<typeof parameterReferenceModelIdentity> & { row: CatalogRowIdentity }

/** 只在锁外取一次目录。这里只预取可能用到的模型，是否连上、用了哪张图、有没有手选均以锁内为准。 */
export function prepareAspectModels(base: CanvasSnapshot, next: CanvasSnapshot, restored?: readonly string[]) {
  const models = new Map<string, PreparedModel>()
  if (!next.edges.length) return models
  const previous = new Map(base.edges.map(edge => [edge.id, edge]))
  const candidates = new Set(next.edges.filter(edge => isAspectInputEdgeMode(edge.mode)
    && !restored?.includes(edge.id) && !sameExternalLink(previous.get(edge.id), edge)).map(edge => edge.target))
  if (!candidates.size) return models
  const targets = next.nodes.filter(node => node.kind === 'video' && candidates.has(node.id))
  if (!targets.length) return models
  const lookup = catalogRowSnapshot()
  if (!lookup) return models
  for (const node of targets) {
    const address = parameterReferenceModelIdentity(node.meta)
    const row = address.modelKey && lookup(address.vendorKey, address.modelKey)
    if (row) models.set(node.id, { ...address, row })
  }
  return models
}

/** 先通过连线总闸并合完最新结果，再按整张图一次更新每个目标。旧边、放回和被拒绝的边都不触发。 */
export function seedAdmittedVideoTargets(
  graph: CanvasSnapshot,
  admitted: ReadonlySet<string>,
  models: ReadonlyMap<string, PreparedModel>,
): CanvasSnapshot {
  if (!admitted.size || !models.size) return graph
  const nodes = new Map(graph.nodes.map(node => [node.id, node]))
  const updated = graph.nodes.map(node => {
    const prepared = admitted.has(node.id) && models.get(node.id)
    const meta = node.meta
    if (!prepared || node.kind !== 'video' || !meta || meta[ASPECT_EXPLICIT_META_KEY] === true) return node
    const { modelKey, vendorKey } = parameterReferenceModelIdentity(meta)
    if (modelKey !== prepared.modelKey || vendorKey !== prepared.vendorKey) return node
    const archetype = resolveModelArchetype({ modelKey, vendorKey, ...prepared.row },
      { variant: variantRecordedInMeta(meta, modelKey) })
    if (archetype?.kind !== 'video') return node
    const inputs = graph.edges.flatMap(edge => edge.target === node.id && !('targetParamKey' in edge && edge.targetParamKey)
      ? referenceDemandForEdge(nodes.get(edge.source), edge.mode) ?? [] : [])
    const { mode } = modeForInputs(archetype, inputs, readModePreference(archetype, meta))
    const params = constrainParameterControls(mode.params, meta, slotCountsForMode(mode, inputs))
    const patch = videoAspectSeedPatch({
      ...graph, nodeId: node.id, meta, mode, controls: aspectRatioControlsOf(params), respectExplicit: true,
    })
    const next = applyVideoAspectSeed(meta, patch)
    return next === meta ? node : { ...node, meta: next }
  })
  return { ...graph, nodes: updated }
}
