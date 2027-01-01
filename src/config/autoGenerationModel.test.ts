import { describe, expect, it } from 'vitest'
import {
  catalogRowServesTask,
  inspectSingleCapabilityPick,
  resolveAutoGenerationModel,
  resolveSavedGenerationModel,
  resolveCatalogAutoGenerationModel,
} from './autoGenerationModel'
import type { ModelOption } from './models'
import { recommendationRowsForOptions, recommendationSnapshotForRows } from '../../tests/parity/generationRecommendations.testkit'
import type { ModelCatalogModelDto } from '../workbench/api/modelCatalogApi'
import { buildGenerationRecommendations, type GenerationRecommendationRow } from '../../electron/catalog/generationRecommendationPolicy'
import { resetCatalogStoreForTests, applyPushedCatalogSnapshot, peekGenerationRecommendations, peekCatalogModelOptions } from './modelCatalogCache'

const opt = (overrides: Partial<ModelOption> & { modelKey: string; vendor: string; label: string }): ModelOption => ({
  value: overrides.modelKey,
  ...overrides,
})

const dto = (overrides: Partial<ModelCatalogModelDto> & {
  vendorKey: string
  modelKey: string
  labelZh: string
  kind: 'image' | 'video'
}): ModelCatalogModelDto => ({
  enabled: true,
  published: true,
  publishedModes: overrides.kind === 'image' ? ['text_to_image', 'image_edit'] : ['text_to_video', 'image_to_video'],
  availability: { usable: true },
  createdAt: '2026-11-28T00:00:00Z',
  updatedAt: '2026-11-28T00:00:00Z',
  ...overrides,
})

function resolveForFixture({ mediaKind, options, orderedVendorKeys, isAiling }: { mediaKind: 'image' | 'video'; options: ModelOption[]; orderedVendorKeys?: string[]; isAiling?: (identity: { vendor: string; modelKey: string }) => boolean }) {
  const recommendations = recommendationSnapshotForRows(recommendationRowsForOptions(options, mediaKind), undefined, orderedVendorKeys, isAiling ? identity => isAiling({ vendor: identity.vendorKey, modelKey: identity.modelKey }) : undefined)
  return resolveAutoGenerationModel({ taskKind: mediaKind === 'image' ? 'text_to_image' : 'text_to_video', options, recommendations })
}

