// node --import tsx scripts/check-case-import.mjs <已验包的项目根目录> < 发行清单.json
// 只在本次独占临时库中登记、重开、比对，不回写来源、不输出正文。
import { createHash } from 'node:crypto'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { text } from 'node:stream/consumers'
import { registerHooks } from 'node:module'
import { readShotTable, readShotTableFilm } from '../electron/shared/canvas/shotTable.ts'
import { resolveWorkspaceRelativePath } from '../electron/workspace/workspacePaths.ts'
import { cleanupTestTemp, makeTempDir } from './_test-temp.mjs'

// 验包只用 Node 文件系统。工作区经日志模块会间接加载 Electron，这里同隔离测试一样，
// 不能触发桌面端安装、打开开发者自己的设置目录，或者把它当成一次应用启动。
registerHooks({
  resolve(name, context, next) {
    return name === 'electron'
      ? { shortCircuit: true, url: new URL('../tests/stubs/electron.ts', import.meta.url).href }
      : next(name, context)
  },
})
const { openCaseProject } = await import('../electron/projects/repository.ts')
const { readWorkspaceProjectAsync } = await import('../electron/workspace/workspaceRepository.ts')
const { readWorkspaceSyncBaselineAsync } = await import('../electron/workspace/workspaceSyncBaseline.ts')
const { readWorkspaceManifestSnapshotAsync } = await import('../electron/workspace/workspaceManifest.ts')
const { readCaseShotTable } = await import('../electron/shared/canvas/shotTableCase.ts')

async function check(input, directory) {
  if (!directory || !Array.isArray(input?.assets) ||
    Object.keys(input).some(key => !['record', 'assets', 'shotTable'].includes(key))) {
    return { ok: false, reason: 'input' }
  }
  const { record, assets, shotTable } = input
  const root = makeTempDir('nomi-case-check-')
  const deps = { settingsRoot: join(root, 'settings'), defaultProjectsRoot: join(root, 'projects') }
  try {
    await mkdir(deps.settingsRoot)
    const { id } = await openCaseProject('check', async key => ({
      key, version: createHash('sha256').update(JSON.stringify(input)).digest('hex'),
      name: 'Case import check', record, assets, shotTable,
      readAsset: async name => readFile(resolveWorkspaceRelativePath(directory, name)),
    }), deps)
    const opened = await readWorkspaceProjectAsync(id, deps)
    if (!opened?.lastKnownRootPath || !opened.nativeDirectoryInstance || !opened.immutableProjectUuid) {
      return { ok: false, reason: 'registration' }
    }
    const baseline = await readWorkspaceSyncBaselineAsync(deps.settingsRoot, id, opened.lastKnownRootPath)
    if (baseline?.revision !== 0 || baseline.rootPath !== opened.lastKnownRootPath) {
      return { ok: false, reason: 'baseline' }
    }
    const snapshot = await readWorkspaceManifestSnapshotAsync(baseline.rootPath, {
      requireSettledIdentity: true, expectedHash: baseline.contentHash,
    })
    if (snapshot?.id !== id || snapshot.revision !== 0 || snapshot.lastKnownRootPath !== baseline.rootPath ||
      snapshot.immutableProjectUuid !== opened.immutableProjectUuid || snapshot.projectGeneration !== 1) {
      return { ok: false, reason: 'manifest' }
    }
    const { nodes } = opened.payload.generationCanvas
    const cards = nodes.filter(node => node.kind === 'shot_table')
    const table = readShotTable(cards[0]?.meta)
    const original = readCaseShotTable(shotTable)
    if (cards.length !== (original ? 1 : 0) ||
      (original && (!table || nodes.some(node => node.id === table.source.sourceNodeId) ||
        table.source.sourceNodeId === original.shotTable.source.sourceNodeId ||
        !isDeepStrictEqual(table, { ...original.shotTable, source: { ...original.shotTable.source, sourceNodeId: table.source.sourceNodeId } }) ||
        !isDeepStrictEqual(readShotTableFilm(cards[0].meta, table), original.shotTableFilm)))) {
      return { ok: false, reason: 'table' }
    }
    return { ok: true, assets: assets.length, nodes: nodes.length, tables: cards.length, rows: table?.rows.length ?? 0 }
  } catch (error) {
    if (typeof error?.reason === 'string' && typeof error?.location === 'string') {
      return { ok: false, reason: error.reason, location: error.location }
    }
    throw error
  } finally {
    cleanupTestTemp(root)
  }
}

try {
  const result = await check(JSON.parse(await text(process.stdin)), process.argv[2])
  console.log(JSON.stringify(result))
  if (!result.ok) process.exitCode = 1
} catch {
  console.error('Cannot check case import')
  process.exitCode = 1
}
