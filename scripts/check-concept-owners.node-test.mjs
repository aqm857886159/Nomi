// check:concept-owners 的正反例：每种都先造一处违规看它红，再看合规的写法是绿的。
// 花钱批准那种在 concept-owners-approval.node-test.mjs；真源码由 check-concept-owners.mjs 扫，这里只喂片段。
import assert from 'node:assert/strict'
import { ESLint } from 'eslint'
import fs from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import { registryProblems } from './check-error-registries.mjs'
import { OPEN_AS_OWNER_FILE, findFailureDecisionBypass, findIdentityComparators, findIdentityDrift, findResendOwnerBypass, findShotJobSelections } from './concept-owners-scan.mjs'
import { SCAN_LIMIT_MS } from './concept-owners-source.mjs'
import { parseCatFileBatch } from './lib/entryDirectory.mjs'

test('parseCatFileBatch 按头里的字节数切内容（多字节中文不错位），missing 记 null', () => {
  const first = Buffer.from('第一份\n')
  const buffer = Buffer.concat([
    Buffer.from(`aaaa blob ${first.length}\n`), first, Buffer.from('\n'),
    Buffer.from('HEAD:gone.ts missing\n'),
  ])
  const parsed = parseCatFileBatch(buffer, ['HEAD:a.ts', 'HEAD:gone.ts'])
  assert.equal(parsed.get('HEAD:a.ts'), '第一份\n')
  assert.equal(parsed.get('HEAD:gone.ts'), null)
})

test('身份比对探测与原门岗同一判据：点号与方括号取维度都算，委托给 owner 的函数隐身', () => {
  const files = {
    'src/a.ts': 'export function matchesX(a: any, b: any) { return a.projectId === b.projectId && a["nonce"] === b["nonce"] }',
    'src/b.ts': 'import { sameBinding } from "./owner"\nexport function sameY(a: any, b: any) { return sameBinding(a, b) }',
    'src/c.test.ts': 'export function sameZ(a: any, b: any) { return a.projectId === b.projectId && a.nonce === b.nonce }',
  }
  const found = findIdentityComparators({ files: Object.keys(files), read: (file) => files[file] })
  assert.deepEqual(found, [{ path: 'src/a.ts', symbol: 'matchesX', line: 1, dimensions: ['nonce', 'projectId'] }])
})

test('认项目身份：多一份比对、少比一样、改成委托都红，和登记的一样就绿', () => {
  const homes = { 'electron/shared/owner.ts#sameBinding': ['nonce', 'projectId'] }
  const same = 'export function sameBinding(a: any, b: any) { return a.projectId === b.projectId && a.nonce === b.nonce }'
  const drift = (files) => findIdentityDrift({ files: Object.keys(files), read: (file) => files[file], homes }).map(({ path, symbol }) => `${path}#${symbol}`)
  assert.deepEqual(drift({ 'electron/shared/owner.ts': same }), [])
  assert.deepEqual(drift({ 'electron/shared/owner.ts': same, 'src/second.ts': same }), ['src/second.ts#sameBinding'])
  assert.deepEqual(drift({ 'electron/shared/owner.ts': same.replace('a.nonce === b.nonce', 'a.processId === b.processId') }), ['electron/shared/owner.ts#sameBinding'])
  assert.deepEqual(drift({ 'electron/shared/owner.ts': "import { other } from './other'\nexport const sameBinding = (a: any, b: any) => other(a, b)" }), ['electron/shared/owner.ts#sameBinding'])
})

