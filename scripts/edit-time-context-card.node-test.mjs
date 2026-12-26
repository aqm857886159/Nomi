import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { makeTempDir } from './_test-temp.mjs'
import { boundaryLedgerFiles } from './_test-boundary-ledger.mjs'
import { RETIRED_LEDGER_FILE } from './boundary-owners.mjs'
import { buildEditTimeContextCard, hookOutput } from './edit-time-context-card.mjs'
import {
  buildEditTimeIndex, ensureEditTimeIndexCache, computeInputFingerprint, indexCachePath,
  normalizePath, readEditTimeIndexCache, writeEditTimeIndexCache,
} from './edit-time-index.mjs'
import { loadRegistries } from './build-capability-index.mjs'
import { decideEditTimeReminder } from './edit-time-reminder.mjs'
import { readTreeTexts } from './lib/walkthroughBaselineGuard.mjs'

const repo = path.resolve(import.meta.dirname, '..')
const { audit, cases } = JSON.parse(fs.readFileSync(path.join(repo, 'scripts/fixtures/edit-time-context-card-replay-37.json')))
const first = cases[0]
const payload = { tool_name: 'Edit', tool_input: { file_path: first.trigger_file } }

// 卡片只列最近三条旧案。新旧出口共用回放基线的登记和源码，避免新合同挤掉预期旧案。
const { dir: root, put: putBaseline } = fixture()
const inputs = [
  'package.json', 'docs/ARCHITECTURE-NOW.md', 'docs/fixes',
  'docs/engineering/concept-owners', 'docs/engineering/test-routing.json',
  'docs/engineering/framework-boundaries.json', 'docs/engineering/self-written.json',
  'electron/agentLane', 'electron/shared/agentCapabilities', 'scripts/edit-time-reminder.mjs',
]
for (const file of readTreeTexts(repo, audit.baseline, inputs, /\.(?:json|md|[cm]?ts|mjs)$/)) putBaseline(file.path, file.text)
// 回放基线那天的归属账还是一份大文件，按今天的写法摊开
for (const { text } of readTreeTexts(repo, audit.baseline, [RETIRED_LEDGER_FILE], /\.json$/)) {
  for (const [file, body] of Object.entries(boundaryLedgerFiles(JSON.parse(text)))) putBaseline(file, body)
}
const env = { root, exists: fs.existsSync, churn: () => null, registries: () => loadRegistries(root) }
const pointers = [...first.expected_siblings, first.slug, ...first.expected_tests]
const hits = message => pointers.filter(value => message.includes(value))

test('首次改键表必须给两个入口、旧案和类测试，倾倒全表或静默都不合格', () => {
  const index = ensureEditTimeIndexCache(root)
  const { message } = decideEditTimeReminder(payload, { ...env, index })
  assert.ok(index.concepts.length >= 526)
  assert.ok(index.contracts.filter(c => c.doors.length).length >= 629)
  assert.deepEqual(hits(message), pointers)
  assert.ok(Buffer.byteLength(message) <= 2560)
  assert.doesNotMatch(message, /canvasReadCompact|canvasReadShotTable/)
})

test('冻结的旧出口在同一份登记上为 0/4，静默和全量倾倒都不能过关', async () => {
  const old = fs.readFileSync(path.join(root, 'scripts/edit-time-reminder.mjs'), 'utf8')
  const bound = old.replaceAll("from './", "from '" + new URL('./', import.meta.url).href)
  const entry = path.join(makeTempDir('edit-before'), 'reminder #1.mjs')
  fs.writeFileSync(entry, bound)
  const baseline = await import(pathToFileURL(entry).href)
  const { message } = baseline.decideEditTimeReminder(payload, env)
  assert.match(message, /canvasReadCompact/)
  assert.deepEqual(hits(message), [])
  const valid = value => hits(value).length === 4 && Buffer.byteLength(hookOutput(value)) <= 2560
  assert.equal(valid(''), false)
  assert.equal(valid(pointers.join('\n').repeat(20)), false)
  assert.equal(valid(decideEditTimeReminder(payload, { ...env, index: ensureEditTimeIndexCache(root) }).message), true)
})

function fixture() {
  const dir = makeTempDir('edit-card')
  const put = (file, value = '') => {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
    fs.writeFileSync(path.join(dir, file), typeof value === 'string' ? value : JSON.stringify(value))
  }
  const card = (targetRel, exists = true, hotEntry) => buildEditTimeContextCard({
    root: dir, targetRel, exists, hotEntry, index: buildEditTimeIndex(dir),
  })
  return { dir, put, card }
}

