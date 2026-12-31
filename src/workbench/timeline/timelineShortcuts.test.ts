// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createTimelineHistory } from '../history/historyMiddleware'
import { historyShortcut, installShortcutSurfaceTracker, resetShortcutSurfaceForTest } from '../shortcutSurface'
import { cutFrame, dispatchTimelineShortcut, executeTimelinePanelShortcutAction, resolveTimelineShortcut, TIMELINE_SHORTCUT_ROWS, timelineKeyLabel } from './timelineShortcuts'
import { useWorkbenchStore } from '../workbenchStore'
import { createDefaultTimeline, loadTimeline } from './kernel/timelineSavedForm'
import { drawnRows } from './timelineTypes'

const base = {
  inEditingArea: true,
  hasSelection: true,
  hasPrimaryClip: true,
  splitMode: false,
  hasPlayer: true,
}

describe('timeline shortcuts', () => {
  it('keeps editing commands identical for every timeline surface', () => {
    expect(resolveTimelineShortcut({ key: 's' }, base)).toEqual({ type: 'split-primary' })
    expect(resolveTimelineShortcut({ key: 'd', metaKey: true }, base)).toEqual({ type: 'duplicate-selection' })
    expect(resolveTimelineShortcut({ key: 'Delete' }, base)).toEqual({ type: 'remove-selection' })
    expect(resolveTimelineShortcut({ key: '>', shiftKey: true }, base)).toEqual({ type: 'nudge-selection', delta: 1 })
    expect(resolveTimelineShortcut({ key: '<', shiftKey: true }, base)).toEqual({ type: 'nudge-selection', delta: -1 })
    expect(resolveTimelineShortcut({ key: 'q' }, base)).toEqual({ type: 'cut-side', side: 'left' })
    expect(resolveTimelineShortcut({ key: 'w' }, base)).toEqual({ type: 'cut-side', side: 'right' })
    // 「删除，留空当」的键位就是右键菜单与快捷键面板上写的那个 ⇧⌫。它一度绑在没人写出来的 ⇧Z 上，
    // 而 ⇧⌫ 落到普通删除——菜单上的键位是假的（2026-09-06 收官走查）。
    expect(resolveTimelineShortcut({ key: 'Backspace', shiftKey: true }, base)).toEqual({ type: 'remove-keep-gap' })
    expect(resolveTimelineShortcut({ key: 'Delete', shiftKey: true }, base)).toEqual({ type: 'remove-keep-gap' })
    // 吸附归 N。⌘\ 是全站「收起 / 展开 Nomi」，时间轴不许再抢它：两边都监听 window 时，
    // 按一次会同时翻吸附和翻面板。
    expect(resolveTimelineShortcut({ key: 'n' }, base)).toEqual({ type: 'toggle-snap' })
    expect(resolveTimelineShortcut({ key: '\\', metaKey: true }, base)).toBeNull()
    // 工具条 tooltip 上写了很久的缩放键位，现在真的绑上了。
    expect(resolveTimelineShortcut({ key: '-' }, base)).toEqual({ type: 'zoom', direction: 'out' })
    expect(resolveTimelineShortcut({ key: '=' }, base)).toEqual({ type: 'zoom', direction: 'in' })
    expect(resolveTimelineShortcut({ key: '0' }, base)).toEqual({ type: 'zoom', direction: 'fit' })
  })

  it('keeps transport and history commands independent from clip selection', () => {
    const empty = { ...base, hasSelection: false, hasPrimaryClip: false }
    expect(resolveTimelineShortcut({ key: 'ArrowLeft' }, empty)).toEqual({ type: 'step', frames: -1 })
    expect(resolveTimelineShortcut({ key: 'ArrowRight' }, empty)).toEqual({ type: 'step', frames: 1 })
    expect(historyShortcut({ key: 'z', ctrlKey: true })).toBe('undo')
    expect(historyShortcut({ key: 'z', ctrlKey: true, shiftKey: true })).toBe('redo')
    expect(resolveTimelineShortcut({ key: 'z', ctrlKey: true }, empty)).toBeNull()
  })

  it('does not expose clip commands without a valid selection', () => {
    const empty = { ...base, hasSelection: false, hasPrimaryClip: false }
    expect(resolveTimelineShortcut({ key: 's' }, empty)).toBeNull()
    expect(resolveTimelineShortcut({ key: 'd', metaKey: true }, empty)).toBeNull()
    expect(resolveTimelineShortcut({ key: 'Delete' }, empty)).toBeNull()
  })
})

