import { makeTempDir } from './_test-temp.mjs'
// 自写登记门岗的判据测试（R17：加规则必须先证明它会咬人）。
// 判据层喂假数据；另有一条真 git 仓库的端到端（临时目录里建 base、加文件、跑 CLI），
// 证明「#945 那种新建一个同类文件」在警告期出警告、阻断期出红，领域豁免与有登记的不报。
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  SELF_WRITTEN_FILE,
  SELF_WRITTEN_LOC_FILE,
  decodeSelfWrittenTree,
  dueForReview,
  evaluateReviewDeadlines,
  evaluateSelfWritten,
  evaluateToReplaceAccretion,
  exemptionOf,
  parseNumstatZ,
  pathMatches,
  registryChanges,
  staticPrefixOf,
  validateRegistry,
} from './self-written-lib.mjs'
import {
  APPROVAL_ENV,
  ciApprovals,
  evaluateSelfWrittenCapacityIncrease,
  localApprovals,
  parseLocBaseline,
  selfWrittenLocApprovalSubject,
} from './lib/coordApprovals.mjs'
import { buildApproval } from './coord-approve.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '..')

const ENTRY = {
  id: 'lane-context-fit',
  capability: '每次模型请求的输入预算裁剪',
  status: 'justified',
  paths: ['electron/agentLane/laneContextFit.ts'],
  alternativesChecked: [{ name: 'pi transform_context 口', source: 'node_modules/@earendil-works/pi-agent-core/dist/types.d.ts:150' }],
  whyNotIntegrated: '领域约束：画布 / 分镜的工具结果必须保留配对 id',
  revisitWhen: 'pi 提供回合内旧工具结果收起时',
}
const registry = (overrides = {}) => ({
  enforceFrom: '2026-10-09',
  domainRoots: [{ path: 'electron/productionRun/shotSpend*', reason: 'ProductionRun：按镜头花钱的持久编排，Nomi 独有' }],
  entries: [],
  ...overrides,
})
// 一个「同类文件」：通用能力（上下文裁剪），不匹配领域词干
const FIT_FILE = { path: 'electron/agentLane/laneContextFitLike.ts', content: 'export function fitToBudget(messages: unknown[], budget: number) {\n  return messages.slice(-budget)\n}\n' }

test('咬人：领域豁免之外新增一个通用能力文件、没有登记 → 报（警告期是警告，阻断期是红）', () => {
  const warn = evaluateSelfWritten({ registry: registry(), added: [FIT_FILE], today: '2026-10-02' })
  assert.deepEqual(warn.violations, [FIT_FILE.path])
  assert.equal(warn.errors.length, 0)
  assert.equal(warn.warnings.length, 1)
  assert.match(warn.warnings[0], /落在领域豁免之外/)
  const hard = evaluateSelfWritten({ registry: registry(), added: [FIT_FILE], today: '2026-10-09' })
  assert.equal(hard.enforcing, true)
  assert.equal(hard.errors.length, 1)
  assert.match(hard.errors[0], /laneContextFitLike\.ts/)
})

test('不咬：新增匹配领域词干的文件不报', () => {
  const file = { path: 'electron/productionRun/shotSpendGuard.ts', content: 'export const x = 1\n' }
  const result = evaluateSelfWritten({ registry: registry(), added: [file], today: '2026-10-20' })
  assert.deepEqual(result.violations, [])
  assert.deepEqual(result.errors, [])
})

test('不咬：有登记的不报（精确文件、目录前缀、glob 三种写法）', () => {
  for (const paths of [['electron/agentLane/laneContextFitLike.ts'], ['electron/agentLane/'], ['electron/agentLane/laneContext*.ts']]) {
    const result = evaluateSelfWritten({
      registry: registry({ entries: [{ ...ENTRY, paths }] }), added: [FIT_FILE], today: '2026-10-20', exists: () => true,
    })
    assert.deepEqual(result.violations, [], paths.join(','))
    assert.deepEqual(result.errors, [], paths.join(','))
  }
})

test('豁免各有判据：测试、.d.ts、纯接线、纯类型 不报；有运行时语句的不豁免', () => {
  assert.equal(exemptionOf('electron/agentLane/foo.test.ts', 'x'), 'test')
  assert.equal(exemptionOf('src/utils/__fixtures__/a.ts', 'export const x = 1'), 'test')
  assert.equal(exemptionOf('src/workbench/ai/v4/testReactRenderer.ts', 'export const x = 1'), 'test')
  assert.equal(exemptionOf('electron/capabilityCore/agentPanelSpendConfirmTestUtils.ts', 'export const x = 1'), 'test')
  assert.equal(exemptionOf('electron/types.d.ts', 'declare const x: number'), 'declaration')
  assert.equal(exemptionOf('electron/agentLane/index.ts', "export { a, b } from './a'\nexport * from './b'\n"), 'wiring')
  assert.equal(exemptionOf('electron/agentLane/t.ts', "import type { A } from './a'\nexport type B = { f: (x: number) => string }\nexport interface C { y: string }\n"), 'types-only')
  assert.equal(exemptionOf('electron/agentLane/real.ts', 'export const x = 1\n'), null)
  assert.equal(exemptionOf('electron/agentLane/fit.ts', FIT_FILE.content), null)
  // 「import」开头的标识符不是 import 语句
  assert.equal(exemptionOf('electron/agentLane/sneaky.ts', "import x from './a'\nimportant()\n"), null)
  const exempted = [
    { path: 'electron/agentLane/foo.test.ts', content: 'x' },
    { path: 'electron/agentLane/index.ts', content: "export * from './a'\n" },
  ]
  assert.deepEqual(evaluateSelfWritten({ registry: registry(), added: exempted, today: '2026-10-20' }).violations, [])
})

test('不在 src/ 与 electron/ 下的新增不归这道门岗管；非代码文件不管', () => {
  const added = [
    { path: 'scripts/new-tool.mjs', content: 'export const x = 1' },
    { path: 'electron/agentLane/data.json', content: '{}' },
    { path: 'docs/plan/x.md', content: '# x' },
  ]
  assert.deepEqual(evaluateSelfWritten({ registry: registry(), added, today: '2026-10-20' }).violations, [])
})

