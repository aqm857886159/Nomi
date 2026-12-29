// 照一条片子拍自己的：对话里「参考图出好了」「刚拍好的那一镜」「片子好了」三张卡要的事实（纯函数，可裸测）。
// 全从画布和时间轴现读，不另记一份：他在画布上换了哪一版、把哪一镜划掉，卡跟着变。
import { shotLearnedFrom } from '../../../../electron/shared/canvas/remake'
import type { GenerationCanvasEdge, GenerationCanvasNode, GenerationNodeResult } from '../../generationCanvas/model/generationCanvasTypes'
import { listNodeResultVersions, resultIdentity } from '../../generationCanvas/model/nodeResultLifecycle'
import { isReferencePicture, selectRemadeShots, type RemadeShot } from '../../generationCanvas/nodes/shotTable/remadeShots'
import { splitSpokenLines } from '../../generationCanvas/nodes/shotTable/remadeText'
import { clipSourceNode, clipTake } from '../../timeline/clipSource'
import type { TimelineClip, TimelineState } from '../../timeline/timelineTypes'

type Nodes = readonly GenerationCanvasNode[]
type Edges = readonly GenerationCanvasEdge[]
type Tracks = Pick<TimelineState, 'tracks'>

/** 同一张画布上几张卡问的是同一条新片：画布没变就只算一次。 */
let lastFilm: { tableId: string; nodes: Nodes; edges: Edges; shots: readonly RemadeShot[] } | undefined
function filmOf(tableId: string, nodes: Nodes, edges: Edges): readonly RemadeShot[] {
  if (lastFilm?.tableId !== tableId || lastFilm.nodes !== nodes || lastFilm.edges !== edges) lastFilm = { tableId, nodes, edges, shots: selectRemadeShots(tableId, [], nodes, edges) }
  return lastFilm.shots
}

/** 画布上有哪几条照片子拍的新片。 */
let lastTables: { nodes: Nodes; tables: readonly string[] } | undefined
function filmTables(nodes: Nodes): readonly string[] {
  if (lastTables?.nodes !== nodes) lastTables = { nodes, tables: [...new Set(nodes.flatMap((node) => shotLearnedFrom(node.meta)?.tableNodeId ?? []))] }
  return lastTables.tables
}

type FilmPicture = Readonly<{ nodeId: string; name: string }>
/** `painted`：刚画好、要他认的；`given`：他自己给的，这条片子要画的都在这一回里时才一起摆。 */
export type FilmPictures = Readonly<{ painted: readonly FilmPicture[]; given: readonly FilmPicture[] }>

/** 这几张全是某条新片每一镜照着拍的参考图（人物、场景……），而且都出好了 → 放大给他认。夹着别的、或有一张没好，就没有。 */
export function selectFilmPictures(nodeIds: readonly string[], nodes: Nodes, edges: Edges): FilmPictures | null {
  const mine = nodeIds.map((nodeId) => nodes.find((node) => node.id === nodeId))
  if (!mine.length || !mine.every((node) => node?.status === 'success' && node.result?.type === 'image' && node.result.url)) return null
  for (const tableId of filmTables(nodes)) {
    const used = new Map(filmOf(tableId, nodes, edges).filter((shot) => !shot.dropped).flatMap((shot) => shot.references)
      .flatMap((reference) => (isReferencePicture(reference) && reference.sourceNodeId ? [[reference.sourceNodeId, reference] as const] : [])))
    if (!nodeIds.every((nodeId) => used.get(nodeId)?.given === false)) continue
    const all = [...used].map(([nodeId, reference]) => ({ nodeId, name: reference.name ?? '', given: reference.given }))
    const whole = all.every((picture) => picture.given || nodeIds.includes(picture.nodeId))
    return {
      painted: nodeIds.map((nodeId) => ({ nodeId, name: used.get(nodeId)!.name ?? '' })),
      given: whole ? all.filter((picture) => picture.given).map(({ nodeId, name }) => ({ nodeId, name })) : [],
    }
  }
  return null
}

const pictureClips = (timeline: Tracks): readonly TimelineClip[] =>
  timeline.tracks.filter((track) => track.type !== 'audio').flatMap((track) => track.clips).sort((left, right) => left.startFrame - right.startFrame)

