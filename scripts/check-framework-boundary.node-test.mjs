// 框架边界门岗自测（R29）。三件必须证明的事：**命中会红、不命中会绿、过期只警告**。
//
// 为什么喂假仓库而不是扫真代码：门岗自己的测试如果只跑真实存量，它证明的是「今天长这样」，
// 证明不了「明天新增一条会不会被拦」——而后者才是这道门岗存在的全部理由（R17：加规则先验它会红）。
import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import path from 'node:path'
import { makeTempDir } from './_test-temp.mjs'
import { evaluateSurface, normalizeValue, validateSurfaceRegistry } from './framework-surface-lib.mjs'
import { declaredFields, scanAssignments } from './framework-surface-extract.mjs'
import {
  REFERENCE_CONFORMANCE_LAYERS,
  advisoryCapabilityHits,
  countRuleHitsByFile,
  evaluate,
  evaluateCapacity,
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

test('已登记的债：未到期 → 绿；到期未清 → 黄，并点名收敛方案', () => {
  const hits = scanSources(new Map([['app/runtime/session.ts', 'writeOwnSessionFile(path)\n']]), registry)
  assert.deepEqual(evaluate({ hits, baseline: { debt: [debtEntry] }, today: '2026-09-07' }), { errors: [], dueSoon: [] })

  const expired = evaluate({ hits, baseline: { debt: [{ ...debtEntry, due: '2026-09-01' }] }, today: '2026-09-07' })
  assert.deepEqual(expired.errors, [])
  assert.equal(expired.dueSoon.length, 1)
  assert.match(expired.dueSoon[0], /\[已过期\] 自研债 .*已于 2026-09-01 到期.*过了 6 天.*docs\/plan\/demo.md.*framework-boundary-baseline.json/)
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
// 四件必须证明的事：**缺字段会红、文档指不到会红、文档缺层缺列会红、债过期会警告**；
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

test('登记成债：绑了 doc/why/未过期的 due → 绿；到期未交 → 黄并点名落点', () => {
  const owed = { id: 'demo', doc: 'docs/research/demo-conformance.md', due: '2026-12-31', why: '正在写' }
  const other = { id: '@other/ui', doc: 'docs/research/ui.md', due: '2026-12-31', why: '排在后面' }
  const registry = { ...conformanceRegistry, referenceConformanceDebt: [owed, other] }
  assert.deepEqual(runConformance(registry).errors, [])

  const expired = runConformance({ ...registry, referenceConformanceDebt: [{ ...owed, due: '2026-09-01' }, other] })
  assert.deepEqual(expired.errors, [])
  assert.match(expired.dueSoon[0], /\[已过期\] 参考实现对照 demo：已于 2026-09-01 到期.*docs\/research\/demo-conformance.md/)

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
  assert.deepEqual(late.errors, [])
  assert.match(late.dueSoon[0], /\[已过期\].*demo.*2026-12-15/)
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

test('allow 逐项校验文件、次数、理由和可选函数范围', () => {
  const sample = structuredClone(registry)
  const rule = sample.frameworks[0].capabilities[0].forbidden[0]
  const entry = { file: 'app/runtime/session.ts', maxHits: 1, why: '只读预览' }
  for (const allow of [null, {}, [], [null], [{ ...entry, file: ' ' }], [{ ...entry, maxHits: 0 }],
    [{ ...entry, maxHits: 1.5 }], [{ ...entry, why: '' }], [{ ...entry, withinFunctions: 'preview' }],
    [{ ...entry, withinFunctions: [] }], [{ ...entry, withinFunctions: ['preview', ' '] }]]) {
    rule.allow = allow
    assert.ok(validateRegistry(sample).some(error => error.includes('allow')), JSON.stringify(allow))
  }
  rule.allow = [entry]
  assert.deepEqual(validateRegistry(sample), [])
  const hits = scanSources(new Map([[entry.file, 'writeOwnSessionFile(a)\nwriteOwnSessionFile(b)']]), sample)
  assert.equal(hits.get(identity).line, 2)
})

const real = JSON.parse(fs.readFileSync(new URL('../docs/engineering/framework-boundaries.json', import.meta.url), 'utf8'))
const sessionFile = 'electron/agentLane/laneSession.mts'
const memoryCall = '  SessionManager.inMemory(cwd)'
const readonlyPair = [
  'async function openReadonlyV4InMemory() {', memoryCall, '}',
  'async function createInMemorySession() {', memoryCall, '}',
]

function checkSessionCalls(file, lines) {
  const hits = scanSources(new Map([[file, lines.join('\n')]]), real)
  const { errors } = evaluate({ hits, baseline: { debt: [] }, today: '2026-12-17' })
  return { hits, errors }
}

test('允许消费会话的文件也不能自行放弃持久化', () => {
  for (const file of ['electron/agentLane/laneWorkspace.mts', 'electron/agentLane/laneHost.mts']) {
    const { errors } = checkSessionCalls(file, readonlyPair)
    assert.equal(errors.length, 1)
    assert.match(errors[0], /pi\/session-persistence\/opt-out-of-session-store/)
  }
})

test('未超总次数也拦截可写路径和只读函数外的调用', () => {
  const { errors, hits } = checkSessionCalls(sessionFile, [
    'async function createNewSession() {', memoryCall, '}', ...readonlyPair.slice(0, 3),
  ])
  assert.equal(errors.length, 1)
  assert.match(errors[0], /laneSession\.mts:2 命中 pi\/session-persistence\/opt-out-of-session-store/)
  assert.equal([...hits.values()][0].hits, 1)
  assert.equal(checkSessionCalls(sessionFile, [...readonlyPair.slice(0, 3), memoryCall]).errors.length, 1)
})

test('只读函数共用文件上限，第三次调用才报红', () => {
  const { errors, hits } = checkSessionCalls(sessionFile, [
    'async function openReadonlyV4InMemory() {', memoryCall, memoryCall, memoryCall, '}',
  ])
  assert.equal(errors.length, 1)
  assert.match(errors[0], /laneSession\.mts:4 命中 pi\/session-persistence\/opt-out-of-session-store/)
  assert.equal([...hits.values()][0].hits, 1)
})

test('两个只读投影各调用一次，无需登记基线债', () => {
  const { errors, hits } = checkSessionCalls(sessionFile, readonlyPair)
  assert.deepEqual(errors, [])
  assert.equal(hits.size, 0)
})

test('legacy envelope comparisons are readers; declarations remain forbidden', () => {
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

const mcpCapFile = 'scripts/mcp-jsonrpc-literal-cap.json'
const mcpCap = JSON.parse(fs.readFileSync(new URL(`../${mcpCapFile}`, import.meta.url), 'utf8'))
const mcpCapacityMaps = new Map([[mcpCapFile, mcpCap]])
const mcpJsonrpcRule = real.frameworks
  .find((framework) => framework.id === 'mcp-server')
  .capabilities.find((capability) => capability.id === 'protocol-and-jsonrpc-framing')
const mcpJsonrpcPattern = mcpJsonrpcRule.forbidden.find((rule) => rule.id === 'raw-custom-jsonrpc-framing').pattern

function loadRealMcpSources() {
  const files = [...Object.keys(mcpCap.files), 'electron/capabilityCore/mcpProgress.ts']
  return new Map(files.map((file) => [file, fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')]))
}

test('mcp jsonrpc capacity negative: extra literal or raised/new cap fails the gate', () => {
  const [sampleFile, sampleCap] = Object.entries(mcpCap.files)[0]
  const withExtraInExisting = loadRealMcpSources()
  withExtraInExisting.set(
    sampleFile,
    `${withExtraInExisting.get(sampleFile)}\nsendJson(res, 403, { jsonrpc: '2.0', id: null, error: { code: -32001, message: 'extra' } })\n`,
  )
  const extraHits = scanSources(withExtraInExisting, real, { capacityMaps: mcpCapacityMaps })
  const extraEval = evaluate({ hits: extraHits, baseline: { debt: [] }, today: '2026-12-20' })
  assert.equal(extraEval.errors.length, 1)
  assert.match(extraEval.errors[0], new RegExp(`新增自研版本.*${sampleFile.split('/').pop().replace('.', '\\.')}.*raw-custom-jsonrpc-framing`))

  const withNewFile = loadRealMcpSources()
  withNewFile.set('electron/capabilityCore/mcpExtraBridge.ts', "upstream.send({ jsonrpc: '2.0', id: 1, method: 'ping' })\n")
  const newFileHits = scanSources(withNewFile, real, { capacityMaps: mcpCapacityMaps })
  const newFileEval = evaluate({ hits: newFileHits, baseline: { debt: [] }, today: '2026-12-20' })
  assert.equal(newFileEval.errors.length, 1)
  assert.match(newFileEval.errors[0], /新增自研版本.*mcpExtraBridge\.ts:1.*raw-custom-jsonrpc-framing/)

  const counts = countRuleHitsByFile(loadRealMcpSources(), mcpJsonrpcRule.scope, mcpJsonrpcPattern)
  const bumpedCap = structuredClone(mcpCap)
  bumpedCap.files[sampleFile] = sampleCap + 1
  assert.ok(evaluateCapacity({ capacityFile: mcpCapFile, capacity: bumpedCap, baseCapacity: mcpCap, fileCounts: counts })
    .some((error) => error.includes(`调大到 ${sampleCap + 1}`)))
  const loweredCounts = new Map(counts)
  loweredCounts.set(sampleFile, sampleCap - 1)
  assert.ok(evaluateCapacity({ capacityFile: mcpCapFile, capacity: mcpCap, baseCapacity: mcpCap, fileCounts: loweredCounts })
    .some((error) => error.includes(`低于上限 ${sampleCap}`)))
})

test('mcp jsonrpc capacity positive: live literals match cap plus comment-only mcpProgress.ts pass', () => {
  const sources = loadRealMcpSources()
  const hits = scanSources(sources, real, { capacityMaps: mcpCapacityMaps })
  assert.equal(hits.size, 0)
  assert.deepEqual(evaluate({ hits, baseline: { debt: [] }, today: '2026-12-20' }), { errors: [], dueSoon: [] })
  const counts = countRuleHitsByFile(sources, mcpJsonrpcRule.scope, mcpJsonrpcPattern)
  const expectedTotal = Object.values(mcpCap.files).reduce((sum, count) => sum + count, 0)
  assert.equal([...counts.values()].reduce((sum, count) => sum + count, 0), expectedTotal)
  assert.equal(counts.has('electron/capabilityCore/mcpProgress.ts'), false)
  assert.deepEqual(evaluateCapacity({ capacityFile: mcpCapFile, capacity: mcpCap, baseCapacity: mcpCap, fileCounts: counts }), [])
})


// ─── Merged from check-framework-surface.node-test.mjs ────────────────────────
const SURFACE_TODAY = '2026-09-07'

function surfaceRegistryWith(fields, overrides = {}) {
  return {
    frameworks: [{
      id: 'fake', packages: ['fake-sdk'], fourColumnTable: 'docs/x.md',
      capabilities: [{ id: 'c', provides: 'p', evidence: 'e', scope: ['src/'], forbidden: [{ id: 'r', pattern: 'x', why: 'w' }] }],
      surface: {
        scope: ['src/'],
        sources: [{
          package: 'fake-sdk', dtsPath: 'node_modules/fake-sdk/index.d.ts',
          types: [{
            name: 'Options', why: '为什么要逐字段裁',
            anchors: [{ kind: 'callArgument', name: 'create' }],
            fields, ...overrides,
          }],
        }],
      },
    }],
  }
}

const runSurface = (fields, { declaredNames = Object.keys(fields), sites = {}, overrides, today = SURFACE_TODAY } = {}) => evaluateSurface({
  registry: surfaceRegistryWith(fields, overrides),
  declared: new Map([['fake/Options', declaredNames]]),
  assignments: new Map(Object.entries(sites).map(([field, list]) => [`fake/Options::${field}`, list])),
  today,
})

const literal = (text) => [{ file: 'src/a.ts', line: 3, literal: true, text }]
const dynamic = (text) => [{ file: 'src/a.ts', line: 4, literal: false, text }]

test('登记表校验：五种裁决之外的一律拒绝，理由/到期日缺一不可', () => {
  assert.match(validateSurfaceRegistry(surfaceRegistryWith({ a: { verdict: 'maybe' } })).join('\n'), /verdict 必须是/)
  assert.match(validateSurfaceRegistry(surfaceRegistryWith({ a: { verdict: 'derived' } })).join('\n'), /derived 必须写 at/)
  assert.match(validateSurfaceRegistry(surfaceRegistryWith({ a: { verdict: 'constant', value: 1 } })).join('\n'), /必须写 reason/)
  assert.match(validateSurfaceRegistry(surfaceRegistryWith({ a: { verdict: 'unused' } })).join('\n'), /必须写 why/)
  assert.match(
    validateSurfaceRegistry(surfaceRegistryWith({ a: { verdict: 'upstream-default', why: 'w' } })).join('\n'),
    /必须写 default/,
  )
  assert.match(
    validateSurfaceRegistry(surfaceRegistryWith({ a: { verdict: 'debt', owner: 'o', why: 'w', due: '下周' } })).join('\n'),
    /due（YYYY-MM-DD）/,
  )
  assert.equal(validateSurfaceRegistry(surfaceRegistryWith({ a: { verdict: 'unused', why: '不用' } })).length, 0)
})

test('constant 的理由不许是偏好（R29：偏好不是理由）', () => {
  const errors = validateSurfaceRegistry(surfaceRegistryWith({
    a: { verdict: 'constant', value: 1, reason: '这样写更简单' },
  }))
  assert.match(errors.join('\n'), /偏好套话/)
})

test('红①：上游有这个字段、登记表里没有 —— 升级加字段就会红', () => {
  const { errors } = runSurface({ a: { verdict: 'unused', why: '不用' } }, { declaredNames: ['a', 'brandNew'] })
  assert.match(errors.join('\n'), /brandNew: 上游有这个字段，登记表里没有它的裁决/)
})

test('红②：登记 derived、代码里却是字面量 —— 这就是 executionMode 那条', () => {
  const { errors } = runSurface(
    { a: { verdict: 'derived', at: 'src/a.ts:3' } },
    { sites: { a: literal("'sequential'") } },
  )
  assert.match(errors.join('\n'), /登记为 derived，代码里却是\*\*写死的字面量\*\*/)
})

test('红②之二：登记 derived、锚点里根本没人赋值', () => {
  const { errors } = runSurface({ a: { verdict: 'derived', at: 'src/a.ts:3' } })
  assert.match(errors.join('\n'), /找不到任何赋值/)
})

test('红③：登记有、.d.ts 已无 —— 陈旧登记', () => {
  const { errors } = runSurface({ gone: { verdict: 'unused', why: '不用' } }, { declaredNames: [] })
  assert.match(errors.join('\n'), /已经没有这个字段/)
})

test('黄：debt 过期保留主人和日期', () => {
  const fields = { a: { verdict: 'debt', due: '2026-09-01', owner: '阶段 3a', why: '还没裁' } }
  const result = runSurface(fields)
  assert.deepEqual(result.errors, [])
  assert.deepEqual(result.warnings, [])
  assert.match(result.dueSoon[0], /\[已过期\] 接触面字段 fake\/Options.a：已于 2026-09-01 到期.*阶段 3a.*framework-boundaries.json/)
  assert.match(runSurface({ a: { ...fields.a, due: '2026-02-30' } }).errors.join('\n'), /YYYY-MM-DD/)
})

test('黄：debt 未到期只出 warning，不阻断', () => {
  const { errors, warnings, dueSoon } = runSurface({ a: { verdict: 'debt', due: '2026-12-01', owner: '阶段 3a', why: '还没裁' } })
  assert.deepEqual(errors, [])
  assert.match(warnings.join('\n'), /待裁/)
  assert.deepEqual(dueSoon, [])
})

test('黄：debt 14 天内到期进 dueSoon（不判红，也不再混在常年的「待裁」里）——12-15 的 onError 那格在 12-01 就该出声', () => {
  const fields = { onError: { verdict: 'debt', due: '2026-12-15', owner: '阶段 · 画布可观测性', why: '还没裁' } }
  const early = runSurface(fields, { today: '2026-12-01' })
  assert.deepEqual(early.errors, [])
  assert.deepEqual(early.warnings, [])
  assert.equal(early.dueSoon.length, 1)
  assert.match(early.dueSoon[0], /onError：14 天后（2026-12-15）到期/)
  assert.match(runSurface(fields, { today: '2026-12-16' }).dueSoon.join('\n'), /已于 2026-12-15 到期/)
})

test('红⑤：constant 的值和代码对不上（登记漂移）；对得上就绿', () => {
  const drift = runSurface({ a: { verdict: 'constant', value: 'true', reason: '领域约束：必须恒真' } }, { sites: { a: literal('false') } })
  assert.match(drift.errors.join('\n'), /登记漂移/)
  const same = runSurface({ a: { verdict: 'constant', value: 'true', reason: '领域约束：必须恒真' } }, { sites: { a: literal('true') } })
  assert.deepEqual(same.errors, [])
})

test('红⑥：登记 unused / upstream-default，代码里其实在赋值', () => {
  const unused = runSurface({ a: { verdict: 'unused', why: '不用' } }, { sites: { a: dynamic('value') } })
  assert.match(unused.errors.join('\n'), /代码里却在赋值/)
  const upstream = runSurface(
    { a: { verdict: 'upstream-default', default: 'true', why: '用默认' } },
    { sites: { a: literal('false') } },
  )
  assert.match(upstream.errors.join('\n'), /代码里却在赋值/)
})

test('红⑦之二：debt 其实已经还了 —— 债还了要销账（棘轮只减不增）', () => {
  const { errors } = runSurface(
    { a: { verdict: 'debt', due: '2026-12-01', owner: '阶段 3a', why: '还没裁' } },
    { sites: { a: dynamic('config.a ?? false') } },
  )
  assert.match(errors.join('\n'), /这条债已经还了/)
})

test('红⑦：constant 其实是随输入变的 —— 裁决落后于代码', () => {
  const { errors } = runSurface(
    { a: { verdict: 'constant', value: 'true', reason: '领域约束：必须恒真' } },
    { sites: { a: dynamic('flag') } },
  )
  assert.match(errors.join('\n'), /其实是随输入变的/)
})

test('无锚点类型（只消费不构造）：constant 一律拒绝，derived 靠「at 文件里有没有这个名字」兜底', () => {
  const noAnchor = { anchors: [] }
  assert.match(
    validateSurfaceRegistry(surfaceRegistryWith({ a: { verdict: 'constant', value: 1, reason: '领域约束：X' } }, noAnchor)).join('\n'),
    /没有锚点就核不了/,
  )
  const stale = evaluateSurface({
    registry: surfaceRegistryWith({ before_tool: { verdict: 'derived', at: 'src/host.ts:9' } }, noAnchor),
    declared: new Map([['fake/Options', ['before_tool']]]),
    assignments: new Map(), today: SURFACE_TODAY,
    fileExists: () => true, readFile: () => 'export const nothing = 1',
  })
  assert.match(stale.errors.join('\n'), /那个文件里根本没有「before_tool」/)
})

test('抽不出字段就红（抽空了却放行 = 门岗静默失效）', () => {
  const { errors } = evaluateSurface({
    registry: surfaceRegistryWith({ a: { verdict: 'unused', why: '不用' } }),
    declared: new Map(), assignments: new Map(), today: SURFACE_TODAY,
  })
  assert.match(errors.join('\n'), /抽不出任何字段/)
})

test('值比对只归一空白与引号', () => {
  assert.equal(normalizeValue('{ a: 1 }'), normalizeValue('{a:1}'))
  assert.equal(normalizeValue('"Shift"'), normalizeValue("'Shift'"))
})

// ─── 抽取器：假 .d.ts + 假源码 ────────────────────────────────────────────────

function surfaceFixture() {
  const root = makeTempDir('framework-surface-')
  fs.mkdirSync(path.join(root, 'node_modules/fake-sdk'), { recursive: true })
  fs.writeFileSync(path.join(root, 'node_modules/fake-sdk/index.d.ts'), `
export interface Base { name: string; description: string }
export type Options = Omit<Base, "description"> & {
  mode?: "a" | "b";
  hooks?: { before?: () => { block?: { reason: string } } };
};
export declare function create(options: Options): void;
`)
  fs.mkdirSync(path.join(root, 'src'), { recursive: true })
  return root
}

test('抽取：交叉类型 + Omit + 基接口的字段一个都不许漏', () => {
  const root = surfaceFixture()
  const fields = declaredFields({
    repoRoot: root,
    source: { package: 'fake-sdk', dtsPath: 'node_modules/fake-sdk/index.d.ts' },
    type: { name: 'Options' },
  })
  // `name` 来自基接口 Base，`description` 被 Omit 掉——正则抓 interface 的写法会把这两件事都搞错。
  assert.deepEqual(fields.sort(), ['hooks', 'mode', 'name'])
})

test('抽取：expand 下钻到钩子的返回形状', () => {
  const root = surfaceFixture()
  const fields = declaredFields({
    repoRoot: root,
    source: { package: 'fake-sdk', dtsPath: 'node_modules/fake-sdk/index.d.ts' },
    type: { name: 'Options', expand: ['hooks', 'hooks.before'] },
  })
  assert.ok(fields.includes('hooks.before'), fields.join(','))
  assert.ok(fields.includes('hooks.before.block'), fields.join(','))
})

test('抽取：callParameter 也能当接触面（框架的入口是函数而不是类型时）', () => {
  const root = surfaceFixture()
  const fields = declaredFields({
    repoRoot: root,
    source: { package: 'fake-sdk', dtsPath: 'node_modules/fake-sdk/index.d.ts' },
    type: { name: 'create', kind: 'callParameter', parameterIndex: 0 },
  })
  assert.deepEqual(fields.sort(), ['hooks', 'mode', 'name'])
})

test('扫描：字面量与派生分得开；JSX 属性、简写、条件展开都认得', () => {
  const root = surfaceFixture()
  fs.writeFileSync(path.join(root, 'src/a.tsx'), `
const mode = 'a'
export const call = () => create({ name: label, mode: 'a', ...(flag ? { extra: 1 } : {}) })
export const view = () => <Widget fixed={false} bare live={count} text="hi" />
`)
  const options = scanAssignments({
    repoRoot: root, frameworkId: 'fake', typeName: 'Options', scope: ['src'],
    anchors: [{ kind: 'callArgument', name: 'create' }],
  })
  assert.equal(options.get('fake/Options::name')[0].literal, false)
  assert.equal(options.get('fake/Options::mode')[0].literal, true)
  // 条件展开里的字段名归得到位，否则一条真 derived 会被判成陈旧登记（假红）。
  assert.equal(options.get('fake/Options::extra')[0].literal, true)

  const jsx = scanAssignments({
    repoRoot: root, frameworkId: 'fake', typeName: 'Props', scope: ['src'],
    anchors: [{ kind: 'jsxElement', name: 'Widget' }],
  })
  assert.equal(jsx.get('fake/Props::fixed')[0].text, 'false')
  assert.equal(jsx.get('fake/Props::bare')[0].text, 'true') // 无 initializer 的属性就是常量 true
  assert.equal(jsx.get('fake/Props::live')[0].literal, false)
  assert.equal(jsx.get('fake/Props::text')[0].literal, true)
})

