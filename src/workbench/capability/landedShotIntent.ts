// 一镜的「起草意图」落到画布节点之后怎么跟着 Agent 改稿走（D2 第③步）。
//
// ── 为什么有这个文件 ──
//
// 节点是镜头参数的唯一 owner：卡只读节点，发出也只读节点。以前候选一变新，落地就用「档案默认 ⊕ 候选」把整个节点
// 盖掉（`rebindLandedShots`，2026-10-22 落地默认值核查）：用户在节点上改过的时长、声音、比例，Agent 一改提示词就全回去了。
// 可直接删掉它也不行——Agent 改稿（`update_shots` 带 shotId）今天就靠这一步落到节点上，删了「把第二段改成竖版」会静默不生效。
//
// 所以换成：落地那一刻在节点上记下「这一次是从起草写进来的哪几样」的指纹；候选再变新时，**只把 Agent 这次真改了的那几样**
// 写进节点（模型身份、方式、变体、参数逐键，提示词、标题、参考），Agent 没碰的键一个不动——不管用户在节点上改没改过。
// 参考的增删走画布那一条规则（`planReferenceProjection`：画布上已有的图连真边，其余进节点那一份参考列表）。
//
// 指纹只存比较用的摘要（参考存地址，删一张要知道删的是哪张），不存第二份参数：发出永远读节点本身。
import { shotAuthorFields, type ShotAuthorFields } from '../../../electron/shared/generationShotEnvelope'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { buildPlannedNodeMeta, MODEL_IDENTITY_META_KEYS, replacePlannedModel } from '../generationCanvas/agent/plannedNodeMeta'
import { archetypeForNode } from '../generationCanvas/agent/referenceEdgeCapability'
import type { AgentModelEntry } from '../generationCanvas/agent/availableModels'
import { CANDIDATE_META_KEYS, plannedInputFromCandidate, type LandedShotCandidate } from '../generationCanvas/agent/candidateNodeMeta'
import { generationCanvasTools } from '../generationCanvas/agent/generationCanvasTools'
import { planReferenceProjection, type CandidateReferenceInput } from '../generationCanvas/model/referenceInputSlots'
import { readReferenceList, removeFromReferenceList, withReferenceList } from '../generationCanvas/nodes/controls/referenceList'
import { resultUrl } from '../generationCanvas/runner/referenceUrl'
import { ASPECT_EXPLICIT_META_KEY } from '../generationCanvas/nodes/aspectExplicit'
import { ASPECT_RATIO_ALIAS_KEY, isAspectRatioControl } from '../generationCanvas/nodes/controls/parameterControlModel'
import { stableHash } from '../adoption/adoptionProposalKey'
import { resolveMentionReference } from '../generationCanvas/model/canvasReferenceConnection'
import { isVisualAnchorNode } from '../generationCanvas/model/anchorBibleKeys'

/** 一镜从起草写进节点的那一份意图：候选（模型身份 / 方式 / 变体 / 参数 / 参考）+ 提示词 + 标题。 */
type LandedShotIntent = Readonly<ShotAuthorFields & { candidate?: LandedShotCandidate; prompt?: string; title?: string }>

/** 节点上记着的指纹：字段 → 摘要；参考另存地址（删一张要知道是哪张）。 */
type IntentStamp = Readonly<{
  fields: Readonly<Record<string, string>>
  references: readonly string[]
  /**
   * 上一次**连上**的锚（锚的 shotId，已排序）。落地比对它与这一次的锚 id：新增的连、去掉的断、没变的不碰；
   * 创作者手动删掉的边不会因为「锚还在」被补回来。缺这一项 = 这一版之前落的节点（读时归一：不连不断，见 `anchorEdgeDiff`）。
   */
  anchors?: readonly string[]
}>

function fingerprint(value: unknown): string {
  return stableHash(JSON.stringify(value ?? null))
}

function referenceKey(reference: CandidateReferenceInput): string {
  return `${reference.url}\u0000${reference.kind}\u0000${reference.role ?? ''}`
}

