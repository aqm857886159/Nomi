import { describe, expect, it } from 'vitest'
import { fullClipName, shortText, textWidth, timelineClipFace } from './timelineClipFace'

const shot = (title = '', storyboard = '') => ({ storyboard, shot: '镜 03', number: '03', title })
const at = (width: number, name = shot(), extra = {}) => timelineClipFace({ name, duration: '0:03.40', width, ...extra })

describe('一段写什么字：先丢时长，再丢标题，镜号最后丢', () => {
  it.each([
    [600, 'full', '镜 03', true],
    [92, 'full', '镜 03', true],
    [91, 'shot', '镜 03', false],
    [41, 'shot', '镜 03', false],
    [40, 'number', '03', false],
    [17, 'number', '03', false],
    [16, 'none', '', false],
    [4, 'none', '', false],
  ])('没标题的镜头 %ipx → %s', (width, mode, text, showDuration) => {
    expect(at(width as number)).toMatchObject({ mode, text, showDuration })
  })

  it.each([
    [150, 'full', '镜 03 · 雨夜街角', true],
    [149, 'name', '镜 03 · 雨夜街角', false],
    [92, 'name', '镜 03 · 雨夜街角', false],
    [60, 'shot', '镜 03', false],
    [30, 'number', '03', false],
  ])('有标题的镜头 %ipx → %s', (width, mode, text, showDuration) => {
    expect(at(width as number, shot('雨夜街角'))).toMatchObject({ mode, text, showDuration })
  })

  it('项目里不止一份分镜：放得下才写分镜名，放不下先丢它', () => {
    const name = shot('', '雨夜')
    expect(at(200, name).text).toBe('雨夜 · 镜 03')
    expect(at(60, name).text).toBe('镜 03')
    expect(fullClipName(name)).toBe('雨夜 · 镜 03')
  })

  it('没有镜号的段（素材、配乐）从不写出两位数字，窄了就截断，不整条不写', () => {
    const name = { storyboard: '', shot: '', number: '', title: '雨夜钢琴' }
    expect(at(200, name)).toMatchObject({ mode: 'full', text: '雨夜钢琴' })
    expect(at(50, name)).toMatchObject({ mode: 'name', text: '雨夜钢琴' })
    expect(at(32, name)).toMatchObject({ mode: 'name', text: '雨夜钢琴' })
    expect(at(30, name)).toMatchObject({ mode: 'number', text: '雨…' })
    expect(at(13, name)).toMatchObject({ mode: 'number', text: '雨' })
    expect(at(12, name)).toMatchObject({ mode: 'none', text: '' })
    // 真窗口里英文的「Empty street」那一段只有 37 宽，曾经整条空着。
    expect(at(37, { ...name, title: 'Empty street' })).toMatchObject({ mode: 'name', text: 'Empty street' })
  })

  it('选中让出把手、静音让出图标：宁可少写，不切半个镜号', () => {
    expect(at(46, shot(), { padding: 11 }).mode).toBe('number')
    expect(at(51, shot(), { padding: 11 }).mode).toBe('shot')
    expect(at(57, shot(), { reserved: 17 }).mode).toBe('number')
    expect(at(58, shot(), { reserved: 17 }).mode).toBe('shot')
    expect(at(17, shot(), { reserved: 17 })).toMatchObject({ mode: 'number', text: '03' })
  })

  it('英文「Shot 03」也不切', () => {
    const name = { storyboard: '', shot: 'Shot 03', number: '03', title: '' }
    for (let width = 1; width < 200; width += 1) {
      const face = at(width, name)
      if (face.text === 'Shot 03') expect(face.textRoom).toBeGreaterThanOrEqual(45)
      else expect(['03', '']).toContain(face.text)
    }
  })
})

describe('字幕条写什么字', () => {
  it('写得下写整句，写不下截断，再窄也露头一个字', () => {
    // 真窗口里「有人吗」那一条只有 31 宽，曾经整条空着。
    expect(shortText('有人吗', 31)).toEqual({ text: '有…', centered: true })
    expect(shortText('有人吗', 32)).toEqual({ text: '有人吗', centered: false })
    expect(shortText('嘘', 23)).toEqual({ text: '嘘', centered: false })
    expect(shortText('嘘', 20)).toEqual({ text: '嘘', centered: true })
    expect(shortText('Anyone here?', 15)).toEqual({ text: 'A', centered: true })
    expect(shortText('有人吗', 9)).toEqual({ text: '', centered: true })
    // 真窗口里 10 宽的那条写着「W」，切掉了一条边。
    expect(shortText('Who is there', 10)).toEqual({ text: '', centered: true })
    expect(shortText('Who is there', 13)).toEqual({ text: 'W', centered: true })
  })

  it('从不写出比框还宽的字', () => {
    for (const text of ['有人吗', 'Anyone here?', '嘘', '']) {
      for (let width = 1; width < 60; width += 1) {
        const face = shortText(text, width)
        if (face.centered) expect(textWidth(face.text)).toBeLessThanOrEqual(width)
      }
    }
  })
})
