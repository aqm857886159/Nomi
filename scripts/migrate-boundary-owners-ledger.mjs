#!/usr/bin/env node
// 一次性转换（2026-12-26，归属账并进概念登记）：只在这条 PR 的头两个提交里存在，最后一个提交就删掉，主干上不留（P1）。
// 开着的分支改过旧账的，合主干时按提交号取出来跑，命令在 PR 正文「在途 PR 怎么跟」。
//
// 都在仓库根跑：
//   node <本脚本>            整本拆开：旧账 → 概念登记的 boundaries/，一份合同一个文件，再删旧账
//   node <本脚本> --catchup  合并停在「旧账一边删了一边改了」时：只把还留着旧账的那一边改过的行搬进目录，再删旧账；
//                            同一行两边都改过就点名停下，不替人选。
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const BUCKETS = ['reanchored', 'retirements', 'unverified', 'unreadable_symbols']
const root = process.cwd()
const load = (rel) => import(pathToFileURL(path.join(root, rel)).href)
const { META_FILE, formatEntryJson, readEntryDirectory } = await load('scripts/lib/entryDirectory.mjs')
const { BOUNDARIES_DIR: DIR, RETIRED_LEDGER_FILE: OLD } = await load('scripts/boundary-owners.mjs')
const SCHEMA = '根因合同声明过的主人后来怎么了：挪了 reanchored、没了且不再适用 retirements、还没核 unverified、机器读不了 unreadable_symbols。一份合同一个文件，文件名就是合同名。只能手改，没有 --update；谁读、怎么判在 scripts/boundary-owners.mjs。'

const git = (...args) => {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
  return result.status === 0 ? result.stdout : null
}
const show = (ref) => JSON.parse(git('show', `${ref}:${OLD}`) ?? '{}')
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right)
const slugOf = (contract) => {
  const match = /^docs\/fixes\/([^/]+)\.root-cause\.json$/.exec(contract)
  if (!match) throw new Error(`认不出合同名：${contract}`)
  return match[1]
}

/** 旧账 → 「合同 + 路径 + 符号」对应哪一栏、哪一行。同一条出现两次就停：拆开会悄悄丢一条。 */
function rowsOf(ledger) {
  const rows = new Map()
  for (const bucket of BUCKETS) {
    for (const { contract, ...row } of ledger[bucket] ?? []) {
      const key = [slugOf(contract), row.path, row.symbol].join('\n')
      if (rows.has(key)) throw new Error(`旧账里同一条出现两次：${key.split('\n').join(' :: ')}`)
      rows.set(key, { slug: slugOf(contract), bucket, row })
    }
  }
  return rows
}

function currentRows() {
  const rows = new Map()
  for (const { name, value } of readEntryDirectory(path.join(root, DIR))?.entries ?? []) {
    const slug = name.slice(0, -'.json'.length)
    for (const bucket of BUCKETS) for (const row of value[bucket] ?? []) rows.set([slug, row.path, row.symbol].join('\n'), { slug, bucket, row })
  }
  return rows
}

function save(rows, touched, moved) {
  fs.mkdirSync(path.join(root, DIR), { recursive: true })
  for (const slug of touched) {
    const mine = [...rows.values()].filter((item) => item.slug === slug)
    const file = path.join(root, DIR, `${slug}.json`)
    if (mine.length === 0) { fs.rmSync(file, { force: true }); continue }
    fs.writeFileSync(file, formatEntryJson(Object.fromEntries(BUCKETS
      .map((bucket) => [bucket, mine.filter((item) => item.bucket === bucket).map((item) => item.row)])
      .filter(([, list]) => list.length > 0))))
  }
  if (moved) fs.writeFileSync(path.join(root, DIR, META_FILE), formatEntryJson({ _schema: SCHEMA, moved }))
}

const catchup = process.argv.includes('--catchup')
let base = {}
let side
if (catchup) {
  const mergeHead = git('rev-parse', '-q', '--verify', 'MERGE_HEAD')?.trim()
  if (!mergeHead) { console.error('✖ --catchup 只在 git merge 停住时用（没找到 MERGE_HEAD）'); process.exit(2) }
  const holder = ['HEAD', mergeHead].find((ref) => git('cat-file', '-e', `${ref}:${OLD}`) !== null)
  if (!holder) { console.log('两边都没有旧账了，不用转'); process.exit(0) }
  base = show(git('merge-base', 'HEAD', mergeHead).trim())
  side = show(holder)
} else {
  if (fs.existsSync(path.join(root, DIR))) { console.error(`✖ ${DIR} 已经在了：整本只拆一次，合并途中用 --catchup`); process.exit(2) }
  side = JSON.parse(fs.readFileSync(path.join(root, OLD), 'utf8'))
}

const before = rowsOf(base)
const after = rowsOf(side)
const rows = currentRows()
const conflicts = []
const touched = new Set()
let changes = 0
for (const key of new Set([...before.keys(), ...after.keys()])) {
  const [was, now, here] = [before.get(key), after.get(key), rows.get(key)]
  if (same(was, now) || same(here, now)) continue
  if (!same(here, was)) { conflicts.push(key.split('\n').join(' :: ')); continue }
  if (now) rows.set(key, now); else rows.delete(key)
  touched.add((now ?? was).slug)
  changes += 1
}
// 整份搬家 moved 只有几条，整栏一起比：这一边改过、目录里还是老样子 → 用这一边的；两边都改过 → 点名停下
const movedNow = { was: base.moved ?? [], now: side.moved ?? [], here: readEntryDirectory(path.join(root, DIR))?.meta.moved ?? [] }
const takeMoved = !same(movedNow.was, movedNow.now) && !same(movedNow.here, movedNow.now)
if (takeMoved && !same(movedNow.here, movedNow.was)) conflicts.push(`整份搬家 moved（${DIR}/${META_FILE}）`)
if (conflicts.length) {
  console.error(`✖ 这几条两边都改过，没动任何文件，请手工定：\n  ${conflicts.join('\n  ')}`)
  process.exit(1)
}
save(rows, touched, takeMoved || !catchup ? movedNow.now : null)
fs.rmSync(path.join(root, OLD), { force: true })
git('rm', '-q', '--cached', '--ignore-unmatch', '--', OLD)
git('add', '--', DIR)
console.log(`搬了 ${changes} 行，写进 ${DIR}/ 的 ${touched.size} 个文件${catchup && takeMoved ? '，外加整份搬家 moved' : ''}；旧账已删`)
