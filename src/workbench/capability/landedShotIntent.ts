import type { LandedWrite } from '../../../electron/shared/agentCapabilities/seenWrite'
// 节点是发出参数的唯一来源。上次落地的指纹用来找出本次改稿的差量，参考另记地址用于增删。
// 排队或等模型时再次手改的字段保留当前值，其余字段继续按差量落地。
import { stamp as fieldStamp } from '../../../electron/shared/agentCapabilities/seenWrite'
import type { CanvasLandingEdit } from '../../../electron/shared/agentLane/draftCanvasLanding'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { shotAuthorFields, type ShotAuthorFields } from '../../../electron/shared/generationShotEnvelope'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { buildPlannedNodeMeta, resolvePlannedParams, MODEL_IDENTITY_META_KEYS, nodeModelSelection } from '../../../electron/shared/canvas/plannedNodeMeta'
import { switchNodeModelRecord } from '../generationCanvas/nodes/nodeModelRecord'
import { archetypeForNode, edgeModeForReferenceRole } from '../generationCanvas/agent/referenceEdgeCapability'
import type { AgentModelEntry } from '../generationCanvas/agent/availableModels'
import { plannedInputFromCandidate, type LandedShotCandidate } from '../../../electron/shared/canvas/materializeShotCandidate'
import { CANDIDATE_META_KEYS } from '../generationCanvas/agent/candidateNodeMeta'
import { generationCanvasTools } from '../generationCanvas/agent/generationCanvasTools'
import { resolveReferenceSlots } from '../generationCanvas/runner/referenceSlots'
import { planReferenceProjection, type CandidateReferenceInput } from '../generationCanvas/model/referenceInputSlots'
import { readReferenceList, withReferenceList } from '../generationCanvas/nodes/controls/referenceList'
import { presentationTarget } from '../creation/storyboard/exec/storyboardNodeBinding'
import { hasUsableResult } from '../generationCanvas/runner/generationScopeFacts'
import { resultUrl } from '../generationCanvas/runner/referenceUrl'
import { ASPECT_EXPLICIT_META_KEY } from '../../../electron/shared/canvas/aspectExplicit'
import { ASPECT_RATIO_ALIAS_KEY, isAspectRatioControl } from '../generationCanvas/nodes/controls/parameterControlModel'
import { stableHash } from '../adoption/adoptionProposalKey'
import { resolveMentionReference } from '../generationCanvas/model/canvasReferenceConnection'
import { isVisualAnchorNode } from '../../../electron/shared/canvas/anchorBible'
import { isShotStillNode } from '../../../electron/shared/visualAnchorKind'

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
  if (candidate?.modelAuto) fields.modelAuto = fingerprint(true)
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
  return stampMeta(intentStampOf(intent), anchors)
}