describe('resolveAutoGenerationModel (single source of truth for Auto · <model>)', () => {
  it('picks GPT Image 2.6 Sunburst for image and Seedance 2.5 for video when available (SG-1)', () => {
    const imagePicked = resolveForFixture({
      mediaKind: 'image',
      options: [
        opt({ modelKey: 'gpt-image-2.6-flare', vendor: 'apimart', label: 'GPT Image 2.6 Flare' }),
        opt({ modelKey: 'gpt-image-2.6-sunburst', vendor: 'apimart', label: 'GPT Image 2.6 Sunburst' }),
        opt({ modelKey: 'z-image-turbo', vendor: 'apimart', label: 'Z-Image Turbo' }),
      ],
    })
    expect(imagePicked).toMatchObject({
      vendorKey: 'apimart',
      modelKey: 'gpt-image-2.6-sunburst',
      displayName: 'GPT Image 2.6 Sunburst',
      ladderRank: 0,
      isVendorFallback: false,
    })

    const videoPicked = resolveForFixture({
      mediaKind: 'video',
      options: [
        opt({ modelKey: 'doubao-seedance-2.5-sample', vendor: 'apimart', label: 'Seedance 2.5（样片模式）' }),
        opt({ modelKey: 'kling-v4', vendor: 'apimart', label: 'Kling 4.0' }),
        opt({ modelKey: 'doubao-seedance-2.5', vendor: 'apimart', label: 'Seedance 2.5' }),
      ],
    })
    expect(videoPicked).toMatchObject({
      vendorKey: 'apimart',
      modelKey: 'doubao-seedance-2.5',
      displayName: 'Seedance 2.5',
      ladderRank: 0,
      isVendorFallback: false,
    })
  })

  it('board:AutoModel/edge.vendor-fallback — resolves Kie 2.5 Sunburst via canonical sibling when 2.6 is absent', () => {
    const kieOnly = resolveForFixture({
      mediaKind: 'image',
      options: [
        opt({ modelKey: 'nano-banana-2', vendor: 'kie', label: 'Nano Banana 2' }),
        opt({ modelKey: 'gpt-image-2-5-sunburst-text-to-image', vendor: 'kie', label: 'GPT Image 2.5 Sunburst' }),
      ],
    })
    expect(kieOnly).toMatchObject({
      vendorKey: 'kie',
      modelKey: 'gpt-image-2-5-sunburst-text-to-image',
      displayName: 'GPT Image 2.5 Sunburst',
      isVendorFallback: true,
    })
  })

  it('skips consecutive-failing models so displayed name and dispatched model stay identical (auto.name-is-what-runs)', () => {
    const picked = resolveForFixture({
      mediaKind: 'image',
      options: [
        opt({ modelKey: 'gpt-image-2.6-sunburst', vendor: 'apimart', label: 'GPT Image 2.6 Sunburst' }),
        opt({ modelKey: 'gpt-image-2.6-flare', vendor: 'apimart', label: 'GPT Image 2.6 Flare' }),
      ],
      isAiling: ({ modelKey, vendor }) => vendor === 'apimart' && modelKey === 'gpt-image-2.6-sunburst',
    })
    expect(picked).toMatchObject({
      vendorKey: 'apimart',
      modelKey: 'gpt-image-2.6-flare',
      displayName: 'GPT Image 2.6 Flare',
      isVendorFallback: true,
    })
  })

  it('respects orderedVendorKeys when multiple vendors serve the same top-ranked canonical model', () => {
    const picked = resolveForFixture({
      mediaKind: 'video',
      options: [
        opt({ modelKey: 'doubao-seedance-2.5', vendor: 'apimart', label: 'Seedance 2.5' }),
        opt({ modelKey: 'bytedance/seedance-2-5', vendor: 'kie', label: 'Seedance 2.5' }),
      ],
      orderedVendorKeys: ['kie', 'apimart'],
    })
    expect(picked?.vendorKey).toBe('kie')
    expect(picked?.modelKey).toBe('bytedance/seedance-2-5')
    expect(picked?.displayName).toBe('Seedance 2.5')
  })

  it('returns null when zero usable models exist or publishedModes is empty/missing (auto.no-name-for-unusable & rowServesMode parity)', () => {
    expect(resolveForFixture({ mediaKind: 'image', options: [] })).toBeNull()
    const unusableRow = dto({
      vendorKey: 'apimart',
      modelKey: 'gpt-image-2.6-sunburst',
      labelZh: 'GPT Image 2.6 Sunburst',
      kind: 'image',
      availability: { usable: false, reason: 'credential_missing' },
    })
    const emptyPublishedModesRow = dto({
      vendorKey: 'apimart',
      modelKey: 'gpt-image-2.6-sunburst',
      labelZh: 'GPT Image 2.6 Sunburst',
      kind: 'image',
      publishedModes: [],
    })
    const missingPublishedModesRow = {
      ...dto({
        vendorKey: 'apimart',
        modelKey: 'gpt-image-2.6-sunburst',
        labelZh: 'GPT Image 2.6 Sunburst',
        kind: 'image',
      }),
      publishedModes: undefined,
    } as unknown as ModelCatalogModelDto

    expect(catalogRowServesTask(unusableRow, 'text_to_image')).toBe(false)
    expect(catalogRowServesTask(emptyPublishedModesRow, 'text_to_image')).toBe(false)
    expect(catalogRowServesTask(missingPublishedModesRow, 'text_to_image')).toBe(false)

    expect(
      resolveCatalogAutoGenerationModel({
        models: [unusableRow, emptyPublishedModesRow, missingPublishedModesRow],
        vendorNameOf: (k) => k,
        mediaKind: 'image',
      }),
    ).toBeNull()
  })

  it('board:AutoModel/edge.single-capability-pick — detects single-capability picked row and resolves Auto fallback for the missing task', () => {
    const catalog: ModelCatalogModelDto[] = [
      dto({ vendorKey: 'apimart', modelKey: 'gpt-image-2.6-sunburst', labelZh: 'GPT Image 2.6 Sunburst', kind: 'image', publishedModes: ['text_to_image', 'image_edit'] }),
      dto({ vendorKey: 'apimart', modelKey: 'z-image-turbo', labelZh: 'Z-Image Turbo', kind: 'image', publishedModes: ['text_to_image'] }),
      dto({ vendorKey: 'kie', modelKey: 'gpt-image/1.5-image-to-image', labelZh: 'GPT Image 2 · 图生图', kind: 'image', publishedModes: ['image_edit'] }),
    ]

    const recommendations = recommendationSnapshotForRows(catalog as GenerationRecommendationRow[])
    expect(
      inspectSingleCapabilityPick({ recommendations,
        models: catalog,
        vendorNameOf: (k) => k,
        mediaKind: 'image',
        picked: { vendorKey: 'apimart', modelKey: 'gpt-image-2.6-sunburst' },
      }),
    ).toBeNull()

    const zImage = inspectSingleCapabilityPick({ recommendations,
      models: catalog,
      vendorNameOf: (k) => k,
      mediaKind: 'image',
      picked: { vendorKey: 'apimart', modelKey: 'z-image-turbo' },
    })
    expect(zImage).toEqual({
      supportedTask: 'text_to_image',
      missingTask: 'image_edit',
      fallbackModelName: 'GPT Image 2.6 Sunburst',
    })

    const editOnly = inspectSingleCapabilityPick({ recommendations,
      models: catalog,
      vendorNameOf: (k) => k,
      mediaKind: 'image',
      picked: { vendorKey: 'kie', modelKey: 'gpt-image/1.5-image-to-image' },
    })
    expect(editOnly).toEqual({
      supportedTask: 'image_edit',
      missingTask: 'text_to_image',
      fallbackModelName: 'GPT Image 2.6 Sunburst',
    })
  })
})

