import { beforeEach, describe, expect, it } from 'vitest'
import { createTimelineHistory } from '../history/historyMiddleware'
import { useWorkbenchStore } from '../workbenchStore'
import { createDefaultTimeline } from './kernel/timelineSavedForm'
import { resolveFontStack, normalizeTextFontId } from './textFonts'
import { resolveTextBox } from './textLayout'

const store = () => useWorkbenchStore.getState()
const textClips = () => store().timeline.textClips

describe('字幕：界面那几个动作', () => {
  beforeEach(() => {
    useWorkbenchStore.setState({ timeline: createDefaultTimeline(), timelineHistory: createTimelineHistory(), selectedTextClipId: '', selectedTimelineClipIds: [] })
  })

  it('新建：从播放头开始，默认 3 秒，加完就选中', () => {
    const id = store().addTimelineTextClip('title', 30)
    expect(textClips()).toMatchObject([{ id, style: 'title', startFrame: 30, endFrame: 30 + 3 * 30 }]) // 3s @ 30fps
    expect(store().selectedTextClipId).toBe(id)
  })

  it('新建的编号各不相同，改一条不会改到别的（回归：编号每次启动从 1 重数，撞上存盘里的旧字幕）', () => {
    const ids = [0, 1, 2, 3, 4].map((i) => store().addTimelineTextClip('caption', i * 100))
    expect(new Set(ids).size).toBe(ids.length)
    store().updateTimelineTextClip(ids[0], '只改第一条')
    expect(textClips().filter((clip) => clip.text === '只改第一条').map((clip) => clip.id)).toEqual([ids[0]])
  })

  it('位置夹在画面内、缩放夹在合法区；空补丁不动', () => {
    const id = store().addTimelineTextClip('caption', 0)
    const before = store().timeline
    store().updateTimelineTextClipTransform(id, {})
    expect(store().timeline).toBe(before)
    store().updateTimelineTextClipTransform(id, { position: { x: 1.4, y: -0.2 }, scale: 99 })
    expect(textClips()[0]).toMatchObject({ position: { x: 1, y: 0 }, scale: 5 }) // SCALE_MAX
  })

  it('换字体后画面真的换了字体栈', () => {
    const id = store().addTimelineTextClip('caption', 0)
    const defaultStack = resolveTextBox(textClips()[0], 1000, 1000).fontFamily
    store().updateTimelineTextClipFont(id, 'songti')
    expect(textClips()[0].fontFamily).toBe('songti')
    const songtiStack = resolveTextBox(textClips()[0], 1000, 1000).fontFamily
    expect(songtiStack).toContain('Songti')
    expect(songtiStack).not.toBe(defaultStack)
  })

  it('resolveTextBox 默认用 style 预设中心，position 覆盖，scale 放大字号', () => {
    store().addTimelineTextClip('caption', 0)
    const clip = textClips()[0]
    const base = resolveTextBox(clip, 1000, 1000)
    expect(base.centerX).toBe(500)        // 预设 x=0.5
    expect(base.centerY).toBe(860)        // caption 预设 y=0.86
    const moved = resolveTextBox({ ...clip, position: { x: 0.2, y: 0.3 }, scale: 2 }, 1000, 1000)
    expect(moved.centerX).toBe(200)
    expect(moved.centerY).toBe(300)
    expect(moved.fontSizePx).toBe(base.fontSizePx * 2) // scale 翻倍字号翻倍
  })

  it('字体 id 兜底：未知 id → 默认栈', () => {
    expect(normalizeTextFontId('songti')).toBe('songti')
    expect(normalizeTextFontId('不存在')).toBeUndefined()
    expect(resolveFontStack(undefined)).toBe(resolveFontStack('default'))
    expect(resolveFontStack('乱写')).toBe(resolveFontStack('default'))
  })
})
