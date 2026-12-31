#!/usr/bin/env node
// 唯一的发布比例写入边界。公开变更必须显式 --yes；默认只读计划。
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import { fileURLToPath } from 'node:url'
import yaml from 'js-yaml'
import { releaseManifest } from './prepare-release-showcase.mjs'
import { installers, GITHUB_RELEASES, LATEST_API_PATH, RELEASES_PATH, SITE } from './marketing/downloads.mjs'
import { makeTempDir } from './_test-temp.mjs'
import { execGhReadSync, execGhWriteSync, retryTransientSync } from './lib/transientRetry.mjs'

export const METADATA = ['latest.yml', 'latest-mac.yml']
export function percentage(value) {
  if (!/^(?:[1-9]\d?|100)$/.test(String(value ?? ''))) throw new Error('首批比例必须显式提供 1–100 的整数')
  return Number(value)
}
function document(text, version) {
  const doc = yaml.load(text)
  if (!doc || typeof doc !== 'object' || Array.isArray(doc) || doc.version !== version || !Array.isArray(doc.files) || !doc.files.length) throw new Error('更新元数据必须是目标版本的 mapping，且含 files')
  return doc
}
export function rewriteMetadata(text, value, version, showcase) {
  const doc = document(text, version)
  doc.stagingPercentage = percentage(value)
  if (showcase) doc.releaseShowcase = showcase
  return yaml.dump(doc, { lineWidth: -1, noRefs: true })
}
const sha256 = text => crypto.createHash('sha256').update(text).digest('hex')
export function planMetadata(files, value, version, showcase) {
  const next = {}
  const changes = []
  for (const name of METADATA) {
    if (typeof files[name] !== 'string') throw new Error(`缺少 ${name}`)
    const old = document(files[name], version)
    next[name] = rewriteMetadata(files[name], value, version, showcase)
    changes.push({ name, before: old.stagingPercentage ?? '未设置', after: percentage(value) })
  }
  if (typeof files['SHA256SUMS.txt'] !== 'string') throw new Error('缺少 SHA256SUMS.txt')
  // 只替换元数据两行；安装包哈希原样保留，并先核对下载的旧元数据。
  let sums = files['SHA256SUMS.txt']
  for (const name of METADATA) {
    const lines = sums.split('\n').filter(line => line.endsWith(`  ${name}`))
    if (lines.length !== 1 || lines[0] !== `${sha256(files[name])}  ${name}`) throw new Error(`${name} 原校验和不匹配`)
    sums = sums.replace(lines[0], `${sha256(next[name])}  ${name}`)
  }
  next['SHA256SUMS.txt'] = sums
  return { files: next, changes: [...changes, { name: 'SHA256SUMS.txt', before: sha256(files['SHA256SUMS.txt']), after: sha256(sums) }] }
}
function readFiles(dir) {
  return Object.fromEntries([...METADATA, 'SHA256SUMS.txt'].map(name => [name, fs.readFileSync(path.join(dir, name), 'utf8')]))
}
const stable = release => Number.isSafeInteger(release?.id) && release.id > 0 &&
  release.draft === false && release.prerelease === false && /^v(0|[1-9]\d*)(\.(0|[1-9]\d*)){2}$/.test(release.tag_name)
const lower = (a, b) => a.tag_name.localeCompare(b.tag_name, 'en', { numeric: true }) < 0

function previousStable(api, release) {
  let best
  for (let page = 1; ; page++) {
    const rows = api(`releases?per_page=100&page=${page}`,
      '[.[] | {id,tag_name,draft,prerelease,assets:[.assets[] | select(.name | endswith(".dmg") or endswith(".exe")) | {name,state,size}]}]')
    for (const row of rows) {
      if (stable(row) && row.id !== release.id && lower(row, release) && (!best || lower(best, row))) best = row
    }
    if (rows.length < 100) return best
  }
}

