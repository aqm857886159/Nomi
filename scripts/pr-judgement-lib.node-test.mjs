import { makeTempDir } from './_test-temp.mjs'
// PR 正文判据（功能分类 → 测试路由 + 规则与门岗范围）的测试（R17：加规则必须先证明它会咬人）。
// 判据层喂假数据；另有真 git 仓库端到端（临时仓库里跑 check:pr-judgement CLI）。
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  checkProtectedScope,
  checkRouting,
  checkRoutingCard,
  checkRoutingEvidence,
  evaluatePrJudgement,
  evidenceLineVerdict,
  upgradePathVerdict,
  inferRoutes,
  isMissingTool,
  loadRoutingTable,
  paidSampleVerdict,
  parsePaidSampleLine,
  requiredEvidence,
  routingEnforced,
  processTieringEnforced,
  toolGaps,
} from './pr-judgement-lib.mjs'
import { addedLinesByFile, removedLinesByFile } from './lib/prChanges.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const table = loadRoutingTable()
const M = (p, status = 'M') => ({ path: p, status })

const exitCardBody = (line = '') => `## 设计卡
${line}
### 功能分类
- [x] 花钱
## 验收证据
- spend-walks：tests/ux/agent-spend-card.walk.mjs
- spend-paid-sample：run 987654
- spend-fault-injection：tests/ux/full-walk/playbooks/pb07-failure-kinds.walk.mjs
`
const judgeExitCard = (line, options = {}) => evaluatePrJudgement({
  body: exitCardBody(line),
  files: [M('electron/capabilityCore/generationSpendDecision.ts')],
  createdAt: '2026-11-04T16:00:00Z',
  table,
  ...options,
})
const validExitLine = '出口：scripts/prior-art-lib.mjs:162 · 修正输入后重新运行 · 确认重新发起入口'

for (const [name, line] of [
  ['缺行', ''],
  ['只有出口两字', '出口'],
  ['只有两段', '出口：scripts/prior-art-lib.mjs:162 · 重新运行'],
  ['第一段无出处', '出口：查过了 · 重新运行 · 确认入口'],
  ['第二段为空', '出口：scripts/prior-art-lib.mjs:162 ·  · 确认入口'],
  ['第三段为空', '出口：scripts/prior-art-lib.mjs:162 · 重新运行 · '],
  ['不涉及理由为空', '出口：不涉及：  '],
  ['四段', `${validExitLine} · 多一段`],
]) {
  test(`保护出口：四类 ${name} → 红并提示正确写法及人工责任`, () => {
    const result = judgeExitCard(line)
    assert.equal(result.blocked, true)
    assert.match(result.routing.lines.join('\n'), /出口：<出处> · <别人怎么让人继续> · <确认或改变了我们哪处>/)
    assert.match(result.routing.lines.join('\n'), /出口：不涉及：<理由>/)
    assert.match(result.routing.lines.join('\n'), /只认格式.*独立验收/)
  })
}

for (const line of [validExitLine, '出口：[出处](https://example.com/retry) · 取消后重来 · 确认取消入口', '出口：不涉及：本次只删除金额展示，没有新增、扩大或挪动挡人保护']) {
  test(`保护出口：${line} → 绿`, () => assert.equal(judgeExitCard(line).blocked, false))
}

test('保护出口：文件行出处允许无扩展名文件', () => {
  assert.equal(judgeExitCard('出口：Makefile:12 · 修正后重跑 · 确认重跑入口').blocked, false)
})

test('保护出口：列表标记后有空格的三段或不涉及行均接受，并提示可写在列表项里', () => {
  for (const prefix of ['- ', '* ', '+ ', '14. ', '14) ']) {
    assert.equal(judgeExitCard(`${prefix}${validExitLine}`).blocked, false, prefix)
    assert.equal(judgeExitCard(`${prefix}出口：不涉及：本次未新增挡人保护`).blocked, false, prefix)
    const plan = 'docs/plan/2026-11-05-example.md'
    assert.equal(judgeExitCard('', { body: exitCardBody(plan), readRaw: () => `## ★0 先查别人\n${prefix}${validExitLine}` }).blocked, false, `方案 ${prefix}`)
  }
  assert.match(judgeExitCard('').routing.lines.join('\n'), /可以写在列表项里/)
})

test('保护出口：无空格标记、行中间、表格单元格及引用块均不接受', () => {
  for (const line of [`-${validExitLine}`, `说明 ${validExitLine}`, `| ${validExitLine} |`, `> ${validExitLine}`]) {
    assert.equal(judgeExitCard(line).blocked, true, line)
  }
})

test('保护出口：四类之外不要求', () => {
  const result = judgeExitCard('', { files: [M('docs/example.md')], body: '## 设计卡\n其他改动' })
  assert.equal(result.inferred.fourClass, false)
  assert.equal(result.blocked, false)
})

test('保护出口：创建时间按生效瞬时点，不追溯旧 PR', () => {
  assert.equal(judgeExitCard('', { createdAt: '2026-11-04T15:59:59Z' }).blocked, false)
  assert.equal(judgeExitCard('', { createdAt: '2026-11-05T00:00:00+08:00' }).blocked, true)
  assert.equal(judgeExitCard('', { createdAt: '2026-11-04T16:00:00Z' }).blocked, true)
  assert.equal(judgeExitCard('', { createdAt: null }).blocked, true)
  assert.equal(judgeExitCard('', { createdAt: 'invalid' }).blocked, true)
})

test('保护出口：正文其他节或注释里的行不算设计卡回答', () => {
  assert.equal(judgeExitCard('', { body: `${exitCardBody()}\n## 备注\n${validExitLine}` }).blocked, true)
  assert.equal(judgeExitCard(`<!-- ${validExitLine} -->`).blocked, true)
})

test('保护出口：复用正文方案引用，只读方案的 ★0 节，正文有合格行时不读方案', () => {
  const plan = 'docs/plan/2026-11-05-example.md'
  const body = exitCardBody(`[方案](${plan})，再引用 ${plan}`)
  const read = []
  for (const heading of ['## ★0 先查别人（实查）', '## 先查别人（★0）', '### ★0 先查已有实现']) {
    const readRaw = (file) => { read.push(file); return `${heading}\n${validExitLine}\n## ★1 用户\n内容` }
    assert.equal(judgeExitCard('', { body, readRaw }).blocked, false)
  }
  assert.deepEqual(read, [plan, plan, plan], '同一正文重复引用只读一次')
  assert.equal(judgeExitCard('', { body, readRaw: () => `## ★0 先查别人\n没有回答\n## ★1 用户\n${validExitLine}` }).blocked, true)
  assert.equal(judgeExitCard('', { body, readRaw: () => null }).blocked, true)
  assert.equal(judgeExitCard('', { body, readRaw: () => { throw new Error('unreadable') } }).blocked, true)
  assert.equal(judgeExitCard('', { body: exitCardBody(`${validExitLine}\n${plan}`), readRaw: () => { assert.fail('正文合格不应读取方案') } }).blocked, false)
  let outsideRead = false
  assert.equal(judgeExitCard('', { body: exitCardBody('docs/plan/../../outside.md'), readRaw: () => { outsideRead = true; return null } }).blocked, true)
  assert.equal(outsideRead, false, '不可读取方案目录之外的路径')
})

test('路由表自身：每个类别有证据、证据 id 全局唯一、tool 只能是 exists / missing、missing 必须写出计划', () => {
  const ids = new Set()
  for (const [id, def] of Object.entries(table.categories)) {
    assert.ok(def.label && Array.isArray(def.evidence) && def.evidence.length > 0, `${id} 没有证据`)
    for (const item of def.evidence) {
      assert.ok(!ids.has(item.id), `证据 id 重复：${item.id}`)
      ids.add(item.id)
      assert.ok(item.tool === 'exists' || isMissingTool(item.tool), `${item.id} 的 tool 必须是 exists，或写计划接的工具加 (planned)（例：stagehand (planned)）`)
      assert.ok(item.toolRef && item.toolRef.length > 10, `${item.id} 必须写 toolRef（现有工具或计划接什么）`)
      if (isMissingTool(item.tool)) assert.match(item.toolRef, /计划/, `${item.id} 是 (planned)，toolRef 必须写「计划接什么」`)
    }
  }
  for (const rule of table.pathRules) for (const category of [].concat(rule.category)) assert.ok(table.categories[category], `pathRules 指向不存在的类别 ${category}`)
})

test('长跑按导出目录或原有文件名命中，排除相似目录和测试文件（#2193）', () => {
  for (const file of ['electron/export/ffmpegFiltergraph.ts', 'electron/export/exportJobManager.ts', 'electron/shared/contracts/exportTypes.ts']) {
    const route = inferRoutes([M(file)], '', table)
    assert.deepEqual(route.classes, ['长跑'], file)
    assert.deepEqual(route.categories.map(({ id }) => id), ['long-run', 'perf'], file)
  }
  for (const file of ['electron/shared/foo.ts', 'electron/exported/foo.ts', 'electron/export/ffmpegFiltergraph.test.ts']) {
    assert.equal(inferRoutes([M(file)], '', table).fourClass, false, file)
  }
})

