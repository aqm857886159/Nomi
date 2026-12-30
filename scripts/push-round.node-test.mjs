import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { makeTempDir } from './_test-temp.mjs'
import { parsePushRefs, pushDecision } from './lib/pushRound.mjs'
import { resolvePullRequestBody } from './lib/prBody.mjs'
import { checkSelfWrittenLine } from './lib/prBodyBlockers.mjs'

const branch = 'docs/h1-h2-design-cards-batch'
const remote = 'git@github.com:example/nomi.git'
const updates = [
  { localSha: '0'.repeat(40), remoteRef: 'refs/heads/deleted' },
  { localSha: 'a'.repeat(40), remoteRef: 'refs/tags/v1' },
  { localSha: 'a'.repeat(40), remoteRef: 'refs/heads/' + branch },
]

const draftQuery = 'repos/example/nomi/pulls?state=open&per_page=100&head=' + encodeURIComponent('example:' + branch)

/** drafts = 这条分支上开着的请求各是不是草稿，默认一份正式的。 */
function decide({ read, drafts = () => [false], refs = updates.filter((ref) => !ref.remoteRef.startsWith('refs/tags/')), ...options }) {
  return pushDecision(refs, 'a'.repeat(40), () => false, {
    remoteUrl: remote, checkBase: () => {},
    read: (args, ...rest) => (args[1].includes('/pulls?') ? JSON.stringify(drafts(args[1])) : read(args, ...rest)),
    ...options,
  })
}

const run = (id, extra) => ({ id, status: 'completed', conclusion: 'success', event: 'pull_request', sha: String(id), at: `2026-12-27T00:${id}:00Z`, url: `run/${id}`, suite: `S${id}`, ...extra })

const at = (minute) => `2026-12-27T01:${String(minute).padStart(2, '0')}:00Z`
const job = (name, status, from, to) => ({ name, status, conclusion: status === 'completed' ? 'success' : null, from: at(from), to: to === undefined ? null : at(to) })
const half = [job('Core Flow Smoke (empty)', 'completed', 0, 5), job('Contracts', 'in_progress', 10), job('Unit (1)', 'completed', 0, 9), job('Unit (2)', 'queued', 20), job('Mac Package', 'in_progress', 0)]
const lastGreen = [job('Contracts', 'completed', 0, 13), job('Unit (1)', 'completed', 0, 12), job('Unit (2)', 'completed', 0, 20)]

/** 上一轮（#50）还在跑时推一次。reds = 已经红的那几台，每台一条。 */
function overLive({ files = 50, reds = ['Unit (1)'], jobs = half, mainJobs = lastGreen, ...options } = {}) {
  const logs = []
  const decision = decide({
    changedFiles: Array(files).fill('src/a.ts'), now: Date.parse(at(15)), conflicted: () => false, log: (line) => logs.push(line),
    read(args) {
      if (args[1] === 'graphql') return JSON.stringify({ data: { nodes: [{ id: 'S50', checkRuns: { nodes: reds.map((name) => ({ name, steps: { nodes: [] }, annotations: { nodes: [{ title: `${name} 的那条`, annotationLevel: 'FAILURE', message: '期望 1，拿到 2\n第二行' }] } })) } }] } })
      if (args[1].includes('/runs/50/jobs')) return JSON.stringify(jobs)
      if (args[1].includes('/runs/10/jobs')) return JSON.stringify(mainJobs)
      return JSON.stringify([args[1].includes('branch=main') ? run(10) : run(50, { status: 'in_progress', conclusion: null })])
    },
    ...options,
  })
  return { decision, logs: logs.join('\n') }
}

test('上一轮在跑：大请求已经有红、单测或静态检查没出完才拦，话里写等哪几台、还要几分钟、红的原文', () => {
  const { blocked } = overLive().decision
  assert.match(blocked, /Contracts、Unit \(2\) 还没出完/, '不等 Mac 打包')
  assert.match(blocked, /大约还要 20 分钟，其中 1 台还没分到机器/)
  assert.match(blocked, /已经红的：\n {2}- Unit \(1\)：Unit \(1\) 的那条\n {4}期望 1，拿到 2\n(?!第二行)/)
  assert.match(blocked, /run\/50$/)
  assert.doesNotMatch(overLive({ mainJobs: [] }).decision.blocked, /大约/, '估不出就不写')
})

