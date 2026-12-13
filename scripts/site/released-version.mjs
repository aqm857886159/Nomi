// 官网只展示「最新已发布版本」里就有的技能。构建路径只读已提交的 marketing/data/site-data.json，不读 git 标签或环境变量；
// 唯一从 git 标签刷新版本号与各版日期的写口是 scripts/site/refresh-releases.mjs（pnpm run site:refresh-releases）。
import fs from 'node:fs'

const STABLE = /^v?(\d+)\.(\d+)\.(\d+)$/

/** 只认 x.y.z（带不带 v 都行）；预发布后缀一律不算已发布。 */
export function parseStableVersion(value) {
  const match = STABLE.exec(String(value ?? '').trim())
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null
}

export function compareVersions(left, right) {
  for (let index = 0; index < 3; index += 1) {
    if (left[index] !== right[index]) return left[index] < right[index] ? -1 : 1
  }
  return 0
}

/** 从标签列表里挑最高的正式版，返回 "x.y.z"；一个都没有返回 null。 */
export function latestStableVersion(tags) {
  let best = null
  for (const tag of tags) {
    const parsed = parseStableVersion(tag)
    if (parsed && (!best || compareVersions(parsed, best) > 0)) best = parsed
  }
  return best ? best.join('.') : null
}

/** 构建与核对共用的唯一已发布版本读口：只读已提交 site-data.json 的 releasedVersion，缺失或非法直接报错。 */
export function readCommittedReleasedVersion(siteDataFile) {
  const raw = JSON.parse(fs.readFileSync(siteDataFile, 'utf8'))
  const parsed = parseStableVersion(raw?.releasedVersion)
  if (!parsed) {
    throw new Error(`${siteDataFile} 缺少合法的 releasedVersion（先运行 pnpm run site:refresh-releases）`)
  }
  return parsed.join('.')
}

/** 这个技能该不该上官网。没声明 availableSince 照旧展示；声明了但版本没到或版本拿不到，不展示。 */
export function isReleasedForSite(availableSince, releasedVersion) {
  if (availableSince === undefined || availableSince === null || availableSince === '') return true
  const since = parseStableVersion(availableSince)
  const released = parseStableVersion(releasedVersion)
  if (!since || !released) return false
  return compareVersions(released, since) >= 0
}