test('路径推类别：四类沿用旧判定（花钱 / 长跑 / 可打断 / 新界面），并推出其余类别；测试 / 文档 / json 不推', () => {
  const classify = (files, added = '') => inferRoutes(files, added, table)
  assert.deepEqual(classify([M('electron/productionRun/productionRunService.ts')]).classes, ['长跑'])
  assert.ok(classify([M('electron/generation/spendLedger.ts')]).classes.includes('花钱'))
  assert.ok(classify([M('src/workbench/ai/cancelGeneration.ts')]).classes.includes('可打断'))
  assert.ok(classify([M('src/workbench/NewPanel.tsx', 'A')]).classes.includes('新界面'))
  assert.ok(classify([M('src/utils/format.ts')], '+const c = new AbortController()').classes.includes('可打断'))
  const ids = (files) => classify(files).categories.map((category) => category.id)
  assert.ok(ids([M('src/workbench/ai/lane/x.ts')]).includes('agent'))
  assert.ok(ids([M('src/workbench/generationCanvas/canvasStore.ts')]).includes('scale'))
  assert.ok(ids([M('electron/shared/storyboard/compile.ts')]).includes('gen-quality'))
  assert.ok(ids([M('electron/projectMigration.ts')]).includes('data-format'))
  // 改交互（改已有 tsx）推 ui，但不算四类
  const modifiedTsx = classify([M('src/workbench/Panel.tsx')])
  assert.deepEqual(modifiedTsx.categories.map((c) => c.id), ['ui', 'perf'], '改交互同时落进「新增功能 / 性能」类（perf-scenario 证据）')
  assert.equal(modifiedTsx.fourClass, false)
  // 多选：一个 PR 同时落在几类
  assert.ok(ids([M('src/workbench/generationCanvas/spendCard.tsx', 'A')]).length >= 3)
  assert.deepEqual(classify([M('docs/x.md'), M('src/a.test.ts'), M('electron/b.json')]).categories, [])
})

const CARD = (boxes) => `## 设计卡\n\n### 功能分类\n${boxes}\n`

test('设计卡「功能分类」：路径推出的必须都勾，勾的只能更多；缺这一节红', () => {
  const inferred = inferRoutes([M('src/workbench/generationCanvas/spendCard.tsx', 'A')], '', table)
  const need = inferred.categories.map((category) => category.id)
  assert.ok(need.includes('ui') && need.includes('spend') && need.includes('scale') && need.includes('perf'))
  assert.match(checkRoutingCard('## 设计卡\nx', inferred, table).lines.join('\n'), /缺 `## 功能分类`/)
  const partial = checkRoutingCard(CARD('- [x] 新界面 / 改交互\n- [ ] 花钱'), inferred, table)
  assert.equal(partial.ok, false)
  assert.match(partial.lines.join('\n'), /花钱/)
  assert.match(partial.lines.join('\n'), /大数据量/)
  const full = checkRoutingCard(CARD('- [x] 新界面 / 改交互\n- [x] 花钱\n- [x] 大数据量 / 画布 / 长列表\n- [x] 新增功能 / 性能\n- [x] Agent 行为'), inferred, table)
  assert.equal(full.ok, true)
  assert.ok(full.union.includes('agent'), '多勾的类别并进必交证据')
  // 推不出类别（纯文档改动）：不要求这一节
  assert.equal(checkRoutingCard('随便', inferRoutes([M('docs/x.md')], '', table), table).ok, true)
  // 没勾上的框（- [ ]）不算
  assert.equal(checkRoutingCard(CARD('- [ ] 花钱'), inferRoutes([M('electron/spendLedger.ts')], '', table), table).ok, false)
})

test('证据行判据：链接 / 路径 / 截图 / 运行号 / PR 号算；「未验证：原因」算；空话不算', () => {
  for (const line of ['- ui-mockup：https://example.com/x', '- ui-screens：tests/ux/shots/a.png', '- x：见 artifacts/run/report.md', '- x：run 123456', '- x：#1029', '- x：未验证：工具未建']) {
    assert.equal(evidenceLineVerdict(line).ok, true, line)
  }
  assert.equal(evidenceLineVerdict('- ui-mockup：跑过了').ok, false)
  assert.equal(evidenceLineVerdict('- ui-mockup：未验证：').ok, false)
  assert.equal(evidenceLineVerdict('- x：未验证：无').ok, false, '一个字的理由不算')
  for (const fake of ['- x：未验证：暂无', '- x：未验证：待补', '- x：未验证：罕见边角', '- x：未验证：TBD', '- x：未验证：--']) {
    assert.equal(evidenceLineVerdict(fake).ok, false, `空话/占位/边角借口不能放行：${fake}`)
  }
  const fakeToolGap = checkRoutingEvidence('## 验收证据\n- ui-mockup：未验证：工具未建\n- ui-click-census：未验证：工具未建\n- ui-capability-unavailable：docs/x.md\n- ui-ai-walk：未验证：工具未建\n- ui-screens：tests/ux/a.png\n- ui-task-scorecard：docs/x.md', ['ui'], table)
  assert.equal(fakeToolGap.ok, false, '工具已存在的 ui-mockup 谎报「工具未建」必须红')
  assert.match(fakeToolGap.lines.join('\n'), /工具已存在/)
})

test('验收证据：必交证据取并集；缺条目红；条目没证据红；未验证:工具未建 接受并列出缺口', () => {
  const req = requiredEvidence(['ui', 'spend'], table).map((item) => item.id)
  assert.deepEqual(req, ['ui-mockup', 'ui-click-census', 'ui-capability-unavailable', 'ui-ai-walk', 'ui-screens', 'ui-task-scorecard', 'spend-walks', 'spend-paid-sample', 'spend-fault-injection'])
  const none = checkRoutingEvidence('## 设计卡\nx', ['ui'], table)
  assert.equal(none.ok, false)
  assert.match(none.lines.join('\n'), /ui-mockup/)
  const bare = checkRoutingEvidence('## 验收证据\n- ui-mockup：跑过了\n', ['long-run'].concat([]), table)
  assert.equal(bare.ok, false, '要 run-e2e-chain，却没有这一项')
  const body = [
    '## 验收证据',
    '- ui-mockup：https://example.com/mockup',
    '- ui-click-census：未验证：工具未建',
    '- 按钮普查之外：无',
    '- ui-capability-unavailable：docs/plan/example-design-card.md',
    '- AI 用户走查：未验证：工具未建',
    '- ui-screens：tests/ux/shots/zh-CN.png、tests/ux/shots/en.png、tests/ux/shots/narrow.png',
    '- ui-task-scorecard：docs/evidence/2026-10-21-ux-scorecard/pr1264-rewrite.scorecard.md',
  ].join('\n')
  const ok = checkRoutingEvidence(body, ['ui'], table)
  assert.equal(ok.ok, true, ok.lines.join('\n'))
  assert.deepEqual(ok.gaps.map((gap) => gap.id), ['ui-click-census', 'ui-ai-walk'])
  assert.match(ok.lines.join('\n'), /缺工具：ui-click-census/)
  // 工具已有的证据写「未验证」也接受，但不进缺口
  const exists = checkRoutingEvidence('## 验收证据\n- ui-mockup：未验证：本次没有新界面\n- ui-click-census：未验证：工具未建\n- ui-capability-unavailable：未验证：本次没有要模型的动作\n- ui-ai-walk：未验证：工具未建\n- ui-screens：未验证：无窄窗\n- ui-task-scorecard：未验证：本次没有真人', ['ui'], table)
  assert.equal(exists.ok, true)
  assert.deepEqual(exists.gaps.map((gap) => gap.id), ['ui-click-census', 'ui-ai-walk'])
})

test('体验成绩单证据：新界面必交，生效日之前开的 PR 不要求，之后开的要求（since）', () => {
  const ids = (createdAt) => requiredEvidence(['ui'], table, createdAt).map((item) => item.id)
  assert.ok(ids('2026-10-21T00:00:00Z').every((id) => id !== 'ui-task-scorecard'))
  assert.ok(ids('2026-10-22T00:00:00Z').includes('ui-task-scorecard'))
  assert.ok(ids(null).includes('ui-task-scorecard'), '创建时间未知按已生效处理')
  const miss = checkRoutingEvidence('## 验收证据\n- ui-mockup：https://example.com/m\n', ['ui'], table)
  assert.match(miss.lines.join('\n'), /ui-task-scorecard/)
  assert.equal(table.categories.ui.evidence.find((item) => item.id === 'ui-task-scorecard').tool, 'exists')
})

test('真付费抽检严格判据（合并前扫描）：运行号 / 报告链接 / 协调豁免过；未验证、裸 PR 号、别名行、缺条目都红（#1203 就是写「未验证」被合进来的）', () => {
  for (const line of [
    '- spend-paid-sample：run 987654',
    '- spend-paid-sample：运行号 20261016',
    '- spend-paid-sample：https://github.com/o/r/actions/runs/12345',
    '- spend-paid-sample：报告 reports/G-paidkey.md',
    '- **spend-paid-sample**：D:/Nomi-coord-state/reports/H-paid-1203.md',
    '- spend-paid-sample：协调豁免：只改了文案，不碰供应商',
  ]) assert.equal(paidSampleVerdict(line).ok, true, line)
  assert.equal(paidSampleVerdict('- spend-paid-sample：协调豁免：只改了文案').waived, true)
  for (const line of [
    '- spend-paid-sample：未验证：待协调',
    '- spend-paid-sample：未验证：真付费还没跑 https://example.com/x',
    '- spend-paid-sample：#1203',
    '- spend-paid-sample：跑过了',
    '- spend-paid-sample：协调豁免：',
    '- spend-paid-sample：协调豁免：无',
    '- 真付费：https://example.com/report',
    '- paid：run 987654',
  ]) assert.equal(paidSampleVerdict(line).ok, false, line)

  const rest = '- spend-walks：tests/ux/agent-spend-card.walk.mjs\n- spend-fault-injection：tests/ux/full-walk/playbooks/pb07-failure-kinds.walk.mjs\n'
  const evidence = (paidLines) => `## 验收证据\n${rest}${paidLines}`
  const strict = (body) => checkRoutingEvidence(body, ['spend'], table, null, null, { paidStrict: true })
  const lenient = (body) => checkRoutingEvidence(body, ['spend'], table)

  // 现状（#1203 的写法）：宽口径放行，严格口径红
  const unverified = evidence('- spend-paid-sample：未验证：待协调真付费验收\n')
  assert.equal(lenient(unverified).ok, true, 'CI / 推送前的口径不变')
  const hit = strict(unverified)
  assert.equal(hit.ok, false)
  assert.match(hit.lines.join('\n'), /spend-paid-sample：花钱类 PR 不接受「未验证」/)
  // 缺条目：两种口径都红，严格口径多一句格式提示
  assert.equal(lenient(evidence('')).ok, false)
  assert.match(strict(evidence('')).lines.join('\n'), /spend-paid-sample：合并前扫描要求/)
  // 补上运行号 → 绿；协调豁免 → 绿且醒目打出理由
  assert.equal(strict(evidence('- spend-paid-sample：run 987654\n')).ok, true)
  const waived = strict(evidence('- spend-paid-sample：协调豁免：只改文案不碰供应商\n'))
  assert.equal(waived.ok, true)
  assert.match(waived.lines.join('\n'), /⚠ spend-paid-sample：协调豁免——只改文案不碰供应商/)
  // 别名行 / 别处提到 paid 的行不能顶替这一行
  assert.equal(strict(evidence('- 真付费：run 987654\n- ui-screens：paid https://example.com/x\n')).ok, false)
  // 裸 PR 号不算
  assert.equal(strict(evidence('- spend-paid-sample：#1203\n')).ok, false)
  // 不是花钱类（没有 spend 类别）时严格口径不要求这一行
  assert.equal(checkRoutingEvidence('## 验收证据\n', ['long-run'], table, null, null, { paidStrict: true }).lines.join('\n').includes('spend-paid-sample'), false)
})

