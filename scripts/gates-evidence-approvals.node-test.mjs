// V-gates 复验（2026-10-21，PR #1266 第 2 轮）的反例：PR 不能自己给自己开绿灯。
// 统一原则：合同类数据（性能预算政策、拍板清单）不能由 PR 自己批准，只能来自 base，或来自协调在本机留下的确认记录；
// 实现线合理会改的「实现状态」字段（status / assertions / owner）照常允许。
// 全部跑完整 evaluatePrBody（CI 入口 = 默认 ci 确认口径；本机入口 = merge-preflight 的 local 口径），不只测解析函数。
//   B1 PR 改自己的场景文件放宽性能判据   B2 空元素认领   B3 src/design 下新增 tsx 套例外   B4 自造未批准的清单
//   S1 docs/evidence 只许非可执行类型   S3 验收线精确匹配   S5 非法日期按严格   S6 「不通过」单独反例   S7 路径分类
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { REPO_ROOT } from './check-board-parity.mjs'
import { buildApproval } from './coord-approve.mjs'
import { checkBoardClaim, checkIndependentAcceptance, evaluatePrBody } from './pr-body-criteria.mjs'
import { checkRoutingEvidence, inferRoutes } from './pr-judgement-lib.mjs'
import { pinScenarioPolicy } from './perf-scenarios-lib.mjs'
import { boardApprovalSubject, checkSuppressionContracts, ciApprovals, localApprovals, pushApprovals, suppressionApprovalSubject } from './lib/coordApprovals.mjs'
import { gitPaths } from './lib/gitPaths.mjs'
import { readTreeTexts } from './lib/walkthroughBaselineGuard.mjs'
import { boardsAtHead, checkHeadAncestry, isRepoRelativeRef } from './lib/prEvidenceInputs.mjs'
import { knownScenarios, scenarioPolicyHash } from './perf-scenarios-lib.mjs'
import { evidenceJudgementEnforced } from './pr-judgement-lib.mjs'

const HEAD = 'abcdef1234567890abcdef1234567890abcdef12'
const CREATED = '2026-10-23T00:00:00Z'
const text = (result) => result.lines.join('\n')

// ── 夹具 ─────────────────────────────────────────────────────────────────────────────────────────────────────
const TABLE = {
  effectiveFrom: '2000-01-01',
  categories: {
    ui: { label: '新界面 / 改交互', evidence: [] },
    perf: { label: '新增功能 / 性能', evidence: [{ id: 'perf-scenario', label: '性能场景', tool: 'perf:scenarios' }] },
  },
  pathRules: [
    { category: 'ui', legacy: '新界面', pattern: '^src/design/' },
    { category: 'ui', legacy: '新界面', pattern: '^src/.*\\.tsx$', added: true },
    { category: 'ui', pattern: '^src/.*\\.tsx$', exclude: '^src/devlab/' },
    { category: 'perf', pattern: '^src/workbench/generationCanvas/' },
  ],
  evidenceJudgement: {
    effectiveFrom: '2026-10-22',
    boardClaimExceptions: [
      { id: 'pure-bugfix', label: '纯 bug 修复' },
      { id: 'single-element-restyle', label: '只改单个已有元素的样子' },
    ],
  },
}
const CARD = [
  '## 设计卡',
  '线/负责人：I-x',
  '| ★1 用户怎么用 | 谁在什么时刻 | 创作者点了按钮没有反应以便当场修好它 | 人工 |',
  '| ★2 谁说了算 | 状态归谁 | 状态归现有面板，不新增第二份状态 | door-map |',
  '| ★3 一致与复用 | 同类别处 | 复用现有按钮，没有第二份定义 | git grep |',
  '| ★4 全状态 | 每个状态 | 空 加载 成功 失败 各一句话 | 截图 |',
  '| 5 中途表 | 打断 | 关窗时不丢状态，回执在账本里留痕 | 脚本 |',
  '| 6 外部数据与失败 | 外部来源 | 没有外部数据，失败时提示重试 | 文档 |',
  '| 7 性能预算 | 规模 | 不适用：本改动不碰渲染热路径 | 人工 |',
  '| 8 真实条件 | 条件 | Windows 英文界面最小窗口已跑 | 截图 |',
  '| ★9 验收与回滚 | 验收 | 另一条线跑冒烟，回滚 revert 本提交 | 命令 |',
  '### 功能分类',
  '- [x] 新界面 / 改交互',
  '- [x] 新增功能 / 性能',
  '## 独立验收',
  '- 验收线：V-x', '- 报告：D:/Nomi-coord-state/reports/V-x.md', '- 报告首行：通过：核对完成', '- 验收 HEAD：abcdef1', '实现线：I-x',
].join('\n')
const NOT_APPLICABLE_PERF = '## 验收证据\n- perf-scenario：不适用：只改了一个按钮的事件绑定，不碰规模'
const ELEMENT = (overrides = {}) => ({ id: 'a', label: '按钮', anchor: `[data-board="${overrides.id ?? 'a'}"]`, states: ['selected'], status: 'missing', owner: '#1', ...overrides })
const evalBody = (body, { files, scenarios = { ids: [], byId: new Map(), problems: [] }, evidence = {} } = {}) => evaluatePrBody({
  body, files, createdAt: CREATED, table: TABLE, scenarios,
  evidence: { headSha: HEAD, readReport: () => undefined, readRaw: () => null, boards: null, baseBoards: null, approvals: ciApprovals, ...evidence },
})
const tsxModified = [{ path: 'src/workbench/Foo.tsx', status: 'M' }]
const withApprovals = (records, pr = 7) => localApprovals({ pr, env: { NOMI_COORD_APPROVALS: 'approvals.jsonl' }, readFile: () => records.map((record) => JSON.stringify(record)).join('\n') })
const noRecords = () => localApprovals({ pr: 7, env: { NOMI_COORD_APPROVALS: 'approvals.jsonl' }, readFile: () => '' })

