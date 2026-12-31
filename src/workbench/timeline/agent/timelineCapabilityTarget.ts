import {
  TIMELINE_DIFF_ENTRY_LIMIT,
  type TimelineEditPlanInput,
  type TimelineReadInput,
} from '../../../../electron/shared/agentCapabilities/timelineRead'
import type {
  TimelineWriteInput,
  TimelineWriteResult,
} from '../../../../electron/shared/agentCapabilities/timelineWrite'
import { makeChangeId, parseChangeId } from '../../../../electron/shared/agentCapabilities/changeId'
import { SurfacePortWireError } from '../../../../electron/shared/surfacePortBinding'
import { requireCapabilityProjectId } from '../../capability/capabilityProjectBinding'
import { capabilityOfAdoptedNode, trackTimelineAdopted } from '../../adoption/adoptGenerationNode'
import { createWorkbenchAdoptionPorts, readWorkbenchTimeline, readWorkbenchTimelineSnapshot } from '../../adoption/adoptionStorePorts'
import { useWorkbenchStore } from '../../workbenchStore'
import { isLookingBack, withFilmShape } from '../timelineCommit'
import {
  applyTimelineOperations,
  editTimeline,
  normalizeKernelTimeline,
  timelineRevision,
  validateTimeline,
  type TimelineEditResult,
} from '../kernel/timelineKernel'
import { viewedAspect } from '../composition'
import { computeTimelineDuration } from '../timelineMath'
import type { TimelineClip, TimelineState, TimelineTextClip } from '../timelineTypes'
import type { PreviewAspectRatio } from '../../workbenchTypes'
import { layerOf } from '../kernel/timelineClips'
import { byStart, type Span } from '../kernel/timelineGeometry'
import { LANE_MODEL_OUTPUT_MAX_BYTES } from '../../../../electron/shared/agentLane/laneContracts'
import { isDefaultFraming, resolveClipFraming } from '../clipFraming'
import { isFramableClip } from '../framingTarget'
import { isPortrait } from '../kernel/timelineReading'
import { DEFAULT_TEXT_POSITION, resolveOverlayTransform } from '../textLayout'
import { DEFAULT_TEXT_FONT_ID, normalizeTextFontId } from '../textFonts'
import { isDefaultClipAudio, resolveClipAudio } from '../clipAudio'
import { liveTimelineAgentStep, rememberTimelineAgentEdit } from './timelineAgentEdits'
import { goBackToCut } from '../versions/goBackToCut'
import { openVersionKeeper } from '../versions/timelineVersionKeeper'
import { useTimelineVersionStore } from '../versions/timelineVersionStore'
import { landingFrame } from './timelinePlanPreview'
import { changesOf, type TimelineAgentUndoMetadata } from '../../history/historyMiddleware'
import { runProposalUndoByChangeId } from '../../generationCanvas/agent/proposalUndo'
import { planStoryboardTimeline } from '../../generationCanvas/agent/storyboardTimelinePlan'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import type { TimelineDiagnostic } from '../kernel/timelineInspect'
import { readImageAspectRatio, readVideoMetadata } from '../../../media/videoDurationProbe'
import { remapOrigin, resolveTimelinePlan, type ResolvedTimelinePlan } from './resolveTimelinePlan'
import { isShotCategoryId, isValidShotIndex } from '../../../../electron/shared/canvas/shotNumbering'
import i18n from '../../../i18n'
import { formatStoryboardShotLabel, resolveDisplayShotLabel, storyboardLabelSource } from '../../generation/list/storyboardLabels'
import { selectFrameOwner } from '../../generation/list/useDisplayShotLabel'
import { selectCanvasNodeById } from '../../generationCanvas/store/canvasNodeGenerationIndex'
import { readingTime, timelineReading, type ShotName } from './timelineReading'
import { timelineNotes, timelineReceipt } from './timelineReceipt'

type JsonRecord = Record<string, unknown>

type TimelineCapabilityTarget = Readonly<{ kind: 'timeline'; clipIds: readonly string[] }>
type TimelineCapabilityPreconditions = Readonly<{ timeline: Readonly<{ revision: string }> }>
export type TimelineWriteTargetExecution = Readonly<{
  /**
   * 已校验的 lease 项目（MCP 路）。到得了这里就说明它**已经**是 Nomi 打开的那个项目
   * ——不匹配在 capabilityApplyHandler 的项目身份闸就被点名拒了。这里用它而不是再去问一次
   * GUI，是为了收据/撤销元数据的项目身份来自 lease 这一个源，不再从 GUI 状态二次推断。
   * 应用内 Surface 端口：coordinator 按已验证 binding 下发。没有「缺省读 GUI 当前项目」。
   */
  projectId: string
  input: TimelineWriteInput
  target: TimelineCapabilityTarget
  preconditions: TimelineCapabilityPreconditions
  receiptProposalId: string
  approvalId: string
  actionHash: string
  /** 应用内 Agent 的回合编号；同一轮里的改动合成一步撤销。外部客户端没有。 */
  turnId?: string
  signal: AbortSignal
  assertCurrent(): void
}>

