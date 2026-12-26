#!/usr/bin/env node
import { makeTempDir } from './_test-temp.mjs'
// 每日雷达 hook 的行为测试。最要紧的几条：
//  · 脚本跑败时输出必须明说「今天没查成」，绝不出现会被读成「没有新东西」的措辞；
//  · 同一天两个不同工作树先后开会话，第二个拿到第一个的摘要（含新增数），不再跑（否则「新反馈」被先开的会话吃掉，
//    后开的协调会话看到「新增 0」）；
//  · hook 不许动工作树里任何文件（git status --porcelain 为空）；
//  · hook 与手动清单共用无参数入口，真实请求边界由 model-radar.node-test.mjs 验证。
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, test } from 'node:test'
import { RADARS, cacheSummary, communityQrLinesOrWhy, competitiveRadarLine, fetchNightlyWalk, fetchRadars, latestCompetitiveReportDate, nightlyWalkLine, radarStateFile, readState, runSession, sessionReport, skillExists, triageLine, tryLock, unlock } from './daily-radar-session.mjs'
import { nightlyCommentMark } from './lib/nightlyIssueComment.mjs'
import { buildIntakeReport } from './lib/intake-radar/aggregate.mjs'
import { writeInbox } from './lib/intake-radar/inbox.mjs'
import { writeState as writeIntakeState } from './lib/intake-radar/store.mjs'
import { renderTerminalSummary } from './lib/intake-radar/render.mjs'

// 没注入读账函数的用例也不碰这台机器上真实的雷达缓存。
process.env.NOMI_INTAKE_CACHE = makeTempDir('nomi-radar-default-cache-')

// 没注入夜跑取数函数的用例也不碰真实 GitHub：PATH 最前放一个一定失败的假 gh。
const FAKE_GH_DIR = makeTempDir('nomi-radar-fake-gh-')
fs.writeFileSync(path.join(FAKE_GH_DIR, 'gh'), '#!/bin/sh\necho "gh: not logged in" >&2\nexit 1\n', { mode: 0o755 })
process.env.PATH = `${FAKE_GH_DIR}${path.delimiter}${process.env.PATH}`

const NOW = new Date(2026, 9, 2, 9, 5) // 2026-10-02 09:05 本机时间
const LATER = new Date(2026, 9, 2, 14, 30)
const allSkills = () => true
const noSkills = () => false
const tmp = (prefix) => makeTempDir(prefix)
const cleanup = (...dirs) => dirs.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true }))

const okRun = (outputs = {}) => async (_root, radar) => ({ status: 0, stdout: outputs[radar.key] ?? `${radar.script} 结果行\n新增 0` })
const failRun = (status = 1, stderr = 'boom') => async () => ({ status, stdout: '', stderr })
const HEALTH_STOP = '停止放量：崩溃率比上一版高出一截'
const healthStopRun = (stdout = `新增反馈 2 条\n${HEALTH_STOP}`) => async (_root, radar) => (radar.key === 'intake' ? { status: 1, stdout, stderr: '' } : { status: 0, stdout: 'ok', stderr: '' })

/** 抓一轮（后台进程做的事）再开一次会话（钩子做的事），缓存在临时目录。state 可带上一次的返回值接着跑。 */
async function runDailyRadar({ root, now, run, state = {}, ...options }) {
  const cache = tmp('nomi-radar-round-')
  const env = { NOMI_INTAKE_CACHE: cache }
  try {
    if (state.radars) fs.writeFileSync(radarStateFile(env), JSON.stringify({ radars: state.radars }))
    await fetchRadars({ root, env, now: () => now, run })
    const radars = readState(radarStateFile(env)).radars
    const text = await sessionReport({ root, now, state: { radars }, ...options })
    return { text, state: { radars } }
  } finally { cleanup(cache) }
}

/** 抓 + 开会话，缓存由调用方持有（连着几轮用）。 */
async function fetchThenOpen({ env, now = () => NOW, run, ...options }) {
  await fetchRadars({ root: '/x', env, now, run })
  return runSession({ root: '/x', env, now, startFetch: () => {}, ...options })
}

describe('官网群码提醒', () => {
  test('官网内容树读不到 → 明说没查成，不抛错', async () => {
    const lines = await communityQrLinesOrWhy(Date.now())
    assert.ok(Array.isArray(lines))
    const broken = await runDailyRadar({ root: '/x', now: NOW, run: okRun(), hasSkill: allSkills, qrLines: async () => ['今天没查成：x'] })
    assert.match(broken.text, /【官网群码】今天没查成/)
  })

  test('到期临近才出一行，平时不出', async () => {
    const quiet = await runDailyRadar({ root: '/x', now: NOW, run: okRun(), hasSkill: allSkills, qrLines: () => [] })
    assert.doesNotMatch(quiet.text, /官网群码/)
    const due = await runDailyRadar({ root: '/x', now: NOW, run: okRun(), hasSkill: allSkills, qrLines: () => ['群码将在 X 过期'] })
    assert.match(due.text, /【官网群码】群码将在 X 过期/)
  })
})

describe('已过期欠账：每次开场现读本检出，不进每日缓存', () => {
  const radar = (root, state) => runDailyRadar({
    root, state, now: NOW, run: okRun(), hasSkill: allSkills,
    fetchNightly: () => ({ ok: true, text: '夜跑摘要' }), qrLines: () => [],
  })
  function fixture(t) {
    const root = tmp('nomi-radar-debts-')
    const previous = process.env.DATED_DEBT_TODAY
    process.env.DATED_DEBT_TODAY = '2026-12-16'
    t.after(() => {
      cleanup(root)
      if (previous === undefined) delete process.env.DATED_DEBT_TODAY
      else process.env.DATED_DEBT_TODAY = previous
    })
    const write = (name, data) => {
      const file = path.join(root, name)
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data))
    }
    const registry = 'docs/engineering/framework-boundaries.json'
    const baseline = 'scripts/framework-boundary-baseline.json'
    const concept = 'docs/engineering/concept-owners/spend.pending.json'
    write('docs/engineering/concept-owners/_meta.json', {})
    const register = (due) => {
      write(registry, { frameworks: [{ id: 'demo' }], referenceConformanceDebt: [{ id: 'ai', due, doc: 'ai.md', plan: 'sdk.md' }] })
      write(baseline, { debt: [{ identity: 'canvas', due, plan: 'canvas.md' }] })
      write(concept, { subject: 'spend.pending', owner: { path: 'spend.ts' }, exception_deadlines: [{ id: 'legacy', due, reason: '待迁移' }] })
    }
    return { root, write, register, registry, baseline, concept }
  }

  test('三本登记逐笔点名，当天到期不报，缓存命中也能看到新增和销账', async (t) => {
    const { root, register } = fixture(t)
    register('2026-12-16')
    const first = await radar(root)
    assert.doesNotMatch(first.text, /已过期欠账/)
    register('2026-12-15')
    const cached = await radar(root, first.state)
    assert.match(cached.text, /2026-10-02 09:05 抓的/)
    assert.match(cached.text, /^【已过期欠账】⚠️ \[已过期\]/)
    assert.match(cached.text, /参考实现对照 ai.*2026-12-15.*owner sdk.md.*ai.md/)
    assert.match(cached.text, /自研债 canvas.*owner canvas.md/)
    assert.match(cached.text, /概念例外 spend.pending#legacy.*owner spend.ts/)
    const expired = cached.text.split('\n').filter(line => line.startsWith('【已过期欠账】'))
    assert.equal(expired.length, 3)
    for (const line of expired) {
      assert.match(line, /2026-12-15.*owner /)
      assert.doesNotMatch(line, /过了 \d+ 天|登记 (?:docs|scripts)\//)
    }
    assert.deepEqual(cached.state, first.state)
    register('2027-01-15')
    assert.doesNotMatch((await radar(root, cached.state)).text, /已过期欠账/)
  })

  test('缺本、坏 JSON、坏日期都明说没查成，别的雷达照常输出', async (t) => {
    const { root, write, register, registry, baseline, concept } = fixture(t)
    for (const damage of [() => {}, () => write(registry, '{'), () => write(baseline, {}), () => write(concept, '{'), () => register('2026-02-30')]) {
      damage()
      const { text } = await radar(root)
      assert.match(text, /【已过期欠账】今天没查成：.+/)
      assert.match(text, /【用户反馈雷达】2026-10-02 09:05 抓的/)
      assert.doesNotMatch(text, /【已过期欠账】.*(?:0 条|没有欠账)/)
      register('2026-12-15')
    }
  })
})

