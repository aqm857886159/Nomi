import { resolveClipFraming, isFramableClip } from './clipFraming'
import { resolveOverlayTransform } from './textLayout'
import { DEFAULT_TEXT_FONT_ID, normalizeTextFontId } from './textFonts'
import { TIMELINE_DIFF_ENTRY_LIMIT, timelineReadSemanticInputSchema, timelineEditPlanSchema, type TimelineEditPlanInput, type TimelineReadInput } from '../agentCapabilities/timelineRead'
import { timelineWriteSemanticInputSchema, type TimelineWriteInput, type TimelineWriteResult } from '../agentCapabilities/timelineWrite'
import { SurfacePortWireError } from '../surfacePortBinding'
import { validLaneReceiptId } from '../agentLane/laneReceiptAuthority'
import type { CanvasWriteApprovalAuthority } from '../agentCapabilities/transportContracts'
import { makeChangeId } from '../agentCapabilities/changeId'
import {
  applyTimelineOperations,
  normalizeKernelTimeline,
  timelineRevision,
  validateTimeline,
  type TimelineOperation,
} from './kernel/timelineKernel'
import type { TimelineState, TimelineTextClip, TimelineTrack } from './timelineTypes'
import { resolveClipAudio } from './clipAudio'

type JsonRecord = Record<string, unknown>

export type TimelineAgentUndoMetadata = Readonly<{
  projectId: string
  planId: string
  planSignature: string
  beforeRevision: string
  afterRevision: string
  undoToken: string
  changeId?: string
  receiptProposalId: string
  approvalId: string
  actionHash: string
}>

export type TimelineHistoryFrame = Readonly<{ value?: TimelineState; metadata?: TimelineAgentUndoMetadata }>
type TimelineDecision =
  | { kind: 'unchanged'; result: TimelineWriteResult }
  | { kind: 'apply' | 'undo'; result: TimelineWriteResult; timeline: TimelineState; metadata: TimelineAgentUndoMetadata }

type TimelineWriteRequest = CanvasWriteApprovalAuthority & Readonly<{
  projectId: string
  input: TimelineWriteInput
  preconditions: { timeline: { revision: string } }
}>

