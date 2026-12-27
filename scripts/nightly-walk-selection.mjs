import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const TABLE = 'tests/ux/nightly-walks.json'

/** 一个走查文件名认不认：只认 tests/ux 顶层、不付费、真的在那儿的走查。 */
function walkFile(name, root) {
  const file = `tests/ux/${name.replace(/^tests\/ux\//, '')}`
  if (file.endsWith('.paid.mjs')) throw new Error(`付费走查不在这里跑：${name}`)
  if (!/^tests\/ux\/[^_/][^/]*\.(walk|e2e)\.mjs$/.test(file)) throw new Error(`不是走查文件（要 tests/ux 下的 *.walk.mjs 或 *.e2e.mjs）：${name}`)
  if (!fs.existsSync(path.join(root, file))) throw new Error(`走查文件不存在：${name}`)
  return file
}

/**
 * 夜跑跑什么，只看 tests/ux/nightly-walks.json：一块功能 → 守的一件事 → 守它的那条走查。没进表的不进夜跑，也不红。
 * 同一件事只能有一行：要加的事已经在表里，就去改那一行指着的走查，不另写一条。
 */
export function nightlyWalkInventory({ root = repoRoot } = {}) {
  const raw = fs.readFileSync(path.join(root, TABLE), 'utf8')
  JSON.parse(raw)
  // 从原文取行：同一个键写两遍，JSON.parse 只留后一个、不出声。
  const rows = [...raw.matchAll(/"((?:[^"\\]|\\.)+)"\s*:\s*"([^"]*)"/g)].map(([, thing, name]) => ({ thing, name }))
  const twice = rows.map(({ thing }) => thing).filter((thing, index, all) => all.indexOf(thing) !== index)
  if (twice.length) throw new Error(`${TABLE} 里同一件事写了两行：${twice.join('、')}`)
  return [...new Set(rows.map(({ name }) => walkFile(name, root)))].sort()
}

/**
 * 点名跑（workflow_dispatch 的 walks 输入）：不用先进表，新写的走查先点名跑绿、再加进表。任何一个不合格就整单抛错，不悄悄少跑。
 * 第 batch 个任务（共 1 或 2 个）拿到自己那一份，一定非空。
 */
export function namedWalksForBatch(input, batch, { root = repoRoot } = {}) {
  const names = input.split(' ')
  if (names.some((name) => !name) || new Set(names).size !== names.length) throw new Error(`走查名之间用单个空格分开、不重复：「${input}」`)
  const share = names.map((name) => walkFile(name, root)).filter((_, index) => index % Math.min(2, names.length) === Number(batch))
  if (!share.length) throw new Error(`点名跑没有第 ${batch} 个任务`)
  return share
}

/**
 * 夜跑分几批——只在这里定。工作流的循环、汇总脚本的应跑清单都调 walksForBatch，不各写一份取模。
 * 够不够由 nightly-walk-selection.node-test.mjs 按实测的单条用时算。
 */
export const NIGHTLY_WALK_BATCH_COUNT = 9

/** 付费走查的免费演练自己占一个任务（工作流矩阵里的最后一格），名下没有走查。 */
export const PAID_REHEARSAL_BATCH = 'paid-rehearsal'

export function nightlyWalkBatchIds() {
  return Array.from({ length: NIGHTLY_WALK_BATCH_COUNT }, (_, index) => String(index))
}

/** 第 batch 批跑哪些：按清单下标对批次数取模。batch 不是合法批号就抛错，不悄悄返回空清单。 */
export function walksForBatch(walks, batch) {
  const index = Number(batch)
  if (!/^\d+$/.test(String(batch)) || index >= NIGHTLY_WALK_BATCH_COUNT) throw new Error(`夜跑批号只有 0–${NIGHTLY_WALK_BATCH_COUNT - 1}，收到 ${batch}`)
  return walks.filter((_, position) => position % NIGHTLY_WALK_BATCH_COUNT === index)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const flag = args.indexOf('--batch')
  const batch = flag >= 0 ? args[flag + 1] : null
  const named = args.indexOf('--named')
  const walks = named >= 0 ? [] : nightlyWalkInventory()
  const picked = named >= 0 ? namedWalksForBatch(args[named + 1], batch) : batch === null ? walks : walksForBatch(walks, batch)
  for (const file of picked) console.log(file)
}