/** 收据/撤销元数据的项目身份：只认请求显式带来的项目（lease 或 coordinator 下发）。 */
function writeProjectId(request: TimelineWriteTargetExecution): string {
  try {
    return requireCapabilityProjectId(request.projectId, 'project_scope_required')
  } catch {
    return ''
  }
}

function assertExecutionCurrent(request: TimelineWriteTargetExecution): void {
  if (request.signal.aborted) throw new SurfacePortWireError('capability_cancelled')
  request.assertCurrent()
}

const utf8Encoder = new TextEncoder()
const utf8Bytes = (text: string): number => utf8Encoder.encode(text).length
const PAGINATION_ENVELOPE_MARGIN_BYTES = 1024
const TRUNCATED_FIELD_SUFFIX = '…[truncated]'
const compareCodeUnit = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0)

function truncationNotice(path: 'diagnostics' | 'transitions', shown: number, total: number): TimelineDiagnostic {
  return {
    code: 'read_page_truncated',
    severity: 'warning',
    path,
    message: `Showing ${shown} of ${total} ${path} (omitted ${total - shown} to fit page byte limit).`,
  }
}

/** 按 JSON UTF-8 字节上限二分截断字符串，避免拆开代理对或误估转义字节。 */
function truncateStringField(item: JsonRecord, key: 'text' | 'label', maxItemBytes: number): string {
  const raw = item[key] as string
  let low = 0
  let high = raw.length
  while (low < high) {
    let mid = Math.ceil((low + high) / 2)
    if (mid < raw.length && raw.charCodeAt(mid - 1) >= 0xd800 && raw.charCodeAt(mid - 1) <= 0xdbff) mid -= 1
    if (mid <= low) break
    if (utf8Bytes(JSON.stringify({ ...item, [key]: raw.slice(0, mid) + TRUNCATED_FIELD_SUFFIX })) <= maxItemBytes) {
      low = mid
    } else {
      high = mid - 1
    }
  }
  return raw.slice(0, low) + TRUNCATED_FIELD_SUFFIX
}

function fitSingleItem(item: JsonRecord, maxItemBytes: number): JsonRecord {
  if (utf8Bytes(JSON.stringify(item)) <= maxItemBytes) return item
  const fitted: JsonRecord = { ...item }
  for (const key of ['text', 'label'] as const) {
    if (typeof fitted[key] !== 'string') continue
    if (utf8Bytes(JSON.stringify({ ...fitted, [key]: TRUNCATED_FIELD_SUFFIX })) <= maxItemBytes) {
      fitted[key] = truncateStringField(fitted, key, maxItemBytes)
      return fitted
    }
    fitted[key] = TRUNCATED_FIELD_SUFFIX
  }
  if (utf8Bytes(JSON.stringify(fitted)) <= maxItemBytes) return fitted
  throw new Error('read_timeline single item exceeds output byte limit')
}

function fitArrayWithinBytes<T>(
  entries: readonly T[],
  maxBytes: number,
  noticeReserveBytes: number,
): { kept: T[]; truncated: boolean } {
  if (entries.length === 0) return { kept: [], truncated: false }
  const kept: T[] = []
  let used = 2 // "[]"
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index]!
    const entryBytes = utf8Bytes(JSON.stringify(entry)) + (kept.length > 0 ? 1 : 0)
    const isLast = index === entries.length - 1
    const limit = isLast ? maxBytes : Math.max(0, maxBytes - noticeReserveBytes)
    if (used + entryBytes > limit) return { kept, truncated: true }
    kept.push(entry)
    used += entryBytes
  }
  return { kept, truncated: false }
}

type PagedItem = {
  kind: 'pictures' | 'sounds' | 'textClips'
  startFrame: number
  id: string
  item: JsonRecord
}

function compactClip(clip: TimelineClip, aspect: PreviewAspectRatio, layer: number | undefined): JsonRecord {
  const durationFrames = clip.endFrame - clip.startFrame
  const framing = isFramableClip(clip) ? resolveClipFraming(clip, aspect) : undefined
  const audio = clip.audio ? resolveClipAudio(clip.audio, durationFrames) : undefined
  return {
    id: clip.id,
    type: clip.type,
    sourceNodeId: clip.sourceNodeId,
    label: clip.label,
    startFrame: clip.startFrame,
    endFrame: clip.endFrame,
    durationFrames,
    ...(clip.type === 'image'
      ? { sourceWindow: null }
      : { sourceWindow: { startFrame: clip.offsetStartFrame, endFrame: clip.frameCount - clip.offsetEndFrame } }),
    ...(clip.text ? { text: clip.text } : {}),
    ...(layer ? { layer } : {}),
    ...(framing && !isDefaultFraming(framing) ? { framing } : {}),
    ...(audio && !isDefaultClipAudio(audio) ? { audio } : {}),
    sourceAvailable: Boolean(clip.url),
  }
}

