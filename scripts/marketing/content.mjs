import { english } from './contentEn.mjs'
import { japanese } from './contentJa.mjs'
import { zhCN } from './contentZhCN.mjs'

export { homeShot, macFloorForElectron, promoStill, shared } from './contentShared.mjs'

export const contentByLocale = Object.freeze({ 'zh-CN': zhCN, en: english, ja: japanese })

function compareParity(left, right, path = '') {
  const location = path || 'root'
  if (typeof left === 'number' || typeof right === 'number') {
    if (left !== right) throw new Error(`Locale parity error at ${location}`)
    return
  }
  if (typeof left === 'string' || typeof right === 'string') {
    // 空字符串只允许两边同时为空（文件夹树的根那一行没有说明）。
    if (typeof left !== 'string' || typeof right !== 'string' || Boolean(left.trim()) !== Boolean(right.trim())) {
      throw new Error(`Locale parity error at ${location}`)
    }
    return
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
      throw new Error(`Locale parity error at ${location}`)
    }
    left.forEach((item, index) => compareParity(item, right[index], `${path}[${index}]`))
    return
  }
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') {
    if (left !== right) throw new Error(`Locale parity error at ${location}`)
    return
  }
  const leftKeys = Object.keys(left).sort()
  const rightKeys = Object.keys(right).sort()
  if (leftKeys.join('\0') !== rightKeys.join('\0')) throw new Error(`Locale parity error at ${location}`)
  for (const key of leftKeys) compareParity(left[key], right[key], path ? `${path}.${key}` : key)
}

export function assertLocaleParity() {
  compareParity(zhCN, english)
  compareParity(zhCN, japanese)
  const wayIds = (content) => content.yours.ways.map(({ id }) => id).join('\0')
  if (wayIds(zhCN) !== wayIds(english)) throw new Error('Locale parity error at yours.ways')
  const stepIds = zhCN.quickstart.steps.map(({ id }) => id)
  if (stepIds.join('\0') !== ['install', 'connect', 'ask', 'export'].join('\0')) {
    throw new Error('Locale parity error at quickstart.steps')
  }
}
