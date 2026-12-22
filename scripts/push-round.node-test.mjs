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

function decide(options) {
  return pushDecision(updates, 'a'.repeat(40), () => false, { remoteUrl: remote, checkBase: () => {}, ...options })
}

function replay(status, reason = '') {
  const logs = []
  const queries = []
  const decision = decide({
    reason, log: line => logs.push(line),
    read(args) {
      assert.deepEqual(args.slice(0, 2), ['run', 'list'])
      assert.equal(args[args.indexOf('--branch') + 1], branch)
      assert.equal(args[args.indexOf('--workflow') + 1], 'quality-gate.yml')
      const selected = args[args.indexOf('--status') + 1]
      queries.push(selected)
      return JSON.stringify(selected === status ? [{ databaseId: 50588918606, status }] : [])
    },
  })
  return { logs, queries, decision }
}

test('a second push is rejected while queued or in progress, a reason is visible in the log', () => {
  for (const status of ['queued', 'in_progress']) {
    assert.match(replay(status, '  ').decision.blocked, /50588918606.*NOMI_PUSH_SUPERSEDE_REASON/)
    const { logs, decision } = replay(status, '修正刚发现的错误')
    assert.deepEqual(decision, { check: true }, '有理由仍要跑快检')
    assert.match(logs.join(' '), /50588918606.*修正刚发现的错误/)
  }
})

test('no active run passes, a query failure cannot masquerade as an empty list', () => {
  assert.deepEqual(replay('completed'), { logs: [], queries: ['queued', 'in_progress'], decision: { check: true } })
  assert.match(decide({ read: () => { throw new Error('offline') } }).blocked, /offline/)
  assert.match(decide({ read: () => '{}' }).blocked, /gh run list/)
  assert.match(decide({ reason: 'fix', checkBase: () => { throw new Error('conflict') } }).blocked, /conflict/)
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
  commit({ '共同文件': 'a\nb\nc\n' })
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

test('fresh-base permits disjoint changes when behind main', () => {
  const behind = freshBase({ topic: 'a' }, { main: 'b' })
  assert.equal(behind.status, 0, behind.stderr)
})

test('fresh-base rejects clean merges with overlapping files and conflicts without identical paths', () => {
  const overlap = freshBase({ '共同文件': 'A\nb\nc\n' }, { '共同文件': 'a\nb\nC\n' })
  assert.equal(overlap.status, 1)
  assert.match(overlap.stderr, /共同文件/)
  const conflict = freshBase({ 'dir/file': 'a' }, { dir: 'b' })
  assert.equal(conflict.status, 1)
  assert.match(conflict.stderr, /冲突/)
})
