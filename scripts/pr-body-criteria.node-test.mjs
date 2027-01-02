// scripts/pr-body-criteria.mjs（推送前与云端「PR Body」合并档共用的 PR 正文判据库）的总入口测试。
// 核心硬阻断与样张合同/云端治理棘轮判据位于 scripts/lib/prBodyBlockers.mjs 与 scripts/lib/governanceRatchets.mjs。
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'

import { makeTempDir } from './_test-temp.mjs'

import {
  PR_BODY_TEMPLATE,
  checkBoardClaim,
  checkBodySecrets,
  checkBottomLineReview,
  checkCommentVeto,
  checkIndependentAcceptance,
  checkPaidRunId,
  classifyAcceptanceVerdict,
  classifyBottomLine,
  detectBoardContractChanges,
  detectGovernanceRatchets,
  englishHeadingHint,
  evaluatePrBody,
  isGrandfathered,
  mergeReport,
  checkNewUiShortWordsLine,
} from './pr-body-criteria.mjs'
import { BOTTOM_LINE_PATHS_FILE, PERMISSION_FILES, permissionListDrift } from './lib/bottomLinePaths.mjs'
import { detectNewUiShortWords, repoPicturesMissing } from './lib/uiShortWords.mjs'
import { checkHeadAncestry, isNonProductReviewPath } from './lib/prEvidenceInputs.mjs'

const FIVE_LINE = [
  '1. 做了什么：优化画布连线样式。',
  '2. 创作者感觉到什么：连线更清晰，拖动无残影。',
  '3. 怎么验的（带图）：本地运行单测与桌面预览确认。',
  '4. 碰没碰钱和老项目：没碰钱，没碰老项目。',
  '5. 删了什么：删掉旧的未用辅助函数。',
].join('\n')

const HEAD40 = 'abcdef1234567890abcdef1234567890abcdef12'

const STAR = [
  '## 设计卡',
  '| ★1 用户怎么用 | 谁在什么时刻 | 创作者推送前就看到全部门岗结果以便当场改掉 | 人工 |',
  '| ★2 谁说了算 | 状态归谁 | 门岗清单归 package.json 的 gates:contracts | git grep |',
  '| ★3 一致与复用 | 同类别处 | 复用 pr-body-criteria，没有第二份定义 | git grep |',
  '| ★4 全状态 | 每个状态 | 全过 红 取不到基线 无 PR 各一句话 | 截图 |',
  '| ★9 验收与回滚 | 验收 | 本测试表加回滚 revert 本提交 | 命令 |',
].join('\n')

const docsChange = [{ path: 'docs/engineering/x.md', status: 'M' }]

test('5 行极简正文与旧版长正文：不碰底线时一律放行，不再要求设计卡/归谁/功能分类/先查别人', () => {
  for (const files of [
    docsChange,
    [{ path: 'src/workbench/generationCanvas/nodes/TextNode.tsx', status: 'M' }],
    [{ path: 'src/design/tokens.ts', status: 'M' }],
    [{ path: 'scripts/check-x.mjs', status: 'M' }],
    [{ path: 'electron/generation/spendLedger.test.ts', status: 'M' }],
    [{ path: 'electron/submissionLedger.test.ts', status: 'M' }],
    [{ path: 'electron/productionRun/submissionOutbox.test.ts', status: 'M' }],
  ]) {
    const slim = evaluatePrBody({ title: 'feat(ui): 调样式', body: FIVE_LINE, files, evidence: { headSha: HEAD40 } })
    assert.equal(slim.blocked, false, `${files[0].path}\n${slim.lines.join('\n')}`)
    assert.equal(slim.bottomLine.hit, false, files[0].path)
    const legacy = evaluatePrBody({ title: 'feat(ui): 调样式', body: STAR, files, evidence: { headSha: HEAD40 } })
    assert.equal(legacy.blocked, false, `${files[0].path}\n${legacy.lines.join('\n')}`)
  }
  for (const line of ['1. 做了什么：', '2. 创作者感觉到什么：', '3. 怎么验的（带图）：', '4. 碰没碰钱和老项目：', '5. 删了什么：']) {
    assert.ok(PR_BODY_TEMPLATE.includes(line), line)
  }
})

