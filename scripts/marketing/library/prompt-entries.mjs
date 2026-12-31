// 提示词库里的每一条：叫什么、原文、画面、地址。一条一页（/prompts/<名字>），类目页的卡片和单条页读的是同一份。
// 目录里的从 site-data.json 来；「护手霜 15 秒」是随软件带的那条片子，词和画面都读 electron/shared/firstFilm.ts，不另抄一份。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { FIRST_FILM_PRODUCT_NODE, FIRST_FILM_SHOTS } from '../../../electron/shared/firstFilm.ts'
import { facts } from '../../readme/facts.mjs'
import { isReleasedForSite } from '../../site/released-version.mjs'
import { otherLocale } from '../shell.mjs'
import { copyFor, localized } from './common.mjs'
import { collectionsWithPages, libraryGroups, libraryPaths } from './data.mjs'
import { zhCollectionEntry } from './skill-i18n.mjs'
import { groupMedia, skillMedia, stillFor } from './skill-stills.mjs'
import { webpSize } from './webp-size.mjs'

const contentDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../marketing/content/prompts')

/** 类目里再分的几类，页面上是一排筛选钮。登记了分类的类目，每一条都得归进去，漏一条构建就停。 */
const KINDS = {
  // 来的人先想到自己的产品，不是手法。
  advertising: [
    { id: 'beauty', label: { 'zh-CN': '护肤美妆', en: 'Skincare' }, names: ['absorption-time-lapse-hydrating-serum', 'bathroom-mirror-skincare-truth', 'black-serum-cold-marble', 'conservatory-serum-calm', 'cracked-heels-glass-floor', 'dull-skin-to-glow', 'glow-up-transformation-whip', 'pov-morning-skincare-drop', 'product-condensation', 'product-unboxing'] },
    { id: 'food', label: { 'zh-CN': '吃的喝的', en: 'Food and drink' }, names: ['3pm-crash-lit-desk', 'car-vlog-supplement-confession', 'chocolate-fold-and-crackle', 'coffee-bloom-resurrection', 'coffee-pour', 'cold-brew-pour-cascade', 'cross-section-cutaway-cold-brew-filter', 'desk-coffee-morning-ritual', 'espresso-slow-pour', 'honey-drizzle-on-toast', 'ramen-steam-ritual', 'sparkling-citrus-burst', 'sunrise-pour-over-ritual'] },
    { id: 'shoes', label: { 'zh-CN': '鞋', en: 'Shoes' }, names: ['product-before-after', 'product-turntable', 'rain-slick-city-run-at-dusk', 'scuffed-soles-clean-strike', 'sneaker-tissue-reveal', 'sneaker-unboxing-on-stairs', 'sneaker-wet-concrete', 'this-or-that-sneaker-split', 'x-ray-energy-return-running-midsole'] },
    { id: 'eyewear', label: { 'zh-CN': '眼镜腕表', en: 'Eyewear and watches' }, names: ['boardwalk-eyewear-heat-haze', 'eyewear-desert-noon', 'eyewear-light', 'foggy-lens-sharp-city', 'foggy-lens-to-sharp', 'try-on-eyewear-street-spin', 'watch-drawer-slide'] },
    { id: 'home', label: { 'zh-CN': '香氛蜡烛', en: 'Candles' }, names: ['candle-cozy-rainy-night', 'candle-midnight-library', 'candle-mood', 'candle-wax-press', 'candlelit-vinyl-wind-down', 'cluttered-desk-candle-reset', 'expectation-vs-reality-candle', 'exploded-assembly-reveal-clean-burn-candle'] },
    { id: 'gadget', label: { 'zh-CN': '数码小件', en: 'Gadgets' }, names: ['burnt-tongue-steady-sip', 'gadget-foam-cradle', 'green-screen-spec-reveal', 'product-exploded-view', 'thermal-data-overlay-smart-mug'] },
  ],
  camera: [
    { id: 'move', label: { 'zh-CN': '镜头怎么动', en: 'Movement' }, names: ['effect-camera-04', 'effect-camera-07', 'effect-camera-10', 'effect-camera-13', 'effect-camera-21'] },
    { id: 'angle', label: { 'zh-CN': '从哪儿看', en: 'Angle' }, names: ['effect-camera-02', 'effect-camera-03', 'effect-camera-05', 'effect-camera-06', 'effect-camera-28', 'effect-camera-29', 'effect-camera-30'] },
    { id: 'look', label: { 'zh-CN': '光和快慢', en: 'Light and speed' }, names: ['effect-camera-08', 'effect-camera-09', 'effect-camera-11', 'effect-camera-12'] },
    { id: 'cut', label: { 'zh-CN': '转场和剪接', en: 'Cuts and transitions' }, names: ['effect-camera-01', 'effect-camera-22', 'effect-camera-23', 'effect-camera-24', 'effect-camera-25', 'effect-camera-26', 'effect-camera-27'] },
  ],
}
const kindOf = Object.fromEntries(Object.entries(KINDS).map(([group, kinds]) => [group, new Map(kinds.flatMap((kind) => kind.names.map((name) => [name, kind.id])))]))