test('整体：花钱类 PR 过 evaluatePrJudgement：paidStrict 才把「未验证」判红，CI / 推送前（不传）行为不变', () => {
  const files = [M('electron/capabilityCore/generationSpendDecision.ts')]
  const body = '## 设计卡\nx\n### 功能分类\n- [x] 花钱\n\n## 验收证据\n- spend-walks：tests/ux/agent-spend-card.walk.mjs\n- spend-paid-sample：未验证：待协调\n- spend-fault-injection：tests/ux/full-walk/playbooks/pb07-failure-kinds.walk.mjs\n'
  assert.equal(evaluatePrJudgement({ body, files, createdAt: '2026-10-16T00:00:00Z', table }).blocked, false)
  const strict = evaluatePrJudgement({ body, files, createdAt: '2026-10-16T00:00:00Z', table, paidStrict: true })
  assert.equal(strict.blocked, true)
  assert.match(strict.routing.lines.join('\n'), /不接受「未验证」/)
  // 补上运行号就过
  const fixed = body.replace('未验证：待协调', 'run 987654')
  assert.equal(evaluatePrJudgement({ body: fixed, files, createdAt: '2026-10-16T00:00:00Z', table, paidStrict: true }).blocked, false)
})

test('真付费抽检唯一解析器（CI 档与合并档同口径）：全部 5 种情形逐条核实', () => {
  const rest = '- spend-walks：tests/ux/agent-spend-card.walk.mjs\n- spend-fault-injection：tests/ux/full-walk/playbooks/pb07-failure-kinds.walk.mjs\n'
  const evidence = (paidLine) => `## 验收证据\n${rest}${paidLine}\n`
  const files = [M('electron/capabilityCore/generationSpendDecision.ts')]
  const prBody = (paidLine) => `## 设计卡\nx\n### 功能分类\n- [x] 花钱\n\n${evidence(paidLine)}`
  const ciEvidence = (paidLine) => checkRoutingEvidence(evidence(paidLine), ['spend'], table)
  const mergeEvidence = (paidLine) => checkRoutingEvidence(evidence(paidLine), ['spend'], table, null, null, { paidStrict: true })
  const ciJudge = (paidLine) => evaluatePrJudgement({ body: prBody(paidLine), files, createdAt: '2026-10-16T00:00:00Z', table })
  const mergeJudge = (paidLine) => evaluatePrJudgement({ body: prBody(paidLine), files, createdAt: '2026-10-16T00:00:00Z', table, paidStrict: true })

  // 1) 只有纯文字协调豁免（无链接 / 路径）：CI 绿、合并绿、合并打 ⚠ 提示；加粗与正文含「未验证」字样仍判 waiver；1-2 字加尾随空格不得绕过 ≥3 字校验
  for (const [waiverLine, expectedReason] of [
    ['- spend-paid-sample：协调豁免：只改文案不碰供应商', '只改文案不碰供应商'],
    ['- spend-paid-sample：**协调豁免**：只改文案不碰供应商', '只改文案不碰供应商'],
    ['- spend-paid-sample：协调豁免：未验证，本次仅改文案', '未验证，本次仅改文案'],
  ]) {
    assert.deepEqual(parsePaidSampleLine(waiverLine), { kind: 'waiver', reason: expectedReason }, waiverLine)
    assert.equal(paidSampleVerdict(waiverLine, { allowUnverified: true }).ok, true, waiverLine)
    assert.equal(paidSampleVerdict(waiverLine, { allowUnverified: false }).ok, true, waiverLine)
    assert.equal(paidSampleVerdict(waiverLine).waived, true, waiverLine)
    assert.equal(ciEvidence(waiverLine).ok, true, `checkRoutingEvidence CI 档应接受纯文字协调豁免：${waiverLine}`)
    const mergeWaived = mergeEvidence(waiverLine)
    assert.equal(mergeWaived.ok, true, `checkRoutingEvidence 合并档应接受纯文字协调豁免：${waiverLine}`)
    assert.match(mergeWaived.lines.join('\n'), new RegExp(`⚠ spend-paid-sample：协调豁免——${expectedReason}`))
    assert.equal(ciJudge(waiverLine).blocked, false, `evaluatePrJudgement CI 档应接受纯文字协调豁免：${waiverLine}`)
    const mergeJudgeWaived = mergeJudge(waiverLine)
    assert.equal(mergeJudgeWaived.blocked, false, waiverLine)
    assert.match(mergeJudgeWaived.routing.lines.join('\n'), new RegExp(`⚠ spend-paid-sample：协调豁免——${expectedReason}`))
  }
  for (const shortWaiver of ['- spend-paid-sample：协调豁免：无  ', '- spend-paid-sample：协调豁免：两个 ']) {
    assert.equal(parsePaidSampleLine(shortWaiver).kind, 'invalid', shortWaiver)
    assert.equal(paidSampleVerdict(shortWaiver, { allowUnverified: true }).ok, false, shortWaiver)
    assert.equal(paidSampleVerdict(shortWaiver, { allowUnverified: false }).ok, false, shortWaiver)
    assert.equal(ciEvidence(shortWaiver).ok, false, shortWaiver)
    assert.equal(mergeEvidence(shortWaiver).ok, false, shortWaiver)
    assert.equal(ciJudge(shortWaiver).blocked, true, shortWaiver)
    assert.equal(mergeJudge(shortWaiver).blocked, true, shortWaiver)
  }

  // 2) 「未验证：<原因>」：CI 绿（且计数未验证正确）、合并红；未验证后附链接或「协调豁免：」字样仍判 unverified 而不是 proof/waiver；缺原因或 1 字原因两档都红
  for (const unverifiedLine of [
    '- spend-paid-sample：未验证：待协调真付费',
    '- spend-paid-sample：未验证：真付费还没跑 https://example.com/x',
    '- spend-paid-sample：未验证：待申请协调豁免：还没跑',
  ]) {
    assert.equal(parsePaidSampleLine(unverifiedLine).kind, 'unverified', unverifiedLine)
    assert.equal(paidSampleVerdict(unverifiedLine, { allowUnverified: true }).ok, true, unverifiedLine)
    assert.equal(paidSampleVerdict(unverifiedLine, { allowUnverified: true }).unverified, true, unverifiedLine)
    assert.equal(paidSampleVerdict(unverifiedLine, { allowUnverified: false }).ok, false, unverifiedLine)
    const ciRes = ciEvidence(unverifiedLine)
    assert.equal(ciRes.ok, true, unverifiedLine)
    assert.match(ciRes.lines.join('\n'), /实证 2，未验证 1/, unverifiedLine)
    assert.equal(mergeEvidence(unverifiedLine).ok, false, unverifiedLine)
    assert.equal(ciJudge(unverifiedLine).blocked, false, unverifiedLine)
    assert.equal(mergeJudge(unverifiedLine).blocked, true, unverifiedLine)
  }
  for (const badUnverified of ['- spend-paid-sample：未验证：', '- spend-paid-sample：未验证：无']) {
    assert.equal(parsePaidSampleLine(badUnverified).kind, 'unverified-incomplete', badUnverified)
    assert.equal(paidSampleVerdict(badUnverified, { allowUnverified: true }).ok, false, badUnverified)
    assert.equal(paidSampleVerdict(badUnverified, { allowUnverified: false }).ok, false, badUnverified)
    assert.equal(ciEvidence(badUnverified).ok, false, badUnverified)
    assert.equal(mergeEvidence(badUnverified).ok, false, badUnverified)
    assert.equal(ciJudge(badUnverified).blocked, true, badUnverified)
    assert.equal(mergeJudge(badUnverified).blocked, true, badUnverified)
  }

  // 3) 只有裸 PR 号：两档都红
  const barePrLine = '- spend-paid-sample：#1203'
  assert.equal(parsePaidSampleLine(barePrLine).kind, 'invalid')
  assert.equal(paidSampleVerdict(barePrLine, { allowUnverified: true }).ok, false)
  assert.equal(paidSampleVerdict(barePrLine, { allowUnverified: false }).ok, false)
  assert.equal(ciEvidence(barePrLine).ok, false, 'checkRoutingEvidence CI 档应拒裸 PR 号')
  assert.equal(mergeEvidence(barePrLine).ok, false, 'checkRoutingEvidence 合并档应拒裸 PR 号')
  assert.equal(ciJudge(barePrLine).blocked, true, 'evaluatePrJudgement CI 档应拒裸 PR 号')
  assert.equal(mergeJudge(barePrLine).blocked, true, 'evaluatePrJudgement 合并档应拒裸 PR 号')

  // 4) 真运行链接 / 运行号 / 报告路径：两档都绿
  for (const proofLine of [
    '- spend-paid-sample：https://github.com/o/r/actions/runs/12345',
    '- spend-paid-sample：run 987654',
    '- spend-paid-sample：报告 reports/G-paidkey.md',
  ]) {
    assert.equal(parsePaidSampleLine(proofLine).kind, 'proof', proofLine)
    assert.equal(paidSampleVerdict(proofLine, { allowUnverified: true }).ok, true, proofLine)
    assert.equal(paidSampleVerdict(proofLine, { allowUnverified: false }).ok, true, proofLine)
    assert.equal(ciEvidence(proofLine).ok, true, proofLine)
    assert.equal(mergeEvidence(proofLine).ok, true, proofLine)
    assert.equal(ciJudge(proofLine).blocked, false, proofLine)
    assert.equal(mergeJudge(proofLine).blocked, false, proofLine)
  }

  // 5) 不以 spend-paid-sample：开头的别名行：两档都不认
  for (const aliasLine of ['- 真付费：run 987654', '- paid：https://example.com/report']) {
    assert.equal(parsePaidSampleLine(aliasLine).kind, 'not-paid-sample-line', aliasLine)
    assert.equal(paidSampleVerdict(aliasLine, { allowUnverified: true }).ok, false, aliasLine)
    assert.equal(paidSampleVerdict(aliasLine, { allowUnverified: false }).ok, false, aliasLine)
    assert.equal(ciEvidence(aliasLine).ok, false, aliasLine)
    assert.equal(mergeEvidence(aliasLine).ok, false, aliasLine)
    assert.equal(ciJudge(aliasLine).blocked, true, aliasLine)
    assert.equal(mergeJudge(aliasLine).blocked, true, aliasLine)
  }
})