describe('成功', () => {
  test('两个脚本都成功 → 带出结果、哪天几点抓的与「分诊只由协调会话做」', async () => {
    const { text, state } = await runDailyRadar({ root: '/x', now: NOW, run: okRun(), hasSkill: allSkills })
    assert.match(text, /【用户反馈雷达】2026-10-02 09:05 抓的/)
    assert.match(text, /intake:radar 结果行/)
    assert.match(text, /【供应商模型雷达】2026-10-02 09:05 抓的/)
    assert.match(text, /分诊只由协调会话做；其他会话看到不动手、不写待办/)
    assert.equal(state.radars.intake.attempt.ok, true)
    assert.match(state.radars.intake.success.text, /intake:radar 结果行/)
    assert.doesNotMatch(text, /^【每日雷达】/, '当天抓到的，第一行不报停更')
  })
})

describe('失败必须明说，不许说成没有新东西', () => {
  for (const [name, run, expectWhy] of [
    ['退出码非 0', failRun(2), /脚本退出码 2/],
    ['超时', async () => ({ status: null, signal: 'SIGTERM', stdout: '', stderr: '' }), /超时/],
    ['没能启动', async () => ({ status: null, stdout: '', stderr: '', error: Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }) }), /没能启动/],
  ]) {
    test(name, async () => {
      const { text, state } = await runDailyRadar({ root: '/x', now: NOW, run })
      assert.match(text, /^【每日雷达】用户反馈雷达还从没抓到过/)
      assert.match(text, /【用户反馈雷达】还没抓到过/)
      assert.match(text, /【供应商模型雷达】还没抓到过/)
      assert.match(text, expectWhy)
      assert.match(text, /不是没有新东西/)
      assert.doesNotMatch(text, /没有新反馈了|没有新模型了|无新增|一切正常/)
      assert.equal(state.radars.intake.attempt.ok, false)
      assert.equal(state.radars.intake.success, undefined)
    })
  }

  test('失败时把脚本自己的报错尾巴带出来，别吞', async () => {
    const { text } = await runDailyRadar({ root: '/x', now: NOW, run: failRun(1, 'Cloudflare token missing') })
    assert.match(text, /Cloudflare token missing/)
  })

  test('抓失败不盖掉上次成功的结果：摘要和日期原样在，另起一行说这次没成', async () => {
    const first = await runDailyRadar({ root: '/x', now: NOW, run: okRun({ intake: '新增反馈 3 条' }), hasSkill: allSkills })
    const next = await runDailyRadar({ root: '/x', now: new Date(2026, 9, 3, 8, 0), run: failRun(1, 'down'), state: first.state, hasSkill: allSkills })
    assert.deepEqual(next.state.radars.intake.success, first.state.radars.intake.success)
    assert.match(next.text, /【用户反馈雷达】2026-10-02 09:05 抓的[^\n]*\n新增反馈 3 条\n2026-10-03 08:00 那次没查成：脚本退出码 1。上面是更早成功那次的。/)
  })

  test('超过一天没抓到 → 第一行就说几天、下面是哪天的', async () => {
    const first = await runDailyRadar({ root: '/x', now: NOW, run: okRun(), hasSkill: allSkills })
    const yesterday = await runDailyRadar({ root: '/x', now: new Date(2026, 9, 3, 8, 0), run: failRun(), state: first.state, hasSkill: allSkills })
    assert.doesNotMatch(yesterday.text.split('\n')[0], /天没抓到/)
    const later = await runDailyRadar({ root: '/x', now: new Date(2026, 9, 5, 8, 0), run: failRun(), state: first.state, hasSkill: allSkills })
    assert.match(later.text.split('\n')[0], /^【每日雷达】用户反馈雷达已经 3 天没抓到，下面是 2026-10-02 09:05 的；/)
  })
})

describe('版本健康判停的退出码 1 不是脚本报错', () => {
  test('雷达跑完了：记成功、说判停，不说没查成', async () => {
    const { text, state } = await runDailyRadar({ root: '/x', now: NOW, run: healthStopRun(), hasSkill: allSkills })
    assert.match(text, /【用户反馈雷达】.*抓的.*版本健康判停（退出码 1 是这个结论，不是脚本报错）/)
    assert.match(text, /新增反馈 2 条/)
    assert.ok(text.includes(HEALTH_STOP))
    assert.doesNotMatch(text, /那次没查成/)
    assert.equal(state.radars.intake.success.text, `新增反馈 2 条\n${HEALTH_STOP}`)
  })

  test('真实摘要：过真实的报告渲染，最后一行还是判停', async () => {
    const report = buildIntakeReport({ feedbackRecords: [], eventRecords: [], newFeedbackKeys: [], newEventKeys: [], generatedAt: '2026-10-31T11:52:00.000Z', inbox: { rebuilt: false, items: {} } })
    report.versionHealth = {
      current: '0.24.1', previous: '0.24.0', window: { start: '2026-10-25', end: '2026-10-31' },
      launches: { newer: 100, older: 100 }, observedDays: { newer: 7, older: 7 }, notes: [], rows: [],
      stop: true, conclusion: HEALTH_STOP,
    }
    const stdout = renderTerminalSummary(report, { mdPath: 'a.md', jsonPath: 'a.json' })
    const { text, state } = await runDailyRadar({ root: '/x', now: NOW, run: healthStopRun(stdout), hasSkill: allSkills })
    assert.match(text, /【用户反馈雷达】.*版本健康判停/)
    assert.equal(state.radars.intake.attempt.ok, true)
  })

  for (const [name, run] of [
    ['判停那句不在最后一行', healthStopRun(`${HEALTH_STOP}\n后面又打了一行`)],
    ['脚本没有输出', healthStopRun('')],
    ['退出码不是 1', async (_root, radar) => (radar.key === 'intake' ? { status: 2, stdout: HEALTH_STOP, stderr: '' } : { status: 0, stdout: 'ok', stderr: '' })],
  ]) {
    test(`其他退出码 1 照旧算没查成：${name}`, async () => {
      const { state } = await runDailyRadar({ root: '/x', now: NOW, run, hasSkill: allSkills })
      assert.equal(state.radars.intake.attempt.ok, false)
    })
  }

  test('别的雷达碰巧打了同样一句，不算判停', async () => {
    const run = async (_root, radar) => (radar.key === 'models' ? { status: 1, stdout: HEALTH_STOP, stderr: '' } : { status: 0, stdout: 'ok', stderr: '' })
    const { state } = await runDailyRadar({ root: '/x', now: NOW, run, hasSkill: allSkills })
    assert.equal(state.radars.models.attempt.ok, false)
  })
})

describe('两个雷达并行', () => {
  test('两个都先开始、再有任何一个结束', async () => {
    const events = []
    const run = (_root, radar) => new Promise((resolve) => {
      events.push(`start:${radar.key}`)
      setTimeout(() => { events.push(`end:${radar.key}`); resolve({ status: 0, stdout: 'ok' }) }, 20)
    })
    await runDailyRadar({ root: '/x', now: NOW, run })
    assert.deepEqual(events.slice(0, 4).sort(), ['start:docs', 'start:intake', 'start:models', 'start:nightly'])
    assert.ok(events.findIndex((event) => event.startsWith('end:')) === 4)
  })
})