describe('timeline shortcut ownership', () => {
  const press = (id: string) => document.getElementById(id)!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
  const keydown = (input: KeyboardEventInit) => new KeyboardEvent('keydown', { ...input, cancelable: true })
  let surface: Element

  beforeEach(() => {
    installShortcutSurfaceTracker()
    document.body.innerHTML = `
      <header id="topbar"></header>
      <div data-workspace-input-active="true">
        <section data-shortcut-surface="timeline"><div id="clip"></div></section>
        <div id="preview" data-releases-outside-focus></div>
      </div>`
    surface = document.querySelector('section')!
  })
  afterEach(() => {
    document.body.replaceChildren()
    resetShortcutSurfaceForTest()
  })

  it.each([
    { key: 'd', metaKey: true, spans: [[30, 90], [90, 150]] },
    { key: 'd', ctrlKey: true, spans: [[30, 90], [90, 150]] },
    { key: 'b', metaKey: true, spans: [[30, 60], [60, 90]] },
    { key: 'b', ctrlKey: true, spans: [[30, 60], [60, 90]] },
    { key: '<', shiftKey: true, spans: [[29, 89]] },
    { key: '>', shiftKey: true, spans: [[31, 91]] },
  ])('edits only after pressing the clip or preview (%j)', ({ spans, ...input }) => {
    const timeline = createDefaultTimeline()
    timeline.tracks.find(track => track.id === 'videoTrack')!.clips = [{
      id: 'clip', label: 'clip', type: 'video', sourceNodeId: 'node',
      startFrame: 30, endFrame: 90, frameCount: 60, offsetStartFrame: 0, offsetEndFrame: 0,
    }]
    const controls = { fit: vi.fn(), zoom: vi.fn(), toggleSnap: vi.fn(), showsCaptions: true }
    const run = (event: KeyboardEvent) => dispatchTimelineShortcut(event, base, action => executeTimelinePanelShortcutAction(action, controls), surface)
    for (const target of ['clip', 'preview']) {
      useWorkbenchStore.setState({ timeline, timelineHistory: createTimelineHistory(), selectedTimelineClipIds: ['clip'], timelinePlayheadFrame: 60 })
      press('clip')
      press('topbar')
      const outside = keydown(input)
      expect(run(outside)).toBe(false)
      expect(outside.defaultPrevented).toBe(false)
      expect(useWorkbenchStore.getState().timeline).toBe(timeline)
      press(target)
      const inside = keydown(input)
      expect(run(inside)).toBe(true)
      expect(inside.defaultPrevented).toBe(true)
      expect(useWorkbenchStore.getState().timeline.tracks.flatMap(track => track.clips.map(clip => [clip.startFrame, clip.endFrame]))).toEqual(spans)
    }
  })

  it.each([' ', 'ArrowRight', 'ArrowDown', 'Home', '=', '0'])('allows %j before any press and after the topbar', key => {
    const action = vi.fn()
    expect(dispatchTimelineShortcut(keydown({ key }), base, action, surface)).toBe(true)
    press('topbar')
    expect(dispatchTimelineShortcut(keydown({ key }), base, action, surface)).toBe(true)
    expect(action).toHaveBeenCalledTimes(2)
  })

  it.each(['a', 'b', 'n', 's', 'q', 'w', 'Backspace', 'Delete'])('preserves the editing-area requirement for %s', key => {
    const action = vi.fn()
    press('topbar')
    expect(dispatchTimelineShortcut(keydown({ key }), base, action, surface)).toBe(false)
    press('clip')
    expect(dispatchTimelineShortcut(keydown({ key }), base, action, surface)).toBe(true)
    expect(action).toHaveBeenCalledOnce()
  })

  it.each([{ metaKey: true }, { ctrlKey: true }])('leaves select-all to the canvas until the timeline is pressed (%j)', mod => {
    const select = (hasPlayer: boolean) => dispatchTimelineShortcut(keydown({ key: 'a', ...mod }), { ...base, hasPlayer }, vi.fn(), surface)
    expect(select(false)).toBe(false)
    press('clip')
    expect(select(false)).toBe(true)
    press('topbar')
    expect(select(false)).toBe(false)
    expect(select(true)).toBe(true)
  })
})

