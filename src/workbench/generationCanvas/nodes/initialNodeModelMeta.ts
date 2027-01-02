import { resolveAutoGenerationModel } from '../../../config/autoGenerationModel'
import type { ModelOption } from '../../../config/models'
import { replaceCustomCapabilityContractMeta } from '../../../../electron/shared/modelArchetypes'
import { ASPECT_EXPLICIT_META_KEY } from '../../../../electron/shared/canvas/aspectExplicit'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { getGenerationModelDefaults, getStarterVideoResolution } from '../model/generationModelDefaults'
import { projectParameterReferenceSlots } from '../model/parameterReferenceSlots'
import { isModelRecentlyAiling } from '../runner/modelHealthMemory'
import type { ComposerGraph } from './composerGraphSnapshot'
import { buildModelControls, defaultPatchForControls, isAspectRatioControl } from './controls/parameterControlModel'
import { ensureArchetypeNodeMeta, withStarterTier } from './controls/archetypeMeta'
import { deriveGenerationDefaultMediaKind, deriveGenerationDefaultTaskKind, nodeHasImageReference, resolveDefaultModelOption } from './defaultNodeModelSelection'
import { chooseDefaultModelOption, resolveArchetypeForOption, resolveRenderedControls, resolveRenderedMode } from './nodeModelArchetype'
import { applyVideoAspectSeed, videoAspectSeedPatch } from './videoAspectSeed'

/** 新卡拿到首个可用模型时的投影，接通前只读估价和接通后写入画布共用。 */
export function initialNodeModelMeta(
  latestNode: GenerationCanvasNode,
  graph: ComposerGraph,
  modelOptions: readonly ModelOption[],
  { isImageLike, isVideoLike, orderedVendorKeys }: {
    isImageLike: boolean
    isVideoLike: boolean
    orderedVendorKeys: readonly string[]
  },
): Record<string, unknown> | undefined {
  const latestMeta = latestNode.meta || {}
  const mediaKind = deriveGenerationDefaultMediaKind({ isImageLike, isVideoLike })
  const taskKind = deriveGenerationDefaultTaskKind({
    isImageLike,
    isVideoLike,
    hasImageReference: nodeHasImageReference(latestMeta),
  })
  const preferred = resolveDefaultModelOption(modelOptions, getGenerationModelDefaults(), taskKind)
  const autoResolved = !preferred && mediaKind
    ? resolveAutoGenerationModel({
        mediaKind,
        options: modelOptions,
        orderedVendorKeys,
        isAiling: isModelRecentlyAiling,
        starter: getStarterVideoResolution(),
        parameters: latestMeta,
      })
    : null
  const firstOption = preferred ?? autoResolved?.option ?? chooseDefaultModelOption(modelOptions, isImageLike, isVideoLike)
  if (!firstOption?.value) return
  const firstControls = buildModelControls(firstOption.meta, isImageLike, isVideoLike)
  const explicitAspect = isVideoLike && latestMeta[ASPECT_EXPLICIT_META_KEY] === true
  const defaultPatch = defaultPatchForControls(explicitAspect ? firstControls.filter(control => !isAspectRatioControl(control)) : firstControls)
  const firstArchetype = resolveArchetypeForOption(firstOption, { variantId: undefined, modelId: firstOption.modelKey })
  const modelMeta = replaceCustomCapabilityContractMeta(latestMeta, firstOption.meta)
  let defaultMeta = projectParameterReferenceSlots({
    ...modelMeta,
    modelKey: firstOption.modelKey || firstOption.value,
    modelAlias: firstOption.modelAlias || firstOption.value,
    modelVendor: firstOption.vendor || null,
    vendor: firstOption.vendor || null,
    modelLabel: firstOption.label,
    ...(mediaKind ? { modelAuto: !preferred, modelFromDefault: Boolean(preferred) } : {}),
    ...defaultPatch,
    ...(isVideoLike
      ? { videoModel: firstOption.value, videoModelVendor: firstOption.vendor || null }
      : { imageModel: firstOption.value, imageModelVendor: firstOption.vendor || null }),
  }, firstOption.meta)
  if (firstArchetype) {
    defaultMeta = withStarterTier(
      ensureArchetypeNodeMeta(defaultMeta, firstArchetype, 'selection') ?? defaultMeta,
      firstArchetype,
      autoResolved?.starter,
    )
  }
  if (isVideoLike && !explicitAspect) {
    const nextNode = { ...latestNode, meta: defaultMeta }
    const nextGraph = { nodes: graph.nodes.map((item) => (item.id === latestNode.id ? nextNode : item)), edges: graph.edges }
    const firstMode = firstArchetype ? resolveRenderedMode(firstOption, defaultMeta, true, { node: nextNode, graph: nextGraph }) : null
    const modeControls = firstArchetype
      ? resolveRenderedControls(firstOption, defaultMeta, isImageLike, true, { node: nextNode, graph: nextGraph })
      : []
    const aspectControls = modeControls.some(isAspectRatioControl) ? modeControls : firstControls
    const aspectPatch = videoAspectSeedPatch({
      nodeId: latestNode.id,
      nodes: nextGraph.nodes,
      edges: graph.edges,
      controls: aspectControls,
      meta: latestMeta,
      mode: firstMode,
      respectExplicit: false,
    })
    defaultMeta = applyVideoAspectSeed(defaultMeta, aspectPatch)
  }
  return defaultMeta
}
