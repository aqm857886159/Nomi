// check:rule-aliases 的红证（R17：只验过绿的门岗不算门岗）。每件事各有一条阳性对照。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { trackedFiles } from './lib/gitPaths.mjs'
import { fileURLToPath } from 'node:url'
import { evaluate, collectReferences, makeEnforcementChecker, ruleHealth, checkReviews, checkRuleHomes, checkDebtLists, checkPointers, checkReplay, checkSecondCopies, hasWord, ownWords } from './check-rule-aliases.mjs'
import { ALWAYS_END, ALWAYS_START, injectAlways, liveRuleFiles, pointerTo, renderView, syncPointers } from './gen-rules-view.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const rule = (over = {}) => ({
  id: 'X1',
  title: '名字',
  aliases: [],
  rule: '一句话',
  disease: '病',
  enforcement: ['gate:check:x'],
  owner: '谁',
  review_on: '2026-12-01',
  delete_when: '不适用',
  level: 'l2',
  ...over,
})
const data = (rules, reserved = {}) => ({ rules, reserved })
const errs = (d, extra = {}) => evaluate({ data: d, viewText: renderView(d), ...extra }).join('\n')

test('旧号写在 aliases 里就解析得到；没人定义的号 → 红；保留号不红', () => {
  const d = data([rule({ id: 'R5', aliases: ['R6'] })], { R24: '保留' })
  const refs = collectReferences(() => '看 R6 和 R5 和 R24', ['x.md'])
  assert.equal(errs(d, { references: refs }), '')
  const bad = collectReferences(() => '照 R29 办', ['x.md'])
  assert.match(errs(d, { references: bad }), /引用了 R29/)
})

test('字段缺失 → 红', () => {
  const broken = rule()
  delete broken.delete_when
  assert.match(errs(data([broken])), /缺字段 delete_when/)
  assert.match(errs(data([rule({ enforcement: [] })])), /缺字段 enforcement/)
})

test('执行点只有 manual 却不是建议档 → 红；建议档放行；用户拍板的 principle 可常驻但必须带 decided_on', () => {
  assert.match(errs(data([rule({ enforcement: ['manual'], level: 'always', kind: 'principle' })])), /必须带 decided_on/)
  assert.equal(errs(data([rule({ enforcement: ['manual'], level: 'always', kind: 'principle', decided_on: '2026-10-02' })])), '')
  assert.match(errs(data([rule({ kind: 'other' })])), /kind 只能是 principle/)
  assert.match(errs(data([rule({ enforcement: ['manual'], level: 'always' })])), /必须是 suggestion/)
  assert.equal(errs(data([rule({ enforcement: ['manual'], level: 'suggestion' })])), '')
})

test('有 gate 在拦的规则标成建议档 → 红（会红的不是建议）；提醒和模板可以是建议档', () => {
  assert.match(errs(data([rule({ level: 'suggestion' })])), /有 gate 在拦，level 却标 suggestion/)
  assert.equal(errs(data([rule({ level: 'suggestion', enforcement: ['template:docs/x.md', 'hook:self-check'] })])), '')
})

test('CLAUDE.md 常驻段手改过、或标记没了 → 红；照正本生成的 → 绿', () => {
  const d = data([rule({ level: 'always' })])
  const host = injectAlways(`# 头\n${ALWAYS_START}\n${ALWAYS_END}\n尾\n`, d)
  assert.equal(errs(d, { hostText: host }), '')
  assert.match(errs(d, { hostText: host.replace('一句话', '另一句话') }), /常驻段和 .* 不一致/)
  assert.match(errs(d, { hostText: '# 头\n' }), /标记/)
})