const HAND_CREAM = {
  since: '0.26.0',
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
const LOCALES = ['zh-CN', 'en']
const slugify = (text) => text.toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')

/** 要换成自己内容的地方：`{产品名}`、`[brand]`、`[BRAND NAME]`。 */
export const SLOT = String.raw`\{[^{}"':\n]{1,24}\}|\[(?:brand|product|[A-Z][A-Z ]{2,})\]`
const slotsOf = (text) => [...new Set(text.match(new RegExp(SLOT, 'g')) ?? [])].sort().join(' ')

/** 原文是哪种语言：去掉要换的地方，看汉字多还是英文词多。 */
export function languageOf(text) {
  const plain = text.replace(new RegExp(SLOT, 'g'), '')
  return (plain.match(/[\u4e00-\u9fff]/g) ?? []).length * 2 > (plain.match(/[A-Za-z]{2,}/g) ?? []).length ? 'zh-CN' : 'en'
}

/** 另一种语言的译文放 marketing/content/prompts/bodies/<名字>.<zh-CN|en>.txt，放进去页面上就能切换，不用改代码。 */
export const translationFile = (name, locale) => path.join(contentDir, 'bodies', `${name}.${locale}.txt`)
function bodiesOf(name, text) {
  const own = languageOf(text), other = otherLocale(own), file = translationFile(name, other)
  const bodies = { [own]: { text, parts: [{ text }] } }
  if (!fs.existsSync(file)) return bodies
  const translated = fs.readFileSync(file, 'utf8').trim()
  if (languageOf(translated) !== other) throw new Error(`${path.basename(file)} 不是 ${other} 的译文`)
  if (slotsOf(translated) !== slotsOf(text)) throw new Error(`${path.basename(file)} 里要换的地方和原文对不上：原文 ${slotsOf(text) || '没有'}，译文 ${slotsOf(translated) || '没有'}`)
  return { ...bodies, [other]: { text: translated, parts: [{ text: translated }] } }
}

function handCream(locale) {
  const bodies = Object.fromEntries(LOCALES.map((language) => {
    const parts = FIRST_FILM_SHOTS.map((shot, index) => ({
      label: HAND_CREAM.shotLabel[language](index + 1, facts.seconds),
      title: shot.title[language],
      text: shot.prompt[language],
      media: stillFor(`hand-cream-${index + 1}`, locale),
    }))
    return [language, {
      parts,
      text: parts.map((part) => `${part.label}${COPY_JOINER[language]}${part.text}`).join('\n\n'),
      swap: HAND_CREAM.swap[language],
      product: {
        text: FIRST_FILM_PRODUCT_NODE.prompt[language],
        media: { src: '/assets/library/hand-cream-15s-product.webp', alt: FIRST_FILM_PRODUCT_NODE.title[locale], ...webpSize('/assets/library/hand-cream-15s-product.webp') },
      },
    }]
  }))
  return {
    name: HAND_CREAM.slug,
    slug: HAND_CREAM.slug,
    kind: HAND_CREAM.kind,
    ownFilm: true,
    title: HAND_CREAM.title[locale],
    summary: HAND_CREAM.summary[locale],
    medium: 'video',
    seconds: facts.shots * facts.seconds,
    shape: 'portrait',
    bodies,
    cover: { src: HAND_CREAM.cover.src, alt: HAND_CREAM.cover.alt[locale], ...webpSize(HAND_CREAM.cover.src) },
    find: Object.values(HAND_CREAM.title).concat(Object.values(HAND_CREAM.summary)).join(' '),
  }
}

const SHAPES = [['portrait', /\b9:16\b|\bvertical (?!split)/i], ['square', /\b1:1\b/i], ['landscape', /\b16:9\b|\bhorizontal\b/i]]

function catalogEntry(item, locale) {
  const title = localized(locale, item.title)
  const media = skillMedia(item, locale, title)
  const large = media?.large ?? media?.src
  return {
    name: item.name,
    slug: item.name.startsWith('curated-') ? item.name.slice('curated-'.length) : slugify(item.title.en),
    source: item,
    title,
    summary: localized(locale, item.creatorSummary ?? item.summary),
    medium: item.appliesTo[0],
    seconds: Math.max(0, ...[...item.body.matchAll(/(\d+)\s*[-–]\s*(\d+)\s*s/gi)].map((beat) => Number(beat[2]))) || null,
    shape: SHAPES.find(([, pattern]) => pattern.test(item.body))?.[0] ?? null,
    bodies: bodiesOf(item.name, item.body),
    cover: media ? { src: large, alt: media.alt ?? title, ...webpSize(large) } : null,
    thumb: media?.src,
    ownPicture: media?.ownFilm ?? false,
    find: [...Object.values(item.title), ...Object.values(item.summary)].join(' '),
  }
}

/** 表情预设是 Nomi 自己写的，软件里只有中文；英文的名字和原文在 en-expressions.json。 */
let english
const FACE = { 'zh-CN': /面部表情改为：(.+?)。表情强度/, en: /facial expression: (.+?)\. Intensity/ }
function expressionEntry(item, locale) {
  english ??= JSON.parse(fs.readFileSync(path.join(contentDir, 'en-expressions.json'), 'utf8'))
  const [, mood, level] = /^builtin-expr-([a-z]+)-(\d)$/.exec(item.id)
  const words = { 'zh-CN': item, en: english[item.id] }
  const enFace = FACE.en.exec(words.en.prompt)[1].split(';')[0]
  const summary = { 'zh-CN': `${FACE['zh-CN'].exec(item.prompt)[1].split(/[，；]/).slice(0, 2).join('，')}。`, en: `${enFace[0].toUpperCase()}${enFace.slice(1)}.` }
  const title = words[locale].title
  return {
    name: item.id,
    slug: `${mood}-${level}-${slugify(words.en.title.split(' · ')[1])}`,
    kind: mood,
    title,
    summary: summary[locale],
    medium: 'image',
    bodies: Object.fromEntries(LOCALES.map((language) => [language, { text: words[language].prompt, parts: [{ text: words[language].prompt }] }])),
    cover: item.media ? { src: item.media[640], alt: title, ...webpSize(item.media[640]) } : null,
    find: LOCALES.flatMap((language) => [words[language].title, summary[language]]).join(' '),
  }
}

/** 公开合集里的：原文早就公开了，单条页给人看给人抄，不进搜索（unlisted）。 */
function collectionEntry(collection, prompt, index, locale) {
  const zh = zhCollectionEntry(collection.id, index, prompt.title)
  const english = zh.en ?? prompt.title.replace(/^.{1,24} - /, '') // 原仓库有的标题前面带着分类
  return {
    name: `p${index + 1}`,
    path: `${libraryPaths.collection(collection.id)}/${index + 1}`,
    unlisted: true,
    title: locale === 'zh-CN' ? zh.title : `${english[0].toUpperCase()}${english.slice(1)}`,
    summary: locale === 'zh-CN' ? zh.note ?? '' : '',
    medium: 'image',
    bodies: bodiesOf(`${collection.id}-${index + 1}`, prompt.prompt),
    cover: null,
    find: `${prompt.title} ${zh.title} ${zh.note ?? ''}`,
  }
}

/** 全部类目，各带自己的条目：有画面的在前。只有一条的类目不另出列表页，类目地址就是那一条的页。 */
export function promptGroups(data, locale) {
  const copy = copyFor(locale)
  const effects = libraryGroups(data, 'effect').map(({ id, label, items }) => {
    const entries = items.map((item) => ({ ...catalogEntry(item, locale), kind: kindOf[id]?.get(item.name.replace(/^curated-/, '')) }))
    if (id === 'advertising' && isReleasedForSite(HAND_CREAM.since, data.releasedVersion)) entries.unshift(handCream(locale))
    return { id, label: localized(locale, label), path: libraryPaths.effectGroup(id), kinds: KINDS[id], entries, media: groupMedia({ id, items }, locale, localized(locale, label)) }
  })
  const moods = [...new Set(data.expressions.map((item) => item.id.split('-')[2]))]
  const expressions = data.expressions.map((item) => expressionEntry(item, locale))
  const groups = [...effects, {
    id: 'expressions',
    label: copy.expressions.name,
    path: libraryPaths.expressions,
    kinds: moods.map((mood) => ({ id: mood, label: Object.fromEntries(LOCALES.map((language) => [language, copyFor(language).expressions.moods[mood]])) })),
    entries: expressions,
    media: expressions.find((entry) => entry.cover)?.cover,
  }, ...collectionsWithPages(data).map((collection) => ({
    id: collection.id,
    collection,
    label: copy.collectionLabels[collection.id] ?? collection.label,
    path: libraryPaths.collection(collection.id),
    entries: collection.prompts.map((prompt, index) => collectionEntry(collection, prompt, index, locale)),
  }))]
  const taken = new Set([...groups.map((group) => group.path), `${libraryPaths.prompts}/collections`])
  for (const group of groups) {
    const order = group.kinds?.map((kind) => kind.id) ?? []
    if (group.kinds) for (const entry of group.entries) if (!order.includes(entry.kind)) throw new Error(`提示词 ${entry.name} 没有归进「${group.label}」的哪一类（prompt-entries.mjs 的 KINDS）`)
    group.entries = group.entries.toSorted((left, right) => order.indexOf(left.kind) - order.indexOf(right.kind)).toSorted((left, right) => Number(!left.cover) - Number(!right.cover))
    if (group.entries.length === 1) { group.entries[0].path = group.path; continue }
    for (const entry of group.entries) {
      entry.path ??= `${libraryPaths.prompts}/${entry.slug}`
      if (taken.has(entry.path)) throw new Error(`提示词页 ${entry.path} 和别的页面撞名`)
      taken.add(entry.path)
    }
  }
  return groups
}