test('登记表自己写坏了永远红（不分警告期）：缺理由、缺出处、to-replace 没计划、under-review 没期限', () => {
  const bad = registry({ entries: [
    { ...ENTRY, whyNotIntegrated: '' },
    { ...ENTRY, id: 'b', alternativesChecked: [{ name: '某库', source: '查过了' }] },
    { ...ENTRY, id: 'c', status: 'to-replace' },
    { ...ENTRY, id: 'd', status: 'under-review' },
    { ...ENTRY, id: 'e', alternativesChecked: [] },
    { ...ENTRY, id: 'f', status: 'maybe' },
  ] })
  const { errors } = evaluateSelfWritten({ registry: bad, added: [], today: '2026-10-02' })
  const text = errors.join('\n')
  assert.match(text, /缺 whyNotIntegrated/)
  assert.match(text, /没有出处/)
  assert.match(text, /to-replace 必须绑一份替换计划/)
  assert.match(text, /under-review 必须写 reviewBy/)
  assert.match(text, /alternativesChecked 至少一条/)
  assert.match(text, /status 必须是/)
  const dup = validateRegistry(registry({ entries: [ENTRY, ENTRY] }), { exists: () => true })
  assert.match(dup.errors.join('\n'), /id 重复/)
  const noReason = validateRegistry(registry({ domainRoots: [{ path: 'electron/x/shot.ts', reason: '领域' }] }), { exists: () => true })
  assert.match(noReason.errors.join('\n'), /reason 必须写清/)
})

test('陈旧登记（路径不存在）：警告期是警告，阻断期是红', () => {
  const reg = registry({ entries: [ENTRY] })
  const warn = evaluateSelfWritten({ registry: reg, added: [], today: '2026-10-02', exists: () => false })
  assert.equal(warn.errors.length, 0)
  assert.ok(warn.warnings.some((message) => /陈旧登记/.test(message)))
  const hard = evaluateSelfWritten({ registry: reg, added: [], today: '2026-10-09', exists: () => false })
  assert.ok(hard.errors.some((message) => /陈旧登记/.test(message)))
})

test('registryChanges：新增 / 修改 entry 或扩大 domainRoots 算「新增通用能力」，只删不算', () => {
  const base = registry({ entries: [ENTRY] })
  assert.equal(registryChanges(base, base).changed, false)
  assert.deepEqual(registryChanges(base, registry({ entries: [ENTRY, { ...ENTRY, id: 'new-one' }] })).changedEntries, ['new-one'])
  assert.deepEqual(registryChanges(base, registry({ entries: [{ ...ENTRY, whyNotIntegrated: '改了理由' }] })).changedEntries, ['lane-context-fit'])
  assert.deepEqual(registryChanges(base, registry({ entries: [ENTRY], domainRoots: [...base.domainRoots, { path: 'electron/ai/shot*', reason: '新增镜头提案领域规则' }] })).addedRoots, ['electron/ai/shot*'])
  assert.equal(registryChanges(base, registry({ entries: [] })).changed, false)
})

test('dueForReview：待替换、评估中 / 评估到期、复查日已到，列进周期审计', () => {
  const rows = dueForReview(registry({ entries: [
    { ...ENTRY, id: 'a', status: 'to-replace', plan: 'docs/plan/x.md' },
    { ...ENTRY, id: 'b', status: 'under-review', reviewBy: '2026-10-05' },
    { ...ENTRY, id: 'c', revisitBy: '2026-10-01' },
    { ...ENTRY, id: 'd', revisitBy: '2027-01-01' },
  ] }), '2026-10-10')
  assert.deepEqual(rows.map((row) => row.id), ['a', 'b', 'c'])
  assert.match(rows[1].why, /评估已到期/)
})

test('pathMatches：目录前缀、精确文件、glob', () => {
  assert.equal(pathMatches('electron/a/', 'electron/a/b/c.ts'), true)
  assert.equal(pathMatches('electron/a', 'electron/ab.ts'), false)
  assert.equal(pathMatches('electron/a', 'electron/a/b.ts'), false)
  assert.equal(pathMatches('electron/a/b.ts', 'electron/a/b.ts'), true)
  assert.equal(pathMatches('electron/a/*.ts', 'electron/a/b/c.ts'), false)
  assert.equal(pathMatches('electron/**/lane*.ts', 'electron/a/b/laneX.ts'), true)
})

const realRegistry = JSON.parse(fs.readFileSync(path.join(repoRoot, SELF_WRITTEN_FILE), 'utf8'))
const isDirectory = (file) => fs.statSync(path.join(repoRoot, file), { throwIfNoEntry: false })?.isDirectory() ?? false
const runtimeFile = (path) => ({ path, content: 'export const run = () => 1\n' })

test('旧案回放：领域豁免拒绝整目录、目录通配与不足三字的词干（警告期也红）', () => {
  for (const file of [
    'src/workbench/timeline/', 'src/workbench/player/', 'src/workbench/preview/',
    'src/workbench/export/', 'electron/export/', 'src/workbench/timeline',
    ...['*', '**', '**/*', '*.ts', '*.tsx', '*.mjs', '*Clip.ts', '[A-Z]*', 'x*', 'ab*.ts',
      'clip**', 'ab?*', '*/clip*.ts', '**/clip*.ts', '[ab]/clip*.ts'].map((name) => `src/workbench/timeline/${name}`),
    'src\\workbench\\timeline\\', 'src\\workbench\\timeline\\*.ts',
  ]) {
    const bad = registry({ domainRoots: [{ path: file, reason: '误将整个剪辑目录划为领域代码' }] })
    const { errors } = validateRegistry(bad, { isDirectory })
    assert.ok(errors.some((error) => error.includes(file) && error.includes('目录')), file)
    const evaluated = evaluateSelfWritten({ registry: bad, isDirectory, added: [], today: '2026-10-02' })
    assert.deepEqual(evaluated.errors, errors, file)
  }
})

test('什么都不做会漏报：真实登记表下新增通用剪辑、播放、预览、导出必须先查别人', () => {
  const files = [
    'src/workbench/timeline/genericSlipEdit.ts',
    'src/workbench/player/genericClock.ts',
    'src/workbench/preview/genericFrameBuffer.ts',
    'electron/export/genericMuxer.ts',
    'src/workbench/export/genericEncoder.ts',
    'electron/capabilityCore/timelineGenericEdit.ts',
  ]
  const result = evaluateSelfWritten({ registry: realRegistry, isDirectory, added: files.map(runtimeFile), today: '2026-12-20' })
  assert.deepEqual(result.violations, files)
  assert.equal(result.errors.length, 1)
  assert.match(result.errors[0], /先查别人.*alternativesChecked/s)
})

test('全部拦下也会错：真实登记表放行按镜头生成授权词干和精确的节点采纳入口', () => {
  assert.deepEqual(validateRegistry(realRegistry, { isDirectory }).errors, [])
  const files = ['electron/productionRun/productionGenerationAuthorizationForShot.ts', 'src/workbench/timeline/addNodeToTimelineEnd.ts']
  const result = evaluateSelfWritten({ registry: realRegistry, isDirectory, added: files.map(runtimeFile), today: '2026-12-20' })
  assert.deepEqual(result.errors, [])
  assert.deepEqual(result.violations, [])
})