test('类级防复发：路由表全部证据项在 paidStrict false / true 下除 spend-paid-sample 的未验证外完全一致', () => {
  const createdAt = '2026-10-25T00:00:00Z'
  const validLineFor = (id) => {
    if (id === 'perf-scenario') return '- perf-scenario：不适用：本次类级测试不涉及性能热路径'
    if (id === 'upgrade-path') return '- upgrade-path：tests/fixtures/old-user-data/catalogs 跑过'
    if (id === 'spend-paid-sample') return '- spend-paid-sample：run 987654'
    return `- ${id}：https://example.com/evidence/${id}`
  }

  for (const [categoryId, def] of Object.entries(table.categories)) {
    const items = def.evidence ?? []
    for (const item of items) {
      const others = items.filter((other) => other.id !== item.id).map((other) => validLineFor(other.id))
      if (item.id === 'spend-paid-sample') {
        // spend-paid-sample 两档共享同一格式口径，仅「未验证：<原因>」按档位区分
        const runBoth = (line) => {
          const body = `## 验收证据\n${[...others, line].join('\n')}\n`
          return {
            ci: checkRoutingEvidence(body, [categoryId], table, createdAt, null, { paidStrict: false }),
            merge: checkRoutingEvidence(body, [categoryId], table, createdAt, null, { paidStrict: true }),
          }
        }
        const waived = runBoth('- spend-paid-sample：协调豁免：只改文案不碰供应商')
        assert.equal(waived.ci.ok, true)
        assert.equal(waived.merge.ok, true)
        const barePr = runBoth('- spend-paid-sample：#1203')
        assert.equal(barePr.ci.ok, false)
        assert.equal(barePr.merge.ok, false)
        const link = runBoth('- spend-paid-sample：https://github.com/o/r/actions/runs/12345')
        assert.equal(link.ci.ok, true)
        assert.equal(link.merge.ok, true)
        const unverified = runBoth('- spend-paid-sample：未验证：待协调真付费')
        assert.equal(unverified.ci.ok, true)
        assert.equal(unverified.merge.ok, false)
        continue
      }

      // 其余所有证据项在 paidStrict: false 与 paidStrict: true 下结果完全一致
      const samples = [
        validLineFor(item.id),
        `- ${item.id}：未验证：类级测试占位原因`,
        `- ${item.id}：#1203`,
        '',
      ]
      for (const sample of samples) {
        const body = `## 验收证据\n${[...others, ...(sample ? [sample] : [])].join('\n')}\n`
        const ci = checkRoutingEvidence(body, [categoryId], table, createdAt, null, { paidStrict: false })
        const merge = checkRoutingEvidence(body, [categoryId], table, createdAt, null, { paidStrict: true })
        assert.deepEqual(merge, ci, `${categoryId}/${item.id} 在 sample="${sample}" 下两档结果应完全一致`)
      }
    }
  }
})

test('整体：路径推出的类别没勾 → 红；勾全且证据齐 → 绿；规则生效日之前开的 PR 路由只警告', () => {
  const files = [M('electron/spendLedger.ts')]
  const bad = checkRouting('## 设计卡\nx', inferRoutes(files, '', table), table)
  assert.equal(bad.ok, false)
  const good = '## 设计卡\n### 功能分类\n- [x] 花钱\n\n## 验收证据\n- spend-walks：tests/ux/agent-spend-card.walk.mjs\n- spend-paid-sample：run 987654\n- spend-fault-injection：tests/ux/full-walk/playbooks/pb07-failure-kinds.walk.mjs\n'
  assert.equal(checkRouting(good, inferRoutes(files, '', table), table).ok, true)
  const after = evaluatePrJudgement({ body: '## 设计卡\nx', files, createdAt: '2026-10-08T00:00:00Z', table })
  assert.equal(after.blocked, true)
  assert.equal(after.routing.blocking, true)
  const before = evaluatePrJudgement({ body: '## 设计卡\nx', files, createdAt: '2026-10-05T00:00:00Z', table })
  assert.equal(before.blocked, false, '旧 PR 只警告')
  assert.match(before.routing.lines.join('\n'), /⚠/)
  assert.doesNotMatch(before.routing.lines.join('\n'), /✖/)
  assert.equal(routingEnforced(null, table), true, '创建时间未知按已生效处理（fail-closed）')
})

test('流程档位生效日按带时区 ISO 瞬时点核实：跨日边界按 +08:00 比较', () => {
  assert.equal(processTieringEnforced('2026-10-27T15:59:59Z'), false, '台北 10-27 23:59:59 仍是旧规')
  assert.equal(processTieringEnforced('2026-10-27T16:00:00Z'), true, '台北 10-28 00:00:00 进入新规')
  assert.equal(processTieringEnforced('2026-10-27T21:26:05Z'), true)
})

test('规则与门岗改动范围：移到判据库后行为不变；旧 PR 也不吃路由宽限（#1032 型回退）', () => {
  const protectedFile = M('scripts/check-self-written.mjs')
  assert.equal(checkProtectedScope('随便', [protectedFile]).ok, false)
  assert.equal(checkProtectedScope('## 碰到的规则与门岗\n- scripts/check-self-written.mjs：加固', [protectedFile]).ok, true)
  assert.equal(checkProtectedScope('随便', [M('docs/engineering/test-routing.json')]).ok, false, '路由表本身受保护')
  assert.equal(checkProtectedScope('随便', [M('scripts/pr-judgement-lib.mjs')]).ok, false, '判据库受保护')
  assert.equal(checkProtectedScope('随便', [M('scripts/check-pr-judgement.mjs')]).ok, false, '新门岗受保护')
  assert.equal(checkProtectedScope('## 碰到的规则与门岗\n- scripts/check-x.mjs：删除：已被替换', [{ path: 'scripts/check-x.mjs', status: 'D' }]).ok, true)
  assert.equal(checkProtectedScope('## 碰到的规则与门岗\n- scripts/check-x.mjs', [{ path: 'scripts/check-x.mjs', status: 'D' }]).ok, false)
  assert.equal(checkProtectedScope('x', [], { ledgerRemovedIds: ['LAW12-a'] }).ok, false)
  // 概念登记拆成目录（一个概念一个文件）：保护单位仍是这本登记——点名目录或具体文件都算；删掉一个概念文件照旧要写「删除：理由」
  const concept = { path: 'docs/engineering/concept-owners/catalog.vendor-landing.json', status: 'A' }
  assert.equal(checkProtectedScope('随便', [concept]).ok, false, '概念登记的文件受保护')
  assert.equal(checkProtectedScope('## 碰到的规则与门岗\n- docs/engineering/concept-owners/：登记新概念', [concept]).ok, true)
  assert.equal(checkProtectedScope('## 碰到的规则与门岗\n- docs/engineering/concept-owners/catalog.vendor-landing.json：新概念', [concept]).ok, true)
  assert.equal(checkProtectedScope('## 碰到的规则与门岗\n- docs/engineering/concept-owners/：改登记', [{ ...concept, status: 'D' }]).ok, false)
  assert.equal(checkProtectedScope('## 碰到的规则与门岗\n- docs/engineering/concept-owners/：删除：概念并进别处', [{ ...concept, status: 'D' }]).ok, true)
  assert.equal(checkProtectedScope('## 碰到的规则与门岗\n- docs/engineering/：改了', [concept]).ok, false, '只写上一级目录不算点名')
  const old = evaluatePrJudgement({ body: '随便', files: [protectedFile], createdAt: '2026-09-01T00:00:00Z', table })
  assert.equal(old.blocked, true)
})