function stampMeta(stamp: IntentStamp, anchors?: readonly string[]): Record<string, string> {
  return { [CANDIDATE_META_KEYS.candidateIntent]: JSON.stringify({ ...stamp, ...(anchors ? { anchors } : {}) }) }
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

/** 顺序取自发送用的实际槽。手排首尾只换边，节点对象与上传列表都可能完全没变。 */
function referenceState(node: GenerationCanvasNode) {
  const { nodes, edges } = useGenerationCanvasStore.getState()
  const local = readReferenceList(node.meta)
  const slots = edges.some(edge => edge.target === node.id) ? resolveReferenceSlots(node, nodes, edges) : []
  const connected = slots.flatMap(({ slotKind, fills }) =>
    fills.flatMap(({ origin, position, url }) => origin.type === 'edge' && url
      ? [{ slotKind, position, url, source: origin.sourceNodeId, mode: origin.semantic }] : []))
  const referenceListStamp = fieldStamp(connected.length ? { local, connected } : local)
  return { local, connected, referenceListStamp }
}

/** 每个旧键最多认领一个来源，优先匹配同一角色。核对与撤下旧图使用同一次匹配。 */
function referenceOwnership(previous: readonly string[], { local, connected }: ReturnType<typeof referenceState>) {
  const remaining = [...local]
  const available = [...connected]
  const owned: typeof connected = []
  const ordered: typeof connected = []
  const uploads: string[] = []
  let matches = true
  for (const key of previous) {
    const [url = '', , role] = key.split('\u0000')
    const explicit = role === 'first_frame' || role === 'last_frame'
    const exact = available.findIndex(edge => edge.url === url && (edge.slotKind === role || edge.mode === role))
    const index = exact >= 0 ? exact : available.findIndex(edge => edge.url === url)
    if (index < 0) {
      uploads.push(url)
      const i = remaining.indexOf(url)
      if (i >= 0) remaining.splice(i, 1)
      continue
    }
    if (explicit && exact < 0) matches = false
    const [matched] = available.splice(index, 1)
    owned.push(matched!)
    if (!explicit) ordered.push(matched!)
  }
  // 同角色参考按实际入槽顺序判定，具名首尾已按格匹配。无关锚和其它手接图不冒充旧候选。
  if (available.some(edge => owned.some(item => item.url === edge.url))) matches = false
  if (connected.filter(edge => ordered.includes(edge)).some((edge, i) => edge !== ordered[i])) matches = false
  return { matches: matches && fieldStamp(uploads) === fieldStamp(local), owned, remaining }
}

/** 画布上都说自己是这一镜的主卡。正常只有一张；他复制过就不止一张。 */
export const landedOriginals = (nodes: readonly GenerationCanvasNode[], operationId: string, shotId: string) =>
  nodes.filter(item => item.meta?.productionRunId === operationId && item.meta.productionShotId === shotId
    && !item.meta.storyboardDesignId && !item.meta.storyboardKeyframe && !item.regeneratedFrom && !item.derivedFrom)

// A retake belongs to one current original. The candidate revision may advance even when the user kept their prompt.
export function canvasOfferTarget(nodes: readonly GenerationCanvasNode[], operationId: string, shotId: string) {
  const [node, ...copies] = landedOriginals(nodes, operationId, shotId)
  if (!node || copies.length) return
  return { ...presentationTarget(shotId, node), hasResult: hasUsableResult(node), promptStamp: fieldStamp(node.prompt ?? '') ?? undefined }
}

export function inspectLandedReferences(node: GenerationCanvasNode) {
  const state = referenceState(node)
  const { local, connected, referenceListStamp } = state
  const previous = readIntentStamp(node.meta)
  if (previous ? referenceOwnership(previous.references, state).matches : !local.length && !connected.length) return { referenceListStamp }
  return { referenceListStamp, references: { node: fieldStamp(node.id), identities: local.map(fieldStamp), other: connected.map(fieldStamp) } }
}

/** 节点此刻和核对有关的几格。改稿前问画布、落地时记自己写了什么，都读这一份。 */
export function landedNodeLive(node: GenerationCanvasNode, parameterKeys: Iterable<string>): Record<string, unknown> & { prompt: string; title: string } {
  const selection = nodeModelSelection(node.meta)
  const keys = new Set(parameterKeys)
  // 切换档案会隐式重铺控件，核对方也要看见旧值。只读档案上的键，不把整份 meta 交给助手。
  const mode = archetypeForNode(node)?.modes.find(item => item.id === selection.model.modeId)
  for (const control of mode?.params ?? []) keys.add(control.key)
  return { prompt: node.prompt ?? '', title: node.title, ...inspectLandedReferences(node), ...selection,
    ...Object.fromEntries(Array.from(keys, key => ['parameters.' + key, node.meta?.[key]])) }
}

/** 一次同步写入前后各读一遍，只记这一下改动了的格子；`before` 缺 = 节点刚建出来。 */
export function recordLandedWrite(writes: Map<string, LandedWrite>, shotId: string, before: Record<string, unknown> | undefined, after: Record<string, unknown>): void {
  const entry = writes.get(shotId) ?? { shotId, created: !before, fields: [], live: {} }
  const fields = new Set(entry.fields)
  // 显式 5 → 缺省 5：画布数字未变，草稿与画布的组合值却变了。只补本次撤回且原值仍吻合的键。
  const intentKey = CANDIDATE_META_KEYS.candidateIntent
  const read = (snapshot?: Record<string, unknown>) => readIntentStamp({ [intentKey]: snapshot?.['parameters.' + intentKey] })
  const prior = read(before)
  const next = read(after)
  if (prior && next) for (const [key, value] of Object.entries(prior.fields)) {
    if (!key.startsWith('param:') || key in next.fields) continue
    const field = 'parameters.' + key.slice(6)
    if (value === fingerprint(before?.[field]) && Object.is(before?.[field], after[field])) {
      fields.add(field)
      entry.live[field] = after[field]
    }
  }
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
  keys.delete('references')
  const changed = new Set([...keys].filter(key => (previous?.fields ?? live)[key] !== next.fields[key]))
  const lastRequested = previous?.fields.references ?? fingerprint(previous?.references ?? [])
  if (lastRequested !== fingerprint(next.references)) changed.add('references')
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
      // 投影按地址找源节点，同一源可分别承担首、尾两格。边的去重仍由画布按来源与用途负责。
      generationCanvasTools.connect_nodes(plan.connect.flatMap(edge => {
        const url = resultUrl(state.nodes.find(source => source.id === edge.sourceNodeId)?.result)
        const modes = new Set(references.filter(ref => ref.url === url).map(ref => edgeModeForReferenceRole(ref.role)))
        return [...modes].map(mode => ({ source: edge.sourceNodeId, target: nodeId, mode }))
      }))
    }
  })
}

