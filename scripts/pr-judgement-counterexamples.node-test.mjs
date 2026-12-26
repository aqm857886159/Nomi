// 设计卡说「改坏会红」就要有真跑的日志：拿 #1561 当天的正文、方案和真结果，加最近合入的 10 份正文回放。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { makeTempDir } from './_test-temp.mjs'
import replay from './fixtures/counterexample-replay.json' with { type: 'json' }
import { evaluatePrBody } from './pr-body-criteria.mjs'
import { renderCounterexampleLog } from './pr-judgement-evidence-lib.mjs'
import { checkCounterexamples, COUNTEREXAMPLE_EFFECTIVE_FROM, evaluatePrJudgement } from './pr-judgement-lib.mjs'
import { checkList, runCounterexamples } from './run-counterexamples.mjs'

const { pr1561, recent } = replay
const LOG = 'docs/evidence/2026-11-17-x/counterexamples.txt'
const run = (name, broken = 1, restored = 0) => ({ name, command: 'node --test a', edits: [['a.mjs', 'x', 'y']], broken: { exit: broken, output: '✖ 挂了' }, restored: { exit: restored, output: '✔ 过了' } })
const logOf = (runs) => renderCounterexampleLog({ head: 'c68f438bb1', runs })
const real = pr1561.runs.map((item) => ({ ...item, command: 'vitest', edits: item.files.map((file) => [file, 'x', 'y']) }))
const reader = (files) => (file) => files[file] ?? null
const withLog = (body) => body.replace('## 验收证据', `## 验收证据\n- 反例日志：${LOG}`)
const card = (ninth, evidence = `- 反例日志：${LOG}`) => `## 设计卡\n- ★1 要做成什么：写了会红的都真红过\n- ★2 做法：从这一格点的名字出发，去日志里逐条对\n- ★4 影响面：只动合并请求正文的判据，别的都不碰\n- ★9 验收与回滚：${ninth}\n- ★3 边界：生效以前开的请求不追溯，只管新开的\n\n## 验收证据\n${evidence}\n`
const verdict = (body, log) => checkCounterexamples(body, reader({ [LOG]: log, [pr1561.planFile]: pr1561.plan }))
const named = pr1561.plan.replace(/反例（改坏必红）：[^。]*/, `反例：${real.map(({ name }) => name).join('；')}`)

test('#1561 第一版：说了五条改坏必红，没有日志 → 红；附上当天别人的真日志照样红', () => {
  assert.equal(verdict(pr1561.body).ok, false)
  const others = logOf([run('带空格的绝对路径'), run('待删清单')])
  assert.equal(verdict(withLog(pr1561.body), others).ok, false)
  const listed = checkCounterexamples(withLog(pr1561.body), reader({ [LOG]: others, [pr1561.planFile]: named }))
  assert.equal(listed.lines.filter((line) => line.includes('没有跑过的记录')).length, 5)
})

test('#1561 逐条点名、交当天真跑的结果：只揪出从没红过的「词条回来」，另外四条不误伤', () => {
  assert.equal(real.length, 5)
  const { ok, lines } = checkCounterexamples(withLog(pr1561.body), reader({ [LOG]: logOf(real), [pr1561.planFile]: named }))
  assert.equal(ok, false)
  assert.deepEqual(lines.filter((line) => line.startsWith('✖')), ['✖ 反例：「词条回来」改坏了照样绿：这条反例不成立'])
})

test('点了名、每条都有改坏红还原绿的日志 → 绿；短档和标准档一样', () => {
  const body = card('反例：全部拦下；`什么都不做`。回滚：撤这一个提交')
  const log = logOf([run('全部拦下'), run('什么都不做')])
  assert.deepEqual(verdict(body, log), { ok: true, lines: ['✅ 反例：2 条都有改坏红、还原绿的日志'] })
  for (const [path, text, blocked] of [['scripts/a.mjs', log, false], ['scripts/a.mjs', null, true], ['src/a.ts', null, true]]) {
    const result = evaluatePrBody({ body, files: [{ path, status: 'M', additions: 1 }], enforce: true, evidence: { readRaw: reader({ [LOG]: text }) } })
    assert.equal(result.lines.some((line) => line.startsWith('✖ 反例')), blocked, `${path}\n${result.lines.join('\n')}`)
    if (blocked) assert.equal(result.blocked, true)
  }
  // 短档别的项全过，红绿只看这一条
  const short = (text) => evaluatePrBody({ body, files: [{ path: 'docs/a.md', status: 'M', additions: 1 }], enforce: true, evidence: { readRaw: reader({ [LOG]: text }) } })
  assert.equal(short(log).processTier.tier, 'short')
  assert.deepEqual([short(log).blocked, short(null).blocked], [false, true], short(log).lines.join('\n'))
})

