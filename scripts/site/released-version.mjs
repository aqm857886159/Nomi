// 只有 site:refresh-releases 从正式标签取发布信息。构建和核对只消费已提交的 site-data.json。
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

/** 版本号与安装包运行时必须成对读写，缺一不可。 */
export function readSiteRelease({ releasedVersion, releasedElectronVersion }) {
  for (const [field, value] of Object.entries({ releasedVersion, releasedElectronVersion })) {
    const parsed = parseStableVersion(value)
    if (!parsed || parsed.join('.') !== value) {
      throw new Error(`缺少精确的 ${field}，请检查发版标签并运行 pnpm run site:refresh-releases`)
    }
  }
  return { releasedVersion, releasedElectronVersion }
}

/** 这个技能、提示词、版本说明该不该上官网。没声明 availableSince 照旧展示；声明了但版本没到或版本拿不到，不展示。 */
export function isReleasedForSite(availableSince, releasedVersion) {
  if (availableSince === undefined || availableSince === null || availableSince === '') return true
  const since = parseStableVersion(availableSince)
  const released = parseStableVersion(releasedVersion)
  if (!since || !released) return false
  return compareVersions(released, since) >= 0
}