function compactTextClip(clip: TimelineTextClip, portrait: boolean): JsonRecord {
  const { position, scale } = resolveOverlayTransform(clip, portrait)
  const defaultPosition = DEFAULT_TEXT_POSITION[clip.style]
  const fontFamily = normalizeTextFontId(clip.fontFamily) ?? DEFAULT_TEXT_FONT_ID
  return {
    id: clip.id,
    sourceNodeId: clip.sourceNodeId,
    text: clip.text,
    style: clip.style,
    ...(clip.look ? { look: clip.look } : {}),
    ...(position.x !== defaultPosition.x || position.y !== defaultPosition.y ? { position: { ...position } } : {}),
    ...(scale !== 1 ? { scale } : {}),
    ...(fontFamily !== DEFAULT_TEXT_FONT_ID ? { fontFamily } : {}),
    startFrame: clip.startFrame,
    endFrame: clip.endFrame,
  }
}

/** 只认同一次读取的分镜表和画布连线。来源删了、换了或不唯一时，不按排列位置猜镜号。 */
export function snapshotShotNames(): ShotName {
  const canvas = useGenerationCanvasStore.getState()
  const source = storyboardLabelSource(useWorkbenchStore.getState().storyboardDesignsByDocumentId)
  const t = i18n.t.bind(i18n)
  return id => {
    const node = selectCanvasNodeById(canvas, id)
    if (!node || !isShotCategoryId(node.categoryId) || node.meta?.productionShotRole === 'anchor') return undefined
    const owner = selectFrameOwner(canvas, node)
    if (owner?.meta?.productionShotRole === 'anchor') return undefined
    const label = resolveDisplayShotLabel(node, source, owner)
    if (!label || !isValidShotIndex(label.number) || (label.scoped && !label.designTitle)) return undefined
    const title = label.designTitle
    const designTitle = title.length > 80 ? Array.from(title).slice(0, 79).join('') + '…' : title
    return formatStoryboardShotLabel(t, { ...label, designTitle })
  }
}

/** 助手读到的黑边、字幕位置，是正在看的那种画幅里的。 */
function projectedItemsOf(timeline: TimelineState, shown: (item: Span) => boolean = () => true): PagedItem[] {
  const { tracks, textClips } = timeline
  const location = timelineReading(timeline, snapshotShotNames())
  const aspect = viewedAspect(timeline)
  const clips = tracks.flatMap((track) => track.clips.filter(shown).map((clip) => ({ clip, layer: layerOf(timeline, track.id) }))).sort((left, right) => byStart(left.clip, right.clip))
  const items: PagedItem[] = [
    ...clips.map(({ clip, layer }): PagedItem => ({
      kind: clip.type === 'audio' ? 'sounds' : 'pictures',
      startFrame: clip.startFrame,
      id: clip.id,
      item: { ...compactClip(clip, aspect, layer), ...location(clip) },
    })),
    ...textClips.filter(shown).map((clip): PagedItem => ({
      kind: 'textClips',
      startFrame: clip.startFrame,
      id: clip.id,
      item: { ...compactTextClip(clip, isPortrait(aspect)), ...location(clip) },
    })),
  ]
  return items.sort((left, right) =>
    left.startFrame - right.startFrame
    || compareCodeUnit(left.id, right.id)
    || compareCodeUnit(left.kind, right.kind))
}

/** 画面、声音、文字三列，各按先后排。图片和视频是同一条先后；叠着的写着第几层。 */
function contentsOf(timeline: TimelineState, shown: (item: Span) => boolean = () => true): JsonRecord {
  const buckets: Record<PagedItem['kind'], JsonRecord[]> = { pictures: [], sounds: [], textClips: [] }
  for (const entry of projectedItemsOf(timeline, shown)) buckets[entry.kind].push(entry.item)
  return buckets
}

