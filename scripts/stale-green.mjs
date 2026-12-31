#!/usr/bin/env node
// 这份请求的绿灯还算不算数：node scripts/stale-green.mjs <请求号>
// 退出 0 = 对着的主线没问题；3 = 不算数，要按此刻的主线重查；1 = 没查成，别当它绿过。
//
// 普通两份请求改到同一处会冲突，合不进去。给全仓新上一把锁的不会：它管的是别人的文件，别人也不碰它。
// 2026-12-31：Nomi#2677 给界面样张上锁，绿灯是对着旧主线的；顶栏改动 Nomi#2639 先合了，自动合照样放行，主线红。
// 只认真的多出一把锁：早就有的一块第一次被快照锁住、多出的 check: / test: 命令、多出的 eslint 判据。
// 改旧检查、存量清单、登记表不算：近 30 天 746 份合入重放，算上它们每三份就要重查一份。
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import { gitNameStatus, gitPaths } from './lib/gitPaths.mjs'
import { execGhReadSync, readGhJobLog } from './lib/transientRetry.mjs'

const REPO = 'aqm857886159/Nomi'
const CODE = /^(?:src|electron|scripts|tests|workers)\/.*\.(?:[cm]?[jt]sx?|css)$/
const LINT_HOMES = ['eslint.config.mjs', 'scripts/eslint-rules']
const LINT_RULE = /^\s*(?:selector:|'[^']+': (?:\['error'|'error')|create\b)/

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] })

function commandsAt(cwd, rev) {
  const scripts = JSON.parse(git(cwd, 'show', `${rev}:package.json`)).scripts ?? {}
  return Object.keys(scripts).filter((name) => /^(?:check|test):/.test(name))
}

function lintRulesAt(cwd, rev) {
  const files = gitPaths(['ls-tree', '-r', '--name-only', rev, '--', ...LINT_HOMES], { cwd }).filter((file) => !/[.-]test\./.test(file))
  return files.flatMap((file) => git(cwd, 'show', `${rev}:${file}`).split('\n')).filter((line) => LINT_RULE.test(line)).map((line) => line.trim())
}

/** 早就有的一块，第一次放进快照。新做的一块带着自己的快照来，锁不到别人。 */
function locksExisting(cwd, from, snaps) {
  const homes = new Set(snaps.map((file) => path.posix.dirname(file)))
  const at = (dir) => git(cwd, 'ls-tree', from, '--', dir).trim() !== ''
  return [...homes].some((home) => !at(home) && at(path.posix.dirname(home)))
}

/** 从 from 到 to 改了哪些文件，多出了哪几把管全仓的锁。 */
export function changesBetween(cwd, from, to) {
  const entries = gitNameStatus(['diff', '--name-status', '--no-renames', from, to], { cwd })
  const files = entries.map((entry) => entry.path)
  const locks = []
  const added = (before, after) => { const had = new Set(before); return after.filter((item) => !had.has(item)) }
  if (locksExisting(cwd, from, entries.filter((entry) => entry.status === 'A' && entry.path.endsWith('.snap')).map((entry) => entry.path))) locks.push('第一次锁样子的快照')
  const manifest = entries.find((entry) => entry.path === 'package.json' && entry.status !== 'D')
  if (manifest) locks.push(...added(manifest.status === 'A' ? [] : commandsAt(cwd, from), commandsAt(cwd, to)).map((name) => `新检查 ${name}`))
  if (files.some((file) => LINT_HOMES.some((home) => file === home || file.startsWith(`${home}/`))) && added(lintRulesAt(cwd, from), lintRulesAt(cwd, to)).length) locks.push('新的 eslint 判据')
  return { files, locks }
}

/** own = 请求自己的改动；moved = 它查的那一轮之后主线进来的改动。 */
export function staleReason(own, moved) {
  const code = (change) => change.files.some((file) => CODE.test(file))
  if (own.locks.length && code(moved)) return `它给全仓上了新锁（${own.locks.join('、')}），查过之后主线又进了代码`
  if (moved.locks.length && code(own)) return `它查过之后，主线给全仓上了新锁（${moved.locks.join('、')}）`
  return ''
}

/** 最新一轮检查绿了没有、真正合在哪一版主线上。后一件只有检查日志记着：请求页上的 baseRefOid 每五份错一份（近 60 份实测）。 */
function latestRound(head, read) {
  const api = (path) => read(['api', `repos/${REPO}/${path}`])
  const run = JSON.parse(api(`actions/workflows/quality-gate.yml/runs?head_sha=${head}&event=pull_request&per_page=50`)).workflow_runs
    .filter((item) => item.conclusion !== 'cancelled').sort((a, b) => b.created_at.localeCompare(a.created_at))[0]
  const green = run?.conclusion === 'success'
  const scope = run && JSON.parse(api(`actions/runs/${run.id}/jobs?per_page=100`)).jobs.find((job) => job.name === 'Validation Scope')
  if (!green && scope?.status !== 'completed') return { green, base: null } // 还没跑到定范围那一步
  const merged = scope && /NOMI_HEAD_SHA: ([0-9a-f]{40})/.exec(readGhJobLog(read, REPO, scope.id))?.[1]
  if (!merged) throw new Error(`第 ${run.id} 轮的日志里没写它合在哪一版主线上`)
  return { green, base: JSON.parse(api(`commits/${merged}`)).parents[0].sha }
}

/** green 最新一轮绿没绿；locks 它自己上的新锁；stale 那一轮不算数的原因（算数是空字串）。读不到就抛。 */
export function judgeGreen({ head, cwd = process.cwd(), read = (args) => execGhReadSync(args, { cwd, maxBuffer: 64 * 1024 * 1024 }) }) {
  const { green, base } = latestRound(head, read)
  git(cwd, 'fetch', '-q', '--no-tags', 'origin', '+refs/heads/main:refs/remotes/origin/main', head, ...(base ? [base] : []))
  const main = git(cwd, 'rev-parse', 'origin/main').trim()
  const own = changesBetween(cwd, git(cwd, 'merge-base', main, head).trim(), head)
  return { green, locks: own.locks, stale: base && base !== main ? staleReason(own, changesBetween(cwd, base, main)) : '' }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const pr = process.argv[2]
    if (!/^[1-9]\d*$/.test(pr ?? '')) throw new Error('用法：node scripts/stale-green.mjs <请求号>')
    const head = JSON.parse(execGhReadSync(['pr', 'view', pr, '-R', REPO, '--json', 'headRefOid'])).headRefOid
    const { green, stale } = judgeGreen({ head })
    console.log(`#${pr} 最新一轮${green ? '绿了' : '还没绿'}，${stale ? `不算数：${stale}` : '对着的主线没问题'}`)
    process.exitCode = stale ? 3 : 0
  } catch (error) {
    console.error(`没查成：${String(error.message).split('\n')[0]}`)
    process.exitCode = 1
  }
}