/** 照片子拍的一镜刚拍好：结果是视频，能当场放给他看。 */
export function isFinishedTake(node: GenerationCanvasNode | undefined): node is GenerationCanvasNode & { result: GenerationNodeResult } {
  return Boolean(node && node.status === 'success' && node.result?.type === 'video' && node.result.url && shotLearnedFrom(node.meta))
}

export type TakeShot = Readonly<{ number: number; words: readonly string[]; look: string; underway: boolean; left: number }>

/** 这一镜在新片里是第几镜、说了什么；别的镜拍没拍起来、还剩几镜没拍。 */
export function selectTakeShot(nodeId: string, nodes: Nodes, edges: Edges): TakeShot | null {
  const learned = shotLearnedFrom(nodes.find((node) => node.id === nodeId)?.meta)
  if (!learned) return null
  const film = filmOf(learned.tableNodeId, nodes, edges)
  const shot = film.find((candidate) => candidate.node.id === nodeId)
  if (!shot) return null
  const { lines, look } = splitSpokenLines(shot.text, shot.cast)
  const others = film.filter((other) => other !== shot && !other.dropped)
  return { number: shot.number, words: lines.map((line) => line.words), look, underway: others.some((other) => !other.unshot), left: others.filter((other) => other.unshot).length }
}

/** 拍这一条那会儿节点上选的型号、清晰度、秒数（请求里原样带着）：他后来改了节点，旧的那条照旧说旧的。 */
export function nodeWhenTaken(node: GenerationCanvasNode, take: GenerationNodeResult): GenerationCanvasNode {
  const sent = take.provenance?.params?.extras
  return sent && typeof sent === 'object' && !Array.isArray(sent) ? { ...node, meta: sent as Record<string, unknown> } : node
}

export type TakeChoice = Readonly<{ now: GenerationNodeResult; before?: GenerationNodeResult; inFilm: boolean }>

/**
 * 要不要他挑。片子里用着别的一条 = 新的还没换进去，左边放片子里那条；还没进片子、又重拍过 = 左边放上一条。
 * 换进去了、挑了旧的、只拍过一条，都没有 `before`，只放现在这一条。
 */
export function takeChoice(node: GenerationCanvasNode & { result: GenerationNodeResult }, timeline: Tracks): TakeChoice {
  const now = node.result
  const clip = pictureClips(timeline).find((candidate) => clipSourceNode(candidate, [node]))
  if (clip) {
    const used = clipTake(clip, node)
    return { now, inFilm: true, ...(used && resultIdentity(used) !== resultIdentity(now) ? { before: used } : {}) }
  }
  const [newest, previous] = listNodeResultVersions(node)
  return { now, inFilm: false, ...(newest && previous && resultIdentity(newest) === resultIdentity(now) ? { before: previous } : {}) }
}

export type FinishedFilm = Readonly<{ shots: number; nodeId: string; cover: GenerationNodeResult }>

/** 哪条新片剪好了：没划掉的每一镜都在时间轴上。差一镜就不算好。 */
export function selectFinishedFilm(nodes: Nodes, edges: Edges, timeline: Tracks): FinishedFilm | null {
  const clips = pictureClips(timeline)
  if (!clips.length) return null
  const cut = clips.flatMap((clip) => clipSourceNode(clip, nodes) ?? [])
  const cutIds = new Set(cut.map((node) => node.id))
  for (const tableId of new Set(cut.flatMap((node) => shotLearnedFrom(node.meta)?.tableNodeId ?? []))) {
    const film = filmOf(tableId, nodes, edges).filter((shot) => !shot.dropped)
    if (!film.every((shot) => cutIds.has(shot.node.id))) continue
    const mine = new Set(film.map((shot) => shot.node.id))
    const first = clips.find((clip) => mine.has(clip.sourceNodeId ?? ''))
    const node = first && clipSourceNode(first, nodes)
    const cover = first && node && (clipTake(first, node) ?? node.result)
    if (cover) return { shots: film.length, nodeId: node.id, cover }
  }
  return null
}
