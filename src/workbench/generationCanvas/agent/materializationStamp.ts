// 物化幂等章的**唯一 owner**（P1：此前 capabilityApplyHandler 与 multiShotCanvasLanding 各手写了一份）。
//
// 守的不变量：**同一个 (materializationOperationId, materializationClientId) 在画布上最多一个节点。**
// 判据归写边界所有，不归调用方——这跟 HTTP 的 `Idempotency-Key` 是同一条道理：调用方只负责给一个
// 稳定 key，「这次要不要真建」由被调用方说了算。少了这条，每多一个落地入口就多一份去重实现，
// 而其中任何一份漏了，用户看到的就是 agent 重试堆出的重复节点。
import { LEGACY_KEYFRAME_FRAME_ID } from '../../../../electron/shared/storyboard/shotFrames'
import type { GenerationCanvasNode, GenerationNodeKind } from '../model/generationCanvasTypes'

type MaterializedNodeLike = Pick<GenerationCanvasNode, 'id' | 'meta'> & Partial<Pick<GenerationCanvasNode, 'kind'>>
type MediaShotKind = 'image' | 'video'

export type MaterializedClientTarget = {
  clientId: string
  stampId?: string
  kind?: GenerationNodeKind
}

/** 章的两个 meta 键名（节点上持久化的就是这两个）。 */
const MATERIALIZATION_OPERATION_META_KEY = 'materializationOperationId'
const MATERIALIZATION_CLIENT_META_KEY = 'materializationClientId'

export type MaterializationStamp = { operationId: string; clientId: string }

/** operationId 的合法形状（跨 RPC 来的串要挡住脏值，避免脏 op 章污染画布 meta）。 */
const OPERATION_ID_RE = /^[A-Za-z0-9._:-]{1,240}$/

export function sanitizeMaterializationOperationId(value: unknown): string | undefined {
  return typeof value === 'string' && OPERATION_ID_RE.test(value) ? value : undefined
}

