import { previewTimelinePlan, timelineEditBands } from './timelinePlanPreview'
import type { ModelTimelineOperation } from '../../../../electron/shared/timeline/timelineOperations'
import type { zhTimelinePreview } from '../../../i18n/locales/timelinePreview'
import type { TimelineState } from '../timelineTypes'
import { timelineSeconds, timelineTimecodePrecise } from '../timelineTimecode'

/**
 * Turns one edit-plan operation into a line a person can check before approving.
 *
 * Two rules from the design contract drive this file. §2.8: users read seconds
 * and clip names; frames and ids are engineering units that belong in the
 * tooltip and the Agent contract. §2.6: the intervention slot shows the plan
 * "summary line by line" — an approval card that prints raw operation JSON asks
 * the user to approve something they cannot read, which is the same as no
 * review at all.
 */
export type TimelinePlanLine = {
  /** Localized, human-readable sentence. */
  text: string
  /** Engineering detail for the tooltip: exact frames and ids. */
  technical: string
}

export type PlanTranslate = (key: string, values?: Record<string, unknown>) => string

const seconds = timelineSeconds
const timecode = timelineTimecodePrecise

/** Prefer the label the user sees on the track; fall back to the id when unlabelled. */
function timelineClipLabel(timeline: TimelineState, clipId: string): string {
  for (const track of timeline.tracks) {
    for (const clip of track.clips) if (clip.id === clipId) return clip.label || clip.id
  }
  for (const clip of timeline.textClips) if (clip.id === clipId) return clip.text || clip.id
  return clipId
}

function audioFragments(operation: Extract<ModelTimelineOperation, { kind: 'clip-audio' }>, fps: number, t: PlanTranslate): string[] {
  const { gainDb, muted, fadeInFrames, fadeOutFrames } = operation.audio
  const parts: string[] = []
  if (gainDb !== undefined) parts.push(t('timelineEditor.agentPlan.audioGain', { gain: gainDb }))
  if (muted !== undefined) parts.push(t(muted ? 'timelineEditor.agentPlan.audioMuted' : 'timelineEditor.agentPlan.audioUnmuted'))
  if (fadeInFrames !== undefined) parts.push(t('timelineEditor.agentPlan.audioFadeIn', { seconds: seconds(fadeInFrames, fps) }))
  if (fadeOutFrames !== undefined) parts.push(t('timelineEditor.agentPlan.audioFadeOut', { seconds: seconds(fadeOutFrames, fps) }))
  return parts
}

function percent(value: number): string {
  return Math.round(value * 10000) / 100 + '%'
}

function layoutFragments(operation: Extract<ModelTimelineOperation, { kind: 'text'; action: 'add' | 'layout' }>, t: PlanTranslate): string[] {
  const { position, scale, fontFamily } = operation
  const parts: string[] = []
  if (position) parts.push(t('timelineEditor.agentPlan.position', { x: percent(position.x), y: percent(position.y) }))
  if (scale !== undefined) parts.push(t('timelineEditor.agentPlan.scale', { scale: percent(scale) }))
  if (fontFamily) {
    const fontKey: `timelinePreview.textStyle.fonts.${keyof typeof zhTimelinePreview.textStyle.fonts}` = `timelinePreview.textStyle.fonts.${fontFamily}`
    parts.push(t(fontKey))
  }
  return parts
}

function textSentence(
  operation: Extract<ModelTimelineOperation, { kind: 'text' }>,
  preview: TimelineState,
  fps: number,
  clip: (id: string) => string,
  t: PlanTranslate,
): string {
  const key = (suffix: string): string => `timelineEditor.agentPlan.${suffix}`
  switch (operation.action) {
    case 'add': {
      const placed = preview.textClips.find(item => item.id === operation.id) ?? operation
      const add = t(key('textAdd'), { text: operation.text, time: timecode(placed.startFrame, fps), style: t(key(`textStyle_${operation.style}`)) })
      return [add, ...layoutFragments(operation, t)].join(' · ')
    }
    case 'edit': return t(key('textEdit'), { clip: clip(operation.clipId), text: operation.text })
    case 'style': return t(key('textStyle'), { clip: clip(operation.clipId), style: t(key(`textStyle_${operation.style}`)) })
    case 'time': {
      const placed = preview.textClips.find(item => item.id === operation.clipId) ?? operation
      return t(key('textTime'), { clip: clip(operation.clipId), start: timecode(placed.startFrame, fps), end: timecode(placed.endFrame, fps) })
    }
    case 'layout': return t(key('textLayout'), { clip: clip(operation.clipId), changes: layoutFragments(operation, t).join(' · ') })
    case 'remove': return t(key('textRemove'), { clip: clip(operation.clipId) })
  }
}

