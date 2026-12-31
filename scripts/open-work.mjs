#!/usr/bin/env node
// 这几个文件现在还有谁在改（2026-12-27）。派工、开请求、命令行三处看同一份；只摆出来，不拦，也不要人写。
//   node scripts/open-work.mjs <路径、文件名或一个词> [更多]
// 在途 = 开着的请求，加上最近十天动过、还没进主线的远端分支；关掉没合的、写明不合的不算。
// 摆出来的条件只有两个：改到同一个手写文件（测试、词典、自动生成的不算），或者题目说的是同一件事。
// 叠着的几份只算各自新写的那一层；落后主线又三天没动的写「停了 N 天」，排最后。
// 来由：#2417 动手时 #2300 已经改了同样 8 个文件，#2408 动手时 #2188 改了同样 9 个，都是写完才知道；原来那张人手登记的公告牌三个月没人登。
// 做法学微软的 ConE（开请求时比改动文件，只算手写的、太久没动的不提：https://arxiv.org/pdf/2101.06542 ）和 Gerrit 改动页的「和它冲突的 / 和它叠着的」两栏。
// 2027-01-26 复查：一个月里没人因为它换过做法，就删掉。
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isUnitSource } from './fix-churn.mjs'
import { liveRuleFiles, RULES_JSON } from './gen-rules-view.mjs'
import { runBoundedCommand } from './git-delivery.mjs'
import { writeFileAtomicSync } from './lib/atomicFile.mjs'
import { gitPaths, splitNulPaths } from './lib/gitPaths.mjs'
import { retryTransient } from './lib/transientRetry.mjs'

const DAY_MS = 86_400_000
const RECENT_DAYS = 10
const STALLED_DAYS = 3
const MAX_ROWS = 8
const MAX_FILES = 4
const REFRESH_MS = 30 * 60_000
const REFRESH_TIMEOUT_MS = 20_000
const WILL_NOT_MERGE = /^evidence\/|never merge|do not merge/im
export const OPEN_WORK_HEADING = '## 这些文件正有人在改（自动）'

/** 在哪个仓库里看；测试指到自己的小仓库，不连网、不碰真仓库。 */
export const openWorkRoot = (root) => process.env.NOMI_OPEN_WORK_ROOT || root

const git = (root, args, input) => execFileSync('git', args, { cwd: root, input, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['pipe', 'pipe', 'ignore'] }).trim()
const lines = (text) => (text ? text.split('\n') : [])

/** 手写的代码、样式、流水线和现行的规矩文件。 */
const isHandWritten = (file) => isUnitSource(file) || file === RULES_JSON || /^(?:src|electron)\/.+\.css$|^\.github\/workflows\//.test(file) || liveRuleFiles([file]).length > 0