it('uses the actual host recommendation for an avoided first-ranked connection', () => {
  const rows: GenerationRecommendationRow[] = ['gpt-image-2.6-sunburst', 'gpt-image-2.6-flare'].map(modelKey => ({
    modelKey, vendorKey: 'apimart', labelZh: modelKey, kind: 'image', enabled: true, published: true, publishedModes: ['text_to_image', 'image_edit'], availability: { usable: true }, createdAt: '', updatedAt: '',
  }))
  const recommended = buildGenerationRecommendations({ rows, mappings: [], defaults: { schemaVersion: 2, byKind: {} }, isAiling: ({ modelKey }) => modelKey === rows[0].modelKey })
  resetCatalogStoreForTests()
  try {
    expect(applyPushedCatalogSnapshot({ revision: 1, vendors: [{ key: 'apimart', name: 'APIMart', enabled: true, authType: 'none' }], models: rows, mappings: [], generationRecommendations: recommended })).toBe('applied')
    expect(peekGenerationRecommendations()?.text_to_image.short[0]?.modelKey).toBe(rows[1].modelKey)
    expect(peekCatalogModelOptions('image', 'text_to_image')?.map(option => option.modelKey)).toEqual(rows.map(row => row.modelKey))
    const picked = resolveCatalogAutoGenerationModel({ mediaKind: 'image', models: rows, vendorNameOf: key => key })
    expect(picked?.modelKey).toBe(rows[1].modelKey)
    resetCatalogStoreForTests()
    expect(resolveCatalogAutoGenerationModel({ mediaKind: 'image', models: rows, vendorNameOf: key => key })).toBeNull()
  } finally { resetCatalogStoreForTests() }
})


it('preserves the exact saved identity independently of the recommendation and consumes the host starter variant only at an eligible duration', () => {
  const options = [
    opt({ vendor: 'apimart', modelKey: 'doubao-seedance-2.0', label: 'Seedance 2.0' }),
    opt({ vendor: 'apimart', modelKey: 'doubao-seedance-2.5', label: 'Seedance 2.5' }),
  ]
  const rows = recommendationRowsForOptions(options, 'video')
  const recommendations = recommendationSnapshotForRows(rows, { schemaVersion: 2, byKind: {}, starterVideoResolution: '480p' })
  expect(resolveAutoGenerationModel({ taskKind: 'text_to_video', options, parameters: { duration: 15 }, recommendations })).toMatchObject({ modelKey: 'doubao-seedance-2.0', starter: { variantId: 'mini', resolution: '480p' } })
  expect(resolveAutoGenerationModel({ taskKind: 'text_to_video', options, parameters: { duration: 16 }, recommendations })).toMatchObject({ modelKey: 'doubao-seedance-2.5', starter: { resolution: '480p' } })
  expect(resolveAutoGenerationModel({ taskKind: 'text_to_video', options: options.slice(0, 1), parameters: { duration: 16 }, recommendations })).toBeNull()
  const saved = recommendationSnapshotForRows(rows, { schemaVersion: 2, byKind: { video: { vendorKey: 'apimart', modelKey: 'doubao-seedance-2.0' } } })
  expect(resolveSavedGenerationModel({ taskKind: 'text_to_video', options, recommendations: saved })).toBe(options[0])
  expect(resolveSavedGenerationModel({ taskKind: 'text_to_video', options: [{ ...options[0], vendor: 'other' }], recommendations: saved })).toBeUndefined()
})
