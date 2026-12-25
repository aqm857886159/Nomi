import { resolveShotIdentities } from '../../../../electron/shared/canvas/shotNumbering'
import { refusalText, type ModelTimelineOperation, type RefusalCode, type RefusalFacts } from '../../../../electron/shared/timeline/timelineOperations'
import { storyboardCaption, storyboardTransition } from '../../adoption/adoptStoryboardBatch'
import { buildClipFromGenerationNode } from '../../generationCanvas/model/buildClipFromGenerationNode'
import type { GenerationCanvasNode } from '../../generationCanvas/model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { measureClip } from '../buildGenerationNodeTimelineClip'
import { buildClipFromAssetRef } from '../buildClipFromAssetRef'
import { clipSource } from '../clipSource'
import type { TimelineDiagnostic } from '../kernel/timelineInspect'
import type { PlaceInOrder, TimelineOperation } from '../kernel/timelineKernel'
import type { TimelineClip } from '../timelineTypes'
import { canvasSource, projectMediaAssets } from './mediaToolCall'

// 模型写的是「放哪个镜头、哪份素材」，内核只收备好的片段。两者之间只有这一步：查来源、真去打开文件量长度、按起止帧截好。
// 一处查不到就整批不动，并把查不到的一次全点出来。

type Host = { fps: number; projectId: string; signal: AbortSignal }
type Source = { clip: TimelineClip; node?: GenerationCanvasNode }
type Window = { sourceStartFrame?: number; sourceEndFrame?: number }
/** 模型写的操作，来源已经换成备好的片段。其余操作原样。 */
export type ResolvedOperation = Exclude<ModelTimelineOperation, { kind: 'place' | 'replace' }> | ({ kind: 'place' } & PlaceInOrder) | Extract<TimelineOperation, { kind: 'replace' }>
export type ResolvedTimelinePlan = { ok: true; operations: ResolvedOperation[] } | { ok: false; diagnostics: TimelineDiagnostic[] }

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

function clipOfNode(sourceId: string, node: GenerationCanvasNode, resultId: string | undefined, fps: number): TimelineClip {
  const clip = buildClipFromGenerationNode(node, { fps, resultId })
  if (clip) return clip
  const finished = node.result?.id
  throw finished
    ? new Unusable('source_not_ready', `${sourceId} is being regenerated or its last run failed`, `${node.id}:${finished}`)
    : new Unusable('source_not_ready', `${sourceId} has no finished picture, video or sound`, undefined, readyFirstFrameOf(node, fps))
}

async function sourceOf(sourceId: string, { fps, projectId, signal }: Host): Promise<Source> {
  const canvas = canvasSource(sourceId)
  const saved = clipSource({ sourceNodeId: sourceId })
  const assetId = saved?.kind === 'asset' ? saved.assetId : sourceId
  const assets = canvas ? [] : await projectMediaAssets(projectId, signal).catch(() => {
    signal.throwIfAborted()
    throw new Unusable('source_list_unreadable', `${sourceId} is not a shot on the canvas, and the asset library could not be read just now`)
  })
  const asset = assets.find((item) => item.id === assetId || item.relativePath === assetId)
  if (!canvas && !asset) throw new Unusable('source_not_found', `No shot or asset is called ${sourceId}`)
  const clip = canvas ? clipOfNode(sourceId, canvas.node, canvas.resultId, fps)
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

export async function resolveTimelinePlan(operations: readonly ModelTimelineOperation[], host: Host): Promise<ResolvedTimelinePlan> {
  const diagnostics: TimelineDiagnostic[] = []
  const found = new Map<string, Promise<Source>>()
  const use = async <T>(sourceId: string, operationIndex: number, path: string, build: (source: Source) => T): Promise<T | undefined> => {
    try {
      const source = found.get(sourceId) ?? sourceOf(sourceId, host)
      found.set(sourceId, source)
      return build(await source)
    } catch (error) {
      if (!(error instanceof Unusable)) throw error
      diagnostics.push({ code: error.code, severity: 'error', path: `operations.${operationIndex}.${path}`, message: error.message, operationIndex })
      return undefined
    }
  }
  const resolved = await Promise.all(operations.map(async (operation, operationIndex): Promise<ResolvedOperation | undefined> => {
    if (operation.kind === 'replace') {
      const { kind, clipId, sourceId, sourceStartFrame = 0 } = operation
      if (sourceId === undefined) return { kind, clipId, sourceStartFrame }
      return use(sourceId, operationIndex, 'sourceId', ({ clip }) => ({ kind, clipId, clip: { ...clip, offsetStartFrame: sourceStartFrame } }))
    }
    if (operation.kind !== 'place') return operation
    const { items, ...landing } = operation
    const sequence = await Promise.all(items.map((item, index) => use(item.sourceId, operationIndex, `items.${index}`, ({ clip, node }) => ({
      clip: { ...cut(item.sourceId, clip, item), id: item.clipId ?? `clip-${crypto.randomUUID()}` },
      ...(node ? { caption: storyboardCaption(node), transition: storyboardTransition(node) } : {}),
    }))))
    return { ...landing, sequence: sequence.flatMap((item) => item ?? []) }
  }))
  // 谁先查完不影响点名的先后。
  if (diagnostics.length > 0) return { ok: false, diagnostics: diagnostics.sort((left, right) => left.path.localeCompare(right.path, 'en', { numeric: true })) }
  return { ok: true, operations: resolved.flatMap((operation) => operation ?? []) }
}