describe('抓和看分开：一台机器一天成功一次，结果放仓库外，会话只读', () => {
  test('开会话不等抓取：立刻给上次成功的摘要和日期，起一次后台抓取', async () => {
    const cache = tmp('nomi-radar-cache-')
    try {
      const env = { NOMI_INTAKE_CACHE: cache }
      await fetchRadars({ root: '/x', env, now: () => NOW, run: okRun({ intake: '新增反馈 3 条' }) })
      const started = []
      const text = await runSession({ root: '/wt', env, now: () => new Date(2026, 9, 3, 8, 0), startFetch: (options) => started.push(options.root), hasSkill: allSkills })
      assert.deepEqual(started, ['/wt'])
      assert.match(text, /【用户反馈雷达】2026-10-02 09:05 抓的[^\n]*\n新增反馈 3 条/)
      assert.match(text, /后台正在抓/)
    } finally { cleanup(cache) }
  })

  test('当天都抓到了：后开的会话看到同一份，不再起抓取', async () => {
    const cache = tmp('nomi-radar-cache-')
    try {
      const env = { NOMI_INTAKE_CACHE: cache }
      await fetchRadars({ root: '/a', env, now: () => NOW, run: okRun({ intake: '新增反馈 3 条' }) })
      let started = 0
      const text = await runSession({ root: '/b', env, now: () => new Date(NOW.getTime() + 5 * 60_000), startFetch: () => { started += 1 } })
      assert.equal(started, 0)
      assert.match(text, /新增反馈 3 条/)
      assert.doesNotMatch(text, /后台正在抓/)
    } finally { cleanup(cache) }
  })

  test('失败的下一轮重试，成功的不重跑；隔天全部重跑', async () => {
    const cache = tmp('nomi-radar-cache-')
    try {
      const env = { NOMI_INTAKE_CACHE: cache }
      await fetchRadars({ root: '/a', env, now: () => NOW,
        run: async (_r, radar) => (radar.key === 'intake' ? { status: 0, stdout: 'A' } : { status: 1, stdout: '', stderr: 'down' }) })
      const calls = []
      await fetchRadars({ root: '/b', env, now: () => LATER, run: async (_r, radar) => { calls.push(radar.key); return { status: 0, stdout: 'B' } } })
      assert.deepEqual(calls.sort(), ['docs', 'models', 'nightly'])
      const nextDay = []
      await fetchRadars({ root: '/c', env, now: () => new Date(2026, 9, 3, 8, 0), run: async (_r, radar) => { nextDay.push(radar.key); return { status: 0, stdout: 'C' } } })
      assert.deepEqual(nextDay.sort(), ['docs', 'intake', 'models', 'nightly'])
      assert.ok(!fs.existsSync(`${radarStateFile(env)}.lock`), '锁用完要放手')
    } finally { cleanup(cache) }
  })

  test('结果在 NOMI_INTAKE_CACHE 指的目录里', async () => {
    const cache = tmp('nomi-radar-cache-')
    try {
      const env = { NOMI_INTAKE_CACHE: cache }
      assert.equal(radarStateFile(env), path.join(cache, 'daily-radar-latest.json'))
      await fetchThenOpen({ env, run: okRun() })
      assert.ok(fs.existsSync(radarStateFile(env)))
    } finally { cleanup(cache) }
  })
})

// —— 真进程：假的雷达脚本放在一个假的仓库根里，钩子和后台抓取都跑脚本本体 ——
const SESSION_SCRIPT = fileURLToPath(new URL('./daily-radar-session.mjs', import.meta.url))
function fakeRepo(body) {
  const root = tmp('nomi-radar-fake-root-')
  for (const file of ['scripts/intake-radar.mjs', 'node_modules/tsx/dist/cli.mjs']) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    fs.writeFileSync(path.join(root, file), `import fs from 'node:fs'\nimport { spawn } from 'node:child_process'\nconst key = process.argv[2] ?? 'intake'\nconst log = (line) => fs.appendFileSync(process.env.NOMI_INTAKE_CACHE + '/calls.log', line + '\\n')\n${body}\n`)
  }
  return root
}
const calls = (cache) => { try { return fs.readFileSync(path.join(cache, 'calls.log'), 'utf8').split('\n').filter(Boolean) } catch { return [] } }
const fakeBin = tmp('nomi-radar-fake-gh-')
fs.writeFileSync(path.join(fakeBin, 'gh'), '#!/bin/sh\necho "error connecting to api.github.com" >&2\nexit 1\n', { mode: 0o755 })
const runScript = (root, cache, args = [], options = {}) => spawn(process.execPath, [SESSION_SCRIPT, ...args], { env: { ...process.env, PATH: `${fakeBin}${path.delimiter}${process.env.PATH}`, CLAUDE_PROJECT_DIR: root, NOMI_INTAKE_CACHE: cache }, ...options })
const SCRIPT_RADARS = RADARS.filter((radar) => radar.script)
const closed = (child) => new Promise((resolve) => child.on('close', resolve))
async function until(check, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs
  while (!check()) {
    if (Date.now() > deadline) return false
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  return true
}
const alive = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }

