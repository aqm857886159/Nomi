import { resolveShotIdentities } from '../../../../electron/shared/canvas/shotNumbering'
import { refusalText, type InAppTimelineOperation, type ModelTimelineOperation, type RefusalCode, type RefusalFacts } from '../../../../electron/shared/timeline/timelineOperations'
import { storyboardCaption, storyboardTransition } from '../../adoption/adoptStoryboardBatch'
import { buildClipFromGenerationNode } from '../../generationCanvas/model/buildClipFromGenerationNode'
import type { GenerationCanvasNode } from '../../generationCanvas/model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { measureClip } from '../buildGenerationNodeTimelineClip'
import { buildClipFromAssetRef } from '../buildClipFromAssetRef'
import { clipSource } from '../clipSource'
import { findClip, listed } from '../kernel/timelineClips'
import type { TimelineDiagnostic } from '../kernel/timelineInspect'
import { editTimeline, type PlaceInOrder, type TimelineOperation } from '../kernel/timelineKernel'
import type { TimelineClip, TimelineState } from '../timelineTypes'
import { canvasSource, projectMediaAssets } from './mediaToolCall'

// 模型写的是「放哪个镜头、哪份素材」，内核只收备好的片段。两者之间只有这一步：查来源、真去打开文件量长度、按起止帧截好。
// 一处查不到就整批不动，并把查不到的一次全点出来。

type Host = { fps: number; projectId: string; signal: AbortSignal; timeline: TimelineState }
type Source = { clip: TimelineClip; node?: GenerationCanvasNode }
type Window = { sourceStartFrame?: number; sourceEndFrame?: number }
type Origin = { operationIndex: number; itemIndex?: number }
/** 把展开后的内核诊断指回原始操作与条目。 */
export function remapOrigin(origins: readonly Origin[], entry: TimelineDiagnostic): TimelineDiagnostic {
  if (entry.operationIndex === undefined) return entry
  const origin = origins[entry.operationIndex]
  if (!origin) return entry
  const { operationIndex, itemIndex } = origin
  const path = itemIndex === undefined
    ? entry.path.replace(/^operations\.\d+(?=\.|$)/, `operations.${operationIndex}`)
    : `operations.${operationIndex}.items.${itemIndex}`
  return { ...entry, operationIndex, path }
}
/** 模型写的操作，来源已经换成备好的片段。其余操作原样。 */
export type ResolvedOperation = Exclude<ModelTimelineOperation, { kind: 'place' | 'replace' | 'clip-audio' }>
  | ({ kind: 'place' } & PlaceInOrder) | Extract<TimelineOperation, { kind: 'replace' | 'clip-audio' }>
export type ResolvedTimelinePlan = { ok: true; operations: ResolvedOperation[]; origins: Origin[] } | { ok: false; diagnostics: TimelineDiagnostic[] }

/** 说得出原因和下一步的「用不了」。下一步在操作表里。 */
class Unusable<C extends RefusalCode = RefusalCode> extends Error {
  constructor(readonly code: C, fact: string, ...facts: RefusalFacts<C>) { super(refusalText(code, fact, ...facts)) }
}

/** 视频还没出的镜头，它已经出好的首帧图。 */
function readyFirstFrameOf(shot: GenerationCanvasNode, fps: number): string | undefined {
  const { nodes, edges } = useGenerationCanvasStore.getState()
  const identities = resolveShotIdentities(nodes, edges)
  if (identities.get(shot.id)?.shotRole !== 'video') return undefined
  const frames = new Set(edges.flatMap(({ source, target, mode }) => target === shot.id && mode === 'first_frame' ? source : []))
  return nodes.find((node) => frames.has(node.id) && identities.has(node.id) && buildClipFromGenerationNode(node, { fps })?.type === 'image')?.id
}

function clipOfNode(sourceId: string, node: GenerationCanvasNode, resultId: string | undefined, fps: number, audioOnly = false): TimelineClip {
  const clip = buildClipFromGenerationNode(node, { fps, resultId })
  if (clip) return clip
  const finished = node.result?.id
  throw finished
    ? new Unusable('source_not_ready', `${sourceId} is being regenerated or its last run failed`, `${node.id}:${finished}`, undefined, audioOnly)
    : audioOnly
      ? new Unusable('source_not_ready', `${sourceId} has no finished sound`, undefined, undefined, true)
      : new Unusable('source_not_ready', `${sourceId} has no finished picture, video or sound`, undefined, readyFirstFrameOf(node, fps))
}