function projectTimeline(timeline: TimelineState, offset = 0, paginate = false, beside: JsonRecord = {}): JsonRecord {
  const normalized = normalizeKernelTimeline(timeline)
  const validation = validateTimeline(normalized)
  const durationFrames = computeTimelineDuration(normalized)
  const start = Math.max(0, offset)
  const items = projectedItemsOf(normalized)
  const clock = readingTime(normalized.fps)
  const playhead = clock.seconds(normalized.playheadFrame)
  const base: JsonRecord = {
    revision: timelineRevision(normalized),
    fps: normalized.fps,
    aspectRatio: viewedAspect(normalized),
    scale: normalized.scale,
    playheadFrame: normalized.playheadFrame,
    durationFrames,
    ...clock.duration(durationFrames),
    ...(playhead ? { playheadSeconds: Number(playhead) } : {}),
    valid: validation.ok,
    pictures: [],
    sounds: [],
    textClips: [],
    transitions: [],
    ...beside,
  }
  if (!paginate) {
    if (!validation.ok) base.diagnostics = validation.diagnostics
    base.transitions = (normalized.transitions ?? []).map(({ unseen: _unseen, ...item }) => item)
    for (const entry of items) (base[entry.kind] as JsonRecord[]).push(entry.item)
    return base
  }
  const budget = LANE_MODEL_OUTPUT_MAX_BYTES - PAGINATION_ENVELOPE_MARGIN_BYTES
  const overhead = (target: JsonRecord): number => utf8Bytes(JSON.stringify({
    operation: 'read_timeline',
    ...target,
    remainingCount: items.length,
    nextOffset: items.length,
  }))
  if (start === 0) {
    const allDiagnostics = validation.ok ? [] : validation.diagnostics
    const allTransitions = (normalized.transitions ?? []).map(({ unseen: _unseen, ...item }) => item)
    const emptyBytes = overhead(base)
    const availableMetaBytes = Math.max(0, budget - emptyBytes)
    // 首屏仍有待翻页条目时，元数据最多占一半预算，避免转场或诊断饿死第 1 页导致游标不前进。
    const metaCap = items.length > 0 ? Math.floor(availableMetaBytes / 2) : availableMetaBytes
    const diagNoticeBytes = utf8Bytes(JSON.stringify(truncationNotice('diagnostics', allDiagnostics.length, allDiagnostics.length))) + 1
    const transNoticeBytes = utf8Bytes(JSON.stringify(truncationNotice('transitions', allTransitions.length, allTransitions.length))) + 1
    const diagnosticsKeyOverhead = allDiagnostics.length > 0 ? utf8Bytes(',"diagnostics":[]') : 0
    const fittedDiag = fitArrayWithinBytes(
      allDiagnostics,
      Math.max(0, metaCap - diagnosticsKeyOverhead),
      diagNoticeBytes,
    )
    const diagnostics: TimelineDiagnostic[] = [...fittedDiag.kept]
    if (fittedDiag.truncated) {
      diagnostics.push(truncationNotice('diagnostics', fittedDiag.kept.length, allDiagnostics.length))
    }
    const diagBytes = diagnostics.length > 0 ? utf8Bytes(JSON.stringify({ diagnostics })) - 1 : 0
    const remainingForTransitions = Math.max(0, metaCap - diagBytes - (diagnostics.length === 0 ? utf8Bytes(',"diagnostics":[]') : 0))
    const fittedTrans = fitArrayWithinBytes(allTransitions, remainingForTransitions, transNoticeBytes)
    if (fittedTrans.truncated) {
      diagnostics.push(truncationNotice('transitions', fittedTrans.kept.length, allTransitions.length))
    }
    if (diagnostics.length > 0) base.diagnostics = diagnostics
    base.transitions = fittedTrans.kept
  }
  let usedBytes = overhead(base)
  let count = 0
  for (let index = start; index < items.length; index++) {
    const entry = items[index]!
    const bucket = base[entry.kind] as JsonRecord[]
    const comma = bucket.length > 0 ? 1 : 0
    let candidate = entry.item
    let itemBytes = utf8Bytes(JSON.stringify(candidate)) + comma
    if (usedBytes + itemBytes > budget) {
      if (count > 0) break
      candidate = fitSingleItem(candidate, Math.max(0, budget - usedBytes - comma))
      itemBytes = utf8Bytes(JSON.stringify(candidate)) + comma
    }
    bucket.push(candidate)
    usedBytes += itemBytes
    count += 1
  }
  const end = start + count
  const remainingCount = Math.max(0, items.length - end)
  return {
    ...base,
    ...(remainingCount > 0 ? { remainingCount, nextOffset: end } : {}),
  }
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.entries(value as JsonRecord)
      .filter(([, entry]) => entry !== undefined)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => `${JSON.stringify(key)}:${stableJson(entry)}`)
      .join(',')}}`
  }
  return JSON.stringify(value)
}

type ApplyPlanInput = Extract<TimelineWriteInput, { operation: 'apply_edit_plan' }>
type InAppPlan = Omit<TimelineEditPlanInput, 'operations'> & Pick<ApplyPlanInput, 'operations' | 'from'>

function planSignature(plan: InAppPlan): string {
  return stableJson({ baseRevision: plan.baseRevision, summary: plan.summary, operations: plan.operations })
}

function projectTimelineDiff(diff: Readonly<{
  changed: boolean
  entries: readonly Readonly<{ path: string; before: unknown; after: unknown }>[]
}>) {
  const entries = diff.entries
    .filter((entry) => !/(?:^|\.)(?:url|thumbnailUrl)(?:$|\.)/.test(entry.path))
    .map((entry) => ({
      path: entry.path,
      change: entry.before === undefined
        ? 'added' as const
        : entry.after === undefined
          ? 'removed' as const
          : 'changed' as const,
    }))
  return {
    changed: diff.changed,
    totalEntryCount: entries.length,
    truncated: entries.length > TIMELINE_DIFF_ENTRY_LIMIT,
    entries: entries.slice(0, TIMELINE_DIFF_ENTRY_LIMIT),
  }
}

function originalDiagnostic(resolved: ResolvedTimelinePlan, entry: TimelineDiagnostic): TimelineDiagnostic {
  return resolved.ok ? remapOrigin(resolved.origins, entry) : entry
}

function originalCount(resolved: ResolvedTimelinePlan, result: TimelineEditResult, inputCount: number): number {
  if (!resolved.ok) return 0
  if (result.ok) return inputCount
  return resolved.origins[result.appliedOperationCount]?.operationIndex ?? 0
}

/**
 * 一次报全：做到哪一步停下的，后面还有哪几步点了不存在的编号，一起说。
 * 只查编号。位置要等前面的步骤做完才知道，不猜；编号要靠这一批前面的步骤才有的，也不算。
 */
function refusalsOf(operations: InAppPlan['operations'], resolved: ResolvedTimelinePlan, result: TimelineEditResult): TimelineDiagnostic[] {
  const first = resolved.ok || !result.ok
    ? result.diagnostics.map((entry) => originalDiagnostic(resolved, entry))
    : resolved.diagnostics
  if (first.every((entry) => entry.operationIndex === undefined)) return first
  const from = !result.ok && resolved.ok
    ? (resolved.origins[result.steps.length]?.operationIndex ?? operations.length) + 1
    : 0
  const coming = new Set<unknown>(operations.flatMap((operation) => operation.kind === 'place' ? operation.items.flatMap((item) => item.clipId ?? [])
    : operation.kind === 'split' ? operation.rightClipId ?? [] : operation.kind === 'text' && operation.action === 'add' ? operation.id : []))
  const later = operations.flatMap((operation, operationIndex) => {
    if (
      operationIndex < from ||
      operation.kind === 'place' ||
      operation.kind === 'place-voiceovers' ||
      first.some((entry) => entry.operationIndex === operationIndex) ||
      Object.values(operation).flat().some((value) => coming.has(value))
    ) return []
    const probe = operation.kind === 'replace' || operation.kind === 'replace-clip-audio'
      ? { kind: 'replace' as const, clipId: operation.clipId, sourceStartFrame: 0 }
      : operation
    const { diagnostics } = editTimeline(result.previewTimeline, [probe])
    return diagnostics.flatMap((entry) => entry.code.endsWith('_not_found') ? [{ ...entry, operationIndex }] : [])
  })
  return [...first, ...later].sort((left, right) => (left.operationIndex ?? 0) - (right.operationIndex ?? 0))
}

/** 改画幅时补量缺源比例的画面片段（只读、不改片段也不进版本号），让旧项目也能报出黑边片段。 */
async function measureMissingAspectRatios(timeline: TimelineState, signal: AbortSignal): Promise<ReadonlyMap<string, number>> {
  const missing = timeline.tracks
    .filter((track) => track.type === 'visual')
    .flatMap((track) => track.clips)
    .filter((clip) => clip.sourceAspectRatio === undefined && Boolean(clip.url))
  if (missing.length === 0) return new Map()
  const entries = await Promise.all(missing.map(async (clip): Promise<[string, number] | undefined> => {
    if (signal.aborted) return undefined
    const ratio = clip.type === 'image'
      ? await readImageAspectRatio(clip.url ?? '').catch(() => undefined)
      : (await readVideoMetadata(clip.url ?? '').catch(() => null))?.aspectRatio
    return ratio && Number.isFinite(ratio) && ratio > 0 ? [clip.id, ratio] : undefined
  }))
  return new Map(entries.flatMap((entry) => entry ? [entry] : []))
}

/** 试算一份计划：来源照样真去查，时间轴一处不动。 */
export async function previewTimelineEditPlan(plan: InAppPlan, { projectId, signal }: { projectId: string; signal: AbortSignal }): Promise<JsonRecord> {
  const snapshot = readWorkbenchTimeline()
  const resolved = await resolveTimelinePlan(plan.operations, { projectId, fps: snapshot.fps, signal, timeline: snapshot })
  const base = readWorkbenchTimeline()
  const result = applyTimelineOperations(base, resolved.ok ? resolved.operations : [], { expectedRevision: plan.baseRevision })
  const ok = resolved.ok && result.ok
  const sourceRatios = ok && resolved.operations.some((op) => op.kind === 'aspect')
    ? await measureMissingAspectRatios(result.previewTimeline, signal)
    : undefined
  return {
    operation: 'propose_edit_plan' as const,
    planId: plan.planId,
    summary: plan.summary,
    ok,
    validateOnly: true,
    baseRevision: plan.baseRevision,
    revision: result.revision,
    appliedOperationCount: originalCount(resolved, result, plan.operations.length),
    diagnostics: resolved.ok && result.ok
      ? timelineNotes(base, resolved.operations, result, undefined, sourceRatios).map((message) => ({ code: 'timeline_note', severity: 'warning' as const, path: 'timeline', message }))
      : refusalsOf(plan.operations, resolved, result),
    diff: projectTimelineDiff(result.diff),
    ...(ok ? { preview: projectTimeline(result.previewTimeline) } : {}),
  }
}

/** beside = 整条读回来时一起带上的（最近留过的几版），算进这一页的大小。 */
export function executeTimelineReadTarget(input: Exclude<TimelineReadInput, { operation: 'preview_timeline' | 'propose_edit_plan' }>, beside?: JsonRecord): JsonRecord {
  const timeline = input.operation === 'read_timeline' ? readWorkbenchTimelineSnapshot() : readWorkbenchTimeline()
  if (input.operation === 'read_timeline') {
    return { operation: input.operation, ...projectTimeline(timeline, input.offset ?? 0, true, beside) }
  }
  const time = readingTime(timeline.fps).range(input)
  return {
    operation: input.operation,
    revision: timelineRevision(timeline),
    ...(time ? { fps: timeline.fps, time } : {}),
    startFrame: input.startFrame,
    endFrame: input.endFrame,
    ...contentsOf(timeline, (item) => item.startFrame < input.endFrame && input.startFrame < item.endFrame),
  }
}

function failure(
  operation: 'apply_edit_plan',
  code: string,
  revision: string,
  extra?: JsonRecord,
): Extract<TimelineWriteResult, { operation: 'apply_edit_plan' }>
function failure(
  operation: 'undo_timeline_edit',
  code: string,
  revision: string,
  extra: JsonRecord & { undone: boolean },
): Extract<TimelineWriteResult, { operation: 'undo_timeline_edit' }>
function failure(
  operation: TimelineWriteInput['operation'],
  code: string,
  revision: string,
  extra: JsonRecord = {},
): TimelineWriteResult {
  return { operation, ok: false, revision, code, ...extra } as TimelineWriteResult
}

/** 拒绝时先说清是哪一步：应用内是模型自己填的那一处（「items[1]: 」），外部客户端是第几步（「Operation 2 (trim clip-b): 」）。 */
function operationName({ operations, from }: Extract<TimelineWriteInput, { operation: 'apply_edit_plan' }>, { operationIndex: index, path }: TimelineDiagnostic): string {
  const operation = index === undefined ? undefined : operations[index]
  if (operation && from) {
    const [own, ...items] = from[Number(index)]
    const written = items[Number(/\bitems\.(\d+)/.exec(path)?.[1])] ?? own
    return written && `${written}: `
  }
  return operation ? `Operation ${Number(index) + 1} (${[operation.kind, 'clipId' in operation ? operation.clipId : ''].filter(Boolean).join(' ')}): ` : ''
}

async function applyPlan(request: TimelineWriteTargetExecution & { input: Extract<TimelineWriteInput, { operation: 'apply_edit_plan' }> }): Promise<TimelineWriteResult> {
  const { input } = request
  const ports = createWorkbenchAdoptionPorts()
  const currentRevision = timelineRevision(ports.readTimeline())
  const projectId = writeProjectId(request)
  if (!projectId) return failure(input.operation, 'project_scope_required', currentRevision)
  if (request.preconditions.timeline.revision !== input.baseRevision) {
    return failure(input.operation, 'capability_target_stale', currentRevision)
  }

  const signature = planSignature(input)
  const stack = useWorkbenchStore.getState().timelineHistory.entries.pastStates
  const existing = [...stack]
    .reverse()
    .map(entry => entry.metadata)
    .find((metadata) => metadata?.projectId === projectId && metadata.planId === input.planId)
  if (existing && existing.planSignature !== signature) {
    return failure(input.operation, 'plan_id_conflict', currentRevision, { planId: input.planId })
  }

  const head = stack.at(-1)
  if (
    existing &&
    head?.value && head.metadata === existing &&
    existing.afterRevision === currentRevision &&
    existing.planSignature === signature
  ) {
    return {
      operation: input.operation,
      planId: input.planId,
      summary: input.summary,
      ok: true,
      applied: false,
      replayed: true,
      baseRevision: input.baseRevision,
      revision: currentRevision,
      appliedOperationCount: input.operations.length,
      changeId: existing.changeId,
      ...existing.receipt,
    }
  }

  const refused = (diagnostics: TimelineDiagnostic[], revision: string) => failure(input.operation, diagnostics[0]?.code ?? 'timeline_plan_invalid', revision, {
    planId: input.planId,
    diagnostics: diagnostics.map((entry) => ({ ...entry, message: `${operationName(input, entry)}${entry.message.replace(/[.]?$/, '.')}` })),
  })
  const snapshot = ports.readTimeline()
  const resolved = await resolveTimelinePlan(input.operations, { projectId, fps: snapshot.fps, signal: request.signal, timeline: snapshot })
  const sourceRatios = resolved.ok && resolved.operations.some((op) => op.kind === 'aspect')
    ? await measureMissingAspectRatios(ports.readTimeline(), request.signal)
    : undefined
  // 查来源要等文件打开；这期间项目可能换了、时间轴可能被手改了，都以现在的为准再核一次。
  assertExecutionCurrent(request)
  const base = ports.readTimeline()
  const result = applyTimelineOperations(base, resolved.ok ? resolved.operations : [], { expectedRevision: input.baseRevision })
  if (!resolved.ok || !result.ok) return refused(refusalsOf(input.operations, resolved, result), result.revision)
  // 什么都没变：内核交回的还是原来那一个。不记撤销、不动播放头，只把要的和没做到的说清楚。
  const unchanged = result.timeline === base
  const next = unchanged ? base : withFilmShape(base, result.timeline)
  const revision = timelineRevision(next)

  const { nodes, edges } = useGenerationCanvasStore.getState()
  const { activeCategoryId } = useWorkbenchStore.getState()
  const { operations } = resolved
  const receipt = timelineReceipt(
    base,
    next,
    operations,
    result,
    planStoryboardTimeline(nodes, edges, { categoryId: activeCategoryId }).units.map((unit) => unit.nodeId),
    sourceRatios,
    snapshotShotNames(),
  )
  const remember = () => {
    if (request.turnId) {
      rememberTimelineAgentEdit(request.receiptProposalId, {
        turnId: request.turnId,
        operations,
        states: [base, ...result.steps.slice(0, -1), next],
        ...(sourceRatios && sourceRatios.size > 0 ? { sourceRatios } : {}),
      })
    }
  }
  const done = {
    operation: input.operation, planId: input.planId, summary: input.summary, ok: true as const,
    baseRevision: input.baseRevision, revision, appliedOperationCount: input.operations.length, ...receipt,
  }
  if (unchanged) {
    remember()
    return { ...done, applied: false }
  }
  // 切到片子里本来就有的另一种画幅：和界面切视角一致，只改正在看的那种、不往撤销栈里压零版本号差的步骤。
  if (revision === input.baseRevision && viewedAspect(base) !== viewedAspect(next)) {
    useWorkbenchStore.getState().viewCompositionAspect(viewedAspect(next), 'master')
    remember()
    return { ...done, applied: true, replayed: false }
  }
  const changeId = makeChangeId('timeline', request.receiptProposalId)
  const metadata: TimelineAgentUndoMetadata = {
    projectId,
    planId: input.planId,
    planSignature: signature,
    beforeRevision: input.baseRevision,
    afterRevision: revision,
    changeId,
    receipt,
    receiptProposalId: request.receiptProposalId,
    approvalId: request.approvalId,
    actionHash: request.actionHash,
    ...(request.turnId ? { turnId: request.turnId } : {}),
  }
  try {
    ports.commitTimeline(next, base, metadata)
  } catch (error) {
    try { ports.restoreTimeline(base) } catch { /* preserve the original error */ }
    throw error
  }
  const landed = ports.readTimeline()
  if (timelineRevision(landed) !== revision) {
    const restored = ports.restoreTimeline(base)
    throw new Error(restored ? 'Timeline edit verification failed; changes were recovered' : 'Timeline edit verification failed; recovery is required')
  }
  const placed = operations.flatMap((operation) => operation.kind === 'place' ? operation.sequence : [])
  for (const { clip } of placed) trackTimelineAdopted(capabilityOfAdoptedNode(nodes.find(({ id }) => id === clip.sourceNodeId), clip.type), 'agent')
  remember()
  // 应用内 Agent 直接改：播放头带到这一轮第一处改动，和高亮读同一份名单。他正看着留过的一版，眼前就不跳。
  const step = request.turnId ? liveTimelineAgentStep() : undefined
  const frame = step && landingFrame(step.changes, landed)
  const eyes = useWorkbenchStore.getState()
  if (frame !== undefined && !isLookingBack(eyes)) eyes.setTimelinePlayhead(frame)
  return { ...done, applied: true, replayed: false, changeId }
}

type UndoRequest = TimelineWriteTargetExecution & { input: Extract<TimelineWriteInput, { operation: 'undo_timeline_edit' }> }

/** 编号是历史版本里的一行：走界面上「回到这版」那一个入口。换掉的那一版也留着，丢不了东西，所以不核版本号。 */
async function goBackToVersion(request: UndoRequest, projectId: string, id: string): Promise<TimelineWriteResult> {
  const { operation, changeId } = request.input
  const revision = () => timelineRevision(useWorkbenchStore.getState().timeline)
  const listed = openVersionKeeper()?.projectId === projectId && useTimelineVersionStore.getState().rows?.some((row) => row.id === id)
  if (!listed) return failure(operation, 'undo_token_invalid', revision(), { undone: false })
  assertExecutionCurrent(request)
  const previous = await goBackToCut(id)
  return { operation, ok: true, undone: true, revision: revision(), changeId, ...(previous && previous !== id ? { previousCut: makeChangeId('version', previous) } : {}) }
}

async function undoPlan(request: UndoRequest): Promise<TimelineWriteResult> {
  const { input } = request
  const state = useWorkbenchStore.getState()
  const currentRevision = timelineRevision(state.timeline)
  const requestedChangeId = input.changeId
  const parsedChangeId = parseChangeId(requestedChangeId)
  if (parsedChangeId?.kind === 'canvas') {
    const canvasChangeId = requestedChangeId
    try {
      runProposalUndoByChangeId(canvasChangeId)
      return {
        operation: input.operation,
        ok: true,
        undone: true,
        revision: currentRevision,
        changeId: canvasChangeId,
      }
    } catch (error) {
      const code = error && typeof error === 'object' && typeof (error as { code?: unknown }).code === 'string'
        ? (error as { code: string }).code
        : 'undo_conflict'
      // 画布那边说「没有这一条」，和时间轴的「编号对不上」是一回事，只留一个说法。
      return failure(input.operation, code === 'undo_change_not_found' ? 'undo_token_invalid' : code, currentRevision, { undone: false, changeId: canvasChangeId })
    }
  }
  if (parsedChangeId?.kind === 'storyboard') {
    const storyboardChangeId = requestedChangeId
    try {
      assertExecutionCurrent(request)
      const outcome = state.undoStoryboardChangeId(storyboardChangeId)
      if (!outcome.ok) return failure(input.operation, outcome.code, currentRevision, { undone: false, changeId: storyboardChangeId })
      return {
        operation: input.operation,
        ok: true,
        undone: true,
        revision: timelineRevision(useWorkbenchStore.getState().timeline),
        changeId: storyboardChangeId,
      }
    } catch {
      return failure(input.operation, 'undo_conflict', currentRevision, { undone: false, changeId: storyboardChangeId })
    }
  }
  const projectId = writeProjectId(request)
  if (!projectId) return failure(input.operation, 'project_scope_required', currentRevision, { undone: false })
  if (parsedChangeId?.kind === 'version') return goBackToVersion(request, projectId, parsedChangeId.id)
  const stack = state.timelineHistory.entries.pastStates
  const metadata = stack.at(-1)?.metadata
  if (!metadata || metadata.projectId !== projectId || !changesOf(metadata).includes(requestedChangeId)) {
    // 这一步还在历史里、只是上面压着别的改动（多半是创作者手改过）：编号是对的，是版本过期，不能让模型换编号重试。
    const buried = stack.some(entry => entry.metadata?.projectId === projectId && changesOf(entry.metadata).includes(requestedChangeId))
    return failure(input.operation, buried ? 'undo_stale_revision' : 'undo_token_invalid', currentRevision, { undone: false })
  }
  if (
    input.expectedRevision !== currentRevision ||
    request.preconditions.timeline.revision !== currentRevision ||
    metadata.afterRevision !== currentRevision
  ) {
    return failure(input.operation, 'undo_stale_revision', currentRevision, { undone: false })
  }
  assertExecutionCurrent(request)
  state.undoTimeline()
  const afterRevision = timelineRevision(useWorkbenchStore.getState().timeline)
  const undone = afterRevision === metadata.beforeRevision
  return {
    operation: input.operation,
    ok: undone,
    undone,
    revision: afterRevision,
    changeId: metadata.changeId,
    ...(undone ? {} : { code: 'undo_verification_failed' }),
  }
}

export async function executeTimelineWriteTarget(request: TimelineWriteTargetExecution): Promise<TimelineWriteResult> {
  assertExecutionCurrent(request)
  if (request.input.operation === 'apply_edit_plan') {
    return applyPlan(request as TimelineWriteTargetExecution & {
      input: Extract<TimelineWriteInput, { operation: 'apply_edit_plan' }>
    })
  }
  return undoPlan(request as UndoRequest)
}