test('真实登记表：形状完整、领域豁免与登记路径都存在', () => {
  const exists = (file) => fs.existsSync(path.join(repoRoot, staticPrefixOf(file)))
  const shape = validateRegistry(realRegistry, { exists, isDirectory })
  assert.deepEqual(shape.errors, [])
  assert.deepEqual(shape.stale, [])
})

test('领域豁免是概念级的：顶层树里混着的通用代码（hooks、协议层、缓存、IPC、存储、深比较）新文件一律要登记', () => {
  const flagged = (file) => evaluateSelfWritten({
    registry: realRegistry, added: [runtimeFile(file)], today: '2026-12-20',
  }).violations.length === 1
  // 领域：不报
  for (const file of [
    'electron/productionRun/shotPricing.ts',
    'electron/capabilityCore/canvasNewThing.ts',
    'electron/capabilityCore/generationNewThing.ts',
    'electron/shared/agentCapabilities/canvasWriteNewShot.ts',
    'electron/catalog/apimartNewAdapter.ts',
    'src/workbench/generationCanvas/nodes/ClipNodeNewHandle.tsx',
    'src/workbench/production/productionRunNewCommand.ts',
    'src/workbench/ai/v4/agentPanelSpendCardV2.ts',
    'src/workbench/ai/v4/AgentPanelV4ReceiptV2.tsx',
    'src/workbench/ai/lane/laneReceiptUndo.ts',
    'src/workbench/ai/systemPrompt/SystemPromptSection.tsx',
    'electron/connectors/tikhubNewEndpoint.ts',
    'src/workbench/creation/storyboard/storyboardNewShot.ts',
  ]) assert.equal(flagged(file), false, `${file} 是领域，不该报`)
  // 通用：报（这些在旧版「整棵顶层树都算领域」下全部漏过去）
  for (const file of [
    'electron/productionRun/newShotThing.ts',
    'electron/shared/agentCapabilities/newVerb.ts',
    'electron/catalog/newVendorAdapter.ts',
    'electron/catalog/apimartFileAccessV2.ts',
    'electron/catalog/apimartCommitV2.ts',
    'src/workbench/ai/resident/residentToolScrollV2.ts',
    'src/workbench/generationCanvas/nodes/NewNode.tsx',
    'src/workbench/production/NewRunCard.tsx',
    'src/workbench/ai/lane/laneNewThing.ts',
    'src/workbench/ai/systemPrompt/NewPromptThing.tsx',
    'src/workbench/creation/newStoryboardThing.ts',
    'electron/capabilityCore/mcpNewProtocolPart.ts',
    'electron/agentLane/laneContextFitLike.ts',
    'electron/downloads/newDownloader.ts',
    'electron/preload/newBridge.ts',
    'electron/events/eventLogRepository2.ts',
    'electron/settings/newPortableConfig.ts',
    'electron/browser/chrome/newChromeThing.ts',
    'electron/tasks/taskCacheV2.ts',
    'electron/backgroundNewThing.ts',
    'src/workbench/ai/v4/useAgentPanelNewPolling.ts',
    'src/workbench/generation/useNewDockThing.ts',
    'src/workbench/ai/v4/shareEqualDeep.ts',
    'src/workbench/generation/dockCollapsePrefs.ts',
    'src/workbench/ai/hooks/anything.ts',
    'src/workbench/common/NewMarkdown.tsx',
    'src/workbench/api/newApi.ts',
    'src/ui/newToast.tsx',
    // 通用聊天界面：0.24 要换成品组件、最容易再造轮子的地方
    'src/workbench/ai/v4/AgentPanelV4MarkdownV2.tsx',
    'src/workbench/ai/v4/AgentPanelV4MessageV2.tsx',
    'src/workbench/ai/v4/AgentPanelV4RowV2.tsx',
    'src/workbench/ai/v4/AgentPanelV4ComposerV2.tsx',
    'src/workbench/ai/v4/agentPanelV4ScrollMemoryV2.ts',
    'src/workbench/ai/v4/agentPanelV4CollapseV2.ts',
    'src/workbench/ai/v4/formatMoneyV2.ts',
    'src/workbench/ai/v4/vendor/aiElementsPrimitivesV2.tsx',
    'src/workbench/ai/composer/AutoGrowTextareaV2.tsx',
    'src/workbench/ai/resident/residentTranscriptScrollV2.ts',
    'electron/conversations/conversationsStoreV2.ts',
    'electron/connectors/connectorPrefsStoreV2.ts',
    'src/design/NewPopover.tsx',
  ]) assert.equal(flagged(file), true, `${file} 是通用代码，应该报`)
})

test('exclude 与 genericZones 的语义：exclude 只作用于它所在的领域豁免；genericZones 覆盖一切领域豁免', () => {
  const reg = registry({
    domainRoots: [{ path: 'electron/tasks/task*', reason: '生成任务的提交、轮询、取片与本地化', exclude: ['electron/tasks/taskCache*'] }],
    genericZones: [{ path: '**/hooks/', reason: '通用 hooks 子树' }],
  })
  const run = (file) => evaluateSelfWritten({ registry: reg, added: [{ path: file, content: 'export const x = 1\n' }], today: '2026-10-20' }).violations
  assert.deepEqual(run('electron/tasks/taskSpendV2.ts'), [])
  assert.deepEqual(run('electron/tasks/taskCacheV2.ts'), ['electron/tasks/taskCacheV2.ts'])
  const hooks = evaluateSelfWritten({
    registry: registry({ domainRoots: [{ path: 'src/workbench/ai/hooks/useAgent*', reason: 'Agent 面板与对话投影的界面' }], genericZones: [{ path: '**/hooks/', reason: '通用 hooks 子树' }] }),
    added: [{ path: 'src/workbench/ai/hooks/useAgentReceipt.ts', content: 'export const x = 1\n' }], today: '2026-10-20',
  })
  assert.deepEqual(hooks.violations, ['src/workbench/ai/hooks/useAgentReceipt.ts'])
})

// —— 端到端：真 git 仓库里跑 CLI ——
function git(cwd, ...args) {
  const run = spawnSync('git', args, { cwd, encoding: 'utf8' })
  assert.equal(run.status, 0, `git ${args.join(' ')}: ${run.stderr}`)
  return run.stdout
}

const baseline = 'scripts/self-written-loc-baseline.json'
function fixture(t, maxLoc = 100) {
  const root = makeTempDir('self-written-')
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const write = (file, content) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    fs.writeFileSync(path.join(root, file), content)
  }
  git(root, 'init', '-q')
  git(root, 'config', 'user.email', 't@example.com')
  git(root, 'config', 'user.name', 't')
  git(root, 'config', 'commit.gpgsign', 'false')
  write(baseline, JSON.stringify({ maxLoc }))
  return { root, write }
}

