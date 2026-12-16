// 框架边界门岗自测（R29）。三件必须证明的事：**命中会红、不命中会绿、过期按归属阻断**。
//
// 为什么喂假仓库而不是扫真代码：门岗自己的测试如果只跑真实存量，它证明的是「今天长这样」，
// 证明不了「明天新增一条会不会被拦」——而后者才是这道门岗存在的全部理由（R17：加规则先验它会红）。
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { cleanupTestTemp, makeTempDir } from './_test-temp.mjs'
import { FRAMEWORK_BASELINE_FILE, FRAMEWORK_REGISTRY_FILE } from './lib/datedDebts.mjs'
import {
  REFERENCE_CONFORMANCE_LAYERS,
  advisoryCapabilityHits,
  evaluate,
  evaluateReferenceConformance,
  isVersionBehind,
  scanSources,
  stripComments,
  validateRegistry,
} from './framework-boundary-lib.mjs'

const registry = {
  frameworks: [{
    id: 'demo',
    packages: ['@demo/sdk'],
    version: '1.0.0',
    fourColumnTable: 'docs/plan/demo.md',
    capabilities: [{
      id: 'session-persistence',
      provides: 'SessionManager 负责落盘',
      evidence: '@demo/sdk dist/session-manager.d.ts:1',
      scope: ['app/runtime/'],
      forbidden: [{ id: 'own-store', pattern: 'writeOwnSessionFile\\(', why: '自研落盘会丢掉框架的版本迁移' }],
    }],
  }],
}

const identity = 'demo/session-persistence/own-store::app/runtime/session.ts'
const debtEntry = { identity, hits: 1, plan: 'docs/plan/demo.md', due: '2026-12-31' }

test('登记表缺 provides/evidence/四列表 就不合法', () => {
  assert.equal(validateRegistry(registry).length, 0)
  const broken = structuredClone(registry)
  delete broken.frameworks[0].capabilities[0].evidence
  broken.frameworks[0].fourColumnTable = ''
  const errors = validateRegistry(broken)
  assert.ok(errors.some((error) => error.includes('evidence')))
  assert.ok(errors.some((error) => error.includes('fourColumnTable')))
})

test('命中：scope 内新出现一份自研版本 → 报红，并说清框架已提供什么', () => {
  const hits = scanSources(new Map([['app/runtime/session.ts', 'writeOwnSessionFile(path)\n']]), registry)
  const { errors } = evaluate({ hits, baseline: { debt: [] }, today: '2026-09-07' })
  assert.equal(errors.length, 1)
  assert.ok(errors[0].includes('新增自研版本'))
  assert.ok(errors[0].includes('app/runtime/session.ts:1'))
  assert.ok(errors[0].includes('SessionManager 负责落盘'))
})

test('不命中：scope 外的同名符号、以及注释里的符号，都不报红', () => {
  const outOfScope = scanSources(new Map([['tools/other.ts', 'writeOwnSessionFile(path)\n']]), registry)
  assert.equal(outOfScope.size, 0)
  const commented = scanSources(new Map([[
    'app/runtime/session.ts',
    '// 说明：不要再 writeOwnSessionFile( 了\n/* writeOwnSessionFile( */\nconst ok = 1\n',
  ]]), registry)
  assert.equal(commented.size, 0)
  assert.equal(evaluate({ hits: commented, baseline: { debt: [] }, today: '2026-09-07' }).errors.length, 0)
})

test('已登记的债：未到期 → 绿；到期未清 → 红，并点名收敛方案', () => {
  const hits = scanSources(new Map([['app/runtime/session.ts', 'writeOwnSessionFile(path)\n']]), registry)
  assert.deepEqual(evaluate({ hits, baseline: { debt: [debtEntry] }, today: '2026-09-07' }), { errors: [], dueSoon: [] })

  const expired = evaluate({ hits, baseline: { debt: [{ ...debtEntry, due: '2026-09-01' }] }, today: '2026-09-07' })
  assert.equal(expired.errors.length, 1)
  assert.ok(expired.errors[0].includes('已于 2026-09-01 到期'))
  assert.ok(expired.errors[0].includes('docs/plan/demo.md'))
  assert.deepEqual(expired.dueSoon, [])
})

