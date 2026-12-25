import { createRequire } from 'node:module'
const { BRAND_FIGURE_FORMS, BRAND_PLACES, BRAND_SHOWS } = createRequire(import.meta.url)('../../src/design/brandPlaces.ts')

/**
 * R18 品牌规则（一题三问，从 check-board-parity.mjs 拆出以控制单文件体积）。
 * 正本：docs/design/nomi-design-system.md §3.9；位置登记表：src/design/brandPlaces.ts。
 * 日期 ≥ BRAND_REQUIRED_FROM 的板必须写 brand: { shows, place 或 why }；更早的板不追溯，但写了就照样查。
 */
export const BRAND_REQUIRED_FROM = '2026-12-27'
export const BRAND_PLACES_FILE = 'src/design/brandPlaces.ts'

export const BRAND_THREE_QUESTIONS = [
  '先按顺序答一题三问（第一个答得出的就停）：',
  '  1. 创作者这一刻在担心吗？（花钱、出错、东西可能丢了、填密钥）是 → 什么都不放（none）。走错网页不算，他什么都没丢。',
  '  2. 这一屏已经有一个纸人了吗？是 → 不放第二个。按钮里的小图标不算。',
  '  3. 这里是谁在说话？软件自己（我是谁、装我、升级我、正在加载）→ logo（N）；助手（我来干、我在干、我干完了、第一次见你）→ figure（纸人）；只需要叫出名字 → wordmark（Nomi 字标）；都不是，只是内容或工具 → none（什么都不放，默认，不用道歉）。',
  '  外面的画面多一条：第一次见面的人看得到的地方（官网、封面、README、社媒），纸人旁边一定有 Nomi 这个名字。',
].join('\n')

export const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/
export const isNonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0
const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
/** 板的日期：目录名开头的 YYYY-MM-DD（带后缀也认），取不到就取清单的 approvedOn。 */
export const boardDay = (date, manifest) => (
  /^(\d{4}-\d{2}-\d{2})(?:$|-)/.exec(String(date ?? ''))?.[1]
  ?? (ISO_DAY.test(String(manifest?.approvedOn ?? '')) ? manifest.approvedOn : null)
)
/** 板的拍板日期：优先取清单的 approvedOn（精确拍板日），取不到再退回日期目录名前缀。 */
export const approvedDateOf = (date, manifest) => (
  ISO_DAY.test(String(manifest?.approvedOn ?? ''))
    ? manifest.approvedOn
    : /^(\d{4}-\d{2}-\d{2})(?:$|-)/.exec(String(date ?? ''))?.[1] ?? null
)

/** 登记表本身：每行 shows 合法、why 非空，figure 必带合法 as，非 figure 不带 as。 */
export function checkBrandPlacesRegistry(brandPlaces = BRAND_PLACES) {
  const tag = (msg) => `[${BRAND_PLACES_FILE}] ${msg}`
  if (!isPlainObject(brandPlaces) || Object.keys(brandPlaces).length === 0) {
    return [tag('BRAND_PLACES 缺失或为空')]
  }
  const errors = []
  for (const [place, entry] of Object.entries(brandPlaces)) {
    if (!isPlainObject(entry)) {
      errors.push(tag(`${place} 必须是对象`))
      continue
    }
    if (!BRAND_SHOWS.includes(entry.shows)) {
      errors.push(tag(`${place}.shows 非法（${entry.shows}）：只认 ${BRAND_SHOWS.join(' / ')}`))
    }
    if (!isNonEmptyString(entry.why)) {
      errors.push(tag(`${place} 缺 why（none 也要写为什么）`))
    }
    if (entry.shows === 'figure') {
      if (!BRAND_FIGURE_FORMS.includes(entry.as)) {
        errors.push(tag(`${place} 是 figure，as 必须是 ${BRAND_FIGURE_FORMS.join(' / ')}，当前 ${entry.as}`))
      }
    } else if (entry.as !== undefined) {
      errors.push(tag(`${place} 不是 figure，不能写 as`))
    }
  }
  return errors
}

/**
 * R18：品牌规则。纯函数、可测。
 * - 日期 ≥ BRAND_REQUIRED_FROM 的板必须写 brand；更早的板不追溯，但写了就照样查。
 * - brand.shows ∈ logo / figure / wordmark / none。
 * - shows ∈ logo / figure / wordmark：必须有在 BRAND_PLACES 里登记的 place，且 shows 一致。
 * - shows === 'none'：必须写 why，或指向 BRAND_PLACES 里同样标 none 的 place（写了 place 就必须已登记且一致）。
 */
export function checkBrand({ board, manifest, date, brandPlaces = BRAND_PLACES }) {
  const day = boardDay(date, manifest)
  const required = Boolean(day) && day >= BRAND_REQUIRED_FROM
  const brand = manifest?.brand
  const tag = (msg) => `[${board}] ${msg}`
  if (brand === undefined || brand === null) {
    if (!required) return []
    return [tag(`${day} 起的板必须写 brand: { shows, place 或 why }。\n${BRAND_THREE_QUESTIONS}`)]
  }
  if (!isPlainObject(brand)) {
    return [tag(`brand 必须是对象 { shows, place 或 why }。\n${BRAND_THREE_QUESTIONS}`)]
  }
  if (!BRAND_SHOWS.includes(brand.shows)) {
    return [tag(`brand.shows 非法（${brand.shows}）：只能是 ${BRAND_SHOWS.join(' / ')}。\n${BRAND_THREE_QUESTIONS}`)]
  }
  const hasPlace = brand.place !== undefined && brand.place !== null
  const hasWhy = isNonEmptyString(brand.why)
  const errors = []
  if (hasPlace) {
    if (!isNonEmptyString(brand.place)) {
      errors.push(tag(`brand.place 不能为空（登记表见 ${BRAND_PLACES_FILE}）`))
    } else {
      const place = brand.place.trim()
      if (!Object.hasOwn(brandPlaces, place)) {
        errors.push(tag(`brand.place「${place}」未在 ${BRAND_PLACES_FILE} 登记：新页面 / 新位置要先答一题三问，登记一行再画。\n${BRAND_THREE_QUESTIONS}`))
      } else if (brandPlaces[place].shows !== brand.shows) {
        errors.push(tag(`brand.shows 是 ${brand.shows}，但 ${BRAND_PLACES_FILE} 里「${place}」登记的是 ${brandPlaces[place].shows}：以登记表为准，或先改登记表`))
      }
    }
  }
  if (brand.shows === 'none') {
    if (!hasWhy && !hasPlace) {
      errors.push(tag('brand.shows 为 none 时必须写 why（说明为什么不放，如「只讲价钱」「设置里不放」）或指向已登记的 none 位置'))
    }
  } else if (!hasPlace) {
    errors.push(tag(`brand.shows 为 ${brand.shows} 时必须写已登记的 place（见 ${BRAND_PLACES_FILE}）：没有登记的地方放不了形象。\n${BRAND_THREE_QUESTIONS}`))
  }
  return errors
}