test('H8 容量按登记的非领域生产文件去重，通用区覆盖领域，超量、抬高或删上限均阻断', (t) => {
  const { root, write } = fixture(t, 3)
  const hook = 'electron/productionRun/hooks/useTasks.ts'
  const util = 'electron/agentLane/工具.ts'
  write(SELF_WRITTEN_FILE, JSON.stringify(registry({
    domainRoots: [...registry().domainRoots, { path: hook, reason: '验证通用区优先于精确文件豁免' }],
    genericZones: [{ path: '**/hooks/', reason: '通用 hooks' }],
    entries: [{ ...ENTRY, paths: ['electron/productionRun/', 'electron/agentLane/', hook] }],
  })))
  write('electron/productionRun/shotSpendSeed.ts', 'export const seed = 1\n')
  write('electron/productionRun/hooks/useTasks.test.ts', 'test()\n')
  write(hook, 'export const useTasks = () => []\n')
  write(util, 'export const x = 1\nexport const y = 2')
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', 'base')
  const base = git(root, 'rev-parse', 'HEAD').trim()
  const run = () => spawnSync(process.execPath, [path.join(here, 'check-self-written.mjs')], {
    encoding: 'utf8', env: { ...process.env, SELF_WRITTEN_REPO_ROOT: root, SELF_WRITTEN_BASE_REF: base },
  })
  assert.equal(run().status, 0, '上限内应通过')
  write(util, 'export const x = 1\nexport const y = 2\nexport const z = 3\n')
  const grown = run()
  assert.equal(grown.status, 1)
  assert.match(grown.stderr, /4.*上限.*3/)
  write(baseline, JSON.stringify({ maxLoc: 4 }))
  git(root, 'commit', '-qam', 'raise capacity with growth')
  const raised = run()
  assert.equal(raised.status, 1)
  assert.match(raised.stderr, /3.*4.*只许往下调/)
  write(util, 'export const x = 1\n')
  write(baseline, JSON.stringify({ maxLoc: 2 }))
  assert.equal(run().status, 0, '上限内应通过')
  write(baseline, JSON.stringify({ maxLoc: '2' }))
  assert.equal(run().status, 1)
  fs.unlinkSync(path.join(root, baseline))
  assert.equal(run().status, 1)
})

test('端到端：新建一个同类文件，警告期放行并出警告，阻断期退出 1；领域豁免与有登记的不报', (t) => {
  const { root, write } = fixture(t)
  write(SELF_WRITTEN_FILE, JSON.stringify(registry({ entries: [{ ...ENTRY, paths: ['electron/agentLane/covered.ts'] }] })))
  write('electron/productionRun/shotSpendSeed.ts', 'export const seed = 1\n')
  write('electron/agentLane/covered.ts', 'export const covered = 0\n')
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', 'base')
  const base = git(root, 'rev-parse', 'HEAD').trim()

  write('electron/agentLane/laneContextFitLike.ts', FIT_FILE.content)
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', 'add generic capability')
  const run = (today) => spawnSync(process.execPath, [path.join(here, 'check-self-written.mjs')], {
    encoding: 'utf8', env: { ...process.env, SELF_WRITTEN_REPO_ROOT: root, SELF_WRITTEN_BASE_REF: base, SELF_WRITTEN_TODAY: today },
  })
  const warn = run('2026-10-02')
  assert.equal(warn.status, 0, warn.stderr)
  assert.match(warn.stderr, /警告期/)
  assert.match(warn.stderr, /laneContextFitLike\.ts/)
  const hard = run('2026-10-09')
  assert.equal(hard.status, 1)
  assert.match(hard.stderr, /laneContextFitLike\.ts/)

  // 匹配领域词干或已有登记的新增文件都不报
  git(root, 'rm', '-q', '-f', 'electron/agentLane/laneContextFitLike.ts')
  write('electron/productionRun/shotSpendGuard.ts', 'export const another = 1\n')
  write('electron/agentLane/covered2.ts', 'export const c = 1\n')
  const reg = JSON.parse(fs.readFileSync(path.join(root, SELF_WRITTEN_FILE), 'utf8'))
  reg.entries[0].paths.push('electron/agentLane/covered2.ts')
  write(SELF_WRITTEN_FILE, JSON.stringify(reg))
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', 'only domain + registered')
  const quiet = run('2026-10-20')
  assert.equal(quiet.status, 0, quiet.stderr)
  assert.doesNotMatch(quiet.stderr, /落在领域豁免之外/)

  // CLI 读磁盘时要识别没有斜杠的目录，也不能拿父目录或测试文件证明词干仍有效。
  reg.domainRoots[0].path = 'electron/productionRun'
  write(SELF_WRITTEN_FILE, JSON.stringify(reg))
  const bare = run('2026-10-20')
  assert.equal(bare.status, 1)
  assert.match(bare.stderr, /productionRun.*不能豁免整个目录/)

  reg.domainRoots[0].path = 'electron/productionRun/removedSpend*'
  write(SELF_WRITTEN_FILE, JSON.stringify(reg))
  write('electron/productionRun/removedSpend.test.ts', 'export const testOnly = 1\n')
  const stale = run('2026-10-20')
  assert.equal(stale.status, 1)
  assert.match(stale.stderr, /removedSpend.*陈旧登记/)
})

test('端到端：新增文件路径带中文时门岗仍然认得出（git 默认会把中文路径转义成八进制串，按行读会漏判）', (t) => {
  const { root, write } = fixture(t)
  write(SELF_WRITTEN_FILE, JSON.stringify(registry()))
  write('electron/productionRun/shotSpendSeed.ts', 'export const seed = 1\n')
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', 'base')
  const base = git(root, 'rev-parse', 'HEAD').trim()
  write('electron/agentLane/中文通用能力.ts', FIT_FILE.content)
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', 'add generic capability with a CJK file name')
  const run = spawnSync(process.execPath, [path.join(here, 'check-self-written.mjs')], {
    encoding: 'utf8', env: { ...process.env, SELF_WRITTEN_REPO_ROOT: root, SELF_WRITTEN_BASE_REF: base, SELF_WRITTEN_TODAY: '2026-10-09' },
  })
  assert.equal(run.status, 1, run.stdout + run.stderr)
  assert.match(run.stderr, /electron\/agentLane\/中文通用能力\.ts/)
})

// —— 评估到期真拦 / 登记死账 ——
const REVIEWING = { ...ENTRY, id: 'mcp-like', status: 'under-review', reviewBy: '2026-11-15', paths: ['electron/mcp/protocol.ts', 'electron/mcp/launcher.ts'] }
const deadlines = (entry, extra = {}) => evaluateReviewDeadlines({ registry: registry({ entries: [entry] }), today: '2026-11-20', ...extra })