test('已登记的债 14 天内到期：只警告不判红（到期前看得见）；第 15 天外不出声', () => {
  const hits = scanSources(new Map([['app/runtime/session.ts', 'writeOwnSessionFile(path)\n']]), registry)
  const soon = evaluate({ hits, baseline: { debt: [{ ...debtEntry, due: '2026-12-15' }] }, today: '2026-12-01' })
  assert.deepEqual(soon.errors, [])
  assert.equal(soon.dueSoon.length, 1)
  assert.ok(soon.dueSoon[0].includes('14 天后（2026-12-15）到期'))
  assert.ok(soon.dueSoon[0].includes('docs/plan/demo.md'))
  assert.deepEqual(evaluate({ hits, baseline: { debt: [{ ...debtEntry, due: '2026-12-16' }] }, today: '2026-12-01' }), { errors: [], dueSoon: [] })
})

test('债条目必须绑方案与到期日；缺一即红（登记是有时限的承诺，不是永久豁免）', () => {
  const hits = scanSources(new Map([['app/runtime/session.ts', 'writeOwnSessionFile(path)\n']]), registry)
  const noPlan = evaluate({ hits, baseline: { debt: [{ identity, hits: 1, due: '2026-12-31' }] }, today: '2026-09-07' })
  assert.ok(noPlan.errors.some((error) => error.includes('plan 必须指向收敛方案文档')))
  const noDue = evaluate({ hits, baseline: { debt: [{ identity, hits: 1, plan: 'docs/plan/demo.md' }] }, today: '2026-09-07' })
  assert.ok(noDue.errors.some((error) => error.includes('due 必须是 YYYY-MM-DD')))
})

test('棘轮双向：同文件命中变多要红，变少而基线没降也要红', () => {
  const more = scanSources(new Map([[
    'app/runtime/session.ts', 'writeOwnSessionFile(a)\nwriteOwnSessionFile(b)\n',
  ]]), registry)
  const grew = evaluate({ hits: more, baseline: { debt: [debtEntry] }, today: '2026-09-07' })
  assert.ok(grew.errors.some((error) => error.includes('命中数从 1 涨到 2')))

  const cleared = scanSources(new Map([['app/runtime/session.ts', 'const ok = 1\n']]), registry)
  const stale = evaluate({ hits: cleared, baseline: { debt: [debtEntry] }, today: '2026-09-07' })
  assert.ok(stale.errors.some((error) => error.includes('基线里的债已不存在')))
})

test('抹注释保持行号等高（报出来的 file:line 必须点得开）', () => {
  const stripped = stripComments('/* a\nb */\nconst x = 1\n')
  assert.equal(stripped.split('\n').length, 4)
  assert.ok(stripped.split('\n')[2].includes('const x = 1'))
})

// —— 启发式一条（advisory，2026-09-07）——
// 它抓的是 forbidden 正则抓不到的那半边：换个符号名重写一份框架已有的能力。
// 三件要证明的事：文件名命中会叫、导出符号命中会叫、豁免登记会闭嘴。
test('能力词启发式：文件名与导出符号命中都会提醒', () => {
  const files = new Map([
    ['electron/foo/sessionSnapshotStore.ts', 'export const x = 1\n'],
    ['electron/foo/queue.ts', 'export function createRetryQueue() {}\n'],
    ['electron/foo/unrelated.ts', 'export function renderThumbnail() {}\n'],
  ])
  const notices = advisoryCapabilityHits({ files, watchWords: ['session', 'retry'] })
  assert.deepEqual(notices.map((notice) => `${notice.file}:${notice.kind}:${notice.word}`), [
    'electron/foo/sessionSnapshotStore.ts:文件名:session',
    'electron/foo/queue.ts:导出符号:retry',
  ])
})

