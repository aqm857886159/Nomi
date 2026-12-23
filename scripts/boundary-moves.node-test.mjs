#!/usr/bin/env node
import { makeTempDir } from './_test-temp.mjs'
// 代码纯搬家以后，旧根因合同的提示跟到新文件：搬家只记台账一处（boundary-owners.mjs 的 moveResolver），
// edit-time-index 与 eng-metrics 都通过它读，合同文件一个字不改。真实案例回放用仓库里的真合同当夹具。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { LEDGER_PATH, evaluate, moveResolver, movedErrors, readLedger } from './boundary-owners.mjs'
import { buildEditTimeIndex } from './edit-time-index.mjs'
import { readContracts } from './eng-metrics.mjs'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const FAMILY = 'electron/catalog/apimartVideosKling.ts'
const OLD_VIDEOS = 'electron/catalog/apimartVideos.ts'
const REPLAY_SLUGS = [
  '2026-09-02-apimart-model-id-and-reference-contract',
  '2026-09-08-model-contract-cross-field-limits',
  '2026-09-28-sora-2-retirement',
  '2026-10-16-custom-relay-wire-model',
]
const ROW_DOORS = { from: 'src/workbench/creation/storyboard/exec/storyboardRowActions.ts', to: ['src/workbench/creation/storyboard/exec/storyboardRowDrafts.ts'], symbols: ['listAvailableModelsForAgent', 'buildModelEntryIndex'], reason: '#2098 两个读口搬进 storyboardRowDrafts.ts' }

function sandbox(moved, contracts = REPLAY_SLUGS, extraFiles = {}) {
  const root = makeTempDir('boundary-moves-')
  fs.mkdirSync(path.join(root, 'docs/fixes'), { recursive: true })
  for (const slug of contracts) fs.copyFileSync(path.join(repo, 'docs/fixes', `${slug}.root-cause.json`), path.join(root, 'docs/fixes', `${slug}.root-cause.json`))
  fs.mkdirSync(path.join(root, 'scripts'), { recursive: true })
  fs.writeFileSync(path.join(root, LEDGER_PATH), JSON.stringify({ version: 1, reanchored: [], retirements: [], moved }, null, 2))
  for (const [rel, body] of Object.entries(extraFiles)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
    fs.writeFileSync(path.join(root, rel), body)
  }
  return root
}
const slugsAt = (index, file) => (index.byContract[file] ?? []).map((id) => index.contracts[id].slug).sort()
const wholeFile = { from: OLD_VIDEOS, to: [FAMILY], reason: 'apimartVideos.ts 按家族拆文件（只搬代码）' }

test('回放：整文件搬家后，改新家族文件列出覆盖旧文件的旧合同；没有搬家记录就一份都没有', () => {
  const before = buildEditTimeIndex(sandbox([], REPLAY_SLUGS, { [FAMILY]: '' }))
  assert.deepEqual(slugsAt(before, FAMILY), [])
  const root = sandbox([wholeFile], REPLAY_SLUGS, { [FAMILY]: '' })
  for (const light of [false, true]) {
    const index = buildEditTimeIndex(root, { light, targetRel: FAMILY })
    assert.deepEqual(slugsAt(index, FAMILY), [...REPLAY_SLUGS].sort(), `light=${light}`)
    assert.deepEqual(slugsAt(index, OLD_VIDEOS), [...REPLAY_SLUGS].sort(), '旧文件照旧')
  }
})

test('不凭空多合同：与搬家无关的文件，提示和没有台账行时完全一样', () => {
  const unrelated = 'electron/catalog/seedBuiltins.ts'
  const without = buildEditTimeIndex(sandbox([], REPLAY_SLUGS, { [FAMILY]: '' }))
  const withMove = buildEditTimeIndex(sandbox([wholeFile], REPLAY_SLUGS, { [FAMILY]: '' }))
  assert.deepEqual(slugsAt(withMove, unrelated), slugsAt(without, unrelated))
  assert.deepEqual(slugsAt(withMove, 'electron/catalog/apimartVideosWan.ts'), [])
})

test('回放 #2098：符号级搬家，只有点名这两个符号的 doors 跟到新文件', () => {
  const root = sandbox([ROW_DOORS], ['2026-09-21-model-spec-parity', '2026-09-21-storyboard-model-vendor', '2026-09-05-storyboard-reference-slots'], {
    [ROW_DOORS.to[0]]: 'export const listAvailableModelsForAgent = 1; export const buildModelEntryIndex = 2',
  })
  const index = buildEditTimeIndex(root, { light: true, targetRel: ROW_DOORS.to[0] })
  assert.deepEqual(slugsAt(index, ROW_DOORS.to[0]), ['2026-09-21-model-spec-parity', '2026-09-21-storyboard-model-vendor'])
})

test('reanchored 的符号级新锚也被同一个读法跟随；follow 只认合同里点名的符号', () => {
  const ledger = { reanchored: [{ contract: 'docs/fixes/a.root-cause.json', path: 'old.ts', symbol: 'foo', anchor: { path: 'new.ts', symbol: 'foo' } }], moved: [ROW_DOORS] }
  const moves = moveResolver(ledger)
  assert.deepEqual(moves.follow({ contract: 'docs/fixes/a.root-cause.json', path: 'old.ts', symbol: 'foo' }), ['new.ts'])
  assert.deepEqual(moves.follow({ contract: 'docs/fixes/b.root-cause.json', path: 'old.ts', symbol: 'foo' }), [])
  assert.deepEqual(moves.follow({ contract: 'x', path: ROW_DOORS.from, symbol: 'somethingElse' }), [])
  assert.deepEqual(moves.follow({ contract: 'x', path: ROW_DOORS.from }), [])
  assert.deepEqual(moves.sources('new.ts'), ['old.ts'])
})

test('eng-metrics：新文件被算进旧合同的范围，台账不动合同本身', () => {
  const root = sandbox([wholeFile], REPLAY_SLUGS, { [FAMILY]: '' })
  const sandboxed = readContracts(root)
  assert.equal(sandboxed.filter((c) => c.paths.includes(FAMILY)).length, REPLAY_SLUGS.length)
  const bare = readContracts(sandbox([], REPLAY_SLUGS, { [FAMILY]: '' }))
  assert.equal(bare.filter((c) => c.paths.includes(FAMILY)).length, 0)
})

test('台账读口：moved 写不全就抛错；陈旧条目被 check:boundary-owners 判红', () => {
  const bad = sandbox([{ from: OLD_VIDEOS, to: [], reason: 'x' }])
  assert.throws(() => readLedger(bad), /moved/)
  const missingTo = sandbox([wholeFile])
  assert.match(movedErrors(missingTo, readLedger(missingTo)).join('\n'), /不存在的新文件/)
  const unused = sandbox([{ ...wholeFile, from: 'electron/nobody.ts' }], REPLAY_SLUGS, { [FAMILY]: '' })
  assert.match(movedErrors(unused, readLedger(unused)).join('\n'), /没有合同引用/)
  const noSymbol = sandbox([ROW_DOORS], ['2026-09-21-model-spec-parity'], { [ROW_DOORS.to[0]]: 'export const other = 1' })
  assert.match(movedErrors(noSymbol, readLedger(noSymbol)).join('\n'), /新文件里找不到/)
  const good = sandbox([wholeFile], REPLAY_SLUGS, { [FAMILY]: '' })
  assert.deepEqual(movedErrors(good, readLedger(good)), [])
  const ledger = readLedger(unused)
  ledger.__repoRoot = unused
  assert.equal(evaluate({ results: [], ledger }).ok, false)
})
