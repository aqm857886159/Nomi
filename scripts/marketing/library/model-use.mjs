// 模型库卡片上那一句「拿它做什么」。只从目录里核过的能力字段拼（site-data.json 的 facts），不写评价、不写没试过的长处。
// 字段是各接入取的并集：「至少有一家能做到」。只有展示具体渠道的报价时才按该渠道核对声音。
import { copyFor } from './common.mjs'

export const hasSound = ({ facts }, vendor) => Boolean(facts.audio && (!facts.audioVendors || (vendor ? facts.audioVendors.includes(vendor) : facts.audioVendors.length)))

/** 返回 { text, fields }：fields 是这句话用到的目录字段，出处表照它填。 */
export function modelUse(model, locale) {
  const use = copyFor(locale).models.use
  const { intents, references: refs, modeTerms } = model.facts
  const fields = new Set()
  const has = (intent) => intents.includes(intent) && fields.add(`intents:${intent}`)
  const slot = (kind) => kind in refs && fields.add(`references.${kind}=${refs[kind] ?? '未标上限'}`)
  const write = Boolean(has('text'))
  const first = Boolean(slot('first_frame'))
  const last = Boolean(slot('last_frame'))
  const images = Boolean(slot('image_ref'))
  const videos = Boolean(slot('video_ref'))
  const audios = Boolean(slot('audio_ref'))
  const edit = Boolean(has('edit'))

  if (model.kind === 'image') return { text: use.image({ write, images, count: refs.image_ref, edit }), fields: [...fields] }
  if (model.kind === 'audio') {
    const music = modeTerms.length === 1 && modeTerms[0] === '音乐生成'
    if (music) fields.add('modeTerms:音乐生成')
    return { text: use.audio({ music, audios, videos, images }), fields: [...fields] }
  }
  const sound = hasSound(model)
  if (sound) fields.add(model.facts.audioVendors ? `audioVendors:${model.facts.audioVendors.join('/')}` : 'audio')
  const media = [
    first ? (last ? use.firstLast : use.first) : null,
    images ? use.refImages(refs.image_ref) : null,
  ].filter(Boolean)
  return { text: use.video({ write, media, videos, audios, sound, edit }), fields: [...fields] }
}