test('评估到期：过期的 under-review，这次改动碰了它的 paths → 红；没碰 → 不红；改离 under-review（评估 / 替换完）→ 不红', () => {
  assert.match(deadlines(REVIEWING, { changedFiles: ['electron/mcp/launcher.ts'] }).join(), /评估已过期/)
  assert.deepEqual(deadlines(REVIEWING, { changedFiles: ['electron/other/x.ts'] }), [])
  assert.deepEqual(deadlines({ ...REVIEWING, status: 'to-replace', plan: 'docs/plan/x.md' }, { changedFiles: ['electron/mcp/launcher.ts'] }), [])
  assert.deepEqual(deadlines({ ...REVIEWING, reviewBy: '2026-11-20' }, { changedFiles: ['electron/mcp/launcher.ts'] }), [], '到期当天还没过期')
  assert.deepEqual(deadlines(REVIEWING, { changedFiles: null }), [], '拿不到改动清单（无 base）不判，不拿算不出来当红')
})

test('新登记的 under-review：reviewBy 距今不超过 30 天；存量条目的日期不动、不追溯', () => {
  const base = registry({ entries: [{ ...REVIEWING, reviewBy: '2026-12-31' }] })
  const far = { ...ENTRY, id: 'fresh', status: 'under-review', reviewBy: '2026-12-31' }
  const text = evaluateReviewDeadlines({ registry: registry({ entries: [far] }), baseRegistry: base, today: '2026-11-20', changedFiles: [] }).join()
  assert.match(text, /不得超过 30 天/)
  const ok = { ...far, reviewBy: '2026-12-20' }
  assert.deepEqual(evaluateReviewDeadlines({ registry: registry({ entries: [ok] }), baseRegistry: base, today: '2026-11-20', changedFiles: [] }), [])
  // 存量（base 里就是 under-review，日期没动）：远期日期不追溯
  assert.deepEqual(evaluateReviewDeadlines({ registry: base, baseRegistry: base, today: '2026-11-20', changedFiles: [] }), [])
  // 刚从 justified 改成 under-review 算新登记
  const wasJustified = registry({ entries: [{ ...far, status: 'justified' }] })
  assert.match(evaluateReviewDeadlines({ registry: registry({ entries: [far] }), baseRegistry: wasJustified, today: '2026-11-20', changedFiles: [] }).join(), /不得超过 30 天/)
})

test('续期：往后推 reviewBy 必须同时加 renewed 记录，续后仍 ≤ 30 天，最多续一次', () => {
  const base = registry({ entries: [{ ...REVIEWING, reviewBy: '2026-11-25' }] })
  const run = (entry) => evaluateReviewDeadlines({ registry: registry({ entries: [entry] }), baseRegistry: base, today: '2026-11-20', changedFiles: [] })
  assert.match(run({ ...REVIEWING, reviewBy: '2026-12-10' }).join(), /必须同时在 renewed 里加一条记录/)
  const renewal = { on: '2026-11-20', from: '2026-11-25', reason: '要等 SDK 发 1.0 才能评估' }
  assert.deepEqual(run({ ...REVIEWING, reviewBy: '2026-12-10', renewed: [renewal] }), [])
  assert.match(run({ ...REVIEWING, reviewBy: '2027-02-10', renewed: [renewal] }).join(), /续期后的 reviewBy/)
  // 第二次续：形状层直接报
  const twice = validateRegistry(registry({ entries: [{ ...REVIEWING, renewed: [renewal, { ...renewal, on: '2026-12-10', from: '2026-12-10' }] }] }), { exists: () => true })
  assert.match(twice.errors.join(), /最多续 1 次/)
  const sloppy = validateRegistry(registry({ entries: [{ ...REVIEWING, renewed: [{ on: '2026-11-20' }] }] }), { exists: () => true })
  assert.match(sloppy.errors.join(), /renewed 必须是/)
})

test('to-replace 的 paths 已经全部不存在 → 红（已替换，请删登记）；还有一个在就不红', () => {
  const entry = { ...ENTRY, id: 'gone', status: 'to-replace', plan: 'docs/plan/x.md', paths: ['electron/a.ts', 'electron/b.ts'] }
  const none = validateRegistry(registry({ entries: [entry] }), { exists: () => false })
  assert.match(none.errors.join(), /已替换，请删这条登记/)
  const some = validateRegistry(registry({ entries: [entry] }), { exists: (file) => file === 'electron/b.ts' })
  assert.deepEqual(some.errors.filter((message) => /已替换/.test(message)), [])
  // 阻断期前也是红（不进警告期分档）
  assert.ok(evaluateSelfWritten({ registry: registry({ entries: [entry] }), added: [], today: '2026-10-01', exists: () => false }).errors.some((m) => /已替换/.test(m)))
})

test('端到端：过期的 under-review 条目，改动碰它的文件时 CLI 退出 1，没碰时退出 0，改成 to-replace 后退出 0', (t) => {
  const { root, write } = fixture(t)
  const entry = { ...REVIEWING, reviewBy: '2026-11-15' }
  write(SELF_WRITTEN_FILE, JSON.stringify(registry({ entries: [entry] })))
  write('electron/mcp/protocol.ts', 'export const v = 0\n')
  write('electron/mcp/launcher.ts', 'export const l = 0\n')
  write('electron/productionRun/shotSpendSeed.ts', 'export const seed = 1\n')
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', 'base')
  const base = git(root, 'rev-parse', 'HEAD').trim()
  const run = (today) => spawnSync(process.execPath, [path.join(here, 'check-self-written.mjs')], {
    encoding: 'utf8', env: { ...process.env, SELF_WRITTEN_REPO_ROOT: root, SELF_WRITTEN_BASE_REF: base, SELF_WRITTEN_TODAY: today },
  })
  write('electron/productionRun/shotSpendSeed.ts', 'export const seed = 2\n')
  git(root, 'commit', '-q', '-am', 'touch domain only')
  assert.equal(run('2026-11-20').status, 0, '没碰 mcp 的 paths：不被过期条目拖住')
  write('electron/mcp/launcher.ts', 'export const l = 1\n')
  git(root, 'commit', '-q', '-am', 'fix(mcp): patch launcher')
  const red = run('2026-11-20')
  assert.equal(red.status, 1)
  assert.match(red.stderr, /评估已过期/)
  assert.equal(run('2026-11-10').status, 0, '没过期：不拦')
  const reg = JSON.parse(fs.readFileSync(path.join(root, SELF_WRITTEN_FILE), 'utf8'))
  Object.assign(reg.entries[0], { status: 'to-replace', plan: SELF_WRITTEN_FILE })
  write(SELF_WRITTEN_FILE, JSON.stringify(reg))
  git(root, 'commit', '-q', '-am', 'evaluate: switch to official sdk')
  assert.equal(run('2026-11-20').status, 0, '同一次改动把它改离 under-review：评估 / 替换本身，放行')
})