test('能力词启发式：豁免登记会闭嘴，注释里的同名词不算', () => {
  const files = new Map([
    ['electron/foo/sessionSnapshotStore.ts', 'export const x = 1\n'],
    ['electron/foo/note.ts', '// export function createSessionThing() {}\nexport const y = 2\n'],
  ])
  const exemptions = new Set(['electron/foo/sessionSnapshotStore.ts'])
  assert.deepEqual(advisoryCapabilityHits({ files, watchWords: ['session'], exemptions }), [])
})

test('能力词启发式：词表为空时一句话都不说（不许靠空词表假装在守）', () => {
  const files = new Map([['electron/foo/sessionStore.ts', 'export const x = 1\n']])
  assert.deepEqual(advisoryCapabilityHits({ files, watchWords: [] }), [])
})

// —— 第二份必交物：参考实现逐层对照（R29，2026-09-07）——
// 四件必须证明的事：**缺字段会红、文档指不到会红、文档缺层缺列会红、债到期会红**；
// 外加一件必须证明「不会红」的事：版本落后只出 warning（advisory 若也算红，就没人敢升依赖了）。

const conformanceRegistry = {
  capabilityInventory: { packages: ['@demo/sdk', '@other/ui'] },
  frameworks: [{ id: 'demo', packages: ['@demo/sdk'], fourColumnTable: 'docs/plan/demo.md', capabilities: [] }],
}

const goodDoc = ['## 参考实现逐层对照', ...REFERENCE_CONFORMANCE_LAYERS,
  '它怎么做', '我们怎么做', '判定', '若没想到补在哪个阶段前'].join('\n')

const runConformance = (registry, options = {}) => evaluateReferenceConformance({
  registry,
  today: options.today ?? '2026-09-07',
  docExists: options.docExists ?? (() => true),
  readDoc: options.readDoc ?? (() => goodDoc),
  installedVersions: options.installedVersions ?? {},
})

test('缺字段：登记框架没有 referenceConformance、在用的包没登记 → 都红', () => {
  const { errors } = runConformance(conformanceRegistry)
  assert.ok(errors.some((error) => error.includes('demo: 缺 referenceConformance')))
  assert.ok(errors.some((error) => error.includes('@other/ui') && error.includes('既没有框架登记')))
  // pi 那种「框架自己的包」由框架条目覆盖，不该再被要求单独登记一遍
  assert.ok(!errors.some((error) => error.startsWith('@demo/sdk:')))
})

test('登记成债：绑了 doc/why/未过期的 due → 绿；到期未交 → 红并点名落点', () => {
  const owed = { id: 'demo', doc: 'docs/research/demo-conformance.md', due: '2026-12-31', why: '正在写' }
  const other = { id: '@other/ui', doc: 'docs/research/ui.md', due: '2026-12-31', why: '排在后面' }
  const registry = { ...conformanceRegistry, referenceConformanceDebt: [owed, other] }
  assert.deepEqual(runConformance(registry).errors, [])

  const expired = runConformance({ ...registry, referenceConformanceDebt: [{ ...owed, due: '2026-09-01' }, other] })
  assert.ok(expired.errors.some((error) => error.includes('已于 2026-09-01 到期仍未交')
    && error.includes('docs/research/demo-conformance.md')))

  const noDue = runConformance({ ...registry, referenceConformanceDebt: [{ id: 'demo', doc: 'd.md', why: 'x' }, other] })
  assert.ok(noDue.errors.some((error) => error.includes('due 必须是 YYYY-MM-DD')))
})