/** 这一份意图的指纹（起草没写的字段不进来：没写 = 档案默认，不是 Agent 的选择）。 */
function intentStampOf(intent: LandedShotIntent): IntentStamp {
  const fields: Record<string, string> = {}
  const candidate = intent.candidate
  if (candidate?.modelKey) fields.model = fingerprint([candidate.vendor ?? '', candidate.modelKey])
  if (candidate?.modeId) fields.modeId = fingerprint(candidate.modeId)
  if (candidate?.variantId) fields.variantId = fingerprint(candidate.variantId)
  if (candidate?.modelAuto) fields.modelAuto = fingerprint(true)
  for (const [key, value] of Object.entries(candidate?.parameters ?? {})) {
    fields[`param:${key}`] = fingerprint(candidate?.derivedVideoAspectKey === key ? { derived: value } : value)
  }
  if (typeof intent.prompt === 'string') fields.prompt = fingerprint(intent.prompt)
  const title = intent.title?.trim()
  if (title) fields.title = fingerprint(title)
  if (intent.dialogue !== undefined) fields.dialogue = fingerprint(intent.dialogue)
  return { fields, references: (candidate?.references ?? []).map(referenceKey) }
}

/**
 * 写进节点 meta 的那一格（字符串：meta 会随请求过 IPC，不放嵌套对象）。
 * `anchors`：视频镜首次落地写 `[]`（新节点，什么都还没连）；改稿重写指纹时由 `applyAgentRevision` 沿用旧值。
 */
export function intentStampMeta(intent: LandedShotIntent, anchors?: readonly string[]): Record<string, string> {
  return { [CANDIDATE_META_KEYS.candidateIntent]: JSON.stringify({ ...intentStampOf(intent), ...(anchors ? { anchors } : {}) }) }
}