test('当前任务：真实旧阶段与单镜旁路、改名、内联、别名均红，专用查询不误伤', () => {
  const snippets = [
    // 原阶段 latestJob：只比创建时间、相等取后。
    'function latestJob(jobs: readonly ProductionJob[]) { return jobs.reduce((latest, job) => Date.parse(job.createdAt) >= Date.parse(latest.createdAt) ? job : latest) }',
    // 原单镜交接：整本账按 attempt 排后取第一条。
    'function settleFromRun(run: ProductionRun) { return [...run.jobs].sort((left, right) => right.attempt - left.attempt)[0] }',
    'function renamed(r: ProductionRun, shotId: string) { const ledger = r.jobs; const scoped = ledger.filter(j => j.metadata?.shotId === shotId); const ordered = scoped.sort((a,b) => b.attempt-a.attempt); return ordered.at(0) }',
    'export const inline = (r: ProductionRun) => r.jobs.at(-1)',
    'function alias(r: ProductionRun) { const { jobs: ledger } = r; const copied = [...ledger]; return copied[copied.length - 1] }',
    'function viaOwner(r: ProductionRun) { return jobsForShot(r,"s").sort((a,b) => b.attempt-a.attempt)[0] }',
    'import {jobsForShot as ofShot} from "./shared/productionShotJobs"; function imported(r: ProductionRun) { const tasks=ofShot(r,"s"); return tasks.at(-1) }',
    'import * as owner from "./shared/productionShotJobs"; const named = (r: ProductionRun) => owner.jobsForShot(r,"s").sort((a,b) => b.attempt-a.attempt)[0]',
    'function functionAlias(r: ProductionRun) { const first = jobsForShot; const second = first; return second(r,"s").at(0) }',
    'function maxJob(r: ProductionRun) { return r.jobs.reduce((a,b) => a.attempt === Math.max(a.attempt,b.attempt) ? a : b) }',
    'function destructure(r: ProductionRun) { const ordered = Array.from(r.jobs).sort((a,b) => b.attempt-a.attempt); const [current] = ordered; return current }',
    'function bracket(r: ProductionRun) { const ledger = r["jobs"]; return ledger.at(-1) }',
    'function node(r: ProductionRun, nodeId: string) { return r.jobs.find(j => j.nodeId === nodeId) }',
    'function inline(r: ProductionRun) { return r.jobs.filter(j => j.metadata?.shotId === "s").sort((a,b) => b.createdAt.localeCompare(a.createdAt))[0] }',
  ]
  for (const snippet of snippets) {
    const files = ['electron/new-home.ts']
    assert.ok(findShotJobSelections({ files, read: () => snippet }).length, snippet)
    assert.deepEqual(findShotJobSelections({ files, read: () => 'export const current = latestJobForShot(run, shotId)' }), [])
  }
  const negative = {
    'electron/productionRun/prepareProductionGenerationAuthorization.ts': 'function nextGenerationAttempt(run) { return 1 + run.jobs.filter(job => job.metadata?.shotId === shotId).reduce((latest,job) => Math.max(latest,job.attempt),0) }',
    'electron/productionRun/batchScheduleDerivation.ts': 'function jobForShot(run, shot, jobId) { return jobsForShot(run, shot.shotId).find(candidate => candidate.jobId === jobId) }',
    'electron/productionRun/productionGenerationHistory.ts': 'function findGenerationExecutionJob(run, input) { const matches = run.jobs.filter(job => job.metadata?.shotId === input.shotId && job.attempt === input.attempt); return matches.length === 1 ? matches[0] : undefined }',
    'electron/capabilityCore/safe.ts': 'function blockingReason(run) { return run.jobs.some(job => job.status === "submission_unknown") }',
    'src/workbench/production/productionRunView.ts': 'function latestJob(run: ProductionRun) { return [...run.jobs].sort((a,b) => b.updatedAt.localeCompare(a.updatedAt))[0] }',
  }
  // 精确身份查询不是「最新」；仅在其原有专用范围内允许。
  assert.deepEqual(findShotJobSelections({ files: Object.keys(negative), read: (file) => negative[file] }), [])
})

const taxonomyOwner = 'electron/shared/observability/errorTaxonomy.ts'
const taxonomyDomains = 'electron/shared/observability/errorTaxonomyDomains.ts'
const transport = 'electron/shared/surfacePortBinding.ts'