test('体检：路由表里的缺工具清单（tool: missing 的证据 + 层级缺口）', () => {
  const ids = toolGaps(table).map((gap) => gap.id)
  for (const expected of ['ui-click-census', 'ui-ai-walk', 'gen-eval-set', 'layer-health']) assert.ok(ids.includes(expected), expected)
  const run = spawnSync(process.execPath, [path.join(here, 'check-pr-judgement.mjs'), '--gaps'], { encoding: 'utf8' })
  assert.equal(run.status, 0)
  assert.match(run.stdout, /工具缺口/)
  assert.match(run.stdout, /ui-click-census/)
  assert.ok(!ids.includes('perf-real-scale'), 'perf-real-scale 的工具（perf:scenarios）已建')
})

// 推送前 / CI 与合并前扫描同一口径后（2026-10-08），端到端正文里也要有设计卡 ★ 格（四类 9 格）与独立验收
const CARD_LINES = [
  '| ★1 用户怎么用 | 谁在什么时刻 | 创作者批量生成时先看到总价以便决定要不要继续 | 人工 |',
  '| ★2 谁说了算 | 状态归谁 | 生成批次归主进程的生产队列 owner | door-map |',
  '| ★3 一致与复用 | 同类别处 | 复用现有花钱卡，没有第二份定义 | git grep |',
  '| ★4 全状态 | 每个状态 | 空 加载 成功 失败 取消中 各一句话 | 截图 |',
  '| 5 中途表 | 打断 | 关窗时不扣费，回执在账本里留痕 | 脚本 |',
  '| 6 外部数据与失败 | 外部来源 | 供应商返回异常时提示重试，不甩锅给 key | 文档 |',
  '| 7 性能预算 | 规模 | 不适用：本改动不碰渲染热路径 | 人工 |',
  '| 8 真实条件 | 条件 | Windows 英文界面最小窗口已跑 | 截图 |',
  '| ★9 验收与回滚 | 验收 | 另一条线跑核心冒烟，回滚 revert 本提交 | 命令 |',
]
const ACCEPTANCE_LINES = ['## 独立验收', '报告：https://example.com/report 验收线：线 B', '实现线：线 A']

function git(cwd, ...args) {
  const run = spawnSync('git', args, { cwd, encoding: 'utf8' })
  assert.equal(run.status, 0, `git ${args.join(' ')}: ${run.stderr}`)
  return run.stdout
}

test('端到端：临时 git 仓库里跑 CI 脚本——没勾分类 / 缺证据 / 没点名受保护文件 → 红；补齐 → 绿；非 PR 环境跳过', (t) => {
  const root = makeTempDir('pr-judgement-')
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const write = (rel, content) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
    fs.writeFileSync(path.join(root, rel), content)
  }
  git(root, 'init', '-q'); git(root, 'config', 'user.email', 't@t'); git(root, 'config', 'user.name', 't'); git(root, 'config', 'commit.gpgsign', 'false')
  // 政策表取 base 版本（G-perfreg）：fixture 的 base 带上真实路由表
  fs.mkdirSync(path.join(root, 'docs/engineering'), { recursive: true }); fs.copyFileSync(path.join(here, '..', 'docs/engineering/test-routing.json'), path.join(root, 'docs/engineering/test-routing.json'))
  write('docs/engineering/generated-allowlist.json', '[]')
  write('docs/engineering/self-written.json', '{"entries":[]}')
  write('electron/spendLedger.ts', 'export const v = 0\n')
  write('scripts/check-x.mjs', 'export const x = 0\n')
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'base')
  const base = git(root, 'rev-parse', 'HEAD').trim()
  write('electron/spendLedger.ts', 'export const v = 1\n')
  write('scripts/check-x.mjs', 'export const x = 1\n')
  git(root, 'commit', '-qam', 'change spend and a gate')
  const run = (body, env = {}) => spawnSync(process.execPath, [path.join(here, 'check-pr-judgement.mjs')], {
    encoding: 'utf8',
    env: { ...process.env, PR_JUDGEMENT_REPO_ROOT: root, PR_JUDGEMENT_BASE_REF: base, PR_JUDGEMENT_CREATED_AT: '2026-10-08T00:00:00Z', NOMI_PR_BODY: body, GITHUB_EVENT_NAME: '', ...env },
  })
  const red = run('## 设计卡\nx')
  assert.equal(red.status, 1, red.stdout + red.stderr)
  assert.match(red.stdout, /功能分类/)
  assert.match(red.stdout, /scripts\/check-x\.mjs/)
  const full = [
    '## 设计卡', ...CARD_LINES, '### 功能分类', '- [x] 花钱', ...ACCEPTANCE_LINES,
    '## 验收证据', '- spend-walks：tests/ux/agent-spend-card.walk.mjs', '- spend-paid-sample：run 987654', '- spend-fault-injection：tests/ux/full-walk/playbooks/pb07-failure-kinds.walk.mjs',
    '## 碰到的规则与门岗', '- scripts/check-x.mjs：改了判据',
  ].join('\n')
  const title = { NOMI_PR_TITLE: 'fix(spend): 修正账本' }
  const noOwner = run(full, title)
  assert.equal(noOwner.status, 1, noOwner.stdout + noOwner.stderr)
  assert.match(noOwner.stdout, /✖ .*归谁/)
  const withOwner = run(`${full}\n归谁：唯一主人（electron/spendLedger.ts）`, title)
  assert.equal(withOwner.status, 0, withOwner.stdout + withOwner.stderr)
  assert.match(withOwner.stdout, /✅ 归谁/)
  const green = run(full)
  assert.equal(green.status, 0, green.stdout + green.stderr)
  assert.match(green.stdout, /通过/)
  // 缺证据条目：红
  const noEvidence = run(full.replace('- spend-fault-injection：tests/ux/full-walk/playbooks/pb07-failure-kinds.walk.mjs', ''))
  assert.equal(noEvidence.status, 1)
  assert.match(noEvidence.stdout, /spend-fault-injection/)
  // pull_request 事件里取不到正文 = 红（fail-closed）
  const noBody = spawnSync(process.execPath, [path.join(here, 'check-pr-judgement.mjs')], {
    encoding: 'utf8', env: { ...process.env, PR_JUDGEMENT_REPO_ROOT: root, NOMI_PR_BODY: undefined, GITHUB_EVENT_NAME: 'pull_request', NOMI_PR_NUMBER: '999999999', PATH: '' },
  })
  assert.notEqual(noBody.status, 0)
  write('docs/evidence/geometry.json', '++probe\n'.repeat(1002))
  git(root, 'add', 'docs/evidence/geometry.json')
  git(root, 'commit', '-qm', 'capture a large probe')
  for (const stage of ['push', 'merge']) {
    const oversized = run(full, { NOMI_PR_JUDGEMENT_STAGE: stage })
    assert.equal(oversized.status, 1)
    assert.match(oversized.stdout, /geometry\.json 新增 1002 行/)
  }
})

test('推送前判据：本机 color.ui / diff.noprefix / diff.mnemonicPrefix 配置不改变 AbortController 的可打断命中', (t) => {
  const root = makeTempDir('pr-judgement-diff-config-')
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const write = (rel, content) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
    fs.writeFileSync(path.join(root, rel), content)
  }
  git(root, 'init', '-q'); git(root, 'config', 'user.email', 't@t'); git(root, 'config', 'user.name', 't'); git(root, 'config', 'commit.gpgsign', 'false')
  fs.mkdirSync(path.join(root, 'docs/engineering'), { recursive: true })
  fs.copyFileSync(path.join(here, '..', 'docs/engineering/test-routing.json'), path.join(root, 'docs/engineering/test-routing.json'))
  write('docs/engineering/generated-allowlist.json', '[]')
  write('docs/engineering/self-written.json', '{"entries":[]}')
  write('src/workbench/ai/stream.ts', 'export const stream = 1\n')
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'base')
  const base = git(root, 'rev-parse', 'HEAD').trim()
  write('src/workbench/ai/stream.ts', 'export const stream = 1\nexport const controller = new AbortController()\n')
  git(root, 'commit', '-qam', 'add cancellation')
  const run = () => spawnSync(process.execPath, [path.join(here, 'check-pr-judgement.mjs')], {
    encoding: 'utf8',
    env: { ...process.env, PR_JUDGEMENT_REPO_ROOT: root, PR_JUDGEMENT_BASE_REF: base, PR_JUDGEMENT_CREATED_AT: '2026-10-24T00:00:00Z', NOMI_PR_BODY: '## 设计卡\nx', GITHUB_EVENT_NAME: '' },
  })
  const clean = run()
  assert.match(clean.stdout, /四类：命中（[^）]*可打断/)
  for (const [key, value] of [['color.ui', 'always'], ['diff.noprefix', 'true'], ['diff.mnemonicPrefix', 'true']]) git(root, 'config', key, value)
  const configured = run()
  assert.match(configured.stdout, /四类：命中（[^）]*可打断/)
  assert.equal(configured.stdout, clean.stdout, '推送前判据输出不能受本机 git diff 配置影响')
  assert.equal(configured.stderr, clean.stderr)
})

