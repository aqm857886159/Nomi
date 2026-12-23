import type { ModelTimelineOperation } from '../../../../electron/shared/timeline/timelineOperations'
import type { zhTimelinePreview } from '../../../i18n/locales/timelinePreview'
import type { TimelineState } from '../timelineTypes'
import type { Span } from '../kernel/timelineGeometry'
import type { ResolvedOperation } from './resolveTimelinePlan'
import { editTimeline } from '../kernel/timelineKernel'
import { askedAndLanded, removedItems, timelineChanges, trimGot, type Miss } from './timelineReceipt'
import { timelineSeconds, timelineTimecodePrecise } from '../timelineTimecode'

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

type TextOperation = Extract<ModelTimelineOperation, { kind: 'text' }>

/** 位置、大小、字体：加字幕和改字幕写的是同样几格。 */
function layoutFragments({ position, scale, fontFamily }: Pick<Extract<TextOperation, { action: 'edit' }>, 'position' | 'scale' | 'fontFamily'>, t: PlanTranslate): string[] {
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
  operation: TextOperation,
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
    case 'edit':
    case 'style':
    case 'time':
    case 'layout': {
      const placed = preview.textClips.find(item => item.id === operation.clipId)
      const retimed = operation.startFrame !== undefined || operation.endFrame !== undefined
      return t(key('textEdit'), { clip: clip(operation.clipId), changes: [
        ...(operation.text ? [t(key('textWords'), { text: operation.text })] : []),
        ...(operation.style ? [t(key(`textStyle_${operation.style}`))] : []),
        ...(retimed && placed ? [t(key('textTime'), { start: timecode(placed.startFrame, fps), end: timecode(placed.endFrame, fps) })] : []),
        ...layoutFragments(operation, t),
      ].join(' · ') })
    }
    case 'remove': return t(key('textRemove'), { clip: clip(operation.clipId) })
  }
}

/** 没点名、却跟着动了的：一行写删了哪几样，一行写挪了几段、几条字幕。 */
function alongLines(operations: readonly ResolvedOperation[], timeline: TimelineState, preview: TimelineState, clip: (id: string) => string, t: PlanTranslate): string[] {
  const key = (suffix: string): string => `timelineEditor.agentPlan.${suffix}`
  const { pushed, captionsMoved } = timelineChanges(timeline, preview, operations)
  const removed = removedItems(timeline, preview, operations).filter(({ named }) => !named)
  const moved = [
    ...(pushed.length > 0 ? [t(key('pushed'), { count: pushed.length })] : []),
    ...(captionsMoved.length > 0 ? [t(key('captionsMoved'), { count: captionsMoved.length })] : []),
  ].join(' · ')
  return [
    ...(removed.length > 0 ? [t(key('removedAlong'), { clips: removed.map(({ item }) => t(key('named'), { clip: clip(item.id) })).join('') })] : []),
    ...(moved ? [moved] : []),
  ]
}

/** 没照要求落下的一处：停在哪、谁占着。 */
function missSentence(miss: Miss, clip: (id: string) => string, fps: number, t: PlanTranslate): string {
  const key = (suffix: string): string => `timelineEditor.agentPlan.${suffix}`
  const why = t(key(`why_${miss.why}`), { clips: miss.holders.map(({ id }) => t(key('named'), { clip: clip(id) })).join('') })
  if (miss.kind === 'length') return t(key(miss.asked > 0 ? 'missLonger' : 'missShorter'), { clip: clip(miss.id), got: seconds(Math.abs(miss.got), fps), asked: seconds(Math.abs(miss.asked), fps), why })
  const span = ({ startFrame, endFrame }: Span) => t(key('textTime'), { start: timecode(startFrame, fps), end: timecode(endFrame, fps) })
  return t(key('missPlace'), { clip: clip(miss.id), landed: span(miss.landed), asked: span(miss.asked), why })
}

