import { buildGenerationRecommendations, type GenerationRecommendationRow, type ModelAilingProbe } from '../../electron/catalog/generationRecommendationPolicy'
import type { GenerationModelDefaults } from '../../electron/shared/contracts/generationModelDefaultsContract'
import type { ProfileKind } from '../../electron/catalog/types'
import { applyPushedCatalogSnapshot } from '../../src/config/modelCatalogCache'
import type { ModelOption } from '../../src/config/models'
import type { ModelCatalogModelDto } from '../../src/workbench/api/modelCatalogApi'

const DEFAULTS: GenerationModelDefaults = { schemaVersion: 2, byKind: {} }

/** Project a catalog fixture through the actual host ranking; tests consume its result like production does. */
export function recommendationSnapshotForRows(rows: readonly GenerationRecommendationRow[], defaults = DEFAULTS, orderedVendorKeys: readonly string[] = [], isAiling?: ModelAilingProbe) {
  return buildGenerationRecommendations({ rows, mappings: [], defaults, orderedVendorKeys, isAiling })
}

const taskModes: Record<NonNullable<ModelOption['kind']>, ProfileKind[]> = {
  text: ['chat'], image: ['text_to_image', 'image_edit'], video: ['text_to_video', 'image_to_video'], audio: ['text_to_audio'], model3d: ['text_to_3d', 'image_to_3d'],
}

export function recommendationRowsForOptions(options: readonly ModelOption[], kind: NonNullable<ModelOption['kind']> = 'image'): GenerationRecommendationRow[] {
  return options.map(option => ({
    modelKey: option.modelKey || option.value, vendorKey: option.vendor || '', modelAlias: option.modelAlias,
    labelZh: option.label, kind: option.kind || kind, enabled: true, published: true,
    publishedModes: taskModes[option.kind || kind], availability: { usable: true }, meta: option.meta,
    createdAt: '', updatedAt: '',
  }))
}

export function publishRecommendationRows(rows: readonly GenerationRecommendationRow[], defaults = DEFAULTS, orderedVendorKeys: readonly string[] = [], revision = 1, isAiling?: ModelAilingProbe) {
  const generationRecommendations = recommendationSnapshotForRows(rows, defaults, orderedVendorKeys, isAiling)
  const vendors = [...new Set(rows.map(row => row.vendorKey))].map(key => ({ key, name: key, enabled: true, authType: 'none' }))
  applyPushedCatalogSnapshot({ revision, vendors, models: rows, mappings: [], generationRecommendations })
  return generationRecommendations
}

export function publishRecommendationCatalog(models: readonly ModelCatalogModelDto[], defaults = DEFAULTS, revision = 1) {
  const rows: GenerationRecommendationRow[] = models.map(model => ({
    modelKey: model.modelKey, vendorKey: model.vendorKey, modelAlias: model.modelAlias,
    labelZh: model.labelZh, kind: model.kind, enabled: model.enabled, meta: model.meta,
    availability: model.availability, createdAt: model.createdAt, updatedAt: model.updatedAt,
    published: model.published ?? false,
    publishedModes: (model.publishedModes ?? []) as ProfileKind[],
  }))
  return publishRecommendationRows(rows, defaults, [], revision)
}
