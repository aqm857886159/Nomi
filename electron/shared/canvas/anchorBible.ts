// 角色圣经 · 锚 meta 的键名 + 冻结 / 身份判据。渲染层与主进程读的是这同一份。
//
// 为什么存在这份表：static/dynamic 特征 + frozen 状态落进 `node.meta`（`Record<string,unknown>` 且持久化
// 是 `z.array(z.unknown())` passthrough，`projectRecordSchema.ts` —— 自动落盘、零 schema 改动）。GUI 与
// headless 两侧都读写同一份 `node.meta`，故键名必须**只有一份定义**，否则会出「GUI 写 staticFeatures、
// headless 读 static_features」的漂移。
//
// 纯净：只 import 同样纯净的 shared 视觉锚判定（可在纯 Node 单测）。

import { ANCHOR_KIND_META_KEY, visualAnchorKindOf } from '../visualAnchorKind'

/** 锚 meta 的语义键名（单一真相源）。GUI 落画布写这些键、headless/production 冻结门读这些键。 */
export const ANCHOR_META_KEYS = {
  /** 已有：这是一张参考卡（角色/场景/道具）。 */
  referenceSheet: 'referenceSheet',
  /** 身份 DNA（脸型/发色/骨相/标志物）——身份轴对照的基准；跨镜必须一致。 */
  staticFeatures: 'staticFeatures',
  /** 服装/配饰/状态（允许跨镜变，不进身份匹配）。 */
  dynamicFeatures: 'dynamicFeatures',
  /** 冻结状态（对象：时间戳 + 谁冻的，story-order 无关）。未冻结 = 键缺失。 */
  frozen: 'frozen',
  /** 道具图节点的种类标记（`visualAnchorKindOf` 据它把通用图片节点认回道具）。 */
  anchorKind: ANCHOR_KIND_META_KEY,
} as const

/** 冻结记录形态：定妆写它、判据读它。by 目前只有用户视觉确认一种。 */
export type AnchorFrozenMark = {
  /** 定妆时刻（epoch ms）。 */
  at: number
  /** 谁定的妆：只有用户视觉确认（不吃 spend/plan 会话信任的自动放行）。 */
  by: 'user'
}

/** 锚节点的最小读取形状（GUI/headless 两侧的节点都满足：kind + 可选 meta map）。 */
export type AnchorNodeLike = {
  kind?: string
  meta?: Record<string, unknown> | null
}

function metaOf(node: AnchorNodeLike | undefined | null): Record<string, unknown> | undefined {
  const meta = node?.meta
  return meta && typeof meta === 'object' && !Array.isArray(meta) ? (meta as Record<string, unknown>) : undefined
}

/** 是否是「需要冻结的视觉锚」：meta.referenceSheet===true 且 `visualAnchorKindOf` 认得出（角色 / 场景 / 道具图）。 */
export function isVisualAnchorNode(node: AnchorNodeLike | undefined | null): boolean {
  const meta = metaOf(node)
  if (!meta || meta[ANCHOR_META_KEYS.referenceSheet] !== true) return false
  return visualAnchorKindOf(node) !== null
}

/** 冻结判据（单一真相源）：meta.frozen 是带正整数时间戳的对象即为已冻结；缺失/畸形 = 未冻结。 */
export function isAnchorFrozen(node: AnchorNodeLike | undefined | null): boolean {
  const meta = metaOf(node)
  const mark = meta?.[ANCHOR_META_KEYS.frozen]
  if (!mark || typeof mark !== 'object' || Array.isArray(mark)) return false
  const at = (mark as Record<string, unknown>).at
  return typeof at === 'number' && Number.isFinite(at) && at > 0
}

/** 身份轴对照基准：优先用 meta.staticFeatures（身份 DNA，比整串 prompt 更准），退化到 prompt。 */
export function anchorStaticFeatures(
  node: (AnchorNodeLike & { prompt?: string }) | undefined | null,
): string {
  const meta = metaOf(node)
  const staticFeatures = meta?.[ANCHOR_META_KEYS.staticFeatures]
  if (typeof staticFeatures === 'string' && staticFeatures.trim()) return staticFeatures.trim()
  const prompt = node?.prompt
  return typeof prompt === 'string' ? prompt.trim() : ''
}
