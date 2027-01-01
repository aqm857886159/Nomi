// 模型库卡片的封面，按这个次序取：
// 1. 这个模型给 Nomi 自己真出过的画面（项目文件里记着是哪个模型出的才算）；
// 2. 这个模型页作品墙上第一条横屏短片的静帧（别人的作品，卡上写作者；照 docs/engineering/site-clips.md 转存，下架即一起消失）。
// 借母型号作品的版本页不借封面。都没有的模型卡上只有字，不拿别的模型的图顶。
//
// 一张封面只有一个出处：模型有自家样片页（marketing/content/launches/<slug>.json 里有成片），封面就是那条记录的
// poster，不用改这里；下面的登记表只管还没有自家样片页的模型。两处都写了同一个模型是错，直接停。
import { clipPosterSrc } from './clips.mjs'
import { hasClip } from './launches.mjs'
import { selectWorksForLocale } from './works.mjs'

const cover = (slug, alt) => ({ src: `/assets/library/model-${slug}.webp`, alt })

const REGISTERED = {
  'gpt-image-2': cover('gpt-image-2', {
    'zh-CN': '「知时」牙膏、蛋壳闹钟和半熟蛋摆在木桌上',
    en: 'A tube of Zhishi toothpaste, an eggshell alarm clock and a soft-boiled egg on a wooden table',
    ja: '木のテーブルに置かれた「知时」の歯磨き粉、卵の殻の目覚まし時計、半熟卵',
  }),
  'minimax-h3': cover('minimax-h3', {
    'zh-CN': '黏土风格的年轻人头顶蛋壳，张开双手扑过来',
    en: 'A clay-style young man with an eggshell on his head leaping forward, hands spread',
    ja: '頭に卵の殻をのせた粘土風の青年が両手を広げて飛びかかる',
  }),
  'seedance-2-0': cover('seedance-2-0', {
    'zh-CN': '牙刷上堆着一团泡沫，后面立着「知时」牙膏',
    en: 'A mound of foam on a toothbrush with a tube of Zhishi toothpaste behind it',
    ja: '歯ブラシに盛られた泡と、その後ろに立つ「知时」の歯磨き粉',
  }),
}

const CREDIT = { 'zh-CN': '画面', en: 'Footage', ja: '映像' }

function wallCover(slug, name, locale, worksDir, clipsDir) {
  const { clips, borrowed } = selectWorksForLocale(slug, locale === 'ja' ? 'en' : locale, worksDir, clipsDir)
  const first = borrowed ? undefined : clips.find(({ clip }) => clip.width > clip.height)
  if (!first) return null
  const author = first.work.authorDisplay || first.work.author
  const alt = { 'zh-CN': `${author} 用 ${name} 做的作品画面`, en: `A frame from ${author}'s work made with ${name}`, ja: `${author} が ${name} で作った作品の一場面` }
  return { src: clipPosterSrc(first.clip.id), alt, width: first.clip.width, height: first.clip.height, credit: `${CREDIT[locale]}${locale === 'en' ? ': ' : '：'}${author}` }
}

export function modelCovers(launches, models = [], locale = 'zh-CN', { worksDir, clipsDir } = {}) {
  const covers = { ...REGISTERED }
  for (const { slug, sample } of launches.filter(hasClip)) {
    if (slug in REGISTERED) throw new Error(`${slug} 有自家样片页，封面只认 launches/${slug}.json 的 poster：从 model-covers.mjs 的登记表里删掉它`)
    covers[slug] = { src: sample.clip.poster, alt: sample.title }
  }
  for (const { slug, label } of models) {
    const borrowed = covers[slug] ? null : wallCover(slug, label, locale, worksDir, clipsDir)
    if (borrowed) covers[slug] = borrowed
  }
  return covers
}
