import { readFileSync } from 'node:fs'
import ts from 'typescript'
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
  const sources = productionSources()
  const actual = mapDoors({ ...sources, targetSymbols, forced: new Map(readers.map(name => [name, 'read'])) })
  // These names also occur in unrelated features. Scope the scan, never the contract.
  const scoped = (symbol, ...files) => mapDoors({ ...sources, files, targetSymbols: new Set([symbol]) })
  actual.push(
    ...scoped('signal', 'electron/assets/assetWriteContext.ts'),
    ...scoped('captureAssetWriteContext', 'electron/assets/localFileImport.ts'),
    ...scoped('desktopTranslations', 'electron/desktopStrings.ts'),
    ...scoped('warning', 'electron/capabilityCore/core.ts', 'src/workbench/api/assetUploadApi.ts', 'src/workbench/assets/assetLibraryLocalImport.ts'),
  )
  // door-map skips declarations. The bridge writes the contract as a DTO property.
  const path = 'src/desktop/bridgeMedia.ts'
  const bridge = ts.createSourceFile(path, sources.readFile(path), ts.ScriptTarget.Latest)
  const dto = bridge.statements.find(node => ts.isTypeAliasDeclaration(node) && node.name.text === 'DesktopAssetDto')
  const warning = dto.type.members.find(node => ts.isPropertySignature(node) && node.name.text === 'warning')
  expect(warning?.questionToken).toBeDefined()
  expect(warning?.type.kind).toBe(ts.SyntaxKind.StringKeyword)
  actual.push({ kind: 'write', path, symbol: warning.name.text })
  const key = door => [door.kind, door.path, door.symbol].join('|')
  expect(contract.doors.map(key).sort()).toEqual(actual.map(key).sort())
  expect(contract.scope_paths.filter(path => !contract.doors.some(door => door.path === path))).toEqual([])
  expect(contract.door_reduction.after).toBe(contract.doors.length)
  expect(new Set(contract.doors.map(key)).size).toBe(contract.doors.length)
})