test('目录优先底线分类 + 云端治理棘轮回归（正反例全覆盖）', () => {
  // 1) 反例：扣钱目录与入口（含重命名/搬家场景）未附「通过」→ 必拦
  for (const filePath of [
    'src/workbench/generationCanvas/runner/generationRunController.ts',
    'src/workbench/generationCanvas/runner/renamedRunner.ts',
    'electron/tasks/taskIpcHandlers.ts',
    'electron/tasks/anythingMoved.ts',
    'electron/vendor/apimartClient.ts',
    'electron/billing/ledger.ts',
    'electron/submissionLedger.ts',
    'electron/productionRun/submissionOutbox.ts',
    'electron/capabilityCore/appIntegrationCanvasShot.ts',
    'electron/capabilityCore/canvasResendDecision.ts',
    'electron/shared/canvas/canvasResendDecide.ts',
    'electron/shared/productionDispatchConsent.ts',
    'src/workbench/capability/storyboardPresent.ts',
  ]) {
    const bl = classifyBottomLine([{ path: filePath, status: 'M' }])
    assert.equal(bl.hit, true, `expected spend hit: ${filePath}`)
    assert.equal(bl.touchesSpend, true, `expected touchesSpend: ${filePath}`)
    const blocked = evaluatePrBody({ body: FIVE_LINE, files: [{ path: filePath, status: 'M' }], stage: 'merge', evidence: { headSha: HEAD40 } })
    assert.equal(blocked.blocked, true, `${filePath} without 通过 must block`)
    const passed = evaluatePrBody({
      body: `${FIVE_LINE}\n通过：已核对扣费边界 ${HEAD40.slice(0, 12)}\n`,
      files: [{ path: filePath, status: 'M' }],
      stage: 'merge',
      evidence: { headSha: HEAD40 },
    })
    assert.equal(passed.blocked, false, `${filePath} with 通过 should pass\n${passed.lines.join('\n')}`)
  }

  // 2) 反例：存盘格式目录与入口（含 .mts）未附「通过」→ 必拦
  const saveProof = '\n4. 碰没碰钱和老项目：老项目迁移跑过 electron/projects/v0251LegacyRoundtrip.oldUser.test.ts'
  for (const filePath of [
    'src/workbench/generationCanvas/store/canvasSavedForm.ts',
    'src/workbench/timeline/timelineTypes.ts',
    'electron/agentLane/laneSession.mts',
    'electron/workspace/stateFile.ts',
    'electron/catalog/modelCatalog.ts',
    'electron/configFileStore.ts',
  ]) {
    const bl = classifyBottomLine([{ path: filePath, status: 'M' }])
    assert.equal(bl.hit, true, `expected save-format hit: ${filePath}`)
    assert.equal(bl.touchesSaveFormat, true, `expected touchesSaveFormat: ${filePath}`)
    const blocked = evaluatePrBody({ body: `${FIVE_LINE}${saveProof}`, files: [{ path: filePath, status: 'M' }], stage: 'merge', evidence: { headSha: HEAD40 } })
    assert.equal(blocked.blocked, true, `${filePath} without 通过 must block`)
    const passed = evaluatePrBody({
      body: `${FIVE_LINE}${saveProof}\n通过：已核对存盘迁移 ${HEAD40.slice(0, 12)}\n`,
      files: [{ path: filePath, status: 'M' }],
      stage: 'merge',
      evidence: { headSha: HEAD40 },
    })
    assert.equal(passed.blocked, false, `${filePath} with 通过 should pass\n${passed.lines.join('\n')}`)
  }

  // 3) 反例：权限放行 / 隐私脱敏 与 动用户文件目录未附「通过」→ 必拦
  for (const [cat, filePath] of [
    ['permission', 'electron/preload.ts'],
    ['permission', 'electron/diagnostics/logRedactor.ts'],
    ['permission', 'electron/feedback/uploadBundle.ts'],
    ['user-files', 'electron/assets/mediaStore.ts'],
    ['user-files', 'electron/export/mp4Exporter.ts'],
  ]) {
    const bl = classifyBottomLine([{ path: filePath, status: 'M' }])
    assert.equal(bl.hit, true, filePath)
    assert.ok(bl.categories.includes(cat), `${filePath} -> ${bl.categories}`)
    assert.equal(evaluatePrBody({ body: FIVE_LINE, files: [{ path: filePath, status: 'M' }], stage: 'merge', evidence: { headSha: HEAD40 } }).blocked, true, filePath)
  }

  // 4) 排除纯测试文件：即使落在底线目录内，也不触发底线审查
  for (const testFile of [
    'src/workbench/generationCanvas/runner/generationRunController.test.ts',
    'electron/tasks/taskIpcHandlers.spec.ts',
    'electron/agentLane/laneSession.node-test.mts',
    'src/workbench/generationCanvas/store/canvasSavedForm.test.ts',
    'electron/export/mp4Exporter.test.ts',
  ]) {
    const res = evaluatePrBody({ body: FIVE_LINE, files: [{ path: testFile, status: 'M' }], stage: 'merge', evidence: { headSha: HEAD40 } })
    assert.equal(res.bottomLine.hit, false, `${testFile} should be excluded`)
    assert.equal(res.blocked, false, `${testFile} should pass without review`)
  }

  // 5) 反例：样张合同变更（docs/design/boards/**，只留正文「非作者通过 + 提交号」这一处手续，不进治理棘轮）与三类云端治理棘轮（性能场景政策 / eslint-suppressions 上涨 / 白名单放宽）无「通过」→ 必拦；带非作者「通过 + 提交号」→ 放行；只推进进度或下调 → 零人工放行
  const baseBoard = { Main: { board: 'Main', stage: 'explored', elements: [{ id: 'btn', label: '确定', status: 'missing', owner: '#1', assertions: [] }] } }
  const progressOnlyBoard = { Main: { board: 'Main', stage: 'built', elements: [{ id: 'btn', label: '确定', status: 'implemented', owner: '#2', assertions: ['a'] }] } }
  const contractChangedBoard = { Main: { board: 'Main', stage: 'explored', elements: [{ id: 'btn', label: '改了文案', status: 'missing', owner: '#1', assertions: [] }] } }
  const boardFiles = [{ path: 'docs/design/boards/2026-12-26/Main.board.json', status: 'M' }]

  // detectGovernanceRatchets 不再包含「拍板清单合同」，只管三类真实棘轮
  assert.deepEqual(detectGovernanceRatchets({ files: boardFiles, baseBoards: baseBoard, boards: contractChangedBoard }), {
    hit: false,
    labels: [],
    hits: [],
    lines: [],
  })
  assert.equal(detectBoardContractChanges({ files: boardFiles, baseBoards: baseBoard, boards: progressOnlyBoard }).hit, false)
  const detectedBoardChange = detectBoardContractChanges({ files: boardFiles, baseBoards: baseBoard, boards: contractChangedBoard })
  assert.equal(detectedBoardChange.hit, true)
  assert.deepEqual(detectedBoardChange.labels, ['样张合同'])
  assert.match(detectedBoardChange.lines.join('\n'), /样张合同变更：拍板图 Main/)
  assert.doesNotMatch(detectedBoardChange.lines.join('\n'), /拍板清单合同|治理棘轮命中/)

  // 拍板进度推进（status/assertions/owner + explored -> built）→ 零人工放行
  const progressRes = evaluatePrBody({
    body: FIVE_LINE,
    files: boardFiles,
    stage: 'merge',
    evidence: { headSha: HEAD40, baseBoards: baseBoard, boards: progressOnlyBoard },
  })
  assert.equal(progressRes.blocked, false)
  assert.equal(progressRes.boardContracts.hit, false)
  assert.equal(progressRes.ratchets.hit, false)

  // 样张合同变更 → 无「通过」必拦（只走样张合同单手续，不再报「治理棘轮命中（拍板清单合同）」），有「通过 + HEAD」放行
  const boardBlocked = evaluatePrBody({
    body: FIVE_LINE,
    files: boardFiles,
    stage: 'merge',
    evidence: { headSha: HEAD40, baseBoards: baseBoard, boards: contractChangedBoard },
  })
  assert.equal(boardBlocked.blocked, true)
  assert.equal(boardBlocked.boardContracts.hit, true)
  assert.equal(boardBlocked.ratchets.hit, false)
  assert.match(boardBlocked.lines.join('\n'), /样张合同变更：拍板图 Main/)
  assert.doesNotMatch(boardBlocked.lines.join('\n'), /拍板清单合同|治理棘轮命中/)
  assert.equal(evaluatePrBody({
    body: `${FIVE_LINE}\n通过：已核对样张合同 ${HEAD40.slice(0, 12)}\n`,
    files: boardFiles,
    stage: 'merge',
    evidence: { headSha: HEAD40, baseBoards: baseBoard, boards: contractChangedBoard },
  }).blocked, false)

  // 性能场景政策（tests/perf/scenarios/*.json）预算改动 / 新增 / 删除 → 无「通过」必拦，有「通过 + HEAD」放行；仅改描述/机器日期 → 零人工放行
  const basePerf = { id: 'canvas-pan', feature: '画布平移', scale: '100 节点', budget: 16, baseline: { median: 10, p95: 14, runs: 5, machine: 'mac', date: '2026-12-01', commit: 'abc1234' } }
  const descOnlyPerf = { ...basePerf, feature: '画布平移（更新说明）', baseline: { ...basePerf.baseline, date: '2026-12-27', commit: 'def5678' } }
  const budgetRaisedPerf = { ...basePerf, budget: 32 }
  const mkScenarios = ({ base = [basePerf], head = [], removedIds = [] }) => ({
    ids: [...new Set([...base.map((x) => x.id), ...head.map((x) => x.id)])],
    byId: new Map([...base, ...head].map((x) => [x.id, x])),
    baseById: new Map(base.map((x) => [x.id, x])),
    headById: new Map(head.map((x) => [x.id, x])),
    removedIds,
    problems: [],
  })
  assert.equal(evaluatePrBody({
    body: FIVE_LINE,
    files: [{ path: 'tests/perf/scenarios/canvas-pan.json', status: 'M' }],
    stage: 'merge',
    scenarios: mkScenarios({ head: [descOnlyPerf] }),
    evidence: { headSha: HEAD40 },
  }).blocked, false)
  assert.equal(evaluatePrBody({
    body: FIVE_LINE,
    files: [{ path: 'tests/perf/scenarios/canvas-pan.json', status: 'M' }],
    stage: 'merge',
    scenarios: mkScenarios({ head: [budgetRaisedPerf] }),
    evidence: { headSha: HEAD40 },
  }).blocked, true)
  assert.equal(evaluatePrBody({
    body: `${FIVE_LINE}\n通过：已核对性能预算变更 ${HEAD40.slice(0, 12)}\n`,
    files: [{ path: 'tests/perf/scenarios/canvas-pan.json', status: 'M' }],
    stage: 'merge',
    scenarios: mkScenarios({ head: [budgetRaisedPerf] }),
    evidence: { headSha: HEAD40 },
  }).blocked, false)
  assert.equal(evaluatePrBody({
    body: FIVE_LINE,
    files: [{ path: 'tests/perf/scenarios/canvas-pan.json', status: 'D' }],
    stage: 'merge',
    scenarios: mkScenarios({ base: [], removedIds: ['canvas-pan'] }),
    evidence: { headSha: HEAD40 },
  }).blocked, true)

  // eslint-suppressions.json 上涨 → 无「通过」必拦，有「通过 + HEAD」放行；减少 → 零人工放行
  const baseSupp = { 'scripts/a.mjs': { 'no-unused-vars': { count: 2 } } }
  const grownSupp = { 'scripts/a.mjs': { 'no-unused-vars': { count: 3 } } }
  const shrunkSupp = { 'scripts/a.mjs': { 'no-unused-vars': { count: 1 } } }
  assert.equal(evaluatePrBody({
    body: FIVE_LINE,
    files: [{ path: 'eslint-suppressions.json', status: 'M' }],
    stage: 'merge',
    evidence: { headSha: HEAD40, baseSuppressions: baseSupp, suppressions: grownSupp },
  }).blocked, true)
  assert.equal(evaluatePrBody({
    body: `${FIVE_LINE}\n通过：已核对 ESLint 抑制 ${HEAD40.slice(0, 12)}\n`,
    files: [{ path: 'eslint-suppressions.json', status: 'M' }],
    stage: 'merge',
    evidence: { headSha: HEAD40, baseSuppressions: baseSupp, suppressions: grownSupp },
  }).blocked, false)
  assert.equal(evaluatePrBody({
    body: FIVE_LINE,
    files: [{ path: 'eslint-suppressions.json', status: 'M' }],
    stage: 'merge',
    evidence: { headSha: HEAD40, baseSuppressions: baseSupp, suppressions: shrunkSupp },
  }).blocked, false)

  // 6) 正例：纯 UI 文案改动（src/i18n/locales/... 或非底线组件）+ 5 行正文 + 零人工评论 → 绿
  for (const uiFile of ['src/i18n/locales/en.json', 'src/i18n/locales/zh-CN.json', 'src/workbench/generationCanvas/nodes/TextNode.tsx']) {
    const green = evaluatePrBody({ body: FIVE_LINE, files: [{ path: uiFile, status: 'M' }], stage: 'merge', evidence: { headSha: HEAD40 } })
    assert.equal(green.blocked, false, `${uiFile}\n${green.lines.join('\n')}`)
    assert.equal(green.bottomLine.hit, false)
    assert.equal(green.ratchets.hit, false)
  }

  // 7) 治理棘轮文件不享非产品路径复验免除（验收后偷改棘轮文件必须重新验）
  for (const ratchetPath of [
    'docs/design/boards/2026-12-26/Main.board.json',
    'tests/perf/scenarios/canvas-pan.json',
    'eslint-suppressions.json',
    'docs/engineering/generated-allowlist.json',
  ]) {
    assert.equal(isNonProductReviewPath(ratchetPath), false, `${ratchetPath} must not bypass review reuse`)
  }

  // 8) 改 PR Body 工作流 / 判据脚本 / 自动合并入口归「放行权限」，必须有非作者「通过 + 提交号」（测试文件不误拦）
  for (const govFile of [
    '.github/workflows/pr-body.yml',
    '.github/workflows/quality-gate.yml',
    'scripts/check-pr-judgement.mjs',
    'scripts/pr-body-criteria.mjs',
    'scripts/lib/boardApprovalSource.mjs',
    'scripts/lib/prBodyBlockers.mjs',
    'scripts/lib/prEvidenceInputs.mjs',
    'scripts/lib/governanceRatchets.mjs',
    'scripts/merge-pr.mjs',
    'scripts/pr-open.mjs',
  ]) {
    const bl = classifyBottomLine([{ path: govFile, status: 'M' }])
    assert.equal(bl.hit, true, `${govFile} should hit permission`)
    assert.equal(bl.touchesPermission, true, `${govFile} should hit permission`)
    assert.equal(evaluatePrBody({ body: FIVE_LINE, files: [{ path: govFile, status: 'M' }], stage: 'merge', evidence: { headSha: HEAD40 } }).blocked, true, `${govFile} must require review`)
    assert.equal(evaluatePrBody({ body: `${FIVE_LINE}\n通过：已核对判据改动 ${HEAD40.slice(0, 12)}\n`, files: [{ path: govFile, status: 'M' }], stage: 'merge', evidence: { headSha: HEAD40 } }).blocked, false, `${govFile} should pass with review`)
  }
  assert.equal(classifyBottomLine([{ path: 'scripts/pr-body-criteria.node-test.mjs', status: 'M' }]).hit, false)

  // 9) 云端合并档默认开启 paidStrict：spend-paid-sample 写「未验证」或空「协调豁免：无」必拦；具体运行号或有效豁免理由放行；算不了提交历史时合并档 fail-closed
  assert.equal(evaluatePrBody({
    body: `${FIVE_LINE}\n- spend-paid-sample：未验证：待补\n`,
    files: docsChange,
    stage: 'merge',
    evidence: { headSha: HEAD40 },
  }).blocked, true, 'merge stage must reject unverified paid sample')
  assert.equal(evaluatePrBody({
    body: `${FIVE_LINE}\n- spend-paid-sample：协调豁免：无\n`,
    files: docsChange,
    stage: 'merge',
    evidence: { headSha: HEAD40 },
  }).blocked, true, 'empty waiver must not bypass paidStrict')
  assert.equal(evaluatePrBody({
    body: `${FIVE_LINE}\n- spend-paid-sample：协调豁免：只改文案不碰供应商\n`,
    files: docsChange,
    stage: 'merge',
    evidence: { headSha: HEAD40 },
  }).blocked, false, 'valid waiver should pass')
  assert.equal(evaluatePrBody({
    body: `${FIVE_LINE}\n通过：已核对 ${'1'.repeat(40)}\n`,
    files: [{ path: 'electron/generation/spendLedger.ts', status: 'M' }],
    stage: 'merge',
    evidence: { headSha: HEAD40, headRelation: () => ({ unknown: true, reason: '浅克隆' }) },
  }).blocked, true, 'unknown git ancestry must fail-closed on merge stage')
})

