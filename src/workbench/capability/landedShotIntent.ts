import type { LandedWrite } from '../../../electron/shared/agentCapabilities/seenWrite'
// 节点是发出参数的唯一来源。上次落地的指纹用来找出本次改稿的差量，参考另记地址用于增删。
// 排队或等模型时再次手改的字段保留当前值，其余字段继续按差量落地。
import { stamp as fieldStamp } from '../../../electron/shared/agentCapabilities/seenWrite'
import type { CanvasLandingEdit } from '../../../electron/shared/agentLane/draftCanvasLanding'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { shotAuthorFields, type ShotAuthorFields } from '../../../electron/shared/generationShotEnvelope'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { buildPlannedNodeMeta, MODEL_IDENTITY_META_KEYS, nodeModelSelection, replacePlannedModel } from '../generationCanvas/agent/plannedNodeMeta'
import { archetypeForNode } from '../generationCanvas/agent/referenceEdgeCapability'
import type { AgentModelEntry } from '../generationCanvas/agent/availableModels'
import { CANDIDATE_META_KEYS, plannedInputFromCandidate, type LandedShotCandidate } from '../generationCanvas/agent/candidateNodeMeta'
import { generationCanvasTools } from '../generationCanvas/agent/generationCanvasTools'
import { nodeReferenceUrls, planReferenceProjection, type CandidateReferenceInput } from '../generationCanvas/model/referenceInputSlots'
import { readReferenceList, removeFromReferenceList, withReferenceList } from '../generationCanvas/nodes/controls/referenceList'
import { resultUrl } from '../generationCanvas/runner/referenceUrl'
import { ASPECT_EXPLICIT_META_KEY } from '../generationCanvas/nodes/aspectExplicit'
import { ASPECT_RATIO_ALIAS_KEY, isAspectRatioControl } from '../generationCanvas/nodes/controls/parameterControlModel'
import { stableHash } from '../adoption/adoptionProposalKey'
import { resolveMentionReference } from '../generationCanvas/model/canvasReferenceConnection'
import { isVisualAnchorNode } from '../generationCanvas/model/anchorBibleKeys'

/** 一镜从起草写进节点的那一份意图：候选（模型身份 / 方式 / 变体 / 参数 / 参考）+ 提示词 + 标题。 */
type LandedShotIntent = Readonly<ShotAuthorFields & {
  candidate?: LandedShotCandidate; prompt?: string; title?: string; autoTitle?: boolean; checked?: CanvasLandingEdit | null
}>

/** 节点上记着的指纹：字段 → 摘要；参考另存地址（删一张要知道是哪张）。 */
type IntentStamp = Readonly<{
  fields: Readonly<Record<string, string>>
  references: readonly string[]
  /** 旧节点缺这一项时不连不断。已有记录只投影差量，不补回人手删除的边。 */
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
  for (const [key, value] of Object.entries(candidate?.parameters ?? {})) {
    fields[`param:${key}`] = fingerprint(candidate?.derivedVideoAspectKey === key ? { derived: value } : value)
  }
  if (typeof intent.prompt === 'string') fields.prompt = fingerprint(intent.prompt)
  const title = intent.title?.trim()
  if (title) fields.title = fingerprint(title)
  return { fields, references: (candidate?.references ?? []).map(referenceKey) }
}

/** IPC meta 只放字符串。视频镜首落用空锚列表，改稿沿用旧值。 */
export function intentStampMeta(intent: LandedShotIntent, anchors?: readonly string[]): Record<string, string> {
  return { [CANDIDATE_META_KEYS.candidateIntent]: JSON.stringify({ ...intentStampOf(intent), ...(anchors ? { anchors } : {}) }) }
}