describe('后台抓取是真进程', { skip: process.platform === 'win32' }, () => {
  test('钩子不等抓取就交卷；杀掉钩子整个进程组后抓取照样跑完落盘', async () => {
    const cache = tmp('nomi-radar-cache-')
    const root = fakeRepo("await new Promise((r) => setTimeout(r, 4000)); log(key); console.log('抓到了 ' + key)")
    try {
      const started = Date.now()
      const hook = runScript(root, cache, [], { detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
      let out = ''
      hook.stdout.on('data', (chunk) => { out += chunk })
      await closed(hook)
      assert.ok(Date.now() - started < 3500, `钩子等了抓取：${Date.now() - started}ms`)
      assert.match(out, /后台正在抓/)
      assert.match(out, /还没抓到过/)
      try { process.kill(-hook.pid, 'SIGKILL') } catch (error) { if (error.code !== 'ESRCH') throw error }
      const file = radarStateFile({ NOMI_INTAKE_CACHE: cache })
      assert.ok(await until(() => SCRIPT_RADARS.every((radar) => readState(file).radars?.[radar.key]?.success) && !fs.existsSync(`${file}.lock`)), '会话没了，抓取也跟着没了')
      assert.match(readState(file).radars.nightly.attempt.detail, /api\.github\.com/, '夜跑和别的雷达走同一个后台抓取')
    } finally { cleanup(cache, root) }
  })

  test('同时起两个后台抓取，整台机器只跑一个', async () => {
    const cache = tmp('nomi-radar-cache-')
    const root = fakeRepo("log(key); await new Promise((r) => setTimeout(r, 1500)); console.log('ok')")
    try {
      await Promise.all([1, 2].map(() => closed(runScript(root, cache, ['--fetch'], { stdio: 'ignore' }))))
      assert.equal(calls(cache).length, SCRIPT_RADARS.length, calls(cache).join(' '))
    } finally { cleanup(cache, root) }
  })

  test('到上限结束整棵进程，记成失败和原因', async () => {
    const cache = tmp('nomi-radar-cache-')
    const root = fakeRepo("const grandchild = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }); log(String(grandchild.pid)); setInterval(() => {}, 1000)")
    const env = { NOMI_INTAKE_CACHE: cache }
    const previous = process.env.NOMI_INTAKE_CACHE
    process.env.NOMI_INTAKE_CACHE = cache
    try {
      await fetchRadars({ root, env, limitMs: 1500 })
      for (const radar of SCRIPT_RADARS) assert.match(readState(radarStateFile(env)).radars[radar.key].attempt.why, /超时（>1\.5s）/)
      const grandchildren = calls(cache).map(Number)
      assert.equal(grandchildren.length, SCRIPT_RADARS.length)
      assert.ok(await until(() => !grandchildren.some(alive), 5000), '孙进程还活着')
    } finally { process.env.NOMI_INTAKE_CACHE = previous; cleanup(cache, root) }
  })
})

describe('hook 不许动工作树', () => {
  test('在一个干净的 git 仓库里跑完，git status --porcelain 为空', async () => {
    const repo = tmp('nomi-radar-repo-')
    const cache = tmp('nomi-radar-cache-')
    try {
      const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
      git('init', '-q')
      git('config', 'user.email', 't@t')
      git('config', 'user.name', 't')
      fs.writeFileSync(path.join(repo, 'README.md'), 'x\n')
      git('add', '-A')
      git('commit', '-q', '-m', 'init')
      const env = { NOMI_INTAKE_CACHE: cache }
      await fetchRadars({ root: repo, env, now: () => NOW, run: okRun() })
      await runSession({ root: repo, env, now: () => LATER, startFetch: () => {} })
      assert.equal(git('status', '--porcelain').trim(), '')
    } finally { cleanup(repo, cache) }
  })

  test('模型雷达钩子只运行默认清单命令，结果写到仓库外', () => {
    const models = RADARS.find((radar) => radar.key === 'models')
    assert.equal(models.script, 'radar:models')
    assert.deepEqual(models.argv, ['node_modules/tsx/dist/cli.mjs', 'scripts/model-radar.ts'])
    const source = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'model-radar.ts'), 'utf8')
    assert.doesNotMatch(source, /SNAPSHOT_DIR,\s*"latest\.json"/, 'latest.json 不能再写进仓库')
  })

  test('切换缓存目录后仍隐藏旧摘要里的自定义绝对路径，保留相对路径与链接', async () => {
    const text = [
      '结果已写 /custom/old-cache/model-radar/latest.json',
      String.raw`失败 D:\Old Cache\custom\daily-radar\report.json`,
      '参考 docs/research/model-radar/kie.json 和 https://example.org/model-radar/help',
    ].join('\n')
    const state = { radars: { models: { success: { at: NOW.toISOString(), text } } } }
    const report = await sessionReport({ root: '/x', now: NOW, state, cacheDir: '/different/cache' })
    assert.doesNotMatch(report, /old-cache|Old Cache|custom/)
    assert.ok(report.includes('结果已写 $NOMI_INTAKE_CACHE/model-radar/latest.json'))
    assert.ok(report.includes(String.raw`失败 $NOMI_INTAKE_CACHE\daily-radar\report.json`))
    assert.ok(report.includes('参考 docs/research/model-radar/kie.json 和 https://example.org/model-radar/help'))
  })

  for (const [root, suffix] of [
    ["/volumes/O'Brien/old-cache", '/model-radar/latest.json'],
    [String.raw`D:\O'Brien Cache\legacy`, String.raw`\daily-radar\report.json`],
    [String.raw`\\NAS\O'Brien Cache`, String.raw`\model-radar\latest.json`],
    ['/volumes/cache`v2', '/model-radar/latest.json'],
    ['D:\\old cache`v2', String.raw`\daily-radar\summary`],
    ["/volumes/Artists'/legacy", '/model-radar/latest.json'],
    [String.raw`D:\Artists'\legacy`, String.raw`\daily-radar\report.json`],
    [String.raw`\\NAS\Artists'\legacy`, String.raw`\model-radar\latest.json`],
    ['/volumes/cache`v2`/legacy', '/model-radar/latest.json'],
    ["/volumes/艺术家'/legacy", '/model-radar/latest.json'],
    ["/volumes/𠮷'/legacy", '/model-radar/latest.json'],
    ["/volumes/Cafe\u0301'/legacy", '/model-radar/latest.json'],
  ]) {
    test(`旧摘要只替换缓存根 ${root}`, async () => {
      const text = `报告 ${root}${suffix}`
      const state = { radars: { models: { success: { at: NOW.toISOString(), text } } } }
      const report = await sessionReport({ root: '/x', now: NOW, state, cacheDir: '/cache' })
      assert.ok(report.split('\n').includes(`报告 $NOMI_INTAKE_CACHE${suffix}`))
    })
  }

  test('普通文件路径与同一行的链接、相对路径和已隐藏的缓存根都保留原文', () => {
    for (const text of [
      "open '/tmp/a' failed, see https://example.org/model-radar/help",
      "open '/tmp/a' failed, see docs/research/model-radar/kie.json",
      'open /tmp/a failed, see $NOMI_INTAKE_CACHE/daily-radar/report.json',
    ]) assert.equal(cacheSummary(text, '/different/cache'), text)
    assert.equal(
      cacheSummary("see /tmp/a '/volumes/x/model-radar/latest.json'", '/different/cache'),
      "see /tmp/a '$NOMI_INTAKE_CACHE/model-radar/latest.json'",
    )
    assert.equal(
      cacheSummary("读取 /tmp/a 失败，详见：'/volumes/x/model-radar/latest.json'", '/different/cache'),
      "读取 /tmp/a 失败，详见：'$NOMI_INTAKE_CACHE/model-radar/latest.json'",
    )
    assert.equal(
      cacheSummary('读取 /tmp/a 失败，详见：`/volumes/x/model-radar/latest.json`', '/different/cache'),
      '读取 /tmp/a 失败，详见：`$NOMI_INTAKE_CACHE/model-radar/latest.json`',
    )
    assert.equal(
      cacheSummary(String.raw`读取 /tmp/a 失败，详见：'D:\x\daily-radar\report.json'`, '/different/cache'),
      String.raw`读取 /tmp/a 失败，详见：'$NOMI_INTAKE_CACHE\daily-radar\report.json'`,
    )
    assert.equal(
      cacheSummary(`报告 "/volumes/Artists '/legacy/model-radar/latest.json"`, '/different/cache'),
      `报告 "$NOMI_INTAKE_CACHE/model-radar/latest.json"`,
    )
  })

  test('32K 个无雷达后缀的路径起点在 5ms 内处理完', () => {
    const text = " /x'".repeat(32 * 1024)
    const start = performance.now()
    const summary = cacheSummary(text, '/different/cache')
    const elapsed = performance.now() - start
    assert.equal(summary, text)
    assert.ok(elapsed < 5, `cacheSummary took ${elapsed}ms`)
  })

  test('缓存摘要、失败详情和旧版会话结果只显示相对缓存位置', async () => {
    const cache = tmp('nomi-radar-cache-')
    const env = { NOMI_INTAKE_CACHE: cache }
    try {
      const latest = path.join(cache, 'model-radar', 'latest.json')
      const run = async (_root, radar) => radar.key === 'docs'
        ? { status: 1, stderr: `cannot write ${latest}` }
        : { status: 0, stdout: `结果已写 ${latest}` }
      const text = await fetchThenOpen({ env, run })
      const state = readState(radarStateFile(env))
      for (const summary of [text, state.radars.models.success.text, state.radars.docs.attempt.detail]) {
        assert.ok(!summary.includes(cache))
        assert.match(summary, /model-radar[\\/]latest\.json/)
      }
      state.radars.models.success.text = '结果已写 /Users/fixture/Library/Caches/nomi-intake/model-radar/latest.json'
      const legacy = await sessionReport({ root: '/x', state, now: NOW })
      assert.doesNotMatch(legacy, /\/Users\/fixture/)
      assert.match(legacy, /model-radar\/latest\.json/)
    } finally { cleanup(cache) }
  })
})

describe('锁', () => {
  const age = (lock, minutes) => { const at = (Date.now() - minutes * 60_000) / 1000; fs.utimesSync(lock, at, at) }

  test('带令牌的活锁沿用进程存活期限，旧令牌不能释放它', () => {
    const lock = path.join(tmp('nomi-radar-lock-'), 'probe.lock')
    assert.equal(tryLock(lock, 'current'), true)
    age(lock, 10)
    unlock(lock, 'old')
    assert.equal(fs.readFileSync(lock, 'utf8'), `${process.pid}:current`)
    assert.equal(tryLock(lock, 'next'), false)
    unlock(lock, 'current')
    assert.equal(fs.existsSync(lock), false)
  })

  test('持有者还活着：抓十分钟也不算过期；进程没了、超过上限、写坏了才接手', () => {
    const dir = tmp('nomi-radar-lock-')
    const lock = path.join(dir, 'x.lock')
    try {
      assert.equal(tryLock(lock), true)
      assert.equal(tryLock(lock), false)
      age(lock, 10)
      assert.equal(tryLock(lock), false, '抓取上限 30 分钟，跑到一半的锁不能被抢')
      age(lock, 40)
      assert.equal(tryLock(lock), true, '比任何一轮都老的锁是死的（进程号可能被复用）')
      unlock(lock)
      const gone = execFileSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' })
      fs.writeFileSync(lock, gone)
      assert.equal(tryLock(lock), true, '持有者已经没了')
      unlock(lock)
      fs.writeFileSync(lock, '')
      assert.equal(tryLock(lock), false, '刚建还没写进进程号的锁不能抢')
      age(lock, 10)
      assert.equal(tryLock(lock), true)
    } finally { cleanup(dir) }
  })

  test('别人正在抓：这次会话不再起一个，照样给摘要', async () => {
    const cache = tmp('nomi-radar-cache-')
    try {
      const env = { NOMI_INTAKE_CACHE: cache }
      assert.equal(tryLock(`${radarStateFile(env)}.lock`), true)
      let started = 0
      const text = await runSession({ root: '/x', env, now: () => NOW, startFetch: () => { started += 1 } })
      assert.equal(started, 0)
      assert.match(text, /后台正在抓/)
      assert.match(text, /【三日竞品雷达】/)
    } finally { cleanup(cache) }
  })
})

