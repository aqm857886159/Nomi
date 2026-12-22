import { beforeEach, describe, expect, it } from 'vitest'
import { applyAdoption } from '../adoption/adoptionApply'
import { createWorkbenchAdoptionPorts } from '../adoption/adoptionStorePorts'
import { createTimelineExportManifest } from '../export/exportApi'
import type { LocalTimeline } from '../export/timelineMedia'
import { normalizePayload } from '../project/projectNormalize'
import { readCurrentWorkbenchProjectPayload, restoreWorkbenchProjectPayload } from '../project/workbenchProjectSession'
import type { TimelineClip } from '../timeline/timelineTypes'
import { useWorkbenchStore } from '../workbenchStore'
import { workbenchStoreLifetime } from '../workbenchStoreLifetime'
import { resolveCompositionAspect, selectCompositionAspectRatio, selectCompositionResolution, selectCompositionQuality } from '../timeline/composition'
import { timelineRevision } from '../timeline/kernel/timelineKernel'

function clip(type: TimelineClip['type'], sourceAspectRatio?: number): TimelineClip {
  return { id: type, type, sourceNodeId: type, label: type, startFrame: 0, endFrame: 30,
    frameCount: 30, offsetStartFrame: 0, offsetEndFrame: 0, sourceAspectRatio }
}

const store = useWorkbenchStore.getState
const commit = (item: TimelineClip, trackType = item.type, startFrame = 0) => {
  expect(applyAdoption(createWorkbenchAdoptionPorts(), [{ clip: item, trackType, startFrame }]).ok).toBe(true)
}

