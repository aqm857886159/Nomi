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
import { createWorkbenchAdoptionPorts, readWorkbenchTimeline, readWorkbenchTimelineSnapshot } from '../../adoption/adoptionStorePorts'
import { useWorkbenchStore } from '../../workbenchStore'
import {
  applyTimelineOperations,
  normalizeKernelTimeline,
  timelineRevision,
  validateTimeline,
} from '../kernel/timelineKernel'
import { savedTrackType, type TimelineState, type TimelineTextClip, type TimelineTrack } from '../timelineTypes'
import { resolveClipFraming } from '../clipFraming'
import { isFramableClip } from '../framingTarget'
import { resolveOverlayTransform } from '../textLayout'
import { DEFAULT_TEXT_FONT_ID, normalizeTextFontId } from '../textFonts'
import { resolveClipAudio } from '../clipAudio'
import { computeTimelineDuration } from '../timelineMath'
import { liveTimelineAgentStep, rememberTimelineAgentEdit } from './timelineAgentEdits'
import { timelineEditBands, timelinePlanOperations } from './timelinePlanPreview'
import { ownsChangeId, type TimelineAgentUndoMetadata } from '../../history/historyMiddleware'
import { runProposalUndoByChangeId } from '../../generationCanvas/agent/proposalUndo'

type JsonRecord = Record<string, unknown>

/** 改完带创作者看哪一帧：第一处改动；那里已经没有片子了就停在剩下片子的最后一帧（删光停在 0）。片长以内的空隙照停。 */
function landingFrame(before: TimelineState, after: TimelineState, operations: Parameters<typeof timelineEditBands>[2]): number {
  const changedAt = timelineEditBands(before, after, operations)[0]?.startFrame ?? 0
  return Math.max(0, Math.min(changedAt, computeTimelineDuration(after) - 1))
}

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

function compactClip(clip: TimelineTrack['clips'][number], trackId: string): JsonRecord {
  return {
    id: clip.id,
    type: clip.type,
    trackId,
    sourceNodeId: clip.sourceNodeId,
    label: clip.label,
    startFrame: clip.startFrame,
    endFrame: clip.endFrame,
    durationFrames: clip.endFrame - clip.startFrame,
    ...(clip.type === 'image'
      ? { sourceWindow: null }
      : { sourceWindow: { startFrame: clip.offsetStartFrame, endFrame: clip.frameCount - clip.offsetEndFrame } }),
    ...(clip.text ? { text: clip.text } : {}),
    ...(isFramableClip(clip) ? { framing: resolveClipFraming(clip) } : {}),
    ...(clip.audio ? { audio: resolveClipAudio(clip.audio, clip.endFrame - clip.startFrame) } : {}),
    sourceAvailable: Boolean(clip.url),
  }
}

function compactTextClip(clip: TimelineTextClip): JsonRecord {
  const { position, scale } = resolveOverlayTransform(clip)
  return {
    id: clip.id,
    sourceNodeId: clip.sourceNodeId,
    text: clip.text,
    style: clip.style,
    position: { ...position },
    scale,
    fontFamily: normalizeTextFontId(clip.fontFamily) ?? DEFAULT_TEXT_FONT_ID,
    startFrame: clip.startFrame,
    endFrame: clip.endFrame,
  }
}

function projectTimeline(timeline: TimelineState): JsonRecord {
  const normalized = normalizeKernelTimeline(timeline)
  const validation = validateTimeline(normalized)
  const durationFrames = Math.max(
    0,
    ...normalized.tracks.flatMap((track) => track.clips.map((clip) => clip.endFrame)),
    ...normalized.textClips.map((clip) => clip.endFrame),
  )
  return {
    revision: timelineRevision(normalized),
    fps: normalized.fps,
    scale: normalized.scale,
    playheadFrame: normalized.playheadFrame,
    durationFrames,
    valid: validation.ok,
    ...(validation.ok ? {} : { diagnostics: validation.diagnostics }),
    tracks: normalized.tracks.map((track) => ({
      id: track.id,
      type: savedTrackType(track),
      label: track.label,
      clips: track.clips.map((clip) => compactClip(clip, track.id)),
    })),
    textClips: normalized.textClips.map(compactTextClip),
    transitions: normalized.transitions ?? [],
  }
}