test('端到端：逃逸账本一条一个文件——条目文件被删（base 有、HEAD 没有）→ 红并点名 id；只新增 / 改状态 → 不报删除', (t) => {
  const root = makeTempDir('pr-judgement-ledger-')
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const dir = path.join(root, 'tests/ux/full-walk/escapeLedger')
  fs.mkdirSync(dir, { recursive: true })
  const put = (name, value) => fs.writeFileSync(path.join(dir, name), `${JSON.stringify(value, null, 2)}\n`)
  git(root, 'init', '-q'); git(root, 'config', 'user.email', 't@t'); git(root, 'config', 'user.name', 't'); git(root, 'config', 'commit.gpgsign', 'false')
  // 政策表取 base 版本（G-perfreg）：fixture 的 base 带上真实路由表
  fs.mkdirSync(path.join(root, 'docs/engineering'), { recursive: true }); fs.copyFileSync(path.join(here, '..', 'docs/engineering/test-routing.json'), path.join(root, 'docs/engineering/test-routing.json'))
  fs.writeFileSync(path.join(root, 'docs/engineering/generated-allowlist.json'), '[]')
  fs.writeFileSync(path.join(root, 'docs/engineering/self-written.json'), '{"entries":[]}')
  put('_meta.json', { $schemaVersion: 1 })
  put('LAW12-a.json', { id: 'LAW12-a', status: 'candidate' })
  put('LAW12-b.json', { id: 'LAW12-b', status: 'candidate' })
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'base')
  const base = git(root, 'rev-parse', 'HEAD').trim()
  const run = () => spawnSync(process.execPath, [path.join(here, 'check-pr-judgement.mjs')], {
    encoding: 'utf8',
    env: { ...process.env, PR_JUDGEMENT_REPO_ROOT: root, PR_JUDGEMENT_BASE_REF: base, PR_JUDGEMENT_CREATED_AT: '2026-10-08T00:00:00Z', NOMI_PR_BODY: ['## 设计卡', ...CARD_LINES, '## 为什么', '加一条逃逸'].join('\n'), GITHUB_EVENT_NAME: '' },
  })
  put('LAW12-a.json', { id: 'LAW12-a', status: 'reviewed' })
  put('LAW12-c.json', { id: 'LAW12-c', status: 'candidate' })
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'add c, review a')
  const added = run()
  assert.equal(added.status, 0, added.stdout + added.stderr)
  assert.doesNotMatch(added.stdout + added.stderr, /条目被删掉/)

  fs.rmSync(path.join(dir, 'LAW12-b.json'))
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'drop b')
  const dropped = run()
  assert.equal(dropped.status, 1, dropped.stdout + dropped.stderr)
  assert.match(dropped.stdout, /逃逸账本里有条目被删掉：LAW12-b（/)
})

test('端到端：真实 committed reviewed 逃逸只准首次 push 警告；CI/merge、缺证据与错绑合同仍红', (t) => {
  const root = makeTempDir('pr-judgement-reviewed-')
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const write = (rel, value) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
    fs.writeFileSync(path.join(root, rel), typeof value === 'string' ? value : JSON.stringify(value))
  }
  git(root, 'init', '-q'); git(root, 'config', 'user.email', 't@t'); git(root, 'config', 'user.name', 't'); git(root, 'config', 'commit.gpgsign', 'false')
  write('README.md', 'base')
  // 政策表取 base 版本（G-perfreg）：fixture 的 base 带上真实路由表
  write('docs/engineering/test-routing.json', fs.readFileSync(path.join(here, '..', 'docs/engineering/test-routing.json'), 'utf8'))
  write('docs/engineering/generated-allowlist.json', '[]')
  write('docs/engineering/self-written.json', '{"entries":[]}')
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'base')
  const base = git(root, 'rev-parse', 'HEAD').trim()
  const contractFile = 'docs/fixes/2026-10-12-fixture.root-cause.json'
  const checkFile = 'tests/ux/fixture.walk.mjs'
  const ledgerFile = 'tests/ux/full-walk/escapeLedger/FB-fixture.json'
  const contract = { detected_by: 'user', prevention: { kind: 'centralized-boundary' }, class_regression_tests: [checkFile] }
  const entry = { id: 'FB-fixture', status: 'reviewed', manualReview: 'reviewed', rootCauseContract: contractFile,
    classCheck: { kind: 'matrix', file: checkFile }, evidence: ['real task receipt'], completionCommits: [base] }
  write(contractFile, contract)
  write(checkFile, 'const matrix = []; for (const row of matrix) verify(row)')
  const body = ['## 设计卡', ...CARD_LINES].join('\n')
  const run = (env = {}) => spawnSync(process.execPath, [path.join(here, 'check-pr-judgement.mjs')], {
    encoding: 'utf8', env: { ...process.env, PR_JUDGEMENT_REPO_ROOT: root, PR_JUDGEMENT_BASE_REF: base,
      PR_JUDGEMENT_CREATED_AT: '2026-10-12T00:00:00Z', NOMI_PR_BODY: body, NOMI_PR_JUDGEMENT_STAGE: 'push',
      GITHUB_EVENT_NAME: '', CI: '', ...env },
  })
  const commitEntry = (value) => { write(ledgerFile, value); git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'review evidence') }
  commitEntry(entry)
  const push = run()
  assert.equal(push.status, 0, push.stdout + push.stderr)
  assert.match(push.stdout, /⚠.*reviewed/)
  assert.equal(JSON.parse(git(root, 'show', `HEAD:${ledgerFile}`)).status, 'reviewed', 'admission never fabricates fixed')
  for (const env of [{ NOMI_PR_JUDGEMENT_STAGE: 'merge' }, { CI: 'true' }]) {
    assert.equal(run(env).status, 1, 'merge/CI must retain settlement requirement')
  }
  const unrelatedCommit = git(root, 'commit-tree', 'HEAD^{tree}', '-m', 'unrelated root commit').trim()
  for (const invalid of [
    { ...entry, id: 'FB-other' }, { ...entry, status: 'candidate' }, { ...entry, manualReview: 'pending' }, { ...entry, evidence: [] },
    { ...entry, completionCommits: [] }, { ...entry, completionCommits: ['f'.repeat(40)] },
    { ...entry, completionCommits: [unrelatedCommit] },
    { ...entry, classCheck: { kind: 'matrix', file: 'tests/ux/missing.walk.mjs' } },
    { ...entry, rootCauseContract: 'docs/fixes/2026-10-12-other.root-cause.json' },
  ]) { commitEntry(invalid); assert.equal(run().status, 1, `invalid preparation admitted: ${JSON.stringify(invalid)}`) }
  commitEntry(entry)
  write(checkFile, 'verifyOneExample()'); git(root, 'commit', '-qam', 'not a class check')
  assert.equal(run().status, 1, 'existence alone is insufficient: check must be class-level')
})

test('exclude：设计实验室（src/devlab）的 tsx 不算「改交互」；真界面照算', () => {
  assert.deepEqual(inferRoutes([M('src/devlab/designLab/Kit.tsx')], '', table).categories, [])
  assert.deepEqual(inferRoutes([M('src/workbench/Panel.tsx')], '', table).categories.map((c) => c.id), ['ui', 'perf'])
})

test('可打断：AbortController 只在非测试文件的新增行里认；只出现在测试里不算四类（#1038 误判）', () => {
  const diff = [
    'diff --git a/electron/foo.test.ts b/electron/foo.test.ts',
    '--- a/electron/foo.test.ts', '+++ b/electron/foo.test.ts', '@@ -0,0 +1 @@',
    '+const signal = new AbortController().signal',
    'diff --git a/tests/ux/loop.walk.mjs b/tests/ux/loop.walk.mjs',
    '--- a/tests/ux/loop.walk.mjs', '+++ b/tests/ux/loop.walk.mjs', '@@ -0,0 +1 @@',
    '+const c = new AbortController()',
    'diff --git a/src/utils/format.ts b/src/utils/format.ts',
    '--- a/src/utils/format.ts', '+++ b/src/utils/format.ts', '@@ -0,0 +1 @@',
    '+export const f = 1',
  ].join('\n')
  const byFile = addedLinesByFile(diff)
  assert.match(byFile.get('electron/foo.test.ts'), /AbortController/)
  const files = [M('electron/foo.test.ts'), M('tests/ux/loop.walk.mjs'), M('src/utils/format.ts')].map((file) => ({ ...file, added: byFile.get(file.path) ?? '' }))
  const onlyTests = inferRoutes(files, '', table)
  assert.equal(onlyTests.fourClass, false)
  assert.ok(!onlyTests.classes.includes('可打断'))
  // 生产文件里新增 → 照样算
  const prod = [...files, { ...M('src/workbench/ai/stream.ts'), added: '+const c = new AbortController()' }]
  assert.ok(inferRoutes(prod, '', table).classes.includes('可打断'))
  // 经整体判据入口（merge-preflight / CI 走的路径）同样不算
  const judged = evaluatePrJudgement({ body: '随便', files: [M('electron/foo.test.ts'), M('src/utils/format.ts')], addedByFile: byFile, createdAt: '2026-10-08T00:00:00Z', table })
  assert.equal(judged.inferred.fourClass, false)
  // 旧用法（没有逐文件新增行、只给整段文本）保持不变
  assert.ok(inferRoutes([M('src/utils/format.ts')], '+const c = new AbortController()', table).classes.includes('可打断'))
})

test('删除行和新增行是同一份 diff 解析的两侧：文件头的 ---/+++ 不进任何一侧', () => {
  const diff = [
    'diff --git a/electron/catalog/a.ts b/electron/catalog/a.ts',
    '--- a/electron/catalog/a.ts', '+++ b/electron/catalog/a.ts', '@@ -1 +1 @@',
    '-  generation_type: GENERATION_TYPE,',
    '+  generation_type: GENERATION_TYPE, seed: SEED,',
    'diff --git a/electron/catalog/b.ts b/electron/catalog/b.ts',
    'new file mode 100644',
    '--- /dev/null', '+++ b/electron/catalog/b.ts', '@@ -0,0 +1 @@',
    '+export const B = 1',
  ].join('\n')
  const removed = removedLinesByFile(diff)
  assert.equal(removed.get('electron/catalog/a.ts'), '-  generation_type: GENERATION_TYPE,')
  assert.equal(removed.get('electron/catalog/b.ts'), '')
  assert.equal(addedLinesByFile(diff).get('electron/catalog/a.ts'), '+  generation_type: GENERATION_TYPE, seed: SEED,')
})

