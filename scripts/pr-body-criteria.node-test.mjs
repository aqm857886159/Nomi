// scripts/pr-body-criteria.mjs（推送前与合并前共用的 PR 正文判据库）的总入口测试。
// 单项判据（设计卡格子、独立验收、逃逸合同、报告）的细节测试在 scripts/merge-preflight.node-test.mjs（判据从那里搬过来，测试没丢）。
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
  checkEscapeContract,
  checkIndependentAcceptance,
  checkPaidRunId,
  classifyAcceptanceVerdict,
  classifyBottomLine,
  englishHeadingHint,
  evaluatePrBody,
  isGrandfathered,
  mergeReport,
} from './pr-body-criteria.mjs'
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

  // 5) 反例：云端治理棘轮（拍板清单合同 / self-written maxLoc 上调 / eslint-suppressions 上涨）无「通过」→ 必拦；带非作者「通过 + 提交号」→ 放行；只推进进度或下调 → 零人工放行
  const baseBoard = { Main: { board: 'Main', stage: 'explored', elements: [{ id: 'btn', label: '确定', status: 'missing', owner: '#1', assertions: [] }] } }
  const progressOnlyBoard = { Main: { board: 'Main', stage: 'built', elements: [{ id: 'btn', label: '确定', status: 'implemented', owner: '#2', assertions: ['a'] }] } }
  const contractChangedBoard = { Main: { board: 'Main', stage: 'explored', elements: [{ id: 'btn', label: '改了文案', status: 'missing', owner: '#1', assertions: [] }] } }

  // 拍板进度推进（status/assertions/owner + explored -> built）→ 零人工放行
  assert.equal(evaluatePrBody({
    body: FIVE_LINE,
    files: [{ path: 'docs/design/boards/2026-12-26/Main.board.json', status: 'M' }],
    stage: 'merge',
    evidence: { headSha: HEAD40, baseBoards: baseBoard, boards: progressOnlyBoard },
  }).blocked, false)

  // 拍板合同变更 → 无「通过」必拦，有「通过 + HEAD」放行
  assert.equal(evaluatePrBody({
    body: FIVE_LINE,
    files: [{ path: 'docs/design/boards/2026-12-26/Main.board.json', status: 'M' }],
    stage: 'merge',
    evidence: { headSha: HEAD40, baseBoards: baseBoard, boards: contractChangedBoard },
  }).blocked, true)
  assert.equal(evaluatePrBody({
    body: `${FIVE_LINE}\n通过：已核对拍板合同 ${HEAD40.slice(0, 12)}\n`,
    files: [{ path: 'docs/design/boards/2026-12-26/Main.board.json', status: 'M' }],
    stage: 'merge',
    evidence: { headSha: HEAD40, baseBoards: baseBoard, boards: contractChangedBoard },
  }).blocked, false)

  // self-written-loc-baseline.json maxLoc 上调 → 无「通过」必拦，有「通过 + HEAD」放行；下调 → 零人工放行
  assert.equal(evaluatePrBody({
    body: FIVE_LINE,
    files: [{ path: 'scripts/self-written-loc-baseline.json', status: 'M' }],
    stage: 'merge',
    evidence: { headSha: HEAD40, baseLocBaseline: { maxLoc: 100 }, locBaseline: { maxLoc: 120 } },
  }).blocked, true)
  assert.equal(evaluatePrBody({
    body: `${FIVE_LINE}\n通过：已核对容量上调 ${HEAD40.slice(0, 12)}\n`,
    files: [{ path: 'scripts/self-written-loc-baseline.json', status: 'M' }],
    stage: 'merge',
    evidence: { headSha: HEAD40, baseLocBaseline: { maxLoc: 100 }, locBaseline: { maxLoc: 120 } },
  }).blocked, false)
  assert.equal(evaluatePrBody({
    body: FIVE_LINE,
    files: [{ path: 'scripts/self-written-loc-baseline.json', status: 'M' }],
    stage: 'merge',
    evidence: { headSha: HEAD40, baseLocBaseline: { maxLoc: 100 }, locBaseline: { maxLoc: 95 } },
  }).blocked, false)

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
    'scripts/self-written-loc-baseline.json',
    'eslint-suppressions.json',
    'docs/engineering/generated-allowlist.json',
  ]) {
    assert.equal(isNonProductReviewPath(ratchetPath), false, `${ratchetPath} must not bypass review reuse`)
  }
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

test('reviewed push admission is exact for every new contract and leaves all settlement/default branches strict', () => {
  const file = 'docs/fixes/2026-10-12-a.root-cause.json'
  const contract = { file, added: true, detected_by: 'user' }
  const options = { stage: 'push', reviewed: [file] }
  assert.equal(checkEscapeContract('', [contract], [], [], [], options).ok, true)
  for (const [contracts, admission] of [
    [[contract], {}], [[contract], { ...options, stage: 'merge' }],
    [[contract], { ...options, stage: 'unknown' }], [[contract], { stage: 'push', reviewed: [] }],
    [[{ ...contract, added: false }], options],
    [[contract, { ...contract, file: 'docs/fixes/2026-10-12-b.root-cause.json' }], options],
  ]) assert.equal(checkEscapeContract('', contracts, [], [], [], admission).ok, false)
  assert.equal(checkEscapeContract('', [], ['FB-fixed'], [], [], options).ok, false, 'fixed transition still requires its contract')
  assert.equal(checkEscapeContract('', [{ ...contract, added: false }], [], [], [file]).ok, true, 'settled revision behavior retained')
})

