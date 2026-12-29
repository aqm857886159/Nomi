// 改时间轴失败时我们自己多记的那两格：哪种操作、真正的原因。两格都是闭合词表里的固定词，
// 不带创作者写的字、不带入参。模型和外部客户端看到的公开码不变——约 40 种原因今天共用
// `capability_execution_failed`，这里只让我们的失败记录分得开。
import { IN_APP_TIMELINE_OPERATIONS, TIMELINE_REFUSAL_CODES, type RefusalCode } from "../timeline/timelineOperations";
import { isTimelineTool, timelineEditOf } from "../timeline/timelineTools";
import type { CapabilityDiagnosticEntry } from "../agentCapabilities/capabilityErrorProjection";

/** 操作表之外的原因：计划、撤销和通道的。操作做不成的原因从操作表来，加一种这里不用跟。 */
const OUTSIDE_THE_TABLE = [
  "stale_revision", "timeline_edited_since_seen", "capability_target_stale", "plan_id_conflict", "project_scope_required", "surface_port_unavailable",
  "timeline_plan_invalid", "undo_conflict", "undo_stale_revision", "undo_token_invalid", "undo_verification_failed",
] as const;
const TIMELINE_FAILURE_CAUSES: readonly string[] = [...TIMELINE_REFUSAL_CODES, ...OUTSIDE_THE_TABLE];

const failureOperations = IN_APP_TIMELINE_OPERATIONS;
export type TimelineFailureCause = RefusalCode | (typeof OUTSIDE_THE_TABLE)[number];
export type TimelineFailureOperation = keyof typeof failureOperations;
export type TimelineFailureRecord = Readonly<{ operation?: TimelineFailureOperation; cause?: TimelineFailureCause }>;

export function isTimelineFailureCause(value: unknown): value is TimelineFailureCause {
  return typeof value === "string" && TIMELINE_FAILURE_CAUSES.includes(value);
}

export function isTimelineFailureOperation(value: unknown): value is TimelineFailureOperation {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(failureOperations, value);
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
  if (!isTimelineTool(toolName)) return undefined;
  const diagnostic = decision.diagnostics?.[0];
  const index = diagnostic?.operationIndex;
  // 说得出第几步，就是参数已经转成过操作、走到了内核。
  const operation = index === undefined ? undefined : timelineEditOf(toolName, args)?.operations[index]?.kind;
  return timelineFailureRecordFrom({ operation, cause: diagnostic?.code ?? decision.code });
}