/** 节点上记着的指纹；没有（这一版之前落的节点）→ null。 */
function readIntentStamp(meta: Record<string, unknown> | undefined): IntentStamp | null {
  const raw = meta?.[CANDIDATE_META_KEYS.candidateIntent]
  if (typeof raw !== 'string' || !raw) return null
  try {
    const parsed = JSON.parse(raw) as { fields?: unknown; references?: unknown }
    const fields = parsed.fields && typeof parsed.fields === 'object' && !Array.isArray(parsed.fields)
      ? Object.fromEntries(Object.entries(parsed.fields as Record<string, unknown>).filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
      : {}
    const references = Array.isArray(parsed.references) ? parsed.references.filter((item): item is string => typeof item === 'string') : []
    const rawAnchors = (parsed as { anchors?: unknown }).anchors
    const anchors = Array.isArray(rawAnchors) ? rawAnchors.filter((item): item is string => typeof item === 'string') : undefined
    return { fields, references, ...(anchors ? { anchors } : {}) }
  } catch {
    return null
  }
}

/**
 * 这一版之前落的节点没有指纹（旧数据读时归一，唯一一处）：模型身份 / 方式 / 变体按节点**此刻**的值算——同一个模型
 * 不算换了模型；参数、提示词、标题、参考没有可比的旧值，按「Agent 这一次写出来的每一样都算改了」处理。
 * 起草从没写过的参数仍不碰，所以用户改过、Agent 从没写过的键照样留着。
 */
function legacyStampOf(meta: Record<string, unknown>): IntentStamp {
  const fields: Record<string, string> = {}
  const modelKey = typeof meta.modelKey === 'string' ? meta.modelKey : ''
  const vendor = typeof meta.modelVendor === 'string' ? meta.modelVendor : typeof meta.vendor === 'string' ? meta.vendor : ''
  if (modelKey) fields.model = fingerprint([vendor, modelKey])
  const archetype = meta.archetype && typeof meta.archetype === 'object' ? meta.archetype as { modeId?: unknown; variantId?: unknown } : {}
  if (typeof archetype.modeId === 'string' && archetype.modeId) fields.modeId = fingerprint(archetype.modeId)
  if (typeof archetype.variantId === 'string' && archetype.variantId) fields.variantId = fingerprint(archetype.variantId)
  return { fields, references: [] }
}

/** Agent 这一次改了哪几样：新指纹里与旧指纹不同的字段，加上旧指纹里有、新的没有的（Agent 删掉了那个参数）。 */
function changedIntentFields(previous: IntentStamp | null, next: IntentStamp, meta: Record<string, unknown> = {}): Set<string> {
  if (!previous) {
    const legacy = legacyStampOf(meta)
    const identity = ['model', 'modeId', 'variantId'].filter((key) => key in next.fields && legacy.fields[key] !== next.fields[key])
    const rest = Object.keys(next.fields).filter((key) => !['model', 'modeId', 'variantId'].includes(key))
    return new Set([...identity, ...rest, ...(next.references.length ? ['references'] : [])])
  }
  const changed = new Set<string>()
  for (const key of new Set([...Object.keys(previous.fields), ...Object.keys(next.fields)])) {
    if (previous.fields[key] !== next.fields[key]) changed.add(key)
  }
  if (previous.references.join('\u0001') !== next.references.join('\u0001')) changed.add('references')
  return changed
}

type InTxn = <T>(fn: () => T) => T

/**
 * 把一组参考摆到节点上（首次落地与改稿共用）：画布上已经有的那张图连真边，其余进节点那一份参考列表，
 * 方式不写：发送时由唯一 owner `modeForInputs` 按放进来的输入现算（画布同一条规则）。只补不删。
 */
export function placeLandedReferences(nodeId: string, references: readonly CandidateReferenceInput[], inTxn: InTxn): void {
  if (references.length === 0) return
  const state = useGenerationCanvasStore.getState()
  const node = state.nodes.find((candidate) => candidate.id === nodeId)
  if (!node) return
  const plan = planReferenceProjection(node, references, state.nodes, state.edges)
  inTxn(() => {
    if (plan.meta) useGenerationCanvasStore.getState().updateNode(nodeId, { meta: plan.meta })
    if (plan.connect.length > 0) {
      generationCanvasTools.connect_nodes(plan.connect.map((edge) => ({ source: edge.sourceNodeId, target: nodeId, mode: edge.mode })))
    }
  })
}

/** Agent 删掉的那几张参考：节点自己列表里的拿掉，从画布上那张图连过来的边断开。用户自己加的不动（不在旧指纹里）。 */
function removeLandedReferences(nodeId: string, removed: readonly string[], inTxn: InTxn): void {
  if (removed.length === 0) return
  const urls = new Set(removed.map((key) => key.split('\u0000')[0]!))
  inTxn(() => {
    const store = useGenerationCanvasStore.getState()
    const node = store.nodes.find((candidate) => candidate.id === nodeId)
    if (!node) return
    const meta = { ...(node.meta ?? {}) } as Record<string, unknown>
    const list = readReferenceList(meta)
    const kept = [...urls].reduce((current, url) => removeFromReferenceList(current, url), list)
    if (kept.length !== list.length) store.updateNode(nodeId, { meta: withReferenceList(meta, kept) })
    const nodesById = new Map(store.nodes.map((candidate) => [candidate.id, candidate]))
    for (const edge of store.edges) {
      if (edge.target !== nodeId) continue
      const url = resultUrl(nodesById.get(edge.source)?.result)
      if (url && urls.has(url)) useGenerationCanvasStore.getState().disconnectEdge(edge.id)
    }
  })
}

/**
 * 两头都是「没人点名、宿主替他挑的」：时长跨过 15 秒，宿主会换一个模型，这不是 Agent 换的，不许盖掉他自己换过的。
 * 他在节点上挑过模型 → 宿主的重挑不算数；他在确认卡上换过清晰度 → 跟着走，不退回起草时那一档。
 */
function keepHisPick(currentMeta: Record<string, unknown>, changed: Set<string>, full: Record<string, unknown> | undefined): void {
  if (currentMeta.modelAuto !== true) {
    for (const key of ['model', 'modeId', 'variantId', 'modelAuto']) changed.delete(key)
  } else if (full && !changed.has('param:resolution') && currentMeta.resolution !== undefined) {
    full.resolution = currentMeta.resolution
  }
}

/**
 * 候选变新了：把 Agent 这一次真改了的那几样写进已经落在画布上的节点（见文件头）。
 * 模型换了 → 按新模型整份铺（新模型的档案默认 ⊕ Agent 写的参数，与首次落地同一个构造器）；
 * 方式 / 变体换了 → 档案身份换成新的，当前值在新方式里不合法的参数取新方式的默认；
 * 参数改了 → 只写那几个键（非法值由构造器丢回默认）；Agent 删掉的参数回到默认。
 */
export function applyAgentRevision(
  nodeId: string,
  intent: LandedShotIntent,
  entryByKey: ReadonlyMap<string, AgentModelEntry>,
  stamp: Record<string, unknown>,
  inTxn: InTxn,
): void {
  const node = useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === nodeId)
  if (!node) return
  const currentMeta = (node.meta as Record<string, unknown> | undefined) ?? {}
  const next = intentStampOf(intent)
  const previous = readIntentStamp(currentMeta)
  const changed = changedIntentFields(previous, next, currentMeta)
  const input = plannedInputFromCandidate(intent.candidate)
  const full = input ? buildPlannedNodeMeta(input, entryByKey) : undefined
  const meta: Record<string, unknown> = { ...currentMeta }
  if (previous?.fields.modelAuto && next.fields.modelAuto) keepHisPick(currentMeta, changed, full)
  if (changed.has('modelAuto') && !next.fields.modelAuto) delete meta.modelAuto
  if (changed.has('model')) {
    const replacement = full ?? {}
    const oldAspectKeys = new Set<string>([ASPECT_EXPLICIT_META_KEY])
    // 切方式会保留隐藏参数，换模型时按旧档案各方式的控件选项认比例（size 也可能是清晰度）。
    for (const mode of archetypeForNode(node)?.modes ?? []) {
      for (const control of mode.params) {
        if (!isAspectRatioControl({ ...control, binding: 'parameter' })) continue
        oldAspectKeys.add(control.key)
        oldAspectKeys.add(ASPECT_RATIO_ALIAS_KEY)
      }
    }
    for (const key of oldAspectKeys) {
      if (!(key in replacement)) delete meta[key]
    }
    if (full) replacePlannedModel(meta, full)
  } else if (full) {
    const derivedKey = input?.derivedVideoAspectKey
    const preserveExplicitAspect = derivedKey && currentMeta[ASPECT_EXPLICIT_META_KEY] === true
    const modeChanged = changed.has('modeId') || changed.has('variantId')
    if (modeChanged) {
      if (full.archetype) meta.archetype = full.archetype
      else delete meta.archetype
    }
    for (const [key, value] of Object.entries(full)) {
      if (MODEL_IDENTITY_META_KEYS.includes(key) || key === ASPECT_EXPLICIT_META_KEY) continue
      if (preserveExplicitAspect && key === derivedKey) continue
      // 新方式里这个键还没有值 → 取构造器给的（默认或 Agent 写的）。
      if (modeChanged && !(key in currentMeta)) meta[key] = value
      if (changed.has(`param:${key}`)) meta[key] = value
    }
    // Agent 删掉的参数，这个方式没有默认值 → 键也删掉（没写 = 档案默认；没有默认 = 不填）。
    for (const field of changed) {
      const key = field.startsWith('param:') ? field.slice('param:'.length) : ''
      if (preserveExplicitAspect && key === derivedKey) continue
      if (key && !(key in full)) delete meta[key]
    }
    // Agent 写了合法比例 = 明确选过（与首次落地同一条，用户 2026-10-22 Q2）。
    if (full[ASPECT_EXPLICIT_META_KEY] === true && [...changed].some((field) => field.startsWith('param:'))) meta[ASPECT_EXPLICIT_META_KEY] = true
  }
  const title = intent.title?.trim()
  // 对白和提示词一样：Agent 这次真改了才写，他在画布上改过的那句不会被别的改动盖回去。
  const { dialogue, ...author } = shotAuthorFields(intent)
  if (dialogue !== undefined && changed.has('dialogue')) meta.dialogue = dialogue
  inTxn(() => useGenerationCanvasStore.getState().updateNode(nodeId, {
    ...(changed.has('prompt') && typeof intent.prompt === 'string' ? { prompt: intent.prompt } : {}),
    ...(changed.has('title') && title ? { title } : {}),
    meta: { ...meta, ...author, ...stamp, ...intentStampMeta(intent, previous?.anchors) },
  }))
  if (!changed.has('references')) return
  const before = new Set(previous?.references ?? [])
  const after = new Set(next.references)
  removeLandedReferences(nodeId, [...before].filter((key) => !after.has(key)), inTxn)
  const added = (intent.candidate?.references ?? []).filter((reference) => !before.has(referenceKey(reference)))
  placeLandedReferences(nodeId, added, inTxn)
}

