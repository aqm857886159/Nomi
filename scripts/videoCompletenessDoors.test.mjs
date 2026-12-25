import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { mapDoors, productionSources } from './door-map.mjs'

it('#165 covers verification, publication, import feedback, transfer budgets and saved Run recovery', () => {
  const contract = JSON.parse(readFileSync(new URL('../docs/fixes/2026-12-25-video-completeness-165.root-cause.json', import.meta.url), 'utf8'))
  const readers = ['readAssetHeader', 'videoSampleFailure', 'inspectMediaDecode', 'verifyGeneratedMediaDecodes', 'inspectVideoForImport',
    'HEADER_BYTES', 'STALL_TICKS', 'retrievalTotalMs', 'MEDIA_TRANSFER_STEP_MAX_MS', 'providerMediaFileRetrievalTotalMs',
    'jobAwaitsRetrieval', 'deterministicMediaLandingFailure', 'polledFailureMessage', 'useAssetImportProgressStore']
  const writers = ['prepareVerifiedGeneratedAsset', 'persistUploadFile', 'persistUploadBytes', 'normalizeToPlayableMp4',
    'broadcastAssetImportProgress', 'broadcastAssetLocalizationStarted', 'copyProjectAsset', 'importProjectAsset',
    'recoverAcceptedTask', 'reopenSingleShotRetrieval', 'commitUpload', 'importLocalFile']
  const targetSymbols = new Set([...readers, ...writers])
  const actual = mapDoors({ ...productionSources(), targetSymbols, forced: new Map(readers.map(name => [name, 'read'])) })
  const declared = contract.doors.filter(door => targetSymbols.has(door.symbol))
  const key = door => [door.kind, door.path, door.symbol].join('|')
  expect(declared.map(key).sort()).toEqual(actual.map(key).sort())
  expect(contract.scope_paths.filter(path => !contract.doors.some(door => door.path === path))).toEqual([])
  expect(contract.door_reduction.after).toBe(contract.doors.length)
  expect(new Set(contract.doors.map(key)).size).toBe(contract.doors.length)
})