async function sourceOf(sourceId: string, { fps, projectId, signal }: Host, audioOnly = false): Promise<Source> {
  const canvas = canvasSource(sourceId)
  const saved = clipSource({ sourceNodeId: sourceId })
  const assetId = saved?.kind === 'asset' ? saved.assetId : sourceId
  const assets = canvas ? [] : await projectMediaAssets(projectId, signal).catch(() => {
    signal.throwIfAborted()
    throw new Unusable('source_list_unreadable', `${sourceId} is not a shot on the canvas, and the asset library could not be read just now`)
  })
  const asset = assets.find((item) => item.id === assetId || item.relativePath === assetId)
  if (!canvas && !asset) throw new Unusable('source_not_found', `No shot or asset is called ${sourceId}`)
  const clip = canvas ? clipOfNode(sourceId, canvas.node, canvas.resultId, fps, audioOnly)
    : asset && buildClipFromAssetRef({ ...asset, id: asset.relativePath || asset.id, source: 'project', origin: { source: 'project', projectId, relativePath: asset.relativePath } }, { fps, startFrame: 0 })
  const measured = clip && await measureClip(clip, fps)
  if (!measured) throw new Unusable('source_unreadable', `The file of ${sourceId} cannot be opened`)
  return { clip: measured, node: canvas?.node }
}

/** 按起止帧截一段。图片没有长度，起止帧之差就是它停留多久。 */
function cut(sourceId: string, clip: TimelineClip, { sourceStartFrame: from = 0, sourceEndFrame }: Window): TimelineClip {
  const total = clip.frameCount
  const to = sourceEndFrame ?? (clip.type === 'image' ? from + total : total)
  if (clip.type !== 'image' && (to > total || from >= total)) throw new Unusable('source_window_out_of_range', `${sourceId} has ${total} frames`, total)
  if (to <= from) throw new Unusable('source_window_invalid', `sourceEndFrame ${to} is not after sourceStartFrame ${from}`)
  const length = to - from
  return clip.type === 'image' ? { ...clip, frameCount: length, endFrame: length } : { ...clip, offsetStartFrame: from, offsetEndFrame: total - to, endFrame: length }
}

function audioOf(sourceId: string, clip: TimelineClip): TimelineClip {
  if (clip.type !== 'audio') throw new Unusable('source_not_audio', `${sourceId} is ${clip.type}, not audio`)
  return clip
}

function placeSound(clip: TimelineClip, startFrame: number, id = `clip-${crypto.randomUUID()}`): ResolvedOperation {
  return {
    kind: 'place',
    layer: 0,
    startFrame,
    sequence: [{ clip: { ...clip, id } }],
  }
}

const replacedAudioClipId = (videoClipId: string) => `audio-for-${videoClipId}`

type PendingAudio = { kind: 'pending-audio'; clipId: string; sourceId: string; clip: TimelineClip }
type Pending = ResolvedOperation | PendingAudio | { kind: 'voiceovers'; placements: (ResolvedOperation | undefined)[] }

function replaceAudio(timeline: TimelineState, { clipId, sourceId, clip }: PendingAudio): ResolvedOperation[] {
  const target = findClip(timeline, clipId)?.clip
  if (!target) throw new Unusable('clip_not_found', `Clip not found: ${clipId}. ${listed(timeline.tracks.flatMap((track) => track.clips))}`)
  if (target.type !== 'video') throw new Unusable('replace_needs_video', `${clipId} is ${target.type}`)
  const length = target.endFrame - target.startFrame
  const total = clip.frameCount
  if (total < length) {
    throw new Unusable('replace_too_short', `${sourceId} has ${total} frames and ${clipId} needs ${length}: ${length - total} short`, clipId, { length, total, from: 0 })
  }
  // 旧计划允许调用方自定片段编号。编号只能定位，双方在同一次换声时写的关联才说明可换。
  const replacementId = target.audioPairClipId ?? replacedAudioClipId(clipId)
  const owned = findClip(timeline, replacementId)?.clip
  if (owned && (owned.type !== 'audio' || target.audioPairClipId !== owned.id || owned.audioPairClipId !== clipId
    || owned.startFrame !== target.startFrame || owned.endFrame !== target.endFrame)) {
    throw new Unusable('replace_audio_ambiguous', `${replacementId} is not a matching audio pair for ${clipId}`, [owned.id])
  }
  if (!owned && target.audio?.muted) {
    // 视频此前已静音且没有本工具留下的归属标记：若存在与该镜头起止帧完全对齐的独立音频，不按重叠误删，明确点名交由调用方确认改哪段。
    const exactSpanAudio = timeline.tracks
      .filter((track) => track.type === 'audio')
      .flatMap((track) => track.clips)
      .filter((other) => other.startFrame === target.startFrame && other.endFrame === target.endFrame)
    if (exactSpanAudio.length > 0) {
      throw new Unusable(
        'replace_audio_ambiguous',
        `${clipId} is already muted and unattributed audio overlaps its exact span (${target.startFrame}-${target.endFrame}): ${exactSpanAudio.map((c) => c.id).join(', ')}`,
        exactSpanAudio.map((c) => c.id),
      )
    }
  }
  const sound = { ...cut(sourceId, clip, { sourceStartFrame: 0, sourceEndFrame: length }), audioPairClipId: clipId }
  return [
    { kind: 'clip-audio', clipId, audio: { muted: true }, audioPairClipId: replacementId },
    owned ? { kind: 'replace', clipId: owned.id, clip: sound } : placeSound(sound, target.startFrame, replacementId),
  ]
}