// 2026-12-27：外部助手进门的五份文件全被判成「没碰底线」（#2490 正文就这么写着）。名单原来靠文件名里有没有 permission 这类词。
const DOORS = ['rpcServer', 'security', 'mcpConnectionContext', 'projectSessionAuthority', 'localProjectSessionTransportPolicy']
  .map((name) => `electron/capabilityCore/${name}.ts`)

test('权限放行：管谁能进来、能动什么、要不要真人点头的文件都算碰底线，改名单也算', () => {
  for (const file of [
    ...DOORS,
    'electron/shared/agentCapabilities/codingCommandPolicy.ts',
    'electron/logging/redact.ts',
    'electron/shared/redaction/redactKernel.ts',
    BOTTOM_LINE_PATHS_FILE,
  ]) {
    assert.deepEqual(classifyBottomLine([{ path: file, status: 'M' }]).labels, ['放行权限'], file)
  }
})

test('权限放行名单跟着代码走：点名的都在，全仓的判据都在名单里；挪走一份、新长一份都红', () => {
  const root = path.resolve(import.meta.dirname, '..')
  const read = (file) => (fs.existsSync(path.join(root, file)) ? fs.readFileSync(path.join(root, file), 'utf8') : null)
  const tracked = execFileSync('git', ['ls-files', '-z', 'electron', 'src'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 }).split('\0').filter(Boolean)
  assert.deepEqual(PERMISSION_FILES.filter((file) => read(file) === null), [])
  assert.deepEqual(permissionListDrift(tracked.map((file) => ({ path: file, status: 'M' })), read), [])

  const moved = permissionListDrift([{ path: DOORS[0], status: 'D' }, { path: 'electron/mcp/door.ts', status: 'A' }], () => 'if (!crypto.timingSafeEqual(a, b)) throw denied()')
  assert.equal(moved.length, 2, moved.join('\n'))
  assert.match(moved[0], /rpcServer\.ts/)
  assert.match(moved[1], /electron\/mcp\/door\.ts/)
})

test('合并档只缺签字与正文有错分开显示，两个状态都保持阻断', () => {
  const body = FIVE_LINE + '\n验收 HEAD：' + HEAD40
  const files = [{ path: 'electron/generation/spendLedger.ts', status: 'M' }]
  const check = (text, extra = {}) => evaluatePrBody({
    body: text, files, evidence: { headSha: HEAD40 }, stage: 'merge', ...extra,
  })
  const pending = check(body)
  assert.equal(pending.blocked, true)
  assert.equal(pending.waitingForReview, true)
  for (const invalid of [
    check(FIVE_LINE),
    check(body.replace(HEAD40, '0'.repeat(40))),
    check(body + '\n不通过：未确认订单被再次提交 ' + HEAD40),
    check(body, { newDependencyNames: ['missing-proof'] }),
    check(body, { files: [{ path: 'electron/workspace/legacyProjectMigration.ts', status: 'M' }] }),
  ]) {
    assert.equal(invalid.blocked, true, invalid.lines.join('\n'))
    assert.equal(invalid.waitingForReview, false, invalid.lines.join('\n'))
  }
  const allowed = check(body + '\n【复核人】通过：核过发送边界 ' + HEAD40)
  assert.equal(allowed.blocked, false)
  assert.equal(allowed.waitingForReview, false)
  const push = check(body, { stage: 'push' })
  assert.equal(push.blocked, false)
  assert.equal(push.waitingForReview, false)
})

test('阻断 1（碰底线四样）：扣钱 / 权限放行 / 存盘格式 / 动用户文件均需非作者「通过」+ 提交号（不认模型/机器/编号格式）', () => {
  const cases = [
    ['spend', 'electron/generation/spendLedger.ts'],
    ['permission', 'electron/security/permissionPolicy.ts'],
    ['save-format', 'electron/workspace/legacyProjectMigration.ts'],
    ['user-files', 'electron/assets/projectAssetStore.ts'],
  ]
  for (const [cat, filePath] of cases) {
    const bl = classifyBottomLine([{ path: filePath, status: 'M' }])
    assert.equal(bl.hit, true, filePath)
    assert.ok(bl.categories.includes(cat), `${filePath} -> ${bl.categories}`)

    // 没写通过 → 合并档拦，推送档提醒不拦
    const saveNote = cat === 'save-format' ? '\n4. 碰没碰钱和老项目：老项目迁移跑过 electron/projects/v0251LegacyRoundtrip.oldUser.test.ts' : ''
    const missingMerge = evaluatePrBody({ body: `${FIVE_LINE}${saveNote}`, files: [{ path: filePath, status: 'M' }], stage: 'merge', evidence: { headSha: HEAD40 } })
    assert.equal(missingMerge.blocked, true, `${cat} merge should block without review`)
    const missingPush = evaluatePrBody({ body: `${FIVE_LINE}${saveNote}`, files: [{ path: filePath, status: 'M' }], stage: 'push', evidence: { headSha: HEAD40 } })
    assert.equal(missingPush.blocked, false, `${cat} push should allow pending review\n${missingPush.lines.join('\n')}`)

    // 一行极简「通过 + 7 位提交号」（无模型名、无机器名、无 REV 编号、无 ## 独立验收标题）→ 放行！
    const minimalOk = evaluatePrBody({
      body: `${FIVE_LINE}${saveNote}\n通过：已核对边界 ${HEAD40.slice(0, 8)}\n`,
      files: [{ path: filePath, status: 'M' }],
      stage: 'merge',
      evidence: { headSha: HEAD40 },
    })
    assert.equal(minimalOk.blocked, false, `${cat} minimal approval should pass\n${minimalOk.lines.join('\n')}`)

    // 旧版 ## 独立验收格式 + 完整 40 位提交号 → 放行！
    const legacyOk = evaluatePrBody({
      body: `${STAR}${saveNote}\n## 独立验收\n报告首行：通过：已核对\n验收 HEAD：${HEAD40}\n验收线：线 B\n实现线：线 A\n报告链接：https://github.com/o/r/pull/1#issuecomment-1\n`,
      files: [{ path: filePath, status: 'M' }],
      stage: 'merge',
      evidence: { headSha: HEAD40 },
    })
    assert.equal(legacyOk.blocked, false, `${cat} legacy approval should pass\n${legacyOk.lines.join('\n')}`)
  }

  // 回归 #216：## 独立验收 内附带 AI 工具页脚链接（如 Claude Code 署名）不误认成报告链接，不触发 readReport 假红；真报告链接仍正常提取
  const withClaudeFooter = `${FIVE_LINE}\n## 独立验收\n通过：已核对边界 ${HEAD40}\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)\n`
  let readReportCalls = 0
  const footerRes = evaluatePrBody({
    body: withClaudeFooter,
    files: [{ path: 'electron/generation/spendLedger.ts', status: 'M' }],
    stage: 'merge',
    evidence: {
      headSha: HEAD40,
      readReport: () => { readReportCalls += 1; return null },
    },
  })
  assert.equal(footerRes.blocked, false, `AI footer URL must not be treated as broken report link\n${footerRes.lines.join('\n')}`)
  assert.equal(readReportCalls, 0)

  // 反例：不通过、有条件通过、缺提交号、提交号错、同作者自验均必拦
  const spendFiles = [{ path: 'electron/generation/spendLedger.ts', status: 'M' }]
  for (const [badReview, why] of [
    [`不通过：多扣费 ${HEAD40}`, '不通过'],
    [`有条件通过：待补测 ${HEAD40}`, '有条件通过'],
    [`通过：仍有阻断 B1 ${HEAD40}`, '带未解除阻断'],
    ['通过：核对完成', '缺提交号'],
    [`通过：核对完成 ${'0'.repeat(40)}`, '提交号不匹配'],
    [`作者：Mac2\n【Mac2】通过：核对完成 ${HEAD40}`, '作者自验'],
  ]) {
    const res = evaluatePrBody({ body: `${FIVE_LINE}\n${badReview}`, files: spendFiles, stage: 'merge', evidence: { headSha: HEAD40 } })
    assert.equal(res.blocked, true, `${why} must block\n${res.lines.join('\n')}`)
  }
})

