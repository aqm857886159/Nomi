import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { mapDoors, productionSources } from './door-map.mjs'

it('#165 records every header, sample, verification and normalization caller exactly once', () => {
  const contract = JSON.parse(readFileSync(new URL('../docs/fixes/2026-12-25-video-completeness-165.root-cause.json', import.meta.url), 'utf8'))
  const readers = ['readAssetHeader', 'videoSampleFailure', 'inspectMediaDecode', 'verifyGeneratedMediaDecodes', 'inspectVideoForImport']
  const writers = ['prepareVerifiedGeneratedAsset', 'persistUploadFile', 'persistUploadBytes', 'normalizeToPlayableMp4']
  const targetSymbols = new Set([...readers, ...writers])
  const actual = mapDoors({ ...productionSources(), targetSymbols, forced: new Map(readers.map(name => [name, 'read'])) })
  const declared = contract.doors.filter(door => targetSymbols.has(door.symbol))
  expect(declared).toHaveLength(actual.length)
  expect(declared).toEqual(expect.arrayContaining(actual))
  expect(contract.door_reduction.after).toBe(contract.doors.length)
  expect(new Set(contract.doors.map(door => [door.kind, door.path, door.symbol].join('|'))).size).toBe(contract.doors.length)
})