describe('技能在不在：不存在的技能不能叫人去跑；论文雷达不再每日提醒；模型雷达直接指向每日雷达细则', () => {
  const run = async () => ({ status: 0, stdout: '新增 2' })
  const FORBIDDEN = [/nomi-research-radar/, /nomi-model-radar/, /静默跑/]

  test('任何情形下，输出里都不出现「nomi-research-radar」「nomi-model-radar」「静默跑」', async () => {
    for (const hasSkill of [allSkills, noSkills]) {
      const { text } = await runDailyRadar({ root: '/x', now: NOW, run, hasSkill })
      for (const pattern of FORBIDDEN) assert.doesNotMatch(text, pattern, String(pattern))
    }
    const failed = await runDailyRadar({ root: '/x', now: NOW, run: failRun(), hasSkill: allSkills })
    for (const pattern of FORBIDDEN) assert.doesNotMatch(failed.text, pattern, String(pattern))
  })

  test('论文雷达那一行整个没有（按需，不再每日提醒）', async () => {
    const { text } = await runDailyRadar({ root: '/x', now: NOW, run, hasSkill: allSkills })
    assert.doesNotMatch(text, /论文雷达/)
    assert.doesNotMatch(text, /docs\/research\/.*-radar\.md/)
  })

  test('模型雷达：不按技能在不在分支，永远指向每日雷达细则，分诊只由协调会话做', async () => {
    const present = await runDailyRadar({ root: '/x', now: NOW, run, hasSkill: allSkills })
    const missing = await runDailyRadar({ root: '/x', now: NOW, run, hasSkill: noSkills })
    for (const { text } of [present, missing]) {
      assert.match(text, /docs\/engineering\/daily-radars\.md 的分诊规则由协调会话处理/)
    }
    const modelsLine = (text) => text.split('\n').find((line) => line.startsWith('→') && line.includes('daily-radars.md'))
    assert.ok(modelsLine(present.text))
    assert.equal(modelsLine(present.text), modelsLine(missing.text), '有没有技能，模型雷达这句都一样')
  })

  test('用户反馈雷达、三日竞品雷达：技能在且报告新鲜 → 正常；技能不在 → 明说「在这台机器上没有」', async () => {
    const present = await runDailyRadar({
      root: '/x', now: NOW, run, hasSkill: allSkills,
      privateRepo: '/private',
      dirExists: (target) => target === path.join('/private', 'research', 'competitive') || target === path.join('/private', 'research', 'competitive', '2026-09-29', 'report.md'),
      readdir: () => ['2026-09-29'],
    })
    assert.match(present.text, /起 nomi-intake-radar 技能分诊/)
    assert.match(present.text, /【三日竞品雷达】正常（最新报告 2026-09-29，距今 3 天 ≤ 8 天）。只由协调会话做：/)
    assert.match(present.text, /分诊只由协调会话做/)
    assert.match(present.text, /私有仓的 research\/competitive\/.*绝不在公开主仓提交、绝不开公开 PR/)
    const missing = await runDailyRadar({ root: '/x', now: NOW, run, hasSkill: noSkills })
    assert.match(missing.text, /技能 nomi-intake-radar 在这台机器上没有/)
    assert.match(missing.text, /技能 nomi-competitive-radar 在这台机器上没有，今天没查成/)
  })

  test('三日竞品雷达：私有仓没设 / 目录不对 -> 明说今天没查成，不给任何输出位置（绝不落回公开仓）', async () => {
    for (const privateRepo of [undefined, '', '/private']) {
      const { text } = await runDailyRadar({ root: '/x', now: NOW, run, hasSkill: allSkills, privateRepo, dirExists: () => false })
      assert.match(text, /【三日竞品雷达】今天没查成：环境变量 NOMI_PRIVATE_REPO 没设/)
      assert.doesNotMatch(text, /只由协调会话做：首轮检查/)
      assert.doesNotMatch(text, /docs\/research\/competitive|outputs\/competitive-radar/)
    }
  })

  test('skillExists 认三处：仓库 agent-skills、项目 .claude/skills、用户目录 ~/.claude/skills', () => {
    const root = path.join(os.tmpdir(), 'nomi-skill-root')
    const home = path.join(os.tmpdir(), 'nomi-skill-home')
    const at = (...parts) => path.join(...parts, 'SKILL.md')
    assert.equal(skillExists('x', { root, home, exists: () => false }), false)
    for (const found of [at(root, 'agent-skills', 'x'), at(root, '.claude', 'skills', 'x'), at(home, '.claude', 'skills', 'x')]) {
      assert.equal(skillExists('x', { root, home, exists: (file) => file === found }), true, found)
    }
    assert.equal(skillExists('x', { root, home, exists: (file) => file === at(root, 'agent-skills', 'other') }), false)
  })

  test('真实仓库里：hook 还会查的两个技能确实存在', () => {
    const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
    const home = makeTempDir('nomi-empty-home-')
    try {
      assert.equal(skillExists('nomi-intake-radar', { root: repo, home }), true)
      assert.equal(skillExists('nomi-competitive-radar', { root: repo, home }), true)
    } finally { cleanup(home) }
  })
})

describe('三日竞品雷达：8 天新鲜度门岗', () => {
  const CHECK_NOW = new Date(2026, 11, 20, 9, 0) // 2026-12-20 09:00 本机时间
  const makePrivateRepo = (dirs) => {
    const repo = tmp('nomi-private-competitive-')
    const competitiveDir = path.join(repo, 'research', 'competitive')
    fs.mkdirSync(competitiveDir, { recursive: true })
    for (const [name, files] of Object.entries(dirs)) {
      const dir = path.join(competitiveDir, name)
      fs.mkdirSync(dir, { recursive: true })
      for (const file of files) fs.writeFileSync(path.join(dir, file), 'fixture\n')
    }
    return { repo, competitiveDir }
  }

  test('停更（2026-10-28，距 2026-12-20 为 53 天）→ 红：点名停更日期与超过 8 天，不出现「正常」', () => {
    const { repo, competitiveDir } = makePrivateRepo({ '2026-10-28': ['report.md'] })
    try {
      assert.equal(latestCompetitiveReportDate(competitiveDir), '2026-10-28')
      const line = competitiveRadarLine({ hasSkill: true, privateRepo: repo, now: CHECK_NOW })
      assert.match(line, /【三日竞品雷达】红：已停更（最新报告停在 2026-10-28，距今 53 天，超过 8 天阈值）/)
      assert.doesNotMatch(line, /正常/)
    } finally { cleanup(repo) }
  })

  test('新鲜（2026-12-16，4 天）与边界（2026-12-12，恰好 8 天）→ 正常；第 9 天（2026-12-11）→ 红', () => {
    for (const [date, age] of [['2026-12-16', 4], ['2026-12-12', 8]]) {
      const { repo } = makePrivateRepo({ [date]: ['report.md'] })
      try {
        const line = competitiveRadarLine({ hasSkill: true, privateRepo: repo, now: CHECK_NOW })
        assert.match(line, new RegExp(`【三日竞品雷达】正常（最新报告 ${date}，距今 ${age} 天 ≤ 8 天）`))
        assert.match(line, /绝不在公开主仓提交、绝不开公开 PR/)
        assert.doesNotMatch(line, /红：已停更/)
      } finally { cleanup(repo) }
    }
    const { repo } = makePrivateRepo({ '2026-12-11': ['report.md'] })
    try {
      const line = competitiveRadarLine({ hasSkill: true, privateRepo: repo, now: CHECK_NOW })
      assert.match(line, /【三日竞品雷达】红：已停更（最新报告停在 2026-12-11，距今 9 天，超过 8 天阈值）/)
      assert.doesNotMatch(line, /正常/)
    } finally { cleanup(repo) }
  })

  test('未完成目录（只有 checkpoint.md）、.run-lock、非法日历日均不算报告；仍按 2026-10-28 判红', () => {
    const { repo, competitiveDir } = makePrivateRepo({
      '2026-10-28': ['report.md'],
      '2026-12-19': ['checkpoint.md'],
      '.run-lock': ['owner.txt'],
      '2026-02-30': ['report.md'],
    })
    fs.writeFileSync(path.join(competitiveDir, '2026-12-20'), 'not a dir\n')
    try {
      assert.equal(latestCompetitiveReportDate(competitiveDir), '2026-10-28')
      const line = competitiveRadarLine({ hasSkill: true, privateRepo: repo, now: CHECK_NOW })
      assert.match(line, /【三日竞品雷达】红：已停更（最新报告停在 2026-10-28，距今 53 天，超过 8 天阈值）/)
      assert.doesNotMatch(line, /正常/)
    } finally { cleanup(repo) }
  })

  test('目录里没有任何 report.md → 红（不是没有更新）', () => {
    const { repo, competitiveDir } = makePrivateRepo({ '2026-12-19': ['checkpoint.md'] })
    try {
      assert.equal(latestCompetitiveReportDate(competitiveDir), null)
      const line = competitiveRadarLine({ hasSkill: true, privateRepo: repo, now: CHECK_NOW })
      assert.match(line, /【三日竞品雷达】红：私有仓 research\/competitive\/ 里没有找到任何 report\.md（不是没有更新）/)
      assert.doesNotMatch(line, /正常/)
    } finally { cleanup(repo) }
  })
})