test('阻断 2（真花过钱必须有运行号）：声称真花钱却无运行号或写占位词必拦，带具体运行号放行，没花钱或介绍规则放行', () => {
  assert.equal(checkPaidRunId(FIVE_LINE).ok, true)
  assert.equal(checkPaidRunId('4. 碰没碰钱和老项目：碰了钱，仅零花费单测，未真花钱').ok, true)
  assert.equal(checkPaidRunId('4. 碰没碰钱和老项目：真花过钱实跑 1 条，运行号：paid-20261226-01').ok, true)
  assert.equal(checkPaidRunId('- spend-paid-sample：https://github.com/o/r/actions/runs/51738603865').ok, true)

  // 回归：第 1 行介绍规则（如「真花钱需运行号」），第 4 行声明没碰钱（零花费）→ 必须放行，不能误杀
  const ruleDiscussionBody = [
    '1. 做了什么：瘦身 pr-judgement，只保留 4 条硬底线（碰底线非作者通过、真花钱需运行号、存盘格式需老项目实证、零密钥）。',
    '2. 创作者感觉到什么：合并更快、不再被形式门岗误拦。',
    '3. 怎么验的（带图）：跑完 519 条单测。',
    '4. 碰没碰钱和老项目：没碰钱、没碰权限放行、没碰老项目存盘格式、没动用户文件（零花费，仅开发交付脚本与 PR 模板）。',
    '5. 删了什么：删除旧版文书形式检查。',
  ].join('\n')
  assert.equal(checkPaidRunId(ruleDiscussionBody).ok, true)
  assert.equal(evaluatePrBody({ body: ruleDiscussionBody, files: [{ path: 'scripts/pr-body-criteria.mjs', status: 'M' }], stage: 'push', evidence: { headSha: HEAD40 } }).blocked, false)

  for (const bad of [
    '4. 碰没碰钱和老项目：真花过钱跑了一次验证',
    '4. 碰没碰钱和老项目：碰了钱：跑了真付费实跑，待填',
    '4. 碰没碰钱和老项目：碰了钱，花了 $0.42 实测生成',
    '4. 碰没碰钱和老项目：真付费抽检通过，运行号：待填',
    '4. 碰没碰钱和老项目：real spend ok, run id: TBD',
    '运行号：pending',
  ]) {
    const res = checkPaidRunId(bad)
    assert.equal(res.ok, false, `should block: ${bad}`)
    const viaEntry = evaluatePrBody({ body: bad, files: docsChange, evidence: { headSha: HEAD40 } })
    assert.equal(viaEntry.blocked, true, `evaluatePrBody should block: ${bad}`)
  }
})

test('阻断 2 的否定只管本句，实际扣费要看当段凭据', () => {
  const first = '1. 实际扣费 2 元，任务号：task_01MA961A8S416CVP5SY7G3VT4C'
  const both = first + '\n2. 实际扣费 3 元'
  assert.equal(checkPaidRunId(both, { paidStrict: true }).ok, false)
  assert.equal(checkPaidRunId(both + '，运行号：paid-20261226-02').ok, true)
  const original = '未调用真实供应商、未在安装版整程生成，不涉及实际扣费。'
  for (const text of [original, '未访问真实供应商、未产生实际扣费，未验证移动硬盘', '没有实际付费，未产生实际花费', '未涉及实际扣费', '实际扣费规则应附编号', '未执行真付费实跑', '真花过钱需填写运行号，付费抽检必须留证']) {
    const result = checkPaidRunId(text, { paidStrict: true })
    assert.equal(result.ok, true, text)
    assert.equal(result.applicable, false, text)
  }
  const mixed = '没花钱，另一笔实际扣费 ￥2'
  for (const stage of ['push', 'merge']) {
    const blocked = (text) => evaluatePrBody({ body: FIVE_LINE + '\n' + text, files: docsChange, stage, evidence: { headSha: HEAD40 } }).blocked
    assert.equal(blocked(original), false)
    assert.equal(blocked(mixed), true)
    assert.equal(blocked(mixed + '，运行号：paid-20261226-01'), false)
  }
})

test('阻断 2 的非零金额和相邻的否定语段不能豁免消费', () => {
  for (const text of [
    '花了 10 元', '实际扣费 10.00 元', '实际花费 1.0 元', '实际付费 0.01 元', '花了 $0.42',
    '没花钱，另一笔实际扣费 ￥2', '实际扣费 2 元；其余未花钱', '实际扣费 0 元。另一笔花了 10 元',
    '不涉及实际扣费但另一笔实际扣费 ￥2', '真花过钱必须留证，已真付费', 'no paid run, real spend ok',
    'spend-paid-sample：协调豁免：只改文案；另一笔实际扣费 2 元',
    '实际扣费 2 元（优惠券 0 元）', '实际扣费 0 元且花了 2 元', '未产生实际扣费 另一项实际花费 3 元',
  ]) {
    assert.equal(checkPaidRunId(text).ok, false, text)
    const withProof = checkPaidRunId(text + '，任务号：task_01MA961A8S416CVP5SY7G3VT4C')
    assert.equal(withProof.ok && withProof.applicable, true, text)
    assert.equal(checkPaidRunId('3. 走查 actions/runs/123456\n4. ' + text).ok, false, text)
  }
  for (const text of ['实际扣费 0 元', '实际花费 0.00 元', '实际付费 ￥0', '花了 $0.00', '付费抽检：零花费']) {
    assert.equal(checkPaidRunId(text, { paidStrict: true }).applicable, false, text)
  }
})

test('阻断 3（改了存盘格式必须有老项目打开/迁移实证）：无实证或占位词必拦，附测试文件/运行凭据放行', () => {
  const saveFiles = [{ path: 'electron/workspace/legacyProjectMigration.ts', status: 'M' }]
  const reviewLine = `通过：已核对迁移逻辑 ${HEAD40}`

  for (const badBody of [
    `${FIVE_LINE}\n${reviewLine}`,
    `4. 碰没碰钱和老项目：老项目试过能打开\n${reviewLine}`,
    `4. 碰没碰钱和老项目：老项目迁移 未验证：缺数据\n${reviewLine}`,
    `4. 碰没碰钱和老项目：老项目迁移 TBD\n${reviewLine}`,
  ]) {
    const res = evaluatePrBody({ body: badBody, files: saveFiles, stage: 'merge', evidence: { headSha: HEAD40 } })
    assert.equal(res.blocked, true, `should block save-format without proof:\n${badBody}`)
    assert.equal(res.blockers.saveFormat.ok, false)
  }

  for (const goodBody of [
    `4. 碰没碰钱和老项目：老项目跑过 electron/projects/v0251LegacyRoundtrip.oldUser.test.ts 全绿\n${reviewLine}`,
    `3. 怎么验的（带图）：跑过 tests/ux/core-a-old-project.packaged.mjs，截图 old-open.png\n${reviewLine}`,
    `## 验收证据\n- upgrade-path：electron/catalog/upgradeKeepsWorkingModels.test.ts 绿\n${reviewLine}`,
  ]) {
    const res = evaluatePrBody({ body: goodBody, files: saveFiles, stage: 'merge', evidence: { headSha: HEAD40 } })
    assert.equal(res.blocked, false, `should pass save-format with proof:\n${res.lines.join('\n')}`)
  }
})

