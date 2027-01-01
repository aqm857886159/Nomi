import type { GenerationConnectionPreview, GenerationRecommendationSnapshot } from '../../electron/shared/contracts/generationRecommendationContract'
import {
  annotateCatalogModelContextWindows,
  type BillingModelKind, type ModelCatalogHealthDto, type ModelCatalogModelDto, type ModelCatalogSnapshotDto, type ModelCatalogVendorDto,
} from '../workbench/api/modelCatalogApi'
import type { ModelOption } from './models'

export type RendererCatalogSnapshot = Readonly<{
  revision: number
  vendors: readonly ModelCatalogVendorDto[]
  models: readonly ModelCatalogModelDto[]
  mappings: readonly unknown[] | undefined
  health: ModelCatalogHealthDto | null
  generationRecommendations: GenerationRecommendationSnapshot | null
  connectionPreview: Readonly<{ vendorKey: string; recommendations: GenerationRecommendationSnapshot }> | null
  fullModelsLoaded: boolean
  vendorsLoaded: boolean
  loadedKinds: ReadonlySet<BillingModelKind>
  mappingsResolved: boolean
  seededOptions?: ReadonlyMap<string, readonly ModelOption[]>
}>

export const ALL_CATALOG_KINDS: ReadonlySet<BillingModelKind> = new Set(['text', 'image', 'video', 'audio', 'model3d'])

export function emptySnapshot(revision: number): RendererCatalogSnapshot {
  return Object.freeze({
    revision,
    vendors: Object.freeze([]),
    models: Object.freeze([]),
    mappings: undefined,
    health: null,
    generationRecommendations: null,
    connectionPreview: null,
    fullModelsLoaded: false,
    vendorsLoaded: false,
    loadedKinds: new Set<BillingModelKind>(),
    mappingsResolved: false,
  })
}

function freezeRecommendations(recommendations: GenerationRecommendationSnapshot | null | undefined): GenerationRecommendationSnapshot | null {
  if (!recommendations) return null
  for (const task of Object.values(recommendations)) {
    if (task.saved) Object.freeze(task.saved)
    for (const choice of task.short) Object.freeze(choice)
    for (const choice of task.long) Object.freeze(choice)
    Object.freeze(task.short)
    Object.freeze(task.long)
    if (task.eligibleVendorKeys) Object.freeze(task.eligibleVendorKeys)
    Object.freeze(task)
  }
  return Object.freeze(recommendations)
}

export function normalizeSnapshotPayload(raw: unknown): RendererCatalogSnapshot | null {
  if (!raw || typeof raw !== 'object') return null
  const candidate = raw as Partial<ModelCatalogSnapshotDto>
  if (typeof candidate.revision !== 'number' || !Number.isFinite(candidate.revision)) return null
  if (!Array.isArray(candidate.vendors) || !Array.isArray(candidate.models)) return null
  const generationRecommendations = freezeRecommendations(candidate.generationRecommendations)
  const preview: GenerationConnectionPreview | null | undefined = candidate.connectionPreview
  const connectionPreview = generationRecommendations && preview?.vendorKey && preview.changes
    ? Object.freeze({ vendorKey: preview.vendorKey, recommendations: freezeRecommendations({ ...generationRecommendations, ...preview.changes })! })
    : null
  return Object.freeze({
    revision: candidate.revision,
    vendors: Object.freeze([...candidate.vendors]),
    models: Object.freeze(annotateCatalogModelContextWindows(candidate.models)),
    mappings: Array.isArray(candidate.mappings) ? Object.freeze([...candidate.mappings]) : undefined,
    health: candidate.health ?? null,
    generationRecommendations,
    connectionPreview,
    fullModelsLoaded: true,
    vendorsLoaded: true,
    loadedKinds: ALL_CATALOG_KINDS,
    mappingsResolved: true,
  })
}
