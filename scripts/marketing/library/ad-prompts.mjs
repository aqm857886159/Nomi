// 广告提示词：一条一页（/prompts/<名字>），类目页的卡片直接指它。
// 目录里的 52 条从 site-data.json 来；「护手霜 15 秒」是随软件带的那条片子，词和画面都读 electron/shared/firstFilm.ts，不另抄一份。
import { FIRST_FILM_PRODUCT_NODE, FIRST_FILM_SHOTS } from '../../../electron/shared/firstFilm.ts'
import { facts } from '../../readme/facts.mjs'
import { libraryGroups, libraryPaths } from './data.mjs'
import { skillSummary, skillTitle } from './skill-i18n.mjs'
import { skillMedia, stillFor } from './skill-stills.mjs'
import { webpSize } from './webp-size.mjs'

export const AD_GROUP = 'advertising'

/** 按「拍的是什么」分：来的人先想到自己的产品，不是手法。新条目不登记，构建就停。 */
export const AD_KINDS = [
  { id: 'beauty', label: { 'zh-CN': '护肤美妆', en: 'Skincare' }, names: ['absorption-time-lapse-hydrating-serum', 'bathroom-mirror-skincare-truth', 'black-serum-cold-marble', 'conservatory-serum-calm', 'cracked-heels-glass-floor', 'dull-skin-to-glow', 'glow-up-transformation-whip', 'pov-morning-skincare-drop', 'product-condensation', 'product-unboxing'] },
  { id: 'food', label: { 'zh-CN': '吃的喝的', en: 'Food and drink' }, names: ['3pm-crash-lit-desk', 'car-vlog-supplement-confession', 'chocolate-fold-and-crackle', 'coffee-bloom-resurrection', 'coffee-pour', 'cold-brew-pour-cascade', 'cross-section-cutaway-cold-brew-filter', 'desk-coffee-morning-ritual', 'espresso-slow-pour', 'honey-drizzle-on-toast', 'ramen-steam-ritual', 'sparkling-citrus-burst', 'sunrise-pour-over-ritual'] },
  { id: 'shoes', label: { 'zh-CN': '鞋', en: 'Shoes' }, names: ['product-before-after', 'product-turntable', 'rain-slick-city-run-at-dusk', 'scuffed-soles-clean-strike', 'sneaker-tissue-reveal', 'sneaker-unboxing-on-stairs', 'sneaker-wet-concrete', 'this-or-that-sneaker-split', 'x-ray-energy-return-running-midsole'] },
  { id: 'eyewear', label: { 'zh-CN': '眼镜腕表', en: 'Eyewear and watches' }, names: ['boardwalk-eyewear-heat-haze', 'eyewear-desert-noon', 'eyewear-light', 'foggy-lens-sharp-city', 'foggy-lens-to-sharp', 'try-on-eyewear-street-spin', 'watch-drawer-slide'] },
  { id: 'home', label: { 'zh-CN': '香氛蜡烛', en: 'Candles' }, names: ['candle-cozy-rainy-night', 'candle-midnight-library', 'candle-mood', 'candle-wax-press', 'candlelit-vinyl-wind-down', 'cluttered-desk-candle-reset', 'expectation-vs-reality-candle', 'exploded-assembly-reveal-clean-burn-candle'] },
  { id: 'gadget', label: { 'zh-CN': '数码小件', en: 'Gadgets' }, names: ['burnt-tongue-steady-sip', 'gadget-foam-cradle', 'green-screen-spec-reveal', 'product-exploded-view', 'thermal-data-overlay-smart-mug'] },
]
const kindOf = new Map(AD_KINDS.flatMap((kind) => kind.names.map((name) => [name, kind.id])))

const HAND_CREAM = {
  slug: 'hand-cream-15s',
  kind: 'beauty',
  title: { 'zh-CN': '护手霜 15 秒广告', en: '15-second hand cream ad' },
  summary: { 'zh-CN': '冬天手干，挤霜抹开，停在产品上。', en: 'Dry winter hands, a squeeze of cream, a hold on the product.' },
  shotLabel: { 'zh-CN': (n, seconds) => `第 ${n} 镜（${seconds} 秒）`, en: (n, seconds) => `Shot ${n} (${seconds} s)` },
  cover: { src: '/assets/library/hand-cream-15s.webp', alt: { 'zh-CN': '「冬禾」护手霜立在雪天的木窗台上，旁边一枝冬青', en: 'A tube of Donghe hand cream on a wooden sill in the snow, a sprig of holly beside it' } },
  /** 照着拍时要换成自己的那几处，页面上标色。 */
  swap: { 'zh-CN': ['护手霜', '白色铝管', '墨绿色', '「冬禾」', '铝管', '冬青', '针织围巾'], en: ['hand cream', 'white aluminium tube', 'dark green ribbed cap', 'dark green brand name', 'brand name', 'holly', 'knitted scarf'] },
}