test('阻断 4（密钥与本机个人路径）：明文 API key / token / 私钥 / 本地路径一律拦截（含代码块内）', () => {
  assert.equal(checkBodySecrets(FIVE_LINE).ok, true)
  assert.equal(checkBodySecrets('```ts\nconst apiKey = "placeholder"\n```').ok, true)

  const fakeOpenAiKey = ['sk', 'live9X4kQ8mP2vR7nT1wY5zA3bC6dE8fG0hJ'].join('-')
  const fakeGhToken = ['ghp', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'].join('_')
  const fakePem = ['-----BEGIN', 'RSA PRIVATE', 'KEY-----\nMIIE...'].join(' ')
  const fakeMacUser = ['', 'Users', 'alice', 'Nomi', 'log.txt'].join('/')
  const fakeMacTmp = ['', 'private', 'tmp', 'dump.json'].join('/')
  const fakeWinUser = ['C:', 'Users', 'alice', 'Desktop', 'out.log'].join('\\')

  for (const [label, text] of [
    ['OpenAI key', `测试时用了 ${fakeOpenAiKey}`],
    ['GitHub token in fence', `\`\`\`\n${fakeGhToken}\n\`\`\``],
    ['Private key PEM', fakePem],
    ['macOS user path', `截图在 ${fakeMacUser}`],
    ['macOS tmp path', `日志 ${fakeMacTmp}`],
    ['Windows user path', `报告 ${fakeWinUser}`],
    ['Keyword secret assignment', ['api_key', '=', '"a9F2kL8mQ4xZ7pW1nR6vT3yB"'].join(' ')],
  ]) {
    const res = evaluatePrBody({ body: `${FIVE_LINE}\n${text}`, files: docsChange, evidence: { headSha: HEAD40 } })
    assert.equal(res.blocked, true, `${label} must be blocked`)
    assert.equal(res.blockers.secrets.ok, false, label)
  }
})

test('基于内容的验收有效性（验过的东西不因提交号变了重验）：主干合并/rebase、合车 merge-tree、纯文档测试提交均放行；改产品代码必拦', (t) => {
  const root = makeTempDir('content-review-')
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const runGit = (args) => execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' },
  })
  const write = (rel, content) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
    fs.writeFileSync(path.join(root, rel), content)
  }
  runGit(['init', '-q', '-b', 'main'])
  write('src/a.ts', 'export const a = 1\n')
  write('src/b.ts', 'export const b = 1\n')
  write('src/mainOnly.ts', 'export const m = 1\n')
  runGit(['add', '-A'])
  runGit(['commit', '-q', '-m', 'base'])
  runGit(['update-ref', 'refs/remotes/origin/main', 'HEAD'])

  // 分支 A：改 src/a.ts，拿到验收 HEAD A
  runGit(['checkout', '-q', '-b', 'feat-a'])
  write('src/a.ts', 'export const a = 2\n')
  runGit(['add', '-A'])
  runGit(['commit', '-q', '-m', 'feat a'])
  const reviewedA = runGit(['rev-parse', 'HEAD']).trim()

  // 情形 3：验收后只改文档、测试、登记表 → 原「通过」照算
  write('docs/notes.md', 'doc update\n')
  write('src/a.test.ts', 'export const t = 1\n')
  write('scripts/test-types-baseline.json', '{}\n')
  runGit(['add', '-A'])
  runGit(['commit', '-q', '-m', 'docs and tests only'])
  const headAfterDocs = runGit(['rev-parse', 'HEAD']).trim()
  assert.equal(isNonProductReviewPath('docs/notes.md'), true)
  assert.equal(isNonProductReviewPath('src/a.test.ts'), true)
  assert.equal(isNonProductReviewPath('src/a.ts'), false)
  const docRes = checkHeadAncestry({ git: runGit, accepted: reviewedA, head: headAfterDocs })
  assert.equal(docRes.ok, true, JSON.stringify(docRes))

  // 情形 1：主干推进了 src/mainOnly.ts，分支 A rebase 到最新主干（提交号全变，但产品改动一字未变）→ 原「通过」照算
  runGit(['checkout', '-q', 'main'])
  write('src/mainOnly.ts', 'export const m = 2\n')
  runGit(['add', '-A'])
  runGit(['commit', '-q', '-m', 'main advances'])
  runGit(['update-ref', 'refs/remotes/origin/main', 'HEAD'])
  runGit(['checkout', '-q', 'feat-a'])
  runGit(['rebase', '-q', 'main'])
  const headAfterRebase = runGit(['rev-parse', 'HEAD']).trim()
  assert.notEqual(headAfterRebase, reviewedA)
  const rebaseRes = checkHeadAncestry({ git: runGit, accepted: reviewedA, head: headAfterRebase })
  assert.equal(rebaseRes.ok, true, JSON.stringify(rebaseRes))

  // 反例：产品代码真变了 → 必须拦截要求按新 HEAD 重验
  write('src/a.ts', 'export const a = 999\n')
  runGit(['add', '-A'])
  runGit(['commit', '-q', '-m', 'real product change after review'])
  const headAfterProdEdit = runGit(['rev-parse', 'HEAD']).trim()
  const prodEditRes = checkHeadAncestry({ git: runGit, accepted: reviewedA, head: headAfterProdEdit })
  assert.equal(prodEditRes.ok, false, JSON.stringify(prodEditRes))

  // 情形 2：合车（train 分支从 main 拉出，干净自动合并已验分支 A 与已验分支 B）→ 整车自动通过
  runGit(['checkout', '-q', '-b', 'feat-b', 'main'])
  write('src/b.ts', 'export const b = 2\n')
  runGit(['add', '-A'])
  runGit(['commit', '-q', '-m', 'feat b'])
  const reviewedB = runGit(['rev-parse', 'HEAD']).trim()

  runGit(['checkout', '-q', '-b', 'train', 'main'])
  runGit(['merge', '-q', '--no-ff', reviewedA, '-m', 'merge feat-a'])
  runGit(['merge', '-q', '--no-ff', reviewedB, '-m', 'merge feat-b'])
  const trainHead = runGit(['rev-parse', 'HEAD']).trim()
  const trainRes = checkHeadAncestry({ git: runGit, accepted: reviewedA, head: trainHead, acceptedHeads: [reviewedA, reviewedB] })
  assert.equal(trainRes.ok, true, JSON.stringify(trainRes))

  // 合车反例：如果合车里混进了未验收的分支 C → 必拦！
  runGit(['checkout', '-q', '-b', 'feat-c', 'main'])
  write('src/c.ts', 'export const c = 1\n')
  runGit(['add', '-A'])
  runGit(['commit', '-q', '-m', 'unreviewed c'])
  const unreviewedC = runGit(['rev-parse', 'HEAD']).trim()
  runGit(['checkout', '-q', 'train'])
  runGit(['merge', '-q', '--no-ff', unreviewedC, '-m', 'merge unreviewed c'])
  const badTrainHead = runGit(['rev-parse', 'HEAD']).trim()
  const badTrainRes = checkHeadAncestry({ git: runGit, accepted: reviewedA, head: badTrainHead, acceptedHeads: [reviewedA, reviewedB] })
  assert.equal(badTrainRes.ok, false, JSON.stringify(badTrainRes))

  // 经 evaluatePrBody 端到端验证：旧 SHA 的「通过」在产品代码变动后必拦！
  const staleReviewBlocked = evaluatePrBody({
    body: `${FIVE_LINE}\n通过：旧版核对完成 ${reviewedA.slice(0, 12)}\n`,
    files: [{ path: 'src/workbench/generationCanvas/runner/generationRunController.ts', status: 'M' }],
    stage: 'merge',
    evidence: {
      headSha: headAfterProdEdit,
      headRelation: (acc, hd, opts) => checkHeadAncestry({ git: runGit, accepted: acc, head: hd, ...opts }),
    },
  })
  assert.equal(staleReviewBlocked.blocked, true, '旧 SHA 通过在产品代码变更后必须拦截')

  // 经 checkBottomLineReview / evaluatePrBody 端到端验证合车多提交号放行
  const trainBody = `${FIVE_LINE}\n通过：合车均已核对\n合车验收 HEAD：${reviewedA} ${reviewedB}\n`
  const trainVerdict = checkBottomLineReview(trainBody, {
    bottomLine: { hit: true, labels: ['扣钱'] },
    stage: 'merge',
    headSha: trainHead,
    headRelation: (acc, hd, opts) => checkHeadAncestry({ git: runGit, accepted: acc, head: hd, ...opts }),
  })
  assert.equal(trainVerdict.ok, true, trainVerdict.lines.join('\n'))
  void spawnSync
})

const review = (verifier) => checkIndependentAcceptance(
  `实现线：I-x\n## 独立验收\n验收线：${verifier}\n报告：docs/evidence/r.md\n报告首行：通过\n验收 HEAD：abcdef1`,
  { strict: true, headSha: 'abcdef1', readReport: () => `通过\n验收 HEAD：abcdef1\n验收线：${verifier}` },
)

test('写审分离 · 旧案：同线，或改大小写、空白、标点伪装成另一条线，均红', () => {
  for (const verifier of ['I-x', '  i-X  ', ' i - X。', '**@I-x**（复验）', 'Ｉ－ｘ']) {
    const result = review(verifier)
    assert.equal(result.ok, false, verifier)
    assert.match(result.lines.join('\n'), /✖ 验收线编号 .*和实现线相同/, verifier)
  }
})

test('写审分离 · 正例：不同的验收线和匹配的报告均绿，不按子串判断', () => {
  for (const verifier of ['V-x', 'I-x-2']) assert.equal(review(verifier).ok, true, verifier)
})

test('写审分离 · 空白和纯标点不算编号，不能吃进下一行的报告地址', () => {
  for (const verifier of ['', '   ', '**@**']) {
    const result = checkIndependentAcceptance(`实现线：I-x\n## 独立验收\n验收线：${verifier}\n报告：docs/evidence/r.md`)
    assert.equal(result.ok, false)
    assert.match(result.lines.join('\n'), /没写验收线编号/)
  }
})

const acceptanceResult = (first) => checkIndependentAcceptance(
  `实现线：I-x\n## 独立验收\n验收线：V-x\n报告：docs/evidence/r.md\n报告首行：${first}\n验收 HEAD：abcdef1`,
  { strict: true, headSha: 'abcdef1' },
)

test('验收首行 · 通过与复验均放行（全拦必红）', () => {
  for (const first of ['通过：8 项核对完成', '通过（复验）：阻断已解除']) {
    assert.equal(classifyAcceptanceVerdict(first).verdict, 'pass', first)
    assert.equal(acceptanceResult(first).ok, true)
  }
})

test('验收首行 · 不通过判 fail', () => {
  assert.equal(classifyAcceptanceVerdict('不通过：撤销会丢字').verdict, 'fail')
  assert.equal(acceptanceResult('不通过：撤销会丢字').ok, false)
})

test('验收首行 · 有条件通过与旧标题均提示固定格式（旧判法必红）', () => {
  for (const first of [
    '有条件通过：缺真机', '仍通过：已复查', '【独立验收 · 通过】PR #1752（HEAD …）',
    '验收线 = Codex，验收 HEAD = abc：通过（...）', '结论：通过', '通过率为 100%',
    '结论：有条件通过（复查结果：通过）', '待复核（单测：通过）', '待复核；单测：通过',
  ]) {
    const result = acceptanceResult(first)
    assert.equal(result.ok, false, first)
    assert.match(result.lines.join('\n'), /报告第一行要以『通过』或『不通过』开头，例：通过：<一句话>；复验写『通过（复验）：…』/, first)
  }
})

