import { describe, expect, it } from 'vitest'
import { CAPTION_PRESETS, resolveTextBox, wrapTextToWidth } from './textLayout'
import type { TimelineTextClip } from './timelineTypes'

// 等宽度量：每个码点算 1 个单位宽。让折行断言可预测（真实 canvas 传 ctx.measureText().width）。
const unitMeasure = (text: string): number => Array.from(text).length

describe('wrapTextToWidth（预览 word-break:break-word 的单一折行规范）', () => {
  it('保留显式换行：每个段落独立折行', () => {
    expect(wrapTextToWidth('a\nb', 10, unitMeasure)).toEqual(['a', 'b'])
  })

  it('空段落保留为空行', () => {
    expect(wrapTextToWidth('a\n\nb', 10, unitMeasure)).toEqual(['a', '', 'b'])
  })

  it('按空格断词，不把单词拦腰截断（对齐 word-break:break-word）', () => {
    // 宽度 5：'hello'(5) 放一行，'world'(5) 放下一行；绝不拆成 'hell'/'o wor'/'ld'
    expect(wrapTextToWidth('hello world', 5, unitMeasure)).toEqual(['hello', 'world'])
  })

  it('多词在限宽内尽量同行（贪心装箱）', () => {
    // 宽度 11：'foo bar'(7) 同行，加 ' baz'(11) 仍≤11 → 一行；'qux' 溢出到下一行
    expect(wrapTextToWidth('foo bar baz qux', 11, unitMeasure)).toEqual(['foo bar baz', 'qux'])
  })

  it('超长单词（无空格断点）逐字断行——覆盖 URL / 长串', () => {
    // 宽度 4，单词 'abcdefg'(7) 放不下任何空格断点 → 逐字切到限宽
    expect(wrapTextToWidth('abcdefg', 4, unitMeasure)).toEqual(['abcd', 'efg'])
  })

  it('CJK 无空格 → 逐字贪心折行', () => {
    // 宽度 3：'一二三四五' → '一二三' / '四五'
    expect(wrapTextToWidth('一二三四五', 3, unitMeasure)).toEqual(['一二三', '四五'])
  })

  it('行首已满后遇超长词：先断词、剩余继续，不丢字', () => {
    // 宽度 5：'ab'(2) + 超长 'cdefghij'(8)。'ab' 占行，词放不进当前行 → 另起，
    // 然后该词逐字：'cdefg'/'hij'。全字保留、不丢。
    expect(wrapTextToWidth('ab cdefghij', 5, unitMeasure)).toEqual(['ab', 'cdefg', 'hij'])
  })

  it('限宽至少为 1，避免 0/负宽死循环', () => {
    expect(wrapTextToWidth('ab', 0, unitMeasure)).toEqual(['a', 'b'])
  })
})

describe('字幕没挪过时放在哪', () => {
  const caption = (extra: Partial<TimelineTextClip> = {}): TimelineTextClip =>
    ({ id: 'c', text: '今天我们聊聊剪辑', style: 'caption', startFrame: 0, endFrame: 30, look: { preset: 'classic-white-stroke' }, ...extra })
  /** 两行字的最低处，占画面高的几成。 */
  const lowest = (clip: TimelineTextClip, width: number, height: number) => {
    const box = resolveTextBox(clip, width, height)
    return (box.centerY + box.fontSizePx * (box.lineHeight + (box.hasBackdrop ? 0.26 : 0))) / height
  }
  const newLooks = CAPTION_PRESETS.filter(({ preset }) => preset !== 'legacy-bar').map(({ preset }) => preset)

  it.each(newLooks)('竖屏：%s 两行也不低过画面的 76%，短视频软件底下那排字和按钮挡不住', (preset) => {
    for (const [width, height] of [[1080, 1920], [1080, 1440], [1080, 1350]]) {
      expect(lowest(caption({ look: { preset } }), width, height)).toBeLessThanOrEqual(0.76)
      expect(resolveTextBox(caption({ look: { preset } }), width, height).centerY).toBeGreaterThan(height * 0.6)
    }
  })

  it('横屏、旧样式、自己挪过的都不动', () => {
    expect(resolveTextBox(caption(), 1920, 1080).centerY).toBeCloseTo(1080 * 0.86)
    expect(resolveTextBox(caption({ look: undefined }), 1080, 1920).centerY).toBeCloseTo(1920 * 0.86)
    expect(resolveTextBox(caption({ position: { x: 0.5, y: 0.9 } }), 1080, 1920).centerY).toBeCloseTo(1920 * 0.9)
  })
})

describe('末行只剩一两个字时匀行', () => {
  it('上一行匀下来，两行差不多长', () => {
    expect(wrapTextToWidth('他抬头看了一眼窗外的天色说走吧', 14, unitMeasure)).toEqual(['他抬头看了一眼', '窗外的天色说走吧'])
  })

  it('一行装得下、或末行够三个字的，照原样', () => {
    expect(wrapTextToWidth('一二三四五六七八', 8, unitMeasure)).toEqual(['一二三四五六七八'])
    expect(wrapTextToWidth('一二三四五六七八九十甲', 8, unitMeasure)).toEqual(['一二三四五六七八', '九十甲'])
  })

  it('西文匀行不拆词', () => {
    expect(wrapTextToWidth('wait for the rain to go', 20, unitMeasure)).toEqual(['wait for the', 'rain to go'])
  })

  it('标点跟着前面的词，不落在行首', () => {
    expect(wrapTextToWidth('我们约好了，明年夏天还来这里看海吧。', 16, unitMeasure).every((line) => !/^[，。]/.test(line))).toBe(true)
  })

  it('只动末行落单的那一段', () => {
    expect(wrapTextToWidth('一二三四五六七八九十甲\n他抬头看了一眼窗外的天色说走吧', 14, unitMeasure)).toEqual(['一二三四五六七八九十甲', '他抬头看了一眼', '窗外的天色说走吧'])
  })
})
