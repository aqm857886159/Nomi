// 「自写登记表」门岗的判据本体（P0「只写我们独有的」，2026-10-01）。
//
// 守的不变量：**Nomi 自己写的只有领域本身；领域豁免之外新增一个模块，就是在自写一项通用能力——
// 必须进登记表，理由只认领域约束；没有登记的，门岗报。**
//
// 为什么需要它（R5 在，轮子还是照造）：
//   · `check:prior-art` 只查「有没有写那一节、有没有 3 条出处」，不查 diff 里是不是新造了通用能力——
//     #945 引了出处，照样自写了 `laneContextFit`；
//   · `framework-boundaries.json` 的 forbidden 只匹配已知名字，新轮子换个名字就漏过去；
//   · R5.3（build-vs-buy）这条最对的规则，门岗一栏是「—」。
// 这里的判据不看名字、不看出处写得好不好，只看**事实**：新增的文件落在哪、有没有人为它负责。
//
// 为什么这个门岗本身是自写的（登记在 `docs/engineering/self-written.json` 里，id = self-written-gate）：
// 现成的架构门岗（eslint-plugin-boundaries、dependency-cruiser）管的是「谁能 import 谁」，
// 没有一个回答「diff 里新增的模块有没有被领域规则或自写条目认领」。
//
// 判据住在 lib 里，是为了能被 node-test 喂假仓库（R17：先证明它会咬人）。

import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'

import { META_FILE, assemble, formatEntryJson } from './lib/entryDirectory.mjs'
import { countTextLines } from './lib/gitPaths.mjs'

/** 登记表在仓库里的位置（门岗、prior-art、周期审计三处共用，不各抄一份路径）。 */
export const SELF_WRITTEN_FILE = 'docs/engineering/self-written.json'

/** 自写非领域生产源码容量基线（check-self-written、merge-preflight、coord-approve 共用唯一路径）。 */
export const SELF_WRITTEN_LOC_FILE = 'scripts/self-written-loc-baseline.json'

export const SELF_WRITTEN_STATUSES = Object.freeze(['justified', 'to-replace', 'under-review'])