test('上一轮在跑，其余的照推，把已经红的和还没跑完的摆出来', () => {
  const done = half.map((one) => (one.name === 'Mac Package' ? one : { ...one, status: 'completed' }))
  for (const [name, options] of Object.entries({
    '不到 50 个文件': { files: 49 },
    '还没有红的': { reds: [] },
    '只红在不拦合并的那台': { reds: ['Core Flow Smoke (used)'] },
    '单测和静态检查都出完了': { jobs: done },
    '那一轮和主干真冲突': { conflicted: (sha) => sha === '50' },
  })) {
    const { decision, logs } = overLive(options)
    assert.deepEqual(decision, { check: true }, name)
    assert.match(logs, /会顶掉 .*run\/50\n[\s\S]*还没跑完的：.*Mac Package$/, name)
  }
  assert.match(overLive({ jobs: done }).logs, /已经红的：\n {2}- Unit \(1\)/)
  const unknown = overLive({ jobs: undefined, read: (args) => { if (args[1].includes('/jobs?')) throw new Error('HTTP 502'); return JSON.stringify([run(50, { status: 'queued', conclusion: null })]) } })
  assert.deepEqual(unknown.decision, { check: true })
  assert.match(unknown.logs, /没查到它红在哪.*502/)
})

test('上一轮跑完了只查一次；查不到有没有在途的，不当成没有', () => {
  const asked = [], logs = []
  assert.deepEqual(decide({ log: (line) => logs.push(line), read: (args) => { asked.push(args[1]); return JSON.stringify([run(50)]) } }), { check: true })
  assert.deepEqual([asked.length, logs], [1, []])
  assert.match(asked[0], /quality-gate\.yml\/runs\?branch=docs%2Fh1-h2-design-cards-batch&/)
  assert.match(decide({ read: () => { throw new Error('offline') } }).blocked, /offline/)
  assert.match(decide({ read: () => '{}' }).blocked, /无法确认/)
  assert.match(decide({ checkBase: () => { throw new Error('conflict') } }).blocked, /conflict/)
})

test('草稿、还没开请求：只看落后，不查在途轮次；有一份正式的、读不到、推主干、带着标签，都按正式的查', () => {
  const push = (options) => {
    const asked = [], logs = []
    const decision = decide({ log: (line) => logs.push(line), read: (args) => { asked.push(args[1]); return '[]' }, ...options })
    return { decision, runsAsked: asked.length, logs: logs.join('\n') }
  }
  for (const state of [[true], []]) {
    const queries = []
    assert.deepEqual(push({ drafts: (query) => { queries.push(query); return state } }), { decision: { check: true, draft: true }, runsAsked: 0, logs: '' })
    assert.deepEqual(queries, [draftQuery])
  }
  for (const [name, options] of Object.entries({
    '一份草稿一份正式': { drafts: () => [true, false] },
    '返回的不是列表': { drafts: () => ({ message: 'Not Found' }) },
    '带着标签一起推': { drafts: () => [true], refs: updates },
    '推主干': { drafts: () => [], refs: [{ localSha: 'a'.repeat(40), remoteRef: 'refs/heads/main' }] },
    '两条分支有一条是正式的': { drafts: (query) => [query === draftQuery], refs: [...updates.slice(2), { localSha: 'a'.repeat(40), remoteRef: 'refs/heads/other' }] },
  })) assert.deepEqual([push(options).decision, push(options).runsAsked > 0], [{ check: true }, true], name)
  const offline = push({ drafts: () => { throw new Error('offline') } })
  assert.deepEqual(offline.decision, { check: true })
  assert.match(offline.logs, /按正式的查.*offline/)
  assert.match(push({ drafts: () => [true], checkBase: () => { throw new Error('conflict') } }).decision.blocked, /conflict/, '草稿落后到要并照样拦')
})

