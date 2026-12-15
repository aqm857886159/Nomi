// 「这个节点是哪一种视觉锚」——唯一一份判定，主进程（冻结门、建节点打标）与渲染层（定妆钮、依赖分波）都 import 它。
//
// 为什么有它：锚的种类（角色 / 场景 / 道具）落到画布后，道具没有自己的节点种类（直接用 'prop' 当 kind 会让
// 画布 registry 查不到定义而崩），只能是一个通用图片节点。以前判定只看 `kind ∈ character/scene/prop`，所以道具
// 图节点永远不算视觉锚、不过定妆门：锚出图扣了钱，引用它的视频却照样先发（2026-12 复盘）。
// 现在道具靠 `meta.anchorKind === 'prop'` 认出；文稿落的道具图节点（带 referenceSheet、不带 anchorKind）
// 仍不算视觉锚，老项目批量行为逐字节不变。
//
// 纯净：零 import，可在纯 Node 单测里跑。

import type { PlanAnchorKind } from './storyboard/storyboardPlan'

/** 道具图节点上标明「这是道具锚」的 meta 键（视觉锚判定与落地建节点共用这一个名字）。 */
export const ANCHOR_KIND_META_KEY = 'anchorKind' as const

export type VisualAnchorKind = 'character' | 'scene' | 'prop'

/** 会落成参考卡的锚种类全集——全仓只在这里写一份（style 恒文本语义，不在内）。 */
export const VISUAL_ANCHOR_KINDS: ReadonlySet<string> = new Set<VisualAnchorKind>(['character', 'scene', 'prop'])

/**
 * 计划 / 草稿层（还没有节点）的判定：「这把锚会生成参考图卡」。carrier 为 'text' 的锚不落图；缺省按视觉算
 * （计划 schema 默认 carrier:'visual'）。与下面的节点层 `visualAnchorKindOf` 是同一个概念的两层——
 * 计划层的道具算（它落地时被打上 meta.anchorKind），节点层只认带 anchorKind 的道具图，文稿落的道具图不带，所以不算。
 */
export function visualAnchorKindOfPlan(anchor: { kind?: string; carrier?: string } | undefined | null): VisualAnchorKind | null {
  if (!anchor || anchor.carrier === 'text') return null
  if (anchor.carrier !== undefined && anchor.carrier !== 'visual') return null
  return anchor.kind !== undefined && VISUAL_ANCHOR_KINDS.has(anchor.kind) ? anchor.kind as VisualAnchorKind : null
}

type VisualAnchorNodeLike = {
  kind?: string
  meta?: Record<string, unknown> | null
}

/** 视觉锚的种类；不是视觉锚（普通节点、文本锚）返回 null。 */
export function visualAnchorKindOf(node: VisualAnchorNodeLike | undefined | null): VisualAnchorKind | null {
  const kind = node?.kind
  if (kind === 'character' || kind === 'scene') return kind
  const meta = node?.meta
  if (kind === 'image' && meta && typeof meta === 'object' && !Array.isArray(meta) && meta[ANCHOR_KIND_META_KEY] === 'prop') return 'prop'
  return null
}

/**
 * 锚种类 → 画布节点种类。角色/场景有专用卡；道具无专用节点种类 → 用 image（通用参考图节点），
 * 由 `meta.anchorKind:'prop'` 把它认回道具。文本锚（style）不落图，不走到这。
 */
export function anchorKindToNodeKind(kind: PlanAnchorKind): 'character' | 'scene' | 'image' {
  if (kind === 'character') return 'character'
  if (kind === 'scene') return 'scene'
  return 'image'
}

/**
 * 起草准入读一次：把模型写的 `storyboard.anchorIds` 解析成「同计划里真有、且是视觉锚」的锚 shotId（去重、保序）。
 * 找不到的 id、文本锚、自己引用自己都在这里丢掉——后面落地只认这份解析结果，不再各自重算。
 */
export function resolveAnchorIds(requested: unknown, shotId: string, planShots: ReadonlyArray<{ readonly shotId: string; readonly role?: string; readonly anchorKind?: string }>): string[] {
  if (!Array.isArray(requested)) return [];
  const visual = new Set(planShots.filter((item) => item.role === "anchor" && item.anchorKind !== undefined).map((item) => item.shotId));
  return [...new Set(requested.filter((id): id is string => typeof id === "string" && id !== shotId && visual.has(id)))];
}