const GLOB_MARKER = /[*[]/
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/
/** 门岗只看 src/ 与 electron/ 下的代码文件。 */
const CODE_FILE = /^(?:src|electron)\/.+\.(?:[jt]sx?|[cm][jt]s)$/

const SOURCE_URL = /https?:\/\/\S+/
const SOURCE_FILE_LINE = /[\w@./+-]+\.[A-Za-z0-9]+:\d+/
const SOURCE_REPO_PATH = /(?:^|[\s`(])(?:docs|src|electron|scripts|tests|node_modules)\/[\w@./+-]+/

export function isGatedCodeFile(path) {
  return CODE_FILE.test(String(path).replaceAll('\\', '/'))
}

const TEST_PATH = /\.(?:test|node-test|spec|e2e)\.[cm]?[jt]sx?$/
const TEST_DIR = /(?:^|\/)(?:tests?|__tests__|fixtures|__fixtures__|testSupport)\//
const TEST_NAME = /(?:^|\/)test[A-Z][^/]*\.[cm]?[jt]sx?$|TestUtils?\.[cm]?[jt]sx?$/

export function isTestFilePath(file) {
  return TEST_PATH.test(file) || TEST_DIR.test(file) || TEST_NAME.test(file)
}

export function isProductionCode(file) {
  return isGatedCodeFile(file) && !isTestFilePath(file) && !/\.d\.[cm]?ts$/.test(file)
}

/** 去掉注释与字符串外壳后的正文（只用来判「有没有运行时语句」，不求语法精确）。 */
function stripComments(source) {
  return String(source ?? '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1')
}

/** 顶层语句的起始片段（按括号深度切；只用来判「有没有运行时语句」，不求语法精确）。 */
function topLevelStatements(body) {
  const out = []
  let depth = 0
  let current = ''
  for (const ch of body) {
    if ('{(['.includes(ch)) depth += 1
    if ('})]'.includes(ch)) depth = Math.max(0, depth - 1)
    if (depth === 0 && (ch === ';' || ch === '\n')) {
      if (current.trim()) out.push(current.trim())
      current = ''
      continue
    }
    current += ch
  }
  if (current.trim()) out.push(current.trim())
  return out
}

/**
 * 豁免——每一条都有判据，不是「看着像」：
 *   test        测试与夹具：文件名和目录由 isTestFilePath 统一判定。
 *               测试不是产品能力，是对能力的证明。
 *   declaration `.d.ts`：只有类型声明，没有运行时。
 *   wiring      去掉注释后，**每一条顶层语句**都是 import / export … from / export * ：纯接线（re-export、桶文件），
 *               它不引入能力，只是换个名字露出已有的能力。
 *   types-only  去掉注释后，每一条顶层语句都是 type / interface / import / export type|interface|{…} / declare：
 *               没有任何运行时声明。
 * 返回豁免名；不豁免返回 null。
 */
export function exemptionOf(path, content) {
  const file = String(path).replaceAll('\\', '/')
  if (isTestFilePath(file)) return 'test'
  if (/\.d\.ts$/.test(file)) return 'declaration'
  const statements = topLevelStatements(stripComments(content))
  if (statements.length === 0) return 'types-only'
  const reexport = /^(?:import\b[\s\S]*|export\s+(?:type\s+)?(?:\*(?:\s+as\s+\w+)?|\{[\s\S]*\})\s+from\s+['"][^'"]+['"])$/
  if (statements.every((statement) => reexport.test(statement))) return 'wiring'
  const typeOnly = /^(?:import\b[\s\S]*|(?:export\s+)?(?:declare\s+)?(?:type|interface)\b[\s\S]*|export\s+type\s+\{[\s\S]*\}(?:\s+from\s+['"][^'"]+['"])?|export\s+(?:declare\s+)?(?:type|interface)\b[\s\S]*|declare\b[\s\S]*)$/
  if (statements.every((statement) => typeOnly.test(statement))) return 'types-only'
  return null
}

/** 路径模式：以 `/` 结尾 = 目录前缀；含 `*` = glob（`**` 跨目录、`*` 不跨）；否则只匹配文件本身。 */
export function pathMatches(pattern, path) {
  const p = String(pattern).replaceAll('\\', '/')
  const file = String(path).replaceAll('\\', '/')
  if (!GLOB_MARKER.test(p)) {
    if (p.endsWith('/')) return file.startsWith(p)
    return file === p
  }
  // glob：`**` 跨目录、`*` 不跨目录、`[A-Z]` 字符类；以 / 结尾 = 该目录整棵子树
  const body = p.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replaceAll('\u0000', '.*')
  const tail = p.endsWith('/') ? '.*' : ''
  return new RegExp(`^${body}${tail}$`).test(file)
}

/** 登记与通用区独立匹配。先查别人看二者并集；容量只计登记过的非领域代码，通用区优先于领域目录。 */
export function selfWrittenScope(registry) {
  const covered = (registry?.entries ?? []).flatMap((entry) => entry.paths ?? [])
  const registered = (file) => covered.some((pattern) => pathMatches(pattern, file))
  const generic = (file) => (registry?.genericZones ?? []).some((zone) => pathMatches(zone.path, file))
  const inDomain = (file) => !generic(file) && (registry?.domainRoots ?? []).some((root) =>
    pathMatches(root.path, file) && !(root.exclude ?? []).some((pattern) => pathMatches(pattern, file)))
  return { registered, generic, inDomain }
}

export function hasSource(text) {
  const value = String(text ?? '')
  return SOURCE_URL.test(value) || SOURCE_FILE_LINE.test(value) || SOURCE_REPO_PATH.test(value)
}

/** 统计指定 git 提交/树对象中「登记的非领域生产源码」文件数与物理行数（check-self-written / merge-preflight / coord-approve 共用）。 */
export function measureTreeSelfWrittenLoc({ git, ref, registry }) {
  const rows = git(['ls-tree', '-r', '-z', ref, '--', 'src', 'electron'])
    .split('\0').filter(Boolean).map(entry => {
      const tab = entry.indexOf('\t')
      const [, type, oid] = entry.slice(0, tab).split(' ')
      return [entry.slice(tab + 1), { type, oid }]
    })
  const paths = countedPaths(rows, registry)
  const objects = new Map(rows)
  const loc = paths.reduce((sum, file) => sum + countTextLines(git(['cat-file', 'blob', objects.get(file).oid])), 0)
  return { files: paths.length, loc }
}

function countedPaths(rows, registry) {
  const { registered, inDomain } = selfWrittenScope(registry)
  return Array.from(rows, ([file, row]) =>
    row.type === 'blob' && isProductionCode(file) && registered(file) && !inDomain(file) ? file : null).filter(Boolean)
}

export function measureRegistration(tree, registry) {
  const paths = countedPaths(tree.rows, registry)
  const lines = Array.from(tree.read(paths), ([file, text]) => [file, countTextLines(text)])
  return { lines, files: lines.length, loc: lines.reduce((sum, [, n]) => sum + n, 0) }
}

// 目录前缀和跨目录 glob 只供 genericZones、exclude、entries 等使用。
// 领域模式必须锚定在固定目录内的具体文件名，不能用目录名凑够词干长度。
function isDomainPath(path, isDirectory) {
  const p = path.replaceAll('\\', '/')
  if (p.endsWith('/') || p.includes('**') || p.includes('?')) return false
  const wildcard = p.search(GLOB_MARKER)
  if (wildcard < 0) return !isDirectory(p)
  const stem = p.slice(p.lastIndexOf('/') + 1, wildcard)
  return stem.length >= 3
}

/** 登记表自己的形状校验。返回错误数组（不分档：登记表写坏了永远红）。 */
export function validateRegistry(registry, { exists = () => true, isDirectory = () => false } = {}) {
  const errors = []
  const stale = []
  if (!registry || typeof registry !== 'object') return { errors: [`${SELF_WRITTEN_FILE} 不是一个对象`], stale }
  if (typeof registry.enforceFrom !== 'string' || !DATE_ONLY.test(registry.enforceFrom)) {
    errors.push('enforceFrom 必须是 YYYY-MM-DD（这天起门岗从警告变成阻断合并）')
  }
  const roots = Array.isArray(registry.domainRoots) ? registry.domainRoots : null
  if (!roots || roots.length === 0) errors.push('domainRoots 必须是非空数组')
  for (const root of roots ?? []) {
    const label = `domainRoots[${root?.path ?? '?'}]`
    if (typeof root?.path !== 'string' || !root.path.trim()) { errors.push(`${label}: 缺 path`); continue }
    if (typeof root.reason !== 'string' || root.reason.trim().length < 8) {
      errors.push(`${label}: reason 必须写清它为什么是领域（Nomi 独有的东西），而不是一个词`)
    }
    if (!isDomainPath(root.path, isDirectory)) {
      errors.push(`${label}: 不能豁免整个目录。请写精确文件，或在固定目录下用至少 3 个具体字符开头的文件名词干（如 shotSpend*）`)
    } else if (!exists(root.path, 'domainRoots')) {
      stale.push(`${label}: 文件不存在或词干未匹配代码文件（陈旧登记）`)
    }
  }
  for (const zone of registry.genericZones ?? []) {
    if (typeof zone?.path !== 'string' || !zone.path.trim()) errors.push('genericZones 条目缺 path')
    else if (typeof zone.reason !== 'string' || zone.reason.trim().length < 4) errors.push(`genericZones[${zone.path}]: 缺 reason`)
  }
  for (const root of roots ?? []) {
    if (root?.exclude !== undefined && !(Array.isArray(root.exclude) && root.exclude.every((item) => typeof item === 'string'))) {
      errors.push(`domainRoots[${root?.path ?? '?'}]: exclude 必须是字符串数组`)
    }
  }
  const ids = new Set()
  const entries = Array.isArray(registry.entries) ? registry.entries : null
  if (!entries) errors.push('entries 必须是数组')
  for (const entry of entries ?? []) {
    const id = entry?.id
    const label = `entries[${id ?? '?'}]`
    if (typeof id !== 'string' || !id.trim()) { errors.push(`${label}: 缺 id`); continue }
    if (ids.has(id)) errors.push(`${label}: id 重复`)
    ids.add(id)
    for (const field of ['capability', 'whyNotIntegrated', 'revisitWhen']) {
      if (typeof entry[field] !== 'string' || !entry[field].trim()) errors.push(`${label}: 缺 ${field}`)
    }
    if (!SELF_WRITTEN_STATUSES.includes(entry.status)) {
      errors.push(`${label}: status 必须是 ${SELF_WRITTEN_STATUSES.join(' / ')}`)
    }
    if (!Array.isArray(entry.paths) || entry.paths.length === 0) errors.push(`${label}: paths 必须是非空数组`)
    for (const path of Array.isArray(entry.paths) ? entry.paths : []) {
      if (!exists(path)) stale.push(`${label}: 路径 ${path} 不存在（陈旧登记）`)
    }
    const alternatives = Array.isArray(entry.alternativesChecked) ? entry.alternativesChecked : []
    if (alternatives.length === 0) errors.push(`${label}: alternativesChecked 至少一条（查过哪些现成方案）`)
    for (const alt of alternatives) {
      if (typeof alt?.name !== 'string' || !alt.name.trim()) errors.push(`${label}: alternativesChecked 条目缺 name`)
      else if (!hasSource(alt.source)) errors.push(`${label}: 现成方案「${alt.name}」没有出处（URL、file:line 或仓库路径）——没有出处等于没查`)
    }
    if (entry.status === 'to-replace') {
      if (typeof entry.plan !== 'string' || !entry.plan.trim()) errors.push(`${label}: to-replace 必须绑一份替换计划（plan）——不绑计划就是合理自写的借口`)
      else if (!exists(entry.plan)) errors.push(`${label}: plan ${entry.plan} 不存在`)
    }
    if (entry.status === 'under-review' && !DATE_ONLY.test(entry.reviewBy ?? '')) {
      errors.push(`${label}: under-review 必须写 reviewBy（YYYY-MM-DD）——评估也有期限`)
    }
    if (entry.status === 'to-replace' && Array.isArray(entry.paths) && entry.paths.length > 0 && entry.paths.every((path) => !exists(path))) {
      errors.push(`${label}: to-replace 的 paths 已经全部不存在——已替换，请删这条登记（登记表不留死账）`)
    }
    if (entry.renewed !== undefined) {
      const renewed = Array.isArray(entry.renewed) ? entry.renewed : null
      if (!renewed || !renewed.every((item) => DATE_ONLY.test(item?.on ?? '') && DATE_ONLY.test(item?.from ?? '') && typeof item?.reason === 'string' && item.reason.trim().length >= 4)) {
        errors.push(`${label}: renewed 必须是 [{ on, from, reason }]（续期日、原 reviewBy、为什么现在还下不了结论）`)
      } else if (renewed.length > MAX_RENEWALS) {
        errors.push(`${label}: 评估期限最多续 ${MAX_RENEWALS} 次，已续 ${renewed.length} 次——现在必须下结论（接入现成方案 / 改 to-replace / 写清只认领域约束的 justified）`)
      }
    }
    if (entry.revisitBy !== undefined && !DATE_ONLY.test(entry.revisitBy)) errors.push(`${label}: revisitBy 必须是 YYYY-MM-DD`)
  }
  return { errors, stale }
}

/** 新登记的评估期限上限（天）、最多续几次。 */
export const MAX_REVIEW_DAYS = 30
export const MAX_RENEWALS = 1

const addDays = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10)

/**
 * 评估到期真拦（P0）。输入：当前登记表、base 登记表（可空）、这次改动碰到的全部文件（可空）、今天。
 *   · 过期 + 碰了它的 paths：under-review 的 reviewBy 已过（today > reviewBy），这次改动又碰了该条目的文件 → 报。
 *     例外就是「改动本身是评估 / 替换」：同一次改动把它改离 under-review（或删掉条目）——那时它已不是 under-review，自然不报。
 *     没碰它的 paths 的改动不被它拖住（它由 audit:self-written 列进周期清单）。
 *   · 新登记（或刚改成 under-review）的 reviewBy 距今不超过 MAX_REVIEW_DAYS；存量条目的日期不动、不追溯。
 *   · 延期（reviewBy 比 base 晚）必须同时在 renewed 里加一条记录，延后后仍不超过 MAX_REVIEW_DAYS；最多续 MAX_RENEWALS 次。
 */
export function evaluateReviewDeadlines({ registry, baseRegistry = null, changedFiles = null, today }) {
  const errors = []
  const baseById = new Map((baseRegistry?.entries ?? []).map((entry) => [entry.id, entry]))
  const limit = addDays(today, MAX_REVIEW_DAYS)
  for (const entry of registry?.entries ?? []) {
    if (entry.status !== 'under-review' || !DATE_ONLY.test(entry.reviewBy ?? '')) continue
    const label = `entries[${entry.id}]`
    if (changedFiles && entry.reviewBy < today && changedFiles.some((file) => (entry.paths ?? []).some((pattern) => pathMatches(pattern, file)))) {
      errors.push(`${label}: 评估已过期（reviewBy ${entry.reviewBy}），这次改动又碰了它的文件。先把评估做完：接入现成方案 / 改 to-replace（绑 plan）/ 改 justified（理由只认领域约束）；确实下不了结论，在 renewed 里记录并把 reviewBy 续到 ${limit} 之内（只能续 ${MAX_RENEWALS} 次）`)
    }
    if (!baseRegistry) continue
    const base = baseById.get(entry.id)
    if (!base || base.status !== 'under-review') {
      if (entry.reviewBy > limit) errors.push(`${label}: 新登记的 under-review，reviewBy 距今不得超过 ${MAX_REVIEW_DAYS} 天（${entry.reviewBy} > ${limit}）`)
    } else if (entry.reviewBy > base.reviewBy) {
      if ((entry.renewed?.length ?? 0) !== (base.renewed?.length ?? 0) + 1) errors.push(`${label}: reviewBy 从 ${base.reviewBy} 往后推，必须同时在 renewed 里加一条记录（on / from / reason）`)
      if (entry.reviewBy > limit) errors.push(`${label}: 续期后的 reviewBy 距今不得超过 ${MAX_REVIEW_DAYS} 天（${entry.reviewBy} > ${limit}）`)
    }
  }
  return errors
}

/** 解析 `git diff -z --numstat` 输出，返回 [{ path, additions, deletions }]（二进制 `-` 跳过）。 */
export function parseNumstatZ(raw) {
  const rows = []
  for (const record of String(raw ?? '').split('\0').filter(Boolean)) {
    const match = /^(\d+|-)\t(\d+|-)\t(.+)$/s.exec(record)
    if (!match || match[1] === '-' || match[2] === '-') continue
    rows.push({ path: match[3].replaceAll('\\', '/'), additions: Number(match[1]), deletions: Number(match[2]) })
  }
  return rows
}

/**
 * `to-replace` 增厚阻断：改动已有文件且净增行数 > 0，而该文件被
 * `status: 'to-replace'` 的自写条目认领时，阻断合并（fail-closed）；
 * 除非本次变更同时新增/改标该条目为 `to-replace` 或更新了它的 `plan` / `revisitWhen`。
 */
export function evaluateToReplaceAccretion({ registry, baseRegistry = null, modifiedFiles = [] }) {
  const toReplaceEntries = (registry?.entries ?? []).filter((entry) => entry?.status === 'to-replace')
  if (toReplaceEntries.length === 0) return []
  const baseById = baseRegistry
    ? new Map((baseRegistry?.entries ?? []).map((entry) => [entry.id, entry]))
    : null
  const errors = []
  for (const item of modifiedFiles ?? []) {
    const file = String(item?.path ?? '').replaceAll('\\', '/')
    if (!isProductionCode(file)) continue
    const additions = Number(item?.additions)
    const deletions = Number(item?.deletions)
    if (!Number.isFinite(additions) || !Number.isFinite(deletions)) continue
    const net = additions - deletions
    if (net <= 0) continue
    for (const entry of toReplaceEntries) {
      if (!(entry.paths ?? []).some((pattern) => pathMatches(pattern, file))) continue
      const baseEntry = baseById?.get(entry.id)
      const planOrRevisitUpdated = Boolean(
        baseById && (
          !baseEntry
          || baseEntry.status !== 'to-replace'
          || entry.plan !== baseEntry.plan
          || entry.revisitWhen !== baseEntry.revisitWhen
        ),
      )
      if (planOrRevisitUpdated) continue
      errors.push(
        `[to-replace 增厚阻断] 禁止在待替换文件 ${file} 上继续净增代码（净增 +${net} 行，+${additions}/-${deletions}；所属条目「${entry.id}」）`
        + ` —— 先核对能否升级或接入现成方案直接删旧；若确需临时改动，须在同一 PR 同步更新该条目的 plan 或 revisitWhen`
        + `（plan: ${entry.plan}；revisitWhen: ${entry.revisitWhen}）`,
      )
    }
  }
  return errors
}

/**
 * 主判：`added` = diff（merge-base..HEAD）里**新增**的文件 [{ path, content }]。
 * - 登记表形状错误：永远是 errors；
 * - 未被认领的新增模块：`today < enforceFrom` 出 warnings，之后出 errors；
 * - 陈旧登记（路径不存在）：同上分档；
 * - `modifiedFiles` = 已有文件改动统计 [{ path, additions, deletions }]，对 `to-replace` 净增默认阻断（除非同 PR 更新 `plan` 或 `revisitWhen`）。
 */
export function evaluateSelfWritten({ registry, added, today, exists, isDirectory, baseRegistry = null, changedFiles = null, modifiedFiles = [] }) {
  const shape = validateRegistry(registry, { exists, isDirectory })
  const errors = [
    ...shape.errors,
    ...evaluateReviewDeadlines({ registry, baseRegistry, changedFiles, today }),
    ...evaluateToReplaceAccretion({ registry, baseRegistry, modifiedFiles }),
  ]
  const warnings = []
  const advisories = []
  const enforcing = typeof registry?.enforceFrom === 'string' && today >= registry.enforceFrom
  const bucket = enforcing ? errors : warnings
  for (const message of shape.stale) bucket.push(message)

  const { inDomain, registered } = selfWrittenScope(registry)
  const violations = []
  for (const { path, content } of added ?? []) {
    if (!isGatedCodeFile(path)) continue
    if (exemptionOf(path, content)) continue
    if (inDomain(path)) continue
    if (registered(path)) continue
    violations.push(path)
  }
  if (violations.length > 0) {
    bucket.push(`${violations.length} 个新增文件落在领域豁免之外、也没有被自写登记表认领（P0：只写我们独有的）：\n`
      + violations.map((file) => `      · ${file}`).join('\n')
      + '\n      → 先找现成的框架 / 库 / 标准接入（「先查别人」的结论默认是接入）；'
      + '\n      → 确实只能自写：在 docs/engineering/self-written.json 加一条 entry'
      + '（capability / paths / alternativesChecked 带出处 / whyNotIntegrated 只认领域约束 / revisitWhen），PR 正文引用查证；'
      + '\n      → 确属 Nomi 独有：在 domainRoots 登记精确文件或具体文件名词干，说明领域理由并在 PR 正文引用查证，禁止整目录豁免。')
  }
  return { errors, warnings, advisories, violations, enforcing }
}

const stable = (value) => JSON.stringify(value, (_key, item) => (item && typeof item === 'object' && !Array.isArray(item)
  ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item))

/**
 * diff 里有没有「新增通用能力」：entries 新增 / 修改（按 id 比内容），或 domainRoots 变了（扩大领域豁免是同一种口子）。
 * 只删不改（清掉一项自写）不算——那是在减。
 */
export function registryChanges(base, head) {
  const baseEntries = new Map((base?.entries ?? []).map((entry) => [entry.id, stable(entry)]))
  const changedEntries = []
  for (const entry of head?.entries ?? []) {
    if (baseEntries.get(entry.id) !== stable(entry)) changedEntries.push(entry.id)
  }
  const baseRoots = new Set((base?.domainRoots ?? []).map((root) => stable(root)))
  const addedRoots = (head?.domainRoots ?? []).filter((root) => !baseRoots.has(stable(root))).map((root) => root.path)
  return { changed: changedEntries.length > 0 || addedRoots.length > 0, changedEntries, addedRoots }
}

/** 周期审计（R14）的「自写登记复查」：到期的、评估中的、已标待替换的，列进替换计划。 */
export function dueForReview(registry, today) {
  const rows = []
  for (const entry of registry?.entries ?? []) {
    if (entry.status === 'to-replace') rows.push({ id: entry.id, why: `待替换（计划 ${entry.plan}）` })
    else if (entry.status === 'under-review') {
      rows.push({ id: entry.id, why: entry.reviewBy <= today ? `评估已到期（${entry.reviewBy}）` : `评估中（${entry.reviewBy} 前给结论）` })
    } else if (entry.revisitBy && entry.revisitBy <= today) rows.push({ id: entry.id, why: `复查日已到（${entry.revisitBy}）：${entry.revisitWhen}` })
  }
  return rows
}

/** 路径模式的静态前缀（检查「这条登记指向的东西还在不在」用）：glob 取到第一个通配符之前的目录。 */
export function staticPrefixOf(pattern) {
  const value = String(pattern).replaceAll('\\', '/')
  const wildcard = value.search(GLOB_MARKER)
  if (wildcard === -1) return value.replace(/\/$/, '')
  const prefix = value.slice(0, wildcard)
  return prefix.endsWith('/') ? prefix.replace(/\/$/, '') : prefix.slice(0, Math.max(0, prefix.lastIndexOf('/')))
}

// 合并预检只准当前单体和一次等价切换。目录只读自锁定的 Git 对象。
const DIR = SELF_WRITTEN_FILE.slice(0, -5)
const topKeys = ['_comment', 'enforceFrom', 'genericZones', 'domainRoots', 'entries']
const by = field => (a, b) => a[field] < b[field] ? -1 : a[field] > b[field] ? 1 : 0

// JSON.parse 会覆盖同名成员。按对象作用域检查原文中的键，转义名也按解码后的值比较。
export function parseRegistrationJson(label, text) {
  try {
    const scopes = []
    for (const [token] of text.matchAll(/"(?:\\.|[^"\\])*"\s*:?|[{}]/g)) {
      if (token === '{') scopes.push(new Set())
      else if (token === '}') scopes.pop()
      else if (token.endsWith(':')) {
        const key = JSON.parse(token.slice(0, -1))
        const keys = scopes.at(-1)
        if (keys?.has(key)) throw new Error(`重复成员 ${key}`)
        keys?.add(key)
      }
    }
    return JSON.parse(text)
  } catch (error) {
    throw new Error(`${label} JSON 无效：${error.message}`, { cause: error })
  }
}

function checkFields(label, object, expected) {
  if (!object || typeof object !== 'object' || Array.isArray(object)) throw new Error(`${label} 必须是对象`)
  const keys = Object.keys(object)
  const diff = [...expected.filter(k => !keys.includes(k)), ...keys.filter(k => !expected.includes(k))]
  if (diff.length) throw new Error(`${label} 字段不符：${diff.join('、')}`)
}

function checkIdentities(items, section, field) {
  if (!Array.isArray(items)) throw new Error(`${section} 必须是数组`)
  const seen = new Set()
  for (const item of items) {
    const key = item?.[field]
    if (typeof key !== 'string' || !key.trim()) throw new Error(`${section} 缺 ${field}`)
    const normalized = section === 'domainRoots' ? key.replaceAll('\\', '/') : key
    if (seen.has(normalized)) throw new Error(`${section} 重复 ${key}`)
    seen.add(normalized)
  }
}

function rootGroup(root, groups) {
  const value = root?.path?.replaceAll('\\', '/') ?? ''
  if (value.split('/').some(part => !part || part === '..' || part === '.')) throw new Error(`领域路径非法：${value}`)
  const parts = path.posix.dirname(value).split('/').slice(0, 3)
  if (parts.some(part => !/^[a-zA-Z0-9_-]+$/.test(part))) throw new Error(`无法编码领域路径：${value}`)
  const original = parts.join('.')
  const group = original.toLowerCase()
  if (groups.has(group) && groups.get(group) !== original) throw new Error(`领域组大小写碰撞：${original} 与 ${groups.get(group)}`)
  groups.set(group, original)
  return `roots.${group}.json`
}

function assembleRegistration(tree) {
  const names = []
  for (const [file, row] of tree.rows) {
    if (!file.startsWith(DIR + '/')) continue
    const name = file.slice(DIR.length + 1)
    if (name.includes('/') || row.type === 'tree') throw new Error(`不允许子目录 ${file}`)
    if (row.type !== 'blob' || !['100644', '100755'].includes(row.mode)) throw new Error(`${file} 必须是普通文件`)
    if (name !== META_FILE && !/^(entry|roots)\..+\.json$/.test(name)) throw new Error(`未知分片 ${file}`)
    names.push(name)
  }
  const texts = tree.read(names.map(name => DIR + '/' + name))
  const { meta, entries: parts } = assemble(DIR, names, name => texts.get(DIR + '/' + name), (label, text) => {
    const value = parseRegistrationJson(label, text)
    if (formatEntryJson(value) !== text) throw new Error(`${label} 请使用 formatEntryJson`)
    return value
  })
  checkFields(META_FILE, meta, [...topKeys.slice(0, 3), 'schemaVersion'])
  if (meta.schemaVersion !== 1) throw new Error('_meta.json 的 schemaVersion 必须是 1')
  const entries = []
  const domainRoots = []
  const groups = new Map()
  for (const { name, value } of parts) {
    if (name.startsWith('entry.')) {
      if (typeof value?.id !== 'string' || !/^[a-z0-9-]+$/.test(value.id)) throw new Error(`${name} id 非法`)
      const expected = `entry.${value.id}.json`
      if (name !== expected) throw new Error(`${name} 应为 ${expected}`)
      entries.push(value)
    } else {
      if (!Array.isArray(value) || !value.length) throw new Error(`${name} 不能是空组`)
      for (const root of value) {
        const expected = rootGroup(root, groups)
        if (name !== expected) throw new Error(`${name} 中 ${root.path} 应放在 ${expected}`)
        domainRoots.push(root)
      }
    }
  }
  return {
    _comment: meta._comment, enforceFrom: meta.enforceFrom, genericZones: meta.genericZones,
    entries: entries.sort(by('id')), domainRoots: domainRoots.sort(by('path')),
  }
}

export function registrationShape({ rows }) {
  const reserved = ['docs', 'docs/engineering', DIR, SELF_WRITTEN_FILE, 'scripts', SELF_WRITTEN_LOC_FILE]
  for (const file of rows.keys()) {
    const original = reserved.find(key => key === file.toLowerCase())
    if (original && file !== original) throw new Error(`${file} 是 ${original} 的大小写别名`)
  }
  if (rows.has(DIR) && rows.has(SELF_WRITTEN_FILE)) throw new Error(`${DIR} 与 ${SELF_WRITTEN_FILE} 双存`)
  if (rows.has(DIR) && rows.get(DIR).type !== 'tree') throw new Error(`${DIR} 必须是目录`)
  return rows.has(DIR) ? 'directory' : 'single'
}

export function decodeSelfWrittenTree(tree) {
  const label = registrationShape(tree) === 'directory' ? DIR : SELF_WRITTEN_FILE
  if (!tree.rows.has(label)) throw new Error(`缺少 ${label}`)
  const registry = label === DIR ? assembleRegistration(tree)
    : parseRegistrationJson(label, tree.read([label]).get(label))
  checkFields(label, registry, topKeys)
  if (!Array.isArray(registry._comment)) throw new Error(`${label} 缺 _comment 数组`)
  checkIdentities(registry.entries, 'entries', 'id')
  checkIdentities(registry.domainRoots, 'domainRoots', 'path')
  checkIdentities(registry.genericZones, 'genericZones', 'path')
  for (const entry of registry.entries) {
    if (!Array.isArray(entry.paths) || !entry.paths.every(p => typeof p === 'string' && p.trim())) throw new Error(`${entry.id} paths 非法`)
  }
  const { errors } = validateRegistry(registry, {
    exists: pattern => tree.rows.has(staticPrefixOf(pattern)),
    isDirectory: file => tree.rows.get(file)?.type === 'tree',
  })
  if (errors.length) throw new Error(`${label}：${errors.join('；')}`)
  return registry
}

function differences(before, after, field) {
  const index = items => new Map(items.map(item => [item[field], item]))
  const a = index(before)
  const b = index(after)
  return [
    ...[...a.keys()].filter(key => !b.has(key)).map(key => `缺 ${key}`),
    ...[...b.keys()].filter(key => !a.has(key)).map(key => `多 ${key}`),
    ...[...a.keys()].filter(key => b.has(key) && !isDeepStrictEqual(a.get(key), b.get(key))).map(key => `改 ${key}`),
  ]
}

export function verifyRegistrationMove(before, after, today) {
  const a = before.registry
  const b = after.registry
  const changes = [
    ...differences(a.entries, b.entries, 'id'),
    ...differences(a.domainRoots, b.domainRoots, 'path'),
    ...differences(a.genericZones, b.genericZones, 'path'),
    ...topKeys.slice(0, 3).filter(key => !isDeepStrictEqual(a[key], b[key])).map(key => `改 ${key}`),
  ]
  if (changes.length) throw new Error(`登记不等：${changes.join('、')}`)
  const original = before.tree.rows
  const moved = after.tree.rows
  if (!isDeepStrictEqual(original.get(SELF_WRITTEN_LOC_FILE), moved.get(SELF_WRITTEN_LOC_FILE))) {
    throw new Error(`上限 ${SELF_WRITTEN_LOC_FILE} blob 或 mode 改变`)
  }
  // 目录 OID 覆盖所有后代，同时列出具体路径以便修正纯改名和 chmod。
  for (const file of new Set([...original.keys(), ...moved.keys()])) {
    if (/^(src|electron)$/i.test(file) && file !== file.toLowerCase()) {
      throw new Error(`生产根 ${file} 是 ${file.toLowerCase()} 的大小写别名`)
    }
    if (/^(src|electron)(\/|$)/.test(file) && !isDeepStrictEqual(original.get(file), moved.get(file))) {
      throw new Error(`生产树 ${file} 的 mode、类型或 OID 改变`)
    }
  }
  if (!isDeepStrictEqual(before.measurement, after.measurement)) throw new Error('生产归属或物理行数改变')
  const review = reg => dueForReview(reg, today).sort(by('id'))
  if (!isDeepStrictEqual(review(a), review(b)) || registryChanges(a, b).changed) throw new Error('复查或 H8 登记差异改变')
}