test('验收首行 · 忽略行首标记，按通过后的分隔符判定并保留阻断', () => {
  for (const separator of ['', ' ', ':', '：', '.', '。', ',', '，', '!', ';', '；', '(', '（']) {
    const first = `  # > **「通过${separator}${separator ? '核对完成' : ''}`
    assert.deepEqual(classifyAcceptanceVerdict(first), { verdict: 'pass', blocked: false })
  }
  assert.equal(acceptanceResult('通过：初验不通过的问题已修复').ok, true)
  // 正文常把报告首行包成行内代码贴进来（#2067 的「报告首行：`通过（复验）：…`」曾被误判认不出）
  assert.deepEqual(classifyAcceptanceVerdict('`通过（复验）：A / B / C 已复核`'), { verdict: 'pass', blocked: false })
  assert.equal(acceptanceResult('`通过（复验）：A / B / C 已复核`').ok, true)
  assert.equal(classifyAcceptanceVerdict('`不通过：撤销会丢字`').verdict, 'fail')
  assert.equal(acceptanceResult('`有条件通过：缺真机`').ok, false)
  assert.deepEqual(classifyAcceptanceVerdict('`通过`'), { verdict: 'pass', blocked: false })
  assert.equal(classifyAcceptanceVerdict('`通过率为 100%`').verdict, 'unknown')
  assert.equal(acceptanceResult('通过：仍有阻断 B1').ok, false)
})

test('独立验收报告路径紧跟中文标点也能读取，仍拒绝无效路径', () => {
  const check = (reference) => {
    let read = null
    const result = checkIndependentAcceptance(`实现线：线 A\n\n## 独立验收\n报告${reference}\n验收线：线 B\n报告首行：通过\n验收 HEAD：aaaaaaaa`, {
      strict: true,
      headSha: 'aaaaaaaa',
      readReport: (path) => { read = path; return undefined },
    })
    return { result, read }
  }
  for (const reference of [
    '：/Users/a/b/V-x.md',
    ':/Users/a/b/V-x.md',
    '：（/Users/a/b/V-x.md）',
    '：「/Users/a/b/V-x.md」',
  ]) {
    const { result, read } = check(reference)
    assert.equal(result.ok, true, reference)
    assert.equal(read, '/Users/a/b/V-x.md', reference)
  }
  for (const reference of ['：foo/bar.md', '：/Users/a/b/V-x.txt']) {
    const { result, read } = check(reference)
    assert.equal(result.ok, false, reference)
    assert.equal(read, null, reference)
  }
  assert.equal(check('：https://example.com/V-x.md').result.ok, true)
  assert.equal(check(String.raw`：C:\reports\V-x.md`).read, String.raw`C:\reports\V-x.md`)
  assert.equal(check('：/Users/a/b/V-x.md，下一项').read, '/Users/a/b/V-x.md')
})

test('英文标题提示函数与规则生效宽限辅助仍保持行为一致', () => {
  assert.equal(englishHeadingHint('## Independent acceptance\nx', '独立验收').includes('英文标题'), true)
  assert.equal(englishHeadingHint('## 设计卡', '设计卡'), '')
  assert.equal(isGrandfathered({ createdAt: '2026-10-02T00:00:00Z' }), true)
  assert.equal(isGrandfathered({ createdAt: '2026-10-08T00:00:00Z' }), false)
  assert.equal(isGrandfathered({ createdAt: null }), false)
})