test('可打断：AbortController 只在产品代码（src / electron）里认；门岗脚本、文档里提到它不算（#1037 自己被误判）', () => {
  const tooling = [
    { ...M('scripts/pr-judgement-lib.mjs'), added: '+ * 测试里为了造取消场景写 new AbortController 不是「可打断」功能' },
    { ...M('docs/plan/x.md'), added: '+new AbortController 的说明' },
  ]
  assert.ok(!inferRoutes(tooling, '', table).classes.includes('可打断'))
  assert.ok(inferRoutes([...tooling, { ...M('electron/agentLane/run.ts'), added: '+const c = new AbortController()' }], '', table).classes.includes('可打断'))
})

test('when / paid：每项证据 when 只有 pr | manual-full；manual-full 不进 PR 必交，只在报告里提示由手动全量覆盖', () => {
  for (const def of Object.values(table.categories)) {
    for (const item of def.evidence) {
      assert.ok(['pr', 'manual-full'].includes(item.when), `${item.id} 的 when 只能是 pr / manual-full`)
      assert.equal(typeof item.paid, 'boolean', `${item.id} 必须写 paid（真付费 / 真模型 = true：PR 上只要求正文交证据，不在 CI 自动跑）`)
      if (item.paid) assert.equal(item.when, 'pr', `${item.id} 是付费层，不进手动全量跑`)
    }
  }
  assert.ok(!requiredEvidence(['scale'], table).some((item) => item.id === 'perf-real-scale'))
  const result = checkRoutingEvidence('随便', ['scale'], table)
  assert.equal(result.ok, true)
  assert.match(result.lines.join('\n'), /手动全量跑覆盖.*perf-real-scale/)
  // 付费的仍要求正文交证据
  assert.ok(requiredEvidence(['spend'], table).some((item) => item.id === 'spend-paid-sample' && item.paid))
})

