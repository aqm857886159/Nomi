import type { AgentContextHandle } from '../../../../electron/shared/agentContextSnapshot'
import { pointedHandle, type PointedFacts } from '../../../../electron/shared/pointedContext'
import type { Thing } from '../../../../electron/shared/thingLink'
import i18n from '../../../i18n'
import { nodeDisplayName, resolveDisplayShotLabel, storyboardLabelSource, timelineClipName } from '../../generation/list/storyboardLabels'
import { selectFrameOwner } from '../../generation/list/useDisplayShotLabel'
import type { GenerationNodeResult } from '../../generationCanvas/model/generationCanvasTypes'
import { listNodeResultVersions, resultIdentity } from '../../generationCanvas/model/nodeResultLifecycle'
import { canvasVideoPosterOf } from '../../generationCanvas/nodes/canvasImageSource'
import type { GenerationCanvasState } from '../../generationCanvas/store/canvasStoreTypes'
import { clipSourceNode } from '../../timeline/clipSource'
import { fullClipName } from '../../timeline/timelineClipFace'
import type { TimelineClip, TimelineState } from '../../timeline/timelineTypes'
import type { StoryboardDesign } from '../../workbenchTypes'
import { thingsIn } from '../pointer/pointedThings'

type Scene = Readonly<{
  canvas: Pick<GenerationCanvasState, 'nodes' | 'edges' | 'persistRevision'>
  designs: Readonly<Record<string, readonly StoryboardDesign[]>>
  timeline: TimelineState
  timelineRevision: () => string
}>

/** 内嵌的图不带着走（会话文件里不存图），也就没有画面可附。 */
const picture = (url: string | null | undefined, at?: number): Pick<PointedFacts, 'picture'> =>
  (url && !url.startsWith('data:') ? { picture: { url, ...(at ? { at } : {}) } } : {})

/** 他看见的是哪张：图是原图；视频是封面那一格，没有封面就是第一帧。 */
const shown = (result: GenerationNodeResult): Pick<PointedFacts, 'picture'> =>
  picture(result.type === 'image' ? result.url : result.type === 'video' ? canvasVideoPosterOf(result) ?? result.url : null)

function cardFacts({ canvas, designs }: Scene, thing: Extract<Thing, { nodeId: string }>): PointedFacts | null {
  const node = canvas.nodes.find((candidate) => candidate.id === thing.nodeId)
  if (!node) return null
  const label = resolveDisplayShotLabel(node, storyboardLabelSource(designs), selectFrameOwner(canvas, node))
  const name = fullClipName(nodeDisplayName(node.title, label, i18n.t))
  const now = node.result ? resultIdentity(node.result) : undefined
  const take = thing.take ?? now
  const version = take ? listNodeResultVersions(node).find((entry) => resultIdentity(entry) === take) : undefined
  // 圈的那一版删了：圈的那一块也就没了。
  if (thing.kind === 'area' && !version) return null
  return { name, ...(version ? { resultId: take, versionNo: version.versionNo, ...(take === now ? {} : { older: true as const }), ...shown(version) } : {}) }
}

function clipFacts({ canvas, designs, timeline }: Scene, clipId: string): PointedFacts | null {
  const clip: TimelineClip | undefined = timeline.tracks.flatMap((track) => track.clips).find((candidate) => candidate.id === clipId)
  if (!clip) return null
  const fps = timeline.fps || 30
  const node = clipSourceNode(clip, canvas.nodes)
  return {
    name: fullClipName(timelineClipName(clip, node, storyboardLabelSource(designs), i18n.t, selectFrameOwner(canvas, node))),
    seconds: [clip.startFrame / fps, clip.endFrame / fps],
    ...(node ? { fromNodeId: node.id } : {}),
    ...(clip.type === 'image' ? picture(clip.url) : clip.type === 'video' ? picture(clip.url, clip.offsetStartFrame / fps) : {}),
  }
}

/** 这句话里指着的几样，发出去那一刻各是什么。已经不在了的不带，主进程照实说它没了。 */
export function pointedReferenceContext(prompt: string, scene: Scene): AgentContextHandle[] {
  return thingsIn(prompt).flatMap((entry) => {
    const { thing } = entry
    if (thing.kind === 'time') return []
    const facts = thing.kind === 'clip' ? clipFacts(scene, thing.clipId) : cardFacts(scene, thing)
    const revision = thing.kind === 'clip' ? scene.timelineRevision() : String(scene.canvas.persistRevision)
    const handle = facts && pointedHandle(entry, facts, revision)
    return handle ? [handle] : []
  })
}