// ── B1 性能政策不能由 PR 自己放宽 ───────────────────────────────────────────────────────────────────────────────
const sc = (overrides = {}) => ({
  id: 'sample-type', feature: '样例：连续输入', script: 'tests/perf/canvas-scale-bench.mjs', args: [], scale: '300 个节点', metrics: ['response'],
  budget: 100, budgetStatus: 'approved', budgetStatistic: 'p95', baseline: { median: 20, p95: 90, runs: 5, machine: 'm', date: '2026-10-20', commit: 'abc1234' }, ...overrides,
})
const scenarioFiles = (base, head) => knownScenarios({
  baseEntries: base ? [{ file: 'tests/perf/scenarios/sample-type.json', data: base }] : [],
  prFiles: head ? [{ file: 'tests/perf/scenarios/sample-type.json', content: JSON.stringify(head) }] : [],
})
const RAW_127 = JSON.stringify({ machine: 'm', commit: 'abc1234', date: '2026-10-21', runs: 5, results: [{ id: 'sample-type', metrics: { response: { runs: 5, median: 20, p95: 127 } }, budget: 100, verdict: { status: 'ok' } }] })
const perfBody = `${CARD}\n## 验收证据\n- perf-scenario：sample-type 中位数 20 / p95 127 / 预算 100 / 原始结果 tests/perf/results/sample-type.json\n- ui-mockup：未验证：工具未建`
const perfFiles = [{ path: 'src/workbench/generationCanvas/x.ts', status: 'M' }, { path: 'tests/perf/scenarios/sample-type.json', status: 'M' }]
const perfRun = (known, approvals) => evalBody(perfBody.replace(/## 独立验收[\s\S]*?实现线：I-x\n?/, ''), { files: perfFiles, scenarios: known, evidence: { readRaw: () => RAW_127, approvals } })
const perfBudgetRun = (known, approvals) => {
  const pinned = pinScenarioPolicy(known, approvals)
  const evidence = checkRoutingEvidence(perfBody, ['perf'], TABLE, CREATED, pinned.known, { readRaw: () => RAW_127 })
  return { blocked: pinned.blocked || !evidence.ok, lines: [...pinned.lines, ...evidence.lines] }
}

test('B1·可信 base 的场景比 p95、p95 127 超预算 100：红（基线对照）', () => {
  const result = perfBudgetRun(scenarioFiles(sc(), null), ciApprovals)
  assert.equal(result.blocked, true, text(result))
  assert.match(text(result), /p95 127/)
})

test('B1·PR 把同一场景改成按中位数比（放宽）：CI 入口仍按 base 判红并提示待协调确认；本机入口没有确认记录红', () => {
  const relaxed = sc({ budgetStatistic: 'median' })
  const ci = perfBudgetRun(scenarioFiles(sc(), relaxed), ciApprovals)
  assert.equal(ci.blocked, true, text(ci))
  assert.match(text(ci), /待协调确认/)
  const local = perfRun(scenarioFiles(sc(), relaxed), noRecords())
  assert.equal(local.blocked, true)
  assert.match(text(local), /没有协调确认记录/)
  assert.match(text(local), /coord-approve\.mjs --pr 7 --perf sample-type/)
})

test('B1·改预算 / p95Budget / 欠账 / 噪声基线 / 主指标放宽，同样按 base 判', () => {
  for (const relaxed of [sc({ budget: 200 }), sc({ budgetStatistic: 'median', p95Budget: 500 }), sc({ budgetDebt: { owner: 'P-x', state: 'assigned', note: '先欠着不修', since: '2026-10-21' }, baseline: { median: 20, p95: 127, runs: 5, machine: 'm', date: 'd', commit: 'c' } }), sc({ metrics: ['longTasks'] })]) {
    const result = perfBudgetRun(scenarioFiles(sc(), relaxed), ciApprovals)
    assert.equal(result.blocked, true, `${JSON.stringify(relaxed).slice(0, 80)}\n${text(result)}`)
  }
})

test('B1·协调确认过（哈希对上）才用 PR head 的政策；内容确认后又改了 → 哈希对不上，重新判红', () => {
  const relaxed = sc({ budgetStatistic: 'median' })
  const record = { pr: 7, kind: 'perf-policy', name: 'sample-type', sha256: scenarioPolicyHash(relaxed), at: '2026-10-22T00:00:00Z', note: '协调看过：这个指标本身就是每轮 p95' }
  const approved = perfRun(scenarioFiles(sc(), relaxed), withApprovals([record]))
  assert.equal(approved.blocked, false, text(approved))
  assert.match(text(approved), /协调已确认/)
  const edited = perfRun(scenarioFiles(sc(), sc({ budgetStatistic: 'median', budget: 400 })), withApprovals([record]))
  assert.equal(edited.blocked, true, text(edited))
  const otherPr = perfRun(scenarioFiles(sc(), relaxed), withApprovals([{ ...record, pr: 8 }]))
  assert.equal(otherPr.blocked, true, '别的 PR 的确认记录不算')
})

test('B1·实现线合理会改的字段（feature 描述、基线的机器 / 日期）不要求确认', () => {
  const result = perfRun(scenarioFiles(sc(), sc({ feature: '换了一句描述', baseline: { median: 20, p95: 90, runs: 5, machine: 'other', date: '2026-10-22', commit: 'def5678' } })), noRecords())
  assert.doesNotMatch(text(result), /性能场景.*(?:待协调确认|没有协调确认记录)/)
})

test('B1·PR 新增的场景：预算由 PR 自己定，必须协调确认——本机没有记录红、CI 只提示、有记录绿', () => {
  const brandNew = sc({ budgetStatistic: 'median' })
  const ci = perfRun(scenarioFiles(null, brandNew), ciApprovals)
  assert.match(text(ci), /待协调确认/)
  assert.equal(ci.blocked, false, text(ci))
  const local = perfRun(scenarioFiles(null, brandNew), noRecords())
  assert.equal(local.blocked, true)
  assert.match(text(local), /PR 新增的场景/)
  const record = { pr: 7, kind: 'perf-policy', name: 'sample-type', sha256: scenarioPolicyHash(brandNew), at: 'x', note: '' }
  assert.equal(perfRun(scenarioFiles(null, brandNew), withApprovals([record])).blocked, false)
})

test('B1·本机确认记录文件没设环境变量 / 读不到 → 需要确认的项红，不当没有要求', () => {
  const relaxed = sc({ budgetStatistic: 'median' })
  const unset = perfRun(scenarioFiles(sc(), relaxed), localApprovals({ pr: 7, env: {} }))
  assert.equal(unset.blocked, true)
  assert.match(text(unset), /NOMI_COORD_APPROVALS/)
  const unreadable = perfRun(scenarioFiles(sc(), relaxed), localApprovals({ pr: 7, env: { NOMI_COORD_APPROVALS: 'D:/nope.jsonl' }, readFile: () => { throw new Error('ENOENT') } }))
  assert.equal(unreadable.blocked, true)
})

// ── B2 空认领 ───────────────────────────────────────────────────────────────────────────────────────────────
const boardsOf = (manifest, name = 'Foo') => ({ [name]: manifest })
const FOO = { board: 'Foo', elements: [ELEMENT({ status: 'implemented', assertions: ['x'] }), ELEMENT({ id: 'b', status: 'implemented', assertions: ['x'] })] }
const claimBody = (claim) => `${CARD.split('## 独立验收')[0]}\n## 拍板图\n${claim}\n${NOT_APPLICABLE_PERF}`

test('B2·空认领（空串 / 逗号 / 中文逗号 / 顿号 / 空白的各种组合）不算认领：checkBoardClaim 判红', () => {
  const inferred = inferRoutes(tsxModified, '', TABLE)
  for (const junk of [',', '，', '、', ' , ', '，，、', ', ，、 ', '、、、,', ' ，  ,']) {
    const result = checkBoardClaim(claimBody(`- Foo: ${junk}`), { inferred, files: tsxModified, strict: true, table: TABLE, boards: boardsOf(FOO) })
    assert.equal(result.ok, false, `${JSON.stringify(junk)}\n${text(result)}`)
    assert.match(text(result), /没有元素 id|没有合法的元素 id/)
  }
  const ok = checkBoardClaim(claimBody('- Foo: a、 b'), { inferred, files: tsxModified, strict: true, table: TABLE, boards: boardsOf(FOO), baseBoards: boardsOf(FOO) })
  assert.equal(ok.ok, true, text(ok))
})

test('B2·认领里夹着非法的 id（带引号 / 斜杠）→ 红', () => {
  const inferred = inferRoutes(tsxModified, '', TABLE)
  const result = checkBoardClaim(claimBody('- Foo: a, "b";rm'), { inferred, files: tsxModified, strict: true, table: TABLE, boards: boardsOf(FOO) })
  assert.equal(result.ok, false)
})

// ── B3 新增生产 tsx 不许用例外（含 src/design/components）；改令牌可以 ───────────────────────────────────────────
const exceptionBody = (reason = '只调整了一个令牌的颜色值，不增删元素') => `${CARD.split('## 独立验收')[0]}\n## 独立验收\n- 验收线：V-x\n- 报告：D:/Nomi-coord-state/reports/V-x.md\n- 报告首行：通过：核对完成\n- 验收 HEAD：abcdef1\n实现线：I-x\n## 拍板图\n- 不适用：single-element-restyle：${reason}\n${NOT_APPLICABLE_PERF}`

test('B3·新增 src/design/components/NewPanel.tsx + 例外 → 红；新增 src/workbench 下同理 → 红', () => {
  for (const file of ['src/design/components/NewPanel.tsx', 'src/workbench/NewPanel.tsx', 'src/design/NewThing.tsx']) {
    const files = [{ path: file, status: 'A' }]
    const result = checkBoardClaim(exceptionBody(), { inferred: inferRoutes(files, '', TABLE), files, strict: true, table: TABLE })
    assert.equal(result.ok, false, `${file}\n${text(result)}`)
    assert.match(text(result), /新增了界面文件/)
  }
})

test('B3·只改令牌 / 样式（改动已有文件）可以用例外 → 绿；新增的测试文件、devlab 不算新界面', () => {
  const tokens = evalBody(exceptionBody(), { files: [{ path: 'src/design/tokens.ts', status: 'M' }, { path: 'src/design/components/Button.tsx', status: 'M' }] })
  assert.equal(tokens.blocked, false, text(tokens))
  const testOnly = evalBody(exceptionBody(), { files: [{ path: 'src/workbench/Foo.tsx', status: 'M' }, { path: 'src/workbench/Foo.test.tsx', status: 'A' }, { path: 'src/devlab/Lab.tsx', status: 'A' }] })
  assert.equal(testOnly.blocked, false, text(testOnly))
})

test('B3·理由是重复字符（哈哈哈哈哈哈哈哈）→ 红（S2）', () => {
  assert.equal(checkBoardClaim(exceptionBody('哈哈哈哈哈哈哈哈'), { inferred: inferRoutes(tsxModified, '', TABLE), files: tsxModified, strict: true, table: TABLE }).ok, false)
})

// ── B4 清单的批准身份 ───────────────────────────────────────────────────────────────────────────────────────
const claimFoo = (extra = '') => claimBody(`- Foo: a${extra}`)
const evidenceFor = (head, base, approvals) => ({ boards: head, baseBoards: base, approvals })

test('B4·PR 自造一份新板（base 上没有）认领自己：本机没有确认记录红、CI 只提示待确认', () => {
  const fake = { board: 'Fake', stage: 'built', elements: [ELEMENT({ status: 'implemented', assertions: ['x'] })] }
  const body = claimBody('- Fake: a')
  const ci = evalBody(body, { files: tsxModified, evidence: evidenceFor(boardsOf(fake, 'Fake'), {}, ciApprovals) })
  assert.equal(ci.blocked, false, text(ci))
  assert.match(text(ci), /待协调确认/)
  const local = evalBody(body, { files: tsxModified, evidence: evidenceFor(boardsOf(fake, 'Fake'), {}, noRecords()) })
  assert.equal(local.blocked, true)
  assert.match(text(local), /是 PR 新增的板/)
  assert.match(text(local), /coord-approve\.mjs --pr 7 --board Fake/)
})

test('B4·协调确认过新板（哈希对上）→ 绿；确认后板内容又改了 → 红', () => {
  const fake = { board: 'Fake', stage: 'built', elements: [ELEMENT({ status: 'implemented', assertions: ['x'] })] }
  const subject = boardApprovalSubject('Fake', null, fake)
  const record = { pr: 7, kind: 'board', name: 'Fake', sha256: subject.fingerprint, at: 'x', note: '' }
  const run = (manifest, records) => evalBody(claimBody('- Fake: a'), { files: tsxModified, evidence: evidenceFor(boardsOf(manifest, 'Fake'), {}, withApprovals(records)) })
  assert.equal(run(fake, [record]).blocked, false)
  const edited = { ...fake, elements: [ELEMENT({ status: 'implemented', assertions: ['x'], label: '确认之后偷偷改了的按钮' })] }
  assert.equal(run(edited, [record]).blocked, true)
})

test('B4·给已有的板新增元素 / 改了元素合同：要确认；只更新实现状态（status / assertions / owner）：不用确认', () => {
  const base = boardsOf({ board: 'Foo', elements: [ELEMENT({ status: 'missing' })] })
  const advance = boardsOf({ board: 'Foo', elements: [ELEMENT({ status: 'implemented', assertions: ['x'], owner: '#2' })] })
  const ok = evalBody(claimFoo(), { files: tsxModified, evidence: evidenceFor(advance, base, noRecords()) })
  assert.equal(ok.blocked, false, text(ok))
  const added = boardsOf({ board: 'Foo', elements: [ELEMENT({ status: 'implemented', assertions: ['x'] }), ELEMENT({ id: 'new', status: 'implemented', assertions: ['x'] })] })
  const addedRun = evalBody(claimFoo(', new'), { files: tsxModified, evidence: evidenceFor(added, base, noRecords()) })
  assert.equal(addedRun.blocked, true, text(addedRun))
  assert.match(text(addedRun), /新增了元素（new）/)
  const rewritten = boardsOf({ board: 'Foo', elements: [ELEMENT({ status: 'implemented', assertions: ['x'], anchor: '未定' })] })
  assert.equal(evalBody(claimFoo(), { files: tsxModified, evidence: evidenceFor(rewritten, base, noRecords()) }).blocked, true, '改了元素的候选 = 改了合同')
  const dropped = boardsOf({ board: 'Foo', elements: [ELEMENT({ status: 'dropped', userDecision: { quote: '随便写一句话', date: '2026-10-22' } })] })
  assert.equal(evalBody(claimFoo(), { files: tsxModified, evidence: evidenceFor(dropped, base, noRecords()) }).blocked, true, 'PR 自己写一句用户原话就放弃元素 = 改了合同')
})

test('B4·本机确认记录读不到（环境变量没设）时，需要确认的认领红', () => {
  const fake = { board: 'Fake', stage: 'built', elements: [ELEMENT({ status: 'implemented', assertions: ['x'] })] }
  const result = evalBody(claimBody('- Fake: a'), { files: tsxModified, evidence: evidenceFor(boardsOf(fake, 'Fake'), {}, localApprovals({ pr: 7, env: {} })) })
  assert.equal(result.blocked, true)
  assert.match(text(result), /NOMI_COORD_APPROVALS/)
})

test('B4·用真实 git 读 PR head / base：PR 自己新增的板在 base 读不到、在 head 读得到，批准看协调记录', () => {
  const root = fs.mkdtempSync(path.join(process.env.TEMP || os.tmpdir(), 'gates-approve-'))
  try {
    const g = (...args) => { const run = spawnSync('git', args, { cwd: root, encoding: 'utf8' }); assert.equal(run.status, 0, run.stderr); return run.stdout.trim() }
    const gitFn = (args) => { const run = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 26 }); if (run.status !== 0) { const error = new Error(run.stderr); error.status = run.status; throw error } return run.stdout }
    g('init', '-q', '-b', 'main'); g('config', 'user.email', 't@t'); g('config', 'user.name', 't'); g('config', 'commit.gpgsign', 'false')
    fs.mkdirSync(path.join(root, 'tests/perf/scenarios'), { recursive: true }); fs.writeFileSync(path.join(root, 'tests/perf/scenarios/sample-type.json'), JSON.stringify(sc()))
    g('add', '-A'); g('commit', '-q', '-m', 'base'); g('update-ref', 'refs/remotes/origin/main', 'HEAD'); const base = g('rev-parse', 'HEAD')
    g('checkout', '-q', '-b', 'pr')
    fs.mkdirSync(path.join(root, 'docs/design/boards/2026-10-23'), { recursive: true })
    fs.writeFileSync(path.join(root, 'docs/design/boards/2026-10-23/NewBoard.board.json'), JSON.stringify({ board: 'NewBoard', elements: [ELEMENT()] }))
    fs.writeFileSync(path.join(root, 'tests/perf/scenarios/sample-type.json'), JSON.stringify(sc({ budget: 999 })))
    g('add', '-A'); g('commit', '-q', '-m', 'pr'); const head = g('rev-parse', 'HEAD')
    const boardRecord = buildApproval({ argv: ['--pr', '7', '--board', 'NewBoard', '--head', head, '--note', '看过'], git: gitFn, now: () => 'T', fetch: false })
    const heads = boardsAtHead({ git: gitFn, sha: head })
    assert.equal(boardRecord.sha256, boardApprovalSubject('NewBoard', null, heads.NewBoard).fingerprint)
    assert.equal(boardsAtHead({ git: gitFn, sha: base }).NewBoard, undefined)
    const perfRecord = buildApproval({ argv: ['--pr', '7', '--perf', 'sample-type', '--head', head], git: gitFn, now: () => 'T', fetch: false })
    assert.equal(perfRecord.sha256, scenarioPolicyHash(sc({ budget: 999 })))
    const approvals = withApprovals([boardRecord, perfRecord])
    assert.equal(approvals.lookup('board', 'NewBoard', boardRecord.sha256), true)
    assert.equal(approvals.lookup('perf-policy', 'sample-type', scenarioPolicyHash(sc())), false, '拿 base 的哈希冒充不行')
    assert.throws(() => buildApproval({ argv: ['--pr', '7', '--board', 'Ghost', '--head', head], git: gitFn, fetch: false }), /没有/)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

// ── S1 docs/evidence 只许非可执行类型 ───────────────────────────────────────────────────────────────────────
function ancestryRepo(t) {
  const root = fs.mkdtempSync(path.join(process.env.TEMP || os.tmpdir(), 'gates-s1-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const g = (...args) => { const run = spawnSync('git', args, { cwd: root, encoding: 'utf8' }); assert.equal(run.status, 0, run.stderr); return run.stdout.trim() }
  const gitFn = (args) => { const run = spawnSync('git', args, { cwd: root, encoding: 'utf8' }); if (run.status !== 0) { const error = new Error(run.stderr); error.status = run.status; throw error } return run.stdout }
  g('init', '-q', '-b', 'main'); g('config', 'user.email', 't@t'); g('config', 'user.name', 't'); g('config', 'commit.gpgsign', 'false')
  fs.writeFileSync(path.join(root, 'a.txt'), 'a\n'); g('add', '-A'); g('commit', '-q', '-m', 'base'); g('update-ref', 'refs/remotes/origin/main', 'HEAD')
  g('checkout', '-q', '-b', 'pr'); fs.writeFileSync(path.join(root, 'f.txt'), 'f\n'); g('add', '-A'); g('commit', '-q', '-m', 'feature')
  const accepted = g('rev-parse', 'HEAD')
  const addEvidence = (file, content) => { fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); fs.writeFileSync(path.join(root, file), content); g('add', '-A'); g('commit', '-q', '-m', `evidence ${file}`) }
  return { g, git: gitFn, root, accepted, addEvidence, check: () => checkHeadAncestry({ git: gitFn, accepted, head: g('rev-parse', 'HEAD') }) }
}

test('批量取证：真实提交里的空文本、中文、空格、制表符和换行，缺失对象不能错配到下一项', (t) => {
  const { g, root } = ancestryRepo(t)
  const body = '甲\n乙\n'
  fs.writeFileSync(path.join(root, 'input'), body)
  const blob = g('hash-object', '-w', '--no-filters', 'input')
  const empty = g('hash-object', '-w', '--stdin')
  // Windows 文件系统放不下这些名字。直接用 Git 树对象，不检出，不改本机路径设置。
  const odd = '中 文\t一\n二.json'
  const files = [[odd, blob], ['z.json', empty], ['duplicate.json', blob]]
  const tree = (list) => {
    const input = list.map(([name, oid]) => '100644 blob ' + oid + '\t' + name + '\0').join('')
    const result = spawnSync('git', ['mktree', '-z', '--missing'], { cwd: root, encoding: 'utf8', input })
    assert.equal(result.status, 0, result.stderr)
    return result.stdout.trim()
  }
  const collect = (list) => readTreeTexts(root, tree(list), [], /\.json$/)
  assert.deepEqual(new Map(collect(files).map(({ path: name, text }) => [name, text])), new Map([
    [odd, body], ['z.json', ''], ['duplicate.json', body],
  ]))
  assert.throws(() => collect([...files, ['absent.json', 'f'.repeat(blob.length)]]), /missing|读取|对象|git cat-file/)
})

// 走真实的 Git 取证入口，不能在夹具里预先替被测代码分好 __artboardBlobs。
const boardDir = 'docs/design/boards/2026-12-11-site-pages'
function boardSnapshots(t) {
  const { g, git, root } = ancestryRepo(t)
  return (files) => {
    for (const [name, content] of Object.entries(files)) {
      const file = path.join(root, boardDir, name)
      fs.mkdirSync(path.dirname(file), { recursive: true })
      if (content === null) fs.unlinkSync(file)
      else fs.writeFileSync(file, typeof content === 'object' ? JSON.stringify(content) : content)
    }
    g('add', '-A')
    g('commit', '-q', '-m', 'board snapshot')
    return boardsAtHead({ git, sha: g('rev-parse', 'HEAD') })
  }
}

function assertArtboardChange(name, base, head, expected) {
  const before = boardApprovalSubject(name, base[name], base[name])
  const after = boardApprovalSubject(name, base[name], head[name])
  assert.equal(after.artboardChanged, expected, name)
  assert.equal(after.needsApproval, expected, name)
  assert.equal(after.fingerprint !== before.fingerprint, expected, name)
  assert.deepEqual(after, { ...before, artboardChanged: expected, needsApproval: expected, fingerprint: after.fingerprint })
}

test('artboardChanged · 同目录分板取证，分别改 A、B 和无人引用的文件', (t) => {
  const snapshot = boardSnapshots(t)
  const base = snapshot({
    'SiteCalculator.board.json': { board: 'SiteCalculator', approval: { source: `${boardDir}/source/Main.dc.html` } },
    'SiteChangelog.board.json': { board: 'SiteChangelog', source: './source/Changelog.dc.html' },
    'source/Main.dc.html': '<main>A</main>',
    'source/Changelog.dc.html': '<main>B</main>',
    'source/other.svg': '<svg/>',
    'source/SiteCalculator.dc.html': 'same name, different source',
  })
  const a = snapshot({ 'source/Main.dc.html': '<main>A2</main>' })
  assertArtboardChange('SiteCalculator', base, a, true)
  assertArtboardChange('SiteChangelog', base, a, false)
  const b = snapshot({ 'source/Changelog.dc.html': '<main>B2</main>' })
  assertArtboardChange('SiteCalculator', a, b, false)
  assertArtboardChange('SiteChangelog', a, b, true)
  const other = snapshot({ 'source/other.svg': '<svg width="10"/>', 'source/SiteCalculator.dc.html': 'still unrelated' })
  assertArtboardChange('SiteCalculator', b, other, false)
  assertArtboardChange('SiteChangelog', b, other, false)
})

test('artboardChanged · 真正共用源图的两张板都要确认，旧板独立保留亮暗预览和画板名', (t) => {
  const snapshot = boardSnapshots(t)
  const base = snapshot({
    'SiteTopbar.board.json': { board: 'SiteTopbar', approval: { source: `${boardDir}/source/Main.dc.html` } },
    'SiteCalculator.board.json': { board: 'SiteCalculator', artboards: ['Main'], sourceBoundary: '画布索引（source/canvas.json）' },
    'Legacy.board.json': { board: 'Legacy', source: 'preview/Legacy.html' },
    'TextOnly.board.json': { board: 'TextOnly', manifestOnly: true },
    'source/Main.dc.html': '<main/>',
    'source/canvas.json': { boards: { 'Main.dc.html': {}, 'Legacy.dc.html': {} } },
    'source/Legacy.dc.html': '<main/>',
    'preview/Legacy.html': 'light',
    'preview/Legacy-dark.html': 'dark',
  })
  assert.deepEqual(Object.keys(base.SiteCalculator.__artboardBlobs).sort(), ['source/Main.dc.html', 'source/canvas.json'])
  assert.deepEqual(Object.keys(base.Legacy.__artboardBlobs).sort(), ['preview/Legacy-dark.html', 'preview/Legacy.html', 'source/Legacy.dc.html'])
  const shared = snapshot({ 'source/Main.dc.html': '<main>new</main>' })
  assertArtboardChange('SiteTopbar', base, shared, true)
  assertArtboardChange('SiteCalculator', base, shared, true)
  assertArtboardChange('Legacy', base, shared, false)
  assertArtboardChange('TextOnly', base, shared, false)
  const dark = snapshot({ 'preview/Legacy-dark.html': 'new dark' })
  assertArtboardChange('Legacy', shared, dark, true)
  assertArtboardChange('SiteCalculator', shared, dark, false)
})

test('artboardChanged · 预览跟随 dc-import、样式链接和背景图，忽略外链、注释与越界路径', (t) => {
  const snapshot = boardSnapshots(t)
  const base = snapshot({
    'Detail.board.json': { board: 'Detail', preview: 'preview\\nested\\card.html', source: '../source/unused.svg' },
    'Other.board.json': { board: 'Other', approval: { canvas: '预览 preview/other.jpg' } },
    'preview/nested/card.html': `<dc-import name="Prompt"></dc-import>
      <!-- <img src="../../source/unused.svg"> --><img src="https://example.org/source/unused.svg">`,
    'source/Prompt.dc.html': '<link href="./theme.css">',
    'source/theme.css': 'body {background: url(../preview/bg.webp)}',
    'source/unused.svg': '<svg/>',
    'preview/bg.webp': 'background',
    'preview/other.jpg': 'other',
  })
  assert.deepEqual(Object.keys(base.Detail.__artboardBlobs).sort(),
    ['preview/bg.webp', 'preview/nested/card.html', 'source/Prompt.dc.html', 'source/theme.css'])
  const changed = snapshot({ 'preview/bg.webp': 'new background' })
  assertArtboardChange('Detail', base, changed, true)
  assertArtboardChange('Other', base, changed, false)
  const other = snapshot({ 'preview/other.jpg': 'changed' })
  assertArtboardChange('Detail', changed, other, false)
  assertArtboardChange('Other', changed, other, true)
})

test('artboardChanged · 单板跟随 JSON、HTML 和图片引用，处理环、越界、删除与补回', (t) => {
  const snapshot = boardSnapshots(t)
  const artboardFiles = [{ name: 'Main', source: 'source/page.json', png: 'preview/Main.png' }]
  const base = snapshot({
    'Demo.board.json': { board: 'Demo', artboardFiles },
    'source/page.json': { artboard: { dcHtml: './nested/page.dc.html' } },
    'source/nested/page.dc.html': `<a href='../page.json#top'></a><img src="../../preview/pic%201.jpg?v=1">
      <img src="../../../preview/other.svg"><img src="https://example.org/preview/other.svg">`,
    'preview/Main.png': 'direct',
    'preview/pic 1.jpg': 'nested',
    'preview/other.svg': '<svg/>',
  })
  assert.deepEqual(base.Demo.artboardFiles, artboardFiles)
  assert.deepEqual(Object.keys(base.Demo.__artboardBlobs).sort(),
    ['preview/Main.png', 'preview/pic 1.jpg', 'source/nested/page.dc.html', 'source/page.json'])
  const picture = snapshot({ 'preview/pic 1.jpg': 'changed' })
  assertArtboardChange('Demo', base, picture, true)
  const missing = snapshot({ 'source/nested/page.dc.html': null })
  assertArtboardChange('Demo', picture, missing, true)
  const unrelated = snapshot({ 'preview/pic 1.jpg': 'unreachable' })
  assertArtboardChange('Demo', missing, unrelated, false)
  const restored = snapshot({ 'source/nested/page.dc.html': '<img src="../../preview/pic%201.jpg">' })
  assertArtboardChange('Demo', unrelated, restored, true)
})

// 历史样张按实际交付分组核账。这里不用清单里的引用、文件前缀推断或被测函数生成期望值。
function expectedArtboards(dir, name, files) {
  const sources = (ids) => ids.split(' ').map((id) => `source/${id}.dc.html`)
  const light = `preview/${name}.html`
  const dark = `preview/${name}-dark.html`
  const canvas = 'source/canvas.json'
  const pngFrames = (...ids) => [canvas, ...ids.flatMap((id) => [`source/${id}.dc.html`, `preview/${id}.png`])]
  if (dir === '2026-10-08') return [light, dark, ...sources(name)]
  const libraries = {
    LibraryDrawers: 'DrawerSkill DrawerSkill-Dark DrawerPrompt DrawerPrompt-En-Dark',
    LibraryMine: 'Mine Mine-Prompt Mine-Empty',
    LibraryPointers: 'Pointers',
    LibraryStates: 'States',
    PromptDetail: 'PromptDetail PromptDetail-Mine-Dark Prompt',
    PromptLibrary: 'Prompt Prompt-Dark Prompt-En-Category',
    SkillDetail: 'SkillDetail SkillDetail-En-Dark Main',
    SkillLibrary: 'Main Skill-Dark Skill-En',
  }
  if (Object.hasOwn(libraries, name)) return [light, canvas, ...sources(libraries[name])]
  const sharedDirs = {
    ContextualEmptyNodes: ['source/ContextualEmptyNodes.html'],
    VideoNodeEdit: ['source/VideoNodeEdit.json'],
    InlineWhiteboard: [light, ...sources(name)],
    NodeTimelineToolbar: ['source/NodeTimelineToolbar.json'],
    ReferenceEntry: [light],
    AgentPermissionTiers: [],
    Director3dbox: ['source/Director3dbox.json'],
    AnnotateToAgent: [canvas, ...sources('Main D2-version-draft D3-confirm-target D4-over-limit D5-draft-node')]
      .map((file) => `docs/design/boards/2026-10-21/select-to-iterate/${file}`),
    ComposerB3: [light, canvas, ...sources('B3a-video-empty B3b-video-params B3c-video-three-refs B3d-video-first-last B3e-video-ambiguous B3f-video-switch-first-last B3g-image-empty B3h-image-three-refs B3i-image-no-ref-model B3j-model-swap B3k-compare B3l-english B3m-bar-layouts')],
    IconsF1: [light, dark, ...sources('F1a-icons-node F1b-icons-bar F1c-icons-topbar F1d-icons-empty')],
    ShotTableNode: sources('Main MainDarkEn RowsSelected Sizing Fullscreen'),
    NodePointer: [light, canvas, 'source/nomi-ds.css', ...sources('A1-anatomy A2-states A3-link A4-narrow A5-i18n-dark')],
    SpendCardQ1: [light, canvas, 'source/P1-canvas.json', 'source/nomi-ds.css',
      ...sources('Q1-flow Q1-states Q4-i18n P1-One-Zh-Wide P1-One-Zh-Narrow P1-One-En-Wide P1-One-En-Narrow P1-States-En P1-States-Zh P1-SpendCard P1-SpendCardQ1')],
    DirectorProduce: [],
    AgentIdentityRow: [light, canvas, ...sources(name)],
    AgentPersona: [light, canvas, ...sources(name)],
    ListB1: ['source/build.mjs'],
    ListDetailA1: ['source/build.mjs'],
    SiteAltLibtv: sources('AltLibtv'),
    SiteCalculator: sources('Main'),
    SiteTopbar: sources('Main'),
    SiteChangelog: sources('Changelog'),
    ModelPageV2: [...sources('ModelPageV2 ModelPageCard'), 'preview/happywan-zh-1440.jpg', 'preview/design-card-1440.jpg'],
    ModelPageV2Phone: [...sources(name), 'preview/happywan-zh-390.jpg'],
    ModelPageVariants: [...sources(name), 'preview/variants-1440.jpg'],
    P0U1AgentTopbar: pngFrames('B01-topbar', 'B02-states', 'Main'),
    P0U1WindowNarrow: pngFrames('B03-narrow', 'Main'),
    P0U1JumpToLatest: pngFrames('B04-jump'),
    P0U1FailureYield: pngFrames('B05-failure', 'B02-states'),
    P0U1CornerBall: pngFrames('B06-ball'),
    P0U1ShellSafeArea: pngFrames('B07-safe-area'),
    P0U1NarrowComposer: pngFrames('B08-narrow-composer'),
    PromptAssistInline: pngFrames('Main', 'B1-assist-canvas', 'S1-states'),
    PromptSlashMenu: pngFrames('Main', 'A1-slash-canvas', 'A2-slash-agent', 'S1-states'),
    PromptReferenceTab: ['04-name-zh-light', '05-linked-zh-light', '06-all-linked-zh-light', '07-full-zh-light', '08-complete-zh-light',
      '10-list-zh-light', '14-link-many-zh-light', '16-thirty-zh-light', '17-name-zh-dark', '19-name-en-dark'].map((frame) => `preview/${frame}.png`),
    PromptWriteTab: ['01-blank-zh-light', '02-blank-filled-zh-light', '03-clause-zh-light', '09-write-zh-light', '11-slash-list-zh-light',
      '15-unknown-shot-zh-light', '18-blank-en-light', '23-write-compare-zh-light'].map((frame) => `preview/${frame}.png`),
  }
  if (Object.hasOwn(sharedDirs, name)) return sharedDirs[name]
  // 其余各板独占一份归档，走查结果不属于样张。
  return files.filter((file) => !file.startsWith('preview/walk-result-'))
}

test('artboardChanged · 逐板核对仓库所有已提交清单与实际归档，不能漏收或串板', () => {
  const git = (args) => {
    const run = spawnSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    assert.equal(run.status, 0, run.stderr)
    return run.stdout
  }
  const sha = git(['rev-parse', 'HEAD']).trim()
  const head = boardsAtHead({ git, sha })
  const paths = gitPaths(['ls-tree', '-r', '--name-only', sha, 'docs/design/boards/'], { cwd: REPO_ROOT })
  const manifests = paths.filter((file) => file.endsWith('.board.json'))
  assert.ok(manifests.length >= 86)
  for (const file of manifests) {
    const dir = path.posix.dirname(file)
    const name = path.posix.basename(file, '.board.json')
    assert.equal(head[name]?.board, name)
    const files = paths.filter((p) => p.startsWith(dir + '/')).map((p) => p.slice(dir.length + 1))
      .filter((p) => /^(?:source|preview)\//.test(p))
    assert.deepEqual(Object.keys(head[name].__artboardBlobs ?? {}).sort(),
      expectedArtboards(path.posix.basename(dir), name, files).sort(), file)
  }
})

const archivedBoard = (dir, name) => JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'docs/design/boards', dir, `${name}.board.json`), 'utf8'))

test('artboardChanged · NodePointer 的 A2 与 SpendCardQ1 的 P1 帧分开取证，共用样式两边都算', (t) => {
  const snapshot = boardSnapshots(t)
  const base = snapshot({
    'NodePointer.board.json': archivedBoard('2026-10-23', 'NodePointer'),
    'SpendCardQ1.board.json': archivedBoard('2026-10-23', 'SpendCardQ1'),
    'preview/NodePointer.html': '<section data-board-cell="A2"></section>',
    'preview/SpendCardQ1.html': '<section data-board-cell="P1"><figure data-board-frame="One-Zh-Wide"></figure></section>',
    'source/A2-states.dc.html': '<link href="nomi-ds.css">',
    'source/A2.dc.html': 'unrelated',
    'source/Q1-flow.dc.html': '<link href="nomi-ds.css">',
    'source/P1-One-Zh-Wide.dc.html': 'approved',
    'source/P1-canvas.json': { boards: { 'One-Zh-Wide.dc.html': { x: 1 } } },
    'source/nomi-ds.css': 'original',
  })
  const a = snapshot({ 'source/A2-states.dc.html': '<link href="nomi-ds.css"><main>changed</main>' })
  assertArtboardChange('NodePointer', base, a, true)
  assertArtboardChange('SpendCardQ1', base, a, false)
  const p = snapshot({ 'source/P1-One-Zh-Wide.dc.html': 'new frame', 'source/A2.dc.html': 'unrelated edit' })
  assertArtboardChange('NodePointer', a, p, false)
  assertArtboardChange('SpendCardQ1', a, p, true)
  const layout = snapshot({ 'source/P1-canvas.json': { boards: { 'One-Zh-Wide.dc.html': { x: 2 } } } })
  assertArtboardChange('SpendCardQ1', p, layout, true)
  assertArtboardChange('NodePointer', p, layout, false)
  const shared = snapshot({ 'source/nomi-ds.css': 'new' })
  for (const name of ['NodePointer', 'SpendCardQ1']) assertArtboardChange(name, layout, shared, true)
})

test('artboardChanged · ComposerB3 纯 class 拼页与 SettingsRedesign 生成的 board.html 都要确认', (t) => {
  const snapshot = boardSnapshots(t)
  const base = snapshot({
    'ComposerB3.board.json': archivedBoard('2026-10-18', 'ComposerB3'),
    'SettingsRedesign.board.json': archivedBoard('2026-11-29-settings-redesign', 'SettingsRedesign'),
    'preview/ComposerB3.html': '<section class="bd bd-B3m"></section>',
    'source/B3m-bar-layouts.dc.html': 'approved',
    'source/board.html': 'generated',
    'source/build.mjs': 'throw Error("must not run")',
  })
  const composer = snapshot({ 'source/B3m-bar-layouts.dc.html': 'new layout' })
  assertArtboardChange('ComposerB3', base, composer, true)
  assertArtboardChange('SettingsRedesign', base, composer, false)
  const settings = snapshot({ 'source/board.html': 'regenerated' })
  assertArtboardChange('ComposerB3', composer, settings, false)
  assertArtboardChange('SettingsRedesign', composer, settings, true)
})

test('artboardChanged · 2026-10-24 共享画布只签本板布局，导入源文件不继承布局', (t) => {
  const snapshot = boardSnapshots(t)
  const main = 'Main.dc.html'
  const detail = 'SkillDetail.dc.html'
  const index = { boards: { [main]: { x: 1, title: 'A' }, [detail]: { x: 2 }, 'extra.svg': { src: 'other.jpg' } }, order: [main, detail] }
  const base = snapshot({
    'SkillLibrary.board.json': archivedBoard('2026-10-24', 'SkillLibrary'),
    'SkillDetail.board.json': archivedBoard('2026-10-24', 'SkillDetail'),
    'Extra.board.json': { board: 'Extra', artboards: ['extra.svg'] },
    'source/extra.svg': '<svg/>',
    'source/Main.dc.html': 'library',
    'source/SkillDetail.dc.html': '<dc-import name="Main"></dc-import>',
    'source/canvas.json': index,
    'source/other.jpg': 'unrelated',
  })
  const a = snapshot({ 'source/canvas.json': { ...index, boards: { ...index.boards, [main]: { x: 3, title: 'new' } } } })
  assertArtboardChange('SkillLibrary', base, a, true)
  assertArtboardChange('SkillDetail', base, a, false)
  assertArtboardChange('Extra', base, a, false)
  const b = snapshot({ 'source/canvas.json': { boards: { ...index.boards, [detail]: { x: 4 }, [main]: { title: 'A', x: 1 } }, order: [detail, main] } })
  assertArtboardChange('SkillLibrary', base, b, false)
  assertArtboardChange('SkillDetail', base, b, true)
  const unrelated = snapshot({ 'source/other.jpg': 'still unrelated' })
  for (const name of ['SkillLibrary', 'SkillDetail']) assertArtboardChange(name, b, unrelated, false)
  assertArtboardChange('Extra', b, unrelated, true)
  const shared = snapshot({ 'source/Main.dc.html': 'changed library' })
  for (const name of ['SkillLibrary', 'SkillDetail']) assertArtboardChange(name, unrelated, shared, true)
})

test('artboardChanged · cells 允许明确的仓内跨目录源文件，拒绝越界和同名旁板', (t) => {
  const snapshot = boardSnapshots(t)
  const cell = 'docs/design/boards/2026-10-21/select-to-iterate/source/Main.dc.html'
  const base = snapshot({
    'AnnotateToAgent.board.json': { board: 'AnnotateToAgent', elements: [{ id: 'chip', cells: [cell, '../source/Main.dc.html', 'M1'] }] },
    '../2026-10-21/select-to-iterate/source/Main.dc.html': '<img src="chip.png"><dc-import name="Part"></dc-import>',
    '../2026-10-21/select-to-iterate/source/Part.dc.html': 'external part',
    '../2026-10-21/select-to-iterate/source/chip.png': 'chip',
    'source/Main.dc.html': 'unrelated',
    'source/Part.dc.html': 'unrelated',
    'source/M1.dc.html': 'local',
  })
  assert.deepEqual(Object.keys(base.AnnotateToAgent.__artboardBlobs).sort(),
    [cell, cell.replace('Main.dc.html', 'Part.dc.html'), cell.replace('Main.dc.html', 'chip.png'), 'source/M1.dc.html'])
  const other = snapshot({ 'source/Main.dc.html': 'still unrelated' })
  assertArtboardChange('AnnotateToAgent', base, other, false)
  const chip = snapshot({ '../2026-10-21/select-to-iterate/source/chip.png': 'new chip' })
  assertArtboardChange('AnnotateToAgent', other, chip, true)
})

test('artboardChanged · JSON 内嵌源码、srcset、CSS 导入与带括号的 URL 只跟随本地依赖', (t) => {
  const snapshot = boardSnapshots(t)
  const base = snapshot({
    'Demo.board.json': { board: 'Demo', source: 'page.json', preview: 'card.html' },
    'preview/card.html': '<img srcset="small.jpg 1x, large.jpg 2x, https://example.org/other.jpg 3x">',
    'preview/Demo-dark.html': 'dark',
    'preview/small.jpg': '1',
    'preview/large.jpg': '2',
    'preview/other.jpg': 'unrelated',
    'source/page.json': { html: '<dc-import name="Part"></dc-import>' },
    'source/Part.dc.html': '<style>@import "theme.css";</style>',
    'preview/Part.html': 'unrelated',
    'source/theme.css': 'body { background: url("image(1).png") }',
    'source/image(1).png': 'bg',
  })
  assert.deepEqual(Object.keys(base.Demo.__artboardBlobs).sort(), [
    'preview/Demo-dark.html', 'preview/card.html', 'preview/large.jpg', 'preview/small.jpg',
    'source/Part.dc.html', 'source/image(1).png', 'source/page.json', 'source/theme.css',
  ])
  const changed = snapshot({ 'source/image(1).png': 'new background' })
  assertArtboardChange('Demo', base, changed, true)
})

test('artboardChanged · __hasArtboard 只参与锚点校验，不进入合同或签名', (t) => {
  const snapshot = boardSnapshots(t)
  const base = snapshot({ 'Info.board.json': { board: 'Info' } })
  const head = snapshot({ 'source/unrelated.svg': '<svg/>' })
  assert.equal(base.Info.__hasArtboard, false)
  assert.deepEqual(Object.getOwnPropertyDescriptor(head.Info, '__hasArtboard'),
    { value: true, enumerable: false, configurable: true, writable: true })
  assertArtboardChange('Info', base, head, false)
})

test('S1·验收后只附 docs/evidence 下的文本数据 → 绿；附图片或可执行类型 → 红', (t) => {
  const r = ancestryRepo(t)
  for (const file of ['docs/evidence/r.json', 'docs/evidence/r.md', 'docs/evidence/n.txt', 'docs/evidence/d.csv', 'docs/evidence/run.log']) r.addEvidence(file, 'x\n')
  assert.equal(r.check().ok, true, JSON.stringify(r.check()))
  for (const file of ['docs/evidence/shot.png', 'docs/evidence/shot.jpg', 'docs/evidence/shot.jpeg', 'docs/evidence/shot.webp', 'docs/evidence/shot.gif', 'docs/evidence/runtime.mjs', 'docs/evidence/a.js', 'docs/evidence/p.html', 'docs/evidence/s.sh']) {
    const repo = ancestryRepo(t)
    repo.addEvidence(file, 'export const v = 2\n')
    const result = repo.check()
    assert.equal(result.ok, false, file)
    assert.match(result.reason, /非合并提交/)
  }
})

test('S1·符号链接（即使后缀是 .md）→ 红；改名把产品文件挪进 docs/evidence → 红', (t) => {
  const r = ancestryRepo(t)
  const blob = r.g('hash-object', '-w', '--stdin', '--path', 'x') // 空输入也是合法 blob
  r.g('update-index', '--add', '--cacheinfo', `120000,${blob},docs/evidence/link.md`); r.g('commit', '-q', '-m', 'symlink')
  assert.equal(r.check().ok, false)
  const m = ancestryRepo(t)
  fs.mkdirSync(path.join(m.root, 'docs/evidence'), { recursive: true })
  m.g('mv', 'f.txt', 'docs/evidence/f.txt'); m.g('commit', '-q', '-m', 'move product file')
  assert.equal(m.check().ok, false, '旧路径 f.txt 的删除不在 docs/evidence 下')
})

// ── S3 / S5 / S6 / S7 ──────────────────────────────────────────────────────────────────────────────────────
const accBody = (first = '通过：核对完成', line = 'V-x') => `## 独立验收\n- 验收线：${line}\n- 报告：D:/Nomi-coord-state/reports/V-x.md\n- 报告首行：${first}\n- 验收 HEAD：abcdef1\n实现线：I-x`
const report = (first, line = 'V-x') => `${first}\n\n- 验收线：${line}\n- 验收 HEAD：\`${HEAD}\`\n`
const strictAcc = (body, readReport) => checkIndependentAcceptance(body, { stage: 'merge', strict: true, headSha: HEAD, readReport })

test('S3·验收线编号精确匹配：报告写 V-x-unrelated 不能冒充正文的 V-x；括注 / 「·」后缀不算', () => {
  assert.equal(strictAcc(accBody(), () => report('通过：核对完成', 'V-x-unrelated')).ok, false)
  assert.equal(strictAcc(accBody(), () => report('通过：核对完成', 'V-x（独立于 I-x）')).ok, true)
  assert.equal(strictAcc(accBody(), () => report('通过：核对完成', 'V-x · Haiku')).ok, true)
  assert.equal(strictAcc(accBody(), () => report('通过：核对完成', 'I-x-more')).ok, false)
})

test('S5·创建时间读不懂（非法日期）按已生效处理，不能变成关闭严格口径的开关', () => {
  assert.equal(evidenceJudgementEnforced(TABLE, 'not-a-date'), true)
  assert.equal(evidenceJudgementEnforced(TABLE, '2026-10-21T00:00:00Z'), false)
  assert.equal(evidenceJudgementEnforced(TABLE, null), true)
})

test('S6·「不通过」（含「未通过」「不予通过」）单独成反例：HEAD / 验收线 / 链接都对、没有任何阻断词，也红', () => {
  for (const verdict of ['不通过：验收失败', '未通过', '不予通过']) {
    const result = strictAcc(accBody(verdict), () => report(verdict))
    assert.equal(result.ok, false, `${verdict}\n${text(result)}`)
    assert.match(text(result), verdict.startsWith('不通过') ? /结论是不通过/ : /报告第一行要以『通过』或『不通过』开头/)
  }
})

test('S7·报告路径分类：docs/ui/r.md 是仓库内、D:\\\\… 反斜杠是本机、.. 与外链不是仓库内', () => {
  assert.equal(isRepoRelativeRef('docs/ui/r.md'), true)
  assert.equal(isRepoRelativeRef('docs/evidence/r.md'), true)
  assert.equal(isRepoRelativeRef('D:\\Nomi-coord-state\\reports\\V-x.md'), false)
  assert.equal(isRepoRelativeRef('D:/Nomi-coord-state/reports/V-x.md'), false)
  assert.equal(isRepoRelativeRef('../x.md'), false)
  assert.equal(isRepoRelativeRef('docs\\..\\x.md'), false)
  assert.equal(isRepoRelativeRef('https://example.com/r'), false)
})

test('S7·合并前扫描读报告：docs/ui/r.md 走仓库读取器、D:\ 反斜杠路径走本机读取器（旧分类器把 .. 当通配、只认 / 分隔符）', async () => {
  const { readReportRef } = await import('./merge-preflight.mjs')
  const repo = (file) => (file === 'docs/ui/r.md' ? '通过\n' : null)
  assert.equal(readReportRef('docs/ui/r.md', repo, () => '错读了本机'), '通过\n')
  assert.equal(readReportRef('D:\\Nomi-coord-state\\reports\\V-x.md',() => '错读了仓库', () => '本机报告'), '本机报告')
})

// ── 默认全拦（2026-10-22 用户拍板方案 A）：场景白名单 = feature / scale / group + baseline 的 machine / date / commit，其余全算政策 ──────────
test('A·场景：改 feature 描述不需要确认；改 baseline 的 p95 需要确认', () => {
  const described = perfRun(scenarioFiles(sc(), sc({ feature: '换了一句话', scale: '400 个节点', group: '⑤ 别的组' })), noRecords())
  assert.doesNotMatch(text(described), /性能场景.*(?:待协调确认|没有协调确认记录)/)
  const rebaselined = perfRun(scenarioFiles(sc(), sc({ baseline: { median: 20, p95: 120, runs: 5, machine: 'm', date: '2026-10-20', commit: 'abc1234' } })), noRecords())
  assert.match(text(rebaselined), /没有协调确认记录/)
  assert.equal(rebaselined.blocked, true)
})

test('A·场景：以后新加的任何字段、预算依据、整个文件被删，默认也要确认（列表之外不再是漏洞）', () => {
  assert.match(text(perfRun(scenarioFiles(sc(), sc({ someFutureField: 1 })), noRecords())), /没有协调确认记录/)
  assert.match(text(perfRun(scenarioFiles(sc(), sc({ budgetBasis: '改了依据' })), noRecords())), /没有协调确认记录/)
  const removed = knownScenarios({ baseEntries: [{ file: 'tests/perf/scenarios/sample-type.json', data: sc() }], removedFiles: ['tests/perf/scenarios/sample-type.json'] })
  const result = perfRun(removed, noRecords())
  assert.equal(result.blocked, true)
  assert.match(text(result), /被 PR 删掉了/)
})

test('A·场景：确认过的哈希绑整份规范化内容——只改 machine / date / commit 的刷新不使确认失效，改任何政策字段使其失效', () => {
  const relaxed = sc({ budgetStatistic: 'median' })
  const record = { pr: 7, kind: 'perf-policy', name: 'sample-type', sha256: scenarioPolicyHash(relaxed), at: 'T', note: '' }
  assert.equal(scenarioPolicyHash(relaxed), scenarioPolicyHash({ ...relaxed, feature: '换描述', baseline: { ...relaxed.baseline, machine: 'other', date: 'x', commit: 'y' } }))
  assert.notEqual(scenarioPolicyHash(relaxed), scenarioPolicyHash({ ...relaxed, extra: true }))
  assert.equal(perfRun(scenarioFiles(sc(), relaxed), withApprovals([record])).blocked, false)
})

test('A·板：整张板被删、新增板级设计意图 变化，不看正文有没有拍板图节也要确认；只改 status / assertions / owner 不用', () => {
  const base = { Foo: { board: 'Foo', elements: [ELEMENT({ status: 'missing' })] } }
  const progress = { Foo: { board: 'Foo', elements: [ELEMENT({ status: 'implemented', assertions: ['z'], owner: '#99' })] } }
  assert.equal(evalBody(CARD.split('### 功能分类')[0], { files: [{ path: 'docs/x.md', status: 'M' }], evidence: evidenceFor(progress, base, noRecords()) }).blocked, false)
  const deletedBoard = evalBody(CARD.split('### 功能分类')[0], { files: [{ path: 'docs/design/boards/2026-10-23/Foo.board.json', status: 'D' }], evidence: evidenceFor({}, base, noRecords()) })
  assert.equal(deletedBoard.blocked, true)
  assert.match(text(deletedBoard), /整张删掉/)
  const design = { Foo: { board: 'Foo', designIntent: 'changed', elements: [ELEMENT({ status: 'missing' })] } }
  assert.match(text(evalBody(CARD.split('### 功能分类')[0], { files: [{ path: 'docs/x.md', status: 'M' }], evidence: evidenceFor(design, base, noRecords()) })), /板级字段/)
})

test('A·板：确认记录的哈希绑整份规范化内容；确认之后板级字段又变一个字 → 失效', () => {
  const base = { Foo: { board: 'Foo', elements: [ELEMENT({ status: 'missing' })] } }
  const head = { Foo: { board: 'Foo', designIntent: 'changed', elements: [ELEMENT({ status: 'missing' })] } }
  const record = { pr: 7, kind: 'board', name: 'Foo', sha256: boardApprovalSubject('Foo', base.Foo, head.Foo).fingerprint, at: 'T', note: '' }
  const files = [{ path: 'docs/x.md', status: 'M' }]
  const body = CARD.split('### 功能分类')[0]
  assert.equal(evalBody(body, { files, evidence: evidenceFor(head, base, withApprovals([record])) }).blocked, false)
  const later = { Foo: { ...head.Foo, designIntent: 'further change' } }
  assert.equal(evalBody(body, { files, evidence: evidenceFor(later, base, withApprovals([record])) }).blocked, true)
})

test('A·板 stage：只放行「已拍板 → built」（approved→built；仓库词表里的 explored→built 同）；explored→approved、built 退回 approved、其余变化都要确认', () => {
  const withStage = (stage) => ({ Foo: { board: 'Foo', stage, elements: [ELEMENT({ status: 'missing' })] } })
  const body = CARD.split('### 功能分类')[0]
  const files = [{ path: 'docs/x.md', status: 'M' }]
  const run = (from, to) => evalBody(body, { files, evidence: evidenceFor(withStage(to), withStage(from), noRecords()) })
  assert.equal(run('approved', 'built').blocked, false, 'approved → built 是实现进度')
  assert.equal(run('explored', 'built').blocked, false, '仓库词表里 explored 即已拍板待实现，→ built 是实现进度')
  const toApproved = run('explored', 'approved')
  assert.equal(toApproved.blocked, true, 'explored → approved 代表用户拍板，只能来自确认记录')
  assert.match(text(toApproved), /板级字段/)
  assert.equal(run('built', 'approved').blocked, true, 'built 退回 approved 要确认')
  assert.equal(run('built', 'explored').blocked, true, 'built 退回 explored 要确认')
  assert.equal(run('built', 'built').blocked, false)
})

test('推送档（mode=push）eslint-suppressions 三态：取不到记录警告放行、取得到未签判红、签了对上过；合并前（mode=local）取不到照旧判红', () => {
  const base = { 'scripts/a.mjs': { 'no-unused-vars': { count: 1 } } }
  const head = { ...base, 'scripts/b.mjs': { 'no-unused-vars': { count: 1 } } }
  const fp = suppressionApprovalSubject(base, head).fingerprint
  const rec = JSON.stringify({ pr: null, kind: 'eslint-suppressions', name: 'eslint-suppressions.json', sha256: fp, at: 'T', note: '' })

  const missing = checkSuppressionContracts({ strict: true, baseSuppressions: base, suppressions: head, approvals: pushApprovals({ env: {} }) })
  assert.equal(missing.ok, true)
  assert.match(missing.lines.join('\n'), /⚠.*待协调确认（合并前扫描会核/)

  const unreadable = checkSuppressionContracts({ strict: true, baseSuppressions: base, suppressions: head, approvals: pushApprovals({ env: { NOMI_COORD_APPROVALS: 'x' }, readFile: () => { throw new Error('ENOENT') } }) })
  assert.equal(unreadable.ok, true)
  assert.match(unreadable.lines.join('\n'), /⚠.*待协调确认（合并前扫描会核/)

  const unsigned = checkSuppressionContracts({ strict: true, baseSuppressions: base, suppressions: head, approvals: pushApprovals({ env: { NOMI_COORD_APPROVALS: 'x' }, readFile: () => '' }) })
  assert.equal(unsigned.ok, false)

  const signed = checkSuppressionContracts({ strict: true, baseSuppressions: base, suppressions: head, approvals: pushApprovals({ env: { NOMI_COORD_APPROVALS: 'x' }, readFile: () => rec }) })
  assert.equal(signed.ok, true)
  assert.match(signed.lines.join('\n'), /协调已确认/)

  const localMissing = checkSuppressionContracts({ strict: true, baseSuppressions: base, suppressions: head, approvals: localApprovals({ pr: 7, env: {} }) })
  assert.equal(localMissing.ok, false)
})