test('registry declarations are restricted by symbol and location, including private declarations', () => {
  for (const [path, text] of [
    ['electron/telemetry/telemetryEvents.ts', "export type UpdateFailureReason = 'network' | 'parse' | 'other'"],
    ['electron/new.ts', "type AnotherFailureReason = 'one' | 'two'"],
    [transport, "export const NEW_PROBLEM_CODES = ['other'] as const"],
    ['src/new.ts', "enum NewProblemCode { Unknown = 'unknown' }"],
    ['electron/shared/generationFailureWire.ts', 'const PUBLIC_ERROR_CODES = collect()'],
    ['electron/shared/generationFailureCopy.ts', 'const TOOL_ERROR_HINT: Record<string, Copy> = {}'],
    ['src/desktop/onboardingBridgeTypes.ts', 'export type { ExistingConnectionErrorCode } from "./duplicate"'],
    ['electron/telemetry/telemetryEvents.ts', "type AnotherFailureReason = 'new'"],
    ['electron/capabilityCore/verifiedCapabilityInvocationRuntime.ts', "type CapabilityInvocationErrorCode = 'copy'"],
    [transport, 'const CAPABILITY_TRANSPORT_PUBLIC_ERROR_CODES = new Set(codes)'],
    [taxonomyOwner, 'const parsed = /forbidden/.test(message)'],
    [taxonomyOwner, 'const parsed = new RegExp(pattern)'],
    [taxonomyDomains, 'const parsed = /forbidden/.test(message)'],
    [taxonomyDomains, "type NomiErrorCode = 'duplicate'"],
    [taxonomyOwner, "type BrowserCaptureErrorCode = 'duplicate'"],
    [taxonomyOwner, 'const classified = facts.providerMessage.includes("failed")'],
    [taxonomyOwner, 'const classified = raw === "permission denied"'],
  ]) assert.ok(registryProblems(path, text).length, text)
})

test('protocol definitions, structured projections and consumers stay valid', () => {
  for (const [path, text] of [
    [taxonomyOwner, 'const reason = facts.category'],
    [taxonomyDomains, "type BrowserCaptureErrorCode = DomainWireCode<'capture'>"],
    ['electron/shared/vendorFailure.ts', "export type VendorErrorCategory = 'auth' | 'unknown'"],
    ['electron/capabilityCore/verifiedCapabilityInvocationRuntime.ts',
      "type CapabilityInvocationErrorCode = Extract<CapabilityTransportPublicErrorCode, 'capability_input_invalid'>"],
    [transport, 'const CAPABILITY_TRANSPORT_PUBLIC_ERROR_CODES = [...wire, ...verification] as const'],
    ['src/consumer.ts', 'import type { BrowserCaptureErrorCode } from "./errorTaxonomy"'],
    ['electron/shared/generationFailureCopy.ts', 'const TOOL_ERROR_HINT: Record<ToolHintCode, Copy> = hints'],
  ]) assert.deepEqual(registryProblems(path, text), [], text)
})

