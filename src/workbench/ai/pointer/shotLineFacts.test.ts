// 台词写在提示词的引号里：行里写第一段引号里的话，还没出画面时的小图是说话的那个人。
import { describe, expect, it } from 'vitest'
import type { GenerationCanvasNode } from '../../generationCanvas/model/generationCanvasTypes'
import { shotLineReferenceImage, shotLineWords } from './shotLineFacts'

const shot = (prompt: string, kind = 'video') => ({ id: 'shot', kind, title: '镜', prompt, position: { x: 0, y: 0 } } as unknown as GenerationCanvasNode)
const card = (id: string, title: string) => ({ id, kind: 'image', title, prompt: '', position: { x: 0, y: 0 }, result: { id: `r-${id}`, type: 'image', url: `nomi-local://${id}.png`, createdAt: 1 } } as unknown as GenerationCanvasNode)

function speaker(prompt: string, titles = ['陈阿姨', '小周']): string {
  const cards = titles.map((title, index) => card(`c${index}`, title))
  const edges = cards.map((source, order) => ({ id: `e${order}`, source: source.id, target: 'shot', order }))
  const src = shotLineReferenceImage({ nodes: [...cards, shot(prompt)], edges } as never, 'shot')
  return titles[cards.findIndex((source) => src.includes(source.id))] ?? ''
}

describe('行里写什么', () => {
  it.each([
    ['小周说：「您好，外卖到了。」陈阿姨问：「小周？」', { said: '您好，外卖到了。' }],
    ['Leo says: "Hi, your order is here."', { said: 'Hi, your order is here.' }],
    ['她抬头：“是你？”', { said: '是你？' }],
    ['楼道灯亮起，\n第二行', { scene: '楼道灯亮起，' }],
    ['他说「」就走了', { scene: '他说「」就走了' }],
  ])('%s', (prompt, words) => expect(shotLineWords(shot(prompt))).toEqual(words))

  it('图里的引号是画上去的字，不当成说的话', () => {
    expect(shotLineWords(shot('招牌写着「旧书店」', 'image'))).toEqual({ scene: '招牌写着「旧书店」' })
  })
})

it.each([
  ['小周推开门，陈阿姨抬头：「小周？」', '陈阿姨'],
  ['小周对陈阿姨说：「您好。」', '小周'],
  ['小周站在门口，愣住：「是您？」陈阿姨点头。', '小周'],
  ['空楼道，有人喊：「谁？」', '陈阿姨'],
])('小图是说话的那个人，认不出就是第一张：%s', (prompt, name) => expect(speaker(prompt)).toBe(name))

it('英文称呼里的点不算一句话说完', () => {
  expect(speaker('Leo nods. Mrs. Chen asks: "Is that you?"', ['Leo', 'Mrs. Chen'])).toBe('Mrs. Chen')
})
