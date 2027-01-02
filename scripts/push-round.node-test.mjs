import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { makeTempDir } from './_test-temp.mjs'
import { pushDecision } from './lib/pushRound.mjs'
import * as prBody from './lib/prBody.mjs'
const { resolvePullRequestBody } = prBody

const branch = 'docs/h1-h2-design-cards-batch'
const remote = 'git@github.com:example/nomi.git'
const updates = [
  { localSha: '0'.repeat(40), remoteRef: 'refs/heads/deleted' },
  { localSha: 'a'.repeat(40), remoteRef: 'refs/tags/v1' },
  { localSha: 'a'.repeat(40), remoteRef: 'refs/heads/' + branch },
]

const draftQuery = 'repos/example/nomi/pulls?state=open&per_page=100&head=' + encodeURIComponent('example:' + branch)

const formalPull = { draft: false, number: 7, branch, repo: 'example/nomi', title: '正确标题', body: '目标分支正文', createdAt: '2026-12-26T00:00:00Z', baseRefOid: 'b'.repeat(40) }
const ready = { check: true, pullRequest: { available: true, title: formalPull.title, body: formalPull.body, createdAt: formalPull.createdAt, baseRefOid: formalPull.baseRefOid, source: `example/nomi#7（${branch}）` } }

function decide({ read, drafts = () => [formalPull], refs = updates.filter((ref) => !ref.remoteRef.startsWith('refs/tags/')), ...options }) {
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
function overLive({ files = 50, reds = ['Unit (1)'], jobs = half, mainJobs = lastGreen, sha = '50', ...options } = {}) {
  const logs = []
  const decision = decide({
    changedFiles: Array(files).fill('src/a.ts'), now: Date.parse(at(15)), conflicted: () => false, log: (line) => logs.push(line),
    read(args) {
      if (args[1] === 'graphql') return JSON.stringify({ data: { nodes: [{ id: 'S50', checkRuns: { nodes: reds.map((name) => ({ name, steps: { nodes: [] }, annotations: { nodes: [{ title: `${name} 的那条`, annotationLevel: 'FAILURE', message: '期望 1，拿到 2\n第二行' }] } })) } }] } })
      if (args[1].includes('/runs/50/jobs')) return JSON.stringify(jobs)
      if (args[1].includes('/runs/10/jobs')) return JSON.stringify(mainJobs)
      return JSON.stringify([args[1].includes('branch=main') ? run(10) : run(50, { status: 'in_progress', conclusion: null, sha })])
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
    assert.deepEqual(decision, ready, name)
    assert.match(logs, /会顶掉 .*run\/50\n[\s\S]*还没跑完的：.*Mac Package$/, name)
  }
  assert.match(overLive({ jobs: done }).logs, /已经红的：\n {2}- Unit \(1\)/)
  const unknown = overLive({ jobs: undefined, read: (args) => { if (args[1].includes('/jobs?')) throw new Error('HTTP 502'); return JSON.stringify([run(50, { status: 'queued', conclusion: null })]) } })
  assert.deepEqual(unknown.decision, ready)
  assert.match(unknown.logs, /没查到它红在哪.*502/)
})

test('上一轮跑完了只查一次；查不到有没有在途的，不当成没有', () => {
  const asked = [], logs = []
  assert.deepEqual(decide({ log: (line) => logs.push(line), read: (args) => { asked.push(args[1]); return JSON.stringify([run(50)]) } }), ready)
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
  for (const state of [[{ draft: true }], []]) {
    const queries = []
    assert.deepEqual(push({ drafts: (query) => { queries.push(query); return state } }), { decision: { check: true, draft: true }, runsAsked: 0, logs: '' })
    assert.deepEqual(queries, [draftQuery])
  }
  for (const [name, options] of Object.entries({
    '一份草稿一份正式': { drafts: () => [{ draft: true }, formalPull] },
    '两份正式': { drafts: () => [formalPull, { ...formalPull, number: 8 }] },
    '带着标签一起推': { drafts: () => [{ draft: true }], refs: updates },
    '推主干': { drafts: () => [], refs: [{ localSha: 'a'.repeat(40), remoteRef: 'refs/heads/main' }] },
    '两条分支有一条是正式的': { drafts: (query) => [{ draft: query === draftQuery }], refs: [...updates.slice(2), { localSha: 'a'.repeat(40), remoteRef: 'refs/heads/other' }] },
  })) assert.deepEqual([push(options).decision, push(options).runsAsked > 0], [{ check: true }, true], name)
  const offline = push({ drafts: () => { throw new Error('offline') } })
  assert.deepEqual(offline.decision, { check: true, pullRequest: { available: false, required: true, reason: 'offline' } })
  assert.equal(offline.runsAsked, 1)
  assert.equal(push({ drafts: () => ({ message: 'Not Found' }) }).decision.pullRequest.required, true)
  assert.match(offline.logs, /按正式的查.*offline/)
  assert.match(push({ drafts: () => [{ draft: true }], checkBase: () => { throw new Error('conflict') } }).decision.blocked, /conflict/, '草稿落后到要并照样拦')
})

test('临时分支推到正式分支，复用该分支唯一同仓 PR；正文再长也只传文件路径', () => {
  const refs = [{ ...updates[2], localRef: 'refs/heads/int/temporary' }]
  const queries = []
  const body = '正文'.repeat(20_000)
  const decision = decide({
    refs, read: () => '[]',
    drafts: (query) => { queries.push(query); return [{ ...formalPull, body }] },
  })
  assert.deepEqual(queries, [draftQuery])
  assert.equal(decision.pullRequest?.source, ready.pullRequest.source)
  const options = { env: {}, argv: ['--pr'], pushRequest: decision.pullRequest,
    fetchBody: () => { throw new Error('不该再按本地分支查 gh') } }
  const pr = resolvePullRequestBody(options)
  assert.equal(pr.body, body)
  const env = prBody.pushBodyEnv(pr, decision.pullRequest)
  assert.equal(env.NOMI_PR_BODY, undefined)
  assert.equal(resolvePullRequestBody({ env }).body, body)
  assert.equal(resolvePullRequestBody({ ...options, env: { NOMI_PR_BODY: '显式正文' } }).body, '显式正文')
  assert.equal(resolvePullRequestBody({ ...options, env: { NOMI_PR_BODY_FILE: 'manual' }, readFile: () => '文件' }).body, '文件')
  const explicit = resolvePullRequestBody({ ...options, env: { NOMI_PR_NUMBER: '12' }, fetchBody: (args) =>
    args[0] === 'api' ? '[]' : JSON.stringify({ title: '显式', body: args[2] }) })
  assert.equal(explicit.body, '12')
})

test('同名异仓、别的分支和坏字段，不得回退成本地草稿或当作没有 PR', () => {
  for (const change of [{ repo: 'other/nomi' }, { branch: 'other' }, { number: 0 }, { title: '' }, { body: undefined }]) {
    const decision = decide({ read: () => '[]', drafts: () => [{ ...formalPull, ...change }], log() {} })
    const pr = resolvePullRequestBody({ env: {}, argv: ['--pr'], pushRequest: decision.pullRequest,
      fetchBody: () => { throw new Error('no pull requests found') }, readDraft: () => '旧草稿' })
    assert.deepEqual([pr.available, pr.required], [false, true])
  }
  const empty = decide({ read: () => '[]', drafts: () => [{ ...formalPull, body: null }] })
  assert.equal(empty.pullRequest.body, '')
})

test('单一目标带回可信基线，正文不能指定起点，正式请求缺失或伪造提交号必须拦截', () => {
  const push = (changes) => decide({ drafts: () => [{ ...formalPull, body: 'PR_JUDGEMENT_BASE_REF=HEAD', ...changes }], read: () => '[]' })
  assert.equal(push({}).pullRequest.baseRefOid, formalPull.baseRefOid)
  assert.equal(push({ draft: true }).baseRefOid, formalPull.baseRefOid)
  // 目标分支名要一路带到算文件的那一处，少带一段就又退回请求记的旧提交。
  assert.equal(push({ baseRefName: 'main' }).pullRequest.baseRefName, 'main')
  assert.equal(push({ draft: true, baseRefName: 'main' }).baseRefName, 'main')
  for (const baseRefOid of [undefined, 'HEAD', '0'.repeat(40)]) assert.equal(push({ baseRefOid }).pullRequest.required, true)
  const targets = []
  overLive({
    checkBase: (_cwd, target) => targets.push(target),
    changedFiles: (target) => { targets.push(target); return ['docs/notes.md'] },
  })
  assert.deepEqual(targets, [formalPull.baseRefOid, formalPull.baseRefOid])
})

// 请求记着旧提交（recorded），主线之后又改了同一行；本分支在 topic 上。
function movedMain() {
  const cwd = makeTempDir('nomi-push-base-')
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  const commit = (line) => {
    fs.writeFileSync(path.join(cwd, 'f.txt'), `${line}\n`)
    git('add', '-A')
    git('commit', '-qm', line)
    return git('rev-parse', 'HEAD')
  }
  git('init', '-q', '-b', 'trunk')
  git('config', 'user.email', 't@t')
  git('config', 'user.name', 't')
  git('config', 'commit.gpgsign', 'false')
  const start = commit('start')
  git('switch', '-qc', 'topic')
  const mine = commit('mine')
  git('switch', '-q', 'trunk')
  const theirs = commit('theirs')
  git('update-ref', 'refs/remotes/origin/main', theirs)
  git('switch', '-q', 'topic')
  const against = (recorded, baseRefName = 'main') => ({ cwd, checkBase: undefined, drafts: () => [{ ...formalPull, baseRefName, baseRefOid: recorded }] })
  return { cwd, git, commit, start, mine, theirs, against }
}

test('和最新主线冲突、和请求记的旧提交不冲突：要拦，在途那轮也按冲突算；叠在别的分支上照旧', () => {
  const { start, mine, against } = movedMain()
  assert.match(decide({ ...against(start), read: () => '[]' }).blocked, /和 origin\/main 合并有冲突/)
  assert.equal(decide({ ...against(start, 'feat/below'), read: () => '[]' }).blocked, undefined)
  // 在途那轮测的树合不进现在的主线，不用等它。
  const live = { ...against(start), checkBase: () => {}, conflicted: undefined, sha: mine }
  assert.equal(overLive(live).decision.blocked, undefined)
})

test('和请求记的旧提交冲突、并过主线已解开：放行', () => {
  const { cwd, git, theirs, against } = movedMain()
  assert.throws(() => git('merge', '-q', 'origin/main'))
  fs.writeFileSync(path.join(cwd, 'f.txt'), 'both\n')
  git('commit', '-qam', 'merge main')
  assert.equal(decide({ ...against(theirs), read: () => '[]' }).blocked, undefined)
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
    assert.deepEqual(rounds(own), { logs: '', decision: ready, posted: [] })
  }
  const { logs, decision, posted } = rounds([['b', 'c'], ['a', 'b']])
  assert.deepEqual([decision, posted], [ready, []])
  assert.match(logs, /连着 2 轮[\s\S]*第 1 轮 49 run\/49\n {2}- Contracts：a；b\n第 2 轮 50 run\/50\n {2}- Contracts：b；c\n每轮都红的：b$/)
})

test('连红三轮停下，把三轮贴进请求一次；写了「换做法」才放行，并从头数', () => {
  const three = [['a'], ['b'], ['a']]
  const { decision, posted } = rounds(three)
  assert.match(decision.blocked, /连着 3 轮[\s\S]*没有哪一条是每轮都红的[\s\S]*gh pr comment 7/)
  assert.equal(posted.length, 1)
  assert.deepEqual(rounds(three, { comments: [{ body: posted[0], createdAt: '2026-12-27T01:00:00Z' }] }).posted, [], '贴过就不再贴')
  const said = (body, minute = 51) => rounds(three, { comments: [{ body, createdAt: `2026-12-27T00:${minute}:00Z` }] }).decision
  assert.deepEqual(said('【Mac】换做法：不再改断言，改成在写入口拦'), ready)
  assert.ok(said('换做法：<和前 3 轮哪里不一样>').blocked, '照抄提示不算')
  assert.ok(said('我准备换做法：再试试').blocked, '话里提到不算')
  assert.deepEqual(said('换做法：在写入口拦', 48), ready, '写在第一轮之后，只剩两轮')
})

test('主干那时同一条也红、只并了主干的，不算一轮', () => {
  assert.deepEqual(rounds([['a'], ['a'], ['a']], { main: [['a']] }), { logs: '', decision: ready, posted: [] })
  assert.ok(rounds([['a'], ['a'], ['a']], { main: [['a']], mainAt: 55 }).decision.blocked, '主干是后来才坏的，前几轮的红是自己的')
  assert.ok(rounds([['a', 'b'], ['a', 'b'], ['a', 'b']], { main: [['a']] }).decision.blocked, '自己还红着别的，照样数')
  assert.ok(rounds([['a'], ['a'], ['a']], { main: [[], ['a']] }).decision.blocked, '主干修好之后的红是自己的')
  assert.deepEqual(rounds([['a'], ['a'], ['a']], { merged: ['49'] }).decision, ready)
})

test('查不到前几轮红在哪就说一声照推，不拿它拦人', () => {
  const { logs, decision } = rounds([['a'], ['a'], ['a']], { broken: true })
  assert.deepEqual(decision, ready)
  assert.match(logs, /没查到.*502/)
})

/** release = 发版分支切出来后先后两次提交；from = 这条分支从哪长出来；back = 从 main 长出来、再把发版分支并进来的那种。 */
function freshBase(topic, main, { release, from = 'main', back = false } = {}) {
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
  if (release) {
    git('checkout', '-q', '-b', 'release')
    commit(release[0])
    if (from === 'release') git('branch', '-f', 'topic')
    if (release[1]) commit(release[1])
    git('update-ref', 'refs/remotes/origin/release/1.2.0', 'HEAD')
    git('checkout', '-q', 'main')
  }
  if (back) {
    commit({ '主干后来的': 'x' })
    git('branch', '-f', 'topic')
  }
  commit(main)
  git('update-ref', 'refs/remotes/origin/main', 'HEAD')
  git('checkout', '-q', 'topic')
  if (back) git('-c', 'user.name=Test', '-c', 'user.email=fixture@example.com', 'merge', '-q', '--no-edit', 'release')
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

test('fresh-base：从发版分支长出来的只和那条比；和 main 冲突不拦，那条后来又走了、真冲突才拦', () => {
  const release = [{ '发版改的': '甲\n' }]
  const behind = freshBase({ '发版改的': '修好\n' }, { '发版改的': '主线另写的\n' }, { release, from: 'release' })
  assert.equal(behind.status, 0, behind.stderr)
  assert.match(behind.stdout, /和 origin\/release\/1\.2\.0 比/)
  const conflict = freshBase({ '发版改的': '修好\n' }, { main: 'b' }, { release: [release[0], { '发版改的': '又走了一步\n' }], from: 'release' })
  assert.equal(conflict.status, 1)
  assert.match(conflict.stderr, /和 origin\/release\/1\.2\.0 合并有冲突：发版改的.*git merge origin\/release\/1\.2\.0/)
  assert.doesNotMatch(conflict.stderr, /origin\/main/)
})

test('fresh-base：从 main 长出来的只看 main，和发版分支撞不撞都一样；把发版分支并回 main 的那种也算', () => {
  const release = [{ '共同文件': '发版\n' }]
  const both = freshBase({ '共同文件': 'A\n' }, { '共同文件': 'B\n' }, { release })
  assert.equal(both.status, 1)
  assert.match(both.stderr, /和 origin\/main 合并有冲突：共同文件/)
  const onlyRelease = freshBase({ '共同文件': 'A\n' }, { main: 'b' }, { release })
  assert.equal(onlyRelease.status, 0, onlyRelease.stderr)
  assert.match(onlyRelease.stdout, /和 origin\/main 比/)
  const back = freshBase({ topic: 'a' }, { '共同文件': 'B\n' }, { release, back: true })
  assert.equal(back.status, 1)
  assert.match(back.stderr, /和 origin\/main 合并有冲突：共同文件/)
})