const changedFiles = (root, main, sha) => gitPaths(['diff', '--name-only', '--no-renames', `${main}...${sha}`], { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).filter(isHandWritten)

// rev-parse 一次展开一组 main...tip，逐组给出 tip、main、^共同祖先。
// 只有唯一祖先才交给 diff-tree 一次比较。多个祖先仍由原来的 git diff 决定用哪一个。
function batchChanges(root, main, candidates) {
  const bySha = new Map()
  const tips = [...new Set(candidates.map(branch => branch.sha))]
  while (tips.length) {
    const batch = tips.splice(0, 128) // Windows 命令行有长度上限，分批但不截断
    try {
      const revs = lines(git(root, ['rev-parse', '--revs-only', ...batch.map(sha => main + '...' + sha)]))
      const pairs = []
      for (const sha of batch) {
        if (revs.shift() !== sha || !revs.shift()) break
        const bases = []
        while (revs[0]?.startsWith('^')) bases.push(revs.shift().slice(1))
        if (bases.length === 1) pairs.push(sha + ' ' + bases[0])
      }
      if (!pairs.length) continue
      // -z 保留中文和换行文件名；每份用额外的 NUL 起头，空差异也输出头。
      const raw = git(root, ['diff-tree', '--stdin', '-r', '-z', '--no-renames', '--name-only', '--always', '--format=%x00%H'], pairs.join('\n') + '\ndone\n')
      // diff-tree --stdin 会原样送回非提交行，读到末尾标记才采用整批结果。
      const end = '\0done'
      if (!raw.endsWith(end)) continue
      for (const [i, row] of raw.slice(0, -end.length).split('\0\0').entries()) {
        const [sha, ...paths] = splitNulPaths(row)
        if (!pairs[i]?.startsWith(sha + ' ') || (paths.length && !paths[0].startsWith('\n'))) continue
        if (paths.length) paths[0] = paths[0].slice(1) // Git 在标题与第一个文件之间插入一个换行
        bySha.set(sha, paths.filter(isHandWritten))
      }
    } catch { continue } // 批量读取失败或缺项时，调用处逐支用原命令核对
  }
  return bySha
}

/** 路径有扩展名就认这一个文件（只写文件名也认），没有就当目录或文件名开头。 */
const covers = (place, file) => (path.extname(place) ? file === place || file.endsWith(`/${place}`) : file.startsWith(place))

const stampFile = (root) => path.join(path.resolve(root, git(root, ['rev-parse', '--git-common-dir'])), 'nomi-open-work.json')

/** 远端分支和请求清单旧于三十分钟就先取一次；取不到用手上的，并说清手上的是什么时候的。 */
export async function refresh(root, { now = Date.now(), run = runBoundedCommand } = {}) {
  const file = stampFile(root)
  let had = { at: 0, prs: [] }
  try { had = JSON.parse(fs.readFileSync(file, 'utf8')) } catch { /* 第一次用，还没取过 */ }
  if (now - had.at < REFRESH_MS) return { ...had, fresh: true }
  const options = { cwd: root, timeoutMs: REFRESH_TIMEOUT_MS, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GH_PROMPT_DISABLED: '1' } }
  const [fetched, listed] = await Promise.allSettled([
    retryTransient(() => run('git', ['fetch', '--quiet', '--no-tags', '--no-auto-maintenance', 'origin'], options)),
    retryTransient(() => run('gh', ['pr', 'list', '--state', 'all', '--search', 'is:unmerged sort:updated-desc', '--limit', '200', '--json', 'number,headRefName,title,isDraft,state,isCrossRepository'], options))
      .then(({ stdout }) => JSON.parse(stdout).filter((pr) => !pr.isCrossRepository)),
  ])
  // 从别人仓库开来的请求不收：它的分支不在这里，名字还可能和我们的一样，会把题目和状态认错。
  const prs = listed.status === 'fulfilled' ? listed.value : had.prs
  if (fetched.status === 'rejected' || listed.status === 'rejected') return { ...had, prs, fresh: false }
  writeFileAtomicSync(file, JSON.stringify({ at: now, prs }))
  return { at: now, prs, fresh: true }
}

const REF_FORMAT = '%(refname:lstrip=3)%00%(objectname)%00%(committerdate:unix)%00%(contents:subject)%00%(contents:body)%01'
const remoteBranches = (root) => git(root, ['for-each-ref', 'refs/remotes/origin', `--format=${REF_FORMAT}`]).split('\u0001').map((row) => row.replace(/^\n/, '').split('\0'))
  .filter((row) => row.length > 4).map(([name, sha, at, subject, body]) => ({ name, sha, at: Number(at) * 1000, subject, body }))

/** 在途的每一份：谁、题目、动到哪天、相对主线改了哪些手写文件。`branches` 可注入（拿旧案回放时用）。 */
export function openWork(root, { main = 'origin/main', branches = remoteBranches(root), prs = [], now = Date.now() } = {}) {
  const merged = new Set(lines(git(root, ['rev-list', '--since', new Date(now - 60 * DAY_MS).toISOString(), main])))
  const candidates = branches.flatMap((branch) => {
    const mine = prs.filter((pr) => pr.headRefName === branch.name)
    const pr = mine.find((one) => one.state === 'OPEN')
    if (branch.name === 'main' || branch.name === 'HEAD' || merged.has(branch.sha)) return []
    if (!pr && (mine.length || now - branch.at > RECENT_DAYS * DAY_MS || WILL_NOT_MERGE.test(`${branch.name}\n${branch.subject}\n${branch.body}`))) return []
    return [{ ...branch, pr }]
  })
  const batch = batchChanges(root, main, candidates)
  return candidates.flatMap((branch) => {
    const { pr } = branch
    let files
    try { files = batch.get(branch.sha) ?? changedFiles(root, main, branch.sha) } catch { return [] } // 和主线没有共同祖先的旧仓库分支
    // 分支尖上常常是一笔「并主干」，那不是它在做的事
    const title = pr?.title ?? (/^Merge /.test(branch.subject) ? git(root, ['log', '-1', '--no-merges', '--format=%s', branch.sha, '--not', main]) : branch.subject)
    return [{ ...branch, title, files }]
  })
}

/** 一份活自己新写的文件：它叠在别的在途分支上时，下面那几层写的不算它的。 */
function ownLayer(root, { sha, files }, work, main) {
  const inside = new Set(lines(git(root, ['rev-list', sha, '--not', main])))
  const below = work.filter((other) => other.sha !== sha && inside.has(other.sha))
  if (!below.length) return { inside, below, files }
  const touched = new Set(gitPaths(['log', '--format=', '--no-merges', '--name-only', sha, '--not', main, ...below.map((other) => other.sha)], { cwd: root }))
  return { inside, below, files: files.filter((file) => touched.has(file)) }
}

