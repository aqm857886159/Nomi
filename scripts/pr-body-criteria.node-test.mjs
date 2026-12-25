// scripts/pr-body-criteria.mjs（推送前与合并前共用的 PR 正文判据库）的总入口测试。
// 单项判据（设计卡格子、独立验收、逃逸合同、报告）的细节测试在 scripts/merge-preflight.node-test.mjs（判据从那里搬过来，测试没丢）。
import assert from 'node:assert/strict'
import test from 'node:test'

import { checkBoardClaim, checkEscapeContract, checkIndependentAcceptance, classifyAcceptanceVerdict, englishHeadingHint, evaluatePrBody, isGrandfathered, mergeReport } from './pr-body-criteria.mjs'

const STAR = [
  '## 设计卡',
  '| ★1 用户怎么用 | 谁在什么时刻 | 创作者推送前就看到全部门岗结果以便当场改掉 | 人工 |',
  '| ★2 谁说了算 | 状态归谁 | 门岗清单归 package.json 的 gates:contracts | git grep |',
  '| ★3 一致与复用 | 同类别处 | 复用 pr-body-criteria，没有第二份定义 | git grep |',
  '| ★4 全状态 | 每个状态 | 全过 红 取不到基线 无 PR 各一句话 | 截图 |',
  '| ★9 验收与回滚 | 验收 | 本测试表加回滚 revert 本提交 | 命令 |',
].join('\n')

const docsChange = [{ path: 'docs/engineering/x.md', status: 'M' }]

const ownerResult = (title, path, declaration = '', options = {}) => evaluatePrBody({
  title, files: [{ path, status: 'M' }], body: [STAR, declaration].join('\n'), evidence: {}, ...options,
})

test('归谁 · 旧案：产品 feat / fix 缺主人、拿占位符或示例充数均红，旧 PR 也要补', () => {
  for (const [title, path] of [['feat(canvas): 缩放', 'src/utils/scale.ts'], ['fix!: 读盘', 'electron/parse.ts']]) {
    for (const line of ['', '归谁：', '归谁:\n下一行', '归谁：无', '归谁：待定', '归谁：不适用', '归谁：自行实现',
      '归谁：现成库（无）', '归谁：唯一主人（待定）', '归谁：唯一主人（../outside.ts）', '归谁：唯一主人（/outside.ts）',
      '归谁：现成库（src/a.ts）', '归谁：唯一主人（zod）', '归谁：现成库 / 唯一主人（文件）',
      '<!--\n归谁：现成库（zod）\n-->', '```md\n归谁：现成库（zod）\n```']) {
      const result = ownerResult(title, path, line)
      assert.equal(result.blocked, true, line)
      assert.match(result.lines.join('\n'), /✖ .*归谁/, line)
    }
    const old = ownerResult(title, path, '', { createdAt: '2026-09-01T00:00:00Z', stage: 'push' })
    assert.equal(old.blocked, true)
    assert.match(old.lines.join('\n'), /✖ .*归谁/)
  }
})

test('归谁 · 正例：现成库包名、唯一主人文件和两种冒号均绿', () => {
  for (const line of ['归谁：现成库（zod）', '- 归谁: 现成库(@xyflow/react)', '归谁：唯一主人（path/to/file.ts）', '归谁: 唯一主人（`src/utils/scale.ts`）']) {
    const result = ownerResult('feat(canvas): 缩放', 'src/utils/scale.ts', line)
    assert.equal(result.blocked, false, result.lines.join('\n'))
    assert.match(result.lines.join('\n'), /✅ .*归谁/, line)
  }
})

test('归谁 · 正例：非 feat / fix 或仅改文档、脚本均绿', () => {
  for (const [title, path] of [['docs: 示例', 'src/utils/scale.ts'], ['chore: 同步', 'electron/parse.ts'],
    ['refactor(fix): 整理', 'src/utils/scale.ts'], ['feat: 方案', 'docs/plan/a.md'], ['fix: 脚本', 'scripts/helper.mjs']]) {
    const result = ownerResult(title, path)
    assert.equal(result.blocked, false, result.lines.join('\n'))
    assert.doesNotMatch(result.lines.join('\n'), /归谁/)
  }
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
  assert.equal(checkEscapeContract('', [{ ...contract, detected_by: 'review' }, contract], ['REV-a', 'USER-a'], [], []).ok, false, '混着用户发现的也要')
})

test('同一份正文、同一份改动 → 总入口只给一个结论（推送前与合并前调的就是它）', () => {
  const good = evaluatePrBody({ body: STAR, files: docsChange, createdAt: '2026-10-08T00:00:00Z' })
  assert.equal(good.blocked, false, good.lines.join('\n'))
  const bad = evaluatePrBody({ body: '## 做了什么\n随便', files: docsChange, createdAt: '2026-10-08T00:00:00Z' })
  assert.equal(bad.blocked, true)
  assert.match(bad.lines.join('\n'), /没有 `## 设计卡` 一节/)
})

test('英文标题：判据只认中文，但报错里点明是标题语言的问题', () => {
  const english = STAR.replace('## 设计卡', '## Design card')
  const result = evaluatePrBody({ body: english, files: docsChange, createdAt: '2026-10-08T00:00:00Z' })
  assert.equal(result.blocked, true)
  assert.match(result.lines.join('\n'), /英文标题/)
  assert.equal(englishHeadingHint('## Independent acceptance\nx', '独立验收').includes('英文标题'), true)
  assert.equal(englishHeadingHint('## 设计卡', '设计卡'), '')
})

