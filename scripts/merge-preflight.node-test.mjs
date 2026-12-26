// scripts/merge-preflight.mjs 的行为测试：四类判定、设计卡格子、独立验收、逃逸合同。
// 判据部分测纯函数，输入都是真实 PR 正文的形状；取数部分（main()）用临时 git 仓库当 GitHub，端到端跑。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'

import { cleanupTestTemp, makeTempDir } from './_test-temp.mjs'
import { fixedTransitions } from './escape-ledger-lib.mjs'
import { prChanges } from './lib/prChanges.mjs'
import {
  checkDesignCard,
  checkEscapeContract,
  settledContracts,
  checkIndependentAcceptance,
  classifyChange,
  implementationLine,
  isGrandfathered,
  ledgerChanges,
  renderReport,
  resolveJudgementStage,
} from './pr-body-criteria.mjs'
import { checkProtectedScope, extractSameRepoCommentBody, extractSection, main as preflightMain, selfWrittenCapacityCheckVerdict, readReportRef, repoSlugOfOrigin, sameRepoCommentEndpoint } from './merge-preflight.mjs'
import { APPROVAL_ENV, localApprovals, selfWrittenLocApprovalSubject } from './lib/coordApprovals.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))

const FULL_CARD = [
  '## 设计卡',
  '线/负责人：线 A',
  '| ★1 用户怎么用 | 谁在什么时刻 | 当创作者批量生成时我想先看到总价以便决定 | 人工 |',
  '| ★2 谁说了算 | 状态归谁 | 生成批次归 production.run 主进程 owner | door-map |',
  '| ★3 一致与复用 | 同类别处 | 复用 spendCard，没有第二份定义 | git grep |',
  '| ★4 全状态 | 每个状态 | 空 加载 成功 失败 取消中 各一句话 | 截图 |',
  '| 5 中途表 | 打断 | 关窗时不扣费，回执在账本 | 脚本 |',
  '| 6 外部数据与失败 | 外部来源 | 供应商返回异常时提示重试，不甩锅给 key | 文档 |',
  '| 7 性能预算 | 规模 | 不适用：本改动不碰渲染热路径 | 人工 |',
  '| 8 真实条件 | 条件 | Windows 英文界面最小窗口已跑 | 截图 |',
  '| ★9 验收与回滚 | 验收 | 另一条线跑 pnpm run test:core-smoke，回滚 revert 本提交 | 命令 |',
  '',
  '## 独立验收',
  '报告：https://example.com/report 验收线：线 B',
].join('\n')

test('四类判定：按路径命中花钱 / 长跑 / 可打断 / 新界面，普通改动不命中', () => {
  assert.deepEqual(classifyChange([{ path: 'electron/productionRun/productionRunService.ts', status: 'M' }]).classes, ['长跑'])
  assert.ok(classifyChange([{ path: 'electron/generation/spendLedger.ts', status: 'M' }]).classes.includes('花钱'))
  assert.ok(classifyChange([{ path: 'src/workbench/ai/cancelGeneration.ts', status: 'M' }]).classes.includes('可打断'))
  assert.ok(classifyChange([{ path: 'src/workbench/NewPanel.tsx', status: 'A' }]).classes.includes('新界面'))
  assert.ok(classifyChange([{ path: 'src/design/tokens.ts', status: 'M' }]).classes.includes('新界面'))
  assert.ok(classifyChange([{ path: 'src/utils/format.ts', status: 'M' }], '+const c = new AbortController()').classes.includes('可打断'))
  assert.equal(classifyChange([{ path: 'src/utils/format.ts', status: 'M' }, { path: 'docs/x.md', status: 'M' }, { path: 'electron/productionRun/queue.test.ts', status: 'M' }]).fourClass, false)
})

test('设计卡：四类 9 格填全 → 过；缺格 → 红并指名；非四类只查 ★ 格', () => {
  assert.equal(checkDesignCard(FULL_CARD, { fourClass: true }).ok, true)
  const noFive = FULL_CARD.replace(/^\| 5 中途表.*$/m, '| 5 中途表 | 打断 |')
  const missing = checkDesignCard(noFive, { fourClass: true })
  assert.equal(missing.ok, false)
  assert.match(missing.lines.join('\n'), /缺格：5/)
  // 非四类：第 5 格空着也过，★ 格空着不过
  assert.equal(checkDesignCard(noFive, { fourClass: false }).ok, true)
  const noStar = FULL_CARD.replace(/^\| ★9 验收与回滚.*$/m, '')
  assert.match(checkDesignCard(noStar, { fourClass: false }).lines.join('\n'), /缺格：9/)
  assert.equal(checkDesignCard('## 做了什么\n随便', { fourClass: false }).ok, false)
})

test('设计卡：「不适用：理由」算填了，「不适用」不带理由不算', () => {
  const reasoned = FULL_CARD.replace(/^\| 7 性能预算.*$/m, '| 7 性能预算 | 规模 | 不适用：本改动不碰渲染热路径 | 人工 |')
  assert.equal(checkDesignCard(reasoned, { fourClass: true }).ok, true)
  const bare = FULL_CARD.replace(/^\| 7 性能预算.*$/m, '| 7 性能预算 | 不适用 |')
  assert.match(checkDesignCard(bare, { fourClass: true }).lines.join('\n'), /缺格：7/)
})

test('设计卡只放链接 → 不判红，提示人工到链接里核对', () => {
  const result = checkDesignCard('## 设计卡\ndocs/plan/2026-10-05-foo.md', { fourClass: true })
  assert.equal(result.ok, true)
  assert.match(result.lines.join('\n'), /人工到链接里核对/)
})

test('独立验收：要有报告链接和验收线编号，且不同于实现线', () => {
  assert.equal(checkIndependentAcceptance(FULL_CARD).ok, true)
  assert.equal(implementationLine(FULL_CARD), '线 A')
  const same = FULL_CARD.replace('线/负责人：线 A', '实现线：线B').replace('验收线：线 B', '验收线：线B')
  const sameResult = checkIndependentAcceptance(same)
  assert.equal(sameResult.ok, false)
  assert.match(sameResult.lines.join('\n'), /相同/)
  const noLink = FULL_CARD.replace('https://example.com/report', '见群里')
  assert.match(checkIndependentAcceptance(noLink).lines.join('\n'), /没有带报告链接/)
  assert.equal(checkIndependentAcceptance('## 设计卡\nx').ok, false)
})

test('独立验收的报告链接：推送时只提醒（报告要推送后才有），合并时照旧必须有；CI 里不认推送档', () => {
  const pending = FULL_CARD.replace('https://example.com/report', '未验证：待协调会话指派验收线')
  const atPush = checkIndependentAcceptance(pending, { stage: 'push' })
  assert.equal(atPush.ok, true)
  assert.match(atPush.lines.join('\n'), /⚠ 独立验收还没有报告链接/)
  assert.equal(checkIndependentAcceptance(pending).ok, false, '缺省按合并判')
  assert.equal(checkIndependentAcceptance(pending, { stage: 'merge' }).ok, false)
  // 推送档只放宽「链接」这一项：没有这一节、没写验收线、验收线等于实现线，推送时照样红
  assert.equal(checkIndependentAcceptance('## 设计卡\nx', { stage: 'push' }).ok, false)
  assert.equal(checkIndependentAcceptance(pending.replace(/验收线：线 B/, ''), { stage: 'push' }).ok, false)
  const same = pending.replace('线/负责人：线 A', '实现线：线B').replace('验收线：线 B', '验收线：线B')
  assert.equal(checkIndependentAcceptance(same, { stage: 'push' }).ok, false)
  assert.equal(resolveJudgementStage({ NOMI_PR_JUDGEMENT_STAGE: 'push' }), 'push')
  assert.equal(resolveJudgementStage({}), 'merge')
  assert.equal(resolveJudgementStage({ NOMI_PR_JUDGEMENT_STAGE: 'push', CI: 'true' }), 'merge', 'CI 里继承来的变量不能放宽判据')
  assert.equal(resolveJudgementStage({ NOMI_PR_JUDGEMENT_STAGE: 'merge-later' }), 'merge')
})

test('账本删除判定对 merge-base 比：main 后来新加的条目不算本 PR 删的（#1055 / #1065）——一条一个文件后由文件表天然保证', () => {
  const dir = 'tests/ux/full-walk/escapeLedger'
  // PR 文件表是对 merge-base 算的：main 后来加的 OTHER-PR.json 不在表里，所以根本不会被取、更不会被判成「删了」
  const fork = { [`${dir}/A.json`]: { id: 'A', status: 'candidate' }, [`${dir}/B.json`]: { id: 'B', status: 'candidate' } }
  const head = { ...fork, [`${dir}/MINE.json`]: { id: 'MINE', status: 'candidate' } }
  const fetch = (file, side) => {
    const value = (side === 'base' ? fork : head)[file]
    return value ? JSON.stringify(value) : null
  }
  assert.deepEqual(ledgerChanges([{ path: `${dir}/MINE.json`, status: 'added' }], fetch).removed, [])
  // 真删了自己起点里的条目照样红
  const dropped = { ...head }
  delete dropped[`${dir}/B.json`]
  const fetchDropped = (file, side) => {
    const value = (side === 'base' ? fork : dropped)[file]
    return value ? JSON.stringify(value) : null
  }
  assert.deepEqual(ledgerChanges([{ path: `${dir}/MINE.json`, status: 'added' }, { path: `${dir}/B.json`, status: 'removed' }], fetchDropped).removed, ['B'])
})

test('逃逸合同：修订已结账的合同不要求再转换；新合同 / 未结账的照旧红（#1061）', () => {
  const file = 'docs/fixes/2026-10-06-capability-unavailable-dead-end.root-cause.json'
  const baseLedger = { entries: [
    { id: 'FB-a', status: 'fixed', rootCauseContract: file },
    { id: 'FB-b', status: 'reviewed', rootCauseContract: 'docs/fixes/2026-10-06-other.root-cause.json' },
  ] }
  const settled = settledContracts(baseLedger)
  assert.deepEqual(settled, [file])
  // 用户后来改了拍板，合同不变量跟着改：条目在 base 已 fixed → 过
  const amend = checkEscapeContract('高清置灰', [{ file, added: false, detected_by: 'user' }], [], [], settled)
  assert.equal(amend.ok, true)
  assert.match(amend.lines.join(), /修订已结账/)
  // 同名路径但是新增的合同：仍要进账本
  assert.equal(checkEscapeContract('x', [{ file, added: true, detected_by: 'user' }], [], [], settled).ok, false)
  // 修订的合同，但对应条目还没结账：仍要转 fixed
  const other = { file: 'docs/fixes/2026-10-06-other.root-cause.json', added: false, detected_by: 'user' }
  const unsettled = checkEscapeContract('x', [other], [], [], settled)
  assert.equal(unsettled.ok, false)
  assert.match(unsettled.lines.join(), /other.root-cause/)
  // 一个已结账 + 一个没结账一起改：红，只点名没结账的那个
  const mixed = checkEscapeContract('x', [{ file, added: false, detected_by: 'user' }, other], [], [], settled)
  assert.equal(mixed.ok, false)
  assert.doesNotMatch(mixed.lines.join(), /capability-unavailable/)
  // 不传 settled（旧调用）：行为不变
  assert.equal(checkEscapeContract('x', [{ file, added: false, detected_by: 'user' }], []).ok, false)
  assert.deepEqual(settledContracts(null), [])
})