test('参考实现对照的债 14 天内到期：进 dueSoon 不进 errors，也不混进「上游对齐」的 warnings（12-15 那笔 xyflow 在 12-01 就该出声）', () => {
  const owed = { id: 'demo', doc: 'docs/research/demo-conformance.md', due: '2026-12-15', why: '正在写' }
  const other = { id: '@other/ui', doc: 'docs/research/ui.md', due: '2027-03-01', why: '排在后面' }
  const registry = { ...conformanceRegistry, referenceConformanceDebt: [owed, other] }
  const early = runConformance(registry, { today: '2026-12-01' })
  assert.deepEqual(early.errors, [])
  assert.deepEqual(early.warnings, [])
  assert.equal(early.dueSoon.length, 1)
  assert.ok(early.dueSoon[0].includes('demo') && early.dueSoon[0].includes('docs/research/demo-conformance.md'))
  const late = runConformance(registry, { today: '2026-12-16' })
  assert.ok(late.errors.some((error) => error.includes('已于 2026-12-15 到期仍未交')))
  assert.deepEqual(late.dueSoon, [])
})

test('文档路径不存在 → 红（指不到的文档等于没写）', () => {
  const registry = { ...conformanceRegistry, frameworks: [{
    ...conformanceRegistry.frameworks[0],
    referenceConformance: { doc: 'docs/research/gone.md', verifiedAt: '2026-09-07', upstreamVersion: '1.0.0' },
  }], referenceConformanceDebt: [{ id: '@other/ui', doc: 'x.md', due: '2026-12-31', why: 'x' }] }
  const { errors } = runConformance(registry, { docExists: () => false })
  assert.ok(errors.some((error) => error.includes('docs/research/gone.md 不存在')))
})

test('文档缺层或缺列 → 红；裁剪只能从九层里选，自造一层也红', () => {
  const base = { doc: 'docs/research/demo.md', verifiedAt: '2026-09-07', upstreamVersion: '1.0.0' }
  const debt = [{ id: '@other/ui', doc: 'x.md', due: '2026-12-31', why: 'x' }]
  const withConformance = (referenceConformance) => ({
    ...conformanceRegistry,
    frameworks: [{ ...conformanceRegistry.frameworks[0], referenceConformance }],
    referenceConformanceDebt: debt,
  })

  const thin = runConformance(withConformance(base), { readDoc: () => '## 参考实现逐层对照\n工具\n它怎么做\n我们怎么做\n' })
  assert.ok(thin.errors.some((error) => error.includes('缺「安全」这一层')))
  assert.ok(thin.errors.some((error) => error.includes('缺「判定」这一列')))

  // 裁剪：只声明两层，文档只要覆盖这两层就绿——不是每个框架都有全部九层
  const tailored = runConformance(withConformance({ ...base, layers: ['工具', '安全'] }), {
    readDoc: () => '## 参考实现逐层对照\n工具\n安全\n它怎么做\n我们怎么做\n判定\n若没想到补在哪个阶段前\n',
  })
  assert.deepEqual(tailored.errors, [])

  const invented = runConformance(withConformance({ ...base, layers: ['随便一层'] }))
  assert.ok(invented.errors.some((error) => error.includes('不在九层之内')))
})

test('两边同时登记 → 红（不许既欠着债又声称已交）', () => {
  const registry = {
    ...conformanceRegistry,
    frameworks: [{ ...conformanceRegistry.frameworks[0], referenceConformance: {
      doc: 'docs/research/demo.md', verifiedAt: '2026-09-07', upstreamVersion: '1.0.0',
    } }],
    referenceConformanceDebt: [
      { id: 'demo', doc: 'docs/research/demo.md', due: '2026-12-31', why: 'x' },
      { id: '@other/ui', doc: 'x.md', due: '2026-12-31', why: 'x' },
    ],
  }
  assert.ok(runConformance(registry).errors.some((error) => error.includes('既登记成债又声称已交')))
})

