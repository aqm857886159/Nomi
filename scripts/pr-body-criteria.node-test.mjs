// scripts/pr-body-criteria.mjs（推送前与云端「PR Body」合并档共用的 PR 正文判据库）的总入口测试。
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
  classifyAcceptanceVerdict,
  classifyBottomLine,
  englishHeadingHint,
  evaluatePrBody,
  isGrandfathered,
  mergeReport,
} from './pr-body-criteria.mjs'
import { BOTTOM_LINE_PATHS_FILE, PERMISSION_FILES, permissionListDrift } from './lib/bottomLinePaths.mjs'
import { checkHeadAncestry, isNonProductReviewPath } from './lib/prEvidenceInputs.mjs'

const TWO_LINE = [
  '1. 创作者感觉到什么：连线更清晰，拖动无残影。',
  '2. 怎么验的：本地运行单测与桌面预览确认。',
].join('\n')

const FIVE_LINE = TWO_LINE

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

test('2 行极简正文与旧版长正文：不碰底线时一律放行，不再要求补行', () => {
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
  for (const line of ['1. 创作者感觉到什么：', '2. 怎么验的：']) {
    assert.ok(PR_BODY_TEMPLATE.includes(line), line)
  }
})

test('目录优先底线分类（只留四类底线，收窄放行权限，去掉非底线补行与棘轮）', () => {
  // 1) 反例：扣钱目录与入口（含重命名/搬家场景）未附「通过」→ 等待（黄）且拦合入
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
    const waiting = evaluatePrBody({ body: FIVE_LINE, files: [{ path: filePath, status: 'M' }], stage: 'merge', evidence: { headSha: HEAD40 } })
    assert.equal(waiting.blocked, true, `${filePath} without 通过 must block`)
    assert.equal(waiting.waitingForReview, true, `${filePath} without 通过 must be waiting`)
    const passed = evaluatePrBody({
      body: `${FIVE_LINE}\n通过：已核对扣费边界 ${HEAD40.slice(0, 12)}\n`,
      files: [{ path: filePath, status: 'M' }],
      stage: 'merge',
      evidence: { headSha: HEAD40 },
    })
    assert.equal(passed.blocked, false, `${filePath} with 通过 should pass\n${passed.lines.join('\n')}`)
  }

  // 2) 反例：存盘格式目录与入口（含 .mts）未附「通过」→ 等待，不再要求正文补老项目行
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
    const waiting = evaluatePrBody({ body: FIVE_LINE, files: [{ path: filePath, status: 'M' }], stage: 'merge', evidence: { headSha: HEAD40 } })
    assert.equal(waiting.blocked, true, `${filePath} without 通过 must block`)
    assert.equal(waiting.waitingForReview, true, `${filePath} without 通过 must be waiting`)
    const passed = evaluatePrBody({
      body: `${FIVE_LINE}\n通过：已核对存盘迁移 ${HEAD40.slice(0, 12)}\n`,
      files: [{ path: filePath, status: 'M' }],
      stage: 'merge',
      evidence: { headSha: HEAD40 },
    })
    assert.equal(passed.blocked, false, `${filePath} with 通过 should pass\n${passed.lines.join('\n')}`)
  }

  // 3) 反例：权限放行 / 隐私脱敏 与 动用户文件目录未附「通过」→ 等待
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
    const waiting = evaluatePrBody({ body: FIVE_LINE, files: [{ path: filePath, status: 'M' }], stage: 'merge', evidence: { headSha: HEAD40 } })
    assert.equal(waiting.blocked, true, filePath)
    assert.equal(waiting.waitingForReview, true, filePath)
  }

  // 4) 排除纯测试文件与走查脚本：即使落在底线目录内，也不触发底线审查
  for (const testFile of [
    'src/workbench/generationCanvas/runner/generationRunController.test.ts',
    'electron/tasks/taskIpcHandlers.spec.ts',
    'electron/agentLane/laneSession.node-test.mts',
    'src/workbench/generationCanvas/store/canvasSavedForm.test.ts',
    'electron/export/mp4Exporter.test.ts',
    'tests/ux/agent-spend-card.walk.mjs',
  ]) {
    const res = evaluatePrBody({ body: FIVE_LINE, files: [{ path: testFile, status: 'M' }], stage: 'merge', evidence: { headSha: HEAD40 } })
    assert.equal(res.bottomLine.hit, false, `${testFile} should be excluded`)
    assert.equal(res.blocked, false, `${testFile} should pass without review`)
  }

  // 5) 样张/性能场景/ESLint 抑制/自写登记/快照都不再在 PR Body 里拦人（各自有专责门岗）
  for (const nonBottomLineFile of [
    'docs/design/boards/2026-12-26/Main.board.json',
    'tests/perf/scenarios/canvas-pan.json',
    'eslint-suppressions.json',
    'docs/engineering/self-written.json',
    'src/devlab/designLab/v4/__snapshots__/v4-composer-permission-request.snap',
    'src/i18n/locales/en.json',
    'src/i18n/locales/zh-CN.json',
    'src/workbench/generationCanvas/nodes/TextNode.tsx',
  ]) {
    const green = evaluatePrBody({ body: FIVE_LINE, files: [{ path: nonBottomLineFile, status: 'M' }], stage: 'merge', evidence: { headSha: HEAD40 } })
    assert.equal(green.blocked, false, `${nonBottomLineFile}\n${green.lines.join('\n')}`)
    assert.equal(green.bottomLine.hit, false, nonBottomLineFile)
    assert.equal(isNonProductReviewPath(nonBottomLineFile), true, `${nonBottomLineFile} 属于非底线别处`)
  }

  // 6) 「放行权限」只圈真放行/合入门岗代码，不再把只改 CI 测试流水线或开单脚本的 PR 圈进来
  for (const govFile of [
    '.github/workflows/pr-body.yml',
    '.github/workflows/pr-veto.yml',
    'scripts/check-pr-judgement.mjs',
    'scripts/pr-body-criteria.mjs',
    'scripts/lib/prBodyBlockers.mjs',
    'scripts/lib/bottomLinePaths.mjs',
    'scripts/lib/prBodyCheck.mjs',
    'scripts/lib/prChanges.mjs',
    'scripts/lib/prEvidenceInputs.mjs',
    'scripts/lib/statusCheckRollup.mjs',
    'scripts/merge-pr.mjs',
    'scripts/stale-green.mjs',
  ]) {
    const bl = classifyBottomLine([{ path: govFile, status: 'M' }])
    assert.equal(bl.hit, true, `${govFile} should hit permission`)
    assert.equal(bl.touchesPermission, true, `${govFile} should hit permission`)
    assert.equal(isNonProductReviewPath(govFile), false, `${govFile} must require re-review`)
    assert.equal(evaluatePrBody({ body: FIVE_LINE, files: [{ path: govFile, status: 'M' }], stage: 'merge', evidence: { headSha: HEAD40 } }).waitingForReview, true, `${govFile} must wait for review`)
    assert.equal(evaluatePrBody({ body: `${FIVE_LINE}\n通过：已核对判据改动 ${HEAD40.slice(0, 12)}\n`, files: [{ path: govFile, status: 'M' }], stage: 'merge', evidence: { headSha: HEAD40 } }).blocked, false, `${govFile} should pass with review`)
  }
  for (const nonGateScript of [
    '.github/workflows/quality-gate.yml',
    'scripts/pr-open.mjs',
    'scripts/check-board-parity.mjs',
    'scripts/pr-body-criteria.node-test.mjs',
  ]) {
    assert.equal(classifyBottomLine([{ path: nonGateScript, status: 'M' }]).hit, false, `${nonGateScript} 不应被放行权限误圈`)
  }

  // 改了已有样张格时，由机器数出来展示一行「ℹ 改了 N 格批过的样子：<前三格的名字>」，只显示不拦人；新增格不计入
  const snapRes = evaluatePrBody({
    body: FIVE_LINE,
    files: [
      { path: 'src/devlab/designLab/canvasFrame/__snapshots__/frame-01.snap', status: 'M' },
      { path: 'src/devlab/designLab/canvasFrame/__snapshots__/frame-02.snap', status: 'M' },
      { path: 'src/devlab/designLab/canvasFrame/__snapshots__/frame-03.snap', status: 'D' },
      { path: 'src/devlab/designLab/canvasFrame/__snapshots__/frame-04.snap', status: 'M' },
      { path: 'src/devlab/designLab/canvasFrame/__snapshots__/frame-new.snap', status: 'A' },
    ],
    stage: 'merge',
    evidence: { headSha: HEAD40 },
  })
  assert.equal(snapRes.blocked, false)
  assert.ok(snapRes.lines.includes('ℹ 改了 4 格批过的样子：frame-01、frame-02、frame-03'), snapRes.lines.join('\n'))

  // 7) 算不了提交历史时合并档 fail-closed（报红）
  const unknown = evaluatePrBody({
    body: `${FIVE_LINE}\n通过：已核对 ${'1'.repeat(40)}\n`,
    files: [{ path: 'electron/generation/spendLedger.ts', status: 'M' }],
    stage: 'merge',
    evidence: { headSha: HEAD40, headRelation: () => ({ unknown: true, reason: '浅克隆' }) },
  })
  assert.equal(unknown.blocked, true, 'unknown git ancestry must fail-closed on merge stage')
  assert.equal(unknown.waitingForReview, false)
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