test('to-replace 增厚阻断（单测）：已有 to-replace 文件净增行数 > 0 默认阻断；同 PR 更新 plan/revisitWhen、净减/持平或测试文件放行', () => {
  const baseEntry = { ...ENTRY, id: 'mcp-legacy', status: 'to-replace', plan: 'docs/plan/2026-10-05-mcp-official-sdk.md', revisitWhen: '升级 @modelcontextprotocol/server 后删除', paths: ['electron/capabilityCore/mcpHttpBridge.ts', 'electron/capabilityCore/mcpDir/'] }
  const reg = registry({
    entries: [
      baseEntry,
      { ...ENTRY, id: 'justified-only', status: 'justified', paths: ['electron/agentLane/keep.ts'] },
    ],
  })
  assert.deepEqual(
    parseNumstatZ('12\t3\telectron/capabilityCore/mcpHttpBridge.ts\0-\t-\telectron/a.bin\0'),
    [{ path: 'electron/capabilityCore/mcpHttpBridge.ts', additions: 12, deletions: 3 }],
  )
  const hit = evaluateToReplaceAccretion({
    registry: reg,
    baseRegistry: reg,
    modifiedFiles: [
      { path: 'electron/capabilityCore/mcpHttpBridge.ts', additions: 8, deletions: 2 },
      { path: 'electron/capabilityCore/mcpDir/foo.test.ts', additions: 20, deletions: 0 },
      { path: 'electron/agentLane/keep.ts', additions: 30, deletions: 0 },
    ],
  })
  assert.equal(hit.length, 1)
  assert.match(hit[0], /to-replace 增厚阻断/)
  assert.match(hit[0], /mcp-legacy/)
  assert.match(hit[0], /净增 \+6 行/)
  assert.match(hit[0], /docs\/plan\/2026-10-05-mcp-official-sdk\.md/)
  assert.match(hit[0], /升级 @modelcontextprotocol\/server 后删除/)

  const updatedPlan = evaluateToReplaceAccretion({
    registry: registry({ entries: [{ ...baseEntry, revisitWhen: '等待 2.5.0 发布后整包替换' }] }),
    baseRegistry: reg,
    modifiedFiles: [{ path: 'electron/capabilityCore/mcpHttpBridge.ts', additions: 8, deletions: 2 }],
  })
  assert.deepEqual(updatedPlan, [])

  const nonPositive = evaluateToReplaceAccretion({
    registry: reg,
    baseRegistry: reg,
    modifiedFiles: [
      { path: 'electron/capabilityCore/mcpHttpBridge.ts', additions: 3, deletions: 3 },
      { path: 'electron/capabilityCore/mcpHttpBridge.ts', additions: 1, deletions: 5 },
    ],
  })
  assert.deepEqual(nonPositive, [])
})

test('端到端：修改已有 to-replace 文件且净增行数 > 0 默认阻断（退出 1）；同 PR 更新 revisitWhen、净减、以及 numstat 失败（fail-closed）行为', (t) => {
  const { root, write } = fixture(t)
  const planFile = 'docs/plan/replace-bridge.md'
  const entry = {
    ...ENTRY,
    id: 'legacy-bridge',
    status: 'to-replace',
    plan: planFile,
    revisitWhen: '接官方 SDK 代理后整体删掉',
    paths: ['electron/capabilityCore/legacyBridge.ts'],
  }
  write(SELF_WRITTEN_FILE, JSON.stringify(registry({ entries: [entry] })))
  write(planFile, '# replace bridge\n')
  write('electron/productionRun/shotSpendSeed.ts', 'export const seed = 1\n')
  write('electron/capabilityCore/legacyBridge.ts', 'export const a = 1\nexport const b = 2\nexport const c = 3\n')
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', 'base')
  const base = git(root, 'rev-parse', 'HEAD').trim()
  const run = (...flags) => spawnSync(process.execPath, [...flags, path.join(here, 'check-self-written.mjs')], {
    encoding: 'utf8', env: { ...process.env, SELF_WRITTEN_REPO_ROOT: root, SELF_WRITTEN_BASE_REF: base, SELF_WRITTEN_TODAY: '2026-12-12' },
  })

  write('electron/capabilityCore/legacyBridge.ts', 'export const a = 1\nexport const b = 2\nexport const c = 3\nexport const d = 4\nexport const e = 5\n')
  git(root, 'commit', '-q', '-am', 'feat: pile more code on legacyBridge')
  const blocked = run()
  assert.equal(blocked.status, 1, blocked.stderr)
  assert.match(blocked.stderr, /to-replace 增厚阻断/)
  assert.match(blocked.stderr, /legacy-bridge/)
  assert.match(blocked.stderr, /docs\/plan\/replace-bridge\.md/)
  assert.match(blocked.stderr, /接官方 SDK 代理后整体删掉/)

  // fail-closed: git diff --numstat 失败时必须退出 1，不把“算不出来”当通过
  // 只在这个子进程让真实 Git 拒绝 numstat，前置的 name-only、show 等照常执行。
  write('fail-numstat.cjs', `
    const cp = require('node:child_process'), exec = cp.execFileSync
    cp.execFileSync = (cmd, args, ...rest) => exec(cmd, cmd === 'git' && args[0] === 'diff' && args.includes('--numstat')
      ? ['diff', '--invalid-numstat-fixture'] : args, ...rest)
    require('node:module').syncBuiltinESMExports()
  `)
  const failClosed = run('--require', path.join(root, 'fail-numstat.cjs'))
  assert.equal(failClosed.status, 1)
  assert.match(failClosed.stderr, /git diff --numstat 失败，fail-closed.*invalid-numstat-fixture/)

  // 同 PR 更新 revisitWhen 后放行
  write(SELF_WRITTEN_FILE, JSON.stringify(registry({ entries: [{ ...entry, revisitWhen: '下周按 PR#999 彻底删除' }] })))
  git(root, 'commit', '-q', '-am', 'docs: update revisitWhen alongside bridge tweak')
  const allowedWithUpdate = run()
  assert.equal(allowedWithUpdate.status, 0, allowedWithUpdate.stderr)

  // 恢复原登记并改为净减行数也放行
  write(SELF_WRITTEN_FILE, JSON.stringify(registry({ entries: [entry] })))
  write('electron/capabilityCore/legacyBridge.ts', 'export const a = 1\n')
  git(root, 'commit', '-q', '-am', 'refactor: shrink legacyBridge')
  const shrunk = run()
  assert.equal(shrunk.status, 0, shrunk.stderr)
  assert.doesNotMatch(shrunk.stderr, /to-replace 增厚阻断/)
})