describe('待分诊：每次开会话现读，新反馈从哪条分支都漏不掉', () => {
  const pendingRow = (id, date = '2026-10-31') => ({ id, date, surface: 'generation', version: '0.24.0', system: 'win32', firstSeenAt: '2026-10-31T00:00:00.000Z', triagedAt: null, todo: null, duplicateOf: null })
  const withInbox = (items) => {
    const cache = tmp('nomi-radar-cache-')
    writeInbox(cache, { items })
    return cache
  }

  test('triageLine：有几条、最新的编号、怎么出账', () => {
    const cache = withInbox({ 'feedback/a.json': pendingRow('NF-1031-0001'), 'feedback/b.json': pendingRow('NF-1030-0001', '2026-10-30') })
    try {
      const line = triageLine(cache)
      assert.match(line, /【待分诊】2 条还没记进待办/)
      assert.match(line, /NF-1031-0001 NF-1030-0001/)
      assert.match(line, /--triaged <编号…> --todo/)
    } finally { cleanup(cache) }
  })

  test('triageLine：出过账的、重复送达的不算', () => {
    const cache = withInbox({
      'feedback/a.json': { ...pendingRow('a'), triagedAt: '2026-11-01T00:00:00.000Z', todo: 'T-1' },
      'feedback/b.json': { ...pendingRow('b'), duplicateOf: 'a' },
    })
    try {
      assert.equal(triageLine(cache), '【待分诊】0 条（账本更新到哪天不知道）。')
      writeIntakeState(cache, { seenKeys: {}, lastRunAt: new Date(2026, 9, 1, 7, 30).toISOString() })
      assert.equal(triageLine(cache), '【待分诊】0 条（账本更新到 2026-10-01 07:30）。')
    } finally { cleanup(cache) }
  })

  test('triageLine：编号多的时候只列最新几个', () => {
    const items = Object.fromEntries(Array.from({ length: 9 }, (_item, index) => [`feedback/${index}.json`, pendingRow(`NF-${index}`, `2026-10-2${index}`)]))
    const cache = withInbox(items)
    try {
      const line = triageLine(cache)
      assert.match(line, /9 条/)
      assert.match(line, /NF-8 NF-7 NF-6 NF-5 NF-4 …/)
    } finally { cleanup(cache) }
  })

  test('triageLine：账还没建 / 账坏了，都不说成没有', () => {
    const missing = tmp('nomi-radar-cache-')
    const corrupt = tmp('nomi-radar-cache-')
    fs.writeFileSync(path.join(corrupt, 'inbox.json'), '{ not json')
    try {
      for (const cache of [missing, corrupt]) {
        assert.match(triageLine(cache), /不是没有待分诊/)
        assert.doesNotMatch(triageLine(cache), /0 条/)
      }
    } finally { cleanup(missing, corrupt) }
  })

  // 新反馈从哪条分支都漏不掉。分支清单：hook 多一条路，这里就多一行。
  const BRANCHES = [
    { name: '抓到了', run: okRun(), head: /【用户反馈雷达】.*抓的/ },
    { name: '版本健康判停，退出码 1', run: healthStopRun(), head: /【用户反馈雷达】.*版本健康判停/ },
    { name: '脚本报错，退出码 1', run: failRun(1, ''), head: /脚本退出码 1/ },
    { name: '脚本超时', run: async () => ({ status: null, signal: 'SIGTERM', stdout: '', stderr: '' }), head: /超时/ },
    { name: '脚本没能启动', run: async () => ({ status: null, stdout: '', stderr: '', error: Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }) }), head: /没能启动/ },
    { name: '分诊技能不在这台机器上', run: okRun(), hasSkill: noSkills, head: /今天没法按技能分诊/ },
  ]
  for (const branch of BRANCHES) {
    test(`分支都报待分诊：${branch.name}`, async () => {
      const cache = withInbox({ 'feedback/a.json': pendingRow('NF-A') })
      try {
        const text = await fetchThenOpen({ env: { NOMI_INTAKE_CACHE: cache }, run: branch.run, hasSkill: branch.hasSkill ?? allSkills })
        assert.match(text, branch.head)
        assert.match(text, /【待分诊】1 条.*NF-A/)
      } finally { cleanup(cache) }
    })
  }

  test('连着三轮：读到这一轮刚进账的；缓存读到的是现在的数；隔天跑败账上的还在', async () => {
    const cache = tmp('nomi-radar-cache-')
    try {
      const env = { NOMI_INTAKE_CACHE: cache }
      const first = await fetchThenOpen({ env, run: async (_r, radar) => {
        if (radar.key === 'intake') writeInbox(cache, { items: { 'feedback/a.json': pendingRow('NF-A') } })
        return { status: 0, stdout: '新增反馈 1 条' }
      } })
      assert.match(first, /【待分诊】1 条.*NF-A/, '要读到这一轮刚进账的')

      writeInbox(cache, { items: { 'feedback/a.json': pendingRow('NF-A'), 'feedback/b.json': pendingRow('NF-B') } })
      const cached = await runSession({ root: '/b', env, now: () => LATER, startFetch: () => {} })
      assert.match(cached, /2026-10-02 09:05 抓的/)
      assert.match(cached, /【待分诊】2 条/)

      const failed = await fetchThenOpen({ env, now: () => new Date(2026, 9, 3, 8, 0), run: failRun(1, 'Cloudflare 登录过期') })
      assert.match(failed, /2026-10-03 08:00 那次没查成/)
      assert.match(failed, /【待分诊】2 条/)
    } finally { cleanup(cache) }
  })

  test('待分诊行紧跟在用户反馈雷达后面，不混进模型雷达那一段', async () => {
    const { text } = await runDailyRadar({ root: '/x', now: NOW, run: okRun(), hasSkill: allSkills, readTriageLine: () => '【待分诊】3 条' })
    const lines = text.split('\n')
    const at = lines.indexOf('【待分诊】3 条')
    assert.ok(at > lines.findIndex((line) => line.startsWith('【用户反馈雷达】')))
    assert.equal(lines[at + 1].startsWith('【供应商模型雷达】'), true)
  })

  test('真实摘要过 hook 的截断：版本健康块再长，「新增」「待分诊」和报告路径都还在（线上它们被挤没了好几天）', async () => {
    const key = 'feedback/2026-10-31/a.json'
    const report = buildIntakeReport({
      feedbackRecords: [{ key, record: { receivedAt: '2026-10-31T11:51:00.000Z', receipt: 'NF-1031-0001', payload: { manifest: {}, context: {} } } }],
      eventRecords: [],
     
      newFeedbackKeys: [key],
      newEventKeys: [],
      generatedAt: '2026-10-31T11:52:00.000Z',
      inbox: { rebuilt: false, items: { [key]: pendingRow('NF-1031-0001') } },
    })
    // 最坏的版本健康块：很多行，每行都长；判定也长。
    report.versionHealth = {
      current: '0.24.1', previous: '0.24.0', window: { start: '2026-10-25', end: '2026-10-31' },
      launches: { newer: 100, older: 100 }, observedDays: { newer: 7, older: 7 },
      notes: Array.from({ length: 30 }, (_item, index) => `第 ${index} 条说明：${'长'.repeat(80)}`),
      rows: [],
      conclusion: `继续放量：${'原因'.repeat(100)}`,
    }
    const reportPath = '/fixtures/application-cache/nomi-intake/reports/2026-10-31T115200Z'
    const stdout = renderTerminalSummary(report, { mdPath: reportPath + '.md', jsonPath: reportPath + '.json' })
    const { text, state } = await runDailyRadar({ root: '/x', now: NOW, run: async (_r, radar) => ({ status: 0, stdout: radar.key === 'intake' ? stdout : 'ok' }), hasSkill: allSkills, readTriageLine: () => '' })
    for (const summary of [text, state.radars.intake.success.text]) {
      assert.match(summary, /新增反馈 1 条/)
      assert.match(summary, /待分诊 1 条：NF-1031-0001/)
      assert.match(summary, /2026-10-31T115200Z\.md/)
      assert.match(summary, /继续放量/)
    }
  })
})