test('合并档只缺签字与真正出错分开显示，等待（黄）仍阻断合入，出错才报红', () => {
  const files = [{ path: 'electron/generation/spendLedger.ts', status: 'M' }]
  const check = (text, extra = {}) => evaluatePrBody({
    body: text, files, evidence: { headSha: HEAD40 }, stage: 'merge', ...extra,
  })
  // 没签（哪怕连验收 HEAD 行都没写）→ waiting（黄），不报红
  for (const pending of [
    check(FIVE_LINE),
    check(FIVE_LINE + '\n验收 HEAD：' + HEAD40),
    check(FIVE_LINE, { newDependencyNames: ['dompurify'] }),
    check(FIVE_LINE, { files: [{ path: 'electron/workspace/legacyProjectMigration.ts', status: 'M' }] }),
  ]) {
    assert.equal(pending.blocked, true, pending.lines.join('\n'))
    assert.equal(pending.waitingForReview, true, pending.lines.join('\n'))
    assert.equal(pending.status, 'waiting', pending.lines.join('\n'))
  }
  // 真正出错（签错提交、不通过、作者自签、泄露敏感信息）→ failure（红）
  for (const invalid of [
    check(FIVE_LINE + '\n通过：核对完成 ' + '0'.repeat(40)),
    check(FIVE_LINE + '\n不通过：未确认订单被再次提交 ' + HEAD40),
    check(FIVE_LINE + '\n作者：A\n【A】通过：核对完成 ' + HEAD40),
    check(FIVE_LINE + '\n日志在 ' + ['', 'Users', 'alice', 'a.log'].join('/')),
  ]) {
    assert.equal(invalid.blocked, true, invalid.lines.join('\n'))
    assert.equal(invalid.waitingForReview, false, invalid.lines.join('\n'))
    assert.equal(invalid.status, 'failure', invalid.lines.join('\n'))
  }
  const allowed = check(FIVE_LINE + '\n【复核人】通过：核过发送边界 ' + HEAD40)
  assert.equal(allowed.blocked, false)
  assert.equal(allowed.waitingForReview, false)
  assert.equal(allowed.status, 'pass')
  const push = check(FIVE_LINE, { stage: 'push' })
  assert.equal(push.blocked, false)
  assert.equal(push.waitingForReview, false)
})

