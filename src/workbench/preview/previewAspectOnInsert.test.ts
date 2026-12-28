import { beforeEach, describe, expect, it } from 'vitest'
import { applyAdoption } from '../adoption/adoptionApply'
import { createWorkbenchAdoptionPorts } from '../adoption/adoptionStorePorts'
import { createTimelineExportManifest } from '../export/exportApi'
import type { LocalTimeline } from '../export/timelineMedia'
import { normalizePayload } from '../project/projectNormalize'
import { readCurrentWorkbenchProjectPayload, restoreWorkbenchProjectPayload } from '../project/workbenchProjectSession'
import type { TimelineClip, TimelineState } from '../timeline/timelineTypes'
import { useWorkbenchStore } from '../workbenchStore'
import { workbenchStoreLifetime } from '../workbenchStoreLifetime'
import { selectCompositionResolution, selectCompositionQuality, selectViewedAspect, withFirstVisualAspect } from '../timeline/composition'
import { timelineRevision } from '../timeline/kernel/timelineKernel'

function clip(type: TimelineClip['type'], sourceAspectRatio?: number): TimelineClip {
  return { id: type, type, sourceNodeId: type, label: type, startFrame: 0, endFrame: 30,
    frameCount: 30, offsetStartFrame: 0, offsetEndFrame: 0, sourceAspectRatio }
}