/** 改稿给的是有序整组。按上次实际摆入的份额移走再投影，手加的本地项、同源额外角色和其它镜不动。 */
function removeLandedReferences(nodeId: string, { remaining, owned }: ReturnType<typeof referenceOwnership>, inTxn: InTxn): void {
  const state = useGenerationCanvasStore.getState()
  const node = state.nodes.find(item => item.id === nodeId)
  if (!node) return
  const removeUploads = remaining.length !== readReferenceList(node.meta).length
  if (!removeUploads && !owned.length) return
  inTxn(() => {
    if (removeUploads) state.updateNode(nodeId, { meta: withReferenceList(node.meta ?? {}, remaining) })
    for (const fill of owned) {
      const edge = state.edges.find(item => item.target === nodeId && item.source === fill.source && item.mode === fill.mode)
      if (edge) state.disconnectEdge(edge.id)
    }
  })
}

/** 先选模型，再比较参数。创作者已换了模型时，候选档案和它的默认值都不能写入。 */
function revisionModel(
  basis: GenerationCanvasNode,
  node: GenerationCanvasNode,
  intent: LandedShotIntent,
  entryByKey: ReadonlyMap<string, AgentModelEntry>,
) {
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
  // 两头都是没人点名、宿主替他挑的：时长跨过 15 秒宿主会换一个。他在节点上挑过，这次换就不算数。
  const hisPick = previous?.fields.modelAuto && next.fields.modelAuto && currentMeta.modelAuto !== true
  const keepModel = hisPick || (!changed.has('model') && differentModel) || (switching && !(revised && ownChoice) && (
    (basis !== node && modelStamp !== nodeModelSelection(basis.meta).modelStamp)
    || (checked !== undefined && (selection === undefined ? !ownChoice : selection !== modelStamp))
  ))
  if (keepModel || preservedMode) kept.add('model')
  if (keepModel) for (const key of [...changed, ...Object.keys(next.fields)]) {
    if (key.startsWith('param:')) kept.add('parameters.' + key.slice(6))
  }
  const input = keepModel ? null : plannedInputFromCandidate(intent.candidate)
  const full = input ? buildPlannedNodeMeta(input, entryByKey) : undefined
  const targetModeId = switching && full ? nodeModelSelection(full).model.modeId : undefined
  const targetMode = targetModeId && full
    ? archetypeForNode({ ...node, meta: full })?.modes.find(item => item.id === targetModeId) : undefined
  const oldModes = full && changed.has('model') ? archetypeForNode(node)?.modes : undefined
  const oldMode = oldModes?.find(item => item.id === model.modeId)
  return { kind: node.kind, currentMeta, previous, next, changed, revised, kept, keepModel, full, input, oldModes, oldMode, targetMode }
}

type RevisionModel = ReturnType<typeof revisionModel>