test('不设定时触发：路由表与文档里没有「每晚 / nightly」，全量跑 workflow 只有 workflow_dispatch、没有 schedule', () => {
  const read = (rel) => fs.readFileSync(path.join(here, '..', rel), 'utf8')
  const workflow = read('.github/workflows/full-experience-run.yml')
  assert.match(workflow, /^on:\s*\n\s+workflow_dispatch:/m)
  assert.doesNotMatch(workflow.replace(/^\s*#.*$/gm, ''), /schedule\s*:|cron\s*:/)
  assert.equal(table.fullRun.trigger, 'workflow_dispatch')
  for (const rel of ['docs/engineering/test-routing.json', 'docs/engineering/experience-system.md', 'docs/plan/2026-10-06-test-routing.md']) {
    assert.doesNotMatch(read(rel), /每晚|nightly/i, rel)
  }
})

test('全量跑：路由表 fullRun.commands 里的每一层都是真实存在的 package.json 脚本，id 唯一，一层红了后面照跑，报告列出没覆盖的', async () => {
  const { selectCommands, runFull, renderReport } = await import('./experience-full-run.mjs')
  const scripts = JSON.parse(fs.readFileSync(path.join(here, '..', 'package.json'), 'utf8')).scripts
  const ids = new Set()
  for (const item of table.fullRun.commands) {
    assert.ok(scripts[item.script], `${item.id}：package.json 里没有脚本 ${item.script}`)
    assert.ok(!ids.has(item.id), `层 id 重复：${item.id}`)
    ids.add(item.id)
  }
  assert.ok(scripts['test:experience:full'])
  assert.throws(() => selectCommands(table, ['no-such-layer']), /不存在的层/)
  assert.deepEqual(selectCommands(table, ['laws']).map((item) => item.id), ['laws'])
  const calls = []
  const results = await runFull(table.fullRun.commands.slice(0, 3), async (item) => { calls.push(item.id); return { code: item.id === 'laws' ? 1 : 0, output: `${item.id} out\nline2` } })
  assert.deepEqual(calls, ['catalog', 'laws', 'feel'], '中间一层红了，后面照跑')
  const report = renderReport(results, table, { when: 'T' })
  assert.match(report, /3 层，2 过，1 红/)
  assert.match(report, /## laws 失败输出/)
  assert.match(report, /没有覆盖的/)
  assert.match(report, /spend-paid-sample/)
  assert.match(report, /ui-click-census/)
  // 抛错的层按红处理，不拖垮整轮
  const thrown = await runFull([table.fullRun.commands[0]], async () => { throw new Error('boom') })
  assert.equal(thrown[0].code, 1)
})

test('AI 用户走查的工具先试 Stagehand（planned）；缺工具的证据仍列缺口（planned 也算没建）', () => {
  const walk = table.categories.ui.evidence.find((item) => item.id === 'ui-ai-walk')
  assert.equal(walk.tool, 'stagehand (planned)')
  assert.match(walk.toolRef, /Stagehand/)
  assert.match(walk.toolRef, /Playwright _electron/)
  assert.equal(isMissingTool('stagehand (planned)'), true)
  assert.equal(isMissingTool('exists'), false)
  assert.ok(toolGaps(table).some((gap) => gap.id === 'ui-ai-walk'))
})

test('按钮预期表字段集：七个字段、catalogField 都落在 ⑫ catalog.mjs 的预期表字段（必填 + 可选）里；ui-click-census 证据按这七字段写', async () => {
  const { CLICK_TARGET_CONTRACT, STORYBOARD_CLICK_TARGETS } = await import('../tests/ux/full-walk/catalog.mjs')
  const known = new Set([...CLICK_TARGET_CONTRACT.fields, ...CLICK_TARGET_CONTRACT.optionalFields, ...Object.keys(STORYBOARD_CLICK_TARGETS[0])])
  const fields = table.buttonExpectationFields.fields
  assert.deepEqual(fields.map((field) => field.id), ['designSource', 'variantState', 'roleName', 'userAction', 'expectedState', 'testId', 'evidence'])
  for (const field of fields) {
    assert.ok(field.catalogField.length > 0, field.id)
    for (const name of field.catalogField) assert.ok(known.has(name), `${field.id} 映射到 catalog 里不存在的字段 ${name}`)
  }
  const census = table.categories.ui.evidence.find((item) => item.id === 'ui-click-census')
  for (const field of fields) assert.ok(census.label.includes(field.label.split(' / ')[0].split('（')[0]), `ui-click-census 的要求里没写到「${field.label}」`)
})

test('场景登记表只在要求性能证据且没有外部基线时读取，每次独立判断都重新读', async (t) => {
  const { knownScenarios, SCENARIO_DIR } = await import('./perf-scenarios-lib.mjs')
  const scan = t.mock.method(fs, 'readdirSync')
  const dir = path.resolve(here, '..', SCENARIO_DIR)
  const reads = () => scan.mock.calls.filter(call => call.arguments[0] === dir).length
  checkRoutingEvidence('', ['spend'], table)
  checkRoutingEvidence('', ['perf'], table, '2026-10-05T00:00:00Z')
  checkRoutingEvidence('', ['perf'], table, null, knownScenarios({}))
  assert.equal(reads(), 0)
  checkRoutingEvidence('', ['perf'], table)
  assert.equal(reads(), 1, '没有写性能证据也要核对登记表')
  checkRoutingEvidence('', ['perf'], table)
  assert.equal(reads(), 2, '不能跨次复用检出里的登记表')
})

test('性能场景证据（2026-10-11）：界面 / 画布 / 长跑改动必交 perf-scenario；未验证红、id 不在登记表红、不适用要有理由', () => {
  const perfFiles = [M('src/workbench/Panel.tsx'), M('src/workbench/generationCanvas/canvasStore.ts'), M('electron/projectExportTask.ts')]
  for (const file of perfFiles) assert.ok(inferRoutes([file], '', table).categories.some((category) => category.id === 'perf'), file.path)
  assert.deepEqual(inferRoutes([M('docs/x.md'), M('scripts/check-x.mjs')], '', table).categories, [])
  assert.deepEqual(requiredEvidence(['perf'], table).map((item) => item.id), ['perf-scenario'])
  const check = (line) => checkRoutingEvidence(`## 验收证据\n${line}`, ['perf'], table, '2026-10-12T00:00:00Z')
  const good = check('- perf-scenario：canvas-drag-20-nodes 中位数 20 / p95 24 / 预算 33')
  assert.equal(good.ok, true, good.lines.join('\n'))
  assert.equal(checkRoutingEvidence('随便', ['perf'], table).ok, false, '没有这一行红')
  const unverified = check('- perf-scenario：未验证：工具未建')
  assert.equal(unverified.ok, false, '性能证据不接受「未验证」')
  assert.match(unverified.lines.join('\n'), /不接受「未验证」/)
  const ghost = check('- perf-scenario：ghost-scenario 中位数 1 / p95 2 / 预算 3')
  assert.equal(ghost.ok, false)
  assert.match(ghost.lines.join('\n'), /不在登记表/)
  assert.equal(check('- perf-scenario：不适用：只改了一行文案，没有新增交互').ok, true)
  assert.equal(check('- perf-scenario：不适用：无').ok, false)
  // 生效日之前开的 PR 不要求（创建时间未知 = 要求，fail-closed）
  assert.deepEqual(requiredEvidence(['perf'], table, '2026-10-05T00:00:00Z'), [])
  assert.equal(requiredEvidence(['perf'], table, '2026-10-12T00:00:00Z').length, 1)
  assert.equal(requiredEvidence(['perf'], table, null).length, 1)
  assert.equal(evaluatePrJudgement({ body: '## 设计卡\n### 功能分类\n- [x] 新增功能 / 性能', files: [M('src/workbench/generationCanvas/canvasStore.ts')], createdAt: '2026-10-12T00:00:00Z', table }).routing.ok, false)
})

// G-perfreg（2026-10-15）：合并前扫描的检出是 origin/main，PR 新增的场景文件不在检出里。已知 id = (基线 − 本 PR 删掉的) ∪ 本 PR 新增 / 改动的文件；取不到 PR 头内容 / JSON 坏 → 判红并说人话（fail-closed）。
// 用公开判据入口 checkRoutingEvidence，输入的 scenarios 形状与 knownScenarios 的返回一致（测试不依赖新导出，修前红的原因是「不在登记表」）。
test('性能场景：基线没有 X、PR 新增 X → 判过；基线也没有、PR 也没新增的 Y → 红（走 knownScenarios 的真实组合）', async () => {
  const { knownScenarios } = await import('./perf-scenarios-lib.mjs')
  const SC = (id) => JSON.stringify({ id, feature: '样例：拖动节点', script: 'tests/perf/canvas-scale-bench.mjs', args: [], scale: '150 个图片节点', metrics: ['frameGapP95'], budget: 33, baseline: { median: 20, p95: 24, runs: 5, machine: 't', date: '2026-10-15', commit: 'abc1234' } })
  const perfLine = (id) => `## 验收证据
- perf-scenario：${id} 中位数 20 / p95 24 / 预算 33`
  const base = [{ file: 'tests/perf/scenarios/base-one.json', data: JSON.parse(SC('base-one')) }]
  const known = knownScenarios({ baseEntries: base, prFiles: [{ file: 'tests/perf/scenarios/new-one.json', content: SC('new-one') }] })
  assert.deepEqual(known.problems, [])
  assert.equal(checkRoutingEvidence(perfLine('new-one'), ['perf'], table, '2026-10-12T00:00:00Z', known).ok, true, '正文引用本 PR 新增的 new-one，判过')
  assert.equal(checkRoutingEvidence(perfLine('base-one'), ['perf'], table, '2026-10-12T00:00:00Z', known).ok, true, '基线登记表里的 base-one 照样过')
  const ghost = checkRoutingEvidence(perfLine('ghost-y'), ['perf'], table, '2026-10-12T00:00:00Z', known)
  assert.equal(ghost.ok, false, 'Y 既不在基线、也不是本 PR 新增，必须红')
  assert.match(ghost.lines.join('\n'), /不在登记表/)
})

test('性能场景：PR 头文件取不到 / JSON 解析不了 → 判红并说人话（fail-closed）', async () => {
  const { knownScenarios } = await import('./perf-scenarios-lib.mjs')
  const SC = (id) => JSON.stringify({ id, feature: '样例：拖动节点', script: 'tests/perf/canvas-scale-bench.mjs', args: [], scale: '150 个图片节点', metrics: ['frameGapP95'], budget: 33, baseline: { median: 20, p95: 24, runs: 5, machine: 't', date: '2026-10-15', commit: 'abc1234' } })
  const perfLine = (id) => `## 验收证据
- perf-scenario：${id} 中位数 20 / p95 24 / 预算 33`
  const base = [{ file: 'tests/perf/scenarios/base-one.json', data: JSON.parse(SC('base-one')) }]
  const lost = knownScenarios({ baseEntries: base, prFiles: [{ file: 'tests/perf/scenarios/new-one.json', content: null }] })
  const unreadable = checkRoutingEvidence(perfLine('base-one'), ['perf'], table, '2026-10-12T00:00:00Z', lost)
  assert.equal(unreadable.ok, false, 'PR 头内容取不到必须红（fail-closed）')
  assert.match(unreadable.lines.join('\n'), /PR 头内容取不到/, '要说人话写出原因')
  const broken = knownScenarios({ baseEntries: base, prFiles: [{ file: 'tests/perf/scenarios/new-one.json', content: '{ not json' }] })
  const absent = checkRoutingEvidence('', ['perf'], table, null, broken)
  assert.equal(absent.ok, false)
  assert.match(absent.lines.join('\n'), /JSON 读不了/)
  assert.match(absent.lines.join('\n'), /缺这些证据条目.*perf-scenario/)
  assert.equal(checkRoutingEvidence(perfLine('base-one'), ['perf'], table, '2026-10-12T00:00:00Z', broken).ok, false, 'JSON 解析不了必须红')
  assert.match(checkRoutingEvidence(perfLine('base-one'), ['perf'], table, '2026-10-12T00:00:00Z', broken).lines.join('\n'), /JSON 读不了/)
  const removed = knownScenarios({ baseEntries: base, prFiles: [], removedFiles: ['tests/perf/scenarios/base-one.json'] })
  assert.equal(checkRoutingEvidence(perfLine('base-one'), ['perf'], table, '2026-10-12T00:00:00Z', removed).ok, false, '本 PR 删掉的基线场景不再认得')
})

test('老用户升级路径证据：只认跑过旧数据的凭据或「不适用：理由」，未验证和裸 PR 号都红', () => {
  assert.equal(upgradePathVerdict('- upgrade-path：electron/catalog/upgradeKeepsWorkingModels.test.ts 五份真实旧目录全绿').ok, true)
  assert.equal(upgradePathVerdict('- upgrade-path：tests/fixtures/old-user-data/catalogs 跑过').ok, true)
  assert.equal(upgradePathVerdict('- upgrade-path：运行号 19283746').ok, true)
  assert.equal(upgradePathVerdict('- upgrade-path：不适用：只改错误文案，不碰存量').notApplicable, true)
  assert.equal(upgradePathVerdict('- upgrade-path：未验证：缺旧项目').ok, false, '未验证不算：这就是放过老模型下架的那一行')
  assert.equal(upgradePathVerdict('- upgrade-path：electron/x.test.ts 未验证').ok, false, '带了路径也不能写未验证')
  assert.equal(upgradePathVerdict('- upgrade-path：#1402').ok, false, '裸 PR 号证明不了跑过旧数据')
  assert.equal(upgradePathVerdict('- upgrade-path：跑过了').ok, false)
  assert.equal(upgradePathVerdict('- upgrade-path：不适用：无').ok, false, '理由太短')
})

test('碰决定老模型能不能用的文件 → 数据格式类，要交升级路径证据', () => {
  const ids = (files) => inferRoutes(files).categories.map((category) => category.id)
  for (const file of ['electron/catalog/catalogStore.ts', 'electron/providerAdapter/promotionMeta.ts', 'electron/shared/modelPublication.ts', 'electron/shared/modelAvailability.ts', 'electron/shared/customCapabilityContract.ts']) {
    assert.ok(ids([M(file)]).includes('data-format'), file)
  }
  assert.ok(!ids([M('electron/catalog/catalogStore.test.ts')]).includes('data-format'), '测试文件不算')
  assert.ok(!ids([M('electron/shared/modelPublicationView.ts')]).includes('data-format'), '名字只是相近的不算')
  const body = CARD('- [x] 数据格式') + '\n## 验收证据\n- upgrade-path：未验证：缺旧数据\n'
  const result = checkRoutingEvidence(body, ['data-format'])
  assert.equal(result.ok, false)
  assert.ok(result.lines.some((line) => line.includes('不接受「未验证」')), result.lines.join('\n'))
})

test('首次推送尚无 PR 或草稿正文时：check-pr-judgement 仍检查机器产出重量，超限必红、正常跳过正文', (t) => {
  const root = makeTempDir('pr-judgement-first-push-weight-')
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  git(root, 'init', '-q'); git(root, 'config', 'user.email', 't@t'); git(root, 'config', 'user.name', 't'); git(root, 'config', 'commit.gpgsign', 'false')
  fs.mkdirSync(path.join(root, 'docs/engineering'), { recursive: true })
  fs.copyFileSync(path.join(here, '..', 'docs/engineering/test-routing.json'), path.join(root, 'docs/engineering/test-routing.json'))
  fs.writeFileSync(path.join(root, 'docs/engineering/generated-allowlist.json'), '[]')
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'base')
  const base = git(root, 'rev-parse', 'HEAD').trim()
  const run = () => spawnSync(process.execPath, [path.join(here, 'check-pr-judgement.mjs')], {
    encoding: 'utf8',
    env: { ...process.env, PR_JUDGEMENT_REPO_ROOT: root, PR_JUDGEMENT_BASE_REF: base, NOMI_PR_JUDGEMENT_STAGE: 'push', NOMI_PR_BODY: '', NOMI_PR_BODY_FILE: '', GITHUB_EVENT_NAME: '', CI: '' },
  })
  // 不传 NOMI_PR_BODY（彻底删除该环境变量以模拟无 PR、无草稿首次推送）
  const cleanEnv = { ...process.env, PR_JUDGEMENT_REPO_ROOT: root, PR_JUDGEMENT_BASE_REF: base, NOMI_PR_JUDGEMENT_STAGE: 'push', GITHUB_EVENT_NAME: '', CI: '' }
  delete cleanEnv.NOMI_PR_BODY
  delete cleanEnv.NOMI_PR_BODY_FILE
  const runNoPr = () => spawnSync(process.execPath, [path.join(here, 'check-pr-judgement.mjs')], { encoding: 'utf8', env: cleanEnv })
  fs.writeFileSync(path.join(root, 'docs/note.md'), 'hello\n')
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'normal doc')
  const ok = runNoPr()
  assert.equal(ok.status, 0, ok.stdout + ok.stderr)
  assert.match(ok.stdout, /⏭️ PR 正文判据跳过/)
  void run

  fs.mkdirSync(path.join(root, 'docs/evidence'), { recursive: true })
  fs.writeFileSync(path.join(root, 'docs/evidence/commands.jsonl'), '{"ok":true}\n'.repeat(1001))
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'oversized jsonl')
  const blocked = runNoPr()
  assert.equal(blocked.status, 1, blocked.stdout + blocked.stderr)
  assert.match(blocked.stdout, /commands\.jsonl 新增 1001 行/)
})
