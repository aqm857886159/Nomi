#!/usr/bin/env node
// 这份请求的绿灯还算不算数：node scripts/stale-green.mjs <请求号>
// 两道：这里的新锁重放；merge:pr 真合之前还会用 trialMerge 试合到此刻的主线跑类型检查。
// 退出 0 = 对着的主线没问题；3 = 不算数，要按此刻的主线重查；1 = 没查成，别当它绿过。
//
// 普通两份请求改到同一处会冲突，合不进去。给全仓新上一把锁的不会：它管的是别人的文件，别人也不碰它。
// 2026-12-31：Nomi#2677 给界面样张上锁，绿灯是对着旧主线的；顶栏改动 Nomi#2639 先合了，自动合照样放行，主线红。
// 只认真的多出一把锁：早就有的一块第一次被快照锁住、多出的 check: / test: 命令、多出的 eslint 判据。
// 改旧检查、存量清单、登记表不算：近 30 天 746 份合入重放，算上它们每三份就要重查一份。
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import { makeTempDir } from './_test-temp.mjs'
import { gitNameStatus, gitPaths } from './lib/gitPaths.mjs'
import { toPosix } from './lib/repoPaths.mjs'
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
export const touchesCode = (change) => change.files.some((file) => CODE.test(file))

export function staleReason(own, moved) {
  const code = touchesCode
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

/** 把一棵树摊到临时目录里跑类型检查。锁文件和本机装好的那份一样就借用，不一样才装。 */
function typecheckTree(cwd, tree) {
  const scratch = makeTempDir('trial-')
  const dir = path.join(scratch, 'tree')
  try {
    const env = { ...process.env, GIT_INDEX_FILE: path.join(scratch, 'index') }
    execFileSync('git', ['read-tree', tree], { cwd, env })
    execFileSync('git', ['checkout-index', '-a', `--prefix=${toPosix(dir)}/`], { cwd, env })
    const read = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null)
    const installed = read(path.join(cwd, 'node_modules', '.pnpm', 'lock.yaml'))
    if (installed !== null && installed === read(path.join(dir, 'pnpm-lock.yaml'))) {
      fs.symlinkSync(path.resolve(cwd, 'node_modules'), path.join(dir, 'node_modules'), 'junction')
    } else {
      execFileSync('pnpm', ['install', '--frozen-lockfile', '--prefer-offline', '--ignore-scripts'], { cwd: dir, stdio: 'inherit', shell: process.platform === 'win32' })
    }
    const run = spawnSync(process.execPath, ['scripts/typecheck.mjs'], { cwd: dir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    if (run.error) throw run.error
    if (run.status === 0) return null
    const output = `${run.stdout}${run.stderr}`
    const errors = [...new Set(output.split('\n').map((line) => line.trim()).filter((line) => /error TS\d+/.test(line)))]
    return errors.length ? errors : output.trim().split('\n').slice(-20)
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true })
  }
}

/** 报错的文件是主线里哪几份动的；报错落在请求自己的文件上时查不出，就列绿了以后进来的全部。 */
function arrivals(cwd, base, main, errors) {
  const files = [...new Set(errors.map((line) => /^(.+?)\(\d+,\d+\): error/.exec(line)?.[1]).filter(Boolean))]
  const subjects = (paths) => git(cwd, 'log', '--first-parent', '--format=%h %s', `${base}..${main}`, '--', ...paths).split('\n').filter(Boolean)
  const hit = files.length ? subjects(files) : []
  return hit.length ? `主线里动过报错文件的：\n  ${hit.join('\n  ')}` : `绿了以后进主线的：\n  ${subjects([]).slice(0, 15).join('\n  ')}`
}

/**
 * 绿灯之后主线又动过，就把这份试合到此刻的主线上跑一遍类型检查。返回不能合的原因，能合是空字串。
 * Nomi#2771 × Nomi#2779：文字不冲突、没人上锁，一份给类型加了必填项、另一份新用了它，合起来才红。
 */
export function trialMerge({ head, base, main, cwd = process.cwd(), log = console.log }) {
  if (base === main) return ''
  let tree
  try {
    tree = git(cwd, 'merge-tree', '--write-tree', '-z', '--name-only', '--no-messages', main, head).split('\0')[0]
  } catch (error) {
    if (error.status !== 1) throw error
    return `和此刻的主线合不到一起，冲突在：${String(error.stdout).split('\0').slice(1).filter(Boolean).join('、')}`
  }
  log(`绿灯之后主线又动了，试合到 ${main.slice(0, 9)} 上跑类型检查…`)
  const errors = typecheckTree(cwd, tree)
  if (errors) {
    const shown = errors.slice(0, 12).join('\n  ')
    if (typecheckTree(cwd, `${main}^{tree}`)) return `主线自己就过不了类型检查（${main.slice(0, 9)}），先修主线。试合报的是：\n  ${shown}`
    return `试合到此刻的主线，类型检查红：\n  ${shown}\n${arrivals(cwd, base, main, errors)}`
  }
  git(cwd, 'fetch', '-q', '--no-tags', 'origin', '+refs/heads/main:refs/remotes/origin/main')
  return git(cwd, 'rev-parse', 'origin/main').trim() === main ? '' : '试合期间主线又进了东西，再跑一次'
}

/** green 最新一轮绿没绿；base 那一轮对着的主线；main 此刻的主线；stale 那一轮不算数的原因（算数是空字串）。读不到就抛。 */
export function judgeGreen({ head, cwd = process.cwd(), read = (args) => execGhReadSync(args, { cwd, maxBuffer: 64 * 1024 * 1024 }) }) {
  const { green, base } = latestRound(head, read)
  git(cwd, 'fetch', '-q', '--no-tags', 'origin', '+refs/heads/main:refs/remotes/origin/main', head, ...(base ? [base] : []))
  const main = git(cwd, 'rev-parse', 'origin/main').trim()
  const own = changesBetween(cwd, git(cwd, 'merge-base', main, head).trim(), head)
  return { green, base, main, stale: base && base !== main ? staleReason(own, changesBetween(cwd, base, main)) : '' }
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