describe('first visual clip sets the project preview and export aspect', () => {
  beforeEach(() => workbenchStoreLifetime.releaseProject?.())

  it('W1-E keeps a 16:9 storyboard and 1920×1080 export when the first image is square', () => {
    expect(store().setStoryboardPlan({
      title: 'Opening', aspectRatio: '16:9', anchors: [],
      shots: [{ index: 1, durationSec: 1, anchorIds: [], prompt: 'A square still' }],
    })).not.toBeNull()
    commit({ ...clip('image', 1), url: 'opening.png' })
    expect(store().timeline.tracks[0].clips.map(item => item.id)).toEqual(['image'])
    const { manifest } = createTimelineExportManifest({
      projectId: 'w1-e', timeline: store().timeline as LocalTimeline, aspectRatio: selectCompositionAspectRatio(store()),
      resolution: selectCompositionResolution(store()), quality: selectCompositionQuality(store()),
    })
    expect(manifest.profile).toMatchObject({ width: 1920, height: 1080 })
    expect(store().timeline.aspectAuthority).toBe('storyboard')
    commit(clip('video', 16 / 9))
    expect(selectCompositionAspectRatio(store())).toBe('16:9')
  })

  it.each([
    ['video', 9 / 16, '9:16'],
    ['image', 1, '1:1'],
    ['image', 1280 / 1000, '4:3'],
    ['video', 16 / 9, '16:9'],
  ] as const)('matches the first %s with source ratio %s to %s', (type, sourceRatio, expected) => {
    commit(clip(type, sourceRatio), type, 0)
    expect(store().timeline.tracks.find(track => track.type === type)?.clips).toHaveLength(1)
    expect(selectCompositionAspectRatio(store())).toBe(expected)
    expect(store().timeline.aspectAuthority).toBe('auto-first-visual')
  })

  it('matches through the shared shot adoption commit and holds through a later addition', () => {
    const portrait = clip('video', 9 / 16)
    commit(clip('audio'), 'audio', 0)
    store().addTimelineTextClip('title', 0)
    commit(portrait, 'video', 0)
    expect(store().timeline).toMatchObject({ aspect: '9:16', aspectAuthority: 'auto-first-visual' })
    commit(clip('image', 1), 'image', 0)
    expect(selectCompositionAspectRatio(store())).toBe('9:16')
  })

  it.each([undefined, 0, -1, NaN, Infinity])('never infers from a later clip when the first ratio is %s', source => {
    commit(clip('image', source))
    commit(clip('video', 9 / 16))
    expect(store().timeline).toMatchObject({ aspect: '16:9', aspectAuthority: 'default' })
  })

  it('uses the earliest visual in a batch and immediately locks even a match to the default ratio', () => {
    const later = { ...clip('image', 1), startFrame: 30, endFrame: 60 }
    const result = applyAdoption(createWorkbenchAdoptionPorts(), [
      { clip: later, trackType: 'image', startFrame: 30 },
      { clip: clip('video', 16 / 9), trackType: 'video', startFrame: 0 },
    ])
    expect(result.ok).toBe(true)
    expect(store().timeline).toMatchObject({ aspect: '16:9', aspectAuthority: 'auto-first-visual' })
  })

  it('preserves even a deliberate choice of the default across reopening and insertion', () => {
    store().setCompositionAspect('16:9')
    const saved = normalizePayload(readCurrentWorkbenchProjectPayload())
    workbenchStoreLifetime.releaseProject?.()
    restoreWorkbenchProjectPayload(saved)
    commit(clip('image', 1), 'image', 0)
    expect(selectCompositionAspectRatio(store())).toBe('16:9')
    expect(store().timeline.tracks[0].clips).toHaveLength(1)
  })

  it('restores the matched ratio after reopening without matching a legacy timeline on load', () => {
    commit(clip('video', 9 / 16), 'video', 0)
    const saved = normalizePayload(readCurrentWorkbenchProjectPayload())
    workbenchStoreLifetime.releaseProject?.()
    restoreWorkbenchProjectPayload(saved)
    expect(selectCompositionAspectRatio(store())).toBe('9:16')

    const legacy = { ...saved, timeline: { tracks: saved.timeline.tracks } }
    restoreWorkbenchProjectPayload(normalizePayload(legacy))
    expect(selectCompositionAspectRatio(store())).toBe('16:9')
  })

  it('reverts auto-matched aspect on undo and restores it on redo while keeping manual choice', () => {
    commit(clip('video', 9 / 16), 'video', 0)
    expect(selectCompositionAspectRatio(store())).toBe('9:16')
    store().undoTimeline()
    expect(selectCompositionAspectRatio(store())).toBe('16:9')
    expect(store().timeline.aspectAuthority).toBe('default')
    store().redoTimeline()
    expect(selectCompositionAspectRatio(store())).toBe('9:16')

    store().setCompositionAspect('16:9')
    store().undoTimeline()
    expect(selectCompositionAspectRatio(store())).toBe('16:9')
    expect(store().timeline.aspectAuthority).toBe('explicit')
  })

  it('keeps the first match even after deletion, and lets only undo travel back to default', () => {
    store().addTimelineClipAtFrame(clip('video', 9 / 16), 'video', 0)
    expect(store().timeline).toMatchObject({ aspect: '9:16', aspectAuthority: 'auto-first-visual' })
    store().removeTimelineClip('video')
    store().addTimelineClipAtFrame(clip('image', 1), 'image', 0)
    expect(store().timeline).toMatchObject({ aspect: '9:16', aspectAuthority: 'auto-first-visual' })
  })

  it('protects authored settings through lower-authority history and persists only real changes', () => {
    commit(clip('video', 9 / 16))
    const baseline = store().persistRevision
    store().setCompositionAspect('4:5', 'storyboard')
    store().setCompositionResolution('720p')
    store().setCompositionQuality('high')
    expect(store().persistRevision).toBe(baseline + 3)
    store().setCompositionAspect('4:5', 'storyboard')
    store().setCompositionResolution('720p')
    store().setCompositionQuality('high')
    expect(store().persistRevision).toBe(baseline + 3)
    store().undoTimeline()
    expect(store().timeline).toMatchObject({ aspect: '4:5', aspectAuthority: 'storyboard', resolution: '720p', quality: 'high' })
    expect(store().timeline.tracks[1].clips).toHaveLength(0)
    store().setCompositionAspect('3:4')
    const explicit = store().timeline
    store().setCompositionAspect('1:1', 'storyboard')
    expect(store().timeline).toBe(explicit)
    store().redoTimeline()
    expect(store().timeline).toMatchObject({ aspect: '3:4', aspectAuthority: 'explicit', resolution: '720p', quality: 'high' })
    expect(store().timeline.tracks[1].clips).toHaveLength(1)
  })

  it('isolates 600 playback ticks from composition identity, content revision, saves and undo', () => {
    commit({ ...clip('video', 9 / 16), frameCount: 900, endFrame: 900 })
    const before = store()
    const revision = timelineRevision(before.timeline)
    const historyLength = before.timelineHistory.entries.pastStates.length
    for (let frame = 1; frame <= 600; frame++) {
      before.setTimelinePlayhead(frame, 'playback')
      expect(Object.is(before.timeline, store().timeline)).toBe(true)
    }
    expect(store().timelinePlayheadFrame).toBe(600)
    expect(timelineRevision(store().timeline)).toBe(revision)
    expect(store().persistRevision).toBe(before.persistRevision)
    expect(store().timelineHistory.entries.pastStates).toHaveLength(historyLength)
  })

  it('rejects a pending adoption commit after another project hydrates', () => {
    const portsFromProjectA = createWorkbenchAdoptionPorts()
    const projectB = normalizePayload(readCurrentWorkbenchProjectPayload())
    restoreWorkbenchProjectPayload(projectB, 'project-b')
    const outcome = applyAdoption(portsFromProjectA, [{ clip: clip('video', 9 / 16), trackType: 'video', startFrame: 0 }])
    expect(outcome.ok).toBe(false)
    expect(selectCompositionAspectRatio(store())).toBe('16:9')
    expect(store().timeline.tracks[1].clips).toHaveLength(0)
  })

  it('auto-matches first 9:16 visual commit when previous composition omits aspectAuthority', () => {
    const { aspectAuthority: _omitted, ...previous } = store().timeline
    const next = {
      ...previous,
      tracks: previous.tracks.map(track => (
        track.type === 'video' ? { ...track, clips: [clip('video', 9 / 16)] } : track
      )),
    }
    const resolved = resolveCompositionAspect({ kind: 'visual-commit', previous, next })
    expect(resolved.aspectAuthority).toBe('auto-first-visual')
    expect(resolved.aspect).toBe('9:16')
  })
})
