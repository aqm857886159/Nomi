// @vitest-environment jsdom
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it } from 'vitest'
import { resetCatalogStoreForTests, seedModelCatalogForTests } from '../../../config/modelCatalogCache'
import { createGenerationNode } from '../../generationCanvas/model/graphOps'
import { storedModelName } from '../../generationCanvas/nodes/storedModelName'
import { readDurationSeconds } from './generationListMediaFacts'
import { useCatalogModelName, useModelLabels } from './generationListModelLabels'

afterEach(() => resetCatalogStoreForTests())

function seedTextAnd3dCatalog(): void {
  seedModelCatalogForTests(
    { ok: true, enabledVendorCount: 1, enabledModelCount: 2, hasAnyUsableModel: true, checkedAt: 1 } as never,
    [
      {
        kind: 'text',
        requiredMode: 'chat',
        options: [{ value: 'fixture-text', modelKey: 'fixture-text', vendor: 'fixture', label: 'Catalog text' }],
      },
      {
        kind: 'model3d',
        requiredMode: 'text_to_3d',
        options: [{ value: 'fixture-model3d', modelKey: 'fixture-model3d', vendor: 'fixture', label: 'Catalog model3d' }],
      },
    ],
  )
}

it.each([
  [8, 12, '5', 8],
  [undefined, 12.5, '5', 12.5],
  [0, 12.5, '5', 12.5],
  [undefined, undefined, '7', 7],
  [undefined, undefined, '0', null],
] as const)('reads result %s, measurement %s, parameter %s',
  (durationSeconds, videoDuration, duration, expected) => {
    const node = createGenerationNode({ id: 'v', kind: 'video' })
    expect(readDurationSeconds({
      ...node,
      meta: { videoDuration, duration },
      result: { id: 'r', type: 'video', createdAt: 1, durationSeconds },
    })).toBe(expected)
  })

it('reads the canonical durationSeconds parameter for audio', () => {
  const node = createGenerationNode({ id: 'a', kind: 'audio' })
  expect(readDurationSeconds({
    ...node,
    meta: { durationSeconds: '6.5' },
  })).toBe(6.5)
})

it.each(['text', 'model3d'] as const)('resolves the %s catalog', kind => {
  seedTextAnd3dCatalog()
  function Probe() {
    const nameOf = useCatalogModelName()
    const node = createGenerationNode({ id: 'n', kind })
    return <span>{nameOf({
      ...node,
      meta: { modelKey: `fixture-${kind}`, modelVendor: 'fixture' },
    })}</span>
  }
  expect(renderToStaticMarkup(<Probe />)).toContain(`Catalog ${kind}`)
})

it('preserves list fallback and strict stored-name lookup', () => {
  const node = createGenerationNode({ id: 'n', kind: 'image' })
  const meta = { modelKey: 'old-id', modelAlias: 'old-alias', modelLabel: ' old-alias ' }

  function Probe() {
    const label = useModelLabels()
    return <span>{label({ ...node, meta })}</span>
  }

  expect(renderToStaticMarkup(<Probe />)).toContain('old-alias')
  expect(storedModelName([{ meta }], undefined, 'old-id')).toBeUndefined()
  expect(storedModelName(
    [{ meta: { ...meta, modelLabel: ' Saved name ' } }],
    undefined,
    'old-id',
  )).toBe('Saved name')
})