test('逃逸合同：判据看账本状态转换，不看正文用词', () => {
  const contract = { file: 'docs/fixes/2026-10-05-x.root-cause.json', detected_by: 'user' }
  // 误报（#1025）：正文写了「逃逸账本」，但没有条目转成 fixed → 不判成修逃逸 bug
  const mention = checkEscapeContract('这个 PR 新增逃逸账本的门岗，用户反馈见 #1', [], [])
  assert.equal(mention.applicable, false)
  assert.equal(mention.ok, true)
  // 漏报（#1026）：正文没有任何关键词，但把账本条目转成 fixed → 必须带合同
  const silent = checkEscapeContract('修分镜比例', [], ['LAW12-a'])
  assert.equal(silent.applicable, true)
  assert.equal(silent.ok, false)
  assert.match(silent.lines.join(), /LAW12-a/)
  assert.equal(checkEscapeContract('修分镜比例', [{ file: 'docs/fixes/2026-10-05-x.root-cause.json' }], ['LAW12-a']).ok, false, '合同没写 detected_by 不行')
  assert.equal(checkEscapeContract('修分镜比例\n\n## 真实场景复现\n\n- 用户的流程：改比例后重开\n- 我走的：同样的步骤\n- 差别：无\n- 修前：docs/evidence/a.log\n- 修后：docs/evidence/b.log', [contract], ['LAW12-a']).ok, true)
  // 合同声明用户发现、却没进账本：红（用户发现的问题必须进账本）
  const unledgered = checkEscapeContract('普通修复', [contract], [])
  assert.equal(unledgered.ok, false)
  assert.match(unledgered.lines.join(), /逃逸账本/)
  // 只引用账本条目 id、没转换：不要求合同，只给提示
  const ref = checkEscapeContract('参考 LAW12-a', [], [], ['LAW12-a'])
  assert.equal(ref.ok, true)
  assert.match(ref.lines.join(), /只是引用/)
  // 转换的判断只有一份实现：和 check:escape-ledger 共用 fixedTransitions
  const base = { entries: [{ id: 'LAW12-a', status: 'candidate' }, { id: 'LAW12-b', status: 'fixed' }] }
  const head = { entries: [{ id: 'LAW12-a', status: 'fixed' }, { id: 'LAW12-b', status: 'fixed' }] }
  assert.deepEqual(fixedTransitions(base, head), ['LAW12-a'])
})

test('报告：非四类只查 ★ 格；四类缺验收则结论红；扫描干净才写「扫描干净」', () => {
  const clean = renderReport({
    pr: 1,
    classification: classifyChange([{ path: 'src/utils/format.ts', status: 'M' }]),
    design: checkDesignCard(FULL_CARD, { fourClass: false }),
    acceptance: checkIndependentAcceptance(FULL_CARD),
    escape: checkEscapeContract('普通', [], []),
  })
  assert.equal(clean.blocked, false)
  assert.match(clean.text, /未命中，只查设计卡 ★ 格/)
  assert.match(clean.text, /扫描干净/)
  const four = classifyChange([{ path: 'electron/productionRun/productionRunService.ts', status: 'M' }])
  const noAcceptance = FULL_CARD.split('## 独立验收')[0]
  const blocked = renderReport({
    pr: 2,
    classification: four,
    design: checkDesignCard(noAcceptance, four),
    acceptance: checkIndependentAcceptance(noAcceptance),
    escape: checkEscapeContract('普通', [], []),
  })
  assert.equal(blocked.blocked, true)
  assert.match(blocked.text, /缺 `## 独立验收`/)
})

test('extractSection：取到下一个二级标题为止，HTML 注释不算内容', () => {
  const body = '## 设计卡\n<!-- 模板说明 -->\n内容\n## 验证\nx'
  assert.equal(extractSection(body, '设计卡'), '内容')
  assert.equal(extractSection(body, '独立验收'), null)
})

test('旧 PR（规则生效前开的）缺项只给警告、不判红；新 PR 照判', () => {
  assert.equal(isGrandfathered({ createdAt: '2026-10-02T10:00:00Z', effectiveAt: '2026-10-04T00:00:00Z' }), true)
  assert.equal(isGrandfathered({ createdAt: '2026-10-05T10:00:00Z', effectiveAt: '2026-10-04T00:00:00Z' }), false)
  assert.equal(isGrandfathered({ createdAt: '2026-10-05T10:00:00Z', effectiveAt: null }), true, '#961 还没合并 = 规则尚未生效')
  const four = classifyChange([{ path: 'electron/productionRun/productionRunService.ts', status: 'M' }])
  const input = { pr: 947, classification: four, design: checkDesignCard('随便', four), acceptance: checkIndependentAcceptance('随便'), escape: checkEscapeContract('普通', [], []) }
  const old = renderReport({ ...input, grandfathered: true })
  assert.equal(old.blocked, false)
  assert.doesNotMatch(old.text, /✖/)
  assert.match(old.text, /⚠ PR 正文没有/)
  assert.equal(renderReport({ ...input, grandfathered: false }).blocked, true)
})

test('规则与门岗范围：碰到受保护文件必须在正文点名，整文件删除要写理由（#1032 回退 #1031 的事故）', () => {
  const files = [
    { path: 'CLAUDE.md', status: 'modified' },
    { path: 'scripts/check-escape-ledger.mjs', status: 'removed' },
    { path: 'src/devlab/designLab/processFeedback/processFeedbackLabKit.tsx', status: 'modified' },
  ]
  const silent = checkProtectedScope('## 为什么\n换基线', files)
  assert.equal(silent.ok, false)
  assert.match(silent.lines.join('\n'), /CLAUDE\.md/)
  assert.match(silent.lines.join('\n'), /check-escape-ledger\.mjs（整文件删除）/)
  const namedNoReason = checkProtectedScope('## 碰到的规则与门岗\n- CLAUDE.md：P2 改一句\n- scripts/check-escape-ledger.mjs', files)
  assert.equal(namedNoReason.ok, false, '整文件删除只点名不写理由仍红')
  const named = checkProtectedScope('## 碰到的规则与门岗\n- CLAUDE.md：P2 改一句\n- scripts/check-escape-ledger.mjs 删除：并进 check-ledger.mjs', files)
  assert.equal(named.ok, true)
  assert.equal(checkProtectedScope('', [{ path: 'src/a.ts', status: 'modified' }]).ok, true, '没碰受保护文件不要求这一节')
})

test('规则与门岗范围：package.json 删掉门岗命令也算；逃逸账本条目消失直接红', () => {
  const pkg = checkProtectedScope('', [{ path: 'package.json', status: 'modified' }], { packageRemovedLines: ['    "check:escape-ledger": "node scripts/check-escape-ledger.mjs",'] })
  assert.equal(pkg.ok, false)
  assert.match(pkg.lines.join('\n'), /package\.json/)
  assert.equal(checkProtectedScope('', [{ path: 'package.json', status: 'modified' }], { packageRemovedLines: ['    "vite": "^7.0.0",'] }).ok, true, '只改依赖不算')
  const ledger = checkProtectedScope('', [], { ledgerRemovedIds: ['AUD-20261005-01'] })
  assert.equal(ledger.ok, false)
  assert.match(ledger.lines.join('\n'), /AUD-20261005-01/)
})

test('报告：规则与门岗范围红了，规则生效前开的 PR 也不放宽', () => {
  const report = renderReport({
    pr: 1,
    grandfathered: true,
    classification: { fourClass: false, classes: [], hits: [] },
    design: { ok: false, lines: ['✖ 设计卡缺格'] },
    acceptance: { ok: true, lines: [] },
    escape: { ok: true, lines: [] },
    scope: { ok: false, lines: ['✖ 碰到规则 / 门岗文件但正文没点名：CLAUDE.md'] },
  })
  assert.equal(report.blocked, true)
  assert.match(report.text, /⚠ 设计卡缺格/)
  assert.match(report.text, /✖ 碰到规则/)
})

test('逃逸账本一条一个文件：只取本 PR 动到的条目文件的两版；转 fixed、被删都认得出，别的文件不去取', () => {
  const dir = 'tests/ux/full-walk/escapeLedger'
  const versions = {
    base: {
      [`${dir}/FB-a.json`]: { id: 'FB-a', status: 'reviewed' },
      [`${dir}/FB-b.json`]: { id: 'FB-b', status: 'candidate' },
      [`${dir}/FB-c.json`]: { id: 'FB-c', status: 'candidate' },
    },
    head: {
      [`${dir}/FB-a.json`]: { id: 'FB-a', status: 'fixed' },
      [`${dir}/FB-new.json`]: { id: 'FB-new', status: 'fixed' },
    },
  }
  const fetched = []
  const fetch = (file, side) => {
    fetched.push(`${side}:${file}`)
    const value = versions[side][file]
    return value ? JSON.stringify(value) : null
  }
  const result = ledgerChanges([
    { path: `${dir}/FB-a.json`, status: 'modified' },
    { path: `${dir}/FB-new.json`, status: 'added' },
    { path: `${dir}/FB-b.json`, status: 'removed' },
    { path: `${dir}/${'_meta.json'}`, status: 'modified' },
    { path: 'src/other.ts', status: 'modified' },
  ], fetch)
  assert.deepEqual(result.transitions.sort(), ['FB-a', 'FB-new'])
  assert.deepEqual(result.removed.sort(), ['FB-b'])
  assert.ok(!fetched.some((key) => key.includes('FB-c') || key.includes('src/other') || key.includes('_meta')), `不该取没动的文件：${fetched.join(', ')}`)
  assert.ok(!fetched.includes(`base:${dir}/FB-new.json`), '新增的条目不去取 base')
  assert.ok(!fetched.includes(`head:${dir}/FB-b.json`), '删掉的条目不去取 head')
  // 文件表退回 A / M（取不到分页表时）：head 取不到而 base 取得到也算删
  const fallback = ledgerChanges([{ path: `${dir}/FB-c.json`, status: 'M' }], fetch)
  assert.deepEqual(fallback.removed, ['FB-c'])
  assert.deepEqual(ledgerChanges([{ path: 'src/a.ts', status: 'M' }], fetch), { transitions: [], removed: [] })
})

// ── 取数只走本地 git（2026-10-24）：GitHub 的 PR diff 超过 300 个文件就 HTTP 406（#1269 改了 321 个，扫描只能打「取不到 PR diff」），
//    文件表 / 列目录 / GraphQL / compare 也各有上限——现在文件表、新增行、文件内容、merge-base 全在本地对 fetch 到的提交算。
//    这里用临时仓库当 GitHub：裸仓库当 origin（refs/heads/main + refs/pull/7/head），一个空仓库当协调会话的检出（main() 在里面 fetch）；
//    假 gh 只认 pr view——pr diff 照真 GitHub 那样报 406，别的（api / graphql / compare / contents）一律报错，证明实现不再走它们。
const PR = '7'
const LEDGER_DIR = 'tests/ux/full-walk/escapeLedger'
const LEDGER = `${LEDGER_DIR}/FB-x.json`
const CONTRACT = 'docs/fixes/x.root-cause.json'
// Git for Windows 的 cmd/git.exe 会为每次读取再启动一次 Git。用同一安装报告的原生入口，找不到时仍走 PATH。
const nativeGit = process.platform === 'win32' && !process.env.GIT_EXEC_PATH
  ? path.join(execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(), 'git.exe')
  : null
const gitExe = nativeGit && fs.existsSync(nativeGit) ? nativeGit : 'git'
const runGit = (cwd, args, input) => execFileSync(gitExe, args, { cwd, input, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: 'pipe' })

