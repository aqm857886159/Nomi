import { describe, expect, it } from 'vitest'
import { encodeMention, namesInText } from './promptMentions'
import { promptDoc, promptWithCaret } from './promptDoc.testkit'
import { promptReferenceOffer, wordsWithReferences, writtenWordsOffer, type CalledImage, type PromptCallSheet, type PromptOffer, type WordsOffer } from './promptReferenceOffer'

/** 写到名字按 Tab 就连上：光标这里该给什么，一次最多一样。 */
const image = (name: string, over: Partial<CalledImage> = {}): CalledImage => ({ key: name, name, title: name, url: `nomi-local://asset/${name}.png`, linked: false, ...over })
const chip = (name: string) => encodeMention(image(name).url)

function sheet(over: { cast?: CalledImage[]; names?: string[]; room?: number; full?: number; references?: string[]; shot?: string } = {}): PromptCallSheet {
  const cast = over.cast ?? [image('陈默'), image('林夏'), image('深夜便利店')]
  let room = over.room ?? Infinity
  return {
    shot: over.shot ?? '',
    names: over.names ?? cast.map((item) => item.name),
    images: (name) => cast.filter((item) => item.name === name),
    references: (over.references ?? []).map((name) => ({ url: image(name).url, name })),
    ...(over.full === undefined ? {} : { full: over.full }),
    fits(picked) { room = over.room ?? Infinity; return picked.filter((item) => item.linked || room-- > 0) },
  }
}

const SKIP_NONE: ReadonlySet<string> = new Set()
/** 他正在打字，光标在 `|`。 */
const typing = (marked: string, given = sheet(), skipped = SKIP_NONE) => promptReferenceOffer({ ...promptWithCaret(marked), whole: false, skipped }, given)
/** 字早就写好，或刚贴进来。 */
const written = (prompt: string, given = sheet(), skipped = SKIP_NONE) => promptReferenceOffer({ doc: promptDoc(prompt), caret: null, whole: true, skipped }, given)
/** 说成一句：给谁、几张。 */
const said = (offer: PromptOffer | null) => {
  if (!offer) return null
  if (offer.kind === 'full') return `已满 ${offer.max}：${offer.image.name}`
  if (offer.kind === 'words') return `接 ${wordsWithReferences(offer, new Set(offer.picks.map((pick) => pick.image.url))).replaceAll(/@\[asset:[^\]]+\]/g, '▣')}`
  const names = offer.picks.map((pick) => pick.image.name).join('、')
  if (offer.kind === 'text') return `末尾 ${names}`
  return `连上 ${names}${offer.complete ? ` +${offer.complete}` : ''}${offer.replace ? ' 换字' : ''}`
}

describe('刚写完名字', () => {
  it.each([
    ['写完一个', '雨里的陈默|', '连上 陈默'],
    ['简称', '他走进便利店|', '连上 深夜便利店'],
    ['别处还有没连的，一起报', '陈默推开便利店|的门，林夏抬头', '连上 深夜便利店、陈默、林夏'],
    ['名字后面又打了字', '雨里的陈默推|', null],
    ['没写到谁', '雨夜，空街|', null],
    ['他、她', '他|', null],
    ['字里已经有这个人的头像', `陈默${chip('陈默')}推门，陈默|`, null],
    ['第二段里也认得', '第一段\n陈默|', '连上 陈默'],
    ['空的', '|', null],
  ])('%s：%s → %s', (_label, marked, expected) => { expect(said(typing(marked))).toBe(expected) })

  it('标签紧跟名字；别处的头像落在它自己的名字后面', () => {
    const { caret } = promptWithCaret('陈默推开便利店|的门')
    const offer = typing('陈默推开便利店|的门')
    expect(offer).toMatchObject({ kind: 'name', at: caret, picks: [{ at: caret }, { at: 3 }] })
  })
  it('前面有头像时位置不错开', () => {
    const { doc, caret } = promptWithCaret(`林夏${chip('林夏')}看着陈默|`)
    expect(doc.textBetween(caret - 2, caret)).toBe('陈默')
    expect(typing(`林夏${chip('林夏')}看着陈默|`)).toMatchObject({ at: caret, picks: [{ at: caret }] })
  })
  it('别的卡叫「林薇」时，写到「林」不出', () => {
    expect(typing('林|', sheet({ cast: [image('林薇')] }))).toBeNull()
    expect(said(typing('林薇|', sheet({ cast: [image('林薇')] })))).toBe('连上 林薇')
  })
  it('线已经连着、字里没头像：照样出，只补头像；别处已连着的不算进「全部」', () => {
    const cast = [image('陈默', { linked: true }), image('林夏', { linked: true })]
    expect(typing('林夏看着陈默|', sheet({ cast }))).toMatchObject({ picks: [{ image: { name: '陈默', linked: true } }] })
  })
  it('没出图的、他删过的：名单里没有图，不出', () => {
    expect(typing('雨里的陈默|', sheet({ cast: [], names: ['陈默'] }))).toBeNull()
  })
})