describe('模型文档漂移（第三个雷达）', () => {
  test('进开工提示，且多给摘要行数；hook 路径只读（不带 --accept）', async () => {
    const docs = RADARS.find((radar) => radar.key === 'docs')
    assert.ok(docs)
    assert.ok(docs.tailLines > 8)
    assert.ok(!docs.argv.includes('--accept'))
    const { text, state } = await runDailyRadar({ root: '/x', now: NOW, run: okRun({ docs: '文档漂移：来源地址 183 个 · 没变 170 · ⚠️ 变了 1' }), hasSkill: allSkills })
    assert.match(text, /【模型文档漂移】.*抓的/)
    assert.match(text, /⚠️ 变了 1/)
    assert.equal(state.radars.docs.attempt.ok, true)
  })

  test('跑败 = 明说今天没查成（不是没有变化），且不影响别的雷达', async () => {
    const run = async (_root, radar) => (radar.key === 'docs' ? { status: 2, stdout: '', stderr: 'fetch failed' } : { status: 0, stdout: 'ok', stderr: '' })
    const { text, state } = await runDailyRadar({ root: '/x', now: NOW, run, hasSkill: allSkills })
    assert.match(text, /【模型文档漂移】还没抓到过/)
    assert.match(text, /【用户反馈雷达】.*抓的/)
    assert.equal(state.radars.docs.attempt.ok, false)
    assert.equal(state.radars.models.attempt.ok, true)
  })
})

// —— 夜跑走查段：用假的 gh 输出（和 scripts/nightly-walk-summary.mjs 写的格式一致）喂三种情况 ——
const NIGHT_NOW = new Date('2026-11-16T01:00:00Z')
const nightBody = (head = '## 【夜跑整体红】：失败率 32.5% > 20%\n\n') => `<!-- nightly-report:start -->\n${head}本夜：[run 555](https://github.com/o/r/actions/runs/555)；SHA 556bc33880528c20535665899d8d1fae399b5f97；2026-11-15T12:34:57.404Z\nNightly walkthroughs: 212/403 passed; 102 failed; 4 skipped.\n应跑 403，实收有效 318；绿 212，跳过 4，缺失 85。\n<!-- nightly-report:end -->`
const redLine = (walk, red, green) => `- tests/ux/${walk}.walk.mjs：首次观测红、基线未知；FAIL x；[日志 a.log][logs-1-1]；首红 SHA ${red} / [run 1][run-1] / 2026-11-14T12:00:00.000Z；上次绿 SHA ${green}；建议主人：协调分诊`
const redComment = (createdAt, ...lines) => ({ createdAt, body: `新增红项（首次观测点，不声明致因提交）：\n${lines.join('\n')}\n\n[run-1]: https://x\n\n${nightlyCommentMark('f'.repeat(64))}` })
const nightRun = (patch) => ({ databaseId: 555, status: 'completed', headSha: '556bc33880528c20535665899d8d1fae399b5f97', createdAt: '2026-11-16T00:30:00Z', ...patch })
const fakeGh = (number, issue, runs = [nightRun()]) => (args) => (args[0] === 'run' ? JSON.stringify(runs)
  : args[1] === 'list' ? JSON.stringify([{ number, title: '【夜跑整体红】夜跑走查失败' }]) : JSON.stringify(issue))