test('日志里少一条、改坏照样绿、还原没回绿、手改过、没提交、只给运行号 → 各自红', () => {
  const body = card('反例：甲；乙')
  const good = logOf([run('甲'), run('乙')])
  for (const [log, why] of [
    [logOf([run('甲')]), /「乙」没有跑过的记录/],
    [logOf([run('甲'), run('乙', 0)]), /「乙」改坏了照样绿/],
    [logOf([run('甲'), run('乙'), run('乙', 0)]), /「乙」改坏了照样绿/],
    [logOf([run('甲'), run('乙', 1, 1)]), /「乙」还原后没有回绿/],
    [logOf([run('甲'), run('乙', 0)]).replaceAll('改坏后 exit 0', '改坏后 exit 1'), /校验对不上/],
    ['== 甲\n改坏后 exit 1\n还原后 exit 0\n== 乙\n改坏后 exit 1\n还原后 exit 0\n', /校验对不上/],
    [null, /读不到反例日志/],
  ]) assert.match(verdict(body, log).lines.join('\n'), why)
  assert.match(verdict(card('反例：甲', '- 反例日志：运行 37260114853'), good).lines.join('\n'), /运行号不认/)
  assert.equal(verdict(body, good.replaceAll('\n', '\r\n')).ok, true, 'Windows 换行不算手改')
})

test('没说会红的 ★9 不管：只写回滚、写明没有反例、别的格提到反例', () => {
  for (const body of [card('撤这一个提交', ''), card('没有反例：只改文档', ''), '## 设计卡\n- ★3 边界：反例见下\n- ★9 验收：真窗口走一遍\n', '']) assert.deepEqual(checkCounterexamples(body, reader({})), { ok: true, lines: [] }, body)
})

test('最近合入的 10 份正文：只误伤两份，都是写了会红、没留日志', () => {
  assert.equal(recent.length, 10)
  assert.deepEqual(recent.filter(({ body }) => !checkCounterexamples(body, reader({})).ok).map(({ number }) => number), [2406, 2394])
})

test('生效前开的不追溯；生效后开的、创建时间未知的都判', () => {
  const judge = (createdAt) => evaluatePrJudgement({ body: card('改坏必红', ''), files: [], createdAt, readRaw: reader({}) }).counterexamples.ok
  assert.deepEqual([judge('2026-12-27T23:59:59+08:00'), judge(COUNTEREXAMPLE_EFFECTIVE_FROM), judge(null)], [true, false, false])
})

test('跑反例的脚本：改坏、跑、还原、再跑，记成判据认的日志；名单写错先说清', () => {
  const root = makeTempDir('nomi-counterexample-'), file = path.join(root, 'a.mjs')
  const write = (text) => fs.writeFileSync(file, text)
  write('process.exit(0)')
  const harness = {
    copyRootForTests: () => root,
    withMutation: (edits, body) => { write(edits.reduce((text, [, from, to]) => text.replace(from, to), 'process.exit(0)')); try { return body() } finally { write('process.exit(0)') } },
  }
  const list = [{ name: '甲', edits: [['a.mjs', 'exit(0)', 'exit(3)']], run: 'node a.mjs' }, { name: '改了等于没改', edits: [['a.mjs', 'exit(0)', 'exit( 0)']], run: 'node a.mjs' }]
  const log = logOf(runCounterexamples(list, harness))
  assert.equal(verdict(card('反例：甲'), log).ok, true)
  assert.match(verdict(card('反例：甲；改了等于没改'), log).lines[0], /「改了等于没改」改坏了照样绿/)
  assert.deepEqual(checkList(list), [])
  assert.equal(checkList([{ name: '甲；乙', edits: [], run: '' }]).length, 3)
})