describe('放不下', () => {
  it('满了写已满几张；早写好的一段满了什么都不说', () => {
    expect(said(typing('雨里的陈默|', sheet({ room: 0, full: 3 })))).toBe('已满 3：陈默')
    expect(written('雨里的陈默', sheet({ room: 0, full: 3 }))).toBeNull()
  })
  it('满了，但线已经连着：头像照样补', () => {
    expect(said(typing('雨里的陈默|', sheet({ cast: [image('陈默', { linked: true })], room: 0, full: 3 })))).toBe('连上 陈默')
  })
  it('「全部」只算真放得下的，刚写完的先占', () => {
    expect(said(typing('林夏在便利店等陈默|', sheet({ room: 2 })))).toBe('连上 陈默、林夏')
    expect(said(typing('林夏在便利店等陈默|', sheet({ room: 1 })))).toBe('连上 陈默')
  })
  it('首尾帧挡着、不是满了：不出', () => { expect(typing('雨里的陈默|', sheet({ room: 0 }))).toBeNull() })
})

describe('早写好的、刚贴进来的', () => {
  it('末尾一颗全管，按写到的先后', () => {
    const offer = written('林夏在便利店门口等陈默。')
    expect(said(offer)).toBe('末尾 林夏、深夜便利店、陈默')
    expect(offer!.at).toBe(promptDoc('林夏在便利店门口等陈默。').content.size - 1)
  })
  it('末尾是头像、是空行，位置都对', () => {
    for (const prompt of [`陈默和林夏${chip('林夏')}`, '陈默\n']) {
      const offer = written(prompt)
      const doc = promptDoc(prompt)
      expect(said(offer)).toBe('末尾 陈默')
      expect(offer!.at).toBeGreaterThan(0)
      expect(offer!.at).toBeLessThanOrEqual(doc.content.size - 1)
      expect(doc.resolve(offer!.at).parent.isTextblock).toBe(true)
    }
  })
  it('光标正好停在名字后面也先给整段那颗；都连着了才轮到名字', () => {
    const input = { ...promptWithCaret('林夏等陈默|'), whole: true, skipped: SKIP_NONE }
    expect(said(promptReferenceOffer(input, sheet()))).toBe('末尾 林夏、陈默')
    const linked = [image('陈默', { linked: true }), image('林夏', { linked: true })]
    expect(said(promptReferenceOffer(input, sheet({ cast: linked })))).toBe('连上 陈默')
  })
  it('没焦点又没得连：不出', () => { expect(written('雨夜空街')).toBeNull() })
})

describe('「图2」和长名字', () => {
  const given = sheet({ cast: [image('深夜便利店'), image('陈默', { linked: true }), image('林夏', { linked: true })], references: ['陈默', '林夏'] })
  it('「图2」换成第二张参考图的头像', () => {
    const { caret } = promptWithCaret('让图2|')
    expect(typing('让图2|', given)).toMatchObject({ kind: 'name', replace: [caret - 2, caret], picks: [{ image: { name: '林夏', linked: true } }] })
    expect(typing('让图3|', given)).toBeNull()
  })
  it('写过一半补剩下的字', () => {
    expect(said(typing('他走进深夜便|', given))).toBe('连上 深夜便利店 +利店')
    expect(typing('他走进深夜|', given)).toBeNull()
  })
  it('放不下就不补', () => { expect(typing('他走进深夜便|', sheet({ room: 0, full: 3 }))).toBeNull() })
})

describe('按过 Esc', () => {
  it('那几个字还在就不再出，删了再写才出', () => {
    const skipped = new Set(typing('雨里的陈默|')!.skip)
    expect(typing('雨里的陈默|', sheet(), skipped)).toBeNull()
    expect(said(typing('雨里的陈默，林夏|', sheet(), skipped))).toBe('连上 林夏')
  })
  it('整段那颗收起，里面几个都不再提', () => {
    const skipped = new Set(written('林夏等陈默')!.skip)
    expect(written('林夏等陈默', sheet(), skipped)).toBeNull()
    expect(typing('林夏等陈默|', sheet(), skipped)).toBeNull()
  })
  it('补字那次收起，自己写完整了还给', () => {
    const skipped = new Set(typing('走进深夜便|')!.skip)
    expect(typing('走进深夜便|', sheet(), skipped)).toBeNull()
    expect(said(typing('走进深夜便利店|', sheet(), skipped))).toBe('连上 深夜便利店')
  })
})

it('两边宿主认名字问的是同一处：名单和「全部」一字不差', () => {
  const text = '林夏在便利店门口等陈默，陈默没来'
  const names = sheet().names
  expect(typing(`${text}|`)).toBeNull()
  expect(written(text)).toMatchObject({ picks: namesInText(text, names).map((hit) => ({ image: { name: hit.name } })) })
})

const SHOT = '全景，深夜便利店外。镜头从店内透过门框向前推近到门外干燥的地面。陈默推开玻璃门走进来，林夏从柜台后抬头。'
const onShot = (over: Parameters<typeof sheet>[0] = {}) => sheet({ shot: SHOT, ...over })