test('旧案例：规则没有同名节、节是空的、节没有对应规则、或又写回正本 → 红', () => {
  const d = data([rule()])
  assert.equal(errs(d, { evidenceText: '# 头\n\n## X1\n出过一次事\n' }), '')
  assert.match(errs(d, { evidenceText: '# 头\n' }), /缺「## X1」/)
  assert.match(errs(d, { evidenceText: '# 头\n\n## X1\n\n' }), /缺「## X1」一节或是空的/)
  assert.match(errs(d, { evidenceText: '## X1\n事\n\n## X2\n事\n' }), /「## X2」没有对应的规则/)
  assert.match(errs(data([rule({ evidence: '某案例' })])), /带了 evidence/)
})

test('失效的指路：文件或命令不在 → 红；在的、带通配或占位符的 → 绿', () => {
  const run = (text) => checkPointers({ readFile: () => text, files: ['x.md'], exists: (p) => p === 'docs/real.md', scripts: { 'check:real': 'x' } }).join('\n')
  assert.equal(run('看 `docs/real.md`，跑 `check:real` 和 pnpm run check:real；`docs/<名字>.md`、`tests/*.mjs` 不算'), '')
  assert.match(run('看 `docs/gone.md`'), /x\.md:1 指向不存在的文件 docs\/gone\.md/)
  assert.match(run('第一行\n跑 `check:gone`'), /x\.md:2 写了不存在的命令 check:gone/)
  assert.match(run('pnpm run gone'), /写了不存在的命令 gone/)
})

const readJson = (f) => JSON.parse(fs.readFileSync(path.join(repoRoot, f), 'utf8'))

test('旧案重放：真仓库的规矩拦得住登记的旧案；规则删光、删一句、降一档、摘掉执行点，各自都红', () => {
  const real = readJson('docs/engineering/rules.json')
  const replay = readJson('scripts/fixtures/rule-replay.json')
  const run = (change) => {
    const d = structuredClone(real)
    change(d.rules)
    return checkReplay({ data: d, replay })
  }
  assert.deepEqual(run(() => {}), [])
  const wiped = run((rules) => rules.splice(0))
  assert.equal(wiped.length, replay.cases.length + replay.locked.length)
  assert.match(wiped.join('\n'), /该拦它的规则 P3 没了/)
  for (const entry of [...replay.cases, ...replay.locked]) {
    const of = (rules) => rules.find((r) => r.id === entry.rule)
    for (const phrase of entry.says) assert.match(run((rules) => { of(rules).rule = of(rules).rule.replaceAll('**', '').replace(phrase, '') }).join('\n'), /那句.*没了/, phrase)
    assert.match(run((rules) => { of(rules).level = 'suggestion' }).join('\n'), /降到了 suggestion/)
    if (entry.caughtBy) assert.match(run((rules) => { of(rules).enforcement = ['manual'] }).join('\n'), /不再登记执行点/)
  }
  assert.match(checkReplay({ data: real, replay: { cases: replay.cases.slice(0, 9), locked: replay.locked } }).join('\n'), /至少 10 个旧案/)
  assert.match(checkReplay({ data: real, replay: null }).join('\n'), /至少 10 个旧案/)
})

test('加一删二：新增规则不带 replaces → 红；带 2 个已删旧号 → 绿', () => {
  const base = data([rule({ id: 'OLD', aliases: ['A', 'B'] })])
  const noReplaces = data([rule({ id: 'OLD' }), rule({ id: 'NEW' })])
  assert.match(errs(noReplaces, { baseData: base }), /新增规则 NEW/)
  const ok = data([rule({ id: 'NEW', aliases: ['A', 'B'], replaces: ['A', 'B'] })])
  assert.equal(errs(ok, { baseData: base }), '')
  // 评审反例：Z1 / Z2 从来没存在过，编造的旧号不能顶替「删二」
  const fake = data([rule({ id: 'OLD', aliases: ['A', 'B'] }), rule({ id: 'NEW', aliases: ['Z1', 'Z2'], replaces: ['Z1', 'Z2'] })])
  assert.match(errs(fake, { baseData: base }), /Z1、Z2 在 origin.main 上从来没存在过/)
  // 列的号真实存在过、但那条规则还在（没删）也不算
  const notDeleted = data([rule({ id: 'OLD', aliases: ['A', 'B'] }), rule({ id: 'NEW', aliases: ['OLD', 'A'], replaces: ['OLD', 'A'] })])
  assert.match(errs(notDeleted, { baseData: base }), /必须带 replaces/)
})

test('replaces 里的号仍是规则 id、或没写进 aliases → 红', () => {
  const still = data([rule({ id: 'A' }), rule({ id: 'NEW', aliases: ['B'], replaces: ['A', 'B'] })])
  assert.match(errs(still), /仍是规则 id/)
  const noAlias = data([rule({ id: 'NEW', aliases: ['B'], replaces: ['B', 'C'] })])
  assert.match(errs(noAlias), /没写进它的 aliases/)
})

test('视图和正本不一致 → 红', () => {
  const d = data([rule()])
  assert.match(evaluate({ data: d, viewText: 'stale' }).join('\n'), /不一致/)
})

test('真仓库：正本字段齐全、视图同步、引用都解析得到', () => {
  const read = (f) => (fs.existsSync(path.join(repoRoot, f)) ? fs.readFileSync(path.join(repoRoot, f), 'utf8') : null)
  const d = JSON.parse(read('docs/engineering/rules.json'))
  assert.equal(evaluate({ data: d, viewText: read('docs/engineering/rules.md') ?? '', references: collectReferences(read) }).join('\n'), '')
})

test('执行点必须真的存在：gate 要在 package.json、hook / skill / template 路径要存在', () => {
  const exists = (p) => ['scripts/claude-hooks/pre-push-check.sh', 'docs/x.md', 'scripts/validation-policy.mjs', 'agent-skills/real/SKILL.md'].includes(p)
  const checker = makeEnforcementChecker({ scripts: { 'check:real': 'x', 'test:core-smoke': 'y' }, exists })
  for (const ok of ['manual', 'gate:check:real', 'gate:check:real(只对 schema 阻断)', 'gate:test:core-smoke', 'hook:pre-push-check', 'hook:pre-push-check(说明)', 'template:docs/x.md', 'gate:scripts/validation-policy.mjs', 'skill:real']) assert.equal(checker(ok), null, ok)
  for (const bad of ['gate:check:gone', 'hook:gone', 'template:docs/none.md', 'skill:gone', 'gate:CI desktop-linux/core-smoke']) assert.notEqual(checker(bad), null, bad)
  const d = data([rule({ enforcement: ['gate:check:gone'] })])
  assert.match(errs(d, { checkExists: checker }), /执行点 gate:check:gone 不存在/)
})

const homes = (files) => ({ files: Object.fromEntries(Object.entries(files).map(([f, n]) => [f, { maxBytes: n }])) })
const sizes = (map) => (f) => (f in map ? map[f] : null)

test('字节上限：超自己的 maxBytes → 红；正好等于 → 绿；maxBytes 设 0 → 红（全部拦下也不放过）', () => {
  assert.deepEqual(checkRuleHomes({ homes: homes({ 'a.md': 10 }), sizeOf: sizes({ 'a.md': 10 }) }), [])
  assert.match(checkRuleHomes({ homes: homes({ 'a.md': 10 }), sizeOf: sizes({ 'a.md': 210 }) }).join('\n'), /a\.md 210 字节，超过.*上限 10（多 200）/)
  assert.match(checkRuleHomes({ homes: homes({ 'a.md': 0 }), sizeOf: sizes({ 'a.md': 10 }) }).join('\n'), /超过/)
  assert.match(checkRuleHomes({ homes: null, sizeOf: sizes({}) }).join('\n'), /缺 docs\/engineering\/rule-homes\.json/)
  assert.match(checkRuleHomes({ homes: homes({ 'gone.md': 10 }), sizeOf: sizes({}) }).join('\n'), /gone\.md 不存在/)
})

test('字节上限只许往下调：比 merge-base 大 → 红；调小 → 绿；删掉 merge-base 登记过的条目 → 红；merge-base 没有这份文件只跳过比较', () => {
  const base = homes({ 'a.md': 100, 'b.md': 50 })
  const sz = sizes({ 'a.md': 90, 'b.md': 40 })
  assert.deepEqual(checkRuleHomes({ homes: homes({}), baseHomes: base, sizeOf: sizes({}) }), [])
  assert.deepEqual(checkRuleHomes({ homes: homes({ 'a.md': 95, 'b.md': 50 }), baseHomes: base, sizeOf: sz }), [])
  assert.match(checkRuleHomes({ homes: homes({ 'a.md': 120, 'b.md': 50 }), baseHomes: base, sizeOf: sz }).join('\n'), /a\.md 的 maxBytes 从 100 调大到 120/)
  assert.match(checkRuleHomes({ homes: homes({ 'a.md': 100 }), baseHomes: base, sizeOf: sz }).join('\n'), /b\.md 被删掉了条目/)
  assert.deepEqual(checkRuleHomes({ homes: homes({ 'a.md': 120 }), baseHomes: null, sizeOf: sz }), [])
})

test('真仓库：每个规则文件都在自己的字节上限内', () => {
  const real = JSON.parse(fs.readFileSync(path.join(repoRoot, 'docs/engineering/rule-homes.json'), 'utf8'))
  const sizeOf = (f) => (fs.existsSync(path.join(repoRoot, f)) ? fs.statSync(path.join(repoRoot, f)).size : null)
  assert.deepEqual(checkRuleHomes({ homes: real, sizeOf }), [])
})

test('review_on：早于今天 → 红；今天或以后 → 绿；不传 today 不查', () => {
  const d = data([rule({ review_on: '2026-12-19' })])
  assert.match(checkReviews({ data: d, today: '2026-12-20' }).join('\n'), /review_on 2026-12-19 早于今天 2026-12-20/)
  assert.deepEqual(checkReviews({ data: data([rule({ review_on: '2026-12-20' })]), today: '2026-12-20' }), [])
  assert.deepEqual(checkReviews({ data: d }), [])
})

test('改 review_on 必须同条新增 reviews：没加 → 红；加了但缺字段或结论不是留/改/删 → 红；加齐 → 绿；只改错字不动日期 → 绿', () => {
  const base = data([rule({ id: 'A', review_on: '2026-12-25' })])
  const bump = { review_on: '2027-03-10' }
  const good = { date: '2026-12-20', caught: 3, misfired: 0, verdict: '留' }
  assert.match(checkReviews({ data: data([rule({ id: 'A', ...bump })]), baseData: base, today: '2026-12-20' }).join('\n'), /没有新增合格的 reviews/)
  assert.match(checkReviews({ data: data([rule({ id: 'A', ...bump, reviews: [{ ...good, verdict: '续' }] })]), baseData: base, today: '2026-12-20' }).join('\n'), /没有新增合格的 reviews/)
  assert.match(checkReviews({ data: data([rule({ id: 'A', ...bump, reviews: [{ date: '2026-12-20', caught: 3 }] })]), baseData: base, today: '2026-12-20' }).join('\n'), /没有新增合格的 reviews/)
  assert.deepEqual(checkReviews({ data: data([rule({ id: 'A', ...bump, reviews: [good] })]), baseData: base, today: '2026-12-20' }), [])
  assert.deepEqual(checkReviews({ data: data([rule({ id: 'A', review_on: '2026-12-25', rule: '改了错字' })]), baseData: base, today: '2026-12-20' }), [])
  // 基线上已有一条记录，再改日期必须再加一条
  const base2 = data([rule({ id: 'A', review_on: '2027-03-10', reviews: [good] })])
  assert.match(checkReviews({ data: data([rule({ id: 'A', review_on: '2027-06-10', reviews: [good] })]), baseData: base2, today: '2026-12-20' }).join('\n'), /没有新增合格的 reviews/)
})

test('真仓库：没有过期的 review_on', () => {
  const real = JSON.parse(fs.readFileSync(path.join(repoRoot, 'docs/engineering/rules.json'), 'utf8'))
  assert.deepEqual(checkReviews({ data: real, today: new Date().toISOString().slice(0, 10) }), [])
})

const entry = (file, kind = 'debt') => ({ file, gate: 'check:x', kind })

test('已知问题清单：没登记的 baseline / allowlist / known-red / debt / freeze .json → 红；登记了 → 绿', () => {
  const tracked = ['scripts/foo-baseline.json', 'docs/engineering/x-allowlist.json', 'a/b.known-red.json', 'src/x.ts', 'docs/engineering/debt-lists.json']
  const errs = checkDebtLists({ debt: { entries: [] }, files: tracked }).join('\n')
  for (const f of ['scripts/foo-baseline.json', 'docs/engineering/x-allowlist.json', 'a/b.known-red.json']) assert.match(errs, new RegExp(f.replace(/[.]/g, '\\.') + ' 是基线'))
  assert.doesNotMatch(errs, /debt-lists\.json 是基线/)
  const all = { entries: ['scripts/foo-baseline.json', 'docs/engineering/x-allowlist.json', 'a/b.known-red.json'].map((f) => entry(f)) }
  assert.deepEqual(checkDebtLists({ debt: all, files: tracked }), [])
})

test('已知问题清单：历史与证据目录里撞名的文件不要求登记；非 .json 不管；清单缺失 → 红；清空清单 → 红', () => {
  const tracked = ['docs/fixes/2026-09-02-x-baseline.root-cause.json', 'docs/evidence/w1/baseline.json', 'tests/ux/perf-results/canvas-baseline-hot.json', 'src/walkAllowlist.cjs']
  assert.deepEqual(checkDebtLists({ debt: { entries: [] }, files: tracked }), [])
  assert.match(checkDebtLists({ debt: null, files: tracked }).join('\n'), /缺 docs\/engineering\/debt-lists\.json/)
  assert.notEqual(checkDebtLists({ debt: { entries: [] }, files: ['scripts/a-baseline.json'] }).length, 0)
})

test('已知问题清单：kind:debt 比 merge-base 多 → 红；持平或减少 → 绿；登记的文件没了 → 红；删条目但文件还在 → 红', () => {
  const tracked = ['a-baseline.json', 'b-baseline.json', 'c-allowlist.json']
  const base = { entries: [entry('a-baseline.json'), entry('b-baseline.json')] }
  assert.deepEqual(checkDebtLists({ debt: base, baseDebt: base, files: ['a-baseline.json', 'b-baseline.json'] }), [])
  const more = { entries: [...base.entries, entry('c-allowlist.json')] }
  assert.match(checkDebtLists({ debt: more, baseDebt: base, files: tracked }).join('\n'), /从 2 项增到 3 项/)
  assert.deepEqual(checkDebtLists({ debt: { entries: [...base.entries, entry('c-allowlist.json', 'registry')] }, baseDebt: base, files: tracked }), [])
  assert.match(checkDebtLists({ debt: { entries: [entry('a-baseline.json'), entry('gone.json')] }, baseDebt: base, files: ['a-baseline.json', 'b-baseline.json'] }).join('\n'), /gone\.json 已不存在/)
  assert.match(checkDebtLists({ debt: { entries: [entry('a-baseline.json')] }, baseDebt: base, files: ['a-baseline.json', 'b-baseline.json'] }).join('\n'), /b-baseline\.json 文件还在，条目却被删掉了/)
  // 清零的正路：删文件 + 删条目 → 绿
  assert.deepEqual(checkDebtLists({ debt: { entries: [entry('a-baseline.json')] }, baseDebt: base, files: ['a-baseline.json'] }), [])
  assert.match(checkDebtLists({ debt: { entries: [{ file: 'x' }] }, files: [] }).join('\n'), /必须是 \{file, gate, kind/)
})

test('文件缩回上限后可删除体积登记，其他清单仍须随文件一起删', () => {
  for (const gate of ['check:filesize', 'check:other']) {
    const baseDebt = { entries: [{ file: 'a.ts', gate, kind: 'capacity' }] }
    const errors = checkDebtLists({ debt: { entries: [] }, baseDebt, files: ['a.ts'] })
    assert.equal(errors.length, gate === 'check:filesize' ? 0 : 1)
  }
})

test('真仓库：已知问题清单与仓库文件对得上', () => {
  const real = JSON.parse(fs.readFileSync(path.join(repoRoot, 'docs/engineering/debt-lists.json'), 'utf8'))
  const tracked = trackedFiles({ cwd: repoRoot }).filter((f) => f && fs.existsSync(path.join(repoRoot, f)))
  assert.deepEqual(checkDebtLists({ debt: real, files: tracked }), [])
})

test('体检三个数：过了复查日的条数、相对 base 增删的号', () => {
  const base = data([rule({ id: 'A' }), rule({ id: 'B' })])
  const now = data([rule({ id: 'A', review_on: '2027-01-01' }), rule({ id: 'C', review_on: '2026-11-01' })])
  const h = ruleHealth(now, { today: '2026-12-12', baseData: base })
  assert.deepEqual(h.overdue, ['C'])
  assert.deepEqual(h.added, ['C'])
  assert.deepEqual(h.removed, ['B'])
})

// ⑪ 一条规则只有一个家。都用真正本；文件内容在内存里改，不碰磁盘。
const canon = JSON.parse(fs.readFileSync(path.join(repoRoot, 'docs/engineering/rules.json'), 'utf8'))
const onDisk = (file) => fs.readFileSync(path.join(repoRoot, file), 'utf8')
const byId = (id) => canon.rules.find((r) => r.id === id)
const copies = (text, { d = canon, file = 'docs/engineering/design-pipeline.md', ...rest } = {}) => checkSecondCopies({ data: d, files: [file], readFile: () => text, ...rest }).join('\n')

test('第二份：照抄正本 10 个字以上 → 红，说出正本在哪、照抄了几个字；23 条规则条条如此', () => {
  assert.match(copies('只许 git 状态词只有四档：已实现未推送 / 已推送待合入。'), /design-pipeline\.md:1 又写了一份规则 R11：照抄了 \d+ 个字.*正本在 docs\/engineering\/rules\.json 的 R11/)
  for (const r of canon.rules) assert.match(copies(r.rule.replaceAll('**', '')), new RegExp(`又写了一份规则 ${r.id.replace('.', '\\.')}：`), r.id)
  assert.equal(copies('同一件事要指过去，不抄。'), '')
})

test('第二份：换了说法、但用了那条规则独有的词 → 红；同样两个字分属前后两个词 → 不红', () => {
  assert.match(copies('先过分流，再到别的行业找标杆，看它的协议。'), /用了它独有的词「标杆」/)
  assert.match(copies('第一层找跨界的产品。'), /用了它独有的词「跨界」/)
  assert.equal(hasWord('这套按钮跨界面复用', '跨界'), false)
  assert.equal(copies('这套按钮跨界面复用。'), '')
})

test('第二份：换一条规则也成立——状态词在别处改成五档 → 红；在正本里改 → 绿，别处的指路跟着变', () => {
  const file = 'docs/engineering/delivery-and-review.md'
  assert.equal(copies(onDisk(file), { file }), '')
  assert.match(copies(`${onDisk(file)}\n状态词有五档：已实现未推送 / 已推送待合入 / 已合入待验证 / 已验证待发版 / 已解决。\n`, { file }), /又写了一份规则 R11：/)
  const changed = structuredClone(canon)
  Object.assign(changed.rules.find((r) => r.id === 'R11'), { title: '交付（新题目）', rule: byId('R11').rule.replace('已推送待合入', '已推送、待合并') })
  const text = syncPointers(`照${pointerTo(byId('R11'))}办。`, changed)
  assert.equal(text, '照规则 R11「交付（新题目）」办。')
  assert.equal(copies(text, { d: changed }), '')
})

test('旧案重放：d0942530b7（2026-12-24）把找对标的做法写进八处，原句照抄在这里 → 每句都红，都说正本在 P5', () => {
  const old = {
    'docs/engineering-rules.md': '| 做方案（R5.2，建议） | 四层跨界矩阵：L1 机制协议（跨界标杆，核 LICENSE/`package.json`/源码 `file:line`）+ L2 同类取舍 + L3 交互/组件/Icon → L4 收敛（引库/借心智/砍配置包袱/守护城河） |',
    'docs/engineering/agent-orchestration-playbook.md': '- [ ] **四层跨界标杆与源码（R5.2）**：L1 机制协议（跨界标杆，核 LICENSE/`package.json`/源码 `file:line`）+ L2 同类取舍',
    'docs/engineering/design-pipeline.md': '按四层解剖——**L1 底层机制协议**（跨界大用户量标杆）/ **L2 同类业务**（画布/视频同类取舍）',
    'scripts/claude-hooks/self-check.sh': 'PRIOR_TAIL="A/B分流→A走L1机制跨界/L2同类/L3交互组件Icon→L4落点，查 ≥3 个先例记「出处·做法·改了/确认了」入 ★0"',
  }
  for (const [file, line] of Object.entries(old)) assert.match(copies(line, { file }), /又写了一份规则 P5.*正本在 docs\/engineering\/rules\.json 的 P5/, file)
  // 认得出来靠的是 P5 登记的独有词；同一次提交里没用到这些词的句子认不出来，数目写在 PR 正文里。
  assert.equal(copies('**B 单源演进**（根因明确逻辑小修、成熟唯一 owner 扩标准项、死代码清理）免凑外链。'), '')
})

test('第二份：「一张图怎么算过」归出图流程那一份——别处再抄哪一行都红，说出正本在哪；它自己改 → 绿；现在这几处指路不红', () => {
  const home = 'docs/engineering/design-pipeline.md'
  const lines = onDisk(home).split('\n')
  const from = lines.findIndex((l) => l.includes('**④ '))
  const passage = lines.slice(from, lines.indexOf('', from))
  assert.equal(passage.length, 4, '④ 那一段的行数变了，这条测试要重看')
  for (const line of passage) {
    assert.match(copies(line, { file: 'docs/design/new-guide.md' }), /new-guide\.md:1 又写了一份 docs\/engineering\/design-pipeline\.md 里的做法：用了它独有的词.*正本就是那一份/, line)
    assert.equal(copies(line.replace('三个', '五个'), { file: home }), '')
  }
  for (const file of ['docs/README.md', 'docs/design/nomi-design-system.md', 'docs/design/page-design-process.md', 'docs/engineering/codex/templates/ui-mockup.md']) {
    assert.ok(onDisk(file).includes('design-pipeline.md'), `${file} 不再指路，这条就什么都没证明`)
    assert.equal(copies(onDisk(file), { file }), '', file)
  }
  assert.equal(copies('陌生人关系图；色盲评估。', { file: 'docs/design/new-guide.md' }), '')
  // 登记对不上：文件里没有那个词、整份没扫到、正本自己又写、两处共用，都红
  const homes = { files: [home], mustScan: [home] }
  assert.equal(checkSecondCopies({ data: canon, readFile: onDisk, ...homes }).join('\n'), '')
  assert.match(checkSecondCopies({ data: canon, readFile: () => '只剩生人关和盲评。', ...homes }).join('\n'), /里没有「生人试走」，规则 P5 的 details 却说这个词归它/)
  assert.match(checkSecondCopies({ data: canon, readFile: () => null, ...homes }).join('\n'), /里没有「盲评」/)
  const given = (over) => ({ rules: [rule({ id: 'A1', rule: '先看**甲乙**再动手', details: { 'a.md': ['丙丁'] } }), rule({ id: 'B1', rule: '先问**戊己**再动手', ...over })] })
  assert.deepEqual(ownWords(given()).errors, [])
  assert.match(ownWords(given({ rule: '**戊己**里又说丙丁' })).errors.join(), /规则 B1 用了 a\.md 独有的词「丙丁」/)
  assert.match(ownWords(given({ details: { 'b.md': ['丙丁'] } })).errors.join(), /不许两条规则共用一个词/)
})

test('正本改了题目，指路还是旧的 → 红；指到不存在的号 → 红；对得上 → 绿', () => {
  assert.match(copies('照规则 P5「旧题目」办。'), /指路「规则 P5「旧题目」」和正本题目/)
  assert.match(copies('照规则 P99「没有这条」办。'), /指向不存在的规则 P99/)
  assert.equal(copies(`怎么找对标照${pointerTo(byId('P5'))}，这里不另定。`), '')
})

test('正常说话不红：登记表里的「同类问题」、复盘模板里的「先例」（原文从磁盘读）', () => {
  const template = onDisk('docs/engineering/direction-check-template.md').split('\n').filter((l) => l.includes('先例'))
  const disease = canon.rules.map((r) => r.disease).filter((d) => d.includes('同类问题'))
  assert.ok(template.length > 0 && disease.length > 0, '原句不在了，这条测试就什么都没证明')
  for (const line of [...template, ...disease]) assert.equal(copies(line), '', line)
})

test('什么都不查、全部拦下，都红', () => {
  assert.match(checkSecondCopies({ data: canon, files: [], readFile: () => '', mustScan: ['docs/engineering-rules.md'] }).join('\n'), /docs\/engineering-rules\.md 是规矩文件却没扫到/)
  const plain = (over) => ({ rules: [rule({ id: 'A1', rule: '先看**甲乙**再动手' }), rule({ id: 'B1', rule: '先问**丙丁**再动手', ...over })] })
  assert.deepEqual(ownWords(plain()).errors, [])
  assert.match(ownWords(plain({ rule: '没有加粗的词' })).errors.join(), /B1 正文里没有加粗的词/)
  assert.match(ownWords(plain({ rule: '**这一整句话都拿来当独有的词用**' })).errors.join(), /B1 加粗的.*不能当独有的词/)
  assert.match(ownWords(plain({ rule: '也写**甲乙**' })).errors.join(), /不许两条规则共用一个词/)
  assert.match(ownWords(plain({ rule: '**丙丁**里又说甲乙' })).errors.join(), /规则 B1 用了规则 A1 独有的词「甲乙」/)
})

test('扫描范围：换个地方新建规矩文件也扫得到；带日期的记录、证据、测试、生成的抄本不扫', () => {
  const live = ['docs/engineering/new-guide.md', 'docs/research/TEMPLATE.md', '.agents/skills/x/SKILL.md', 'scripts/claude-hooks/new.sh', 'README.md']
  const record = ['docs/plan/2026-12-24-x.md', 'docs/release/0.25.1.md', 'docs/plan/a-evidence/x.md', 'scripts/a.node-test.mjs', 'AGENTS.md', 'docs/engineering/rules.md', 'src/a.ts']
  assert.deepEqual(liveRuleFiles([...live, ...record]), live)
})

test('真仓库：正本之外没有第二份', () => {
  const homes = Object.keys(JSON.parse(onDisk('docs/engineering/rule-homes.json')).files).filter((f) => f !== 'docs/engineering/rules.json')
  const readFile = (f) => (fs.existsSync(path.join(repoRoot, f)) ? onDisk(f) : null)
  assert.deepEqual(checkSecondCopies({ data: canon, files: trackedFiles({ cwd: repoRoot }), readFile, mustScan: homes }), [])
})

test('等量替换或净减少都不能引入新债', () => {
  const debt = { entries: [entry('c.json')] }
  for (const files of [['a.json'], ['a.json', 'b.json']]) {
    const baseDebt = { entries: files.map(f => entry(f)) }
    assert.match(checkDebtLists({ debt, baseDebt, files: ['c.json'] }).join(), /c[.]json 新增债务/)
  }
})

test('债务不能改名为 registry，历史报告可以退出总账', () => {
  const report = 'docs/audit/2026-09-09-ux-experience-merge-baseline.json'
  const baseDebt = { entries: [entry('a.json'), { ...entry(report), gate: '无读者（历史记录）' }] }
  const check = kind => checkDebtLists({
    debt: { entries: [entry('a.json', kind)] }, baseDebt, files: ['a.json', report],
  })
  assert.deepEqual(check('debt'), [])
  assert.match(check('registry').join(), /a[.]json debt → registry/)
})