function intersects(startFrame: number, endFrame: number, rangeStart: number, rangeEnd: number): boolean {
  return startFrame < rangeEnd && rangeStart < endFrame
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

function planSignature(plan: TimelineEditPlanInput): string {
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

function previewPlan(plan: TimelineEditPlanInput, base: TimelineState) {
  const result = applyTimelineOperations(base, plan.operations, {
    expectedRevision: plan.baseRevision,
    validateOnly: true,
  })
  return {
    operation: 'propose_edit_plan' as const,
    planId: plan.planId,
    summary: plan.summary,
    ok: result.ok,
    validateOnly: true,
    baseRevision: plan.baseRevision,
    revision: result.revision,
    appliedOperationCount: result.appliedOperationCount,
    diagnostics: result.diagnostics,
    diff: projectTimelineDiff(result.diff),
    ...(result.ok ? { preview: projectTimeline(result.previewTimeline) } : {}),
  }
}

export function executeTimelineReadTarget(input: Exclude<TimelineReadInput, { operation: 'preview_timeline' }>): JsonRecord {
  const timeline = input.operation === 'read_timeline' ? readWorkbenchTimelineSnapshot() : readWorkbenchTimeline()
  if (input.operation === 'read_timeline') {
    return { operation: input.operation, ...projectTimeline(timeline) }
  }
  if (input.operation === 'inspect_timeline_range') {
    return {
      operation: input.operation,
      revision: timelineRevision(timeline),
      startFrame: input.startFrame,
      endFrame: input.endFrame,
      tracks: timeline.tracks.map((track) => ({
        id: track.id,
        type: savedTrackType(track),
        clips: track.clips
          .filter((clip) => intersects(clip.startFrame, clip.endFrame, input.startFrame, input.endFrame))
          .map((clip) => compactClip(clip, track.id)),
      })),
      textClips: timeline.textClips
        .filter((clip) => intersects(clip.startFrame, clip.endFrame, input.startFrame, input.endFrame))
        .map(compactTextClip),
    }
  }
  return previewPlan(input, timeline)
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

function applyPlan(request: TimelineWriteTargetExecution & { input: Extract<TimelineWriteInput, { operation: 'apply_edit_plan' }> }): TimelineWriteResult {
  const { input } = request
  const ports = createWorkbenchAdoptionPorts()
  const base = ports.readTimeline()
  const currentRevision = timelineRevision(base)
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
    const replayPreview = previewPlan(input, head.value)
    return {
      operation: input.operation,
      planId: input.planId,
      summary: input.summary,
      ok: true,
      applied: false,
      replayed: true,
      validateOnly: replayPreview.validateOnly,
      baseRevision: input.baseRevision,
      revision: currentRevision,
      appliedOperationCount: replayPreview.appliedOperationCount,
      diagnostics: replayPreview.diagnostics,
      diff: replayPreview.diff,
      changeId: existing.changeId,
    }
  }

  const result = applyTimelineOperations(base, input.operations, {
    expectedRevision: input.baseRevision,
  })
  if (!result.ok) {
    return failure(input.operation, result.diagnostics[0]?.code ?? 'timeline_plan_invalid', result.revision, {
      planId: input.planId,
      diagnostics: result.diagnostics,
      diff: projectTimelineDiff(result.diff),
    })
  }

  const changeId = makeChangeId('timeline', request.receiptProposalId)
  const metadata: TimelineAgentUndoMetadata = {
    projectId,
    planId: input.planId,
    planSignature: signature,
    beforeRevision: currentRevision,
    afterRevision: result.revision,
    changeId,
    receiptProposalId: request.receiptProposalId,
    approvalId: request.approvalId,
    actionHash: request.actionHash,
    ...(request.turnId ? { turnId: request.turnId } : {}),
  }
  assertExecutionCurrent(request)
  try {
    ports.commitTimeline(result.timeline, base, metadata)
  } catch (error) {
    try { ports.restoreTimeline(base) } catch { /* preserve the original error */ }
    throw error
  }
  const landed = ports.readTimeline()
  if (timelineRevision(landed) !== result.revision) {
    const restored = ports.restoreTimeline(base)
    throw new Error(restored ? 'Timeline edit verification failed; changes were recovered' : 'Timeline edit verification failed; recovery is required')
  }
  if (request.turnId) {
    // 应用内 Agent 直接改：这一次记给它的回执；播放头带到这一轮第一处改动（和高亮同一个「改之前」）。
    const operations = timelinePlanOperations(input.operations)
    rememberTimelineAgentEdit(request.receiptProposalId, base, operations, landingFrame(base, landed, operations))
    const step = liveTimelineAgentStep()
    useWorkbenchStore.getState().setTimelinePlayhead(landingFrame(step?.before ?? base, landed, step?.operations ?? operations))
  }
  return {
    operation: input.operation,
    planId: input.planId,
    summary: input.summary,
    ok: true,
    applied: true,
    replayed: false,
    baseRevision: input.baseRevision,
    revision: result.revision,
    appliedOperationCount: result.appliedOperationCount,
    diagnostics: result.diagnostics,
    diff: projectTimelineDiff(result.diff),
    changeId,
  }
}

function undoPlan(request: TimelineWriteTargetExecution & { input: Extract<TimelineWriteInput, { operation: 'undo_timeline_edit' }> }): TimelineWriteResult {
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
      return failure(input.operation, code, currentRevision, { undone: false, changeId: canvasChangeId })
    }
  }
  const projectId = writeProjectId(request)
  if (!projectId) return failure(input.operation, 'project_scope_required', currentRevision, { undone: false })
  const stack = state.timelineHistory.entries.pastStates
  const metadata = stack.at(-1)?.metadata
  if (!metadata || metadata.projectId !== projectId || !ownsChangeId(metadata, requestedChangeId)) {
    // 这一步还在历史里、只是上面压着别的改动（多半是创作者手改过）：编号是对的，是版本过期，不能让模型换编号重试。
    const buried = stack.some(entry => entry.metadata?.projectId === projectId && ownsChangeId(entry.metadata, requestedChangeId))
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

export function executeTimelineWriteTarget(request: TimelineWriteTargetExecution): TimelineWriteResult {
  assertExecutionCurrent(request)
  if (request.input.operation === 'apply_edit_plan') {
    return applyPlan(request as TimelineWriteTargetExecution & {
      input: Extract<TimelineWriteInput, { operation: 'apply_edit_plan' }>
    })
  }
  return undoPlan(request as TimelineWriteTargetExecution & {
    input: Extract<TimelineWriteInput, { operation: 'undo_timeline_edit' }>
  })
}