/**
 * 这一镜引用的锚这一次该连 / 该断哪几个（落地比对「上次连上的」与「这一次的」，只动差集）：
 *  · 新节点（`isNew`）：上次 = 空，这一次的全连；
 *  · 老节点读到指纹里的 `anchors`：新增的连、去掉的断、没变的**一个不碰**（创作者删掉的边不补回）；
 *  · 老节点没有这一项（这一版之前落的）：不连不断——老项目逐字节不变。
 */
function anchorEdgeDiff(
  meta: Record<string, unknown> | undefined,
  desired: readonly string[],
  isNew: boolean,
): { connect: string[]; disconnect: string[] } | null {
  const previous = isNew ? [] : readIntentStamp(meta)?.anchors
  if (!previous) return null
  const before = new Set(previous)
  const after = new Set(desired)
  return { connect: [...after].filter((id) => !before.has(id)), disconnect: [...before].filter((id) => !after.has(id)) }
}

/** 把「这一次连上的锚」记进节点指纹（不动指纹里别的格；没有指纹就建一个只有锚的）。 */
function withConnectedAnchors(meta: Record<string, unknown> | undefined, anchors: readonly string[]): Record<string, string> {
  const stamp = readIntentStamp(meta) ?? { fields: {}, references: [] }
  return { [CANDIDATE_META_KEYS.candidateIntent]: JSON.stringify({ ...stamp, anchors: [...anchors].sort() }) }
}