// 只复制尚无对象的空仓对。相对 origin 总指向各自副本，测试间不共享引用、工作树、FETCH_HEAD 或配置。
let emptyPair
test.after(() => { if (emptyPair) cleanupTestTemp(emptyPair) })
function copyEmptyPair(dir) {
  if (!emptyPair) {
    emptyPair = makeTempDir('merge-preflight-empty-')
    const local = path.join(emptyPair, 'local')
    runGit(emptyPair, ['init', '-q', '--bare', 'origin.git'])
    runGit(emptyPair, ['init', '-q', 'local'])
    runGit(local, ['remote', 'add', 'origin', '../origin.git'])
    // 临时库用完即删。保留导入和传输的包，省去每次拆成散对象、再启动后台维护。
    runGit(path.join(emptyPair, 'origin.git'), ['config', 'fastimport.unpackLimit', '1'])
    runGit(local, ['config', 'fetch.unpackLimit', '1'])
    runGit(local, ['config', 'maintenance.auto', 'false'])
  }
  fs.cpSync(emptyPair, dir, { recursive: true })
}

// 一次 fast-import 把两份真实提交直接写进临时远端。按 UTF-8 字节计长，二进制、换行和中文路径都不经过工作区转换。
function fixtureCommit(ref, mark, files, modes = {}) {
  const message = mark === 1 ? 'base\n' : 'pr\n'
  const lines = [`commit ${ref}`, `mark :${mark}`, 'committer t <t@t> 1700000000 +0000', `data ${Buffer.byteLength(message)}`, message]
  if (mark === 2) lines.push('from :1')
  for (const [file, value] of Object.entries(files)) {
    const name = JSON.stringify(file)
    if (value === null) {
      lines.push(`D ${name}`)
      continue
    }
    const text = typeof value === 'string' ? value : `${JSON.stringify(value, null, 2)}\n`
    lines.push(`M ${modes[file] ?? '100644'} inline ${name}`, `data ${Buffer.byteLength(text)}`, text)
  }
  return [...lines, '', `get-mark :${mark}`].join('\n')
}

const SINGLE = 'docs/engineering/self-written.json'
const LIMIT = 'scripts/self-written-loc-baseline.json'
const SAMPLE = {
  _comment: ['A 对照样例'], enforceFrom: '2026-01-01', genericZones: [],
  domainRoots: [{ path: 'src/shot.ts', reason: '只表达本产品镜头的领域规则' }],
  entries: [{
    id: 'sample-glue', capability: '镜头接线', status: 'justified', paths: ['src/glue.ts'],
    alternativesChecked: [{ name: 'Git', source: 'https://git-scm.com/docs/git-cat-file' }],
    whyNotIntegrated: '本产品镜头归属需要领域判定', revisitWhen: '出现等价领域实现',
  }],
}