describe('空着的框：这一镜写好的整段字', () => {
  it('光标在不在框里都给；里面写到的图跟着', () => {
    const words = '接 全景，深夜便利店▣外。镜头从店内透过门框向前推近到门外干燥的地面。陈默▣推开玻璃门走进来，林夏▣从柜台后抬头。'
    expect(said(typing('|', onShot()))).toBe(words)
    expect(said(written('', onShot()))).toBe(words)
  })
  it('放不下的不带头像，字照给；已经连着的只补头像', () => {
    expect((written('', onShot({ room: 1 })) as WordsOffer).picks.map((pick) => pick.image.name)).toEqual(['深夜便利店'])
    const cast = [image('陈默', { linked: true }), image('林夏')]
    expect((written('', onShot({ cast, room: 0, full: 1 })) as WordsOffer).picks.map((pick) => pick.image.name)).toEqual(['陈默'])
  })
  it('查不到是哪一镜：什么都不给', () => { expect(typing('|')).toBeNull() })
  it('Esc 收起以后，这一镜的字不再给', () => {
    const skipped = new Set(typing('|', onShot())!.skip)
    expect(typing('|', onShot(), skipped)).toBeNull()
    expect(typing('镜头从店|', onShot(), skipped)).toBeNull()
  })
})

describe('接本镜写好的字', () => {
  it.each([
    ['小句开头一字不差：接到下一个标点', '深夜的风。镜头从店|', '接 内透过门框向前推近到门外干燥的地面。'],
    ['小句刚写完，给下一小句', '镜头从店内透过门框向前推近到门外干燥的地面。|', '接 陈默▣推开玻璃门走进来，'],
    ['小句写完了、标点还没打：标点和下一小句一起', '镜头从店内透过门框向前推近到门外干燥的地面|', '接 。陈默▣推开玻璃门走进来，'],
    ['名字从中间断开也连得上', '全景，深夜便利|', '连上 深夜便利店 +店'],
    ['后面是标点，照接', '镜头从店|，', '接 内透过门框向前推近到门外干燥的地面。'],
    ['只写了两个字', '镜头|', null],
    ['自己的句子里有同样的词', '林夏推开玻璃门|', null],
    ['自己的句子里有同样的词', '他透过玻璃门|', null],
    ['正改中间，后面还有字', '镜头从店|门口', null],
    ['后面已经是那几个字了', '镜头从店|\n内透过门框向前推近到门外干燥的地面。', null],
    ['最后一句写完了', '林夏从柜台后抬头。|', null],
  ])('%s：%s → %s', (_label, marked, expected) => { expect(said(typing(marked, onShot()))).toBe(expected) })

  it('开头对得上两处就不猜', () => {
    const shot = '陈默走到门口停下，陈默走到门口回头。'
    expect(typing('陈默走到门口|', sheet({ cast: [], shot }))).toBeNull()
    expect(said(typing('陈默走到门口回|', sheet({ cast: [], shot })))).toBe('接 头。')
  })
  it('英文至少八个字母，空格跟着', () => {
    const shot = 'Wide shot, the store at night. The camera pushes in from the counter. Chen Mo walks in.'
    const cast = [image('Chen Mo')]
    expect(typing('The cam|', sheet({ cast, shot }))).toBeNull()
    expect(said(typing('The came|', sheet({ cast, shot })))).toBe('接 ra pushes in from the counter.')
    expect(said(typing('The camera pushes in from the counter.|', sheet({ cast, shot })))).toBe('接  Chen Mo▣ walks in.')
  })
  it('先后：刚写完的名字在前，连上了才接字', () => {
    expect(said(typing('镜头从店内透过门框向前推近到门外干燥的地面。陈默|', onShot()))).toBe('连上 陈默')
    expect(said(typing(`陈默${chip('陈默')}推开|`, onShot()))).toBe('接 玻璃门走进来，')
  })
  it('按过 Esc 的那一小句，接着写也不再给', () => {
    const skipped = new Set(typing('镜头从店|', onShot())!.skip)
    expect(typing('镜头从店内|', onShot(), skipped)).toBeNull()
    expect(said(typing('镜头从店内，全景，深夜的风，陈默推开|', onShot(), skipped))).toBe('接 玻璃门走进来，')
  })
})

describe('按 N 写出来的字', () => {
  it('灰着接在全文末尾，写到的图跟着；名单拿不到时只给字', () => {
    const doc = promptDoc('雨夜，陈默')
    expect(writtenWordsOffer(doc, '推开门，林夏抬头。', sheet())).toMatchObject({ at: doc.content.size - 1, picks: [{ image: { name: '林夏' }, at: 6 }] })
    expect(writtenWordsOffer(doc, '推开门，林夏抬头。', null)).toMatchObject({ picks: [], text: '推开门，林夏抬头。' })
  })
  it('没真连上的那张不留头像，字照样落', () => {
    const offer = writtenWordsOffer(promptDoc(''), '陈默看着林夏。', sheet())
    expect(wordsWithReferences(offer, new Set([image('林夏').url]))).toBe(`陈默看着林夏${chip('林夏')}。`)
  })
})
