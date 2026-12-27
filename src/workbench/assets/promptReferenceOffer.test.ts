import { describe, expect, it } from 'vitest'
import { encodeMention, namesInText } from './promptMentions'
import { promptDoc, promptWithCaret } from './promptDoc.testkit'
import { promptReferenceOffer, type CalledImage, type PromptCallSheet, type PromptOffer } from './promptReferenceOffer'

/** 写到名字按 Tab 就连上：光标这里该给什么，一次最多一样。 */
const image = (name: string, over: Partial<CalledImage> = {}): CalledImage => ({ key: name, name, title: name, url: `nomi-local://asset/${name}.png`, linked: false, ...over })
const chip = (name: string) => encodeMention(image(name).url)

function sheet(over: { cast?: CalledImage[]; names?: string[]; room?: number; full?: number; references?: string[] } = {}): PromptCallSheet {
  const cast = over.cast ?? [image('陈默'), image('林夏'), image('深夜便利店')]
  let room = over.room ?? Infinity
  return {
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
