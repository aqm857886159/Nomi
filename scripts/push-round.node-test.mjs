import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { makeTempDir } from './_test-temp.mjs'
import { pushDecision } from './lib/pushRound.mjs'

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

function replay(status, reason = '', red = []) {
  const logs = []
  const asked = []
  const decision = decide({
    reason, log: line => logs.push(line),
    read(args) {
      asked.push(args[1])
      if (args[1].includes('/jobs?')) return JSON.stringify(red)
      return JSON.stringify([run(50, { status, conclusion: status === 'completed' ? 'success' : null })])
    },
  })
  return { logs, asked, decision }
}

test('a second push is rejected while queued or in progress, a reason is visible in the log', () => {
  for (const status of ['queued', 'in_progress', 'pending']) {
    assert.match(replay(status, '  ').decision.blocked, /#50 .*NOMI_PUSH_SUPERSEDE_REASON/)
    const { logs, decision } = replay(status, '修正刚发现的错误')
    assert.deepEqual(decision, { check: true }, '有理由仍要跑快检')
    assert.match(logs.join(' '), /#50 .*修正刚发现的错误/)
  }
})

test('在跑的那一轮已经有必过项红了：不用写理由，照推并打印红在哪台', () => {
  const { logs, decision } = replay('queued', '', ['Unit (1)', 'Contracts'])
  assert.deepEqual(decision, { check: true })
  assert.match(logs.join(' '), /#50 .*Unit \(1\)、Contracts/)
})

test('在跑的那一轮还没有必过项红：照拦；只有不拦合并的那台红，不算', () => {
  for (const red of [[], ['Core Flow Smoke (used)']]) assert.match(replay('in_progress', '', red).decision.blocked, /请等本轮结束/)
})

test('no active run passes with one query, a query failure cannot masquerade as an empty list', () => {
  const { logs, asked, decision } = replay('completed')
  assert.deepEqual([logs, decision], [[], { check: true }])
  assert.equal(asked.length, 1)
  assert.match(asked[0], /quality-gate\.yml\/runs\?branch=docs%2Fh1-h2-design-cards-batch&/)
  assert.match(decide({ read: () => { throw new Error('offline') } }).blocked, /offline/)
  assert.match(decide({ read: () => '{}' }).blocked, /无法确认/)
  assert.match(decide({ reason: 'fix', checkBase: () => { throw new Error('conflict') } }).blocked, /conflict/)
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