/** 和这些地方撞上的在途工作，撞得多的在前，停住的在后。`self` = 自己这条分支的提交，自己和叠在一起的上下几层不算。 */
export function overlapping(root, { places = [], words = [], self = null }, work, { main = 'origin/main', now = Date.now() } = {}) {
  const mine = self ? new Set(lines(git(root, ['rev-list', self, '--not', main]))) : new Set()
  return work.flatMap((one) => {
    const said = words.filter((word) => one.title.includes(word))
    if (one.sha === self || mine.has(one.sha) || !(said.length || one.files.some((file) => places.some((place) => covers(place, file))))) return []
    const layer = ownLayer(root, one, work, main)
    if (self && layer.inside.has(self)) return []
    const hits = layer.files.filter((file) => places.some((place) => covers(place, file)))
    if (!hits.length && !said.length) return []
    const idle = Math.floor((now - one.at) / DAY_MS)
    const stalled = idle >= STALLED_DAYS && spawnSync('git', ['merge-tree', '--write-tree', main, one.sha], { cwd: root, stdio: 'ignore' }).status === 1
    return [{ ...one, hits, said, idle, stalled, below: layer.below }]
  }).sort((a, b) => a.stalled - b.stalled || b.hits.length - a.hits.length || b.at - a.at)
}

/** 自己这条分支新写的那一层动了哪些手写文件（开请求时用）。 */
export function ownPlaces(root, work, { main = 'origin/main' } = {}) {
  const sha = git(root, ['rev-parse', 'HEAD'])
  return { self: sha, places: ownLayer(root, { sha, files: changedFiles(root, main, sha) }, work, main).files }
}

const nameOf = (one) => (one.pr ? `#${one.pr.number}` : `\`${one.name}\``)
const whenOf = (one) => (one.stalled ? `已经落后主线，停了 ${one.idle} 天` : one.idle ? `${one.idle} 天前动过` : '一天内动过')
const stateOf = (one) => [one.pr ? (one.pr.isDraft ? '草稿请求' : '开着的请求') : '还没开请求', whenOf(one), one.below.length ? `叠在 ${nameOf(one.below.toSorted((a, b) => b.at - a.at)[0])} 上` : ''].filter(Boolean).join('，')
const hitsOf = (one) => (one.hits.length
  ? `撞 ${one.hits.length} 个文件：${one.hits.slice(0, MAX_FILES).map((file) => `\`${file}\``).join('、')}${one.hits.length > MAX_FILES ? ' 等' : ''}`
  : `题目也是「${one.said.join('、')}」，文件没撞`)

/** 摆出来的那一段；没人撞、消息也是新的就是空串，一个字都不多。 */
export function describe(rows, { at, fresh, now = Date.now(), limit = MAX_ROWS } = {}) {
  const from = at ? ` ${Math.max(1, Math.round((now - at) / 60_000))} 分钟前` : '本机手上'
  const stale = fresh ? '' : `没取到最新：下面按${from}的远端算，可能漏了刚推上来的。`
  if (!rows.length) return stale
  return [
    ...(stale ? [stale] : []),
    `有 ${rows.length} 条线在改。先看一眼它们在这几个文件里改了什么：能接着它写就别另写一份，它先合你就并一次主干。`,
    '',
    ...rows.slice(0, limit).map((one) => `- ${nameOf(one)} ${one.title}（${stateOf(one)}）：${hitsOf(one)}`),
    ...(rows.length > limit ? [`- 还有 ${rows.length - limit} 份没列，看全部：\`node scripts/open-work.mjs <路径>\``] : []),
  ].join('\n')
}

/** 三处共用的一趟：取最新、算、写成一段。`pick(work)` 给出要找的地方。 */
export async function openWorkText(root, pick, options = {}) {
  const now = Date.now()
  const { prs, at, fresh } = await refresh(root, { now })
  const work = openWork(root, { prs, now })
  return describe(overlapping(root, pick(work), work, { now }), { at, fresh, now, ...options })
}

async function main(args) {
  if (!args.length) { console.error('用法：node scripts/open-work.mjs <路径、文件名或一个词> [更多]'); return 2 }
  const isPlace = (arg) => arg.includes('/') || Boolean(path.extname(arg))
  const root = git(process.cwd(), ['rev-parse', '--show-toplevel'])
  const places = args.filter(isPlace).map((arg) => (path.isAbsolute(arg) ? path.relative(root, arg) : arg.replace(/^\.\//, '')))
  console.log(await openWorkText(root, () => ({ places, words: args.filter((arg) => !isPlace(arg)) }), { limit: Infinity }) || '现在没有别人在改这些。')
  return 0
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2))
