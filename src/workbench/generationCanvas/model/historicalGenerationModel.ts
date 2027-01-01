import { builtinVendorKeyOfKey } from '../../../../electron/shared/builtinVendorIdentity'
import { archetypeChoiceInMeta } from '../../../../electron/shared/modelArchetypes'
import type { PlanModelChoice } from '../../../../electron/shared/storyboard/storyboardPlan'
import type { GenerationCanvasNode, GenerationNodeResult, GenerationNodeRunRecord } from './generationCanvasTypes'

type GeneratedNode = Pick<GenerationCanvasNode, 'result' | 'history' | 'runs' | 'resultVersionMax' | 'status' | 'meta'>
export type HistoricalGenerationModel = PlanModelChoice & { source: 'receipt' | 'metadata' | 'unknown' }

const text = (value: unknown): string | undefined => typeof value === 'string' && value.trim() ? value.trim() : undefined
const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

/** Read the stored address as recorded. Do not resolve moved/retired addresses in the historical record. */
export function storedGenerationModel(meta: GenerationCanvasNode['meta']): PlanModelChoice {
  const { modeId, variantId } = archetypeChoiceInMeta(meta)
  const modelKey = text(meta?.modelKey) ?? text(meta?.modelAlias)
  const legacy = [
    { modelKey: text(meta?.imageModel), modelVendor: text(meta?.imageModelVendor) },
    { modelKey: text(meta?.videoModel), modelVendor: text(meta?.videoModelVendor) },
  ].find(choice => choice.modelKey && (!modelKey || choice.modelKey === modelKey))
  return {
    modelKey: modelKey ?? legacy?.modelKey,
    modelVendor: text(meta?.modelVendor) ?? text(meta?.vendor) ?? legacy?.modelVendor,
    modeId,
    variantId,
  }
}

type Produced = { result?: GenerationNodeResult; run?: GenerationNodeRunRecord; time: number; version: number; id: string }

function productionRecord(result: GenerationNodeResult | undefined, run?: GenerationNodeRunRecord): Produced {
  return {
    result, run,
    time: run?.completedAt ?? result?.createdAt ?? run?.updatedAt ?? run?.startedAt ?? 0,
    version: result?.versionNo ?? 0,
    id: run?.id ?? result?.id ?? '',
  }
}

function mostRecentProduction(node: GeneratedNode): Produced | undefined {
  const results = new Map<string, GenerationNodeResult>()
  for (const result of [...(node.history ?? []), node.result]) if (result) results.set(result.id, result)
  const linked = new Set<string>()
  const productions: Produced[] = []
  for (const run of node.runs ?? []) {
    if (run.status !== 'success') continue
    const ids = new Set([run.resultId, ...(run.resultIds ?? [])].filter((id): id is string => Boolean(id)))
    // Older records did not always retain result ids, and deleted versions may not be in the result stack.
    if (!ids.size) productions.push(productionRecord(undefined, run))
    for (const id of ids) {
      linked.add(id)
      productions.push(productionRecord(results.get(id), run))
    }
  }
  for (const result of results.values()) if (!linked.has(result.id)) productions.push(productionRecord(result))
  // A single total order makes adoption/deletion of a displayed version irrelevant; version number breaks equal timestamps.
  return productions.sort((a, b) => b.time - a.time || b.version - a.version || b.id.localeCompare(a.id))[0]
}

function complete(choice: PlanModelChoice): boolean {
  return Boolean(choice.modelKey && choice.modelVendor)
}

function agrees(a: PlanModelChoice, b: PlanModelChoice): boolean {
  return (!a.modelKey || !b.modelKey || a.modelKey === b.modelKey)
    && (!a.modelVendor || !b.modelVendor || a.modelVendor === b.modelVendor)
}

/** The address of the last produced result, independent of the card's current picker. A non-null incomplete result means the old identity is unknown, not a new blank card. */
export function historicalGenerationModel(node: GeneratedNode | null | undefined): HistoricalGenerationModel | null {
  if (!node) return null
  const produced = mostRecentProduction(node)
  if (!produced && node.status !== 'success' && !node.resultVersionMax) return null
  const saved = storedGenerationModel(node.meta)
  const result = produced?.result
  const requested = storedGenerationModel(object(object(result?.provenance?.params).extras))
  const attempt = { modelKey: text(produced?.run?.attempt?.modelKey), modelVendor: text(produced?.run?.attempt?.vendorKey) }
  const provenance = { modelKey: text(result?.provenance?.modelKey) ?? text(result?.model), modelVendor: text(result?.provenance?.provider) }
  // The transport receipt can name a built-in root while the frozen request or attempt carries its concrete connection.
  if (provenance.modelVendor && [attempt, requested].some(choice => complete(choice) && choice.modelVendor !== provenance.modelVendor && provenance.modelVendor === builtinVendorKeyOfKey(choice.modelVendor))) {
    provenance.modelVendor = undefined
  }
  const known = [attempt, requested, provenance]
  const address = known.find(complete)
  if (address && (address === attempt || known.every(other => agrees(other, address)))) {
    const modeFromReceipt = agrees(address, requested)
    const sameSaved = saved.modelKey === address.modelKey && saved.modelVendor === address.modelVendor
    return {
      modelKey: address.modelKey, modelVendor: address.modelVendor,
      modeId: (modeFromReceipt ? requested.modeId : undefined) ?? (sameSaved ? saved.modeId : undefined),
      variantId: (modeFromReceipt ? requested.variantId : undefined) ?? (sameSaved ? saved.variantId : undefined),
      source: 'receipt',
    }
  }
  const consistent = known.every(a => known.every(b => agrees(a, b)))
  const partial = known.find(choice => choice.modelKey || choice.modelVendor)
  // An old card may only have its saved picker. Preserve that exact address only if it agrees with all known facts.
  if (consistent && complete(saved) && known.every(other => agrees(other, saved))) return { ...saved, source: 'metadata' }
  return { modelKey: partial?.modelKey ?? saved.modelKey, modelVendor: consistent ? partial?.modelVendor : undefined, source: 'unknown' }
}
