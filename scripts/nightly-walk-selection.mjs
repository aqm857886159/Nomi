import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export function loadNightlyExclusions(root = repoRoot) {
  const source = JSON.parse(fs.readFileSync(path.join(root, 'tests/ux/nightly-ci-exclusions.json'), 'utf8'))
  return new Map(source.exclusions.map((entry) => [entry.path, entry]))
}

export function selectNightlyWalks(files, { root = repoRoot } = {}) {
  const exclusions = loadNightlyExclusions(root)
  return [...files]
    .map((file) => file.replaceAll('\\', '/'))
    .filter((file) => file.endsWith('.walk.mjs') && !file.endsWith('.paid.mjs'))
    .filter((file) => !exclusions.has(file))
    .sort()
}

function listWalks(directory, root = repoRoot) {
  return fs.readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.posix.join(path.relative(root, directory).replaceAll('\\', '/'), entry.name))
}

/** 夜跑真正会跑的那份清单（工作流调本文件 CLI 拿的就是它）：目录顶层的走查，去掉登记的排除项。 */
export function nightlyWalkInventory({ root = repoRoot, directory = 'tests/ux' } = {}) {
  return selectNightlyWalks(listWalks(path.resolve(root, directory), root), { root })
}

/**
 * 点名跑（workflow_dispatch 的 walks 输入）：只认 tests/ux 顶层的走查文件名；任何一个不合格就整单抛错，不悄悄少跑。
 * 第 batch 个任务（共 1 或 2 个）拿到自己那一份，一定非空。
 */
export function namedWalksForBatch(input, batch, { root = repoRoot } = {}) {
  const names = input.split(' ')
  if (names.some((name) => !name) || new Set(names).size !== names.length) throw new Error(`走查名之间用单个空格分开、不重复：「${input}」`)
  const exclusions = loadNightlyExclusions(root)
  const walks = names.map((name) => {
    const file = `tests/ux/${name.replace(/^tests\/ux\//, '')}`
    if (file.endsWith('.paid.mjs')) throw new Error(`付费走查不在这里跑：${name}`)
    if (!/^tests\/ux\/[^_/][^/]*\.(walk|e2e)\.mjs$/.test(file)) throw new Error(`不是走查文件（要 tests/ux 下的 *.walk.mjs 或 *.e2e.mjs）：${name}`)
    if (!fs.existsSync(path.join(root, file))) throw new Error(`走查文件不存在：${name}`)
    if (exclusions.has(file)) throw new Error(`登记为 CI 上跑不了：${name}（${exclusions.get(file).reason}）`)
    return file
  })
  const share = walks.filter((_, index) => index % Math.min(2, walks.length) === Number(batch))
  if (!share.length) throw new Error(`点名跑没有第 ${batch} 个任务`)
  return share
}

/**
 * 夜跑分几批——只在这里定。工作流的循环、汇总脚本的应跑清单都调 walksForBatch，不各写一份取模。
 *
 * 为什么是 10（2026-11-21）：之前写死 4 批，每批 103 条；11-20 实测单条平均 50–89 秒，一批要 86–153 分钟，
 * 作业上限 90 分钟——两批只跑到 59 条就被取消，414 条里 91 条当晚没有结果，这样已经连续多晚。
 * 10 批每批约 41 条，按最慢那批的 89 秒算约 61 分钟，加上装依赖和构建约 6 分钟，离 90 分钟留四分之一余量。
 * 走查再变多、变慢到不够时，汇总会报「未完整完成」，改这个数即可。
 */
export const NIGHTLY_WALK_BATCH_COUNT = 10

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
  const values = [flag, named].filter((at) => at >= 0).map((at) => at + 1)
  const directory = args.find((arg, index) => !arg.startsWith('--') && !values.includes(index)) ?? 'tests/ux'
  const walks = named >= 0 ? [] : nightlyWalkInventory({ directory })
  const picked = named >= 0 ? namedWalksForBatch(args[named + 1], batch) : batch === null ? walks : walksForBatch(walks, batch)
  for (const file of picked) console.log(file)
}