test('债只能欠在真实存在的东西上；清掉的债留在表里也红（棘轮只减不增）', () => {
  const registry = { ...conformanceRegistry, referenceConformanceDebt: [
    { id: 'demo', doc: 'd.md', due: '2026-12-31', why: 'x' },
    { id: '@other/ui', doc: 'x.md', due: '2026-12-31', why: 'x' },
    { id: '@gone/pkg', doc: 'g.md', due: '2026-12-31', why: 'x' },
  ] }
  assert.ok(runConformance(registry).errors.some((error) => error.includes('@gone/pkg')
    && error.includes('既不是登记框架也不是 capabilityInventory 里的包')))
})

test('版本落后只出 warning，不进 errors —— advisory 若也算红，就没人敢升依赖了', () => {
  const registry = {
    ...conformanceRegistry,
    frameworks: [{ ...conformanceRegistry.frameworks[0], referenceConformance: {
      doc: 'docs/research/demo.md', verifiedAt: '2026-09-07', upstreamVersion: '0.84.3',
    } }],
    referenceConformanceDebt: [{ id: '@other/ui', doc: 'x.md', due: '2026-12-31', why: 'x' }],
  }
  const { errors, warnings } = runConformance(registry, { installedVersions: { '@demo/sdk': '0.85.1' } })
  assert.deepEqual(errors, [])
  assert.equal(warnings.length, 1)
  assert.ok(warnings[0].includes('0.84.3') && warnings[0].includes('0.85.1'))

  const level = runConformance(registry, { installedVersions: { '@demo/sdk': '0.84.3' } })
  assert.deepEqual(level.warnings, [])
})

test('版本比较：只按数字段比大小，比不动就当没落后（宁可漏报也不误报）', () => {
  assert.equal(isVersionBehind('0.84.3', '0.85.1'), true)
  assert.equal(isVersionBehind('1.2.3', '1.2.10'), true)
  assert.equal(isVersionBehind('12.11.5', '12.11.5'), false)
  assert.equal(isVersionBehind('2.0.0', '1.9.9'), false)
  assert.equal(isVersionBehind('7.17.8', '7.18.0-beta.1'), true)
  assert.equal(isVersionBehind('next', '1.0.0'), false)
  assert.equal(isVersionBehind('1.0.0', undefined), false)
})

test('legacy envelope comparisons are readers; declarations remain forbidden', () => {
  const real = JSON.parse(fs.readFileSync(new URL('../docs/engineering/framework-boundaries.json', import.meta.url), 'utf8'))
  const file = 'electron/agentLane/fixture.ts'
  for (const source of ["if (raw.format !== 'nomi.pi-work-context') return;", 'raw.format === "nomi.pi-work-context"']) {
    const hits = scanSources(new Map([[file, source]]), real)
    assert.equal([...hits.keys()].filter(key => key.includes('/private-session-snapshot-envelope::')).length, 0)
  }
  for (const source of ["return { format: 'nomi.pi-work-context' }", "const FORMAT = 'nomi.pi-work-context'", "format: z.literal('nomi.pi-work-context')"]) {
    const hits = scanSources(new Map([[file, source]]), real)
    assert.equal(evaluate({ hits, baseline: { debt: [] }, today: '2026-09-08' }).errors.length, 1)
  }
})

// 四次滚日的最小登记形状。真实提交、路径与覆盖数字另由 replay-dated-debts.mjs 从 Git 重算。
const boundary = 'check-framework-boundary.mjs'
const surface = 'check-framework-surface.mjs'
const canvas = 'app/canvas/'
const draft = canvas + 'canvasDragDraft.ts'