describe('夜跑走查', () => {
  test('有新转红：写出最近一晚结论、应跑/绿/红/缺、名字 + 首红提交 + 上次绿提交、指路句', () => {
    const issue = { body: nightBody(), comments: [
      redComment('2026-11-05T12:00:00Z', redLine('old-one', 'a'.repeat(40), 'b'.repeat(40))),
      redComment('2026-11-14T12:07:50Z', redLine('agent-domain-owners', 'c'.repeat(40), 'unknown'), redLine('agent-process-tone', 'd'.repeat(40), 'e'.repeat(40))),
    ] }
    const got = fetchNightlyWalk({ root: '/x', now: NIGHT_NOW, gh: fakeGh(77, issue) })
    assert.equal(got.ok, true)
    assert.match(got.text, /最近一次跑完：2026-11-15，提交 556bc3388，结论：红/)
    assert.match(got.text, /应跑 403、绿 212、红 102、缺 85/)
    assert.match(got.text, /最近 3 晚新转红 2 条/)
    assert.match(got.text, /- tests\/ux\/agent-domain-owners\.walk\.mjs · ccccccccc · 未知/)
    assert.match(got.text, /- tests\/ux\/agent-process-tone\.walk\.mjs · ddddddddd · eeeeeeeee/)
    assert.doesNotMatch(got.text, /old-one/, '3 晚之前的不列')
  })

  test('没有新转红：明说 0 条，且和「没查成」不是一个说法', () => {
    const got = fetchNightlyWalk({ root: '/x', now: NIGHT_NOW, gh: fakeGh(77, { body: nightBody(''), comments: [{ createdAt: '2026-11-04T11:05:14Z', body: '夜跑已恢复' }] }) })
    assert.equal(got.ok, true)
    assert.match(got.text, /结论：绿/)
    assert.match(got.text, /最近 3 晚新转红：0 条/)
    assert.doesNotMatch(got.text, /没查成/)
  })

  test('取不到：gh 报错 / 没找到问题单 / 格式变了，都是 ok:false 并带原因', async () => {
    const config = path.posix.join('/', 'home', '<fixture>', 'config')
    const boom = () => { throw Object.assign(new Error('x'), { stderr: `gh: not logged in, see ${config} token ghp_test` }) }
    const a = fetchNightlyWalk({ root: '/x', now: NIGHT_NOW, gh: boom })
    assert.equal(a.ok, false)
    assert.equal(a.why, 'gh: not logged in, see <本机路径> token <凭据>')
    const b = fetchNightlyWalk({ root: '/x', now: NIGHT_NOW, gh: () => '[]' })
    assert.equal(b.ok, false)
    assert.match(b.why, /没找到/)
    const c = fetchNightlyWalk({ root: '/x', now: NIGHT_NOW, gh: fakeGh(9, { body: '随便写点什么', comments: [] }) })
    assert.equal(c.ok, false)
    assert.match(c.why, /格式.*对不上/)
    const d = nightlyWalkLine({ number: 9, body: nightBody(), comments: [redComment('2026-11-15T12:00:00Z', '- 乱了：没有约定的字段')], now: NIGHT_NOW })
    assert.equal(d.ok, false, '评论里有「新增红项」却一条都读不出来 = 格式变了，不能当没有')
  })

  test('问题单号不是写死的：换一个号照样取到，且只按标题找、view 用的是找到的号', () => {
    const seen = []
    const gh = (args) => { seen.push(args); return fakeGh(4242, { body: nightBody(), comments: [] })(args) }
    const got = fetchNightlyWalk({ root: '/x', now: NIGHT_NOW, gh })
    assert.equal(got.ok, true)
    assert.match(got.text, /#4242/)
    assert.equal(seen[1][2], '4242')
    assert.deepEqual(seen[2].slice(0, 2), ['run', 'list'])
    assert.ok(seen[0].some((a) => a.includes('夜跑走查失败')))
    assert.ok(!fs.readFileSync(fileURLToPath(new URL('./daily-radar-session.mjs', import.meta.url)), 'utf8').includes('1121'))
  })

  test('新转红超过 12 条：只列 12 条并写「另有 N 条」', () => {
    const lines = Array.from({ length: 15 }, (_, i) => redLine(`w${String(i).padStart(2, '0')}`, 'a'.repeat(40), 'b'.repeat(40)))
    const got = nightlyWalkLine({ number: 1, body: nightBody(), comments: [redComment('2026-11-15T12:00:00Z', ...lines)], now: NIGHT_NOW })
    assert.equal(got.text.split('\n').filter((l) => l.startsWith('- ')).length, 12)
    assert.match(got.text, /另有 3 条/)
  })

  test('当晚还没跑完就明说，不拿前一晚的冒充；跑完了但没写进问题单也明说', () => {
    const issue = { body: nightBody(), comments: [] }
    const yesterday = nightRun({ createdAt: '2026-11-15T03:20:00Z' })
    const running = fetchNightlyWalk({ root: '/x', now: NIGHT_NOW, gh: fakeGh(1, issue, [nightRun({ databaseId: 777, status: 'in_progress', headSha: 'a'.repeat(40) }), yesterday]) })
    assert.match(running.text, /^今晚的还没跑完：2026-11-16（UTC）这一晚（run 777，提交 aaaaaaaaa）。下面是上一次跑完的，不是今晚的。\n最近一次跑完：2026-11-15，提交 556bc3388/)
    const notStarted = fetchNightlyWalk({ root: '/x', now: NIGHT_NOW, gh: fakeGh(1, issue, [yesterday]) })
    assert.match(notStarted.text, /^今晚的还没跑完：[^\n]*定时运行还没起/)
    const unwritten = fetchNightlyWalk({ root: '/x', now: NIGHT_NOW, gh: fakeGh(1, issue, [nightRun({ databaseId: 888 })]) })
    assert.match(unwritten.text, /^今晚的 run 888 已结束，但结果还没写进问题单/)
    const current = fetchNightlyWalk({ root: '/x', now: NIGHT_NOW, gh: fakeGh(1, issue) })
    assert.match(current.text, /^最近一次跑完/)
  })

  test('和别的雷达同一套：带抓的时间；10 分钟后重查；断网保留上次成功的结果和日期并写明这次没抓成', async () => {
    const cache = tmp('nomi-radar-cache-')
    try {
      const env = { NOMI_INTAKE_CACHE: cache }
      let night = { status: 0, stdout: '夜跑摘要行' }
      const fetched = []
      const run = async (_r, radar) => { fetched.push(radar.key); return radar.key === 'nightly' ? night : { status: 0, stdout: 'ok' } }
      const first = await fetchThenOpen({ env, run })
      assert.match(first, /【夜跑走查】2026-10-02 09:05 抓的（gh 只读）：\n夜跑摘要行\n→ 新转红的由协调会话当天定责（走查过时 \/ 产品真坏 \/ 环境），其他会话看到不动手/)

      let started = 0
      const startFetch = () => { started += 1 }
      await runSession({ root: '/x', env, now: () => new Date(2026, 9, 2, 9, 10), startFetch })
      assert.equal(started, 0, '刚查过不重查')
      const later = await runSession({ root: '/x', env, now: () => LATER, startFetch })
      assert.equal(started, 1)
      assert.match(later, /夜跑摘要行\n后台正在重查，下一次开会话看得到。/)
      assert.doesNotMatch(later, /今天的还没抓齐/)

      night = { status: 1, stdout: '', stderr: 'error connecting to api.github.com' }
      fetched.length = 0
      const offline = await fetchThenOpen({ env, run, now: () => LATER })
      assert.deepEqual(fetched, ['nightly'])
      assert.match(offline, /【夜跑走查】2026-10-02 09:05 抓的[^\n]*\n夜跑摘要行\n2026-10-02 \d\d:\d\d 那次没查成：脚本退出码 1。上面是更早成功那次的。\nerror connecting/)

      night = { status: 0, stdout: '新一晚的摘要' }
      const next = await fetchThenOpen({ env, run, now: () => new Date(LATER.getTime() + 60_000) })
      assert.match(next, /新一晚的摘要/)
      assert.doesNotMatch(next, /夜跑摘要行|那次没查成/)
    } finally { cleanup(cache) }
  })

  test('一次都没抓到：不说成「没有新转红」', async () => {
    const { text } = await runDailyRadar({ root: '/x', now: NOW, run: async (_r, radar) => (radar.key === 'nightly' ? { status: 1, stdout: '', stderr: '没找到' } : { status: 0, stdout: 'ok' }) })
    assert.match(text, /【夜跑走查】还没抓到过。\*\*不是没有新东西\*\*——不要说成「没有新转红」/)
    assert.match(text, /那次没查成[^\n]*\n没找到/)
    assert.doesNotMatch(text, /最近 3 晚新转红：0 条/)
  })
})

describe('夜跑走查：只认机器写的评论（带隐藏标记），人写的评论提到「新增红项」不算', () => {
  // 两条都是 #1121 上的原文。旧案：12-15 18:29 人写的说明评论引用了「新增红项」、没有「首红 SHA」，开场雷达整段报「对不上」。
  const human = { createdAt: '2026-12-15T18:29:04Z', body: '说明：上面 12-15 18:17 那条「新增红项」（评论 7745196033，性能场景 74 条）来自 PR #1986 分支上的手动试跑，不是 main 的红项，不算新转红。原因：有个老量具在干净检出里重建 electron 时把 dist 的构建戳抹掉了，后面真 Electron 场景全被「构建产物比源码旧」拒跑；已在 #1986 修掉。#1986 同时改成只有 main 上的定时夜跑才写这张问题单，分支试跑只写本次 run 的汇总。原评论不删。' }
  // 正例：12-16 15:45 机器评论（夜跑汇总写的，末尾带标记），2 条新红。
  const machine = { createdAt: '2026-12-16T15:45:40Z', body: [
    '新增红项（首次观测点，不声明致因提交）：',
    '- tests/ux/agent-errorbar-failure-table.walk.mjs：首次观测红、基线未知；AssertionError [ERR_ASSERTION]: --out 要仓库外的绝对路径；[日志 agent-errorbar-failure-table.walk.mjs.log][logs-49820308325-1]；首红 SHA ed8abd762da97731cc78af56697c3fe50304bbb3 / [run 49820308325][run-49820308325] / 2026-12-16T15:45:34.384Z；上次绿 SHA unknown；建议主人：协调分诊',
    '- tests/ux/generation-lock-exit-late-resend.walk.mjs：首次观测红、基线未知；ExpectError: expect(received).toBe(expected) // Object.is equality；[日志 generation-lock-exit-late-resend.walk.mjs.log][logs-49820308325-1]；首红 SHA ed8abd762da97731cc78af56697c3fe50304bbb3 / [run 49820308325][run-49820308325] / 2026-12-16T15:45:34.384Z；上次绿 SHA 13f1457a322d6ec7087103b36a70a3dc113f4e36；建议主人：协调分诊',
    '',
    '[logs-49820308325-1]: https://github.com/aqm857886159/Nomi/actions/runs/49820308325#artifacts',
    '[run-49820308325]: https://github.com/aqm857886159/Nomi/actions/runs/49820308325',
    '',
    '<!-- nightly-notification:7934b4e9af452d2633ca96a360e8d32a4db08557b209788003ed60cfb1d8b4bd -->',
  ].join('\n') }
  const now = new Date('2026-12-17T01:00:00Z')

  test('旧案：人写的说明评论引用「新增红项」，不再把整段弄成「对不上」；同窗口的机器评论照样读出 2 条新红', () => {
    const got = nightlyWalkLine({ number: 1121, body: nightBody(), comments: [human, machine], now })
    assert.equal(got.ok, true, got.why)
    assert.match(got.text, /最近 3 晚新转红 2 条/)
    assert.match(got.text, /- tests\/ux\/agent-errorbar-failure-table\.walk\.mjs · ed8abd762 · 未知/)
    assert.match(got.text, /- tests\/ux\/generation-lock-exit-late-resend\.walk\.mjs · ed8abd762 · 13f1457a3/)
  })

  test('只有人写评论：是「0 条」，不是「读不懂」', () => {
    const got = nightlyWalkLine({ number: 1121, body: nightBody(), comments: [human], now })
    assert.equal(got.ok, true, got.why)
    assert.match(got.text, /最近 3 晚新转红：0 条/)
  })

  test('带标记但读不出的机器评论照旧报「读不懂」，不说成「没有新红」', () => {
    const broken = { createdAt: '2026-12-16T15:45:40Z', body: `新增红项（首次观测点，不声明致因提交）：\n- 乱了：没有约定的字段\n\n${nightlyCommentMark('a'.repeat(64))}` }
    const got = nightlyWalkLine({ number: 1121, body: nightBody(), comments: [human, broken], now })
    assert.equal(got.ok, false)
    assert.match(got.why, /对不上/)
  })
})

describe('夜跑走查：性能场景冒烟单列', () => {
  test('摘要里性能场景的数和红单列，不混进走查的计数；评论里「性能场景」红项只进性能那一段', () => {
    const body = nightBody().replace('<!-- nightly-report:end -->', 'Perf scenario smoke: 80/82 have data; 2 no-data; 0 missing; 1 need real media (not measured overnight); 3 pending (not in smoke).\n<!-- nightly-report:end -->')
    const perfLine = `- 性能场景 perf-b：首次观测红、基线未知；没采到数据；[日志 a.log][logs-1-1]；首红 SHA ${'c'.repeat(40)} / [run 1][run-1] / 2026-11-14T12:00:00.000Z；上次绿 SHA unknown；建议主人：协调分诊`
    const got = nightlyWalkLine({ number: 1, body, comments: [redComment('2026-11-14T12:07:50Z', redLine('w1', 'a'.repeat(40), 'b'.repeat(40)), perfLine)], now: NIGHT_NOW })
    assert.equal(got.ok, true)
    assert.match(got.text, /应跑 403、绿 212、红 102/)
    assert.match(got.text, /性能场景冒烟（单列，不计入上面的走查数）：有数 80\/82、没数 2、缺 0（另有 1 条需真素材、夜里不量）/)
    assert.match(got.text, /性能场景新转红 1 条[^\n]*\n- perf-b · c{9} · 未知/)
    assert.match(got.text, /新转红 1 条（名字 · 首红提交 · 上次绿提交）：\n- tests\/ux\/w1\.walk\.mjs ·/)
  })
})