/** 节点上记着的指纹；没有（这一版之前落的节点）→ null。 */
function readIntentStamp(meta: Record<string, unknown> | undefined): IntentStamp | null {
  const raw = meta?.[CANDIDATE_META_KEYS.candidateIntent]
  if (typeof raw !== 'string' || !raw) return null
  try {
    const parsed = JSON.parse(raw) as { fields?: unknown; references?: unknown; anchors?: unknown }
    const fields = parsed.fields && typeof parsed.fields === 'object' && !Array.isArray(parsed.fields)
      ? Object.fromEntries(Object.entries(parsed.fields as Record<string, unknown>).filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
      : {}
    const strings = (value: unknown) => Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : undefined
    return { fields, references: strings(parsed.references) ?? [], anchors: strings(parsed.anchors) }
  } catch { return null }
}

/** The candidate owns only the references it placed. Compare its ordered local projection
 * with the current list before allowing a replacement. An edge may supply a pinned image. */
export function inspectLandedReferences(node: GenerationCanvasNode) {
  const local = readReferenceList(node.meta)
  const previous = readIntentStamp(node.meta)?.references.map(key => key.split('\u0000')[0]!)
  const { nodes, edges } = useGenerationCanvasStore.getState()
  const other = [...nodeReferenceUrls(node, nodes, edges)].filter(url => !local.includes(url))
  const expected = previous?.filter(url => !other.includes(url)) ?? []
  const referenceListStamp = fieldStamp(local)
  if (fieldStamp(expected) === referenceListStamp && (previous || !other.length)) return { referenceListStamp }
  return { referenceListStamp, references: { node: fieldStamp(node.id), identities: local.map(fieldStamp), other: other.map(fieldStamp) } }
}

/** 节点此刻和核对有关的几格。改稿前问画布、落地时记自己写了什么，都读这一份。 */
export function landedNodeLive(node: GenerationCanvasNode, parameterKeys: Iterable<string>): Record<string, unknown> & { prompt: string; title: string } {
  return { prompt: node.prompt ?? '', title: node.title, ...inspectLandedReferences(node), ...nodeModelSelection(node.meta),
    ...Object.fromEntries(Array.from(parameterKeys, key => ['parameters.' + key, node.meta?.[key]])) }
}

/** 一次同步写入前后各读一遍，只记这一下改动了的格子；`before` 缺 = 节点刚建出来。 */
export function recordLandedWrite(writes: Map<string, LandedWrite>, shotId: string, before: Record<string, unknown> | undefined, after: Record<string, unknown>): void {
  const entry = writes.get(shotId) ?? { shotId, created: !before, fields: [], live: {} }
  const fields = new Set(entry.fields)
  for (const field of new Set([...Object.keys(before ?? {}), ...Object.keys(after)])) {
    if (before && fieldStamp(before[field]) === fieldStamp(after[field])) continue
    fields.add(field)
    if (field in after || field.startsWith('parameters.')) entry.live[field] = after[field]
    else delete entry.live[field]
  }
  if (!fields.size) return
  if ('automaticMode' in after) entry.live.automaticMode = after.automaticMode
  writes.set(shotId, { ...entry, fields: [...fields] })
}

/** 无指纹的旧节点按当前模型身份算差量，其余只处理本次声明的值。 */
function changedIntentFields(previous: IntentStamp | null, next: IntentStamp, live: Record<string, string>) {
  const keys = new Set([...Object.keys(previous?.fields ?? {}), ...Object.keys(next.fields)])
  const changed = new Set([...keys].filter(key => (previous?.fields ?? live)[key] !== next.fields[key]))
  if ((previous?.references ?? []).join('\u0001') !== next.references.join('\u0001')) changed.add('references')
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

/** 换模型整组铺新默认。换方式只补缺值。其余参数、文本、标题和参考按差量更新。 */
export function applyAgentRevision(
  basis: GenerationCanvasNode,
  node: GenerationCanvasNode,
  intent: LandedShotIntent,
  entryByKey: ReadonlyMap<string, AgentModelEntry>,
  stamp: Record<string, unknown>,
  inTxn: InTxn,
): string[] {
  const nodeId = node.id
  const currentMeta = node.meta ?? {}
  const next = intentStampOf(intent)
  const previous = readIntentStamp(currentMeta)
  const { checked } = intent
  const kept = new Set<string>()
  const revisionKey = CANDIDATE_META_KEYS.candidateRevision
  const revised = (checked?.prior ?? basis.meta?.[revisionKey]) !== currentMeta[revisionKey]
  const { model, modelStamp, automaticMode } = nodeModelSelection(currentMeta)
  const live: Record<string, string> = {
    model: fingerprint([model.providerId, model.modelId]), modeId: fingerprint(model.modeId), variantId: fingerprint(model.variantId),
  }
  const changed = changedIntentFields(previous, next, live)
  const identity = Object.keys(live)
  const ownChoice = previous?.fields.model && identity.every(key => !previous.fields[key] || previous.fields[key] === live[key])
  const switching = identity.some(key => changed.has(key))
  const selection = checked?.fields.model
  // A picker writes the whole selection and resets its controls. Never mix another profile's defaults into it.
  const differentModel = next.fields.model && live.model !== next.fields.model
  const preservedMode = !switching && ((!automaticMode && live.modeId !== next.fields.modeId)
    || (model.variantId && live.variantId !== next.fields.variantId))
  const keepModel = (!changed.has('model') && differentModel) || (switching && !(revised && ownChoice) && (
    (basis !== node && modelStamp !== nodeModelSelection(basis.meta).modelStamp)
    || (checked !== undefined && (selection === undefined ? !ownChoice : selection !== modelStamp))
  ))
  if (keepModel || preservedMode) kept.add('model')
  if (keepModel) for (const key of [...changed, ...Object.keys(next.fields)]) {
    if (key.startsWith('param:')) kept.add('parameters.' + key.slice(6))
  }
  const input = keepModel ? null : plannedInputFromCandidate(intent.candidate)
  const full = input ? buildPlannedNodeMeta(input, entryByKey) : undefined
  const meta: Record<string, unknown> = { ...currentMeta }
  if (full && changed.has('model')) {
    const oldAspectKeys = new Set<string>([ASPECT_EXPLICIT_META_KEY])
    // 切方式会保留隐藏参数，换模型时按旧档案各方式的控件选项认比例（size 也可能是清晰度）。
    for (const mode of archetypeForNode(node)?.modes ?? []) {
      for (const control of mode.params) {
        if (!isAspectRatioControl({ ...control, binding: 'parameter' })) continue
        oldAspectKeys.add(control.key)
        oldAspectKeys.add(ASPECT_RATIO_ALIAS_KEY)
      }
    }
    for (const key of oldAspectKeys) if (!(key in full)) delete meta[key]
    replacePlannedModel(meta, full)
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
      if ((modeChanged && !(key in currentMeta)) || changed.has(`param:${key}`)) meta[key] = value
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
  if (intent.autoTitle && changed.has('title') && previous?.fields.title !== fingerprint(node.title)) {
    changed.delete('title')
    if (node.title !== title) kept.add('title')
  }
  const text = {
    ...(changed.has('prompt') && typeof intent.prompt === 'string' ? { prompt: intent.prompt } : {}),
    ...(changed.has('title') && title ? { title } : {}),
  }
  Object.assign(meta, shotAuthorFields(intent))
  // 等模型或新节点时，创作者也能改稿。只保留这段时间实际改过的字段，仍消费本次候选版本。
  if (basis !== node || checked !== undefined) {
    const preserve = (start: Record<string, unknown>, live: Record<string, unknown>, update: Record<string, unknown>, parameter: boolean) => {
      const desired = parameter ? update : { ...live, ...update }
      const declared = parameter ? intent.candidate?.parameters ?? {} : live
      const fields = new Set([...Object.keys(live), ...Object.keys(desired), ...Object.keys(declared)])
      for (const field of fields) {
        if (parameter && MODEL_IDENTITY_META_KEYS.includes(field)) continue
        if (!(field in declared) && Object.is(live[field], desired[field])) continue
        const current = fieldStamp(live[field])
        const key = parameter ? 'parameters.' + field : field
        const intentKey = parameter ? 'param:' + field : field
        if (current === fieldStamp(desired[field])) {
          // 已保留的手改也不能在下一次改别处时，把候选值报成实值。
          if (next.fields[intentKey] && !changed.has(intentKey)
            && current !== fieldStamp(parameter ? full?.[field] : field === 'title' ? title : intent.prompt)) kept.add(key)
          continue
        }
        const prior = previous?.fields[intentKey]
        const own = prior === fingerprint(live[field])
        if (revised && own) continue
        const observed = checked?.fields[key]
        const queued = checked !== undefined && changed.has(intentKey)
          && (observed === undefined ? !own && (prior !== undefined || current !== null) : observed !== current)
        if (!queued && fieldStamp(start[field]) === current) continue
        if (field in live) update[field] = live[field]
        else delete update[field]
        kept.add(key)
      }
    }
    const body = (source: GenerationCanvasNode) => ({ prompt: source.prompt, title: source.title })
    preserve(body(basis), body(node), text, false)
    if (!keepModel) preserve(basis.meta ?? {}, currentMeta, meta, true)
    if (changed.has('references')) {
      const from = (!revised && checked?.fields.references) || fieldStamp(readReferenceList(basis.meta))
      if (from !== fieldStamp(readReferenceList(currentMeta))) kept.add('references')
    }
  }
  inTxn(() => useGenerationCanvasStore.getState().updateNode(nodeId, {
    ...text, meta: { ...meta, ...stamp, ...intentStampMeta(intent, previous?.anchors) },
  }))
  const refs = intent.candidate?.references ?? []
  if (changed.has('references') && !kept.has('references')) {
    const before = new Set(previous?.references ?? [])
    const after = new Set(next.references)
    removeLandedReferences(nodeId, [...before].filter(key => !after.has(key)), inTxn)
    placeLandedReferences(nodeId, refs.filter(ref => !before.has(referenceKey(ref))), inTxn)
  }
  // Re-evaluate follow-up revisions too. A real edge can supply a candidate without a local upload.
  const { nodes, edges } = useGenerationCanvasStore.getState()
  const actual = nodes.find(item => item.id === nodeId)
  if (actual && !kept.has('references')) {
    const present = refs.length ? nodeReferenceUrls(actual, nodes, edges) : undefined
    if ((present && refs.some(ref => !present.has(ref.url)))
      || readReferenceList(actual.meta).some(url => !refs.some(ref => ref.url === url))) kept.add('references')
  }
  return [...kept]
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
