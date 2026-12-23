import type { ModelTimelineOperation } from '../../../../electron/shared/timeline/timelineOperations'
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
import { projectMediaAssets } from './mediaToolCall'

// 模型写的是「放哪个镜头、哪份素材」，内核只收备好的片段。两者之间只有这一步：查来源、真去打开文件量长度、按起止帧截好。
// 一处查不到就整批不动，并把查不到的一次全点出来。

type Host = { fps: number; projectId: string; signal: AbortSignal }
type Source = { clip: TimelineClip; node?: GenerationCanvasNode }
type Window = { sourceStartFrame?: number; sourceEndFrame?: number }
/** 模型写的操作，来源已经换成备好的片段。其余操作原样。 */
export type ResolvedOperation = Exclude<ModelTimelineOperation, { kind: 'place' | 'replace' }> | ({ kind: 'place' } & PlaceInOrder) | Extract<TimelineOperation, { kind: 'replace' }>
export type ResolvedTimelinePlan = { ok: true; operations: ResolvedOperation[] } | { ok: false; diagnostics: TimelineDiagnostic[] }

/** 说得出原因和下一步的「用不了」。 */
class Unusable extends Error {
  constructor(readonly code: string, message: string) { super(message) }
}

const versionsOf = (node: GenerationCanvasNode) => [...(node.result ? [node.result] : []), ...(node.history ?? [])]

/** 认画布给的三种写法：镜头编号、版本编号、`镜头:版本`。 */
function canvasSource(sourceId: string): { node: GenerationCanvasNode; resultId?: string } | undefined {
  const { nodes } = useGenerationCanvasStore.getState()
  const node = nodes.find((item) => item.id === sourceId)
  if (node) return { node }
  for (const item of nodes) {
    const version = versionsOf(item).find(({ id }) => id && (id === sourceId || `${item.id}:${id}` === sourceId))
    if (version) return { node: item, resultId: version.id }
  }
  return undefined
}

function clipOfNode(sourceId: string, node: GenerationCanvasNode, resultId: string | undefined, fps: number): TimelineClip {
  const clip = buildClipFromGenerationNode(node, { fps, resultId })
  if (clip) return clip
  const finished = node.result?.id
  throw new Unusable('source_not_ready', finished
    ? `${sourceId} is being regenerated or its last run failed. Next: write ${node.id}:${finished} to use its last finished version`
    : `${sourceId} has no finished picture, video or sound. Next: generate it first, or leave it out and place the rest`)
}

async function sourceOf(sourceId: string, { fps, projectId, signal }: Host): Promise<Source> {
  const canvas = canvasSource(sourceId)
  const saved = clipSource({ sourceNodeId: sourceId })
  const assetId = saved?.kind === 'asset' ? saved.assetId : sourceId
  const assets = canvas ? [] : await projectMediaAssets(projectId, signal).catch(() => {
    signal.throwIfAborted()
    throw new Unusable('source_unreadable', `${sourceId} is not a shot on the canvas, and the asset library could not be read just now. Next: send the same edit once more`)
  })
  const asset = assets.find((item) => item.id === assetId || item.relativePath === assetId)
  if (!canvas && !asset) throw new Unusable('source_not_found', `No shot or asset is called ${sourceId}. Next: copy a shot id or resultIds entry from look_at_canvas, or an asset id from look_at_media`)
  const clip = canvas ? clipOfNode(sourceId, canvas.node, canvas.resultId, fps)
    : asset && buildClipFromAssetRef({ ...asset, id: asset.relativePath || asset.id, source: 'project', origin: { source: 'project', projectId, relativePath: asset.relativePath } }, { fps, startFrame: 0 })
  const measured = clip && await measureClip(clip, fps)
  if (!measured) throw new Unusable('source_unreadable', `The file of ${sourceId} cannot be opened. Next: use another version or source, or leave it out and place the rest`)
  return { clip: measured, node: canvas?.node }
}

/** 按起止帧截一段。图片没有长度，起止帧之差就是它停留多久。 */
function cut(sourceId: string, clip: TimelineClip, { sourceStartFrame: from = 0, sourceEndFrame }: Window): TimelineClip {
  const total = clip.frameCount
  const to = sourceEndFrame ?? (clip.type === 'image' ? from + total : total)
  if (clip.type !== 'image' && (to > total || from >= total)) throw new Unusable('source_window_out_of_range', `${sourceId} has ${total} frames. Next: keep sourceStartFrame below ${total} and sourceEndFrame at most ${total}`)
  if (to <= from) throw new Unusable('source_window_invalid', `sourceEndFrame ${to} is not after sourceStartFrame ${from}. Next: write a later sourceEndFrame`)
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