/** Convert the MCP envelope to the same validated domain operations on disk and in the editor. */
export function parseTimelineRequest(method: 'timeline.read' | 'timeline.write', params: JsonRecord):
  | { kind: 'read'; input: TimelineReadInput }
  | { kind: 'write'; input: TimelineWriteInput; revision: string; authority: CanvasWriteApprovalAuthority } {
  if (method === 'timeline.read') {
    const { operation = 'read_timeline', startFrame, endFrame } = params
    const input = operation === 'inspect_timeline_range' ? { operation, startFrame, endFrame }
      : operation === 'preview_timeline' ? { operation, frame: params.frame } : { operation }
    return { kind: 'read', input: timelineReadSemanticInputSchema.parse(input) }
  }
  if (params.operation === 'preview') {
    return { kind: 'read', input: { operation: 'propose_edit_plan', ...timelineEditPlanSchema.parse(params.plan) } }
  }
  const { receiptProposalId, approvalId, actionHash } = params
  if (!validLaneReceiptId(receiptProposalId) || !validLaneReceiptId(approvalId) || !validLaneReceiptId(actionHash)) {
    throw new SurfacePortWireError('capability_receipt_unresolved')
  }
  const input = timelineWriteSemanticInputSchema.parse(params.operation === 'apply'
    ? { operation: 'apply_edit_plan', ...timelineEditPlanSchema.parse(params.plan) }
    : { operation: params.operation === 'undo' ? 'undo_timeline_edit' : undefined, undoToken: params.undoToken, expectedRevision: params.expectedRevision, reason: params.reason })
  return { kind: 'write', input, authority: { receiptProposalId, approvalId, actionHash }, revision: input.operation === 'apply_edit_plan' ? input.baseRevision : input.expectedRevision ?? '' }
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
      type: track.type,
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
  const result = applyTimelineOperations(base, plan.operations as TimelineOperation[], {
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

export function readTimelineCapability(input: Exclude<TimelineReadInput, { operation: 'preview_timeline' }>, timeline: TimelineState): JsonRecord {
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
        type: track.type,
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

/** Pure transaction. Adapters may only persist the checked target or return the unchanged response. */
export function prepareTimelineWrite(request: TimelineWriteRequest, base: TimelineState, stack: readonly TimelineHistoryFrame[]): TimelineDecision {
  const { input, projectId } = request
  const currentRevision = timelineRevision(base)
  if (input.operation === 'undo_timeline_edit') {
    const failUndo = (code: string): TimelineDecision => ({
      kind: 'unchanged', result: { operation: input.operation, ok: false, undone: false, code, revision: currentRevision },
    })
    if (!projectId) return failUndo('project_scope_required')
    const head = stack.at(-1)
    const metadata = head?.metadata
    const requested = input.changeId ?? input.undoToken
    if (!head?.value || !metadata || metadata.projectId !== projectId || !requested ||
        (metadata.changeId !== requested && metadata.undoToken !== requested)) return failUndo('undo_token_invalid')
    if (input.expectedRevision !== currentRevision || request.preconditions.timeline.revision !== currentRevision ||
        metadata.afterRevision !== currentRevision) return failUndo('undo_stale_revision')
    if (timelineRevision(head.value) !== metadata.beforeRevision) return failUndo('undo_verification_failed')
    return {
      kind: 'undo', timeline: head.value, metadata,
      result: { operation: input.operation, ok: true, undone: true, revision: metadata.beforeRevision,
        changeId: metadata.changeId ?? makeChangeId('timeline', metadata.receiptProposalId) },
    }
  }

  const fail = (code: string, extra: JsonRecord = {}): TimelineDecision => ({
    kind: 'unchanged', result: { operation: input.operation, ok: false, code, revision: currentRevision, ...extra },
  })
  if (!projectId) return fail('project_scope_required')
  if (request.preconditions.timeline.revision !== input.baseRevision) return fail('capability_target_stale')

  const signature = planSignature(input)
  const existing = [...stack]
    .reverse()
    .map(entry => entry.metadata)
    .find((metadata) => metadata?.projectId === projectId && metadata.planId === input.planId)
  if (existing && existing.planSignature !== signature) {
    return fail('plan_id_conflict', { planId: input.planId })
  }

  const head = stack.at(-1)
  if (
    existing &&
    head?.value && head.metadata === existing &&
    existing.afterRevision === currentRevision &&
    existing.planSignature === signature
  ) {
    const replayPreview = previewPlan(input, head.value)
    return { kind: 'unchanged', result: {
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
      undoToken: existing.undoToken,
      changeId: existing.changeId ?? makeChangeId('timeline', existing.receiptProposalId),
    } }
  }

  const result = applyTimelineOperations(base, input.operations as TimelineOperation[], {
    expectedRevision: input.baseRevision,
  })
  if (!result.ok) {
    return fail(result.diagnostics[0]?.code ?? 'timeline_plan_invalid', {
      revision: result.revision,
      planId: input.planId,
      diagnostics: result.diagnostics,
      diff: projectTimelineDiff(result.diff),
    })
  }

  const undoToken = `timeline-undo:v1:${request.receiptProposalId}`
  const changeId = makeChangeId('timeline', request.receiptProposalId)
  const metadata: TimelineAgentUndoMetadata = {
    projectId,
    planId: input.planId,
    planSignature: signature,
    beforeRevision: currentRevision,
    afterRevision: result.revision,
    undoToken,
    changeId,
    receiptProposalId: request.receiptProposalId,
    approvalId: request.approvalId,
    actionHash: request.actionHash,
  }
  return { kind: 'apply', timeline: result.timeline, metadata, result: {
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
    undoToken,
    changeId,
  } }
}