describe('space plays the film', () => {
  it('toggles playback only on a surface that has a player', () => {
    expect(resolveTimelineShortcut({ key: ' ' }, base)).toEqual({ type: 'toggle-playback' })
    expect(resolveTimelineShortcut({ key: ' ' }, { ...base, hasPlayer: false })).toBeNull()
    expect(resolveTimelineShortcut({ key: ' ', metaKey: true }, base)).toBeNull()
  })
})

describe('剪映 keys', () => {
  const at = (key: string, more: object = {}) => resolveTimelineShortcut({ key, ...more }, { ...base, hasSelection: false, hasPrimaryClip: false })

  it('works without a selection for split at playhead, select, modes, cuts and ten-frame steps', () => {
    expect(at('b', { metaKey: true })).toEqual({ type: 'split-at-playhead' })
    expect(at('b', { ctrlKey: true })).toEqual({ type: 'split-at-playhead' })
    expect(at('b')).toEqual({ type: 'set-split-mode', on: true })
    expect(at('a')).toEqual({ type: 'set-split-mode', on: false })
    expect(at('a', { metaKey: true })).toEqual({ type: 'select', which: 'all' })
    expect(at('z', { shiftKey: true })).toEqual({ type: 'zoom', direction: 'fit' })
    expect(at('ArrowUp')).toEqual({ type: 'jump', to: 'previous' })
    expect(at('ArrowDown')).toEqual({ type: 'jump', to: 'next' })
    expect(at('Home')).toEqual({ type: 'jump', to: 'start' })
    expect(at('End')).toEqual({ type: 'jump', to: 'end' })
    expect(at('ArrowRight', { shiftKey: true })).toEqual({ type: 'step', frames: 10 })
    expect(at('e', { metaKey: true })).toEqual({ type: 'export' })
    expect(at('F', { metaKey: true, shiftKey: true })).toEqual({ type: 'fullscreen' })
  })

  it('recognizes keys under a Chinese input method and with caps lock on', () => {
    expect(at('Process', { code: 'KeyB' })).toEqual({ type: 'set-split-mode', on: true })
    expect(at('A', { code: 'KeyA' })).toEqual({ type: 'set-split-mode', on: false })
    expect(at('【', { code: 'BracketLeft' })).toEqual({ type: 'select', which: 'left' })
    expect(at('】', { code: 'BracketRight' })).toEqual({ type: 'select', which: 'right' })
  })

  it('finds the previous and next cut', () => {
    const clips = [{ id: 'a', startFrame: 0, endFrame: 60 }, { id: 'b', startFrame: 90, endFrame: 150 }]
    expect([cutFrame(clips, 100, 'previous', 150), cutFrame(clips, 60, 'next', 150), cutFrame(clips, 150, 'next', 150)]).toEqual([90, 90, 150])
  })

  it('writes every help row and hint from the same table', () => {
    expect(timelineKeyLabel('delete', 'MacIntel')).toBe('⌫')
    expect(timelineKeyLabel('delete', 'Win32').split(' / ')).toEqual(['Delete', 'Backspace'])
    expect(timelineKeyLabel('deleteKeepGap', 'Win32').split(' / ')).toEqual(['Shift+Delete', 'Shift+Backspace'])
    expect(timelineKeyLabel('splitAtPlayhead', 'MacIntel')).toBe('⌘B')
    expect(timelineKeyLabel('splitAtPlayhead', 'Win32')).toBe('Ctrl+B')
    expect(timelineKeyLabel('fullscreen', 'MacIntel')).toBe('⇧⌘F')
    expect(TIMELINE_SHORTCUT_ROWS.every((row) => timelineKeyLabel(row, 'MacIntel').length > 0)).toBe(true)
  })
})