const LEDGER_ENTRY = (overrides = {}) => ({
  id: 'new-generic-cap',
  capability: '新通用能力台账测试',
  lines: 2,
  alternativesChecked: [{ name: 'existing-lib', source: 'https://example.com/lib' }],
  whyNotIntegrated: '领域约束：需保留画布配对 id',
  ...overrides,
})

test('maxLoc 台账与协调确认判据（单测）：覆盖全部 5 种核心情形及防篡改/只许追加', () => {
  const baseBaseline = parseLocBaseline({ maxLoc: 10, increases: [] })
  const makeApprovals = (records, pr = 42) => localApprovals({
    pr,
    env: { [APPROVAL_ENV]: 'approvals.jsonl' },
    readFile: () => records.map((r) => JSON.stringify(r)).join('\n'),
  })

  // 1. 无台账抬高 maxLoc → RED
  const noLedger = evaluateSelfWrittenCapacityIncrease({
    baseBaseline,
    headBaseline: parseLocBaseline({ maxLoc: 12, increases: [] }),
    baseLoc: 10,
    headLoc: 12,
    approvals: makeApprovals([]),
  })
  assert.equal(noLedger.ok, false)
  assert.match(noLedger.lines.join('\n'), /只许往下调.*increases/)

  // 2. 台账申报 lines > 实测增量（虚报余量）→ RED（即使有审批也不放行）
  const paddedHead = parseLocBaseline({ maxLoc: 13, increases: [LEDGER_ENTRY({ lines: 3 })] })
  const paddedSubject = selfWrittenLocApprovalSubject(baseBaseline, paddedHead)
  const padded = evaluateSelfWrittenCapacityIncrease({
    baseBaseline,
    headBaseline: paddedHead,
    baseLoc: 10,
    headLoc: 12,
    approvals: makeApprovals([{ pr: 42, kind: 'self-written-loc-increase', name: SELF_WRITTEN_LOC_FILE, sha256: paddedSubject.fingerprint }]),
  })
  assert.equal(padded.ok, false)
  assert.match(padded.lines.join('\n'), /申报新增 3 行.*超过实际测量增量 2 行.*禁止虚报余量/)

  // 2b. maxLoc 增量 > 台账申报 lines（未覆盖部分）→ RED
  const underCoveredHead = parseLocBaseline({ maxLoc: 13, increases: [LEDGER_ENTRY({ lines: 2 })] })
  const underCovered = evaluateSelfWrittenCapacityIncrease({
    baseBaseline,
    headBaseline: underCoveredHead,
    baseLoc: 10,
    headLoc: 13,
    approvals: makeApprovals([]),
  })
  assert.equal(underCovered.ok, false)
  assert.match(underCovered.lines.join('\n'), /上调 3 行.*超过 increases 台账申报的 2 行/)

  // 3. 合法台账但缺协调确认记录 → RED（本机模式） / 警告放行（CI 模式）
  const validHead = parseLocBaseline({ maxLoc: 12, increases: [LEDGER_ENTRY({ lines: 2 })] })
  const noApproval = evaluateSelfWrittenCapacityIncrease({
    baseBaseline,
    headBaseline: validHead,
    baseLoc: 10,
    headLoc: 12,
    approvals: makeApprovals([]),
  })
  assert.equal(noApproval.ok, false)
  assert.match(noApproval.lines.join('\n'), /缺少协调确认记录.*self-written-loc-increase/)
  const ciPending = evaluateSelfWrittenCapacityIncrease({
    baseBaseline,
    headBaseline: validHead,
    baseLoc: 10,
    headLoc: 12,
    approvals: ciApprovals,
  })
  assert.equal(ciPending.ok, true)
  assert.equal(ciPending.state, 'pending-approval')
  assert.match(ciPending.lines.join('\n'), /待协调确认/)

  // 4. 合法台账 + 匹配协调确认记录（lines <= actual）→ GREEN
  const validSubject = selfWrittenLocApprovalSubject(baseBaseline, validHead)
  const approved = evaluateSelfWrittenCapacityIncrease({
    baseBaseline,
    headBaseline: validHead,
    baseLoc: 10,
    headLoc: 12,
    approvals: makeApprovals([{ pr: 42, kind: 'self-written-loc-increase', name: SELF_WRITTEN_LOC_FILE, sha256: validSubject.fingerprint }]),
  })
  assert.equal(approved.ok, true)
  assert.equal(approved.state, 'approved')
  assert.match(approved.lines.join('\n'), /协调已确认/)

  // 4b. 审批后改动台账内容 → 哈希不匹配 → RED
  const tamperedHead = parseLocBaseline({ maxLoc: 12, increases: [LEDGER_ENTRY({ lines: 2, whyNotIntegrated: '改了理由' })] })
  const tampered = evaluateSelfWrittenCapacityIncrease({
    baseBaseline,
    headBaseline: tamperedHead,
    baseLoc: 10,
    headLoc: 12,
    approvals: makeApprovals([{ pr: 42, kind: 'self-written-loc-increase', name: SELF_WRITTEN_LOC_FILE, sha256: validSubject.fingerprint }]),
  })
  assert.equal(tampered.ok, false)
  assert.match(tampered.lines.join('\n'), /缺少协调确认记录/)

  // 5. 下调 maxLoc（无台账、无协调确认）→ GREEN
  const lowered = evaluateSelfWrittenCapacityIncrease({
    baseBaseline,
    headBaseline: parseLocBaseline({ maxLoc: 8, increases: [] }),
    baseLoc: 10,
    headLoc: 8,
    approvals: makeApprovals([]),
  })
  assert.equal(lowered.ok, true)
  assert.equal(lowered.state, 'ok')

  // 附加：历史台账只许追加，删除或改写 → RED
  const withHistory = parseLocBaseline({ maxLoc: 12, increases: [LEDGER_ENTRY({ id: 'hist-1', lines: 2 })] })
  const deleted = evaluateSelfWrittenCapacityIncrease({
    baseBaseline: withHistory,
    headBaseline: parseLocBaseline({ maxLoc: 10, increases: [] }),
  })
  assert.equal(deleted.ok, false)
  assert.match(deleted.lines.join('\n'), /删除了历史 increases 台账条目 hist-1/)
  const mutated = evaluateSelfWrittenCapacityIncrease({
    baseBaseline: withHistory,
    headBaseline: parseLocBaseline({ maxLoc: 10, increases: [LEDGER_ENTRY({ id: 'hist-1', lines: 1 })] }),
  })
  assert.equal(mutated.ok, false)
  assert.match(mutated.lines.join('\n'), /改写了历史 increases 台账条目 hist-1/)
  assert.throws(() => parseLocBaseline({ maxLoc: 10, increases: [LEDGER_ENTRY({ lines: 0 })] }), /正整数/)
  assert.throws(() => parseLocBaseline({ maxLoc: 10, increases: [LEDGER_ENTRY({ alternativesChecked: [{ name: 'lib', source: '口头说查过' }] })] }), /没有出处/)
})