test('用户发现的问题转 fixed 的 PR 要有真实场景复现一节：五行答了、修前修后有凭据；该走哪些地方不列清单', () => {
  const contract = { file: 'docs/fixes/2026-11-02-a.root-cause.json', added: true, detected_by: 'user' }
  const judge = (body, options = {}) => checkEscapeContract(body, [contract], ['USER-a'], [], [], options)
  const section = (changes = {}) => {
    const fields = {
      用户的流程: '把剧本给 Agent 出分镜，点生成资产图，报错后放着去忙，回来和重启后还卡（用户原话）',
      我走的: '同样的步骤，真应用真模型，放置和重启都走',
      差别: '并发上限用本机代理模拟，不改变结论：本机怎么处理这个报错才是问题',
      修前: '看到同样的报错和锁定 docs/evidence/a/before.log',
      修后: '同样的步骤走通 https://github.com/o/r/actions/runs/12345678',
      ...changes,
    }
    return `正文\n\n## 真实场景复现\n\n${Object.entries(fields).filter(([, value]) => value !== null).map(([name, value]) => `- ${name}：${value}`).join('\n')}\n\n## 别的\n\n- 修后：这一节外面的不算\n`
  }

  assert.equal(judge(section()).ok, true)
  assert.match(judge(section()).lines.join('\n'), /✅ 真实场景复现/)
  assert.equal(judge(section({ 差别: '无' })).ok, true, '和用户那次一模一样可以写无')
  assert.equal(judge(section({ 我走的: '只有设置页这一处' })).ok, true, '走哪些地方每个问题自己推，门岗不列清单')

  for (const [body, why] of [
    ['', '没有这一节'],
    ['## 验收证据\n\n- 修前：docs/evidence/a.log\n- 修后：docs/evidence/b.log', '别的节不算'],
    [section({ 用户的流程: null }), '不写用户怎么走的'],
    [section({ 我走的: null }), '不写自己怎么走的'],
    [section({ 差别: null }), '不写差别'],
    [section({ 修前: null }), '没有修前'],
    [section({ 修后: null }), '没有修后，那一节外面的不算'],
    [section({ 修前: '复现了' }), '光说不算'],
    [section({ 修后: '#124' }), '裸 PR 号证明不了谁跑过'],
    [section({ 修前: '未验证：无' }), '未验证要写清原因'],
    [section({ 修前: '未验证' }), '未验证要写原因'],
  ]) {
    const result = judge(body)
    assert.equal(result.ok, false, why)
    assert.match(result.lines.join('\n'), /✖ 这个 PR 修的是用户发现的问题/, why)
  }

  const unverified = judge(section({ 修前: '未验证：缺对方的中转和 Key' }))
  assert.equal(unverified.ok, true, 'P3：没有真实资源记 unverified')
  assert.match(unverified.lines.join('\n'), /⚠ 真实场景复现有没做的（修前：缺对方的中转和 Key）/, '没做要说出来')

  const atPush = judge('', { stage: 'push' })
  assert.equal(atPush.ok, true, '真付费在验收之后才跑，推送时只提醒')
  assert.match(atPush.lines.join('\n'), /⚠ 这个 PR 修的是用户发现的问题/)

  assert.equal(judge('', { createdAt: '2026-11-01T23:59:59Z' }).ok, true, '规则生效前开的 PR 只提醒')
  assert.equal(judge('', { createdAt: '2026-11-02T00:00:00Z' }).ok, false, '生效后开的 PR 要求')
  assert.equal(judge('', { createdAt: '2026-11-01T23:59:59Z', enforce: true }).ok, false, '回放按已生效')

  // 没有转 fixed 的 PR 不要求：只引用账本条目、修订已结账的合同都不算修用户的问题
  assert.equal(checkEscapeContract('', [], [], ['USER-a'], []).ok, true)
  assert.equal(checkEscapeContract('', [{ ...contract, added: false }], [], [], [contract.file]).ok, true)

  // 放回真实 PR 试跑时查出来的：评审发现的问题转 fixed（#1401 的形状）没有用户的流程可写；发版后发现的算用户发现
  const foundBy = (detected_by) => checkEscapeContract('', [{ ...contract, detected_by }], ['REV-a'], [], [])
  for (const notUser of ['review', 'walkthrough', 'ci']) assert.equal(foundBy(notUser).ok, true, notUser)
  assert.doesNotMatch(foundBy('review').lines.join('\n'), /真实场景复现/)
  assert.equal(foundBy('post-release').ok, false)
  // 整车多份用户合同时，不能因只结了一份就放过另一份无账本条目的合同（反例红、两份都结绿）
  const c1 = { file: 'docs/fixes/2026-12-26-a.root-cause.json', added: true, detected_by: 'user' }
  const c2 = { file: 'docs/fixes/2026-12-26-b.root-cause.json', added: true, detected_by: 'user' }
  const halfSettled = checkEscapeContract(section(), [c1, c2], ['USER-a'], [], [], { transitionContracts: [c1.file] })
  assert.equal(halfSettled.ok, false, '两份用户合同只结了一份必须红')
  assert.match(halfSettled.lines.join('\n'), /2026-12-26-b\.root-cause\.json/)
  const bothSettled = checkEscapeContract(section(), [c1, c2], ['USER-a', 'USER-b'], [], [], { transitionContracts: [c1.file, c2.file] })
  assert.equal(bothSettled.ok, true, bothSettled.lines.join('\n'))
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