test('推送 SHA:远端分支时，按远端旧头找正文，用新头的实测净增提示，不等新头签字', () => {
  const head = 'a'.repeat(40), old = 'b'.repeat(40), branchName = 'fix/editing-as-drawn'
  const refs = parsePushRefs([head, head, 'refs/heads/' + branchName, old].join(' '))
  for (const [remoteSha, drafts] of [[old, [true]], ['0'.repeat(40), []]]) {
    const backup = [{ ...refs[0], remoteSha }]
    assert.deepEqual(decide({ refs: backup, drafts: () => drafts }), { check: true, draft: true })
  }
  const { pushTarget } = decide({ refs, read: () => '[]' })
  const calls = []
  const pull = {
    title: 'fix: 更新剪辑', body: '自写多 126 行：比较过已有编辑工具，缺少按镜头回执的能力',
    state: 'OPEN', headRefName: branchName, headRefOid: old, isCrossRepository: false,
  }
  const lookup = (extra = {}, env = {}) => resolvePullRequestBody({
    argv: ['--pr'], env, pushTarget, readDraft: () => null,
    fetchBody(args) {
      calls.push(args)
      if (args[2] !== branchName) throw new Error('no pull requests found for branch int/local')
      return JSON.stringify({ ...pull, ...extra })
    },
  })
  const pr = lookup()
  assert.deepEqual(calls.map(args => args.slice(0, 5)), [['pr', 'view', branchName, '--repo', 'example/nomi']])
  assert.equal(pr.body, pull.body)
  const warning = checkSelfWrittenLine(pr.body, { growth: 137, stage: 'push' })
  assert.equal(warning.ok, true)
  assert.match(warning.lines.join(), /⚠.*126.*137/)
  assert.equal(checkSelfWrittenLine(pr.body, { growth: 137, stage: 'merge' }).ok, false)
  for (const other of [{ headRefOid: head }, { headRefName: 'int/local' }, { isCrossRepository: true }, { state: 'CLOSED' }]) {
    assert.equal(lookup(other).required, true)
  }
  assert.equal(lookup({}, { NOMI_PR_BODY: '本次拟用正文' }).body, '本次拟用正文')
  assert.equal(calls.length, 5)
})

// 一份请求的几轮：新的在前，每轮写红了哪几条（空 = 绿）。main 同理。
function rounds(own, { main = [], mainAt = 29, comments = [], merged = [], posted = [], broken = false } = {}) {
  const reds = new Map()
  const runs = (list, event, from) => list.map((what, i) => {
    const id = from - i
    reds.set(`S${id}`, what)
    return run(id, { event, conclusion: what.length ? 'failure' : 'success' })
  })
  const mine = runs(own, 'pull_request', 50), trunk = runs(main, 'push', mainAt)
  const logs = []
  const decision = decide({
    log: line => logs.push(line),
    comment: (number, body) => posted.push(body),
    onlyMainMerged: (older) => merged.includes(older),
    read(args) {
      if (args[0] === 'pr') return JSON.stringify({ number: 7, state: 'OPEN', createdAt: '2026-12-26T00:00:00Z', comments })
      if (args[1] !== 'graphql') return JSON.stringify(args[1].includes('branch=main') ? trunk : mine)
      if (broken) throw new Error('HTTP 502')
      return JSON.stringify({ data: { nodes: JSON.parse(args[3].match(/ids:(\[.*?\])/)[1]).map((id) => ({ id, checkRuns: { nodes: [
        { name: 'Quality Gate', steps: { nodes: [{ name: 'Require every validation surface', conclusion: 'FAILURE' }] }, annotations: { nodes: [] } },
        ...reds.get(id).map((title) => ({ name: 'Contracts', steps: { nodes: [{ name: 'Static', conclusion: 'FAILURE' }] }, annotations: { nodes: [{ title: '', annotationLevel: 'FAILURE' }, { title, annotationLevel: 'FAILURE' }] } })),
      ] } })) } })
    },
  })
  return { logs: logs.join('\n'), decision, posted }
}

test('两轮内修好的不打扰，连红两轮只把红在哪摆出来，照推', () => {
  for (const own of [[['a']], [[], ['a'], ['a'], ['a']], [['a'], [], ['a'], ['a']]]) {
    assert.deepEqual(rounds(own), { logs: '', decision: { check: true }, posted: [] })
  }
  const { logs, decision, posted } = rounds([['b', 'c'], ['a', 'b']])
  assert.deepEqual([decision, posted], [{ check: true }, []])
  assert.match(logs, /连着 2 轮[\s\S]*第 1 轮 49 run\/49\n {2}- Contracts：a；b\n第 2 轮 50 run\/50\n {2}- Contracts：b；c\n每轮都红的：b$/)
})

