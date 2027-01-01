import { buildAgentModelEntries } from '../../src/workbench/generationCanvas/agent/availableModels.ts'
import { buildModelEntryIndex, buildPlannedNodeMeta } from '../../electron/shared/canvas/plannedNodeMeta.ts'
import { resolveNodeModelChange } from '../../src/workbench/generationCanvas/nodes/buildNodeModelChangePatch.ts'
import { resolveArchetypeVariantSwitch, resolveHumanModeChoice, currentArchetypeVariant } from '../../src/workbench/generationCanvas/nodes/controls/archetypeMeta.ts'
import { effectiveModeParams } from '../../electron/shared/modelArchetypes/modeParams.ts'
import { modeWrittenInMeta } from '../../src/workbench/generationCanvas/nodes/controls/modeTestHelpers.ts'
import { createGenerationNode } from '../../src/workbench/generationCanvas/model/graphOps.ts'
import { planModelSelection, shotKindPatch, updateShotAt } from '../../src/workbench/generationCanvas/agent/storyboardPlanEdits.ts'
import { previewStoryboardPatchShots } from '../../src/workbench/generationCanvas/agent/storyboardPatchShots.ts'
import { planStoryboardFromScript } from '../../electron/capabilityCore/mcpStoryboardPlanner.ts'
import { admitPlanCandidate, ContractCompilationError } from '../../electron/capabilityCore/executionContract.ts'
import { archetypeCompileOptions } from '../../electron/capabilityCore/modelAdmissionSchema.ts'
import { createModuleRegistry } from '../../electron/capabilityCore/moduleRegistry.ts'
import { storyboardShotToCreateNodesArgs } from '../../src/workbench/generationCanvas/agent/storyboardPlan.ts'
import { resolveShotModeFromInputs } from '../../electron/shared/storyboard/shotFrameResolver.ts'
import { composerWrite, referenceModeWrite } from './ui.mjs'
import { cachedRescope, defaults, models, surface } from './corpus.mjs'

