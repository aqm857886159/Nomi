// `edit_timeline` 失败时我们自己多记的那两格：哪种操作、真正的原因。两格都是闭合词表里的固定词，
// 不带创作者写的字、不带入参。模型和外部客户端看到的公开码不变——约 40 种原因今天共用
// `capability_execution_failed`，这里只让我们的失败记录分得开。
import { TIMELINE_OPERATIONS } from "../timeline/timelineOperations";
import type { CapabilityDiagnosticEntry } from "../agentCapabilities/capabilityErrorProjection";

/** 时间轴写入会说出的原因。内核新增一个拒绝码而这里没跟上，`timelineFailureRecord.test.ts` 会红。 */
export const TIMELINE_FAILURE_CAUSES = [
  "clip_audio_fade_invalid", "clip_audio_fade_overlap", "clip_audio_gain_invalid", "clip_audio_unsupported",
  "clip_framing_invalid", "clip_framing_unsupported", "clip_id_duplicate", "clip_not_found", "clips_overlap",
  "end_frame_invalid", "move_overlap", "operation_delta_invalid", "operation_frame_invalid", "place_occupied",
  "remove_ids_required", "ripple_before_zero", "ripple_inside_clip", "ripple_overlap", "sound_outlasts_picture", "source_window_invalid",
  "source_window_out_of_range", "source_window_overlap", "source_window_unsupported", "split_id_conflict",
  "split_out_of_range", "stale_revision", "text_clip_not_found", "text_id_conflict", "text_layout_invalid",
  "text_time_invalid", "track_not_found", "track_type_mismatch", "transition_duration_invalid",
  "transition_type_required", "capability_target_stale", "plan_id_conflict", "project_scope_required",
  "surface_port_unavailable", "timeline_plan_invalid", "undo_conflict", "undo_stale_revision",
  "undo_token_invalid", "undo_verification_failed",
] as const;

export type TimelineFailureCause = (typeof TIMELINE_FAILURE_CAUSES)[number];
export type TimelineFailureOperation = keyof typeof TIMELINE_OPERATIONS;
export type TimelineFailureRecord = Readonly<{ operation?: TimelineFailureOperation; cause?: TimelineFailureCause }>;

export function isTimelineFailureCause(value: unknown): value is TimelineFailureCause {
  return typeof value === "string" && (TIMELINE_FAILURE_CAUSES as readonly string[]).includes(value);
}

export function isTimelineFailureOperation(value: unknown): value is TimelineFailureOperation {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(TIMELINE_OPERATIONS, value);
}

/** 读回 / 过闸：表外的值整格丢掉。 */
export function timelineFailureRecordFrom(value: unknown): TimelineFailureRecord | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { operation, cause } = value as { operation?: unknown; cause?: unknown };
  const record = {
    ...(isTimelineFailureOperation(operation) ? { operation } : {}),
    ...(isTimelineFailureCause(cause) ? { cause } : {}),
  };
  return record.operation || record.cause ? record : undefined;
}

export function timelineFailureRecordOf(
  toolName: string,
  args: unknown,
  decision: Readonly<{ code?: string; diagnostics?: readonly CapabilityDiagnosticEntry[] }>,
): TimelineFailureRecord | undefined {
  if (toolName !== "edit_timeline") return undefined;
  const diagnostic = decision.diagnostics?.[0];
  const operations = (args as { operations?: unknown } | null | undefined)?.operations;
  const index = diagnostic?.operationIndex;
  const kind = Array.isArray(operations) && index !== undefined
    ? (operations[index] as { kind?: unknown } | undefined)?.kind : undefined;
  return timelineFailureRecordFrom({ operation: kind, cause: diagnostic?.code ?? decision.code });
}