/** base / head：{ 路径: 文本 | 对象（写成 JSON） | null（在 head 里删掉） }。 */
function prRepo(t, { base = {}, head = {}, amendTree, modes } = {}) {
  const dir = makeTempDir('merge-preflight-')
  t.after(() => cleanupTestTemp(dir))
  const origin = path.join(dir, 'origin.git')
  const local = path.join(dir, 'local')
  const main = 'refs/heads/main'
  const pull = `refs/pull/${PR}/head`
  copyEmptyPair(dir)
  const input = [
    fixtureCommit(main, 1, {
      'README.md': 'base\n', 'docs/engineering/generated-allowlist.json': [],
      'src/shot.ts': 'shot\n', 'src/glue.ts': 'a\nb\n',
      [SINGLE]: SAMPLE, [LIMIT]: { maxLoc: 3, increases: [] }, ...base,
    }),
    fixtureCommit(pull, 2, head, modes),
    'done\n',
  ].join('\n')
  const [baseSha, stagedHead] = runGit(origin, ['fast-import', '--quiet', '--done'], input).trim().split('\n')
  let headSha = stagedHead
  if (amendTree) {
    const tree = amendTree(origin, stagedHead)
    headSha = runGit(origin, ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit-tree', tree, '-p', baseSha, '-m', 'pr']).trim()
    runGit(origin, ['update-ref', pull, headSha, stagedHead])
  }
  // 仅两条需要推进 main 的用例另外检出作者工作区。协调方始终从空仓库真实 fetch。
  const checkoutBase = () => {
    const work = path.join(dir, 'work')
    runGit(dir, ['clone', '-q', '-b', 'main', '-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', origin, work])
    return work
  }
  return { git: (args) => runGit(local, args), root: local, origin, baseSha, headSha, checkoutBase }
}

// 只用于同一组提交反复换 PR 标题、正文、评论或检查状态。先让真实 Git 取数，后续复用同仓同参的原始输出。
// 每轮照常读 PR 和本地文件、跑完整判定。远端、工作区、配置或失败路径会变化的用例直接走 prRepo。
function fixedCommitsPr(t, files) {
  const repo = prRepo(t, files)
  const environment = { ...process.env }
  const outputs = new Map()
  const git = (args) => {
    if (!isDeepStrictEqual(environment, { ...process.env })) return repo.git(args)
    const key = JSON.stringify(args)
    if (!outputs.has(key)) {
      try {
        outputs.set(key, { stdout: repo.git(args) })
      } catch (error) {
        // 仅存确定的「该对象没有这条路径」，并原样抛回。IO 错误、权限或缺对象不能算成缺路径。
        const lookup = args[0] === 'rev-parse' && args[1] === '--verify' && args[2] === '--quiet'
        if (error.status !== 1 || !lookup || !/^(?:[a-f0-9]{40}|[a-f0-9]{64}):/.test(args.at(-1))) throw error
        outputs.set(key, { missing: error })
      }
    }
    const { stdout, missing } = outputs.get(key)
    if (missing) throw missing
    return stdout
  }
  return { root: repo.root, headSha: repo.headSha, git }
}

/** PR 当前 head 上「PR Body」检查的一次运行（gh pr view --json statusCheckRollup 的形状）。 */
const prBodyRun = (overrides = {}) => ({
  __typename: 'CheckRun', name: 'PR Body', workflowName: 'PR Body', status: 'COMPLETED', conclusion: 'SUCCESS',
  startedAt: '2026-11-07T01:00:00Z', completedAt: '2026-11-07T01:01:00Z', detailsUrl: 'https://github.com/o/r/actions/runs/1/job/2', ...overrides,
})
const QUALITY_GATE_RUN = { __typename: 'CheckRun', name: 'Quality Gate', workflowName: 'Quality Gate', status: 'COMPLETED', conclusion: 'SUCCESS', startedAt: '2026-11-07T01:00:00Z', completedAt: '2026-11-07T01:20:00Z' }

function fakeGh({ headRefOid, title = 'chore: 校验夹具', body = '## 设计卡\n', createdAt = '2026-10-10T00:00:00Z', checks = [QUALITY_GATE_RUN, prBodyRun()], comments = {} }) {
  const calls = []
  const exec = (args) => {
    const line = args.join(' ')
    calls.push(line)
    if (line.startsWith('pr view')) return JSON.stringify({ title, body, headRefOid, baseRefName: 'main', createdAt, ...(checks === null ? {} : { statusCheckRollup: checks }) })
    if (line.startsWith('api repos/') && Object.hasOwn(comments, args[1])) {
      const entry = comments[args[1]]
      return JSON.stringify(typeof entry === 'string' ? { body: entry } : entry)
    }
    // 真 GitHub 的原话（#1269）：实现若退回 gh pr diff 取数，大 PR 就拿不到结论
    if (line.startsWith('pr diff')) throw new Error("could not find pull request diff: HTTP 406: Sorry, the diff exceeded the maximum number of files (300). Consider using 'List pull requests files' API or locally cloning the repository instead.")
    throw new Error(`unexpected gh call: ${line}`)
  }
  return { exec, calls }
}

function runPreflight(repo, { git = repo.git, ...options } = {}) {
  const { exec, calls } = fakeGh({ headRefOid: repo.headSha, ...options })
  const lines = []
  const original = console.log
  console.log = (...parts) => lines.push(parts.join(' '))
  try {
    return { code: preflightMain([PR, '--repo', 'o/r'], exec, git, repo.root), out: lines.join('\n'), calls }
  } finally {
    console.log = original
  }
}

const ONLY_PR_VIEW = [`pr view ${PR} --json title,body,headRefOid,baseRefName,createdAt,statusCheckRollup --repo o/r`]
const sources = (count, version) => Object.fromEntries(Array.from({ length: count }, (_, i) => [`src/f${String(i).padStart(3, '0')}.ts`, `export const v${i} = ${version}\n`]))

test('合并前扫描从同一次 pr view 取标题和正文，产品 feat 要有归谁', (t) => {
  const repo = fixedCommitsPr(t, { base: sources(1, 0), head: sources(1, 1) })
  const title = 'feat: 新增工具'
  const red = runPreflight(repo, { title, body: FULL_CARD })
  assert.deepEqual(red.calls, ONLY_PR_VIEW)
  assert.equal(red.code, 1, red.out)
  assert.match(red.out, /✖ .*归谁/)
  const green = runPreflight(repo, { title, body: `${FULL_CARD}\n归谁：现成库（zod）` })
  assert.equal(green.code, 0, green.out)
})

test('大 PR（超过 300 个文件，GitHub 的 PR diff 给不了）：本地 git 取全文件表，排在最后的账本条目也认得出，出真结论', (t) => {
  const count = 320
  const repo = prRepo(t, {
    base: { ...sources(count, 0), [LEDGER]: { id: 'FB-x', status: 'candidate' } },
    head: { ...sources(count, 1), [CONTRACT]: { detected_by: 'user' }, [LEDGER]: { id: 'FB-x', status: 'fixed' } },
  })
  const result = runPreflight(repo)
  assert.match(result.out, /^合并前扫描 · PR #7$/m, result.out)
  assert.doesNotMatch(result.out, /取不到/)
  assert.match(result.out, /逃逸账本 FB-x → fixed：带了含 detected_by 的合同（docs\/fixes\/x\.root-cause\.json）/, '账本条目排在第 321 个文件之后')
  assert.doesNotMatch(result.out, /没有把对应的逃逸账本条目/)
  assert.match(result.out, /^结论：/m)
  assert.deepEqual(result.calls, ONLY_PR_VIEW, '远程只剩 gh pr view 一次：不再走 gh pr diff / 文件表 / contents / compare / GraphQL')
  const changes = prChanges({ git: repo.git, base: repo.baseSha, head: repo.headSha })
  assert.equal(changes.files.length, count + 2)
  assert.deepEqual(changes.files.at(-1), { path: LEDGER, status: 'M', additions: 1, deletions: 1, binary: false })
})

test('head 对不上：fetch 到的 pull/<n>/head 不是 gh pr view 给的 headRefOid（取数这几秒里 PR 又推了）→ 取数失败，不拿新 head 判旧正文', (t) => {
  const repo = prRepo(t, { base: { 'src/a.ts': 'a\n' }, head: { 'src/a.ts': 'b\n' } })
  const result = runPreflight(repo, { headRefOid: repo.baseSha })
  assert.equal(result.code, 1)
  assert.match(result.out, new RegExp(`取不到和正文同一版的 PR head：fetch 到的 pull/7/head 是 ${repo.headSha.slice(0, 12)}，gh pr view 给的是 ${repo.baseSha.slice(0, 12)}`))
  assert.match(result.out, /^结论：✖ 有项没过，先别合（取数失败，不是 PR 的问题/m)
  assert.doesNotMatch(result.out, /合并前扫描 · PR/, '取数失败不出判据行')
})

test('本地 diff 的格式用参数钉死：仓库里设了 diff.noprefix / diff.mnemonicPrefix / color.ui=always / diff.renames / diff.orderFile / diff.algorithm，文件表、新增行、package.json 被删行和扫描结论都不变', (t) => {
  const problem = '用户在生成框里点了重试，结果没有任何反应，也没有提示哪里出了问题，只能关掉重开'.repeat(4)
  const repo = prRepo(t, {
    base: {
      'package.json': '{\n  "scripts": {\n    "check:x": "node scripts/check-x.mjs",\n    "build": "vite build"\n  }\n}\n',
      'src/workbench/ai/stream.ts': 'export const a = 1\n',
      'docs/中文说明.md': '一\n',
      [`${LEDGER_DIR}/FB-old.json`]: { id: 'FB-old', status: 'candidate', problem },
    },
    head: {
      'package.json': '{\n  "scripts": {\n    "build": "vite build"\n  }\n}\n',
      'src/workbench/ai/stream.ts': 'export const a = 1\nexport const c = new AbortController()\n',
      'docs/中文说明.md': '一\n二\n',
      [`${LEDGER_DIR}/FB-old.json`]: null,
      [`${LEDGER_DIR}/FB-new.json`]: { id: 'FB-new', status: 'candidate', problem },
    },
  })
  const clean = runPreflight(repo)
  const cleanChanges = prChanges({ git: repo.git, base: repo.baseSha, head: repo.headSha })
  // 先证明基准本身是对的（否则「不变」没有意义）
  assert.deepEqual(cleanChanges.files, [
    { path: 'docs/中文说明.md', status: 'M', additions: 1, deletions: 0, binary: false },
    { path: 'package.json', status: 'M', additions: 0, deletions: 1, binary: false },
    { path: 'src/workbench/ai/stream.ts', status: 'M', additions: 1, deletions: 0, binary: false },
    { path: `${LEDGER_DIR}/FB-new.json`, status: 'A', additions: 5, deletions: 0, binary: false },
    { path: `${LEDGER_DIR}/FB-old.json`, status: 'D', additions: 0, deletions: 5, binary: false },
  ])
  assert.equal(cleanChanges.addedByFile.get('src/workbench/ai/stream.ts'), '+export const c = new AbortController()')
  assert.equal(cleanChanges.addedByFile.get('docs/中文说明.md'), '+二')
  assert.equal(cleanChanges.removedByFile.get('package.json'), '-    "check:x": "node scripts/check-x.mjs",')
  assert.match(clean.out, /四类：命中（[^）]*可打断/)
  assert.match(clean.out, /没点名：[^\n]*package\.json/)
  // 再把会改 diff 输出的配置全打开：结果逐字不变
  const orderFile = path.join(repo.root, 'diff-order.txt')
  fs.writeFileSync(orderFile, 'tests/*\nsrc/*\npackage.json\n')
  for (const [key, value] of [['diff.noprefix', 'true'], ['diff.mnemonicPrefix', 'true'], ['color.ui', 'always'], ['diff.renames', 'copies'], ['diff.orderFile', orderFile], ['diff.algorithm', 'histogram']]) runGit(repo.root, ['config', key, value])
  assert.deepEqual(prChanges({ git: repo.git, base: repo.baseSha, head: repo.headSha }), cleanChanges)
  assert.equal(runPreflight(repo).out, clean.out)
})

test('逃逸账本条目文件改名：文件表里是「旧路径 D + 新路径 A」，旧 id 照样算被删（和原来 previous_filename 的行为一致）', (t) => {
  const problem = '导出的视频少了最后一个镜头，时间轴上明明还在，预览也正常，只有导出文件里没有'.repeat(4)
  const repo = prRepo(t, {
    base: { [`${LEDGER_DIR}/FB-old.json`]: { id: 'FB-old', status: 'candidate', problem } },
    head: { [`${LEDGER_DIR}/FB-old.json`]: null, [`${LEDGER_DIR}/FB-new.json`]: { id: 'FB-new', status: 'candidate', problem } },
  })
  const result = runPreflight(repo)
  assert.match(result.out, /✖ 逃逸账本里有条目被删掉：FB-old（/)
  assert.equal(result.code, 1)
  // 内容几乎一样，git 默认会认成改名（R0xx）；钉死 --no-renames 后是一删一增，旧路径不会藏在改名记录里
  assert.deepEqual(prChanges({ git: repo.git, base: repo.baseSha, head: repo.headSha }).files, [
    { path: `${LEDGER_DIR}/FB-new.json`, status: 'A', additions: 5, deletions: 0, binary: false },
    { path: `${LEDGER_DIR}/FB-old.json`, status: 'D', additions: 0, deletions: 5, binary: false },
  ])
})

test('取数失败 = 没有结论：fetch 不到、本机缺对象、合同内容读不出来、浅克隆——都是「结论：✖ 取不到」，也不退回 GitHub API', (t) => {
  const repo = prRepo(t, { base: { 'src/a.ts': 'a\n' }, head: { 'src/a.ts': 'b\n', [CONTRACT]: { detected_by: 'user' } } })
  const failing = (when, message) => (args) => {
    if (!when(args)) return repo.git(args)
    const error = new Error(`Command failed: git ${args.join(' ')}\n${message}`)
    error.status = 128
    throw error
  }
  // 输出超过 maxBuffer：Node 杀掉子进程并抛 ENOBUFS（不是返回截断的输出）——到这里同样是取数失败，不会拿半份 diff 去判
  const overflow = (args) => {
    if (args.includes('-U0')) throw Object.assign(new Error('spawnSync git ENOBUFS'), { code: 'ENOBUFS' })
    return repo.git(args)
  }
  const cases = [
    ['fetch 失败', failing((args) => args[0] === 'fetch', "fatal: couldn't find remote ref refs/pull/7/head"), /取不到PR head 与基线分支的提交（git fetch）/],
    ['本机缺对象', failing((args) => args.includes('diff'), 'fatal: bad object'), /取不到PR 改动（本地 git diff）/],
    ['diff 输出超过上限', overflow, /取不到PR 改动（本地 git diff）：spawnSync git ENOBUFS/],
    ['合同内容读不出来', failing((args) => args[0] === 'rev-parse' && String(args.at(-1)).endsWith(`:${CONTRACT}`), 'fatal: unable to read tree'), /取不到docs\/fixes\/x\.root-cause\.json@[0-9a-f]{9} 的内容/],
  ]
  for (const [label, git, pattern] of cases) {
    const result = runPreflight(repo, { git })
    assert.equal(result.code, 1, label)
    assert.match(result.out, pattern, `${label}：${result.out}`)
    assert.match(result.out, /^结论：✖ 有项没过，先别合（取数失败/m, label)
    assert.deepEqual(result.calls, ONLY_PR_VIEW, `${label}：取不到也不许退回 GitHub API`)
  }
  // 真实的取不到：远端没有这个 PR 的引用
  const gone = prRepo(t, { base: { 'src/a.ts': 'a\n' }, head: { 'src/a.ts': 'b\n' } })
  runGit(gone.origin, ['update-ref', '-d', `refs/pull/${PR}/head`])
  const missing = runPreflight(gone)
  assert.equal(missing.code, 1)
  assert.match(missing.out, /取不到PR head 与基线分支的提交（git fetch）/)
  // 浅克隆：merge-base 算不准，不当真
  const shallow = prRepo(t, { base: { 'src/a.ts': 'a\n' }, head: { 'src/a.ts': 'b\n' } })
  runGit(shallow.root, ['fetch', '-q', '--depth', '1', 'origin', 'refs/heads/main'])
  const cut = runPreflight(shallow)
  assert.equal(cut.code, 1)
  assert.match(cut.out, /取不到完整的提交历史：本机仓库是浅克隆/)
})

test('取数只有本地 git 一个口：合并前扫描的远程调用只剩 gh pr view（加同仓库验收评论单条 gh api），文件表 / 新增行只经 scripts/lib/prChanges.mjs（不再有 gh pr diff、文件表/目录 API、第二份 git diff）', () => {
  const source = fs.readFileSync(path.join(here, 'merge-preflight.mjs'), 'utf8')
  const ghCalls = [...source.matchAll(/\bgh\(\[\s*'([^']+)'(?:,\s*'([^']+)')?/g)].map((match) => (match[2] ? `${match[1]} ${match[2]}` : match[1]))
  assert.deepEqual(ghCalls, ['pr view', 'api'])
  assert.doesNotMatch(source, /\bexec\(\[/, '不许绕过 gh 包装直接调 gh')
  assert.doesNotMatch(source, /'graphql'|contents\/|\/compare\/|'--paginate'/, '文件内容 / 文件表 / 目录 / merge-base 不再走 GitHub API')
  assert.match(source, /from '\.\/lib\/prChanges\.mjs'/)
  assert.doesNotMatch(source, /'--name-status'|'-U0'/, '文件表 / 新增行只从 prChanges 一处取')
})

test('Q-report-link：同仓库 PR / issue 评论链接经 gh api 读验收报告正文并核对首行与 HEAD；外仓链接、非评论外链照旧判红（#1712 真评论形状）', (t) => {
  assert.equal(repoSlugOfOrigin('https://github.com/aqm857886159/Nomi.git'), 'aqm857886159/Nomi')
  assert.equal(repoSlugOfOrigin('git@github.com:aqm857886159/Nomi.git'), 'aqm857886159/Nomi')
  assert.equal(repoSlugOfOrigin('/tmp/local-origin.git'), null)
  assert.equal(sameRepoCommentEndpoint('https://github.com/o/r/pull/1712#issuecomment-7224317666', 'o/r'), 'repos/o/r/issues/comments/7224317666')
  assert.equal(sameRepoCommentEndpoint('https://github.com/O/R/issues/1586#issuecomment-7224317666', 'o/r'), 'repos/O/R/issues/comments/7224317666')
  assert.equal(sameRepoCommentEndpoint('https://github.com/other/repo/pull/1712#issuecomment-7224317666', 'o/r'), null)
  assert.equal(sameRepoCommentEndpoint('https://github.com/o/r/pull/1712', 'o/r'), null)
  assert.equal(readReportRef('https://github.com/other/repo/pull/1712#issuecomment-7224317666', () => 'x', () => 'y', { repoSlug: 'o/r', readComment: () => 'body' }), null)

  const repo = spendRepo(t)
  const firstLine = `通过：PR0-recovery @ ${repo.headSha.slice(0, 9)}（8 项合同与撤底座必红反例全部实跑通过；真付费抽检按约定由协调合并前执行）`
  const pr1712CommentBody = [
    firstLine,
    '',
    '- 验收线：V-PR0-gemini',
    `- 验收 HEAD：${repo.headSha}`,
    '',
    '| # | 核对项 | 实跑命令 | 实测结果 | 源码与测试证据 |',
    '| --- | --- | --- | --- | --- |',
    '| 1 | 在线和找回结果一致 | `vitest run` | 106/106 通过 | `electron/capabilityCore/canvasPaidRecovery.test.ts` |',
  ].join('\n')
  const makeFourClassBody = (reportUrl, quotedFirst = firstLine) => [
    FULL_CARD.split('## 独立验收')[0].trimEnd(),
    '出口：不涉及：单测夹具',
    '### 功能分类',
    '- [x] 花钱',
    '',
    '## 验收证据',
    '- spend-walks：tests/ux/agent-spend-card.walk.mjs',
    '- spend-paid-sample：协调豁免：底座单测覆盖，合并前补跑',
    '- spend-fault-injection：tests/ux/full-walk/playbooks/pb07-failure-kinds.walk.mjs',
    '',
    '## 独立验收',
    '- 验收线：V-PR0-gemini',
    `- 报告：${reportUrl}`,
    `- 报告首行：${quotedFirst}`,
    `- 验收 HEAD：${repo.headSha}`,
  ].join('\n')

  // #1807：PR 正文如实摘录同仓验收评论，只变首行的结论。
  const url = 'https://github.com/o/r/pull/7#issuecomment-7224317666'
  for (const [first, code] of [['通过（复验）：8 项通过', 0], ['有条件通过', 1]]) {
    const checked = runPreflight(repo, {
      createdAt: '2026-12-06T00:00:00Z',
      body: makeFourClassBody(url, first),
      comments: {
        'repos/o/r/issues/comments/7224317666': {
          body: pr1712CommentBody.replace(firstLine, first),
          html_url: url,
          author_association: 'COLLABORATOR',
        },
      },
    })
    assert.deepEqual(checked.calls, [...ONLY_PR_VIEW, 'api repos/o/r/issues/comments/7224317666'])
    assert.equal(checked.code, code, checked.out)
    if (code === 1) {
      assert.match(checked.out, /✖ 报告认不出结论.*有条件通过/)
      assert.match(checked.out, /✖ 报告本体.*有条件通过/)
    }
  }

  // 正例 2：本仓 issue 评论链接同样支持
  const issueOk = runPreflight(repo, {
    createdAt: '2026-11-27T00:00:00Z',
    body: makeFourClassBody('https://github.com/o/r/issues/1586#issuecomment-7224317666'),
    comments: {
      'repos/o/r/issues/comments/7224317666': {
        body: pr1712CommentBody,
        html_url: 'https://github.com/o/r/issues/1586#issuecomment-7224317666',
        author_association: 'OWNER',
      },
    },
  })
  assert.equal(issueOk.code, 0, issueOk.out)

  // 反例 1：外仓评论链接不发 gh api、直接按读不到判红
  const foreignFail = runPreflight(repo, {
    createdAt: '2026-11-27T00:00:00Z',
    body: makeFourClassBody('https://github.com/evil/other/pull/7#issuecomment-7224317666'),
    comments: { 'repos/evil/other/issues/comments/7224317666': pr1712CommentBody },
  })
  assert.equal(foreignFail.code, 1)
  assert.match(foreignFail.out, /独立验收的报告读不到/)
  assert.deepEqual(foreignFail.calls, ONLY_PR_VIEW)

  // 反例 2：评论正文首行与 PR 正文声明不一致（或结论为不通过）→ 真实读回后拦截判红
  const mismatchFail = runPreflight(repo, {
    createdAt: '2026-11-27T00:00:00Z',
    body: makeFourClassBody('https://github.com/o/r/pull/7#issuecomment-7224317666'),
    comments: {
      'repos/o/r/issues/comments/7224317666': {
        body: pr1712CommentBody.replace(firstLine, '不通过：仍有阻断'),
        html_url: 'https://github.com/o/r/pull/7#issuecomment-7224317666',
        author_association: 'COLLABORATOR',
      },
    },
  })
  assert.equal(mismatchFail.code, 1)
  assert.match(mismatchFail.out, /对不上|不通过/)

  // 反例 3：同仓库评论 ID 存在，但链接里的讨论串编号与 API 返回的 html_url 不符（或缺 html_url 无法核验）→ 按无效引用判红
  const wrongThreadFail = runPreflight(repo, {
    createdAt: '2026-11-27T00:00:00Z',
    body: makeFourClassBody('https://github.com/o/r/pull/999#issuecomment-7224317666'),
    comments: {
      'repos/o/r/issues/comments/7224317666': {
        body: pr1712CommentBody,
        html_url: 'https://github.com/o/r/pull/7#issuecomment-7224317666',
        author_association: 'COLLABORATOR',
      },
    },
  })
  assert.equal(wrongThreadFail.code, 1)
  assert.match(wrongThreadFail.out, /独立验收的报告读不到/)

  const missingHtmlUrlFail = runPreflight(repo, {
    createdAt: '2026-11-27T00:00:00Z',
    body: makeFourClassBody('https://github.com/o/r/pull/7#issuecomment-7224317666'),
    comments: {
      'repos/o/r/issues/comments/7224317666': {
        body: pr1712CommentBody,
        author_association: 'COLLABORATOR',
      },
    },
  })
  assert.equal(missingHtmlUrlFail.code, 1)
  assert.match(missingHtmlUrlFail.out, /独立验收的报告读不到/)

  // 正反例 4（Q-report-link-author）：评论者身份 author_association 严格白名单（仅 OWNER / MEMBER / COLLABORATOR）
  const commentHtmlUrl = 'https://github.com/o/r/pull/7#issuecomment-7224317666'
  for (const association of ['OWNER', 'MEMBER', 'COLLABORATOR']) {
    const payload = { body: pr1712CommentBody, html_url: commentHtmlUrl, author_association: association }
    assert.equal(extractSameRepoCommentBody(payload, '/o/r/pull/7'), pr1712CommentBody, association)
    const allowed = runPreflight(repo, {
      createdAt: '2026-11-27T00:00:00Z',
      body: makeFourClassBody(commentHtmlUrl),
      comments: { 'repos/o/r/issues/comments/7224317666': payload },
    })
    assert.equal(allowed.code, 0, `${association}：${allowed.out}`)
  }

  for (const [label, payload] of [
    ['NONE', { body: pr1712CommentBody, html_url: commentHtmlUrl, author_association: 'NONE' }],
    ['CONTRIBUTOR', { body: pr1712CommentBody, html_url: commentHtmlUrl, author_association: 'CONTRIBUTOR' }],
    ['FIRST_TIME_CONTRIBUTOR', { body: pr1712CommentBody, html_url: commentHtmlUrl, author_association: 'FIRST_TIME_CONTRIBUTOR' }],
    ['FIRST_TIMER', { body: pr1712CommentBody, html_url: commentHtmlUrl, author_association: 'FIRST_TIMER' }],
    ['MANNEQUIN', { body: pr1712CommentBody, html_url: commentHtmlUrl, author_association: 'MANNEQUIN' }],
    ['小写 owner', { body: pr1712CommentBody, html_url: commentHtmlUrl, author_association: 'owner' }],
    ['缺省 author_association', { body: pr1712CommentBody, html_url: commentHtmlUrl }],
  ]) {
    assert.equal(extractSameRepoCommentBody(payload, '/o/r/pull/7'), null, label)
    const denied = runPreflight(repo, {
      createdAt: '2026-11-27T00:00:00Z',
      body: makeFourClassBody(commentHtmlUrl),
      comments: { 'repos/o/r/issues/comments/7224317666': payload },
    })
    assert.equal(denied.code, 1, label)
    assert.match(denied.out, /✖/, label)
    assert.match(denied.out, /独立验收的报告读不到/, label)
  }

  // 畸形输入一律 fail-closed 返回 null（不抛错）
  assert.equal(extractSameRepoCommentBody({ body: pr1712CommentBody, html_url: 'not-a-valid-url', author_association: 'OWNER' }, '/o/r/pull/7'), null)
  assert.equal(extractSameRepoCommentBody({ body: pr1712CommentBody, html_url: commentHtmlUrl, author_association: 'OWNER' }, ''), null)
  assert.equal(extractSameRepoCommentBody({ body: null, html_url: commentHtmlUrl, author_association: 'OWNER' }, '/o/r/pull/7'), null)
  assert.equal(extractSameRepoCommentBody(null, '/o/r/pull/7'), null)
})

// ── 花钱类合并前要有真付费证据（2026-10-16，#1203 写「未验证」被合进来）：端到端走一遍 main()，只看真付费那一行 ──
const SPEND_FILE = 'electron/capabilityCore/generationSpendDecision.ts'
const spendBody = (paidLine) => [
  '## 设计卡', '### 功能分类', '- [x] 花钱', '',
  '## 验收证据',
  '- spend-walks：tests/ux/agent-spend-card.walk.mjs',
  ...(paidLine ? [paidLine] : []),
  '- spend-fault-injection：tests/ux/full-walk/playbooks/pb07-failure-kinds.walk.mjs',
].join('\n')
const spendRepo = (t) => fixedCommitsPr(t, { base: { [SPEND_FILE]: 'export const a = 1\n' }, head: { [SPEND_FILE]: 'export const a = 2\n' } })

test('花钱类 PR：正文缺 spend-paid-sample 行 → 扫描红并点名；写「未验证」→ 红；写裸 PR 号 → 红；别名行 → 红', (t) => {
  const repo = spendRepo(t)
  for (const line of [null, '- spend-paid-sample：未验证：待协调真付费', '- spend-paid-sample：#1203', '- 真付费：run 987654']) {
    const result = runPreflight(repo, { body: spendBody(line) })
    assert.equal(result.code, 1, String(line))
    assert.match(result.out, /spend-paid-sample/, String(line))
    assert.match(result.out, /✖ [^\n]*spend-paid-sample|→ spend-paid-sample/, String(line))
    assert.match(result.out, /结论：✖/, String(line))
  }
})

test('花钱类 PR：补上运行号 / 报告链接 → 真付费那一项不再红；协调豁免 → 不红且醒目打出理由', (t) => {
  const repo = spendRepo(t)
  for (const line of ['- spend-paid-sample：run 20261016', '- spend-paid-sample：https://example.com/paid-report']) {
    const result = runPreflight(repo, { body: spendBody(line) })
    assert.doesNotMatch(result.out, /→ spend-paid-sample/, line)
    assert.doesNotMatch(result.out, /缺这些证据条目：[^\n]*spend-paid-sample/, line)
  }
  const waived = runPreflight(repo, { body: spendBody('- spend-paid-sample：协调豁免：只改日志文案，不碰供应商') })
  assert.doesNotMatch(waived.out, /→ spend-paid-sample/)
  assert.match(waived.out, /⚠ spend-paid-sample：协调豁免——只改日志文案/)
})

test('不是花钱类的 PR 不被要求这一行', (t) => {
  const repo = prRepo(t, { base: { 'src/utils/format.ts': 'a\n' }, head: { 'src/utils/format.ts': 'b\n' } })
  const result = runPreflight(repo, { body: '## 设计卡\n' })
  assert.match(result.out, /^合并前扫描 · PR #7$/m)
  assert.doesNotMatch(result.out, /spend-paid-sample/)
})

// ── 正文合并档单独成「PR Body」检查（2026-11-07，10-24 → 11-07 PR 拦截审计）：Contracts 只判推送档，合并档由 PR Body 判、正文一改自动重判 ──
test('档位只认调用点写的 --stage：CI 里 Contracts 写 --stage=push 才是推送档；没写参数时继承来的变量照旧不能在 CI 放宽；写错的值报错', () => {
  assert.equal(resolveJudgementStage({ CI: 'true' }, ['--stage=push']), 'push', 'Contracts 的调用点显式写推送档')
  assert.equal(resolveJudgementStage({ CI: 'true', NOMI_PR_JUDGEMENT_STAGE: 'push' }, ['--stage=merge']), 'merge', 'PR Body 的调用点显式写合并档，继承来的变量改不了')
  assert.equal(resolveJudgementStage({ CI: 'true', NOMI_PR_JUDGEMENT_STAGE: 'push' }, []), 'merge', '没写参数：CI 里继承来的变量不能放宽判据（10-09 护栏）')
  assert.equal(resolveJudgementStage({ NOMI_PR_JUDGEMENT_STAGE: 'push' }, []), 'push', '本机推送前钩子照旧用环境变量')
  assert.equal(resolveJudgementStage({}, ['--pr']), 'merge')
  for (const bad of ['--stage=pussh', '--stage=', '--stage=PUSH']) assert.throws(() => resolveJudgementStage({}, [bad]), /--stage/, bad)
})

test('合并前扫描列「14 天内到期的欠账」：读本检出的登记，只警告不拦合并；没有就一行「没有」（2026-12-16 main 被三笔到期欠账打红之后）', (t) => {
  const repo = prRepo(t, { base: { 'docs/a.md': 'a\n' }, head: { 'docs/a.md': 'b\n' } })
  const quiet = runPreflight(repo, { body: FULL_CARD })
  assert.equal(quiet.code, 0, quiet.out)
  assert.match(quiet.out, /^· \[14 天内到期\] 没有/m)

  const soon = '2026-12-15'
  const previous = process.env.DATED_DEBT_TODAY
  t.after(() => {
    if (previous === undefined) delete process.env.DATED_DEBT_TODAY
    else process.env.DATED_DEBT_TODAY = previous
  })
  process.env.DATED_DEBT_TODAY = '2026-12-12'
  const registry = path.join(repo.root, 'docs/engineering/framework-boundaries.json')
  fs.mkdirSync(path.dirname(registry), { recursive: true })
  fs.writeFileSync(registry, JSON.stringify({ referenceConformanceDebt: [{ id: 'xyflow-react', doc: 'docs/research/x.md', plan: 'docs/plan/owner.md', due: soon, why: 'x' }, { id: 'later', doc: 'docs/y.md', due: '2026-12-30', why: 'y' }] }))
  const warned = runPreflight(repo, { body: FULL_CARD })
  assert.equal(warned.code, 0, warned.out)
  assert.match(warned.out, /^⚠️ \[14 天内到期\] 1 笔/m)
  assert.match(warned.out, new RegExp(`参考实现对照 xyflow-react：3 天后（${soon}）到期 · owner docs/plan/owner.md`))
  assert.match(warned.out, /^结论：✅/m)
  process.env.DATED_DEBT_TODAY = '2026-12-16'
  const expired = runPreflight(repo, { body: FULL_CARD })
  assert.equal(expired.code, 0, expired.out)
  const [, header, first, second] = expired.out.split('\n')
  assert.match(header, /^⚠️ \[已过期\] 1 笔/)
  assert.match(first, /xyflow-react：已于 2026-12-15 到期.*owner docs\/plan\/owner.md/)
  assert.match(second, /^⚠️ \[14 天内到期\] 1 笔/)
  assert.match(expired.out, /^结论：✅/m)
})

test('合并前扫描要求「PR Body」检查在 PR 当前 head 上是绿的：没有 / 在跑 / 红 / 取消都拒合，绿才放行（反例）', (t) => {
  const repo = fixedCommitsPr(t, { base: { 'docs/a.md': 'a\n' }, head: { 'docs/a.md': 'b\n' } })
  const green = runPreflight(repo, { body: FULL_CARD })
  assert.equal(green.code, 0, green.out)
  assert.match(green.out, /✅ 「PR Body」检查在 PR 当前 head 上是绿的/)
  assert.match(green.out, /^结论：✅/m)
  const cases = [
    ['一次都没有（老 PR）', [QUALITY_GATE_RUN], /没有「PR Body」检查[^\n]*改一下正文/],
    ['还在跑', [QUALITY_GATE_RUN, prBodyRun({ status: 'IN_PROGRESS', conclusion: '' })], /「PR Body」检查还在跑/],
    ['红', [QUALITY_GATE_RUN, prBodyRun({ conclusion: 'FAILURE' })], /「PR Body」检查最新一次是 FAILURE/],
    ['被取消', [QUALITY_GATE_RUN, prBodyRun({ conclusion: 'CANCELLED' })], /最新一次是 CANCELLED/],
    ['旧的绿 + 新的红', [QUALITY_GATE_RUN, prBodyRun(), prBodyRun({ conclusion: 'FAILURE', startedAt: '2026-11-07T02:00:00Z', completedAt: '2026-11-07T02:01:00Z' })], /最新一次是 FAILURE/],
    ['旧的绿 + 新的一次还在排队（排队的 startedAt 不可靠）', [QUALITY_GATE_RUN, prBodyRun(), prBodyRun({ status: 'QUEUED', conclusion: '', startedAt: '0001-01-01T00:00:00Z', completedAt: null })], /还在跑/],
    ['别的工作流里同名的检查不算', [QUALITY_GATE_RUN, prBodyRun({ workflowName: 'Something Else' })], /没有「PR Body」检查/],
  ]
  for (const [label, checks, pattern] of cases) {
    const result = runPreflight(repo, { body: FULL_CARD, checks })
    assert.equal(result.code, 1, label)
    assert.match(result.out, pattern, `${label}：${result.out}`)
    assert.match(result.out, /^结论：✖ 有项没过/m, label)
  }
  // 旧的红 + 新的绿：只认最新一次
  const fixed = runPreflight(repo, { body: FULL_CARD, checks: [QUALITY_GATE_RUN, prBodyRun({ conclusion: 'FAILURE' }), prBodyRun({ startedAt: '2026-11-07T02:00:00Z', completedAt: '2026-11-07T02:01:00Z' })] })
  assert.equal(fixed.code, 0, fixed.out)
})

const workersBuildRun = (overrides = {}) => ({
  __typename: 'CheckRun',
  name: 'Workers Builds: nomi',
  workflowName: '',
  status: 'COMPLETED',
  conclusion: 'SUCCESS',
  startedAt: '2026-12-13T00:55:39Z',
  completedAt: '2026-12-13T00:55:39Z',
  detailsUrl: 'https://dash.cloudflare.com/acct/workers/services/view/nomi/production/builds/build-1',
  ...overrides,
})

test('合并前扫描检查「Workers Builds: nomi」：红 / 在跑拒合（#1896 旧案），绿 / 跳过放行（#1894 正例），无豁免开关', (t) => {
  const repo = fixedCommitsPr(t, { base: { 'docs/a.md': 'a\n' }, head: { 'docs/a.md': 'b\n' } })
  const green = runPreflight(repo, { body: FULL_CARD, checks: [QUALITY_GATE_RUN, prBodyRun(), workersBuildRun()] })
  assert.equal(green.code, 0, green.out)
  assert.match(green.out, /✅ 「Workers Builds: nomi」检查在 PR 当前 head 上是绿的/)
  assert.match(green.out, /^结论：✅/m)

  const skipped = runPreflight(repo, { body: FULL_CARD, checks: [QUALITY_GATE_RUN, prBodyRun(), workersBuildRun({ conclusion: 'SKIPPED' })] })
  assert.equal(skipped.code, 0, skipped.out)

  for (const [label, runs, pattern] of [
    ['FAILURE（#1896 形状）', [workersBuildRun({ conclusion: 'FAILURE' })], /✖ 「Workers Builds: nomi」[^\n]*FAILURE[^\n]*dash\.cloudflare\.com/],
    ['TIMED_OUT', [workersBuildRun({ conclusion: 'TIMED_OUT' })], /✖ 「Workers Builds: nomi」[^\n]*TIMED_OUT/],
    ['CANCELLED', [workersBuildRun({ conclusion: 'CANCELLED' })], /✖ 「Workers Builds: nomi」[^\n]*CANCELLED/],
    ['还在跑', [workersBuildRun({ status: 'IN_PROGRESS', conclusion: '' })], /✖ 「Workers Builds: nomi」检查还在跑/],
    ['先绿后红', [workersBuildRun(), workersBuildRun({ conclusion: 'FAILURE', startedAt: '2026-12-13T01:05:00Z', completedAt: '2026-12-13T01:05:30Z' })], /✖ 「Workers Builds: nomi」[^\n]*FAILURE/],
    ['StatusContext FAILURE', [{ __typename: 'StatusContext', context: 'Workers Builds: nomi', state: 'FAILURE', targetUrl: 'https://dash.cloudflare.com/b/2' }], /✖ 「Workers Builds: nomi」[^\n]*FAILURE/],
  ]) {
    const failed = runPreflight(repo, { body: FULL_CARD, checks: [QUALITY_GATE_RUN, prBodyRun(), ...runs] })
    assert.equal(failed.code, 1, label)
    assert.match(failed.out, pattern, `${label}：${failed.out}`)
    assert.match(failed.out, /^结论：✖ 有项没过/m, label)
  }

  // 先红后重跑变绿：认最新完成的一次
  const retriedGreen = runPreflight(repo, {
    body: FULL_CARD,
    checks: [
      QUALITY_GATE_RUN,
      prBodyRun(),
      workersBuildRun({ conclusion: 'FAILURE' }),
      workersBuildRun({ conclusion: 'SUCCESS', startedAt: '2026-12-13T01:05:00Z', completedAt: '2026-12-13T01:05:30Z' }),
    ],
  })
  assert.equal(retriedGreen.code, 0, retriedGreen.out)
})

test('合并前扫描拿不到 statusCheckRollup = 取数失败（结论：✖ 取不到），不当「没有检查」也不当绿', (t) => {
  const repo = prRepo(t, { base: { 'docs/a.md': 'a\n' }, head: { 'docs/a.md': 'b\n' } })
  const result = runPreflight(repo, { body: FULL_CARD, checks: null })
  assert.equal(result.code, 1)
  assert.match(result.out, /取不到PR 当前 head 上的检查列表/)
  assert.match(result.out, /^结论：✖ 有项没过，先别合（取数失败/m)
})

test('合并扫描从 git numstat 计行：基线白名单生效、拒绝 PR 自批放宽、兼容旧分支缺白名单、压住 -diff 属性', (t) => {
  const name = 'docs/evidence/探针\t[v2].CSV'
  const allowlist = 'docs/engineering/generated-allowlist.json'
  const baseRules = [{ glob: allowlist, reason: '登记表', owner: '工程治理' }, { glob: 'docs/registered.log', reason: '验收合同', owner: '评审' }]
  const repo = prRepo(t, {
    base: {
      '.gitattributes': 'docs/evidence/** -diff\n',
      [allowlist]: baseRules,
    },
    // Windows 文件系统及 Git 索引均拒绝制表符。直接构造 Git 树，保留真实文件名和 numstat 输出。
    amendTree(work, head) {
      const write = (args, input) => runGit(work, args, input).trim()
      const blob = write(['hash-object', '-w', '--stdin'], '++raw\n'.repeat(1001))
      const tree = (entries) => write(['mktree', '-z'], entries.join('\0') + '\0')
      const entries = ref => runGit(work, ['ls-tree', '-z', ref]).split('\0').filter(Boolean)
      const evidence = tree([`100644 blob ${blob}\t${path.posix.basename(name)}`])
      const docs = tree([...entries(`${head}:docs`), `040000 tree ${evidence}\tevidence`])
      return tree([...entries(head).filter(entry => !entry.endsWith('\tdocs')), `040000 tree ${docs}\tdocs`])
    },
    head: {
      'docs/binary.json': '\0' + '\n'.repeat(1500),
      'src/sample.candidates.json': '++raw\n'.repeat(1001),
      'docs/registered.log': 'row\n'.repeat(2500),
      'docs/sneaky.jsonl': 'row\n'.repeat(1001),
      [allowlist]: [...baseRules, { glob: 'docs/sneaky.jsonl', reason: '自批豁免', owner: '实现线' }],
    },
  })
  const result = runPreflight(repo, { git: args => {
    assert.ok(!args.includes('-U0'), '这组改动没有需要路由内容检查的路径')
    return repo.git(args)
  } })
  assert.equal(result.code, 1)
  assert.ok(result.out.includes(`${name} 新增 1001 行`), result.out)
  assert.ok(result.out.includes('docs/sneaky.jsonl 新增 1001 行'), result.out)
  assert.match(result.out, /合计新增 3003 行/)
  assert.match(result.out, /不能在同一 PR 内自行豁免/)
  assert.doesNotMatch(result.out, /机器产出 docs\/(?:registered\.log|binary\.json)/)
  const changes = prChanges({ git: repo.git, base: repo.baseSha, head: repo.headSha })
  assert.deepEqual(changes.files.find(f => f.path === 'docs/binary.json'), { path: 'docs/binary.json', status: 'A', additions: 0, deletions: 0, binary: true })
  assert.deepEqual(changes.files.find(f => f.path === name), { path: name, status: 'A', additions: 1001, deletions: 0, binary: false })

  // 尚未合并本 PR 的旧在途分支（forkSha / headSha 上均无 generated-allowlist.json），基线 main 已有白名单时不误报缺失
  const legacyRepo = prRepo(t, { base: { 'docs/a.md': 'a\n', [allowlist]: null }, head: { 'docs/a.md': 'b\n', 'docs/registered.log': 'row\n'.repeat(1500) } })
  const workDir = legacyRepo.checkoutBase()
  fs.mkdirSync(path.join(workDir, 'docs/engineering'), { recursive: true })
  fs.writeFileSync(path.join(workDir, allowlist), JSON.stringify(baseRules))
  runGit(workDir, ['add', allowlist])
  runGit(workDir, ['commit', '-q', '-m', 'main adds allowlist'])
  runGit(legacyRepo.origin, ['fetch', '-q', workDir, 'HEAD:refs/heads/main'])
  const legacyOk = runPreflight(legacyRepo, { body: FULL_CARD })
  assert.equal(legacyOk.code, 0, legacyOk.out)
})

test('合并前扫描检查合并后自写源码容量：base 之后收紧上限且合并树超限必拦（#2181+#2182 旧案），未超限放行（正例）', (t) => {
  const registry = SAMPLE
  const baseline = 'scripts/self-written-loc-baseline.json'
  const repo = prRepo(t, {
    base: {
      'docs/engineering/self-written.json': registry,
      [baseline]: null,
      'src/glue.ts': 'a\nb\n',
    },
    head: {
      'src/glue.ts': 'a\nb\nc\nd\n',
    },
  })
  // base 在 PR 分叉之后才引入容量上限（maxLoc: 3），PR 本身在旧基线上看不到上限，但合并树有 4 行 > 3
  const workDir = repo.checkoutBase()
  fs.mkdirSync(path.join(workDir, 'scripts'), { recursive: true })
  fs.writeFileSync(path.join(workDir, baseline), JSON.stringify({ maxLoc: 3 }))
  runGit(workDir, ['add', baseline])
  runGit(workDir, ['commit', '-q', '-m', 'main adds self-written maxLoc=3'])
  runGit(repo.origin, ['fetch', '-q', workDir, 'HEAD:refs/heads/main'])

  const blocked = runPreflight(repo, { body: FULL_CARD })
  assert.equal(blocked.code, 1, blocked.out)
  assert.match(blocked.out, /合并后自写登记的非领域生产源码 1 个文件 · 4 行（上限 3），超出 1 行/)
  assert.match(blocked.out, /^结论：✖ 有项没过/m)

  // 正例：同一 PR 在未超限的上限（maxLoc: 4）下放行
  fs.writeFileSync(path.join(workDir, baseline), JSON.stringify({ maxLoc: 4 }))
  runGit(workDir, ['add', baseline])
  runGit(workDir, ['commit', '-q', '-m', 'main allows maxLoc=4'])
  runGit(repo.origin, ['fetch', '-q', workDir, 'HEAD:refs/heads/main'])

  const allowed = runPreflight(repo, { body: FULL_CARD })
  assert.equal(allowed.code, 0, allowed.out)
  assert.match(allowed.out, /✅ 合并后自写登记容量：1 个文件 · 4 行 \/ 上限 4/)
  assert.match(allowed.out, /^结论：✅/m)
})

test('合并前扫描检查合并后自写源码容量：PR 自行调大 maxLoc 必拦', (t) => {
  const registry = SAMPLE
  const baseline = 'scripts/self-written-loc-baseline.json'
  const repo = prRepo(t, {
    base: {
      'docs/engineering/self-written.json': registry,
      [baseline]: { maxLoc: 3 },
      'src/glue.ts': 'a\nb\n',
    },
    head: {
      [baseline]: { maxLoc: 10 },
      'src/glue.ts': 'a\nb\nc\nd\n',
    },
  })
  const raised = runPreflight(repo, { body: `${FULL_CARD}\n\n## 碰到的规则与门岗\n- scripts/self-written-loc-baseline.json` })
  assert.equal(raised.code, 1, raised.out)
  assert.match(raised.out, /maxLoc 从 3 调大到 10/)
  assert.match(raised.out, /^结论：✖ 有项没过/m)
})

test('合并前扫描检查合并后自写源码容量：台账 + 协调确认记录（self-written-loc-increase）全部 5 种情形', (t) => {
  const registry = SAMPLE
  const baseline = 'scripts/self-written-loc-baseline.json'
  const prBody = `${FULL_CARD}\n\n## 碰到的规则与门岗\n- ${baseline}`
  const ledgerEntry = (lines) => ({
    id: 'sample-glue-growth',
    capability: '新增胶水能力',
    lines,
    alternativesChecked: [{ name: 'existing-lib', source: 'https://example.com/lib' }],
    whyNotIntegrated: '领域约束',
  })
  const baseObj = { maxLoc: 3, increases: [] }
  const prevEnv = process.env[APPROVAL_ENV]
  t.after(() => {
    if (prevEnv === undefined) delete process.env[APPROVAL_ENV]
    else process.env[APPROVAL_ENV] = prevEnv
  })

  // 1. 抬高 maxLoc 无台账 → RED
  delete process.env[APPROVAL_ENV]
  const r1 = runPreflight(prRepo(t, {
    base: { 'docs/engineering/self-written.json': registry, [baseline]: baseObj, 'src/glue.ts': 'a\nb\nc\n' },
    head: { [baseline]: { maxLoc: 5, increases: [] }, 'src/glue.ts': 'a\nb\nc\nd\ne\n' },
  }), { body: prBody })
  assert.equal(r1.code, 1, r1.out)
  assert.match(r1.out, /maxLoc 从 3 调大到 5/)

  // 2. 虚报台账 lines > 实测增量 → RED
  const paddedHead = { maxLoc: 6, increases: [ledgerEntry(3)] }
  const paddedRepo = prRepo(t, {
    base: { 'docs/engineering/self-written.json': registry, [baseline]: baseObj, 'src/glue.ts': 'a\nb\nc\n' },
    head: { [baseline]: paddedHead, 'src/glue.ts': 'a\nb\nc\nd\ne\n' },
  })
  const paddedApprovalFile = path.join(path.dirname(paddedRepo.origin), 'padded-approvals.jsonl')
  fs.writeFileSync(paddedApprovalFile, `${JSON.stringify({ pr: Number(PR), kind: 'self-written-loc-increase', name: baseline, sha256: selfWrittenLocApprovalSubject(baseObj, paddedHead).fingerprint })}\n`)
  process.env[APPROVAL_ENV] = paddedApprovalFile
  const r2 = runPreflight(paddedRepo, { body: prBody })
  assert.equal(r2.code, 1, r2.out)
  assert.match(r2.out, /申报新增 3 行.*超过实际测量增量 2 行/)

  // 3. 合法台账但缺协调确认记录 → RED
  const validHead = { maxLoc: 5, increases: [ledgerEntry(2)] }
  const validRepo = prRepo(t, {
    base: { 'docs/engineering/self-written.json': registry, [baseline]: baseObj, 'src/glue.ts': 'a\nb\nc\n' },
    head: { [baseline]: validHead, 'src/glue.ts': 'a\nb\nc\nd\ne\n' },
  })
  delete process.env[APPROVAL_ENV]
  const r3 = runPreflight(validRepo, { body: prBody })
  assert.equal(r3.code, 1, r3.out)
  assert.match(r3.out, /缺少协调确认记录.*self-written-loc-increase/)

  // 4. 合法台账 + 匹配协调确认记录 → GREEN
  const validApprovalFile = path.join(path.dirname(validRepo.origin), 'valid-approvals.jsonl')
  fs.writeFileSync(validApprovalFile, `${JSON.stringify({ pr: Number(PR), kind: 'self-written-loc-increase', name: baseline, sha256: selfWrittenLocApprovalSubject(baseObj, validHead).fingerprint })}\n`)
  process.env[APPROVAL_ENV] = validApprovalFile
  const r4 = runPreflight(validRepo, { body: prBody })
  assert.equal(r4.code, 0, r4.out)
  assert.match(r4.out, /协调已确认/)
  assert.match(r4.out, /^结论：✅/m)

  // 5. 下调 maxLoc（无台账、无协调确认）→ GREEN
  delete process.env[APPROVAL_ENV]
  const r5 = runPreflight(prRepo(t, {
    base: { 'docs/engineering/self-written.json': registry, [baseline]: baseObj, 'src/glue.ts': 'a\nb\nc\n' },
    head: { [baseline]: { maxLoc: 2, increases: [] }, 'src/glue.ts': 'a\nb\n' },
  }), { body: prBody })
  assert.equal(r5.code, 0, r5.out)
  assert.match(r5.out, /^结论：✅/m)
})

const DIR = 'docs/engineering/self-written'
const ROOTS = DIR + '/roots.src.json'
const ENTRY = DIR + '/entry.sample-glue.json'
const META = DIR + '/_meta.json'
const MOVE = {
  [SINGLE]: null,
  [META]: { _comment: ['A 对照样例'], enforceFrom: '2026-01-01', genericZones: [], schemaVersion: 1 },
  [ROOTS]: SAMPLE.domainRoots,
  [ENTRY]: SAMPLE.entries[0],
}

function capacity(repo, git = args => runGit(repo.origin, args), approvals) {
  return selfWrittenCapacityCheckVerdict({
    git, root: repo.origin, baseSha: repo.baseSha, forkSha: repo.baseSha, approvals,
    headSha: repo.headSha, today: '2026-12-26',
  })
}

test('A2 无唯一共同祖先或合并不成立时拒绝', (t) => {
  const repo = prRepo(t, { head: { 'README.md': 'valid' } })
  for (const answer of ['', repo.baseSha + '\n' + repo.headSha]) {
    const result = runPreflight(repo, {
      body: FULL_CARD, git: args => args[0] === 'merge-base' ? answer : repo.git(args),
    })
    assert.equal(result.code, 1)
    assert.match(result.out, /唯一.*共同祖先/)
  }
  const invalid = capacity(repo, args => args[0] === 'merge-tree' ? repo.headSha : runGit(repo.origin, args))
  assert.equal(invalid.ok, false)
  assert.match(invalid.line, /tree 对象/)
  const conflict = capacity(repo, args => {
    if (args[0] === 'merge-tree') throw Object.assign(new Error('模拟冲突'), { stdout: repo.headSha })
    return runGit(repo.origin, args)
  })
  assert.equal(conflict.ok, false)
  assert.match(conflict.line, /合并冲突/)
})

test('A3 现代 M/T 各自缺表和坏表都拒绝，普通登记修改仍可合', (t) => {
  for (const [base, head, why] of [
    [{ [LIMIT]: null }, {}, /M.*缺少.*baseline/],
    [{ [LIMIT]: null }, { [LIMIT]: { maxLoc: 3 } }, /M.*缺少.*baseline/],
    [{ [SINGLE]: null }, { [SINGLE]: SAMPLE }, /M.*缺少.*self-written/],
    [{}, { [SINGLE]: null }, /T.*缺少.*self-written/],
    [{ [SINGLE]: '{' }, { [SINGLE]: SAMPLE }, /M.*JSON/],
    [{}, { [SINGLE]: { ...SAMPLE, domainRoots: [] } }, /T.*domainRoots/],
    [{}, { [LIMIT]: '{' }, /T.*baseline.*JSON/],
    [{}, { [SINGLE]: { ...SAMPLE, entries: [...SAMPLE.entries, SAMPLE.entries[0]] } }, /重复.*sample-glue/],
    [MOVE, { [SINGLE]: SAMPLE }, /M.*单体/],
  ]) {
    const verdict = capacity(prRepo(t, { base, head }))
    assert.equal(verdict.ok, false, verdict.line)
    assert.match(verdict.line, why)
  }
  const ok = capacity(prRepo(t, { head: { [SINGLE]: { ...SAMPLE, _comment: ['普通修订'] } } }))
  assert.equal(ok.ok, true, ok.line)
  assert.equal(ok.loc, 2)
})

test('A4 真实 Git 树中的切换要求同基线、同上限、同生产树和唯一来源', (t) => {
  for (const [extra, why] of [
    [{ [SINGLE]: SAMPLE }, /双存/],
    [{ [META]: null }, /_meta/],
    [{ [LIMIT]: '{"maxLoc":3,"increases":[]}\n' }, /上限.*blob/],
    [{ 'src/other.ts': 'new' }, /生产树.*src/],
    [{ [ENTRY]: null }, /缺.*sample-glue/],
    [{ [ENTRY]: { ...MOVE[ENTRY], capability: '改变' } }, /改.*sample-glue/],
    [{ [DIR + '/entry.other.json']: { ...MOVE[ENTRY], id: 'other' } }, /多.*other/],
    [{ [ENTRY]: null, [DIR + '/entry.other.json']: { ...MOVE[ENTRY], id: 'other' } }, /缺.*sample-glue.*多.*other/],
    [{ [DIR + '/nested/a.json']: {} }, /子目录/],
  ]) {
    const result = capacity(prRepo(t, { head: { ...MOVE, ...extra } }))
    assert.equal(result.ok, false, Object.keys(extra).join(',') + ' 预期 ' + why + '：' + result.line)
    assert.match(result.line, why)
  }
  const repo = prRepo(t, { head: MOVE })
  const work = repo.checkoutBase()
  fs.writeFileSync(path.join(work, 'README.md'), 'main advanced')
  runGit(work, ['commit', '-qam', 'advance'])
  runGit(repo.origin, ['fetch', '-q', work, 'HEAD:refs/heads/main'])
  const result = runPreflight(repo, { body: FULL_CARD + '\n## 碰到的规则与门岗\n- ' + SINGLE + ' 删除：等价搬迁' })
  assert.equal(result.code, 1)
  assert.match(result.out, /F=M/)
})

test('A4 只有 mode 改变也不能随目录切换', (t) => {
  for (const [file, content, why] of [
    ['src/glue.ts', 'a\nb\n', /生产树.*mode/],
    [LIMIT, { maxLoc: 3, increases: [] }, /上限.*mode/],
  ]) {
    const verdict = capacity(prRepo(t, { head: { ...MOVE, [file]: content }, modes: { [file]: '100755' } }))
    assert.equal(verdict.ok, false)
    assert.match(verdict.line, why)
  }
})

test('A5 同一源码两个 ID 仍只量一次，首尾空行和中文原样保留', (t) => {
  const entries = [...SAMPLE.entries, { ...SAMPLE.entries[0], id: 'second' }]
  for (const [value, lines] of [['\n中文\n\n', 3], ['中文', 1]]) {
    const result = capacity(prRepo(t, { head: { [SINGLE]: { ...SAMPLE, entries }, 'src/glue.ts': value } }))
    assert.equal(result.ok, true, result.line)
    assert.equal(result.loc, lines)
    assert.match(result.line, /1 个文件/)
  }
})

test('A7 审批核实增量、原主题、编号与只追加历史', (t) => {
  const base = { maxLoc: 3, increases: [] }
  const raise = lines => ({
    maxLoc: base.maxLoc + lines,
    increases: [{ id: 'growth', capability: '接线', lines,
      alternativesChecked: [{ name: 'Git', source: 'https://git-scm.com/' }], whyNotIntegrated: '领域约束' }],
  })
  const records = (lines, pr = 99) => localApprovals({
    pr: 99, env: { [APPROVAL_ENV]: 'fake' },
    readFile: () => JSON.stringify({ pr, kind: 'self-written-loc-increase', name: LIMIT,
      sha256: selfWrittenLocApprovalSubject(base, raise(lines)).fingerprint }),
  })
  const growth = (lines, loc) => prRepo(t, { head: { [LIMIT]: raise(lines), 'src/glue.ts': 'x\n'.repeat(loc) } })
  const small = capacity(growth(2, 5), undefined, records(2))
  assert.equal(small.ok, true, small.line)
  assert.match(small.line, /实测 \+3 行/)
  const padded = capacity(growth(40, 41), undefined, records(40))
  assert.equal(padded.ok, false)
  assert.match(padded.line, /申报新增 40 行.*实际测量增量 39 行/)
  const enough = growth(40, 42)
  for (const approval of [records(36), records(40, 98), null]) {
    const verdict = capacity(enough, undefined, approval)
    assert.equal(verdict.ok, false)
    assert.match(verdict.line, /缺少协调确认/)
  }
  for (const pr of [99, null]) {
    const verdict = capacity(enough, undefined, records(40, pr))
    assert.equal(verdict.ok, true, verdict.line)
  }
  for (const [limit, why] of [[base, /删除了历史/], [raise(3), /改写了历史/]]) {
    const verdict = capacity(prRepo(t, { base: { [LIMIT]: raise(2) }, head: { [LIMIT]: limit } }))
    assert.equal(verdict.ok, false)
    assert.match(verdict.line, why)
  }
})

test('A4 外层重排可过，嵌套数组换序与未知字段丢失均拒绝', (t) => {
  const one = { ...SAMPLE.entries[0], paths: ['src/glue.ts', 'src/shot.ts'], detail: { keep: true } }
  const other = { ...one, id: 'another' }
  const base = { [SINGLE]: { ...SAMPLE, entries: [one, other] } }
  for (const [entry, ok] of [
    [one, true],
    [{ ...one, paths: one.paths.toReversed() }, false],
    [{ ...one, detail: undefined }, false],
  ]) {
    const head = { ...MOVE, [ENTRY]: entry, [DIR + '/entry.another.json']: other }
    const result = capacity(prRepo(t, { base, head }))
    assert.equal(result.ok, ok, result.line)
    if (!ok) assert.match(result.line, /改 sample-glue/)
    else assert.equal(result.loc, 2)
  }
})

test('A4 真实 Git 树中并列 Self-Written 与 self-written，检出前拒绝别名', (t) => {
  // Windows 的 fast-import 可折叠只差大小写的同级目录。直接写树并在判定前核对两个名字。
  const repo = prRepo(t, {
    head: MOVE,
    amendTree(origin, head) {
      const entries = ref => runGit(origin, ['ls-tree', '-z', ref]).split('\0').filter(Boolean)
      const write = lines => runGit(origin, ['mktree', '-z'], lines.join('\0') + '\0').trim()
      const engineering = entries(head + ':docs/engineering')
      const item = engineering.find(line => line.endsWith('\tself-written'))
      const tree = write([...engineering, item.replace('\tself-written', '\tSelf-Written')])
      const docs = write(['040000 tree ' + tree + '\tengineering'])
      return write([...entries(head).filter(line => !line.endsWith('\tdocs')), '040000 tree ' + docs + '\tdocs'])
    },
  })
  const names = runGit(repo.origin, ['ls-tree', '-z', '--name-only', repo.headSha + ':docs/engineering']).split('\0')
  assert.ok(names.includes('Self-Written') && names.includes('self-written'))
  const result = capacity(repo)
  assert.equal(result.ok, false, result.line)
  assert.match(result.line, /别名/)
})

test('复核 A 上限只接受一次解码后的对象，拒绝顶层字符串和重键', (t) => {
  const outcomes = [
    JSON.stringify('{"maxLoc":3}'),
    JSON.stringify('{"maxLoc":9,"maxLoc":3}'),
    '{"maxLoc":9,"\\u006daxLoc":3}',
    '{"maxLoc":3,"increases":[]}',
  ].map(raw => capacity(prRepo(t, { head: { [LIMIT]: raw } })))
  assert.deepEqual(outcomes.map(result => result.ok), [false, false, false, true], outcomes.map(r => r.line).join('\n'))
  for (const result of outcomes.slice(0, 2)) assert.match(result.line, /T@.*self-written-loc-baseline.*容量基线必须是 JSON 对象/)
  assert.match(outcomes[2].line, /T@.*重复成员 maxLoc/)
  assert.equal(outcomes[3].loc, 2)
  assert.equal(outcomes[3].maxLoc, 3)
})

test('复核 A 仅切换时禁止并列 Src 或 Electron 生产根别名', (t) => {
  const verdicts = []
  for (const alias of ['Src', 'Electron']) {
    const canonical = alias.toLowerCase()
    const repo = prRepo(t, {
      base: { 'electron/glue.ts': 'original\n' },
      head: MOVE,
      amendTree(origin, head) {
        const write = (args, input) => runGit(origin, args, input).trim()
        const tree = rows => write(['mktree', '-z'], rows.join('\0') + '\0')
        const blob = write(['hash-object', '-w', '--stdin'], 'other content\n')
        const extra = tree(['100644 blob ' + blob + '\tglue.ts'])
        const rows = runGit(origin, ['ls-tree', '-z', head]).split('\0').filter(Boolean)
        return tree([...rows, '040000 tree ' + extra + '\t' + alias])
      },
    })
    const names = runGit(repo.origin, ['ls-tree', '-z', '--name-only', repo.headSha]).split('\0')
    assert.ok(names.includes(canonical) && names.includes(alias))
    assert.equal(runGit(repo.origin, ['rev-parse', repo.baseSha + ':' + canonical]), runGit(repo.origin, ['rev-parse', repo.headSha + ':' + canonical]))
    assert.equal(runGit(repo.origin, ['show', repo.headSha + ':' + alias + '/glue.ts']), 'other content\n')
    verdicts.push(capacity(repo))
  }
  assert.deepEqual(verdicts.map(result => result.ok), [false, false], verdicts.map(r => r.line).join('\n'))
  assert.match(verdicts[0].line, /生产根.*Src.*别名/)
  assert.match(verdicts[1].line, /生产根.*Electron.*别名/)
})
