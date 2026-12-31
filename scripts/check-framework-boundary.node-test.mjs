// 框架边界门岗自测（R29）。两件必须证明的事：**命中会红、不命中会绿**。
//
// 为什么喂假仓库而不是扫真代码：门岗自己的测试如果只跑真实存量，它证明的是「今天长这样」，
// 证明不了「明天新增一条会不会被拦」——而后者才是这道门岗存在的全部理由（R17：加规则先验它会红）。
import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import {
  REFERENCE_CONFORMANCE_LAYERS,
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
const debtEntry = { identity, hits: 1, plan: 'docs/plan/demo.md' }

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
  const { errors } = evaluate({ hits, baseline: { debt: [] } })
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
  assert.equal(evaluate({ hits: commented, baseline: { debt: [] } }).errors.length, 0)
})

test('已登记的债绿；没绑收敛方案就红（登记是收敛承诺，不是永久豁免）', () => {
  const hits = scanSources(new Map([['app/runtime/session.ts', 'writeOwnSessionFile(path)\n']]), registry)
  assert.deepEqual(evaluate({ hits, baseline: { debt: [debtEntry] } }).errors, [])
  const noPlan = evaluate({ hits, baseline: { debt: [{ identity, hits: 1 }] } })
  assert.ok(noPlan.errors.some((error) => error.includes('plan 必须指向收敛方案文档')))
})

test('棘轮单向：同文件命中变多要红，变少不红', () => {
  const more = scanSources(new Map([[
    'app/runtime/session.ts', 'writeOwnSessionFile(a)\nwriteOwnSessionFile(b)\n',
  ]]), registry)
  const grew = evaluate({ hits: more, baseline: { debt: [debtEntry] } })
  assert.ok(grew.errors.some((error) => error.includes('命中数从 1 涨到 2')))

  const cleared = scanSources(new Map([['app/runtime/session.ts', 'const ok = 1\n']]), registry)
  const stale = evaluate({ hits: cleared, baseline: { debt: [debtEntry] } })
  assert.deepEqual(stale.errors, [])
})

test('抹注释保持行号等高（报出来的 file:line 必须点得开）', () => {
  const stripped = stripComments('/* a\nb */\nconst x = 1\n')
  assert.equal(stripped.split('\n').length, 4)
  assert.ok(stripped.split('\n')[2].includes('const x = 1'))
})

// —— 第二份必交物：参考实现逐层对照（R29，2026-09-07）——
// 三件必须证明的事：**缺字段会红、文档指不到会红、文档缺层缺列会红**；
// 外加一件必须证明「不会红」的事：版本落后只出 warning（若也算红，就没人敢升依赖了）。

const conformanceRegistry = {
  capabilityInventory: { packages: ['@demo/sdk', '@other/ui'] },
  frameworks: [{ id: 'demo', packages: ['@demo/sdk'], fourColumnTable: 'docs/plan/demo.md', capabilities: [] }],
}

// 只留 demo 一个在用的包：测它自己那份对照写得对不对。
const withConformance = (referenceConformance) => ({
  capabilityInventory: { packages: ['@demo/sdk'] },
  frameworks: [{ ...conformanceRegistry.frameworks[0], referenceConformance }],
})

const goodDoc = ['## 参考实现逐层对照', ...REFERENCE_CONFORMANCE_LAYERS,
  '它怎么做', '我们怎么做', '判定', '若没想到补在哪个阶段前'].join('\n')

const runConformance = (registry, options = {}) => evaluateReferenceConformance({
  registry,
  docExists: options.docExists ?? (() => true),
  readDoc: options.readDoc ?? (() => goodDoc),
  installedVersions: options.installedVersions ?? {},
})

test('缺字段：登记框架没有 referenceConformance、在用的包没登记 → 都红', () => {
  const { errors } = runConformance(conformanceRegistry)
  assert.ok(errors.some((error) => error.includes('demo: 缺 referenceConformance')))
  assert.ok(errors.some((error) => error.includes('@other/ui') && error.includes('没有框架登记')))
  // pi 那种「框架自己的包」由框架条目覆盖，不该再被要求单独登记一遍
  assert.ok(!errors.some((error) => error.startsWith('@demo/sdk:')))
})

