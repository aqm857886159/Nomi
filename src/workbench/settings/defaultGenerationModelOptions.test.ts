import { expect, it } from 'vitest'
import i18n from '../../i18n'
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

it('uses readable vendor names, then stable identities only for remaining translated collisions', async () => {
  const previous = i18n.language
  const image = (vendorKey: string, modelKey: string, labelZh: string) => ({
    vendorKey, modelKey, labelZh, kind: 'image', availability: { usable: true },
  }) as ModelCatalogModelDto
  const rows = [
    image('relay-a', 'same', '可灵 4.0'),
    image('relay-b', 'same', 'Kling 4.0'),
    image('official', 'wide', 'Custom'),
    image('official', 'tall', 'Custom'),
    image('relay-b', 'unique', 'Unique'),
  ]
  const vendorNameOf = (key: string) => key === 'official' ? 'Official' : 'My relay'
  try {
    await i18n.changeLanguage('en')
    for (const input of [rows, [...rows].reverse()]) {
      const options = buildDefaultModelOptions(input, vendorNameOf, 'Auto')
      for (const list of [options.optionsByMediaKind.image, options.optionsByKind.text_to_image.slice(1)]) {
        const labels = Object.fromEntries(list.map(row => {
          const identity = options.decode(row.value)!
          return [identity.vendorKey + ':' + identity.modelKey, row.label]
        }))
        expect(labels).toEqual({
          'relay-a:same': 'Kling 4.0 · My relay (relay-a)',
          'relay-b:same': 'Kling 4.0 · My relay (relay-b)',
          'official:wide': 'Custom (wide)',
          'official:tall': 'Custom (tall)',
          'relay-b:unique': 'Unique',
        })
      }
    }
  } finally {
    await i18n.changeLanguage(previous)
  }
})