test('阻断 1（碰底线四样）：扣钱 / 权限放行 / 存盘格式 / 动用户文件均需非作者「通过」+ 提交号（评论或正文均可）', () => {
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

    // 没写通过 → 合并档等（黄），推送档提醒不拦
    const missingMerge = evaluatePrBody({ body: FIVE_LINE, files: [{ path: filePath, status: 'M' }], stage: 'merge', evidence: { headSha: HEAD40 } })
    assert.equal(missingMerge.blocked, true, `${cat} merge should block without review`)
    assert.equal(missingMerge.waitingForReview, true, `${cat} merge should be waiting`)
    const missingPush = evaluatePrBody({ body: FIVE_LINE, files: [{ path: filePath, status: 'M' }], stage: 'push', evidence: { headSha: HEAD40 } })
    assert.equal(missingPush.blocked, false, `${cat} push should allow pending review\n${missingPush.lines.join('\n')}`)

    // 一行极简「通过 + 7 位提交号」→ 放行！
    const minimalOk = evaluatePrBody({
      body: `${FIVE_LINE}\n通过：已核对边界 ${HEAD40.slice(0, 8)}\n`,
      files: [{ path: filePath, status: 'M' }],
      stage: 'merge',
      evidence: { headSha: HEAD40 },
    })
    assert.equal(minimalOk.blocked, false, `${cat} minimal approval should pass\n${minimalOk.lines.join('\n')}`)

    // 可信成员在 PR 评论里写「通过 + 提交号」→ 放行（无需改正文）
    const commentOk = evaluatePrBody({
      body: FIVE_LINE,
      files: [{ path: filePath, status: 'M' }],
      comments: [{ id: 1, author: 'reviewer', authorAssociation: 'OWNER', createdAt: '2027-01-02T00:00:00Z', updatedAt: '2027-01-02T00:00:00Z', body: `通过（Mac 协调）：已核对\n\n看的提交：${HEAD40}` }],
      stage: 'merge',
      evidence: { headSha: HEAD40 },
    })
    assert.equal(commentOk.blocked, false, `${cat} comment approval should pass\n${commentOk.lines.join('\n')}`)

    // 旧版 ## 独立验收格式 + 完整 40 位提交号 → 放行！
    const legacyOk = evaluatePrBody({
      body: `${STAR}\n## 独立验收\n报告首行：通过：已核对\n验收 HEAD：${HEAD40}\n验收线：线 B\n实现线：线 A\n报告链接：https://github.com/o/r/pull/1#issuecomment-1\n`,
      files: [{ path: filePath, status: 'M' }],
      stage: 'merge',
      evidence: { headSha: HEAD40 },
    })
    assert.equal(legacyOk.blocked, false, `${cat} legacy approval should pass\n${legacyOk.lines.join('\n')}`)
  }

  // 反例：不通过、有条件通过、带未解除阻断、缺提交号、提交号错、同作者自验均报红（不是等待）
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
    assert.equal(res.waitingForReview, false, `${why} must be failure, not waiting\n${res.lines.join('\n')}`)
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

test('基于内容的验收有效性（签过之后只动别处继续算数；动了底线文件变回等待）：主干合并/rebase、合车 merge-tree、非底线提交均放行；改底线代码变回等待', (t) => {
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
  write('electron/billing/quote.ts', 'export const a = 1\n')
  write('electron/workspace/stateFile.ts', 'export const b = 1\n')
  write('src/mainOnly.ts', 'export const m = 1\n')
  runGit(['add', '-A'])
  runGit(['commit', '-q', '-m', 'base'])
  runGit(['update-ref', 'refs/remotes/origin/main', 'HEAD'])

  // 分支 A：改底线文件 electron/billing/quote.ts，拿到验收 HEAD A
  runGit(['checkout', '-q', '-b', 'feat-a'])
  write('electron/billing/quote.ts', 'export const a = 2\n')
  runGit(['add', '-A'])
  runGit(['commit', '-q', '-m', 'feat a'])
  const reviewedA = runGit(['rev-parse', 'HEAD']).trim()

  // 情形 3：验收后只改文档、测试、非底线界面文件 → 原「通过」照算
  write('docs/notes.md', 'doc update\n')
  write('electron/billing/quote.test.ts', 'export const t = 1\n')
  write('src/workbench/Card.tsx', 'export const Card = 1\n')
  runGit(['add', '-A'])
  runGit(['commit', '-q', '-m', 'non-bottom-line only'])
  const headAfterNonBottomLine = runGit(['rev-parse', 'HEAD']).trim()
  assert.equal(isNonProductReviewPath('docs/notes.md'), true)
  assert.equal(isNonProductReviewPath('electron/billing/quote.test.ts'), true)
  assert.equal(isNonProductReviewPath('src/workbench/Card.tsx'), true)
  assert.equal(isNonProductReviewPath('electron/billing/quote.ts'), false)
  const nonBlRes = checkHeadAncestry({ git: runGit, accepted: reviewedA, head: headAfterNonBottomLine })
  assert.equal(nonBlRes.ok, true, JSON.stringify(nonBlRes))

  // 情形 1：主干推进了 src/mainOnly.ts，分支 A rebase 到最新主干（提交号全变，但底线改动一字未变）→ 原「通过」照算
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

  // 反例：底线文件真变了 → 返回 outdated（回到等待重签）
  write('electron/billing/quote.ts', 'export const a = 999\n')
  runGit(['add', '-A'])
  runGit(['commit', '-q', '-m', 'real bottom-line change after review'])
  const headAfterBottomLineEdit = runGit(['rev-parse', 'HEAD']).trim()
  const blEditRes = checkHeadAncestry({ git: runGit, accepted: reviewedA, head: headAfterBottomLineEdit })
  assert.equal(blEditRes.ok, false, JSON.stringify(blEditRes))
  assert.equal(blEditRes.state, 'outdated')

  // 情形 2：合车（train 分支从 main 拉出，干净自动合并已验分支 A 与已验分支 B）→ 整车自动通过
  runGit(['checkout', '-q', '-b', 'feat-b', 'main'])
  write('electron/workspace/stateFile.ts', 'export const b = 2\n')
  runGit(['add', '-A'])
  runGit(['commit', '-q', '-m', 'feat b'])
  const reviewedB = runGit(['rev-parse', 'HEAD']).trim()

  runGit(['checkout', '-q', '-b', 'train', 'main'])
  runGit(['merge', '-q', '--no-ff', reviewedA, '-m', 'merge feat-a'])
  runGit(['merge', '-q', '--no-ff', reviewedB, '-m', 'merge feat-b'])
  const trainHead = runGit(['rev-parse', 'HEAD']).trim()
  const trainRes = checkHeadAncestry({ git: runGit, accepted: reviewedA, head: trainHead, acceptedHeads: [reviewedA, reviewedB] })
  assert.equal(trainRes.ok, true, JSON.stringify(trainRes))

  // 合车反例：如果合车里混进了未验收的底线分支 C → 变回等待！
  runGit(['checkout', '-q', '-b', 'feat-c', 'main'])
  write('electron/export/mp4Exporter.ts', 'export const c = 1\n')
  runGit(['add', '-A'])
  runGit(['commit', '-q', '-m', 'unreviewed c'])
  const unreviewedC = runGit(['rev-parse', 'HEAD']).trim()
  runGit(['checkout', '-q', 'train'])
  runGit(['merge', '-q', '--no-ff', unreviewedC, '-m', 'merge unreviewed c'])
  const badTrainHead = runGit(['rev-parse', 'HEAD']).trim()
  const badTrainRes = checkHeadAncestry({ git: runGit, accepted: reviewedA, head: badTrainHead, acceptedHeads: [reviewedA, reviewedB] })
  assert.equal(badTrainRes.ok, false, JSON.stringify(badTrainRes))

  // 经 evaluatePrBody 端到端验证：旧 SHA 的「通过」在底线代码变动后变回等待（黄，不是红）！
  const staleReviewWaiting = evaluatePrBody({
    body: `${FIVE_LINE}\n通过：旧版核对完成 ${reviewedA.slice(0, 12)}\n`,
    files: [{ path: 'electron/billing/quote.ts', status: 'M' }],
    stage: 'merge',
    evidence: {
      headSha: headAfterBottomLineEdit,
      headRelation: (acc, hd, opts) => checkHeadAncestry({ git: runGit, accepted: acc, head: hd, ...opts }),
    },
  })
  assert.equal(staleReviewWaiting.blocked, true, '旧 SHA 通过在底线代码变更后必须拦合入')
  assert.equal(staleReviewWaiting.waitingForReview, true, '旧 SHA 通过在底线代码变更后应变回等待（黄）')

  // 经 checkBottomLineReview 端到端验证合车多提交号放行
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

test('三项反例：碰花钱没签进等待；签旧提交后只改非底线照算、再改花钱代码变回等待；作者自己签不算', (t) => {
  const root = makeTempDir('waiting-not-red-')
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
  write('electron/billing/quote.ts', 'export const price = 1\n')
  write('src/workbench/Card.tsx', 'export const Card = () => 1\n')
  runGit(['add', '-A'])
  runGit(['commit', '-q', '-m', 'base'])
  runGit(['update-ref', 'refs/remotes/origin/main', 'HEAD'])

  runGit(['checkout', '-q', '-b', 'fix/spend'])
  write('electron/billing/quote.ts', 'export const price = 2\n')
  write('src/workbench/Card.tsx', 'export const Card = () => 2\n')
  runGit(['add', '-A'])
  runGit(['commit', '-q', '-m', 'change spend and ui'])
  const shaA = runGit(['rev-parse', 'HEAD']).trim()

  const files = [
    { path: 'electron/billing/quote.ts', status: 'M' },
    { path: 'src/workbench/Card.tsx', status: 'M' },
  ]
  const minBody = '1. 创作者感觉到什么：报价准确\n2. 怎么验的：单测\n作者：Mac2-Codex\n'
  const rel = (acc, hd, opts) => checkHeadAncestry({ git: runGit, accepted: acc, head: hd, ...opts })

  // 反例 1：碰花钱没人签 → 等待（黄，不是红）且阻断合入
  const unsigned = evaluatePrBody({ body: minBody, files, stage: 'merge', evidence: { headSha: shaA, headRelation: rel } })
  assert.equal(unsigned.blocked, true)
  assert.equal(unsigned.waitingForReview, true, '碰花钱没签必须是等待，不是红')

  // 反例 3：作者自己签（括号写法或评论）→ 不算
  const selfBody = evaluatePrBody({
    body: `${minBody}通过（Mac2-Codex）：核对完成 ${shaA}\n`,
    files,
    stage: 'merge',
    evidence: { headSha: shaA, headRelation: rel },
  })
  assert.equal(selfBody.blocked, true, '作者自己签（括号署名）不算')
  assert.equal(selfBody.waitingForReview, false)

  const selfComment = evaluatePrBody({
    body: minBody,
    files,
    comments: [{ id: 1, author: 'aqm857886159', authorAssociation: 'OWNER', createdAt: '2027-01-02T01:00:00Z', updatedAt: '2027-01-02T01:00:00Z', body: `通过（Mac2-Codex）：核对完成 ${shaA}` }],
    stage: 'merge',
    evidence: { headSha: shaA, headRelation: rel },
  })
  assert.equal(selfComment.blocked, true, '作者自己在评论里签也不算')

  // 正例：非作者在评论里签 → 自动变绿（无需改正文补行）
  const reviewerComment = [{ id: 2, author: 'aqm857886159', authorAssociation: 'OWNER', createdAt: '2027-01-02T01:05:00Z', updatedAt: '2027-01-02T01:05:00Z', body: `通过（Mac 协调）：核对完成 ${shaA}` }]
  const signedA = evaluatePrBody({ body: minBody, files, comments: reviewerComment, stage: 'merge', evidence: { headSha: shaA, headRelation: rel } })
  assert.equal(signedA.blocked, false, `非作者评论签字应直接通过：\n${signedA.lines.join('\n')}`)

  // 新提交只改了非底线文件 src/workbench/Card.tsx → 原签字继续算数（绿）
  write('src/workbench/Card.tsx', 'export const Card = () => 3\n')
  runGit(['commit', '-qam', 'tweak ui only'])
  const shaB = runGit(['rev-parse', 'HEAD']).trim()
  const afterNonBottomLine = evaluatePrBody({ body: minBody, files, comments: reviewerComment, stage: 'merge', evidence: { headSha: shaB, headRelation: rel } })
  assert.equal(afterNonBottomLine.blocked, false, `只动了非底线文件，签字应继续算数：\n${afterNonBottomLine.lines.join('\n')}`)

  // 反例 2：签了旧提交后又改花钱代码 → 变回等待（黄，不是红）
  write('electron/billing/quote.ts', 'export const price = 3\n')
  runGit(['commit', '-qam', 'change spend again'])
  const shaC = runGit(['rev-parse', 'HEAD']).trim()
  const afterSpendEdit = evaluatePrBody({ body: minBody, files, comments: reviewerComment, stage: 'merge', evidence: { headSha: shaC, headRelation: rel } })
  assert.equal(afterSpendEdit.blocked, true, '改了花钱代码后旧签字不能放行')
  assert.equal(afterSpendEdit.waitingForReview, true, `签了旧提交又改花钱代码应变回等待，不是红：\n${afterSpendEdit.lines.join('\n')}`)
})
