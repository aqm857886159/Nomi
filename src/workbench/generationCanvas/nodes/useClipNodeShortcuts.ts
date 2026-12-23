import React from 'react'

import { cutFrame, dispatchTimelineShortcut } from '../../timeline/timelineShortcuts'
import { clipUnderFrame } from '../../timeline/kernel/timelineGeometry'
import { cutSideOperation } from '../../timeline/kernel/timelineKernel'
import { canvasWindowInput, SHORTCUT_SURFACE_ATTRIBUTE } from '../../shortcutSurface'
import { resizeClipNode, type clipNodeTimelineFromMeta } from './clipNodeSequence'
import type { readClipNodeMeta } from './clipNodeModel'

type ClipNodeTimelineState = ReturnType<typeof clipNodeTimelineFromMeta>
type Meta = ReturnType<typeof readClipNodeMeta>

/** 剪辑节点里的键：和时间轴同一张表，只动节点自己。复制粘贴归画布，这里不认领。 */
export function useClipNodeShortcuts({
  enabled, surfaceRef, activeClip, meta, timeline, timelineClips, durationFrames, playheadFrame,
  closeEditing, seekPlayheadFrame, applyClipEdit, handleSplitClip, handleRemoveClip, handleDuplicateClip, handleNudgeClip,
}: {
  enabled: boolean
  surfaceRef: React.RefObject<HTMLElement | null>
  activeClip: ClipNodeTimelineState['tracks'][number]['clips'][number] | undefined
  meta: Meta
  timeline: ClipNodeTimelineState
  timelineClips: ClipNodeTimelineState['tracks'][number]['clips']
  durationFrames: number
  playheadFrame: number
  closeEditing: () => void
  seekPlayheadFrame: (next: (frame: number) => number) => void
  applyClipEdit: (clipId: string, next: Meta) => void
  handleSplitClip: (clipId: string, frame: number) => void
  handleRemoveClip: (clipId: string) => void
  handleDuplicateClip: (clipId: string) => void
  handleNudgeClip: (clipId: string, deltaFrame: number) => void
}): void {
  React.useEffect(() => {
    if (!enabled || !activeClip) return undefined
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        closeEditing()
        return
      }
      dispatchTimelineShortcut(event, {
        hasSelection: true,
        hasPrimaryClip: true,
        splitMode: false,
        hasPlayer: false,
      }, (action) => {
        switch (action.type) {
          case 'step': seekPlayheadFrame((frame) => Math.max(0, Math.min(durationFrames, frame + action.frames))); break
          case 'jump': seekPlayheadFrame((frame) => cutFrame(timelineClips, frame, action.to, durationFrames)); break
          case 'split-at-playhead': {
            const under = clipUnderFrame(timeline.tracks, playheadFrame)
            if (under) handleSplitClip(under, playheadFrame)
            break
          }
          case 'remove-selection': handleRemoveClip(activeClip.id); break
          case 'cut-side': {
            const cut = cutSideOperation(timeline, activeClip.id, playheadFrame, action.side)
            if (cut) applyClipEdit(activeClip.id, resizeClipNode(meta, activeClip.id, cut.edge, cut.deltaFrame, cut.ripple))
            break
          }
          case 'split-primary': handleSplitClip(activeClip.id, playheadFrame); break
          case 'duplicate-selection': handleDuplicateClip(activeClip.id); break
          case 'nudge-selection': handleNudgeClip(activeClip.id, action.delta); break
          default: return false
        }
      }, surfaceRef.current?.closest(`[${SHORTCUT_SURFACE_ATTRIBUTE}]`) ?? null)
    }
    canvasWindowInput.addEventListener('keydown', onKeyDown, true)
    return () => canvasWindowInput.removeEventListener('keydown', onKeyDown, true)
  }, [activeClip, applyClipEdit, closeEditing, durationFrames, enabled, handleDuplicateClip, handleNudgeClip, handleRemoveClip, handleSplitClip, meta, playheadFrame, seekPlayheadFrame, surfaceRef, timeline, timelineClips])
}