const COPY_JOINER = { 'zh-CN': '：', en: ': ' }

function handCream(locale) {
  const parts = FIRST_FILM_SHOTS.map((shot, index) => ({
    label: HAND_CREAM.shotLabel[locale](index + 1, facts.seconds),
    title: shot.title[locale],
    text: shot.prompt[locale],
    media: stillFor(`hand-cream-${index + 1}`, locale),
  }))
  return {
    slug: HAND_CREAM.slug,
    kind: HAND_CREAM.kind,
    ownFilm: true,
    title: HAND_CREAM.title[locale],
    summary: HAND_CREAM.summary[locale],
    seconds: facts.shots * facts.seconds,
    shape: 'portrait',
    swap: HAND_CREAM.swap[locale],
    parts,
    text: parts.map((part) => `${part.label}${COPY_JOINER[locale]}${part.text}`).join('\n\n'),
    product: {
      text: FIRST_FILM_PRODUCT_NODE.prompt[locale],
      media: { src: '/assets/library/hand-cream-15s-product.webp', alt: FIRST_FILM_PRODUCT_NODE.title[locale], ...webpSize('/assets/library/hand-cream-15s-product.webp') },
    },
    cover: { src: HAND_CREAM.cover.src, alt: HAND_CREAM.cover.alt[locale], ...webpSize(HAND_CREAM.cover.src) },
    find: `${HAND_CREAM.title['zh-CN']} ${HAND_CREAM.title.en}`,
  }
}

const SHAPES = [['portrait', /\b9:16\b|\bvertical (?!split)/i], ['square', /\b1:1\b/i], ['landscape', /\b16:9\b|\bhorizontal\b/i]]

/** 目录里叫 curated-xxx，页面地址不带前缀。 */
export const adSlug = (item) => item.name.replace(/^curated-/, '')

function catalogEntry(item, locale) {
  const slug = adSlug(item)
  const kind = kindOf.get(slug)
  if (!kind) throw new Error(`广告提示词 ${item.name} 没有登记拍的是什么（ad-prompts.mjs 的 AD_KINDS）`)
  const title = skillTitle(item, locale)
  const media = skillMedia(item, locale, title)
  const large = media?.large ?? media?.src
  return {
    slug,
    kind,
    item,
    title,
    summary: skillSummary(item, locale),
    seconds: Math.max(0, ...[...item.body.matchAll(/(\d+)\s*[-–]\s*(\d+)\s*s/gi)].map((beat) => Number(beat[2]))) || null,
    shape: SHAPES.find(([, pattern]) => pattern.test(item.body))?.[0] ?? null,
    parts: [{ text: item.body }],
    text: item.body,
    cover: media ? { src: large, alt: title, ...webpSize(large) } : null,
    thumb: media?.src,
    find: `${item.title['zh-CN']} ${item.title.en} ${skillSummary(item, 'zh-CN')}`,
  }
}

/** 类目页和单条页读的同一份：护手霜那条打头，按品类排，没有画面的在最后。 */
export function adPrompts(data, locale) {
  const items = libraryGroups(data, 'effect').find((group) => group.id === AD_GROUP).items
  const entries = [handCream(locale), ...items.map((item) => catalogEntry(item, locale))]
  const taken = new Set([...libraryGroups(data, 'effect').map((group) => group.id), 'expressions', 'collections'])
  for (const { slug } of entries) {
    if (taken.has(slug)) throw new Error(`提示词页 /prompts/${slug} 和别的页面撞名`)
    taken.add(slug)
  }
  const order = AD_KINDS.map((kind) => kind.id)
  const byKind = entries.toSorted((left, right) => order.indexOf(left.kind) - order.indexOf(right.kind))
  return [...byKind.filter((entry) => entry.cover), ...byKind.filter((entry) => !entry.cover)]
}

export const adPromptPath = (slug) => `${libraryPaths.prompts}/${slug}`
