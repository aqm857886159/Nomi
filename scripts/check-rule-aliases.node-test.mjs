// check:rule-aliases 的红证（R17：只验过绿的门岗不算门岗）。五件事各有一条阳性对照。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { trackedFiles } from './lib/gitPaths.mjs'
import { fileURLToPath } from 'node:url'
import { evaluate, collectReferences, makeEnforcementChecker, ruleHealth, checkReviews, checkRuleHomes, checkDebtLists } from './check-rule-aliases.mjs'
import { renderView } from './gen-rules-view.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const rule = (over = {}) => ({
  id: 'X1',
  aliases: [],
  rule: '一句话',
  disease: '病',
  enforcement: ['gate:check:x'],
  evidence: '证据',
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
  const tracked = ['docs/fixes/2026-09-02-x-baseline.root-cause.json', 'docs/engineering/concept-owners/boundaries/2026-09-02-x-baseline.json', 'docs/evidence/w1/baseline.json', 'tests/ux/perf-results/canvas-baseline-hot.json', 'src/walkAllowlist.cjs']
  assert.deepEqual(checkDebtLists({ debt: { entries: [] }, files: tracked }), [])
  assert.match(checkDebtLists({ debt: null, files: tracked }).join('\n'), /缺 docs\/engineering\/debt-lists\.json/)
  assert.notEqual(checkDebtLists({ debt: { entries: [] }, files: ['scripts/a-baseline.json'] }).length, 0)
  assert.notEqual(checkDebtLists({ debt: { entries: [] }, files: ['docs/engineering/concept-owners/x.some-baseline.json'] }).length, 0)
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
