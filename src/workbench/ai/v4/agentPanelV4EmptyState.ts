// Agent 面板 v4 · 对话还空着时说什么、以及「下一步是什么」（纯换算，不碰 React；长相在 AgentPanelV4Empty.tsx 和 AgentPanelV4NextStep.tsx）。
//
// 开场：项目里还没有镜头 → 给三条短片，挑一条，把那句话换成自己的。
// 下一步：整个产品只有这一处判断（输入框上的卡、分镜页右上那颗钮都问它），一次只给一步。
// 凡是要模型做的话都各自写明靠哪个已注册能力，`agentPanelV4EmptyState.test.ts` 逐条对着能力表和模型手里的工具查，能力改名 / 下架当场红。
import type { TranslationKey } from '../../../i18n/translationKey'
import { deriveShotRowExec } from '../../creation/storyboard/exec/storyboardRowStatus'
import { resolveDisplayShotLabel, storyboardLabelSource } from '../../generation/list/storyboardLabels'
import { isEmptyStoryboardPlan } from '../../generationCanvas/agent/storyboardPlan'
import { planStoryboardTimeline } from '../../generationCanvas/agent/storyboardTimelinePlan'
import { generationNodeDefaultTitles } from '../../generationCanvas/model/generationNodeKinds'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../../generationCanvas/model/generationCanvasTypes'
import { canvasImageSourceOf, canvasVideoPosterOf, type CanvasImageSource } from '../../generationCanvas/nodes/canvasImageSource'
import { timelineEnd } from '../../timeline/timelineMath'
import type { TimelineState } from '../../timeline/timelineTypes'
import type { StoryboardDesign } from '../../workbenchTypes'
import adFilm from './assets/first-ad.mp4'
import adStill from './assets/first-ad.webp'
import dramaFilm from './assets/first-drama.mp4'
import dramaStill from './assets/first-drama.webp'
import toonFilm from './assets/first-toon.mp4'
import toonStill from './assets/first-toon.webp'

/** 三条短片都是我们自己拍的。`line` 里「⟦」「⟧」夹住的是可以换成他自己的词，第一个是最该换的那个。 */
export const FIRST_FILMS = [
  { id: 'ad', film: adFilm, still: adStill, needs: 'canvas.write', name: 'agentPanelV4.firstFilmAd', line: 'agentPanelV4.firstFilmAdLine' },
  { id: 'drama', film: dramaFilm, still: dramaStill, needs: 'canvas.write', name: 'agentPanelV4.firstFilmDrama', line: 'agentPanelV4.firstFilmDramaLine' },
  { id: 'toon', film: toonFilm, still: toonStill, needs: 'canvas.write', name: 'agentPanelV4.firstFilmToon', line: 'agentPanelV4.firstFilmToonLine' },
] as const satisfies readonly { id: string; film: string; still: string; needs: string; name: TranslationKey; line: TranslationKey }[]

export type FilmLinePart = Readonly<{ text: string; swap: boolean }>

/** 「给⟦牙膏⟧拍一条…」→ 一段一段的字，能换的那几段标出来。 */
export function filmLineParts(line: string): readonly FilmLinePart[] {
  return line.split(/(⟦[^⟧]+⟧)/).filter(Boolean)
    .map((piece) => (piece.startsWith('⟦') ? { text: piece.slice(1, -1), swap: true } : { text: piece, swap: false }))
}

export type ShotCell = Readonly<{
  /** 画布上那个节点；分镜里写了、还没放上画布的没有。 */
  nodeId?: string
  /** 画布上写着的那个镜号；认不出号的没有。 */
  number?: number
  image: CanvasImageSource | null
  /** 拍好了：分镜里的镜头问分镜表那一份（storyboardRowStatus）；没进分镜的卡看它自己出没出结果（只有首帧图的视频卡不算）。 */
  done: boolean
  placed: boolean
}>

export type ProjectGlance = Readonly<{
  /** 项目里不止一份分镜时，数的是哪一份。 */
  storyboard?: string
  /** 数的是哪一份分镜；剪成一条要按它排、取它的画幅。 */
  designId?: string
  shots: readonly ShotCell[]
  clips: number
  seconds: number
}>

function isBlankCard(node: GenerationCanvasNode): boolean {
  const title = node.title?.trim()
  return (!title || generationNodeDefaultTitles().has(title)) && !node.prompt?.trim()
    && !node.result && !node.history?.length
}

