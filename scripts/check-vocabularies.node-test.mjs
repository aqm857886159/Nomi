import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { makeTempDir } from './_test-temp.mjs'
import { scanRepository } from './check-vocabularies-scan.mjs'
import { duplicatesAdded } from './check-vocabularies.mjs'
import { gateSpawnOptions } from './lib/gateProcess.mjs'

const checker = fileURLToPath(new URL('./check-vocabularies.mjs', import.meta.url))

function makeFixture(files) {
  const root = makeTempDir('nomi-vocabularies-')
  for (const [relativePath, contents] of Object.entries(files)) {
    const target = path.join(root, relativePath)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, contents)
  }
  return { root }
}

function runChecker({ root }, base) {
  return spawnSync(process.execPath, [checker], {
    ...gateSpawnOptions(root, { VOCAB_BASE_REF: base }),
    encoding: 'utf8',
  })
}

function cleanup(fixture) {
  fs.rmSync(fixture.root, { recursive: true, force: true })
}

function git(root, ...args) {
  const result = spawnSync('git', args, { ...gateSpawnOptions(root, {}), encoding: 'utf8' })
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`)
  return result.stdout.trim()
}

test('AST scan finds multiline unions, z.enum, as const arrays, and Set vocabularies', () => {
  const fixture = makeFixture({
    'src/multiline.ts': `
      type Multiline =
        | "queued"
        | "running"
        | "success"
    `,
    'src/schema.tsx': `
      const StatusSchema = z.enum(["pending", "running", "completed"])
    `,
    'src/options.mts': `
      export const OPTIONS = ["idle", "running", "done"] as const
    `,
    'electron/status.cts': `
      const states = new Set(["waiting", "active", "finished"])
    `,
  })

  try {
    const found = scanRepository(fixture.root)
    assert.deepEqual(found.map(({ kind }) => kind).sort(), ['as-const', 'set', 'type-union', 'z.enum'])
    assert.deepEqual(duplicatesAdded({ current: found, previous: [] }), [])
  } finally {
    cleanup(fixture)
  }
})

test('scan treats a Record key union as its owning type vocabulary', () => {
  const fixture = makeFixture({
    'src/statusHandlers.ts': `type StatusHandlers = Record<'idle' | 'running', () => void>`,
  })

  try {
    assert.deepEqual(scanRepository(fixture.root), [
      {
        site: 'src/statusHandlers.ts::type:StatusHandlers/type-union',
        members: ['idle', 'running'],
        kind: 'type-union',
      },
    ])
  } finally {
    cleanup(fixture)
  }
})

test('scan uses lifecycle members or semantic owner names without opening every string enum', () => {
  const fixture = makeFixture({
    'electron/capabilityCore/mcpConfig.ts': `
      export type McpConfigState =
        | 'absent'
        | 'current'
        | 'development'
        | 'legacy-launcher'
        | 'stale-development'
        | 'auth-stale'
        | 'launcher-stale'
        | 'custom'
    `,
    'src/desktop/mcpBridgeTypes.ts': `
      export type McpConfigState =
        | 'absent'
        | 'current'
        | 'development'
        | 'legacy-launcher'
        | 'stale-development'
        | 'auth-stale'
        | 'launcher-stale'
        | 'custom'
    `,
    'electron/ai/onboarding/vendorHealth.ts': `
      export type VendorHealthState = "reachable" | "unreachable" | "unsupported"
    `,
    'src/desktop/onboardingBridgeTypes.ts': `
      export type VendorHealthState = 'reachable' | 'unreachable' | 'unsupported'
    `,
    'src/jobs.ts': `
      type JobState = 'QUEUED' | 'RUNNING'
      type GenuineState = 'alpha' | 'beta'
      type NullableStatus = 'idle' | 'ready' | null | undefined
      type StatementKind = 'select' | 'insert'
      type ProgressLocale = 'en' | 'zh-CN'
      type OpenStatus = 'queued' | 'running' | string
      type FileFormat = 'mp4' | 'mov'
      type CanvasSize = 'small' | 'large'
      type StateProjection = Omit<{ width: number; height: number }, 'width' | 'height'>
      type StateMap = Record<string, 'idle' | 'ready'>
    `,
  })

  try {
    const vocabularies = scanRepository(fixture.root)
    const bySite = new Map(vocabularies.map((vocabulary) => [vocabulary.site, vocabulary]))
    for (const site of [
      'electron/capabilityCore/mcpConfig.ts::type:McpConfigState/type-union',
      'src/desktop/mcpBridgeTypes.ts::type:McpConfigState/type-union',
      'electron/ai/onboarding/vendorHealth.ts::type:VendorHealthState/type-union',
      'src/desktop/onboardingBridgeTypes.ts::type:VendorHealthState/type-union',
      'src/jobs.ts::type:JobState/type-union',
      'src/jobs.ts::type:GenuineState/type-union',
      'src/jobs.ts::type:NullableStatus/type-union',
      'src/jobs.ts::type:StateMap/type-union',
    ]) {
      assert.equal(bySite.has(site), true, site)
    }
    assert.deepEqual(bySite.get('src/jobs.ts::type:JobState/type-union')?.members, ['QUEUED', 'RUNNING'])
    assert.equal(bySite.has('src/jobs.ts::type:OpenStatus/type-union'), false)
    assert.equal(bySite.has('src/jobs.ts::type:FileFormat/type-union'), false)
    assert.equal(bySite.has('src/jobs.ts::type:CanvasSize/type-union'), false)
    assert.equal(bySite.has('src/jobs.ts::type:StateProjection/type-union'), false)
    assert.equal(bySite.has('src/jobs.ts::type:StatementKind/type-union'), false)
    assert.equal(bySite.has('src/jobs.ts::type:ProgressLocale/type-union'), false)
  } finally {
    cleanup(fixture)
  }
})

test('destructured owner identity ignores unrelated sibling binding fields', () => {
  const before = makeFixture({
    'src/status.ts': `
      declare const input: unknown
      function read({ status, extra }: { status: 'idle' | 'ready'; extra: string }) {}
      const { status, extra }: { status: 'idle' | 'ready'; extra: string } = input
    `,
  })
  const after = makeFixture({
    'src/status.ts': `
      declare const input: unknown
      function read({ status, unrelated, extra }: {
        status: 'idle' | 'ready'
        unrelated: boolean
        extra: string
      }) {}
      const { status, unrelated, extra }: {
        status: 'idle' | 'ready'
        unrelated: boolean
        extra: string
      } = input
    `,
  })

  try {
    const beforeSites = scanRepository(before.root).map((vocabulary) => vocabulary.site)
    const afterSites = scanRepository(after.root).map((vocabulary) => vocabulary.site)
    assert.deepEqual(afterSites, beforeSites)
    assert.deepEqual(beforeSites, [
      'src/status.ts::function:read/parameter:0/property:status/type-union',
      'src/status.ts::variable:binding/property:status/type-union',
    ])
  } finally {
    cleanup(before)
    cleanup(after)
  }
})

test('自定义请求记录状态从共享声明派生，第二处手写同一完整集合才红', (t) => {
  // a953fc15fa 之前 customCallRunner 与 modelCatalogBridgeTypes 都声明了这组状态。
  const fixture = makeFixture({
    'electron/shared/customCapabilityContract.ts': "export type CustomCallTranscriptEntry = { status: 'ok' | 'error' | 'pending' }",
    'src/desktop/modelCatalogBridgeTypes.ts': "import type { CustomCallTranscriptEntry } from '../../electron/shared/customCapabilityContract'",
  })
  t.after(() => cleanup(fixture))
  const { root } = fixture
  git(root, 'init', '-q', '-b', 'main')
  git(root, 'config', 'user.email', 'fixture@example.invalid')
  git(root, 'config', 'user.name', 'Fixture')
  git(root, 'config', 'commit.gpgsign', 'false')
  git(root, 'add', '.')
  git(root, 'commit', '-qm', 'one source')
  const base = git(root, 'rev-parse', 'HEAD')
  git(root, 'update-ref', 'refs/remotes/origin/main', base)
  const local = path.join(root, 'src/desktop/modelCatalogBridgeTypes.ts')
  fs.writeFileSync(local, "const RequestStatus = z.enum(['error', 'pending', 'ok'])")
  git(root, 'commit', '-qam', 'copy')
  const duplicate = runChecker(fixture)
  assert.equal(duplicate.status, 1, duplicate.stdout + duplicate.stderr)
  assert.match(duplicate.stderr, /electron\/shared\/customCapabilityContract\.ts/)
  assert.match(duplicate.stderr, /src\/desktop\/modelCatalogBridgeTypes\.ts/)

  // 已有重复可以收窄或平移。能读到分叉点时才判，不能用错误基线放行。
  const inherited = git(root, 'rev-parse', 'HEAD')
  const moved = path.join(root, 'src/desktop/移动.ts')
  fs.renameSync(local, moved)
  const existing = runChecker(fixture, inherited)
  assert.equal(existing.status, 0, existing.stdout + existing.stderr)
  fs.writeFileSync(moved, "type ViewStatus = 'ok' | 'error'")
  fs.writeFileSync(local, "export const STARTUP_STAGES = ['before-window','first-frame','window-blank'] as const")
  const distinct = runChecker(fixture)
  assert.equal(distinct.status, 0, distinct.stdout + distinct.stderr)
  git(root, 'add', '-A')
  git(root, 'commit', '-qm', 'remove duplicate')
  const cleaned = git(root, 'rev-parse', 'HEAD')
  fs.writeFileSync(local, "type Again = { status: 'ok' | 'error' | 'pending' }")
  const revived = runChecker(fixture, cleaned)
  assert.equal(revived.status, 1, revived.stdout + revived.stderr)
  assert.match(revived.stderr, /从 1 处变成 2 处/)
  const missing = runChecker(fixture, 'refs/heads/no-such-revision')
  assert.notEqual(missing.status, 0)
  assert.match(missing.stderr, /读不到比对用的提交/)
})

test('不同词表的重复数量互不抵扣，既有两份再抄第三份也会红', () => {
  const a = { members: ['active', 'done'], site: 'A' }
  const b = { members: ['error', 'pending'], site: 'B' }
  const previous = [a, { ...a, site: 'A2' }, b]
  assert.deepEqual(duplicatesAdded({ previous, current: [a, b, { ...b, site: 'B2' }] }), [
    { members: b.members, sites: ['B', 'B2'], previousCount: 1 },
  ])
  assert.deepEqual(duplicatesAdded({ previous, current: [...previous, { ...a, site: 'A3' }] }), [
    { members: a.members, sites: ['A', 'A2', 'A3'], previousCount: 2 },
  ])
  assert.deepEqual(duplicatesAdded({ previous: [], current: [a, { ...a, site: 'A2' }] }), [
    { members: a.members, sites: ['A', 'A2'], previousCount: 0 },
  ])
})
