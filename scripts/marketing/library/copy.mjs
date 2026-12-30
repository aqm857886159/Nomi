// 三个库页面的中英文案。数据（模型、技能、提示词）不在这里——这里只有页面上的固定字句与每个分组的一段导语。
// 两种语言的键必须一一对应（assertLibraryCopyParity）。
// 每种语言一份：copyZhCN.mjs / copyEn.mjs / copyJa.mjs；这里只汇总和核对键。
import { english } from './copyEn.mjs'
import { japanese } from './copyJa.mjs'
import { zhCN } from './copyZhCN.mjs'

export const libraryCopyByLocale = { 'zh-CN': zhCN, en: english, ja: japanese }

function shape(value) {
  if (typeof value === 'function') return 'fn'
  if (Array.isArray(value)) return value.map(shape)
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((key) => [key, shape(value[key])]))
  return typeof value
}

export function assertLibraryCopyParity() {
  if (JSON.stringify(shape(zhCN)) !== JSON.stringify(shape(english))) throw new Error('Locale parity error in library copy')
}
