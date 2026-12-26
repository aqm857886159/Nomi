// 社区二维码的唯一 owner：群码过期的时刻、构建时的过期判断、标签里的日期、带内容哈希的图地址，都只在这里。
// 数据在 content.mjs 的 shared.groupQr = { src, expires: 'YYYY-MM-DD' }；换码 = 换一张图 + 改这个日期。
// 三处共用同一个过期时刻（到期当天 00:00 北京时间）：构建（renderCommunity）、页面脚本（client.mjs）、提醒脚本（check:community-qr）。
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

export const EXPIRES_AT_SUFFIX = 'T00:00:00+08:00'
const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export function expiryInstant(expires) {
  const instant = Date.parse(`${expires}${EXPIRES_AT_SUFFIX}`)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(expires)) || Number.isNaN(instant)) throw new Error(`groupQr.expires must be YYYY-MM-DD: ${expires}`)
  return instant
}

export function isExpired(expires, now = Date.now()) {
  return now >= expiryInstant(expires)
}

/** 「12 月 17 日」/「Dec 17」，从 expires 算出，不手写。 */
export function formatExpiry(expires, locale) {
  const [, month, day] = String(expires).split('-').map(Number)
  return locale === 'en' ? `${EN_MONTHS[month - 1]} ${day}` : `${month} 月 ${day} 日`
}

export function fillTemplate(template, values) {
  return String(template).replace(/\{(\w+)\}/g, (_, key) => {
    if (!(key in values)) throw new Error(`community copy placeholder {${key}} has no value`)
    return values[key]
  })
}

/** 固定文件名的图加内容哈希参数：/assets/* 是一年 immutable，换图后不加参数会被缓存死。 */
export function versionedAsset(src) {
  const file = path.join(root, 'marketing', src)
  const hash = createHash('sha256').update(fs.readFileSync(file)).digest('hex').slice(0, 10)
  return `${src}?v=${hash}`
}

/** 已提交的首页是哪个状态：两个 --check 用它，不看墙上时间（日期不能让所有无关 PR 一起红）。 */
export function committedHomeExpired() {
  const file = path.join(root, 'marketing/index.html')
  return fs.existsSync(file) && fs.readFileSync(file, 'utf8').includes('data-community-qr data-expired="true"')
}

/** 「构建沿用已提交状态」的钉子（类比 SOURCE_DATE_EPOCH）：设为 committed 时，写盘构建也不读墙上时间。 */
export const QR_STATE_ENV = 'NOMI_SITE_QR_STATE'

/**
 * 构建入口，全仓唯一读墙上时间决定官网内容的地方。
 * 写盘构建（换码 / 日常 build:site）看当下时间；任何「检查」路径（--check、模拟部署重建门岗）沿用已提交状态，
 * 因为检查是在问「已提交的 == 重建出来的」，日期一到不能让所有无关 PR 一起红。
 */
import { shared } from './content.mjs'

const DAY = 86_400_000
export const REMIND_DAYS = 3

export function communityQrReminder({ expires, now = Date.now(), builtExpired = false }) {
  const remainingDays = Math.ceil((expiryInstant(expires) - now) / DAY)
  const lines = []
  if (remainingDays <= 0) {
    lines.push(`群码已于 ${expires} 00:00（北京时间）过期：官网页面脚本已自动只显示维护者码；请向用户要新码并按上面两步换码。`)
    if (!builtExpired) lines.push('已提交的首页仍是「未过期」状态，换码后重新 pnpm run build:site 即可（运行时脚本已经替换，访客看到的是对的）。')
  } else if (remainingDays <= REMIND_DAYS) {
    lines.push(`群码将在 ${expires} 00:00（北京时间）过期（剩余 ${remainingDays} 天）：现在去向用户要新码。`)
  }
  return { remainingDays, lines }
}

export function communityQrLines(now = Date.now()) {
  return communityQrReminder({ expires: shared.groupQr.expires, now, builtExpired: committedHomeExpired() }).lines
}

export function groupQrExpiredForBuild(expires, { check, env = process.env }) {
  return check || env[QR_STATE_ENV] === 'committed' ? committedHomeExpired() : isExpired(expires)
}