function reviseControls(revision: RevisionModel) {
  const { currentMeta, next, changed, full, input, oldModes } = revision
  let meta: Record<string, unknown> = { ...currentMeta }
  if (changed.has('modelAuto') && !next.fields.modelAuto) delete meta.modelAuto
  if (full && changed.has('model')) {
    const oldAspectKeys = new Set<string>([ASPECT_EXPLICIT_META_KEY])
    // 切方式会保留隐藏参数，换模型时按旧档案各方式的控件选项认比例（size 也可能是清晰度）。
    for (const mode of oldModes ?? []) {
      for (const control of mode.params) {
        if (!isAspectRatioControl({ ...control, binding: 'parameter' })) continue
        oldAspectKeys.add(control.key)
        oldAspectKeys.add(ASPECT_RATIO_ALIAS_KEY)
      }
    }
    for (const key of oldAspectKeys) if (!(key in full)) delete meta[key]
    meta = switchNodeModelRecord(meta, full, revision.kind)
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
  return meta
}

/** 写回前按现场值逐项核对。手调参数只有仍被目标方式接受时才保留。 */
function preserveEdits(
  revision: RevisionModel,
  intent: LandedShotIntent,
  start: Record<string, unknown>,
  live: Record<string, unknown>,
  update: Record<string, unknown>,
  parameter: boolean,
) {
  const { previous, next, changed, revised, kept, targetMode, oldMode, full, input } = revision
  const { checked } = intent
  const title = intent.title?.trim()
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
    const implicit = parameter && targetMode?.params.some(control => control.key === field) && !changed.has(intentKey)
    const queued = checked !== undefined && (changed.has(intentKey) || implicit)
      && (observed === undefined ? !own && (prior !== undefined || current !== null) : observed !== current)
    // 核对前的手调也与现场戳相符。沿用旧参数时比上次意图，两版均缺省时比旧默认。
    const oldControl = implicit && prior === undefined ? oldMode?.params.find(control => control.key === field) : undefined
    const picked = implicit && current !== null && (prior === undefined
      ? oldControl && current !== fieldStamp(oldControl.defaultValue)
      : field !== input?.derivedVideoAspectKey && !own)
    if (!picked && !queued && fieldStamp(start[field]) === current) continue
    if (implicit && targetMode && field in live) {
      // 与 buildPlannedNodeMeta 使用相同的档案准入。发送前的方式切换会剥离时长，不能拿来判断时长是否合法。
      const { params } = resolvePlannedParams(targetMode.params, { [field]: live[field] })
      if (fieldStamp(params[field]) !== current) continue
    }
    if (field in live) update[field] = live[field]
    else delete update[field]
    kept.add(key)
  }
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
  const revision = revisionModel(basis, node, intent, entryByKey)
  const { previous, next, changed, revised, kept, keepModel, currentMeta, oldMode } = revision
  const { checked } = intent
  const meta = reviseControls(revision)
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
  // 保留等待期间的改动，以及换模型时早已手调的隐式控件。仍消费本次候选版本。
  if (basis !== node || checked !== undefined || oldMode) {
    const body = (source: GenerationCanvasNode) => ({ prompt: source.prompt, title: source.title })
    preserveEdits(revision, intent, body(basis), body(node), text, false)
    if (!keepModel) preserveEdits(revision, intent, basis.meta ?? {}, currentMeta, meta, true)
  }
  const refs = intent.candidate?.references ?? []
  const replacing = changed.has('references')
  const current = referenceState(node)
  const priorRefs = previous?.references ?? []
  const ownership = referenceOwnership(priorRefs, current)
  const observed = !revised && checked?.fields.references
  const start = readReferenceList(basis.meta)
  const changedDuringWait = current.connected.length || priorRefs.length > start.length
    ? !ownership.matches : fieldStamp(start) !== current.referenceListStamp
  if (replacing && (observed ? observed !== current.referenceListStamp : changedDuringWait)) kept.add('references')

  // 消费本次候选版本。被保留时，字段戳记住请求以防下一次改标题时重放，引用键仍由真正放入的图持有。
  const deferred = kept.has('references') || (!replacing && previous?.fields.references)
  const applied = deferred
    ? { ...next, fields: { ...next.fields, references: fingerprint(next.references) }, references: priorRefs }
    : next
  inTxn(() => useGenerationCanvasStore.getState().updateNode(nodeId, {
    ...text, meta: { ...meta, ...stamp, ...stampMeta(applied, previous?.anchors) },
  }))
  if (replacing && !kept.has('references')) {
    removeLandedReferences(nodeId, ownership, inTxn)
    placeLandedReferences(nodeId, refs, inTxn)
  }
  const actual = useGenerationCanvasStore.getState().nodes.find(item => item.id === nodeId)
  if (actual && !referenceOwnership(next.references, referenceState(actual)).matches) kept.add('references')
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
      if (!sourceId || !source || !target || !(isVisualAnchorNode(source) || isShotStillNode(source))) continue
      // 这一对已经有边（出图桥先连的、用户手拖的）：认它，不再连第二条；也不记进「Agent 连的」，之后拆锚时不动它。
      if (state.edges.some((edge) => edge.source === sourceId && edge.target === input.nodeId)) continue
      const route = resolveMentionReference(target, state.nodes, state.edges, 'image')
      // 静帧就是这一镜的首帧：模型没有参考图格，按首帧接。参考卡不顶首帧，照旧不连。
      const edgeMode = route.ok ? route.edgeMode : isShotStillNode(source) && route.reason === 'unsupported' ? 'first_frame' : undefined
      if (!edgeMode) continue
      const outcome = generationCanvasTools.connect_nodes([{ source: sourceId, target: input.nodeId, mode: edgeMode }])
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