function fixture(t, { reference, fields = {}, baseline = false } = {}) {
  const root = makeTempDir('dated-debt-cli-')
  t.after(() => cleanupTestTemp(root))
  const write = (file, data) => {
    const target = path.join(root, file)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, typeof data === 'string' ? data : JSON.stringify(data))
  }
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
  git('init', '-q', '-b', 'main')
  git('config', 'user.email', 'gate@example.org')
  git('config', 'user.name', 'gate')
  git('config', 'commit.gpgsign', 'false')
  write('.gitignore', 'node_modules/\n')
  write(draft, 'privateWrite()')
  write('app/agent/index.ts', 'export {}')
  const id = 'xyflow-react'
  const registry = {
    frameworks: [{
      id, packages: ['demo'], fourColumnTable: 'docs/demo.md',
      capabilities: [{ id: 'store', provides: 'SDK', evidence: 'demo', scope: [canvas],
        forbidden: [{ id: 'write', pattern: baseline ? 'privateWrite' : 'otherWrite', why: 'SDK' }] }],
      surface: { scope: [canvas], sources: [{ package: 'demo', dtsPath: 'demo.d.ts', types: [{
        name: 'ReactFlowProps', declaredIn: ['demo.d.ts'], why: 'props', anchors: [{ kind: 'jsxElement', name: 'ReactFlow' }],
        fields: Object.fromEntries(Object.entries(fields).map(([key, due]) => [key, { verdict: 'debt', owner: 'canvas', why: 'pending', due }])),
      }] }] },
    }],
    referenceConformanceDebt: [{ id, doc: 'docs/ref.md', due: reference?.id === id ? reference.due : '2030-01-01', why: 'pending' }],
  }
  if (reference && reference.id !== id) {
    const [framework] = registry.frameworks
    registry.frameworks.push({ ...framework, id: reference.id, packages: [reference.id], surface: undefined,
      capabilities: [{ ...framework.capabilities[0], scope: ['app/agent/'] }] })
    registry.referenceConformanceDebt.push({ ...reference, doc: 'docs/pi.md', why: 'pending' })
  }
  write('demo.d.ts', 'export interface ReactFlowProps { ' + Object.keys(fields).map((name) => name + '?: string').join('; ') + ' }')
  write(FRAMEWORK_REGISTRY_FILE, registry)
  write(FRAMEWORK_BASELINE_FILE, { debt: baseline
    ? [{ identity: id + '/store/write::' + draft, hits: 1, due: '2026-12-07', plan: 'docs/plan.md' }] : [] })
  // 仅复制门岗和直接依赖，运行未改写的 CLI，临时库与真实登记隔离。
  for (const file of [boundary, surface, 'framework-boundary-lib.mjs', 'framework-surface-lib.mjs',
    'framework-surface-extract.mjs', 'framework-registry-scopes.mjs', 'concept-registry-lib.mjs',
    'lib/datedDebts.mjs', 'lib/entryDirectory.mjs', 'lib/gitPaths.mjs']) {
    write('scripts/' + file, fs.readFileSync(new URL(file, import.meta.url), 'utf8'))
  }
  fs.symlinkSync(fileURLToPath(new URL('../node_modules', import.meta.url)), path.join(root, 'node_modules'), 'junction')
  git('add', '-A')
  git('commit', '-qm', 'base')
  const base = git('rev-parse', 'HEAD')
  git('update-ref', 'refs/remotes/origin/main', base)
  git('switch', '-qc', 'feat/topic')
  write('docs/无关 改动.md', 'unrelated')
  git('add', 'docs')
  git('commit', '-qm', 'topic')
  const head = git('rev-parse', 'HEAD')
  const pr = { GITHUB_EVENT_NAME: 'pull_request', GITHUB_REF: 'refs/pull/3/merge', ROOT_CAUSE_BASE_REF: base, GITHUB_SHA: head }
  function check(gate, today, env, status, pattern) {
    const result = spawnSync(process.execPath, [path.join(root, 'scripts', gate)], {
      cwd: root, encoding: 'utf8', env: { PATH: process.env.PATH, DATED_DEBT_TODAY: today, ...env },
    })
    const output = result.stdout + result.stderr
    assert.equal(result.status, status, output)
    assert.match(output, pattern)
    return output
  }
  return { git, write, check, pr, base, root }
}