test('连红三轮停下，把三轮贴进请求一次；写了「换做法」才放行，并从头数', () => {
  const three = [['a'], ['b'], ['a']]
  const { decision, posted } = rounds(three)
  assert.match(decision.blocked, /连着 3 轮[\s\S]*没有哪一条是每轮都红的[\s\S]*gh pr comment 7/)
  assert.equal(posted.length, 1)
  assert.deepEqual(rounds(three, { comments: [{ body: posted[0], createdAt: '2026-12-27T01:00:00Z' }] }).posted, [], '贴过就不再贴')
  const said = (body, minute = 51) => rounds(three, { comments: [{ body, createdAt: `2026-12-27T00:${minute}:00Z` }] }).decision
  assert.deepEqual(said('【Mac】换做法：不再改断言，改成在写入口拦'), { check: true })
  assert.ok(said('换做法：<和前 3 轮哪里不一样>').blocked, '照抄提示不算')
  assert.ok(said('我准备换做法：再试试').blocked, '话里提到不算')
  assert.deepEqual(said('换做法：在写入口拦', 48), { check: true }, '写在第一轮之后，只剩两轮')
})

test('主干那时同一条也红、只并了主干的，不算一轮', () => {
  assert.deepEqual(rounds([['a'], ['a'], ['a']], { main: [['a']] }), { logs: '', decision: { check: true }, posted: [] })
  assert.ok(rounds([['a'], ['a'], ['a']], { main: [['a']], mainAt: 55 }).decision.blocked, '主干是后来才坏的，前几轮的红是自己的')
  assert.ok(rounds([['a', 'b'], ['a', 'b'], ['a', 'b']], { main: [['a']] }).decision.blocked, '自己还红着别的，照样数')
  assert.ok(rounds([['a'], ['a'], ['a']], { main: [[], ['a']] }).decision.blocked, '主干修好之后的红是自己的')
  assert.deepEqual(rounds([['a'], ['a'], ['a']], { merged: ['49'] }).decision, { check: true })
})

test('查不到前几轮红在哪就说一声照推，不拿它拦人', () => {
  const { logs, decision } = rounds([['a'], ['a'], ['a']], { broken: true })
  assert.deepEqual(decision, { check: true })
  assert.match(logs, /没查到.*502/)
})

function freshBase(topic, main) {
  const cwd = makeTempDir('fresh-base-')
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' })
  const commit = (files) => {
    for (const [file, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true })
      fs.writeFileSync(path.join(cwd, file), text)
    }
    git('add', '-A')
    git('-c', 'user.name=Test', '-c', 'user.email=fixture@example.com', 'commit', '-qm', 'fixture')
  }
  git('init', '-q', '-b', 'main')
  commit({ '共同文件': 'a\nb\nc\nd\ne\n' })
  git('branch', 'topic')
  commit(main)
  git('update-ref', 'refs/remotes/origin/main', 'HEAD')
  git('checkout', '-q', 'topic')
  commit(topic)
  const result = spawnSync(process.execPath, [path.resolve(import.meta.dirname, 'check-fresh-base.mjs')], {
    cwd, encoding: 'utf8', env: { ...process.env, CI: 'false' },
  })
  assert.equal(git('status', '--porcelain'), '')
  return result
}

test('fresh-base：两边改了同一个文件但合得出来，照推；改的不是同一处文件也一样', () => {
  for (const [topic, main] of [
    [{ '共同文件': 'A\nb\nc\nd\ne\n' }, { '共同文件': 'a\nb\nc\nd\nE\n' }],
    [{ topic: 'a' }, { main: 'b' }],
  ]) {
    const behind = freshBase(topic, main)
    assert.equal(behind.status, 0, behind.stderr)
    assert.match(behind.stdout, /落后但合得出来/)
  }
})

test('fresh-base：真冲突照拦，话里写出是哪几个文件；路径不同也会冲突', () => {
  const conflict = freshBase({ '共同文件': 'A\n', '另一个 文件': '甲\n', topic: 'a' }, { '共同文件': 'B\n', '另一个 文件': '乙\n' })
  assert.equal(conflict.status, 1)
  assert.match(conflict.stderr, /合并有冲突：(?=.*共同文件)(?=.*另一个 文件)/)
  assert.doesNotMatch(conflict.stderr, /topic/)
  const paths = freshBase({ 'dir/file': 'a' }, { dir: 'b' })
  assert.equal(paths.status, 1)
  assert.match(paths.stderr, /合并有冲突：dir/)
})