// 按数据流认原文判断和判定写入，不按某个码、词条或对象字面量写法枚举。
test('failure-decision-bypass 拦原文改判与决定写入', () => {
  const file = 'src/workbench/exit.ts'
  const prefix = "import { decideProblem, type NomiProblemDetails } from '../shared/observability/errorTaxonomy';\n"
  const scan = (snippet) => findFailureDecisionBypass({ files: [file], read: () => prefix + snippet })
  const bad = [
    // 验收发现的三种动态码表；原表、别名和内联共用同一个原文判断判据。
    ...['TOOL_ERROR_HINT', 'renamedHints', '{ node_not_found: true }'].map((table) =>
      `function f(error: Error) { const rawMessage = error.message; const code = Object.keys(${table}).find(key => rawMessage.includes(key)); return { errorCode: code } }`),
    "function f(decision: NomiProblemDetails) { const reason = decision.raw === 'independent_probe_trigger' ? i18n.t('generationCommon.observability.error.auth.reason') : narrateFailureText(decision.reason); return { reason } }",
    "function f(decision: NomiProblemDetails) { if (decision.raw === 'independent_probe_trigger') decision.primary = 'open-model-access' }",
    "function f(decision: NomiProblemDetails) { return { vendorSide: decision.raw === 'independent_probe_trigger' ? true : decision.vendorSide } }",
    // 原文 / 判断别名、所有列明的方法、switch；词条和码可以完全不在已知词表里。
    ...['includes', 'indexOf', 'startsWith', 'endsWith', 'match', 'search'].map((method) =>
      `function f(error: Error) { const renamed = error.message; const match = renamed.${method}('new-failure'); return { primary: match ? 'retry' : 'open-model-access' } }`),
    ...['test', 'exec'].map((method) =>
      `function f(error: Error) { const renamed = String(error); return { kind: /new-failure/.${method}(renamed) ? 'auth' : 'unknown' } }`),
    ...['===', '!=='].map((op) =>
      `function f(decision: NomiProblemDetails) { const renamed = decision.raw; const match = renamed ${op} 'unlisted'; return { errorCode: match ? 'new-code' : null } }`),
    "function f(error: Error) { const renamed = error.message; switch (renamed) { case 'unlisted': return { kind: 'auth' }; default: return {} } }",
    "function f(decision: NomiProblemDetails) { let reason = narrateFailureText(decision.reason); if (decision.raw === 'unlisted') reason = 'wrong'; return { reason } }",
    // 真实旧案 cb2cced31：端口 59401 中找 401，不能在出口产生 auth。
    "function f(error: Error) { return { kind: error.message.includes('401') ? 'auth' : 'unknown' } }",
    ...['kind', 'class', 'code', 'errorCode', 'publicCode', 'primary', 'secondary', 'vendorSide'].flatMap((field) => [
      `function f(decision: NomiProblemDetails) { const alias = decision; alias['${field}'] = replacement }`,
      `function f(message: string) { const d = decideProblem({ message }); return { ...d, ${field}: replacement } }`,
    ]),
    "function f(raw: string) { const d = decideProblem({ message: raw }); return d.kind === 'unknown' ? { ...d, kind: 'network' } : d }",
    "function f(raw: string) { return decideProblem({ message: 'network error' }) }",
    "function f(decision: NomiProblemDetails) { const { raw: renamed } = decision; return { kind: renamed.includes('x') ? 'auth' : 'unknown' } }",
  ]
  for (const snippet of bad) assert.ok(scan(snippet).length, snippet)
  assert.ok(scan("import type { NomiProblemDetails as D } from './failure'; function f(d: D) { d.primary = 'retry' }").length)
  assert.ok(scan("import { decideProblem as decide } from './failure'; function f(message: string) { const d = decide({ message }); d.vendorSide = true }").length)
  const projectionFile = 'electron/consumer.ts'
  const projection = "import { projectDomainProblem as project } from './errorTaxonomy'; const result = project('capture', 'network');"
  const scanProjection = (body) => findFailureDecisionBypass({ files: [projectionFile], read: () => projection + body })
  assert.deepEqual(scanProjection('const copy = { ...result, code: result.code }'), [])
  assert.ok(scanProjection("result.class = 'user'").some((hit) => hit.shape === 'decision-field-write'))
  const located = scan("function f(error: Error) {\n const code = error.message.includes('unlisted') ? 'new-code' : null;\n return { errorCode: code };\n}")
  assert.ok(located.some((hit) => hit.line === 3), '指向原文判断所在行，而不是下游投影行')
  // 数据流绑定按词法作用域隔离，不把同名参数/局部变量串起来。
  assert.deepEqual(scan("function f(error: Error) { const probe = error.message; return probe.includes('x') } function g() { const probe = 'safe'; return { kind: probe === 'safe' ? 'auth' : 'unknown' } }"), [])
})