function trimmed(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/** 这张卡是哪一次落地（哪一份方案）建出来的；不是方案落地的就没有。 */
export function materializationOperationOf(node: MaterializedNodeLike): string | undefined {
  return trimmed((node.meta as Record<string, unknown> | undefined)?.[MATERIALIZATION_OPERATION_META_KEY]) || undefined
}

/** 从一个 create_canvas_nodes 的节点入参里读章（章住在 `metadata`，与节点 meta 的键名一致）。 */
export function readNodeInputStamp(raw: unknown): MaterializationStamp | null {
  const node = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const metadata =
    node.metadata && typeof node.metadata === 'object' && !Array.isArray(node.metadata)
      ? (node.metadata as Record<string, unknown>)
      : {}
  const operationId = sanitizeMaterializationOperationId(trimmed(metadata[MATERIALIZATION_OPERATION_META_KEY]))
  const clientId = trimmed(metadata[MATERIALIZATION_CLIENT_META_KEY])
  return operationId && clientId ? { operationId, clientId } : null
}

/** 章的复合键。两段一起才是身份：同一 clientId 在不同 operation 下是两个节点。 */
export function materializationKey(stamp: MaterializationStamp): string {
  return `${stamp.operationId} ${stamp.clientId}`
}

function isMediaShotKind(kind: unknown): kind is MediaShotKind {
  return kind === 'image' || kind === 'video'
}

export function isStampKindCompatible(nodeKind: unknown, expectedKind: unknown): boolean {
  if (!isMediaShotKind(expectedKind) || !isMediaShotKind(nodeKind)) return true
  return nodeKind === expectedKind
}

export function storyboardShotStampId(shotId: string, kind: MediaShotKind): string {
  return `${kind}:${shotId}`
}

/** 旧档只有 frame-1 沿用首图键。其余帧的身份不随调序、删图或模型限额变化。 */
export function storyboardFrameStampId(shotId: string, frameId: string): string {
  return frameId === LEGACY_KEYFRAME_FRAME_ID ? `${shotId}-keyframe` : `${shotId}-frame-${frameId}`
}

export function productionShotStampId(
  shot: Readonly<{ shotId: string; role?: 'anchor' | 'shot' }>,
  kind: GenerationNodeKind,
): string {
  return shot.role !== 'anchor' && isMediaShotKind(kind)
    ? storyboardShotStampId(shot.shotId, kind)
    : shot.shotId
}

function normalizedStampClientId(node: MaterializedNodeLike, storedId: string): string {
  const meta = node.meta as Record<string, unknown> | undefined
  if (!meta || !isMediaShotKind(node.kind)) return storedId
  // 已按位置写过章的项目仍可能把第二帧标成首图。只修正分镜图的旧键，不回写用户的卡。
  const shotId = trimmed(meta.shotId)
  const frameId = trimmed(meta.storyboardFrameId)
  if (node.kind === 'image' && shotId && frameId && (
    storedId === `${shotId}-keyframe` || storedId === `${shotId}-frame-${frameId}`
  )) {
    return storyboardFrameStampId(shotId, frameId)
  }
  // 旧分镜本体与旧制作镜的章只有 shotId。按原节点镜种索引，不改存档，也不让新种类认领旧产物。
  if (storedId === meta.shotId || (storedId === meta.productionShotId && meta.productionShotRole !== 'anchor')) {
    return storyboardShotStampId(storedId, node.kind)
  }
  return storedId
}

/** 画布上已带章的节点：复合键 → 节点 id。纯函数（喂快照即可单测）。 */
export function indexMaterializedNodes(nodes: readonly MaterializedNodeLike[]): Map<string, string> {
  const index = new Map<string, string>()
  for (const node of nodes) {
    const meta = node.meta as Record<string, unknown> | undefined
    if (!meta) continue
    const operationId = materializationOperationOf(node)
    const storedId = trimmed(meta[MATERIALIZATION_CLIENT_META_KEY])
    if (!operationId || !storedId) continue
    const clientId = normalizedStampClientId(node, storedId)
    // 先到先得：同章重复（历史脏数据）时保留最早那个，绑定才稳定。
    const key = materializationKey({ operationId, clientId })
    if (!index.has(key)) index.set(key, node.id)
  }
  return index
}

/**
 * 某一次物化 operation 已经落过的 clientId → 节点 id。
 * 传入 targets 时按目标（含镜种与兼容旧章）逐条核对种类，禁止异种复用；
 * 不传 targets 时返回按规范章键（与 indexMaterializedNodes 同源）索引的映射。
 */
export function materializedNodeIdsByClientId(
  nodes: readonly MaterializedNodeLike[],
  operationId: string,
  targets?: readonly MaterializedClientTarget[],
): Map<string, string> {
  const opNodes: Array<{ id: string; kind: unknown; storedId: string; normalizedId: string }> = []
  for (const node of nodes) {
    const meta = node.meta as Record<string, unknown> | undefined
    if (!meta || materializationOperationOf(node) !== operationId) continue
    const storedId = trimmed(meta[MATERIALIZATION_CLIENT_META_KEY])
    if (!storedId) continue
    opNodes.push({ id: node.id, kind: node.kind, storedId, normalizedId: normalizedStampClientId(node, storedId) })
  }
  const out = new Map<string, string>()
  if (!targets) {
    for (const entry of opNodes) {
      if (!out.has(entry.normalizedId)) out.set(entry.normalizedId, entry.id)
    }
    return out
  }
  for (const target of targets) {
    if (!target.clientId || out.has(target.clientId)) continue
    const desiredStamp = target.stampId || target.clientId
    const matched = opNodes.find((entry) => entry.normalizedId === desiredStamp && isStampKindCompatible(entry.kind, target.kind))
      ?? (desiredStamp !== target.clientId
        ? opNodes.find((entry) => entry.storedId === target.clientId && isStampKindCompatible(entry.kind, target.kind))
        : undefined)
    if (matched) out.set(target.clientId, matched.id)
  }
  return out
}