describe('⌥↑ / ⌥↓：换一行', () => {
  it('原地换到上一行、下一行，外面没有行就多开一行，一次撤销退干净；最外面只剩它一段时不动', () => {
    const shot = (id: string, startFrame: number) => ({ id, type: 'video', sourceNodeId: id, label: id, startFrame, endFrame: startFrame + 60, frameCount: 60, offsetStartFrame: 0, offsetEndFrame: 0 })
    useWorkbenchStore.setState({ timeline: loadTimeline({ tracks: [{ id: 'videoTrack', type: 'video', clips: [shot('a', 0), shot('b', 60), shot('c', 120)] }] }).timeline, selectedTimelineClipIds: ['c'] })
    const press = (key: 'ArrowUp' | 'ArrowDown') => {
      executeTimelinePanelShortcutAction(resolveTimelineShortcut({ key, altKey: true }, base)!, { fit: () => {}, zoom: () => {}, toggleSnap: () => {}, showsCaptions: true })
      return drawnRows(useWorkbenchStore.getState().timeline).filter(({ track }) => track.clips.length > 0).map(({ track, layer }) => [layer, ...track.clips.map((clip) => `${clip.id}@${clip.startFrame}`)])
    }
    expect(press('ArrowUp')).toEqual([[1, 'c@120'], [0, 'a@0', 'b@60']])
    expect(press('ArrowUp')).toEqual([[1, 'c@120'], [0, 'a@0', 'b@60']])
    expect(press('ArrowDown')).toEqual([[0, 'a@0', 'b@60', 'c@120']])
    expect(press('ArrowDown')).toEqual([[0, 'a@0', 'b@60'], [-1, 'c@120']])
    useWorkbenchStore.getState().undoTimeline()
    expect(drawnRows(useWorkbenchStore.getState().timeline)[0].track.clips.map((clip) => clip.id)).toEqual(['a', 'b', 'c'])
    expect(timelineKeyLabel('rowUp', 'MacIntel')).toBe('⌥↑')
    expect(timelineKeyLabel('rowDown', 'Win32')).toBe('Alt+↓')
  })
})

describe('delete keys', () => {
  it('actually remove the selection, not just resolve to an action', () => {
    const timeline = createDefaultTimeline()
    timeline.textClips = [{ id: 't1', text: 'hi', style: 'subtitle', startFrame: 0, endFrame: 30 }] as unknown as typeof timeline.textClips
    useWorkbenchStore.setState({ timeline, selectedTimelineClipIds: ['t1'] })
    for (const key of ['Delete', 'Backspace']) {
      useWorkbenchStore.setState({ timeline, selectedTimelineClipIds: ['t1'] })
      const action = resolveTimelineShortcut({ key }, { ...base, hasPrimaryClip: false })
      executeTimelinePanelShortcutAction(action!, { fit: () => {}, zoom: () => {}, toggleSnap: () => {}, showsCaptions: true })
      expect(useWorkbenchStore.getState().timeline.textClips).toEqual([])
    }
  })
})

describe('fitTimelineToViewport persistence', () => {
  it('keeps automatic viewport fit read-only, while persisting an explicit user fit reset', () => {
    const timeline = createDefaultTimeline()
    useWorkbenchStore.setState({
      timeline,
      persistedTimelineScale: timeline.scale,
      timelineFit: { auto: true, viewportWidth: 0 },
      persistRevision: 10,
    })
    // 刚打开或改窗自动适配：不脏盘、不递增 persistRevision。
    useWorkbenchStore.getState().fitTimelineToViewport(300, 1000)
    const afterAuto = useWorkbenchStore.getState()
    expect(afterAuto.persistRevision).toBe(10)
    expect(afterAuto.timeline.scale).not.toBe(timeline.scale)

    // 手动放大后落盘。
    useWorkbenchStore.getState().setTimelineZoom(afterAuto.timeline.scale * 2, 'user')
    const afterZoom = useWorkbenchStore.getState()
    expect(afterZoom.persistRevision).toBe(11)
    expect(afterZoom.timelineFit.auto).toBe(false)

    // 创作者显式按 0 / 点「看全片」（reset=true）：回到适配比例且更新落盘缩放。
    useWorkbenchStore.getState().fitTimelineToViewport(300, 1000, true)
    const afterReset = useWorkbenchStore.getState()
    expect(afterReset.timelineFit.auto).toBe(true)
    expect(afterReset.timeline.scale).toBe(afterAuto.timeline.scale)
    expect(afterReset.persistedTimelineScale).toBe(afterAuto.timeline.scale)
    expect(afterReset.persistRevision).toBe(12)
  })
})