test('端到端：check-self-written CLI + coord-approve --self-written-loc 覆盖全部 5 种情形', (t) => {
  const { root, write } = fixture(t, 2)
  const file = 'electron/agentLane/ledgerCapSample.ts'
  write(SELF_WRITTEN_FILE, JSON.stringify(registry({ entries: [{ ...ENTRY, paths: [file] }] })))
  write('electron/productionRun/shotSpendSeed.ts', 'export const seed = 1\n')
  write(file, 'export const a = 1\nexport const b = 2\n')
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', 'base')
  const base = git(root, 'rev-parse', 'HEAD').trim()
  git(root, 'update-ref', 'refs/remotes/origin/main', base)
  const approvalsFile = path.join(root, '.local-approvals.jsonl')
  const run = (extraEnv = {}) => spawnSync(process.execPath, [path.join(here, 'check-self-written.mjs')], {
    encoding: 'utf8',
    env: { ...process.env, CI: '', [APPROVAL_ENV]: '', SELF_WRITTEN_REPO_ROOT: root, SELF_WRITTEN_BASE_REF: base, ...extraEnv },
  })
  const gitAt = (args) => git(root, ...args)

  // 1. 抬高 maxLoc 但无台账 → RED
  write(file, 'export const a = 1\nexport const b = 2\nexport const c = 3\nexport const d = 4\n')
  write(baseline, JSON.stringify({ maxLoc: 4, increases: [] }))
  git(root, 'commit', '-qam', 'raise without ledger')
  const r1 = run()
  assert.equal(r1.status, 1)
  assert.match(r1.stderr, /只许往下调.*increases/)

  // 2. 有台账但虚报 lines > 实测增量 → RED（coord-approve 同样拒绝签发）
  write(baseline, JSON.stringify({ maxLoc: 5, increases: [LEDGER_ENTRY({ lines: 3 })] }))
  git(root, 'commit', '-qam', 'raise with padded ledger')
  const r2 = run()
  assert.equal(r2.status, 1)
  assert.match(r2.stderr, /申报新增 3 行.*超过实际测量增量 2 行/)
  assert.throws(
    () => buildApproval({ argv: ['--pr', '99', '--self-written-loc', '--head', git(root, 'rev-parse', 'HEAD').trim()], git: gitAt, fetch: false }),
    /超过实际测量增量 2 行/,
  )

  // 3. 合法台账（lines == actual == 2），无协调确认 → RED
  write(baseline, JSON.stringify({ maxLoc: 4, increases: [LEDGER_ENTRY({ lines: 2 })] }))
  git(root, 'commit', '-qam', 'raise with valid ledger')
  const headSha = git(root, 'rev-parse', 'HEAD').trim()
  const r3 = run()
  assert.equal(r3.status, 1)
  assert.match(r3.stderr, /缺少协调确认记录/)
  // CI 读不到本机文件 → 打印待协调确认警告，不硬拦 CI
  const r3Ci = run({ CI: 'true', [APPROVAL_ENV]: '' })
  assert.equal(r3Ci.status, 0, r3Ci.stderr)
  assert.match(r3Ci.stderr, /待协调确认/)

  // 4. 协调签发匹配记录后 → GREEN
  const record = buildApproval({ argv: ['--pr', '99', '--self-written-loc', '--head', headSha, '--note', 'approved'], git: gitAt, fetch: false })
  assert.equal(record.kind, 'self-written-loc-increase')
  fs.writeFileSync(approvalsFile, `${JSON.stringify(record)}\n`)
  const r4 = run({ [APPROVAL_ENV]: approvalsFile, SELF_WRITTEN_PR: '99' })
  assert.equal(r4.status, 0, r4.stderr)
  assert.match(r4.stderr, /协调已确认/)

  // 5. 下调 maxLoc（无台账、无审批）→ GREEN
  write(file, 'export const a = 1\n')
  write(baseline, JSON.stringify({ maxLoc: 1, increases: [] }))
  git(root, 'commit', '-qam', 'lower maxLoc')
  const r5 = run()
  assert.equal(r5.status, 0, r5.stderr)
})

test('A5 登记身份、组路由及边界数量，空 entries 不等于空根', () => {
  const dir = 'docs/engineering/self-written'
  const root = { path: 'src/shot.ts', reason: '只表达本产品镜头的领域规则' }
  const meta = { _comment: ['test'], enforceFrom: '2026-01-01', schemaVersion: 1, genericZones: [] }
  const encode = value => JSON.stringify(value, null, 2) + '\n'
  function decode(extra, mode = '100644') {
    const files = { '_meta.json': meta, 'roots.src.json': [root], ...extra }
    const rows = new Map([[dir, { mode: '040000', type: 'tree' }]])
    const texts = new Map()
    for (const [name, value] of Object.entries(files)) {
      const file = dir + '/' + name
      rows.set(file, { mode, type: mode === '160000' ? 'commit' : 'blob' })
      texts.set(file, typeof value === 'string' ? value : encode(value))
    }
    return decodeSelfWrittenTree({ rows, read: () => texts })
  }
  for (const count of [1, 3, 538, 539]) {
    const roots = Array.from({ length: count }, (_, i) => ({ ...root, path: 'src/shot' + i + '.ts' }))
    const reg = decode({ 'roots.src.json': roots })
    assert.equal(reg.domainRoots.length, count)
    assert.deepEqual(reg.entries, [])
  }
  const one = { ...ENTRY, id: 'one' }
  const two = { ...ENTRY, id: 'two' }
  assert.deepEqual(decode({ 'entry.two.json': two, 'entry.one.json': one }).entries, [one, two])
  for (const [extra, reason] of [
    [{ 'roots.src.json': [] }, /空组/],
    [{ 'roots.src.json': [root, root] }, /重复.*shot/],
    [{ 'roots.other.json': [root] }, /roots.src.json/],
    [{ 'roots.src.json': [{ ...root, path: 'src/../escape.ts' }] }, /路径/],
    [{ 'roots.src.a.json': ['A', 'a'].map(part => ({ ...root, path: 'src/' + part + '/shot.ts' })) }, /碰撞/],
    [{ 'entry.not-one.json': one }, /entry.one.json/],
    [{ 'entry.one.json': '{"id":"x","\\u0069d":"one"}' }, /重复.*id/],
    [{ '_meta.json': { ...meta, entries: [] } }, /entries/],
    [{ '_meta.json': { ...meta, schemaVersion: 2 } }, /schemaVersion/],
    [{ 'rogue.json': {} }, /rogue/],
  ]) assert.throws(() => decode(extra), reason)
  for (const mode of ['120000', '160000']) assert.throws(() => decode({}, mode), /普通文件/)
})