const warning = /⚠️ \[已过期\].*未触及.*不阻断/
const expired = /已于 .* 到期/
const dec = '2026-12-15'
for (const [today, snapshot, gates] of [
  ['2026-09-15', { reference: { id: 'pi', due: '2026-09-14' }, fields: { colorMode: '2026-09-14', ariaLabelConfig: '2026-09-14' } }, [[boundary, 1], [surface, 2]]],
  ['2026-09-22', { fields: { onError: '2026-09-21', colorMode: '2026-09-22', ariaLabelConfig: '2026-09-22' } }, [[surface, 1]]],
  ['2026-12-09', { baseline: true }, [[boundary, 1]]],
  ['2026-12-16', { reference: { id: 'xyflow-react', due: dec }, fields: { onError: dec, forceColorMode: dec, ariaLabelConfig: dec } }, [[boundary, 1], [surface, 3]]],
]) {
  test(today + ' 滚日：无关 PR 逐笔警告，触及归属或方案硬红', (t) => {
    const { check, pr, write, root } = fixture(t, snapshot)
    for (const [gate, count] of gates) {
      const output = check(gate, today, pr, 0, warning)
      assert.equal(output.split('\n').filter((line) => warning.test(line)).length, count)
      assert.doesNotMatch(output, /在册且未过期/)
      if (today === '2026-09-22') assert.match(output, /ariaLabelConfig：今天/)
    }
    const file = path.join(root, snapshot.baseline ? FRAMEWORK_BASELINE_FILE : FRAMEWORK_REGISTRY_FILE)
    const original = fs.readFileSync(file)
    fs.appendFileSync(file, '\n')
    for (const [gate] of gates) check(gate, today, pr, 1, /触及 .*\.json/)
    fs.writeFileSync(file, original)
    write(snapshot.baseline ? 'docs/plan.md' : 'app/canvas/改动.ts', 'export {}')
    if (snapshot.reference?.id === 'pi') {
      check(boundary, today, pr, 0, warning)
      write('app/agent/改动.ts', 'export {}')
    }
    for (const [gate] of gates) check(gate, today, pr, 1, expired)
  })
}

test('自研债：PR / 队列 / 本地的提交及工作区路径、严格事件、坏基线与 HEAD', (t) => {
  const { check, pr, base, git, write } = fixture(t, { baseline: true })
  const run = (env, status = 1) => check(boundary, '2026-12-08', env, status, status ? expired : warning)
  run({}, 0)
  run({ NOMI_GIT_HOOK_DISPATCH: 'pre-push' }, 0)
  run({ ...pr, GITHUB_EVENT_NAME: 'merge_group', GITHUB_REF: 'refs/heads/gh-readonly-queue/main/pr-3' }, 0)
  for (const event of ['push', 'schedule', 'workflow_dispatch', 'other']) run({ ...pr, GITHUB_EVENT_NAME: event })
  run({ CI: 'true' })
  run({ ...pr, GITHUB_REF: 'refs/heads/main' })
  run({ ...pr, ROOT_CAUSE_BASE_REF: 'bad-ref' })
  run({ ...pr, ROOT_CAUSE_BASE_REF: '' })
  run({ ...pr, GITHUB_SHA: base })
  git('switch', '--detach', '-q')
  run({})
  run(pr, 0)
  git('switch', '-q', 'main')
  run({})
  git('switch', '-q', 'feat/topic')
  write(draft, 'privateWrite() // staged')
  git('add', draft)
  write(draft, 'privateWrite()')
  run({})
  git('commit', '-qm', 'related')
  run({})
  write(draft, 'privateWrite() // staged')
  git('update-ref', 'refs/remotes/origin/main', 'HEAD')
  git('mv', draft, 'app/canvas/renamed.ts')
  assert.match(run({}), /触及 app\/canvas\/canvasDragDraft\.ts/)
})