function requireInstallers(release) {
  for (const { file } of Object.values(installers)) {
    if (!release.assets?.some(asset => asset.name === file && asset.state === 'uploaded' && asset.size > 0)) {
      throw new Error(`${release.tag_name} 缺少安装包 ${file}`)
    }
  }
}

export function planPause(release, previous, files) {
  if (!stable(release)) throw new Error('暂停只接受公开稳定发布')
  if (!stable(previous) || previous.id === release.id || !lower(previous, release)) throw new Error('暂停前必须有更低版本的公开稳定发布')
  requireInstallers(previous)
  for (const name of METADATA) document(files[name], release.tag_name.slice(1))
  return { prerelease: true, previous: previous.tag_name, previousId: previous.id, files, changes: [{ name: release.tag_name, before: 'stable', after: 'prerelease（官网 latest 也回到上一稳定版）' }] }
}

function ghCommand(args) {
  const options = { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000 }
  if (args[0] === 'api') return execGhReadSync(args, options)
  if (args[0] === 'release' && args[1] === 'download') return retryTransientSync(() => execFileSync('gh', args, options), { retryTimeouts: true, timeoutMs: options.timeout })
  return execGhWriteSync(args, options) // 公开写入只能试一次，不能自动重试
}
export function runRollout(argv, { gh = ghCommand, log = console.log } = {}) {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: {
    dir: { type: 'string' }, percentage: { type: 'string' }, tag: { type: 'string' },
    repo: { type: 'string', default: 'aqm857886159/Nomi' }, yes: { type: 'boolean', default: false },
  } })
  const action = positionals[0]
  if (positionals.length !== 1 || !['prepare', 'full', 'pause'].includes(action)) throw new Error('用法：prepare --dir DIR --percentage N [--yes] | full/pause --tag vX.Y.Z [--yes]')
  const { repo, tag } = values
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('非法 repo')
  if (action === 'prepare') {
    percentage(values.percentage)
    if (!values.dir || !/^v\d+\.\d+\.\d+$/.test(tag ?? '')) throw new Error('prepare 需要 --dir 和 --tag')
    const plan = planMetadata(readFiles(values.dir), values.percentage, tag.slice(1), releaseManifest(tag))
    log(JSON.stringify({ action, dir: values.dir, changes: plan.changes, apply: values.yes }, null, 2))
    if (values.yes) for (const [name, text] of Object.entries(plan.files)) fs.writeFileSync(path.join(values.dir, name), text)
    return plan
  }
  if (values.dir || values.percentage || !/^v\d+\.\d+\.\d+$/.test(tag ?? '')) throw new Error('full/pause 只接受 --tag、--repo、--yes')
  const api = (suffix, filter) => JSON.parse(gh(['api', `repos/${repo}/${suffix}`, ...(filter ? ['--jq', filter] : [])]))
  const release = api(`releases/tags/${tag}`)
  if (release.tag_name !== tag || release.draft || release.prerelease) throw new Error('目标必须是公开稳定发布')
  if (api('releases/latest').id !== release.id) throw new Error('只能操作当前 latest 稳定发布')
  if (action === 'full' && (release.immutable !== false || api('immutable-releases').enabled !== false)) throw new Error('资产不可变或状态未知：停止，交协调选择新版本/独立 feed')
  const temp = makeTempDir('nomi-release-rollout-')
  try {
    const names = action === 'full' ? [...METADATA, 'SHA256SUMS.txt'] : METADATA
    const download = ['release', 'download', tag, '--repo', repo, '--dir', temp, '--clobber']
    for (const name of names) download.push('--pattern', name)
    gh(download)
    const files = Object.fromEntries(names.map(name => [name, fs.readFileSync(path.join(temp, name), 'utf8')]))
    const previous = action === 'pause' ? previousStable(api, release) : undefined
    const plan = action === 'pause' ? planPause(release, previous, files) : planMetadata(files, 100, tag.slice(1))
    log(JSON.stringify({ action, repo, tag, changes: plan.changes, previous: plan.previous, previousId: plan.previousId, apply: values.yes }, null, 2))
    if (!values.yes) return plan
    // 防止计划与写入之间已有其他人暂停或发布；资产逐个替换不是事务，失败必须红退。
    const current = api(`releases/tags/${tag}`)
    if (current.id !== release.id || current.tag_name !== tag || current.draft || current.updated_at !== release.updated_at || current.prerelease || current.immutable !== release.immutable || api('releases/latest').id !== release.id) throw new Error('Release 状态已变化，请重新计划')
    if (action === 'pause') {
      gh(['release', 'edit', tag, '--repo', repo, '--prerelease', '--latest=false'])
      const paused = api(`releases/tags/${tag}`)
      const latest = api('releases/latest')
      if (paused.id !== release.id || paused.prerelease !== true || !stable(latest) ||
          latest.id !== plan.previousId || latest.tag_name !== plan.previous) throw new Error('暂停读回失败')
      requireInstallers(latest)
    } else {
      for (const [name, text] of Object.entries(plan.files)) fs.writeFileSync(path.join(temp, name), text)
      gh(['release', 'upload', tag, ...Object.keys(plan.files).map(name => path.join(temp, name)), '--repo', repo, '--clobber'])
      const verify = path.join(temp, 'verify')
      fs.mkdirSync(verify)
      const args = ['release', 'download', tag, '--repo', repo, '--dir', verify, '--clobber']
      for (const name of names) args.push('--pattern', name)
      gh(args)
      for (const name of names) if (fs.readFileSync(path.join(verify, name), 'utf8') !== plan.files[name]) throw new Error(`${name} 上传读回不符：停止放量，交协调处理`)
    }
    return { ...plan, applied: { action, tag, repo } }
  } finally {
    fs.rmSync(temp, { recursive: true, force: true })
  }
}

