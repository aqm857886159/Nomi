import { describe, expect, it } from 'vitest'
import { resolveClipNodeVisualMode } from './clipNodeVisual'

describe('clip node visual contract', () => {
  it('keeps the axis compact until a clip is explicitly opened', () => {
    expect(resolveClipNodeVisualMode({ hasClips: false, editingOpen: false, selectedClip: false })).toBe('compact')
    expect(resolveClipNodeVisualMode({ hasClips: true, editingOpen: false, selectedClip: false })).toBe('compact')
    expect(resolveClipNodeVisualMode({ hasClips: true, editingOpen: true, selectedClip: true })).toBe('editing')
    expect(resolveClipNodeVisualMode({ hasClips: true, editingOpen: true, selectedClip: false })).toBe('compact')
  })
})