const options = Object.freeze(models.map(row => row.option))
const entries = buildModelEntryIndex(buildAgentModelEntries(options))
export const planOf = shot => ({ title: 'parameter ruler', anchors: [], shots: [shot] })
export const shotOf = (target, params) => ({ index: 1, shotKind: target.row.model.kind, durationSec: params.duration ?? 5, anchorIds: [], prompt: '纸船慢慢漂过窗前', modelKey: target.row.model.modelKey, modelVendor: target.row.model.vendorKey, modeId: target.mode.id, params: { ...params } })
const metaOf = (target, params) => ({ ...params, modelKey: target.row.model.modelKey, modelVendor: target.row.model.vendorKey, archetype: { id: target.row.archetype.id, modeId: target.mode.id, ...(target.variantId ? { variantId: target.variantId } : {}) } })
function selectedSurface(row, meta) {
  const variant = currentArchetypeVariant(row.archetype, meta)?.id
  const specialized = cachedRescope(row.archetype, variant)
  return surface(row, modeWrittenInMeta(meta, specialized).id, variant)
}
function savedShot(shot, target) {
  if (!shot.modelKey) {
    const video = target.row.model.kind === 'video'
    const result = storyboardShotToCreateNodesArgs(planOf(shot), shot, { [video ? 'defaultVideoModelKey' : 'defaultImageModelKey']: target.row.model.modelKey, [video ? 'defaultVideoModelVendor' : 'defaultImageModelVendor']: target.row.model.vendorKey })
    const projected = result.nodes.find(node => !node.storyboardKeyframe)
    if (projected?.modelKey !== target.row.model.modelKey) throw new Error('production fallback did not select fixture default')
  }
  return { saved: { ...defaults(target.mode), ...(shot.params ?? {}), ...(shot.shotKind === 'video' ? { duration: shot.durationSec } : {}) }, target, shot, receipt: shot }
}
const capabilities = { submitIdempotency: true, query: true, reconcile: true, cancel: true }
const draftRegistries = new Map()
export function draftRegistry(target) {
  const key = `${target.row.model.vendorKey}/${target.row.model.modelKey}`
  if (!draftRegistries.has(key)) draftRegistries.set(key, createModuleRegistry([{
    moduleId: 'generation.single-shot', version: '1.0.0', inputKinds: ['text'], outputKinds: [target.row.model.kind], modes: ['ruler'], parameterSchema: {}, assetInputSchema: {},
    providers: [{ providerId: target.row.model.vendorKey, models: [{ modelId: target.row.model.modelKey, modes: ['ruler'], parameterSchema: {}, capabilities }] }],
  }]))
  return draftRegistries.get(key)
}
function agentPatch({ source, target, params }) {
  const old = shotOf(source, params)
  const result = previewStoryboardPatchShots(planOf(old), { operation: 'patch_shots', select: { kind: 'all' }, patch: { modelKey: target.row.model.modelKey, modelVendor: target.row.model.vendorKey, shotKind: target.row.model.kind, durationSec: params.duration ?? 5 } })
  return savedShot(result.nextPlan.shots[0], surface(target.row))
}
/** 换镜种（视频↔图片）时，清晰度、时长这些是另一种镜头的参数，清掉不算「改了没说」，不问说明那一格。 */
export const columnsOf = entrance => entrance.axis === 'kinds' ? ['legal', 'open'] : ['legal', 'explanation', 'open']
export const entrances = [
  { id: 'canvas-model', axis: 'same-kind-models', batchSize: 1372, readSurface: 'canvas', write({ source, target, params }) {
    const node = { ...createGenerationNode({ id: 'ruler', kind: source.row.model.kind }), meta: metaOf(source, params) }
    const result = resolveNodeModelChange({ node, nodes: [node], edges: [], modelOptions: options, value: target.row.option.value, vendor: target.row.option.vendor })
    return { saved: result.patch.meta, target: selectedSurface(target.row, result.patch.meta), receipt: result }
  } },
  { id: 'canvas-mode', axis: 'modes', batchSize: 256, readSurface: 'canvas', write({ source, target, params }) {
    // 底栏选择方式时同步收窄数值，发出去的参数问方式参数 owner（effectiveModeParams），这里量的是发出去的那份。
    const receipt = resolveHumanModeChoice(metaOf(source, params), source.row.archetype, target.mode.id)
    const chosen = receipt.meta
    const saved = effectiveModeParams({ archetype: source.row.archetype, variantId: currentArchetypeVariant(source.row.archetype, chosen)?.id, modeId: target.mode.id, stored: chosen }).params
    return { saved, target: selectedSurface(target.row, saved), receipt }
  } },
  { id: 'canvas-variant', axis: 'variants', batchSize: 256, readSurface: 'canvas', write({ source, target, params }) {
    const receipt = resolveArchetypeVariantSwitch(metaOf(source, params), source.row.archetype, target.variantId)
    const saved = receipt.meta
    return { saved, target: selectedSurface(target.row, saved), receipt }
  } },
  { id: 'storyboard-model', axis: 'same-kind-models', batchSize: 1372, readSurface: 'storyboard', write({ source, target, params }) {
    const next = updateShotAt(planOf(shotOf(source, params)), 0, planModelSelection(target.row.model.modelKey, target.row.model.vendorKey)).shots[0]
    return savedShot(next, surface(target.row))
  } },
  { id: 'storyboard-kind', axis: 'kinds', batchSize: 1372, readSurface: 'storyboard', write({ source, target, params }) {
    const old = shotOf(source, params)
    return savedShot(updateShotAt(planOf(old), 0, shotKindPatch(old, target.row.model.kind)).shots[0], surface(target.row))
  } },
  { id: 'storyboard-mode', axis: 'modes', batchSize: 128, readSurface: 'storyboard', write({ source, target, params }) {
    const old = shotOf(source, params)
    let receipt
    const patch = composerWrite(old, source.row.option, props => { receipt = props.onModeChange(target.mode.id) })
    return { ...savedShot(updateShotAt(planOf(old), 0, patch).shots[0], target), receipt }
  } },
  { id: 'storyboard-reference-mode', axis: 'modes', batchSize: 64, readSurface: 'storyboard', write({ source, target, params }) {
    const old = shotOf(source, params)
    const { patch, receipt } = referenceModeWrite(old, source.row.option, target.mode.id)
    return { ...savedShot(updateShotAt(planOf(old), 0, patch).shots[0], target), receipt }
  } },
  { id: 'storyboard-duration', axis: 'values', batchSize: 128, readSurface: 'storyboard', write({ source, target, params }) {
    const old = shotOf(source, defaults(source.mode))
    const patch = composerWrite(old, source.row.option, props => props.onChange({ kind: 'duration', value: params.duration ?? 5 }))
    return { ...savedShot(updateShotAt(planOf(old), 0, patch).shots[0], target), input: { ...defaults(source.mode), duration: params.duration ?? 5 } }
  } },
  { id: 'agent-patch', axis: 'same-kind-models', batchSize: 1250, readSurface: 'storyboard', write: agentPatch },
  { id: 'agent-patch-kind', axis: 'kinds', batchSize: 1250, readSurface: 'storyboard', write: agentPatch },
  { id: 'agent-node', axis: 'values', batchSize: 256, readSurface: 'canvas', write({ target, params }) {
    const saved = buildPlannedNodeMeta({ modelKey: target.row.model.modelKey, modelVendor: target.row.model.vendorKey, modeId: target.mode.id, variantId: target.variantId, params }, entries)
    if (!saved) throw new Error('seeded model missing from agent entry index')
    return { saved, target: selectedSurface(target.row, saved), receipt: saved }
  } },
  { id: 'agent-draft', axis: 'values', batchSize: 256, readSurface: 'operation', write({ target, params }) {
    const candidate = candidateFor(target, params)
    try {
      const result = admitPlanCandidate(candidate, draftRegistry(target), archetypeCompileOptions(candidate, target.row.model))
      return { saved: result.parameters, target, receipt: result }
    } catch (error) {
      if (!(error instanceof ContractCompilationError) || !error.rejection) throw error
      return { saved: null, target, rejection: error.rejection, receipt: error, explanation: [] }
    }
  } },
  { id: 'deterministic-planner', axis: 'values', batchSize: 256, readSurface: 'storyboard', only: test => test.target.row.model.kind === 'video', write({ target, params }) {
    // Supply the selected context as well: today's planner ignores it. The missing model-aware allocation is what this measures.
    let result
    try { result = planStoryboardFromScript({ projectId: 'ruler', scriptText: '纸船慢慢漂过窗前', targetDurationSeconds: params.duration ?? 5, modelKey: target.row.model.modelKey, modeId: target.mode.id }) }
    catch (error) {
      if (!/目标时长|拟镜/.test(error.message)) throw error
      return { saved: null, target, refusedDuration: params.duration ?? 5, explanation: [], refusal: error.message }
    }
    return { saved: { duration: result.shots[0].durationSeconds }, target, input: { duration: params.duration ?? 5 }, receipt: result, shots: result.shots }
  } },
  { id: 'first-frame', axis: 'first-frame', batchSize: 256, readSurface: 'storyboard', only: test => test.target.row.model.kind === 'video', write({ source, target, params, enabled }) {
    const old = { ...shotOf(source, params), keyframe: { enabled: !enabled, prompt: '静态首帧' } }
    const next = updateShotAt(planOf(old), 0, shotKindPatch(old, enabled ? 'image-video' : 'video')).shots[0]
    // 这一行走哪种方式、这张首帧发不发，一起问行上、报价、发送共用的那一个主人。
    const { variantId } = surface(target.row)
    const { mode, frameDisplay } = resolveShotModeFromInputs(cachedRescope(target.row.archetype, variantId), next)
    return { ...savedShot(next, surface(target.row, mode.id, variantId)), firstFrameSupported: !enabled || frameDisplay.items[0]?.included === true }
  } },
]


export const candidateFor = (target, params) => ({ candidateId: 'ruler', revision: 1, moduleId: 'generation.single-shot', providerId: target.row.model.vendorKey, modelId: target.row.model.modelKey, mode: 'ruler', modeId: target.mode.id, variantId: target.variantId, prompt: '纸船慢慢漂过窗前', references: [], parameters: params })
