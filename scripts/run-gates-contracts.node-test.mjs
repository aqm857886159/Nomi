// 每次都要跑的那一串：跑哪几道从 package.json 现算；一轮把红的全报出来；谁动了被测的树就算谁没过。
import assert from 'node:assert/strict'
import test from 'node:test'

import { contractGates, runnerGates, runGateSuite } from './run-gates-contracts.mjs'

/** 收集 runner 的输出，同时假装自己是一堆门岗。 */
function harness(results) {
  const chunks = []
  return {
    write: (text) => chunks.push(text),
    runGate: async (name) => results[name] ?? { code: 0, output: `${name} ok\n` },
    output: () => chunks.join(''),
  }
}

const ACTIONS_ENV = { GITHUB_ACTIONS: 'true' }

test('两个门岗失败时，一轮就把两个都报出来（不再第一个红就停）', async () => {
  const gates = ['check:a', 'check:b', 'check:c', 'check:d']
  const h = harness({
    'check:b': { code: 1, output: 'b line 1\nb 违规：docs/x.md\n' },
    'check:d': { code: 2, output: 'd 违规：src/y.ts\n' },
  })
  const result = await runGateSuite({
    gates,
    runGate: h.runGate,
    write: h.write,
    env: ACTIONS_ENV,
  })

  assert.equal(result.exitCode, 1)
  assert.deepEqual(result.failures.map((failure) => failure.name), ['check:b', 'check:d'])
  const output = h.output()
  assert.match(output, /2 个门岗阻断失败/)
  // 失败清单里两个都在，且各自的输出尾巴可读——不是只给一行「失败了」。
  assert.match(output, /· check:b（退出码 1）/)
  assert.match(output, /· check:d（退出码 2）/)
  assert.match(output, /b 违规：docs\/x\.md/)
  assert.match(output, /d 违规：src\/y\.ts/)
  // 失败之后仍然跑完了后面的门岗（c 在 b 之后）。
  assert.match(output, /✅ check:c/)
})

test('全过时退出 0，且不打注解', async () => {
  const h = harness({})
  const result = await runGateSuite({
    gates: ['check:a', 'check:b'],
    runGate: h.runGate,
    write: h.write,
    env: ACTIONS_ENV,
    readWorktreeSnapshot: () => ({ head: 'af64c5688', status: '' }),
  })

  assert.equal(result.exitCode, 0)
  assert.equal(result.failures.length, 0)
  assert.doesNotMatch(h.output(), /::(?:warning|error)/)
  assert.match(h.output(), /全部门岗通过/)
})

test('a step that succeeds but advances HEAD blocks and is the only step blamed', async () => {
  const h = harness({})
  let head = 'af64c5688'
  const result = await runGateSuite({
    gates: ['check:hook-behavior', 'typecheck'],
    runGate: (name) => {
      if (name === 'check:hook-behavior') head = '0250ecc5e'
      return h.runGate(name)
    },
    readWorktreeSnapshot: () => ({ head, status: '' }),
    write: h.write,
    env: ACTIONS_ENV,
  })

  assert.equal(result.exitCode, 1)
  assert.deepEqual(result.failures.map(({ name }) => name), ['check:hook-behavior'])
  assert.match(h.output(), /❌ check:hook-behavior 篡改了被测仓库工作区或 HEAD/)
  assert.match(h.output(), /HEAD: af64c5688 -> 0250ecc5e/)
  assert.match(h.output(), /✅ typecheck/)
})

test('a successful step changing tracked or non-ignored untracked entries blocks', async () => {
  const h = harness({})
  let status = ' M already-dirty.mjs\n'
  const result = await runGateSuite({
    gates: ['check:generates', 'check:reads'],
    runGate: (name) => {
      if (name === 'check:generates') status += ' M tracked.mjs\n?? generated.mjs\n'
      return h.runGate(name)
    },
    readWorktreeSnapshot: () => ({ head: 'af64c5688', status }),
    write: h.write,
  })

  assert.equal(result.exitCode, 1)
  assert.deepEqual(result.failures.map(({ name }) => name), ['check:generates'])
  assert.match(h.output(), / M tracked\.mjs/)
  assert.match(h.output(), /\?\? generated\.mjs/)
  assert.doesNotMatch(h.output(), /already-dirty\.mjs/)
})

test('在云端，阻断失败逐道报成带名字的注解', async () => {
  const h = harness({ 'check:filesize': { code: 1, output: 'filesize 822>814\n' } })
  await runGateSuite({ gates: ['check:tokens', 'check:filesize'], runGate: h.runGate, write: h.write, env: ACTIONS_ENV })
  assert.deepEqual(h.output().split('\n').filter((line) => line.startsWith('::')), ['::error title=check:filesize::check:filesize 没过。本机重跑：pnpm run check:filesize%0Afilesize 822>814'])
})

test('信号中断当失败处理，不当通过', async () => {
  const h = harness({ 'check:slow': { code: 'signal:SIGKILL', output: '' } })
  const result = await runGateSuite({
    gates: ['check:slow'],
    runGate: h.runGate,
    write: h.write,
    env: {},
  })
  assert.equal(result.exitCode, 1)
})

test('新检查按命令前缀进同一条链，联网报告和发布专用步骤不进门检', () => {
  const scripts = {
    'check:new': 'node x.mjs', 'ci:new': 'node cloud.mjs', 'report:ci-waste': 'node report.mjs',
    'verify:icons': 'node y.mjs', 'gen:ledger': 'node z.mjs', 'lint:ci': 'eslint .', typecheck: 'tsc',
  }
  assert.deepEqual(contractGates(scripts), ['check:new', 'ci:new', 'lint:ci', 'typecheck'])
  assert.deepEqual(contractGates(scripts, { local: true }), ['check:new', 'lint:changed', 'typecheck'])
})

test('云端分两台跑的是同一份名单：合起来不少、不重，认不出的台名直接红', () => {
  const all = contractGates({ 'ci:site': 'x', 'check:a': 'y', 'ci:design-lab': 'z' })
  const site = runnerGates(all, 'site')
  const rest = runnerGates(all, 'contracts')
  assert.deepEqual(site, ['ci:site'])
  assert.deepEqual([...site, ...rest].toSorted(), all.toSorted())
  assert.equal(new Set([...site, ...rest]).size, all.length)
  assert.deepEqual(runnerGates(all, undefined), all)
  assert.throws(() => runnerGates(all, 'sites'), /不认识/)
  assert.throws(() => runnerGates(['check:a'], 'site'), /一道检查都没分到/)
})
