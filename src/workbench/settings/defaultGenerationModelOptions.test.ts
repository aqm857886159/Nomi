import { expect, it } from 'vitest'
import type { ModelCatalogModelDto } from '../api/modelCatalogApi'
import { buildDefaultModelOptions } from './defaultGenerationModelOptions'

it('disambiguates the visible label only across usable vendors offering the same task', () => {
  const image = (vendorKey: string, modelKey: string, labelZh: string, usable = true) => ({
    vendorKey, modelKey, labelZh, kind: 'image', availability: { usable },
  }) as ModelCatalogModelDto
  const rows = [
    image('first', 'one', 'Solo'), image('offline', 'one', 'Solo', false),
    image('first', 'two', 'Shared'), image('second', 'alias', 'Shared'),
    { ...image('edit', 'one', 'Solo'), publishedModes: ['image_edit' as const] },
  ]
  const options = buildDefaultModelOptions(rows, key => key, 'Auto')
  expect(options.optionsByKind.text_to_image.map(o => o.label)).toEqual(['Auto', 'Solo', 'Shared · first', 'Shared · second'])
  expect(options.optionsByKind.image_edit.map(o => o.label)).toContain('Solo · edit')
  expect(options.decode(options.optionsByKind.text_to_image[3].value)).toEqual({ vendorKey: 'second', modelKey: 'alias' })
})

it('attaches single-source brand icons and capability lines to image and video default options (never on Auto)', () => {
  const catalog: ModelCatalogModelDto[] = [
    {
      vendorKey: 'apimart',
      modelKey: 'gpt-image-2',
      labelZh: 'GPT Image 2',
      kind: 'image',
      availability: { usable: true },
      meta: { archetypeId: 'gpt-image-2' },
    } as ModelCatalogModelDto,
    {
      vendorKey: 'apimart',
      modelKey: 'kling-v4',
      labelZh: 'Kling 4.0',
      kind: 'video',
      availability: { usable: true },
      meta: { archetypeId: 'kling-v4' },
    } as ModelCatalogModelDto,
  ]
  const options = buildDefaultModelOptions(catalog, () => 'APIMart', 'Auto')
  expect(options.optionsByMediaKind.image[0]?.icon).toMatchObject({ kind: 'model', monochrome: true, fallback: 'G' })
  expect(options.optionsByMediaKind.image[0]?.icon?.src).toBeTruthy()
  expect(options.optionsByMediaKind.video[0]?.icon).toMatchObject({ kind: 'model', monochrome: true, fallback: 'K' })
  expect(options.optionsByMediaKind.video[0]?.icon?.src).toBeTruthy()
  expect(options.optionsByKind.text_to_image[0]?.icon).toBeUndefined()
  expect(options.optionsByKind.text_to_image[1]?.icon).toEqual(options.optionsByMediaKind.image[0]?.icon)
  expect(options.optionsByKind.text_to_video[0]?.icon).toBeUndefined()
  expect(options.optionsByKind.text_to_video[1]?.icon).toEqual(options.optionsByMediaKind.video[0]?.icon)
})