test('合并前报告：抬头 + 判据行 + 结论', () => {
  const report = mergeReport(7, evaluatePrBody({ body: FIVE_LINE, files: docsChange, evidence: { headSha: HEAD40 } }))
  assert.match(report.text, /^合并前扫描 · PR #7/)
  assert.match(report.text, /扫描干净/)
})

test('拍板图认领还没 implemented：推送档只提醒，合并档判红（翻 implemented 是验收线的事）', () => {
  const boards = { Main: { elements: [{ id: 'topbar.title', anchor: '[data-board="topbar.title"]', status: 'implemented' }, { id: 'group.header', anchor: '未定', status: 'in-progress' }] } }
  const body = '## 拍板图\n- Main: topbar.title, group.header'
  const push = checkBoardClaim(body, { boards, stage: 'push' })
  assert.equal(push.ok, true)
  assert.match(push.lines.join('\n'), /⚠ 拍板图认领还没验收（1 条/)
  assert.match(push.lines.join('\n'), /group\.header 还是 in-progress/)
  assert.doesNotMatch(push.lines.join('\n'), /✅ 拍板图/)
  const merge = checkBoardClaim(body, { boards, stage: 'merge' })
  assert.equal(merge.ok, false)
  assert.match(merge.lines.join('\n'), /✖ 拍板图认领未过（1 条）[\s\S]*group\.header 还是 in-progress/)
  // 不传 stage 当合并档（默认严）
  assert.equal(checkBoardClaim(body, { boards }).ok, false)
  // 推送档也只放过「还没翻」这一种：认领了清单里没有的元素照样红
  assert.equal(checkBoardClaim('## 拍板图\n- Main: 不存在的元素', { boards, stage: 'push' }).ok, false)
  // 缺用户原话的 deferred、非法状态都不是「在等验收」，推送档照样红
  const odd = { Main: { elements: [{ id: 'a', status: 'deferred' }, { id: 'b', status: 'half-done' }] } }
  const oddPush = checkBoardClaim('## 拍板图\n- Main: a, b', { boards: odd, stage: 'push' })
  assert.equal(oddPush.ok, false)
  assert.match(oddPush.lines.join('\n'), /a 还是 deferred[\s\S]*b 还是 half-done/)
})

test('机器产出重量：47 个真实 PR 的裁决及白名单后的新增量', async (t) => {
  const { default: replay } = await import('./fixtures/pr-weight-replay-45prs.json', { with: { type: 'json' } })
  const red = new Map([[1702, [9112, 10457]], [1703, [11455, 12134]], [1666, [1536, 6176]], [1668, [1002, 1562]]])
  assert.equal(new Set(replay.map(pr => pr.number)).size, 47)
  assert.equal(replay.filter(pr => pr.state === 'MERGED').length, 45)
  for (const number of [...red.keys(), 1667, 1697, 1709]) assert.ok(replay.some(pr => pr.number === number))
  for (const { number, files } of replay) {
    await t.test(`#${number}`, () => {
      const { weight } = evaluatePrBody({ body: STAR, files, evidence: {} })
      assert.equal(weight.ok, !red.has(number))
      if (red.has(number)) {
        const [largest, total] = red.get(number)
        assert.equal(weight.total, total)
        assert.match(weight.lines.join('\n'), new RegExp(String(largest)))
      }
    })
  }
})

test('推送档与合并档执行同一机器产出重量判据，白名单读取 PR 数据', () => {
  const file = (path, additions, extra) => ({ path, additions, status: 'A', ...extra })
  for (const stage of ['push', 'merge']) {
    const judge = (files, options = {}) => evaluatePrBody({ stage, files, body: STAR, evidence: {}, ...options })
    for (const extension of ['JSON', 'Jsonl', 'tXt', 'LOG', 'HTML', 'Csv', 'NDJSON']) {
      const name = `docs\\evidence\\probe.${extension}`
      assert.equal(judge([file(name, 1000)]).blocked, false)
      const over = judge([file(name, 1001)])
      assert.equal(over.blocked, true)
      assert.ok(over.lines.some(line => line.includes(name.replaceAll('\\', '/')) && line.includes('1001')))
      assert.ok(over.lines.some(line => line.includes('原始转储留在本机工作树、不提交；报告里写结论和数字；确实要进仓库的，登记进 docs/engineering/generated-allowlist.json 并写理由')))
    }
    for (const name of ['a.candidates.json', 'nested/a.candidates.json']) assert.equal(judge([file(name, 1001)]).blocked, true)
    const pair = [file('docs/a.txt', 1000), file('docs/b.txt', 1000)]
    assert.equal(judge(pair).blocked, false)
    assert.equal(judge([...pair, file('docs/c.txt', 1)]).blocked, true)
    const aggregate = judge(['a', 'b', 'c'].map(n => file(`docs/${n}.log`, 700)))
    assert.equal(aggregate.blocked, true)
    assert.match(aggregate.lines.join('\n'), /合计新增 2100 行/)
    assert.equal(judge([
      file('docs/screenshot.png', 9000, { binary: true }), file('docs/binary.json', 9000, { binary: true }),
      file('docs/removed.json', 9000, { status: 'D' }), file('config/data.json', 9000),
      ...['engineering/x.json', 'engineering/a/b/x.json', 'fixes/x.root-cause.json', 'design/boards/x/x.board.json',
        'design/boards/x/y/a.board.json', 'design/boards/x/y/source/a.html', 'design/boards/x/preview/v1/a.txt'].map(p => file(`docs/${p}`, 9000)),
    ]).weight.ok, true)
    for (const key of ['glob', 'reason', 'owner']) {
      for (const value of [undefined, '   ']) {
        const invalid = judge([], { allowlist: [{ glob: 'docs/**', reason: '验收', owner: '协调', [key]: value }] })
        assert.equal(invalid.blocked, true)
        assert.ok(invalid.lines.some(line => line.includes(key)))
      }
    }
    const sneakyGlob = { glob: 'docs/sneaky.jsonl', reason: '自批', owner: '实现线' }
    const selfRelaxed = judge(
      [file('docs/engineering/generated-allowlist.json', 5), file('docs/sneaky.jsonl', 1001)],
      { baseAllowlist: [], headAllowlist: [sneakyGlob] },
    )
    assert.equal(selfRelaxed.blocked, true, 'PR 不能自行放宽登记表来豁免同 PR 的超标文件')
    assert.match(selfRelaxed.lines.join('\n'), /不能在同一 PR 内自行豁免/)
  }
})

test('留言否决：同一头上后写的「不通过」必须拦住正文里已有的「通过」（回放 #2455 两留言）', () => {
  const head47 = '47ac620fa84cf8fde1f1097a01259f74584a29df'
  const bodyApproved = [
    '1. 做了什么：修订单清理',
    '2. 创作者感觉到什么：不误删',
    '3. 怎么验的：真窗口',
    '4. 碰没碰钱和老项目：没花钱，老项目见 electron/projects/v0251LegacyRoundtrip.oldUser.test.ts',
    '5. 删了什么：无',
    `通过（Mac 协调）：核对完成 ${head47}`,
  ].join('\n')
  const passComment = {
    id: '8110157064',
    author: 'aqm857886159',
    authorAssociation: 'OWNER',
    createdAt: '2026-12-27T02:48:10Z',
    body: `通过（Mac 协调）：点头和发出去的是同一份。\n\n验收 HEAD：${head47}`,
  }
  const vetoComment = {
    id: '8110327728',
    author: 'aqm857886159',
    authorAssociation: 'OWNER',
    createdAt: '2026-12-27T02:58:18Z',
    body: `不通过（Windows，订单清理）。请保留读不出来的草稿回执。\n\n验收 HEAD：${head47}`,
  }
  const files = [{ path: 'electron/productionRun/submissionIntent.ts', status: 'M' }]

  // 1) 回放 #2455：先「通过」后「不通过」，即使正文仍写着「通过」，合并档与推送档都必须判红
  const vetoed = evaluatePrBody({
    body: bodyApproved,
    files,
    comments: [passComment, vetoComment],
    stage: 'merge',
    evidence: { headSha: head47 },
  })
  assert.equal(vetoed.blocked, true)
  assert.equal(vetoed.blockers.commentVeto.ok, false)
  assert.match(vetoed.lines.join('\n'), /未解除的「不通过」.*2026-12-27T02:58:18Z.*不通过（Windows，订单清理）/)

  // 2) 同一头上后续新写「通过 + 提交号」解除否决
  const relifted = evaluatePrBody({
    body: bodyApproved,
    files,
    comments: [
      passComment,
      vetoComment,
      {
        id: '8110999999',
        author: 'aqm857886159',
        authorAssociation: 'OWNER',
        createdAt: '2026-12-27T03:30:00Z',
        body: `通过（复验）：坏回执已保护\n\n验收 HEAD：${head47}`,
      },
    ],
    stage: 'merge',
    evidence: { headSha: head47 },
  })
  assert.equal(relifted.blocked, false)
  assert.equal(relifted.blockers.commentVeto.ok, true)

  // 3) 干净合主干后产品代码一字未改（headRelation ok），旧头上的「不通过」依然有效
  const mergedMainHead = '9999999999999999999999999999999999999999'
  const stillVetoedAfterCleanMerge = evaluatePrBody({
    body: bodyApproved,
    files,
    comments: [passComment, vetoComment],
    stage: 'merge',
    evidence: {
      headSha: mergedMainHead,
      headRelation: () => ({ ok: true, note: '仅合主干，产品代码未变' }),
    },
  })
  assert.equal(stillVetoedAfterCleanMerge.blocked, true)
  assert.equal(stillVetoedAfterCleanMerge.blockers.commentVeto.ok, false)

  // 4) 推了真正修复代码的新头（headRelation false），旧头「不通过」不污染新头；新头获「通过」即过
  const fixedHead = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
  const bodyNewApproved = bodyApproved.replace(head47, fixedHead)
  const fixedAndApproved = evaluatePrBody({
    body: bodyNewApproved,
    files,
    comments: [passComment, vetoComment],
    stage: 'merge',
    evidence: {
      headSha: fixedHead,
      headRelation: () => ({ ok: false, reason: '产品代码已修改' }),
    },
  })
  assert.equal(fixedAndApproved.blocked, false)
  assert.equal(fixedAndApproved.blockers.commentVeto.ok, true)

  // 5) 非仓库成员（authorAssociation: NONE）的「不通过」不能恶意摘停自动合并
  const untrustedVeto = evaluatePrBody({
    body: bodyApproved,
    files,
    comments: [passComment, { ...vetoComment, authorAssociation: 'NONE' }],
    stage: 'merge',
    evidence: { headSha: head47 },
  })
  assert.equal(untrustedVeto.blocked, false)
  assert.equal(untrustedVeto.blockers.commentVeto.ok, true)

  // 6) 修改 .github/workflows/pr-veto.yml 计入「放行权限」底线
  const vetoWorkflowCheck = evaluatePrBody({
    body: '1. 改 veto 工作流',
    files: [{ path: '.github/workflows/pr-veto.yml', status: 'M' }],
    stage: 'merge',
    evidence: { headSha: head47 },
  })
  assert.equal(vetoWorkflowCheck.blocked, true)
  assert.ok(vetoWorkflowCheck.bottomLine.touchesPermission)

  // 7) 缺 authorAssociation 时向严边倒：仍能拦「不通过」，但不许解除已有「不通过」
  const missingAssocVeto = evaluatePrBody({
    body: bodyApproved,
    files,
    comments: [passComment, { ...vetoComment, authorAssociation: '' }],
    stage: 'merge',
    evidence: { headSha: head47 },
  })
  assert.equal(missingAssocVeto.blocked, true)
  assert.equal(missingAssocVeto.blockers.commentVeto.ok, false)

  const missingAssocPassCannotLift = evaluatePrBody({
    body: bodyApproved,
    files,
    comments: [
      passComment,
      vetoComment,
      {
        id: '8110999998',
        author: 'unknown',
        authorAssociation: '',
        createdAt: '2026-12-27T03:35:00Z',
        body: `通过（无身份字段）：试图解除\n\n验收 HEAD：${head47}`,
      },
    ],
    stage: 'merge',
    evidence: { headSha: head47 },
  })
  assert.equal(missingAssocPassCannotLift.blocked, true)
  assert.equal(missingAssocPassCannotLift.blockers.commentVeto.ok, false)

  // 8) 复现审查发现：10:00 旧留言、10:05 同头「通过」、10:10 把前者编辑成「不通过」→ 按 updatedAt 排在 10:10，必拦
  const editedOldCommentToVeto = evaluatePrBody({
    body: bodyApproved,
    files,
    comments: [
      {
        id: '8110990001',
        author: 'reviewer',
        authorAssociation: 'OWNER',
        createdAt: '2026-12-28T10:00:00Z',
        updatedAt: '2026-12-28T10:10:00Z',
        body: `不通过 ${head47}，编辑旧留言为否决`,
      },
      {
        id: '8110990002',
        author: 'reviewer',
        authorAssociation: 'OWNER',
        createdAt: '2026-12-28T10:05:00Z',
        updatedAt: '2026-12-28T10:05:00Z',
        body: `通过 ${head47}`,
      },
    ],
    stage: 'merge',
    evidence: { headSha: head47 },
  })
  assert.equal(editedOldCommentToVeto.blocked, true)
  assert.equal(editedOldCommentToVeto.blockers.commentVeto.ok, false)
  assert.match(editedOldCommentToVeto.blockers.commentVeto.lines.join('\n'), /2026-12-28T10:10:00Z/)

  // 9) 反方向对照：10:00「不通过」、10:02 留言在 10:10 编辑成同头「通过」→ 按 updatedAt 排在 10:10，解除否决
  const editedOldCommentToPass = evaluatePrBody({
    body: bodyApproved,
    files,
    comments: [
      {
        id: '8110990003',
        author: 'reviewer',
        authorAssociation: 'OWNER',
        createdAt: '2026-12-28T10:00:00Z',
        updatedAt: '2026-12-28T10:00:00Z',
        body: `不通过 ${head47}`,
      },
      {
        id: '8110990004',
        author: 'reviewer',
        authorAssociation: 'OWNER',
        createdAt: '2026-12-28T10:02:00Z',
        updatedAt: '2026-12-28T10:10:00Z',
        body: `通过 ${head47}`,
      },
    ],
    stage: 'merge',
    evidence: { headSha: head47 },
  })
  assert.equal(editedOldCommentToPass.blocked, false)
  assert.equal(editedOldCommentToPass.blockers.commentVeto.ok, true)

  // 10) 仅带编辑标记但缺少 updatedAt 时 fail-closed，绝不盲信 createdAt
  const editedWithoutUpdatedAt = evaluatePrBody({
    body: bodyApproved,
    files,
    comments: [
      {
        id: '8110990005',
        author: 'reviewer',
        authorAssociation: 'OWNER',
        createdAt: '2026-12-28T10:00:00Z',
        includesCreatedEdit: true,
        body: `不通过 ${head47}`,
      },
      {
        id: '8110990006',
        author: 'reviewer',
        authorAssociation: 'OWNER',
        createdAt: '2026-12-28T10:05:00Z',
        body: `通过 ${head47}`,
      },
    ],
    stage: 'merge',
    evidence: { headSha: head47 },
  })
  assert.equal(editedWithoutUpdatedAt.blocked, true)
  assert.equal(editedWithoutUpdatedAt.blockers.commentVeto.ok, false)
  assert.match(editedWithoutUpdatedAt.blockers.commentVeto.lines.join('\n'), /updatedAt/)

  // 11) 同秒平手反例（两种创建/数组顺序）：生效时刻 updatedAt 同为 10:10:00Z 时，无法证明通过更晚，两种顺序都必拦
  const sameSecondVeto = {
    id: '8110990007',
    author: 'reviewer-a',
    authorAssociation: 'OWNER',
    createdAt: '2026-12-28T10:00:00Z',
    updatedAt: '2026-12-28T10:10:00Z',
    body: `不通过 ${head47}，同秒否决`,
  }
  const sameSecondPass = {
    id: '8110990008',
    author: 'reviewer-b',
    authorAssociation: 'OWNER',
    createdAt: '2026-12-28T10:05:00Z',
    updatedAt: '2026-12-28T10:10:00Z',
    body: `通过 ${head47}`,
  }
  for (const pair of [[sameSecondVeto, sameSecondPass], [sameSecondPass, sameSecondVeto]]) {
    const directVeto = checkCommentVeto(pair, { headSha: head47 })
    assert.equal(directVeto.ok, false)
    const tiedRes = evaluatePrBody({
      body: bodyApproved,
      files,
      comments: pair,
      stage: 'merge',
      evidence: { headSha: head47 },
    })
    assert.equal(tiedRes.blocked, true)
    assert.equal(tiedRes.blockers.commentVeto.ok, false)
  }
})

test('阻断 2 只认写着付费那一段里的编号：别处走查的号不顶数，厂商任务号算', () => {
  const walk = '3. 怎么验的（带图）：Windows 走查 https://github.com/o/r/actions/runs/51738603865'
  assert.equal(checkPaidRunId(`${walk}\n4. 碰没碰钱和老项目：真付费抽检通过`).ok, false)
  assert.equal(checkPaidRunId(`${walk}\n4. 碰没碰钱和老项目：真付费抽检通过，任务号：task_01MA961A8S416CVP5SY7G3VT4C`).ok, true)
})

test('阻断 7（新增界面短词）：键值皆新且中文 6 字以内才拦；改名和改长句不拦；纯修 bug 无图须非作者通过', () => {
  const baseTs = `export const zhTimelineEditor = {\n  exporting: '{{percent}}% · 取消',\n  oldKey: '保留值',\n  dragToTimeline: '加入时间轴（点击贴尾）',\n} as const\n`
  const headTs = `export const zhTimelineEditor = {\n  exporting: '查看导出',\n  renamedKey: '保留值',\n  addNamed: '将「{{name}}」加入时间轴',\n  addToCut: '加入',\n  longHint: '这是一句超过六个字的长说明',\n  dragToTimeline: '点击预览，点「加入」接到片尾',\n} as const\n`
  const localeFiles = [{ path: 'src/i18n/locales/timelineEditor.ts', status: 'M' }]
  const detected = detectNewUiShortWords({
    files: localeFiles,
    show: (ref) => (ref === 'base' ? baseTs : headTs),
  })
  assert.deepEqual(detected.words, ['加入'])

  // 反例 1：新增了短词但正文没写「图：... → ...」→ 合并档必拦，报错直接列出词和该写的一行
  const missingLine = evaluatePrBody({
    body: FIVE_LINE,
    files: localeFiles,
    newUiShortWords: detected.words,
    stage: 'merge',
    evidence: { headSha: HEAD40 },
  })
  assert.equal(missingLine.blocked, true)
  assert.match(missingLine.lines.join('\n'), /新增了界面短词（加入）/)
  assert.match(missingLine.lines.join('\n'), /图：<哪张批过的图> → 加入/)

  // 正例：写明批过的图和词 → 零人工直接放行
  const withPicture = evaluatePrBody({
    body: `${FIVE_LINE}\n图：designs/preview/2026-12-26-editing → 加入\n`,
    files: localeFiles,
    newUiShortWords: detected.words,
    stage: 'merge',
    evidence: { headSha: HEAD40 },
  })
  assert.equal(withPicture.blocked, false, withPicture.lines.join('\n'))

  // 反例 2：纯修 bug 无图只写「图：没有，因为……」但没有非作者「通过」→ 合并档必拦；补上非作者「通过 + HEAD」才放行
  const noPicBody = `${FIVE_LINE}\n图：没有，因为纯修 bug 补回漏掉的按钮\n`
  const noPicUnapproved = evaluatePrBody({
    body: noPicBody,
    files: localeFiles,
    newUiShortWords: detected.words,
    stage: 'merge',
    evidence: { headSha: HEAD40 },
  })
  assert.equal(noPicUnapproved.blocked, true)
  assert.match(noPicUnapproved.lines.join('\n'), /无图新词/)
  const noPicApproved = evaluatePrBody({
    body: `${noPicBody}通过：核对无图新词合理 ${HEAD40.slice(0, 10)}\n`,
    files: localeFiles,
    newUiShortWords: detected.words,
    stage: 'merge',
    evidence: { headSha: HEAD40 },
  })
  assert.equal(noPicApproved.blocked, false, noPicApproved.lines.join('\n'))

  // 反例 3：只交代了部分新词或写占位图名 → 必拦并只点名漏掉的词
  const partial = evaluatePrBody({
    body: `${FIVE_LINE}\n图：designs/preview/2026-12-26-editing → 加入\n`,
    files: localeFiles,
    newUiShortWords: ['加入', '退回'],
    stage: 'merge',
    evidence: { headSha: HEAD40 },
  })
  assert.equal(partial.blocked, true)
  assert.match(partial.lines.join('\n'), /新增了界面短词（退回）/)
  assert.doesNotMatch(partial.lines.join('\n'), /图：<哪张批过的图> → 加入/)

  // 已有样张格的组件由提交四管，不重复问：新词已出现在同 PR 的样张快照里时，detectNewUiShortWords 跳过它
  const withSnap = detectNewUiShortWords({
    files: [
      ...localeFiles,
      { path: 'src/devlab/designLab/editing/__snapshots__/clip-01.snap', status: 'M' },
    ],
    show: (ref, file) => {
      if (file.endsWith('.snap')) return '# editing/clip-01\n<button> "加入"\n'
      return ref === 'base' ? baseTs : headTs
    },
  })
  assert.deepEqual(withSnap.words, [])
})

test('样张锁格快照路径：改或删已有 .snap 走底线非作者「通过」，只加新格不用', () => {
  const snapPath = 'src/devlab/designLab/v4/__snapshots__/v4-composer-permission-request.snap'

  // 正例：新增样张格（status=A）零人工直接放行
  const addedBl = classifyBottomLine([{ path: snapPath, status: 'A' }])
  assert.equal(addedBl.hit, false)
  const addedRes = evaluatePrBody({
    body: FIVE_LINE,
    files: [{ path: snapPath, status: 'A' }],
    stage: 'merge',
    evidence: { headSha: HEAD40 },
  })
  assert.equal(addedRes.blocked, false, addedRes.lines.join('\n'))

  // 反例 1：修改已有样张快照（status=M）无「通过」→ 拦，补非作者「通过 + HEAD」→ 过
  const modBl = classifyBottomLine([{ path: snapPath, status: 'M' }])
  assert.equal(modBl.hit, true)
  assert.deepEqual(modBl.labels, ['改批过的样子'])
  const modBlocked = evaluatePrBody({
    body: FIVE_LINE,
    files: [{ path: snapPath, status: 'M' }],
    stage: 'merge',
    evidence: { headSha: HEAD40 },
  })
  assert.equal(modBlocked.blocked, true)
  assert.match(modBlocked.lines.join('\n'), /改批过的样子/)
  const modApproved = evaluatePrBody({
    body: `${FIVE_LINE}\n通过：核对样张快照变更 ${HEAD40.slice(0, 10)}\n`,
    files: [{ path: snapPath, status: 'M' }],
    stage: 'merge',
    evidence: { headSha: HEAD40 },
  })
  assert.equal(modApproved.blocked, false, modApproved.lines.join('\n'))

  // 反例 2：删除已有样张快照（status=D）同样须非作者「通过」
  const delBl = classifyBottomLine([{ path: snapPath, status: 'D' }])
  assert.equal(delBl.hit, true)
  assert.deepEqual(delBl.labels, ['改批过的样子'])

  // 正例：跟着新批的图走，正文写了批过的图和点头人（非作者）直接放行，不额外卡住
  const withApprovedPic = evaluatePrBody({
    body: `${FIVE_LINE}\n批过的图：designs/preview/2026-12-30-editing · 点头：用户\n`,
    files: [{ path: snapPath, status: 'M' }],
    stage: 'merge',
    evidence: { headSha: HEAD40 },
  })
  assert.equal(withApprovedPic.blocked, false, withApprovedPic.lines.join('\n'))
  assert.match(withApprovedPic.lines.join('\n'), /改批过的样子：正文已写批过的图.*直接放行/)

  // 反例 3：批过的图点头人与作者相同（自批）仍拦住
  const selfNod = evaluatePrBody({
    body: `${FIVE_LINE}\n作者：Mac2-Gemini\n批过的图：designs/preview/2026-12-30-editing · 点头：Mac2-Gemini\n`,
    files: [{ path: snapPath, status: 'M' }],
    stage: 'merge',
    evidence: { headSha: HEAD40 },
  })
  assert.equal(selfNod.blocked, true)
  assert.match(selfNod.lines.join('\n'), /不能自批/)
})

test('点名的图文件在这份代码里找不到：不算数，要非作者「通过」（01-01 复跑 missing.png 能过）', () => {
  const missingPictures = (text) => repoPicturesMissing(text, ['docs/design/真有.png'])
  const words = ['加入']
  assert.equal(checkNewUiShortWordsLine('图：missing.png → 加入', { words, missingPictures }).needsReview, true)
  for (const found of ['真有.png', 'docs/design/真有.png', 'https://example.com/a.png']) {
    assert.equal(checkNewUiShortWordsLine(`图：${found} → 加入`, { words, missingPictures }).needsReview, false, found)
  }
  const nod = evaluatePrBody({
    body: `${FIVE_LINE}\n批过的图：designs/missing.png · 点头：用户\n`,
    files: [{ path: 'src/devlab/designLab/v4/__snapshots__/v4-composer-permission-request.snap', status: 'M' }],
    stage: 'merge',
    evidence: { headSha: HEAD40 },
    missingPictures,
  })
  assert.equal(nod.blocked, true)
  assert.match(nod.lines.join('\n'), /designs\/missing\.png），核不了/)
})