/** 这个项目拍到哪了。镜头谁好了、按什么顺序，和时间轴「按顺序排好」同一份规则；镜号和画布角标同一份。 */
export function projectGlance(
  { nodes, edges }: { nodes: readonly GenerationCanvasNode[]; edges: readonly GenerationCanvasEdge[] },
  designs: Readonly<Record<string, readonly StoryboardDesign[]>>,
  activeStoryboardId: string | null,
  timeline: TimelineState,
): ProjectGlance {
  const source = storyboardLabelSource(designs)
  // 新项目自带的那两行空分镜是留给他写的地方，还不是镜头，也不算「开着的那份」。
  const written = new Set(Object.values(designs).flat().filter(({ plan }) => !isEmptyStoryboardPlan(plan)).map(({ id }) => id))
  const storyboards = source.filter(({ designId, shots }) => written.has(designId) && shots.length > 0)
  // 全空的项目仍展示入门引导。已有内容时，只忽略未接入制作的空白图片卡。
  const connected = new Set(edges.flatMap(edge => [edge.source, edge.target]))
  const candidates = !storyboards.length && !edges.length && nodes.every(isBlankCard)
    ? []
    : nodes.filter(node => node.kind !== 'image' || node.meta?.storyboardDesignId || connected.has(node.id) || !isBlankCard(node))
  const byId = new Map(candidates.map(node => [node.id, node]))
  const opened = activeStoryboardId && written.has(activeStoryboardId) ? activeStoryboardId : undefined
  // 有好几份分镜、又没开着哪一份：数最后放上画布的那份。
  const latest = [...candidates].reverse().find((node) => typeof node.meta?.storyboardDesignId === 'string')?.meta?.storyboardDesignId
  const open = planStoryboardTimeline(candidates, edges, source, { storyboardDesignId: opened })
  const plan = open.scopeError ? planStoryboardTimeline(candidates, edges, source, { storyboardDesignId: String(latest) }) : open
  const onTimeline = new Set(timeline.tracks.flatMap((track) => track.clips.map((clip) => clip.sourceNodeId)))

  const cells = [
    ...plan.units.map(({ nodeId, role }) => ({ nodeId, done: role !== 'placeholder' })),
    ...plan.skipped.map(({ nodeId }) => ({ nodeId, done: false })),
  ].map(({ nodeId, done }) => {
    const node = byId.get(nodeId)
    return {
      nodeId,
      number: resolveDisplayShotLabel(node, source)?.number,
      image: canvasImageSourceOf(node?.result) ?? canvasVideoPosterOf(node?.result),
      done,
      placed: onTimeline.has(nodeId),
    }
  })
  const design = storyboards.find((candidate) => candidate.designId === plan.storyboardDesignId)
  // 分镜里的镜头拍没拍完，和分镜表同一份回答：一整版改成视频，原来那些图就不算了。
  const counted = Object.values(designs).flat().find(({ id }) => id === design?.designId)
  const rows = new Map(counted?.plan.shots.map((shot) => [shot.index, deriveShotRowExec({ plan: counted.plan, shot, designId: counted.id, nodes, mode: null })]))
  const planned = (design?.shots ?? []).map(({ index }) => ({ number: index, image: null, done: false, placed: false }))
  // 同一镜出过好几版只算一镜，拍好的那版说了算；分镜里写了、还没放上画布的也算还差。
  const shots = new Map<number | string, ShotCell>()
  for (const [position, drawn] of [...cells, ...planned].entries()) {
    const row = drawn.number === undefined ? undefined : rows.get(drawn.number)
    const done = row ? row.status === 'done' || row.status === 'locked' : drawn.done
    // 拍好的那一镜，画和「上没上时间轴」都取分镜表认的那张卡。
    const owner = done ? row?.node : null
    const cell = owner
      ? { ...drawn, done, image: canvasImageSourceOf(owner.result) ?? canvasVideoPosterOf(owner.result), placed: onTimeline.has(owner.id) }
      : { ...drawn, done }
    const key = cell.number ?? `unnumbered-${position}`
    const known = shots.get(key)
    if (!known || (cell.done && !known.done)) shots.set(key, cell)
  }
  return {
    ...(design && storyboards.length > 1 ? { storyboard: design.title } : {}),
    ...(plan.storyboardDesignId ? { designId: plan.storyboardDesignId } : {}),
    shots: [...shots.values()].sort((one, other) => (one.number ?? Infinity) - (other.number ?? Infinity)),
    clips: timeline.tracks.filter((track) => track.type === 'visual').reduce((count, track) => count + track.clips.length, 0),
    seconds: Math.round(timelineEnd(timeline) / timeline.fps),
  }
}

/** 点了就发给模型的那几句。`say` 是卡上的字，`ask` 是发出去的话。 */
export const NEXT_STEPS = {
  write: { needs: 'document.write', say: 'agentPanelV4.nextWrite', ask: 'agentPanelV4.nextWriteAsk' },
  finish: { needs: 'canvas.write', say: 'agentPanelV4.nextFinish', ask: 'agentPanelV4.nextFinishAsk' },
  // 「直接生成」档下发出去就开跑，字说的是拍，不是配。
  shootAll: { needs: 'canvas.write', say: 'agentPanelV4.nextShootAll', ask: 'agentPanelV4.nextShootAsk' },
  shootRest: { needs: 'canvas.write', say: 'agentPanelV4.nextShootRest', ask: 'agentPanelV4.nextShootAsk' },
  flow: { needs: 'canvas.read', say: 'agentPanelV4.nextFlow', ask: 'agentPanelV4.nextFlowAsk' },
} as const satisfies Record<string, { needs: string; say: TranslationKey; ask: TranslationKey }>

export type NextStep = 'write' | 'split' | 'finish' | 'cut' | 'watch'

/**
 * 现在该做哪一步。还没有镜头：写了稿就拆镜头，只放了图就写稿。有镜头：差的先配好，拍完没排上就剪成一条，排上了就看片。
 * 「看看接得上吗」是剪底下那行灰字，不单独算一步；导出在预览页右上，卡上不再放。
 */
export function nextStep(shots: readonly ShotCell[], materials: Readonly<{ images: number; script: boolean }>): NextStep | null {
  if (shots.length === 0) return materials.script ? 'split' : materials.images > 0 ? 'write' : null
  if (shots.some((shot) => !shot.done)) return 'finish'
  return shots.every((shot) => shot.placed) ? 'watch' : 'cut'
}