const SAVE_NOW = `${SITE}${LATEST_API_PATH}`
/**
 * 官网存着一份「最新是哪一版」和更新说明，问不到 GitHub 时给软件用（worker/releaseFeed.ts）。
 * 停发、放到全量以后叫它立刻重存，拿回来的那份对得上才算完；对不上就红，不许当没事。
 */
export async function saveOnSite({ applied: { action, tag }, previous, files }, { ask = fetch, wait = sleep, log = console.log } = {}) {
  const latest = action === 'pause' ? previous : tag
  let problem
  // GitHub 自己也要几秒才全换过来，所以隔一会儿再叫，最多等一分钟。
  for (let turn = 0; turn < 7; turn += 1) {
    if (turn > 0) await wait(10_000)
    try {
      const response = await ask(SAVE_NOW, { method: 'POST', signal: AbortSignal.timeout(60_000) })
      const text = await response.text()
      if (!response.ok) throw new Error(`官网回了 ${response.status}：${text.slice(0, 200)}`)
      const { answers } = JSON.parse(text)
      const saved = JSON.parse(answers[LATEST_API_PATH]).tag_name
      if (saved !== latest) throw new Error(`官网存的最新一版是 ${saved}，该是 ${latest}`)
      if (action === 'full') for (const name of METADATA) if (answers[`${RELEASES_PATH}/download/${tag}/${name}`] !== files[name]) throw new Error(`官网存的 ${name} 还是旧的`)
      log(`官网存的那份也换好了：最新一版 ${latest}`)
      return
    } catch (error) { problem = error }
  }
  throw new Error(`GitHub 那头已经改好，官网存的那份没换成：${problem.message}。换成以前，官网问不到 GitHub 的那一刻可能还把旧的给软件，最长一小时。再叫一次：curl -X POST ${SAVE_NOW}`)
}
export async function rollout(argv, { gh, log, ask, wait } = {}) {
  const plan = runRollout(argv, { gh, log })
  // 官网只存我们自己的发布页，--repo 指着别处演练时不叫它。
  if (plan.applied && GITHUB_RELEASES === `https://github.com/${plan.applied.repo}/releases`) await saveOnSite(plan, { ask, wait, log })
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  rollout(process.argv.slice(2)).catch((error) => { console.error(error.message); process.exitCode = 1 })
}
