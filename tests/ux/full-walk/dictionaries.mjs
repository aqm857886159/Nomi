// 界面文案的中英两份词典，和从词典按键取文案的几个函数（走查、门岗都从这里读，不另写一份中文 / 英文原话）。
// 单独一份：只要词典的门岗（测试抄文案、不谈钱、走查目录）不用把 invariants.mjs 读上限时带的 Agent 那一大串模块也载进来。
import { require as tsxRequire } from 'tsx/cjs/api'

export const UI_LOCALES = Object.freeze(['zh-CN', 'en'])

let cachedDictionaries
/**
 * 界面文案的中英两份词典（`src/i18n/resources.ts`，界面文字的唯一真相源）。
 * 监视器认「界面说了什么」、目录自检核 visibleText 的 key，都从这里读——不在走查里另写一份中文 / 英文原话，
 * 否则文案一改、英文界面那一档就悄悄瞎了（第一版就栽过：英文的「预算已用完」「可能已经提交」全是猜的，一条都没认出来）。
 */
export function loadDictionaries() {
  if (cachedDictionaries) return cachedDictionaries
  const { resources } = tsxRequire('../../../src/i18n/resources.ts', import.meta.url)
  cachedDictionaries = Object.freeze(Object.fromEntries(UI_LOCALES.map((locale) => [locale, resources[locale].translation])))
  return cachedDictionaries
}

/** 词典里的一条文案（`a.b.c`）。读不到就抛：key 改名了，监视器要跟着改，不许回落到自己写的一句。 */
export function uiText(locale, key, dictionaries = loadDictionaries()) {
  const value = String(key).split('.').reduce((node, part) => (node == null ? undefined : node[part]), dictionaries[locale])
  if (typeof value !== 'string') throw new Error(`full-walk 读不到界面文案 ${key}（${locale}）——文案 key 改了，监视器要跟着改`)
  return value
}

/**
 * 一条文案填好占位：带 `count` 时按 i18next 的复数后缀取（英文 1 是 `_one`，其余与中文都是 `_other`；词典里没有复数键就用原键）。
 * 走查断言「界面上写的是不是这一句」用它，不在走查里另抄一份文案。
 */
export function uiTextWith(locale, key, values = {}, dictionaries = loadDictionaries()) {
  let template
  if (values.count !== undefined) {
    const suffix = Number(values.count) === 1 ? 'one' : 'other'
    try { template = uiText(locale, `${key}_${suffix}`, dictionaries) } catch { template = uiText(locale, key, dictionaries) }
  } else {
    template = uiText(locale, key, dictionaries)
  }
  return template.replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, (_, name) => String(values[name] ?? `{{${name}}}`))
}

/**
 * 付费确认条主按钮说的是几镜（2026-11-15 拆开后确认条不画标题问话，数量只在主按钮上）：单段那一句「生成」没有数字 → 1；
 * 「生成 N 段 / 张」读数字；别的（「再试一次」、去核对）→ null，不猜。按钮后面可能跟着「⏎」，按开头对。
 */
export function spendButtonCount(label, locale, dictionaries = loadDictionaries()) {
  const text = String(label ?? '').replace('⏎', '').trim()
  if (!text) return null
  if (text === uiTextWith(locale, 'agentPanelV4.spendCard.generate', {}, dictionaries)) return 1
  const digits = /(\d+)/.exec(text)?.[1]
  return digits ? Number(digits) : null
}

/** 把一条带 `{{占位}}` 的文案变成正则源码：字面部分原样转义，占位变成同名捕获组（anchored = 必须从头开始）。 */
export function uiTextPattern(template, { anchored = false } = {}) {
  const seen = new Set()
  const body = String(template).split(/(\{\{\s*[A-Za-z0-9_]+\s*\}\})/).map((part) => {
    const placeholder = /^\{\{\s*([A-Za-z0-9_]+)\s*\}\}$/.exec(part)
    if (!placeholder) return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const name = placeholder[1]
    if (seen.has(name)) return `\\k<${name}>`
    seen.add(name)
    return `(?<${name}>.+?)`
  }).join('')
  return `${anchored ? '^' : ''}${body}`
}