test('文档路径不存在 → 红（指不到的文档等于没写）', () => {
  const { errors } = runConformance(withConformance({ doc: 'docs/research/gone.md', verifiedAt: '2026-09-07', upstreamVersion: '1.0.0' }), { docExists: () => false })
  assert.ok(errors.some((error) => error.includes('docs/research/gone.md 不存在')))
})

test('文档缺层或缺列 → 红；裁剪只能从九层里选，自造一层也红', () => {
  const base = { doc: 'docs/research/demo.md', verifiedAt: '2026-09-07', upstreamVersion: '1.0.0' }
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

test('版本落后只出 warning，不进 errors —— 若也算红，就没人敢升依赖了', () => {
  const registry = withConformance({ doc: 'docs/research/demo.md', verifiedAt: '2026-09-07', upstreamVersion: '0.84.3' })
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
  const { errors } = evaluate({ hits, baseline: { debt: [] } })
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
    assert.equal(evaluate({ hits, baseline: { debt: [] } }).errors.length, 1)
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
  const extraEval = evaluate({ hits: extraHits, baseline: { debt: [] } })
  assert.equal(extraEval.errors.length, 1)
  assert.match(extraEval.errors[0], new RegExp(`新增自研版本.*${sampleFile.split('/').pop().replace('.', '\\.')}.*raw-custom-jsonrpc-framing`))

  const withNewFile = loadRealMcpSources()
  withNewFile.set('electron/capabilityCore/mcpExtraBridge.ts', "upstream.send({ jsonrpc: '2.0', id: 1, method: 'ping' })\n")
  const newFileHits = scanSources(withNewFile, real, { capacityMaps: mcpCapacityMaps })
  const newFileEval = evaluate({ hits: newFileHits, baseline: { debt: [] } })
  assert.equal(newFileEval.errors.length, 1)
  assert.match(newFileEval.errors[0], /新增自研版本.*mcpExtraBridge\.ts:1.*raw-custom-jsonrpc-framing/)

  const counts = countRuleHitsByFile(loadRealMcpSources(), mcpJsonrpcRule.scope, mcpJsonrpcPattern)
  const bumpedCap = structuredClone(mcpCap)
  bumpedCap.files[sampleFile] = sampleCap + 1
  assert.ok(evaluateCapacity({ capacityFile: mcpCapFile, capacity: bumpedCap, baseCapacity: mcpCap, fileCounts: counts })
    .some((error) => error.includes(`调大到 ${sampleCap + 1}`)))
  const loweredCounts = new Map(counts)
  loweredCounts.set(sampleFile, sampleCap - 1)
  assert.deepEqual(evaluateCapacity({ capacityFile: mcpCapFile, capacity: mcpCap, baseCapacity: mcpCap, fileCounts: loweredCounts }), [])
})

test('mcp jsonrpc capacity positive: live literals match cap plus comment-only mcpProgress.ts pass', () => {
  const sources = loadRealMcpSources()
  const hits = scanSources(sources, real, { capacityMaps: mcpCapacityMaps })
  assert.equal(hits.size, 0)
  assert.deepEqual(evaluate({ hits, baseline: { debt: [] } }), { errors: [] })
  const counts = countRuleHitsByFile(sources, mcpJsonrpcRule.scope, mcpJsonrpcPattern)
  const expectedTotal = Object.values(mcpCap.files).reduce((sum, count) => sum + count, 0)
  assert.equal([...counts.values()].reduce((sum, count) => sum + count, 0), expectedTotal)
  assert.equal(counts.has('electron/capabilityCore/mcpProgress.ts'), false)
  assert.deepEqual(evaluateCapacity({ capacityFile: mcpCapFile, capacity: mcpCap, baseCapacity: mcpCap, fileCounts: counts }), [])
})