function sentence(operation: ResolvedOperation, timeline: TimelineState, preview: TimelineState, clip: (id: string) => string, t: PlanTranslate): string {
  const fps = timeline.fps
  const key = (suffix: string): string => `timelineEditor.agentPlan.${suffix}`
  const followed = (change: string, ripple: boolean | undefined, closes: boolean): string => ripple ? t(key(closes ? 'thenClose' : 'thenOpen'), { change }) : change
  switch (operation.kind) {
    case 'place': {
      const ids = new Set(operation.sequence.map((item) => item.clip.id))
      const placed = preview.tracks.flatMap((track) => track.clips).filter((item) => ids.has(item.id))
      const frames = placed.reduce((sum, item) => sum + item.endFrame - item.startFrame, 0)
      return placed.length === 1
        ? t(key('place'), { clip: placed[0].label || placed[0].id, start: timecode(placed[0].startFrame, fps), end: timecode(placed[0].endFrame, fps) })
        : t(key('placeMany'), { count: operation.sequence.length, seconds: seconds(frames, fps) })
    }
    case 'replace':
      return 'clip' in operation
        ? t(key('replace'), { clip: clip(operation.clipId), source: operation.clip.label || operation.clip.sourceNodeId })
        : t(key('replaceWindow'), { clip: clip(operation.clipId), seconds: seconds(operation.sourceStartFrame, fps) })
    case 'move': {
      if (operation.beforeClipId !== undefined) return t(key('moveBefore'), { clip: clip(operation.clipId), before: clip(operation.beforeClipId) })
      // 目标位置被占时按序插入，落点以内核算出来的为准。
      const placed = preview.tracks.flatMap((track) => track.clips).find((item) => item.id === operation.clipId)
      return t(key('move'), { clip: clip(operation.clipId), time: timecode(placed?.startFrame ?? operation.startFrame ?? 0, fps) })
    }
    case 'remove':
      return followed(t(key('remove'), { clips: (operation.clipIds ?? ('clipId' in operation ? [operation.clipId] : [])).map((id) => t(key('named'), { clip: clip(id) })).join('') }), operation.ripple, true)
    case 'split':
      return t(key('split'), { clip: clip(operation.clipId), time: timecode(operation.atFrame, fps) })
    case 'trim': {
      // 左边往后移是变短，右边往后移是变长。
      const shorter = operation.edge === 'left' ? operation.deltaFrame > 0 : operation.deltaFrame < 0
      return followed(t(key(`${shorter ? 'trimShorten' : 'trimExtend'}${operation.edge === 'left' ? 'Start' : 'End'}`), {
        clip: clip(operation.clipId),
        seconds: seconds(Math.abs(operation.deltaFrame), fps),
      }), operation.ripple, shorter)
    }
    case 'source-window':
      return t(key('sourceWindow'), { clip: clip(operation.clipId), start: timecode(operation.sourceStartFrame, fps), end: timecode(operation.sourceEndFrame, fps) })
    case 'ripple':
      return t(key('ripple'), { time: timecode(operation.fromFrame, fps), seconds: seconds(operation.deltaFrame, fps) })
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

/** 聊天回执里那几句：一个操作一句，说给人看，不出帧数和编号。同一段挪了几次只说最后那次；裁剪说真的裁了多少，没裁动又被后面补上的不说。 */
export function timelinePlanLines(operations: readonly ResolvedOperation[], timeline: TimelineState, t: PlanTranslate): string[] {
  const { ok, timeline: after, steps } = editTimeline(timeline, operations)
  const clip = (clipId: string): string => {
    const label = timelineClipLabel(timeline, clipId)
    return label === clipId ? timelineClipLabel(after, clipId) : label
  }
  const states = [timeline, ...steps]
  const misses = ok ? [...askedAndLanded(operations, states).values()] : []
  return [
    ...operations.flatMap((operation, index) => {
      if (operation.kind === 'move' && operations.slice(index + 1).some((later) => later.kind === 'move' && later.clipId === operation.clipId)) return []
      const missed = misses.flatMap((miss) => miss?.step === index ? [missSentence(miss, clip, timeline.fps, t)] : [])
      // 挪和裁只说这一件事，没照做时一句话说完；别的操作还说了别的，接在后面。
      if (missed.length > 0 && (operation.kind === 'move' || operation.kind === 'trim')) return missed
      const got = ok && operation.kind === 'trim' ? trimGot(states[index], states[index + 1], operation) : undefined
      if (got === 0) return []
      const done = got !== undefined && operation.kind === 'trim' ? { ...operation, deltaFrame: operation.edge === 'left' ? -got : got } : operation
      return [[sentence(done, timeline, after, clip, t), ...missed].join(' · ')]
    }),
    ...alongLines(operations, timeline, after, clip, t),
  ]
}
