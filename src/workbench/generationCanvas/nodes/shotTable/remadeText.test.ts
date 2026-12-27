import { describe, expect, it } from 'vitest'
import type { GenerationCanvasNode } from '../../model/generationCanvasTypes'
import { markChange, splitSpokenLines, textWhenShot } from './remadeText'

describe('把说出口的话从提示词里分出来', () => {
  it('谁说的、说什么、画面是什么，各归各', () => {
    expect(splitSpokenLines('清早的洗手间，老叮在台面上跳起来。老叮说：「叮！才十一秒。」阿慢说：「够了。」镜头慢慢推近。', ['老叮', '阿慢'])).toEqual({
      lines: [{ who: '老叮', words: '叮！才十一秒。' }, { who: '阿慢', words: '够了。' }],
      look: '清早的洗手间，老叮在台面上跳起来。镜头慢慢推近。',
    })
  })

  it('说话那一小句里还有动作，动作留在画面里', () => {
    expect(splitSpokenLines('老叮跳上牙杯，指着他说：「两分钟。」泡沫从蓝变白', ['老叮'])).toEqual({
      lines: [{ who: '老叮', words: '两分钟。' }], look: '老叮跳上牙杯，指着他，泡沫从蓝变白',
    })
  })

  it('字幕、包装上的字不算谁说的', () => {
    const text = '牙膏立在台面上，屏幕上写着「知时」，字幕：「刷够两分钟」'
    expect(splitSpokenLines(text, ['老叮'])).toEqual({ lines: [], look: text })
  })

  it('英文写法也认；认不出是谁就只写话', () => {
    expect(splitSpokenLines('A bathroom at dawn. Ding says: “Time!” The foam turns white.', ['Ding'])).toEqual({
      lines: [{ who: 'Ding', words: 'Time!' }], look: 'A bathroom at dawn. The foam turns white.',
    })
    expect(splitSpokenLines('她小声说："够了"', [])).toEqual({ lines: [{ words: '够了' }], look: '' })
  })

  it('没有对白：整段是画面，一个字不少', () => {
    expect(splitSpokenLines('牙膏特写，他说的那种「慢」。', ['老叮'])).toEqual({ lines: [], look: '牙膏特写，他说的那种「慢」。' })
  })
})

describe('改了哪几个字', () => {
  it('只标变了的，没变的原样；整句重写就不逐字标', () => {
    expect(markChange('清早，阿慢在刷牙', '夜里，阿慢在刷牙').filter((part) => part.kind !== 'keep').map((part) => [part.kind, part.text])).toEqual([['del', '清早'], ['add', '夜里']])
    expect(markChange('清早，阿慢在刷牙', '泡沫特写')).toEqual([{ kind: 'keep', text: '泡沫特写' }])
  })

  const shot = (prompt: string, sent?: string): Parameters<typeof textWhenShot>[0] => ({
    node: { id: 'n', kind: 'video', title: '', prompt, position: { x: 0, y: 0 }, ...(sent ? { result: { id: 'r', type: 'video', url: 'nomi-local://v.mp4', createdAt: 1, provenance: { prompt: sent } } } : {}) } as GenerationCanvasNode,
    references: [{ url: 'nomi-local://ding.png', kind: 'image', name: '老叮', given: false }], text: prompt,
  })
  it('拍过又改：给得出拍的时候那段；没拍过、没改过都没有', () => {
    expect(textWhenShot(shot('夜里，老叮跳起来', '清早，@image1跳起来'))).toBe('清早，老叮跳起来')
    expect(textWhenShot(shot('清早，老叮跳起来', '清早，@image1跳起来'))).toBeUndefined()
    expect(textWhenShot(shot('清早，老叮跳起来', '清早，@image1跳起来\n\n画面里别出现手'))).toBeUndefined()
    expect(textWhenShot(shot('清早'))).toBeUndefined()
  })
})