const store = useWorkbenchStore.getState
const commit = (item: TimelineClip) => {
  expect(applyAdoption(createWorkbenchAdoptionPorts(), { kind: 'place', clips: [{ clip: item, startFrame: 0 }] }).ok).toBe(true)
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
      projectId: 'w1-e', timeline: store().timeline as TimelineState as LocalTimeline, aspectRatio: selectViewedAspect(store()),
      resolution: selectCompositionResolution(store()), quality: selectCompositionQuality(store()),
    })
    expect(manifest.profile).toMatchObject({ width: 1920, height: 1080 })
    expect(store().timeline.aspectAuthority).toBe('storyboard')
    commit(clip('video', 16 / 9))
    expect(selectViewedAspect(store())).toBe('16:9')
  })

  it.each([
    ['video', 9 / 16, '9:16'],
    ['image', 1, '1:1'],
    ['image', 1280 / 1000, '4:3'],
    ['video', 16 / 9, '16:9'],
  ] as const)('matches the first %s with source ratio %s to %s', (type, sourceRatio, expected) => {
    commit(clip(type, sourceRatio))
    expect(store().timeline.tracks.find(track => track.id === `${type}Track`)?.clips).toHaveLength(1)
    expect(selectViewedAspect(store())).toBe(expected)
    expect(store().timeline.aspectAuthority).toBe('auto-first-visual')
  })

  it('matches through the shared shot adoption commit and holds through a later addition', () => {
    const portrait = clip('video', 9 / 16)
    commit(clip('audio'))
    store().addTimelineTextClip('title', 0)
    commit(portrait)
    expect(store().timeline).toMatchObject({ aspects: ['9:16'], aspectAuthority: 'auto-first-visual' })
    commit(clip('image', 1))
    expect(selectViewedAspect(store())).toBe('9:16')
  })

  it.each([undefined, 0, -1, NaN, Infinity])('never infers from a later clip when the first ratio is %s', source => {
    commit(clip('image', source))
    commit(clip('video', 9 / 16))
    expect(store().timeline).toMatchObject({ aspects: ['16:9'], aspectAuthority: 'default' })
  })

  it('uses the earliest visual in a batch and immediately locks even a match to the default ratio', () => {
    const later = { ...clip('image', 1), startFrame: 30, endFrame: 60 }
    const result = applyAdoption(createWorkbenchAdoptionPorts(), { kind: 'place', clips: [
      { clip: later, startFrame: 30 },
      { clip: clip('video', 16 / 9), startFrame: 0 },
    ] })
    expect(result.ok).toBe(true)
    expect(store().timeline).toMatchObject({ aspects: ['16:9'], aspectAuthority: 'auto-first-visual' })
  })

  it('preserves even a deliberate choice of the default across reopening and insertion', () => {
    store().setCompositionAspect('16:9')
    const saved = normalizePayload(readCurrentWorkbenchProjectPayload())
    workbenchStoreLifetime.releaseProject?.()
    restoreWorkbenchProjectPayload(saved)
    commit(clip('image', 1))
    expect(selectViewedAspect(store())).toBe('16:9')
    expect(store().timeline.tracks[0].clips).toHaveLength(1)
  })

  it('restores the matched ratio after reopening without matching a legacy timeline on load', () => {
    commit(clip('video', 9 / 16))
    const saved = normalizePayload(readCurrentWorkbenchProjectPayload())
    workbenchStoreLifetime.releaseProject?.()
    restoreWorkbenchProjectPayload(saved)
    expect(selectViewedAspect(store())).toBe('9:16')

    const legacy = { ...saved, timeline: { tracks: saved.timeline.tracks } }
    restoreWorkbenchProjectPayload(normalizePayload(legacy))
    expect(selectViewedAspect(store())).toBe('16:9')
  })

  it('reverts auto-matched and hand-picked aspects on undo, one step each, and restores them on redo', () => {
    commit(clip('video', 9 / 16))
    expect(selectViewedAspect(store())).toBe('9:16')
    store().undoTimeline()
    expect(selectViewedAspect(store())).toBe('16:9')
    expect(store().timeline.aspectAuthority).toBe('default')
    store().redoTimeline()
    expect(selectViewedAspect(store())).toBe('9:16')

    store().setCompositionAspect('16:9')
    expect(store().timeline).toMatchObject({ aspects: ['9:16', '16:9'], aspectAuthority: 'explicit' })
    expect(selectViewedAspect(store())).toBe('16:9')
    store().undoTimeline()
    expect(store().timeline).toMatchObject({ aspects: ['9:16'], aspectAuthority: 'auto-first-visual' })
    expect(selectViewedAspect(store())).toBe('9:16')
    expect(store().timeline.tracks[1].clips).toHaveLength(1)
    store().redoTimeline()
    expect(store().timeline).toMatchObject({ aspects: ['9:16', '16:9'], aspectAuthority: 'explicit' })
  })

  it('加一种横的、在横的里去掉黑边：竖的那份一格不动，撤销一次退一步', () => {
    commit(clip('video', 9 / 16))
    store().setTimelineClipFraming(['video'], { scale: 1.5 })
    const portrait = store().timeline.tracks[1].clips[0].framings?.['9:16']
    const framings = () => store().timeline.tracks[1].clips[0].framings
    store().setCompositionAspect('16:9')
    expect(framings()).toEqual({ '9:16': portrait })
    store().setTimelineClipFraming(['video'], { fit: 'cover' })
    expect(framings()).toEqual({ '9:16': portrait, '16:9': { fit: 'cover', scale: 1, offsetX: 0, offsetY: 0 } })
    store().viewCompositionAspect('9:16')
    expect(selectViewedAspect(store())).toBe('9:16')
    expect(framings()?.['9:16']).toBe(portrait)
    store().undoTimeline()
    expect(store().timeline.aspects).toEqual(['9:16', '16:9'])
    expect(framings()).toEqual({ '9:16': portrait })
    store().undoTimeline()
    expect(store().timeline.aspects).toEqual(['9:16'])
    expect(framings()).toEqual({ '9:16': portrait })
  })

  it('不要哪一种就连它的黑边一起去掉，去的是第一种由下一种顶上，最后一种去不掉', () => {
    commit(clip('video', 9 / 16))
    store().setTimelineClipFraming(['video'], { scale: 1.5 })
    store().setCompositionAspect('16:9')
    store().setTimelineClipFraming(['video'], { fit: 'cover' })
    const both = store().timeline.tracks[1].clips[0].framings
    store().dropCompositionAspect('9:16')
    expect(store().timeline.aspects).toEqual(['16:9'])
    expect(selectViewedAspect(store())).toBe('16:9')
    expect(Object.keys(store().timeline.tracks[1].clips[0].framings ?? {})).toEqual(['16:9'])
    const last = store().timeline
    store().dropCompositionAspect('16:9')
    expect(store().timeline).toBe(last)
    store().undoTimeline()
    expect(store().timeline.aspects).toEqual(['9:16', '16:9'])
    expect(store().timeline.tracks[1].clips[0].framings).toEqual(both)
  })

  it('分镜表换画幅：手调过的那种留在后面，没调过的直接换掉', () => {
    commit(clip('video', 9 / 16))
    store().setCompositionAspect('4:5', 'storyboard')
    expect(store().timeline.aspects).toEqual(['4:5'])
    store().setTimelineClipFraming(['video'], { scale: 1.5 })
    store().setCompositionAspect('1:1', 'storyboard')
    expect(store().timeline.aspects).toEqual(['1:1', '4:5'])
    expect(Object.keys(store().timeline.tracks[1].clips[0].framings ?? {})).toEqual(['4:5'])
  })

  it('keeps the first match even after deletion, and lets only undo travel back to default', () => {
    store().addTimelineClipAtFrame(clip('video', 9 / 16), 0)
    expect(store().timeline).toMatchObject({ aspects: ['9:16'], aspectAuthority: 'auto-first-visual' })
    store().removeTimelineClips(['video'], false)
    store().addTimelineClipAtFrame(clip('image', 1), 0)
    expect(store().timeline).toMatchObject({ aspects: ['9:16'], aspectAuthority: 'auto-first-visual' })
  })

  it('lets the storyboard change the aspect until the creator picks one, keeps export settings through undo, and persists only real changes', () => {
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
    expect(store().timeline).toMatchObject({ aspects: ['9:16'], aspectAuthority: 'auto-first-visual', resolution: '720p', quality: 'high' })
    store().redoTimeline()
    expect(store().timeline).toMatchObject({ aspects: ['4:5'], aspectAuthority: 'storyboard', resolution: '720p', quality: 'high' })
    store().setCompositionAspect('3:4')
    const explicit = store().timeline
    store().setCompositionAspect('1:1', 'storyboard')
    expect(store().timeline).toBe(explicit)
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
    const outcome = applyAdoption(portsFromProjectA, { kind: 'place', clips: [{ clip: clip('video', 9 / 16), startFrame: 0 }] })
    expect(outcome.ok).toBe(false)
    expect(selectViewedAspect(store())).toBe('16:9')
    expect(store().timeline.tracks[1].clips).toHaveLength(0)
  })

  it('auto-matches first 9:16 visual commit when previous composition omits aspectAuthority', () => {
    const { aspectAuthority: _omitted, ...previous } = store().timeline
    const next = {
      ...previous,
      tracks: previous.tracks.map(track => (
        track.id === 'videoTrack' ? { ...track, clips: [clip('video', 9 / 16)] } : track
      )),
    }
    const resolved = withFirstVisualAspect(previous, next)
    expect(resolved.aspectAuthority).toBe('auto-first-visual')
    expect(resolved.aspects).toEqual(['9:16'])
  })
})
