// 模型库卡片的封面。只放「这个模型给 Nomi 自己真出过的画面」：项目文件里记着是哪个模型出的才算。
// 同行的图、官方演示、上传的参考图都不算。没有的模型卡上只有字，不拿别的模型的图顶。
//
// 一张封面只有一个出处：模型有自家样片页（marketing/content/launches/<slug>.json 里有成片），封面就是那条记录的
// poster，不用改这里；下面的登记表只管还没有自家样片页的模型。两处都写了同一个模型是错，直接停。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const LAUNCHES_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../marketing/content/launches')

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

export function modelCovers(launchesDir = LAUNCHES_DIR) {
  const covers = { ...REGISTERED }
  if (!fs.existsSync(launchesDir)) return covers
  for (const name of fs.readdirSync(launchesDir).filter((file) => file.endsWith('.json'))) {
    const { slug, sample } = JSON.parse(fs.readFileSync(path.join(launchesDir, name), 'utf8'))
    if (!sample?.clip?.src || !sample.clip.poster) continue
    if (slug in REGISTERED) throw new Error(`${slug} 有自家样片页，封面只认 launches/${name} 的 poster：从 model-covers.mjs 的登记表里删掉它`)
    covers[slug] = { src: sample.clip.poster, alt: sample.title }
  }
  return covers
}