function sentence(operation: ModelTimelineOperation, timeline: TimelineState, preview: TimelineState, t: PlanTranslate): string {
  const fps = timeline.fps
  const clip = (clipId: string): string => {
    const label = timelineClipLabel(timeline, clipId)
    return label === clipId ? timelineClipLabel(preview, clipId) : label
  }
  const key = (suffix: string): string => `timelineEditor.agentPlan.${suffix}`
  switch (operation.kind) {
    case 'move': {
      // 目标位置被占时按序插入，落点以内核算出来的为准。
      const placed = preview.tracks.flatMap((track) => track.clips).find((item) => item.id === operation.clipId) ?? operation
      return t(key('move'), { clip: clip(operation.clipId), time: timecode(placed.startFrame, fps) })
    }
    case 'remove':
      return t(key('remove'), { clips: (operation.clipIds ?? ('clipId' in operation ? [operation.clipId] : [])).map(clip).join('、') })
    case 'split':
      return t(key('split'), { clip: clip(operation.clipId), time: timecode(operation.atFrame, fps) })
    case 'trim': {
      // deltaFrame 是那条边往后挪几帧：开头往后是收紧，结尾往后是延长。
      const shortens = operation.edge === 'left' ? operation.deltaFrame > 0 : operation.deltaFrame < 0
      return t(key(`${shortens ? 'trimShorten' : 'trimExtend'}${operation.edge === 'left' ? 'Start' : 'End'}`), {
        clip: clip(operation.clipId),
        seconds: seconds(operation.deltaFrame, fps),
      })
    }
    case 'source-window':
      return t(key('sourceWindow'), { clip: clip(operation.clipId), start: timecode(operation.sourceStartFrame, fps), end: timecode(operation.sourceEndFrame, fps) })
    case 'ripple':
      return t(key(operation.deltaFrame < 0 ? 'rippleEarlier' : 'rippleLater'), { time: timecode(operation.fromFrame, fps), seconds: seconds(operation.deltaFrame, fps) })
    case 'transition':
      return operation.action === 'remove'
        ? t(key('transitionRemove'), { from: clip(operation.fromClipId), to: clip(operation.toClipId) })
        : t(key('transitionSet'), {
            from: clip(operation.fromClipId),
            to: clip(operation.toClipId),
            type: t(`timelineEditor.transition.types.${operation.type ?? 'cut'}`),
            seconds: seconds(operation.durationFrames ?? 0, fps),
          })
    case 'text': return textSentence(operation, preview, fps, clip, t)
    case 'clip-framing': {
      const { fit, scale, offsetX, offsetY } = operation.framing
      const parts: string[] = []
      if (fit) parts.push(t(fit === 'cover' ? 'timelinePreview.cover' : 'timelinePreview.contain'))
      if (scale !== undefined) parts.push(t(key('scale'), { scale: percent(scale) }))
      if (offsetX !== undefined) parts.push(t(key('offsetX'), { offset: percent(offsetX) }))
      if (offsetY !== undefined) parts.push(t(key('offsetY'), { offset: percent(offsetY) }))
      return t(key('framing'), { clip: clip(operation.clipId), changes: parts.join(' · ') })
    }
    case 'clip-audio':
      return t(key('audio'), { clip: clip(operation.clipId), changes: audioFragments(operation, fps, t).join(' · ') })
  }
}

function removedIds(operation: ModelTimelineOperation): readonly string[] {
  if (operation.kind === 'remove') return operation.clipIds ?? ('clipId' in operation ? [operation.clipId as string] : [])
  return operation.kind === 'text' && operation.action === 'remove' ? [operation.clipId] : []
}

/**
 * One line per operation, plus one naming what was removed without being asked for by id (captions,
 * overlays, narration that go with a removed shot). Those are the highlight's own `removed` marks.
 */
export function timelinePlanLines(
  operations: readonly ModelTimelineOperation[],
  before: TimelineState,
  after: TimelineState,
  t: PlanTranslate,
): TimelinePlanLine[] {
  const landsElsewhere = operations.some(op => op.kind === 'move' || (op.kind === 'text' && (op.action === 'add' || op.action === 'time')))
  const preview = landsElsewhere ? previewTimelinePlan(before, operations) ?? before : before
  const lines = operations.map((operation) => ({ text: sentence(operation, before, preview, t), technical: JSON.stringify(operation) }))
  const named = new Set(operations.flatMap(removedIds))
  const along = timelineEditBands(before, after, operations).filter(band => band.kind === 'removed' && !named.has(band.clipId)).map(band => band.clipId)
  if (!along.length) return lines
  return [...lines, {
    text: t('timelineEditor.agentPlan.removedAlong', { clips: along.map(id => timelineClipLabel(before, id)).join('、') }),
    technical: JSON.stringify(along),
  }]
}