// 几个变量互相引用时，扫描曾按岔口各走一遍：九个就要十几秒，真源码里的批量确认那段让云端跑满半小时被停。
test('failure-decision-bypass 变量互相引用也只走一遍，埋在里面的原文判断照样查得出', () => {
  const names = Array.from({ length: 12 }, (_, index) => `v${index}`)
  const body = names.map((name) => `${name} = ${names.filter((other) => other !== name).join(' + ')};`).join(' ')
  const scan = (extra) => findFailureDecisionBypass({ files: ['src/workbench/exit.ts'], read: () =>
    `import { classifyGenerationError } from './failure'; function f(error: Error) { let ${names.map((name) => `${name} = 0`).join(', ')}; ${body} ${extra} return { reason: v0 } }` })
  // 不比毫秒：十二个变量按岔口走是几亿条路，几小时也走不完；走一遍是一眨眼。上限只是把「走不完」变成一次红，机器再忙也碰不到。
  assert.deepEqual(vm.runInNewContext('run()', { run: () => scan('') }, { timeout: 120_000 }), [])
  assert.equal(scan("v8 = error.message.includes('x') ? 1 : 0;").length, 1)
})

// 一个文件里走不完也要自己停下并报文件名，不等云端作业到时限（那样看不出卡在哪）。
test('扫描超过上限当场红，写明停在哪个文件', (t) => {
  const clock = t.mock.method(process, 'cpuUsage', () => ({ user: clock.mock.callCount() ? (SCAN_LIMIT_MS + 1) * 1000 : 0, system: 0 }))
  const fields = Array.from({ length: 1100 }, (_, index) => `f(${index}) || { reason: ${index} }`).join('; ')
  assert.throws(() => findFailureDecisionBypass({ files: ['src/workbench/stuck.ts'], read: () => `import { classifyGenerationError } from './failure'; ${fields}` }), /扫描没跑完.*src\/workbench\/stuck\.ts/)
})