test('四类改动的 9 格与独立验收在推送前同样要求', () => {
  const four = [{ path: 'electron/productionRun/productionRunService.ts', status: 'M' }]
  const result = evaluatePrBody({ body: STAR, files: four, createdAt: '2026-10-08T00:00:00Z' })
  assert.equal(result.blocked, true)
  assert.match(result.lines.join('\n'), /设计卡缺格：5、6、7、8/)
  assert.match(result.lines.join('\n'), /缺 `## 独立验收`/)
})

test('规则生效宽限：写死了 #961 的合并时刻，推送前没有 gh 也能判；拿不到创建时间 = 不宽限（fail-closed）', () => {
  assert.equal(isGrandfathered({ createdAt: '2026-10-02T00:00:00Z' }), true)
  assert.equal(isGrandfathered({ createdAt: '2026-10-08T00:00:00Z' }), false)
  assert.equal(isGrandfathered({ createdAt: null }), false)
  const blocked = evaluatePrBody({ body: '随便', files: docsChange, createdAt: null })
  assert.equal(blocked.blocked, true)
})

test('package.json 删掉的门岗命令经总入口从 removedByFile 取：正文没点名判红，写明删除理由才过', () => {
  const files = [{ path: 'package.json', status: 'M' }]
  const removedByFile = new Map([['package.json', '-    "check:x": "node scripts/check-x.mjs",\n-    "lint": "eslint ."']])
  const judge = (body) => evaluatePrBody({ body, files, removedByFile, createdAt: '2026-10-08T00:00:00Z' }).judgement.scope
  assert.equal(judge(STAR).ok, false)
  assert.match(judge(STAR).lines.join('\n'), /package\.json/)
  assert.equal(judge(`${STAR}\n## 碰到的规则与门岗\n- package.json：删除 check:x，已被 check:y 取代`).ok, true)
  // 没删门岗命令（只删普通脚本）不算碰门岗
  const plain = new Map([['package.json', '-    "lint": "eslint ."']])
  assert.equal(evaluatePrBody({ body: STAR, files, removedByFile: plain, createdAt: '2026-10-08T00:00:00Z' }).judgement.scope.ok, true)
})

test('合并前报告：抬头 + 判据行 + 结论', () => {
  const report = mergeReport(7, evaluatePrBody({ body: STAR, files: docsChange, createdAt: '2026-10-08T00:00:00Z' }))
  assert.match(report.text, /^合并前扫描 · PR #7/)
  assert.match(report.text, /扫描干净/)
})

// 2026-10-10：#1136 正文写「加节点条等 #1133 合入后作为本 PR 后续提交」，没做就合了（逃逸账本 FB-20261010-shell-canvas-chrome-parity）。
// 承诺必须落实或移交，否则合并档判红——必红测试（先证它会红，再证两种标法放行）。
const PROMISE_BODY = (line) => `${STAR}\n\n## 做了什么\n${line}\n`
const FRESH = '2026-10-11T00:00:00Z'

test('必红：正文承诺「后续提交 / 等 X 合入后再做」又没标已完成或移交 → 合并档判红', () => {
  for (const line of [
    '- 加节点条等 #1133 合入后作为本 PR 后续提交，长相用 #1133 的。',
    '- 列表视图的细节后续 PR 再补。',
    '- 项目库横幅待更新线合并后接。',
    '- 这块后面再做。',
  ]) {
    const result = evaluatePrBody({ body: PROMISE_BODY(line), files: docsChange, createdAt: FRESH, stage: 'merge' })
    assert.equal(result.blocked, true, `没拦住：${line}\n${result.lines.join('\n')}`)
    assert.match(result.lines.join('\n'), /没落实的承诺/)
  }
})

test('标法放行：已完成 <提交号>、移交 <#PR / 待办编号 / docs 路径> 都算落实；只写「已完成」没提交号、只写「移交」没去处照样红', () => {
  for (const line of [
    '- 加节点条等 #1133 合入后作为后续提交——已完成 82c87d82e。',
    '- 列表视图细节后续 PR 再补：移交 #1128。',
    '- 项目库横幅等更新线合入后接：移交 待办 T-123。',
    '- 后面再做，移交 docs/plan/2026-10-10-list-view.md。',
  ]) {
    const result = evaluatePrBody({ body: PROMISE_BODY(line), files: docsChange, createdAt: FRESH, stage: 'merge' })
    assert.equal(result.blocked, false, `误拦：${line}\n${result.lines.join('\n')}`)
  }
  for (const line of ['- 后续提交——已完成。', '- 后续 PR 再补，移交。']) {
    assert.equal(evaluatePrBody({ body: PROMISE_BODY(line), files: docsChange, createdAt: FRESH, stage: 'merge' }).blocked, true, line)
  }
})

test('推送档只警告不判红；生效日之前开的 PR 只警告；代码块里的示例不算；没有承诺措辞的正文不受影响', () => {
  const promise = PROMISE_BODY('- 后续提交再补。')
  const push = evaluatePrBody({ body: promise, files: docsChange, createdAt: FRESH, stage: 'push' })
  assert.equal(push.blocked, false)
  assert.match(push.lines.join('\n'), /⚠ PR 正文里有没落实的承诺/)
  const old = evaluatePrBody({ body: promise, files: docsChange, createdAt: '2026-10-08T00:00:00Z', stage: 'merge' })
  assert.equal(old.blocked, false)
  const fenced = evaluatePrBody({ body: PROMISE_BODY('```\n后续提交再补\n```'), files: docsChange, createdAt: FRESH, stage: 'merge' })
  assert.equal(fenced.blocked, false)
  assert.equal(evaluatePrBody({ body: PROMISE_BODY('- 全部做完，没有遗留。'), files: docsChange, createdAt: FRESH, stage: 'merge' }).blocked, false)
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