export async function resolveTimelinePlan(operations: readonly InAppTimelineOperation[], host: Host): Promise<ResolvedTimelinePlan> {
  const diagnostics: TimelineDiagnostic[] = []
  const found = new Map<string, Promise<Source>>()
  const use = async <T>(sourceId: string, operationIndex: number, path: string, build: (source: Source) => T, audioOnly = false): Promise<T | undefined> => {
    try {
      const key = `${audioOnly ? 'audio:' : ''}${sourceId}`
      const source = found.get(key) ?? sourceOf(sourceId, host, audioOnly)
      found.set(key, source)
      return build(await source)
    } catch (error) {
      if (!(error instanceof Unusable)) throw error
      diagnostics.push({ code: error.code, severity: 'error', path: `operations.${operationIndex}.${path}`, message: error.message, operationIndex })
      return undefined
    }
  }
  const pending = await Promise.all(operations.map(async (operation, operationIndex): Promise<Pending | undefined> => {
    if (operation.kind === 'place-voiceovers') {
      const placements = await Promise.all(operation.items.map((item, index) => use(
        item.sourceId,
        operationIndex,
        `items.${index}.sourceId`,
        ({ clip }) => placeSound(cut(item.sourceId, audioOf(item.sourceId, clip), {}), item.startFrame),
        true,
      )))
      return { kind: 'voiceovers', placements }
    }
    if (operation.kind === 'replace-clip-audio') {
      const { clipId, sourceId } = operation
      return use(sourceId, operationIndex, 'sourceId', ({ clip }) => ({ kind: 'pending-audio' as const, clipId, sourceId, clip: audioOf(sourceId, clip) }), true)
    }
    if (operation.kind === 'replace') {
      const { kind, clipId, sourceId, sourceStartFrame } = operation
      const from = sourceStartFrame ?? findClip(host.timeline, clipId)?.clip.offsetStartFrame ?? 0
      if (sourceId === undefined) return { kind, clipId, sourceStartFrame: from }
      return use(sourceId, operationIndex, 'sourceId', ({ clip }) => ({ kind, clipId, clip: { ...clip, offsetStartFrame: from } }))
    }
    if (operation.kind !== 'place') return operation
    const { items, ...landing } = operation
    const sequence = await Promise.all(items.map((item, index) => use(item.sourceId, operationIndex, `items.${index}`, ({ clip, node }) => ({
      clip: { ...cut(item.sourceId, clip, item), id: item.clipId ?? `clip-${crypto.randomUUID()}` },
      ...(node ? { caption: storyboardCaption(node), transition: storyboardTransition(node) } : {}),
    }))))
    return { ...landing, sequence: sequence.flatMap((item) => item ?? []) }
  }))
  const resolved: ResolvedOperation[] = []
  const origins: Origin[] = []
  const emit = (operation: ResolvedOperation, origin: Origin) => {
    resolved.push(operation)
    origins.push(origin)
  }
  for (const [operationIndex, entry] of pending.entries()) {
    if (!entry) continue
    if (entry.kind === 'voiceovers') {
      entry.placements.forEach((placement, itemIndex) => {
        if (placement) emit(placement, { operationIndex, itemIndex })
      })
      continue
    }
    if (entry.kind !== 'pending-audio') {
      emit(entry, { operationIndex })
      continue
    }
    const prefix = editTimeline(host.timeline, resolved)
    if (!prefix.ok && prefix.steps.length < resolved.length) {
      if (diagnostics.length > 0) {
        const seen = new Set(diagnostics.map((d) => `${d.operationIndex}:${d.path}:${d.code}`))
        for (const d of prefix.diagnostics) {
          const mapped = remapOrigin(origins, d)
          const key = `${mapped.operationIndex}:${mapped.path}:${mapped.code}`
          if (!seen.has(key)) {
            seen.add(key)
            diagnostics.push(mapped)
          }
        }
      }
      break
    }
    try {
      for (const operation of replaceAudio(prefix.previewTimeline, entry)) emit(operation, { operationIndex })
    } catch (error) {
      if (!(error instanceof Unusable)) throw error
      const field = error.code === 'replace_too_short' ? 'sourceId' : 'clipId'
      diagnostics.push({ code: error.code, severity: 'error', path: `operations.${operationIndex}.${field}`, message: error.message, operationIndex })
    }
  }
  // 谁先查完不影响点名的先后。
  if (diagnostics.length > 0) return { ok: false, diagnostics: diagnostics.sort((left, right) => left.path.localeCompare(right.path, 'en', { numeric: true })) }
  return { ok: true, operations: resolved, origins }
}