test('failure-decision-bypass 正例：显示、标记、原样传给主人与字段投影保持绿', () => {
  const good = {
    // storyboardFailureCopy：原文只进入技术详情，reason/hint 继续用共享决定。
    'src/workbench/storyboardFailureCopy.ts': "import { generationFailureActions } from './failure'; function f(message: string) { const report = generationFailureActions(message); const detail = report.raw.includes('HTTP 500') ? report.raw : ''; return { reason: report.reason, hint: `${report.hint} ${detail}` } }",
    // laneProviderGuard：追加 pi 标记，不产出类别/公开码/词条/动作。
    'electron/agentLane/laneProviderGuard.mts': "function normalizeProviderErrorText(text: string) { const hit = rules.find(rule => rule.match.test(text)); return hit ? `${text} [nomi-classified: ${hit.marker}]` : text }",
    // laneCommandFailure：判断原文能不能印，只决定显示。
    'src/workbench/ai/lane/laneCommandFailure.ts': "import { classifyGenerationError } from './failure'; function showableRaw(raw: string) { const text = raw.trim(); if (/^machine/.test(text)) return false; return text.includes('汉字') } function f(raw: string) { const report = classifyGenerationError(raw); return { text: showableRaw(raw) ? report.reason : 'fallback', unclassified: !showableRaw(raw) } }",
    'electron/capabilityCore/mcpToolErrorResults.ts': "import { confirmPublicError } from '../shared/generationFailureWire'; function f(rawMessage: string) { const confirmed = confirmPublicError(undefined, rawMessage); return { errorCode: confirmed.code, message: rawMessage } }",
    'src/workbench/observability/classifyError.ts': "import { decideProblem } from './failure'; function f(message: string) { const d = decideProblem({ message }); return { kind: d.kind, reason: narrateFailureText(d.reason), primary: d.primary, vendorSide: d.vendorSide, raw: d.raw } }",
    'src/workbench/actions.ts': "import { decideProblem, failureActionsFor } from './failure'; function f(message: string) { const d = decideProblem({ message }); const actions = failureActionsFor(d, {}); return { ...d, primary: actions.primary, secondary: actions.secondary } }",
    'src/workbench/unrelated.ts': "function f(code: string) { return { kind: code === 'node_not_found' ? 'auth' : 'unknown' } }",
  }
  for (const [file, snippet] of Object.entries(good)) {
    assert.deepEqual(findFailureDecisionBypass({ files: [file], read: () => snippet }), [], file)
  }
  // 验收的 positive-controls-hits.json 原本就是 []；另读真实文件防止用简化片段冒充实际正例。
  const files = ['src/workbench/creation/storyboard/exec/storyboardFailureCopy.ts', 'electron/agentLane/laneProviderGuard.mts', 'src/workbench/ai/lane/laneCommandFailure.ts', 'src/workbench/observability/generationFailureActions.ts']
  assert.deepEqual(findFailureDecisionBypass({ files, read: (file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8') }), [])
})

test('failure-decision-bypass ESLint 禁止两个进程的出口读整表或码清单，允许按码查询', async () => {
  const eslint = new ESLint()
  for (const filePath of ['src/workbench/observability/classifyError.ts', 'electron/capabilityCore/mcpToolErrorResults.ts']) {
    for (const code of [
      "import { TOOL_ERROR_HINT as hints } from '../shared/generationFailureCopy'; console.log(hints)",
      "import { PUBLIC_ERROR_CODES as codes } from '../shared/observability/errorTaxonomy'; console.log(codes)",
      "import { PUBLIC_ERROR_CODES as codes } from '../shared/observability/errorTaxonomyDomains'; console.log(codes)",
      "const { GENERATION } = await import('../shared/observability/errorTaxonomyDomains'); console.log(GENERATION)",
      "import * as hints from '../shared/generationFailureCopy'; console.log(hints.TOOL_ERROR_HINT)",
      "const { TOOL_ERROR_HINT: hints } = await import('../shared/generationFailureCopy'); console.log(hints)",
    ]) {
      const [result] = await eslint.lintText(code, { filePath })
      assert.ok(result.messages.some((m) => m.ruleId?.startsWith('failure-copy-owner/')), `${filePath}: ${code}`)
    }
    const [result] = await eslint.lintText("import { toolErrorHint } from '../shared/generationFailureCopy'; console.log(toolErrorHint('node_not_found'))", { filePath })
    assert.deepEqual(result.messages.filter((m) => m.ruleId?.startsWith('failure-copy-owner/')), [])
  }
})

// 「失败后再发一次」只由画布单镜主人一处定：结果未知那张表一处住、替别的 Run 放占用只在重发准入里。
// 两个落点都锚在落点（字面量清单 / 那个写口），不锚名字：改名、内联、别名、属性赋值、展开 / Object.assign 都要拦。
test('resend-owner-bypass 拦第二份「结果未知」清单：改名、内联、别名、属性赋值、展开 / 拼接', () => {
  const file = 'electron/shared/elsewhere.ts'
  const scan = (snippet) => findResendOwnerBypass({ files: [file], read: () => snippet })
  const bad = {
    rename: "const PENDING_CHECK = new Set(['submission_unknown', 'reconciling']); export const f = (s: string) => PENDING_CHECK.has(s)",
    inline: "export function f(job: { status: string }) { return job.status === 'submission_unknown' || job.status === 'reconciling' }",
    alias: "const A = 'submission_unknown'; const B = 'reconciling'; const list = [A, B]; export const f = (s: string) => list.includes(s)",
    property: "const table: Record<string, string[]> = {}; table.unknown = ['reconciling', 'submission_unknown']; export const f = (s: string) => table.unknown.includes(s)",
    spread: "const a = ['submission_unknown']; const b = ['reconciling']; export const f = (s: string) => [...a, ...b].includes(s)",
    assign: "const a = ['submission_unknown']; export const list = Object.assign([], a, ['reconciling'])",
    concat: "const a = ['submission_unknown']; export const list = a.concat(['reconciling'])",
  }
  for (const [kind, snippet] of Object.entries(bad)) {
    const hits = scan(snippet)
    assert.ok(hits.length >= 1 && hits.every((hit) => hit.shape === 'result-unknown-list'), `${kind}: ${snippet}`)
  }
  // 只报最外层那一份，不在同一行把子清单再报一次。
  assert.equal(scan(bad.spread).length, 1)
  // 不是这一组的清单不算：多一个状态、只有一个、主人表自己、单测。
  assert.deepEqual(scan("export const TERMINAL = ['submission_unknown', 'reconciling', 'needs_attention']"), [])
  assert.deepEqual(scan("export const f = (s: string) => s === 'submission_unknown'"), [])
  assert.deepEqual(findResendOwnerBypass({ files: [OPEN_AS_OWNER_FILE], read: () => bad.rename }), [])
  assert.deepEqual(findResendOwnerBypass({ files: ['electron/shared/elsewhere.test.ts'], read: () => bad.rename }), [])
})

test('resend-owner-bypass 拦主人之外替别的 Run 放节点占用：改名、动态 import、别名、整模块 / 属性、展开 / Object.assign', () => {
  const file = 'electron/capabilityCore/elsewhere.ts'
  const scan = (snippet, at = file) => findResendOwnerBypass({ files: [at], read: () => snippet })
  const from = "'../productionRun/canvasShotRunIndex'"
  const bad = {
    rename: `import { markCanvasRunSettled as settleRun } from ${from}; export function f(root: string, id: string) { settleRun(root, id) }`,
    inline: `export async function f(root: string, id: string) { (await import(${from})).markCanvasRunSettled(root, id) }`,
    alias: `import { markCanvasRunSettled } from ${from}; const alias = markCanvasRunSettled; export function f(root: string, id: string) { alias(root, id) }`,
    property: `import * as index from ${from}; export function f(root: string, id: string) { index['markCanvasRunSettled'](root, id) }`,
    spread: `import * as index from ${from}; const api = { ...index }; export function f(root: string, id: string) { api.markCanvasRunSettled(root, id) }`,
    assign: `const api = Object.assign({}, globalThis.runIndex); export function f(root: string, id: string) { api.markCanvasRunSettled(root, id) }`,
  }
  for (const [kind, snippet] of Object.entries(bad)) {
    const hits = scan(snippet)
    assert.ok(hits.length >= 1 && hits.every((hit) => hit.shape === 'occupancy-release'), `${kind}: ${snippet}`)
  }
  // 渲染层也一样拿不到这个写口。
  assert.ok(scan(bad.rename, 'src/workbench/production/elsewhere.ts').length)
  // 主人文件里：登记的函数之外（例如重发判定本身）碰它也拦；模块级起别名也拦。
  const owner = 'electron/capabilityCore/appIntegrationCanvasShot.ts'
  const ownerImport = `import { markCanvasRunSettled } from ${from};\n`
  assert.ok(scan(`${ownerImport}function decideResend(root: string, id: string) { markCanvasRunSettled(root, id) }`, owner).length)
  assert.ok(scan(`${ownerImport}const settleLater = markCanvasRunSettled; function settle() {}`, owner).length)
  // 正例：登记的那几个函数里、摇铃 / 索引本身、只读这个模块的其它东西。
  assert.deepEqual(scan(`${ownerImport}function settle(root: string, id: string) { markCanvasRunSettled(root, id) } function assertNodeIdle(root: string, id: string) { markCanvasRunSettled(root, id) }`, owner), [])
  assert.deepEqual(scan(bad.rename, 'electron/capabilityCore/canvasShotSettledBell.ts'), [])
  assert.deepEqual(scan("export function markCanvasRunSettled(dir: string, id: string) {} export function g() { markCanvasRunSettled('d', 'i') }", 'electron/productionRun/canvasShotRunIndex.ts'), [])
  assert.deepEqual(scan(`import { canvasRunIdFor } from ${from}; export const f = (id: string) => canvasRunIdFor(id)`), [])
})
