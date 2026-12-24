import { describe, expect, it } from 'vitest'
import { historyShortcut } from '../shortcutSurface'
import { cutFrame, executeTimelinePanelShortcutAction, resolveTimelineShortcut, TIMELINE_SHORTCUT_ROWS, timelineKeyLabel } from './timelineShortcuts'
import { useWorkbenchStore } from '../workbenchStore'
import { createDefaultTimeline } from './kernel/timelineSavedForm'

const base = {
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
    expect(timelineKeyLabel('splitAtPlayhead', 'MacIntel')).toBe('⌘B')
    expect(timelineKeyLabel('splitAtPlayhead', 'Win32')).toBe('Ctrl+B')
    expect(timelineKeyLabel('fullscreen', 'MacIntel')).toBe('⇧⌘F')
    expect(TIMELINE_SHORTCUT_ROWS.every((row) => timelineKeyLabel(row, 'MacIntel').length > 0)).toBe(true)
  })
})

describe('delete keys', () => {
  it('actually remove the selection, not just resolve to an action', () => {
    const timeline = createDefaultTimeline()
    timeline.textClips = [{ id: 't1', text: 'hi', style: 'subtitle', startFrame: 0, endFrame: 30 }] as unknown as typeof timeline.textClips
    useWorkbenchStore.setState({ timeline, selectedTimelineClipIds: ['t1'] })
    for (const key of ['Delete', 'Backspace']) {
      useWorkbenchStore.setState({ timeline, selectedTimelineClipIds: ['t1'] })
      const action = resolveTimelineShortcut({ key }, { hasSelection: true, hasPrimaryClip: false, splitMode: false, hasPlayer: true })
      executeTimelinePanelShortcutAction(action!, { fit: () => {}, zoom: () => {}, toggleSnap: () => {}, showsCaptions: true })
      expect(useWorkbenchStore.getState().timeline.textClips).toEqual([])
    }
  })
})