/** 一次落地真连上 / 真断开的锚边（回执与撤销都读这一份，不另算一遍）。 */
export type LandedAnchorEdges = { connected: Array<{ source: string; target: string }>; disconnected: Array<{ source: string; target: string }> }

/**
 * 把「锚 → 视频」的边建到画布上（落地与改稿共用，唯一一处）。
 * 只调两个现成的主人：`resolveMentionReference`（这条边落哪个槽 / 满了没有）与 `generationCanvasTools.connect_nodes`
 * （端点在不在、`validateReferenceEdge` 放不放行；store 的 `connectNodes` 对同一对同一方式去重，所以后来
 * `canvasAutoReference` 给同一对再连一次也只剩一条）。放不下的（槽满、模型不收参考）不硬连，也不记成「连上了」。
 * 锚的 shotId 要对上一个**本次落地的、真是视觉锚的节点**（文本锚、没落成节点的、认领来的分镜行节点都不连）。
 */
export function projectAnchorEdges(input: {
  nodeId: string
  anchorIds: readonly string[]
  /** shotId → 画布节点 id；认领来的文档节点不放进来。 */
  anchorNodeIdByShot: ReadonlyMap<string, string>
  isNew: boolean
  inTxn: InTxn
}): LandedAnchorEdges {
  const result: LandedAnchorEdges = { connected: [], disconnected: [] }
  const node = useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === input.nodeId)
  if (!node) return result
  const meta = (node.meta as Record<string, unknown> | undefined) ?? {}
  const diff = anchorEdgeDiff(meta, input.anchorIds, input.isNew)
  if (!diff) return result
  const recorded = new Set(readIntentStamp(meta)?.anchors ?? [])
  input.inTxn(() => {
    for (const shotId of diff.disconnect) {
      const sourceId = input.anchorNodeIdByShot.get(shotId)
      const store = useGenerationCanvasStore.getState()
      if (sourceId) {
        for (const edge of store.edges) {
          if (edge.source === sourceId && edge.target === input.nodeId) {
            useGenerationCanvasStore.getState().disconnectEdge(edge.id)
            result.disconnected.push({ source: sourceId, target: input.nodeId })
          }
        }
      }
      recorded.delete(shotId)
    }
    for (const shotId of diff.connect) {
      const sourceId = input.anchorNodeIdByShot.get(shotId)
      const state = useGenerationCanvasStore.getState()
      const source = sourceId ? state.nodes.find((candidate) => candidate.id === sourceId) : undefined
      const target = state.nodes.find((candidate) => candidate.id === input.nodeId)
      if (!sourceId || !source || !target || !isVisualAnchorNode(source)) continue
      // 这一对已经有边（出图桥先连的、用户手拖的）：认它，不再连第二条；也不记进「Agent 连的」，之后拆锚时不动它。
      if (state.edges.some((edge) => edge.source === sourceId && edge.target === input.nodeId)) continue
      const route = resolveMentionReference(target, state.nodes, state.edges, 'image')
      if (!route.ok) continue
      const outcome = generationCanvasTools.connect_nodes([{ source: sourceId, target: input.nodeId, mode: route.edgeMode }])
      if (outcome.connected > 0) {
        recorded.add(shotId)
        result.connected.push({ source: sourceId, target: input.nodeId })
      }
    }
    const latest = useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === input.nodeId)
    if (latest) {
      useGenerationCanvasStore.getState().updateNode(input.nodeId, {
        meta: { ...((latest.meta as Record<string, unknown> | undefined) ?? {}), ...withConnectedAnchors(latest.meta as Record<string, unknown> | undefined, [...recorded]) },
      })
    }
  })
  return result
}