test('路径不能穿越仓库，文件不匹配后缀，目录按段匹配，五列与六列接线互通', () => {
  const { dir, put, card } = fixture()
  assert.equal(normalizePath('.\\src\\x.ts'), 'src/x.ts')
  for (const name of ['src/../src/x.ts', '../src/x.ts', '/outside/src/x.ts', 'C:\\src\\x.ts']) {
    assert.equal(normalizePath(name, dir), '')
  }
  put('docs/ARCHITECTURE-NOW.md', [
    '| src/ui/ | 模块 | 外层 | a.ts | src/ui.test.ts |',
    '| src/ui/x/ | 内层 | IPC | b.ts | src/x.test.ts | src/wire.ts#route |',
    '| src/unit.ts | 单文件 | 本地 | c.ts | src/stale.test.ts |',
    '## 子系统现状',
    '| 模块 | 说明 | src/wire.ts#extra | 备注 |',
  ].join('\n'))
  put('src/ui.test.ts')
  put('src/x.test.ts')
  put('src/wire.ts', 'export function route() {}\nexport const extra = 1')
  assert.match(card('src/ui/y.ts', false), /wire.ts#extra/)
  assert.match(card('src/ui/x/a.ts', false), /wire.ts#route/)
  assert.doesNotMatch(card('src/ui/x/a.ts', false), /外层|ui\.test/)
  assert.match(card('src/unit.ts'), /单文件/)
  assert.doesNotMatch(card('src/unit.ts'), /stale/)
  assert.equal(card('src/unit.tsx'), '')
  assert.equal(card('src/uix/y.ts'), '')
})

test('符号来自实际代码；同名文件、注释和没有导入的同目录文件都不算', () => {
  const { put, card } = fixture()
  put('src/n/core.ts', 'export const pick = () => 1')
  put('src/n/read.ts', 'import {pick as choose} from "./core.js"; choose()')
  put('src/n/other.ts', '// pick()')
  put('src/n/unlinked.ts', 'import {missing} from "./core"; missing()')
  assert.match(card('src/n/core.ts'), /src\/n\/read.ts/)
  assert.match(card('src/n/read.ts'), /src\/n\/core.ts/)
  assert.doesNotMatch(card('src/n/core.ts'), /other|unlinked/)
  assert.equal(card('src/n/other.ts'), '')
  put('docs/engineering/concept-owners/_meta.json', {})
  put('docs/engineering/concept-owners/example.pick.json', {
    subject: 'example.pick', name: '取值', owner: { path: 'src/n/core.ts', symbol: 'pick' },
    write_api: [{ path: 'src/write.ts', symbol: 'save' }], allowed_consumers: ['src/view.ts'],
    forbidden_derivations: [{ symbol: 'copyPick' }], parity_test: 'src/parity.test.ts',
  })
  put('src/write.ts', 'export function save() {}')
  put('src/parity.test.ts')
  put('src/view.ts')
  put('src/copyPick.ts', '// copyPick()')
  put('src/hidden.ts', 'const copyPick = () => 0')
  put('src/caller.ts', 'copyPick()')
  put('electron/client.ts', 'import {pick} from "../src/n/core"; pick()')
  assert.equal(card('src/copyPick.ts'), '')
  for (const file of ['src/hidden.ts', 'src/caller.ts']) assert.match(card(file), /禁推导符号/)
  assert.match(card('src/view.ts'), /共享消费者/)
  const write = card('src/write.ts')
  assert.match(write, /本处为写口/)
  for (const expected of ['src/n/core.ts#pick', 'src/view.ts', 'electron/client.ts', 'src/parity.test.ts']) assert.ok(write.includes(expected))
  assert.doesNotMatch(write, /删除|src\/write.ts#save/)
})

test('直接门先于范围，间接旧案只走同一声明，测试核盘且类测试优先', () => {
  const { put, card } = fixture()
  for (const file of ['owner', 'other', 'reader', 'aaa', 'bbb', 'ccc']) put('src/' + file + '.ts', 'export function ' + file + '() {}')
  const boundary = { path: 'src/owner.ts', symbol: 'owner' }
  const file = 'src/reader.ts'
  const door = path => ({ path, symbol: 'owner', kind: 'read' })
  const contract = (slug, data) => put('docs/fixes/' + slug + '.root-cause.json', { problem_type: '故障', class_root: '原因', ...data })
  contract('2026-01-01-wide', { scope_paths: [file], doors: [door('src/aaa.ts')] })
  contract('2026-01-02-exact', {
    scope_paths: [file], shared_boundaries: [boundary], doors: [door(file), door('src/bbb.ts')],
    invariant_owner_layer: { tests: ['src/owner.test.ts'] },
    regression_tests: ['src/all.class.test.ts', 'src/missing.test.ts', 'src/owner.test.ts'],
  })
  contract('2026-01-03-same', { shared_boundaries: [boundary], doors: [door('src/ccc.ts')] })
  contract('2026-01-04-unrelated', { shared_boundaries: [{ ...boundary, symbol: 'another' }] })
  put('src/all.class.test.ts')
  put('src/owner.test.ts')
  put('src/reader.test.ts')
  const message = card(file)
  assert.match(message, /src\/owner.ts#owner/)
  assert.match(message, /src\/bbb.ts/)
  assert.doesNotMatch(message, /bbb.ts#owner|missing|unrelated/)
  assert.match(message, /02-exact[\s\S]*01-wide[\s\S]*03-same/)
  assert.match(message, /all.class.test.ts[\s\S]*owner.test.ts[\s\S]*reader.test.ts/)
  assert.equal(message.split('src/owner.test.ts').length, 2)
  assert.doesNotMatch(card(file, false), /旧案|reader.test|#owner/)
})

test('热提醒按整条退化，保留方向动作、主人与首个类测试', () => {
  const { put, card } = fixture()
  const file = 'electron/worker.ts'
  const owner = 'electron/owner.ts'
  put(file)
  put(owner, 'export const canonical = 1')
  put('electron/run.class.test.ts')
  put('docs/fixes/2026-10-02-sample.root-cause.json', {
    scope_paths: [file], shared_boundaries: [{ path: owner, symbol: 'canonical' }],
    regression_tests: ['electron/run.class.test.ts'],
  })
  const message = card(file, true, { path: file, hot: true, reasons: ['说明'.repeat(3000)] })
  for (const item of ['Direction-Check:', 'docs/engineering/direction-check-template.md', owner + '#canonical', 'electron/run.class.test.ts']) {
    assert.ok(message.includes(item), message)
  }
  assert.ok(Buffer.byteLength(hookOutput(message)) <= 2560)
})

test('工作树、分支、HEAD 和每一类登记变化都隔离，损坏缓存不当成命中', () => {
  const { dir, put } = fixture()
  const git = (...args) => execFileSync('git', args, { cwd: dir, stdio: 'pipe' })
  git('init', '-q', '-b', 'first')
  const commit = () => git('-c', 'user.name=probe', '-c', 'user.email=test@example.org', 'commit', '-qm', 'snapshot', '--allow-empty')
  commit()
  const cache = indexCachePath(dir)
  assert.notEqual(path.basename(cache), path.basename(indexCachePath(fixture().dir)))
  writeEditTimeIndexCache(dir, buildEditTimeIndex(dir))
  assert.ok(readEditTimeIndexCache(dir))
  git('switch', '-qc', 'second')
  assert.equal(readEditTimeIndexCache(dir), null)
  git('switch', '-q', 'first')
  assert.ok(readEditTimeIndexCache(dir))
  commit()
  assert.equal(readEditTimeIndexCache(dir), null)
  for (const file of ['docs/ARCHITECTURE-NOW.md', 'docs/engineering/framework-boundaries.json',
    'docs/engineering/test-routing.json', 'package.json', 'docs/engineering/concept-owners/_meta.json',
    'docs/fixes/example.root-cause.json']) {
    const key = computeInputFingerprint(dir)
    put(file, '{}')
    assert.notEqual(computeInputFingerprint(dir), key, file)
    const updated = computeInputFingerprint(dir)
    put(file, '{"n":1}')
    assert.notEqual(computeInputFingerprint(dir), updated)
    fs.unlinkSync(path.join(dir, file))
    assert.equal(computeInputFingerprint(dir), key)
  }
  fs.writeFileSync(indexCachePath(dir), 'incomplete')
  assert.equal(readEditTimeIndexCache(dir), null)
})

test('按需读缓存与冷建选材一致，工作树中尚未提交的引用变动在下次预热更新', () => {
  const { dir, put } = fixture()
  const targetRel = 'src/主人.ts'
  put(targetRel, 'export const fact = 1')
  put('src/读者.ts', 'import { fact } from "./主人"; console.log(fact)')
  put('docs/fixes/2026-09-01-case.root-cause.json', { scope_paths: [targetRel], class_root: '同一事实有两个主人' })
  const fresh = ensureEditTimeIndexCache(dir)
  const cached = readEditTimeIndexCache(dir)
  for (const field of ['contracts', 'byContract', 'byConcept', 'readers', 'neighbours', 'stamps']) {
    assert.deepEqual(JSON.parse(JSON.stringify(cached[field])), JSON.parse(JSON.stringify(fresh[field])))
  }
  const render = index => buildEditTimeContextCard({ root: dir, targetRel, exists: true, index })
  assert.equal(render(fresh), render(cached))
  assert.match(render(cached), /读者.ts/)
  put('src/读者.ts', 'export const other = 1')
  assert.doesNotMatch(render(cached), /读者.ts/)
  assert.equal(ensureEditTimeIndexCache(dir).readers[targetRel], undefined)
})

test('最短主人锚点本身超预算时静默，不能截半个符号', () => {
  const { put, card } = fixture()
  const file = 'src/主人.ts'
  const symbol = '变量'.repeat(500)
  put(file, 'export const ' + symbol + ' = 1')
  put('docs/fixes/2026-01-02-long.root-cause.json', { shared_boundaries: [{ path: file, symbol }] })
  assert.equal(card(file), '')
})
