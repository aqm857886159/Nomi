import { z } from "zod";

import type { CapabilityContract } from "./capabilityContract";
import { inAppTimelineOperationSchema } from "../timeline/timelineOperations";
import { TIMELINE_TOOLS } from "../timeline/timelineTools";
import { durationSecondsSchema, timelineEditPlanSchema, timelineLocationFields, timelineTextFields } from "./timelineRead";
import { previewAspectSchema } from "./timelineVisuals";
import type { EditReader } from "./seenWrite";
import type { ModelTimelineOperation } from "../timeline/timelineOperations";

const canonicalIdSchema = z.string().trim().min(1);
const revisionSchema = canonicalIdSchema.max(64);
const changeIdSchema = canonicalIdSchema.max(200).describe("Versioned reversible change id returned by a write.");
/** 应用内的一份计划比外部的多一样 `from`：每一步是模型参数里哪一处写的（`timelineEditOf`），拒绝时照着那一处说。一次几条由工具自己限，拆成几步不再限。 */
export const inAppTimelineEditPlanSchema = timelineEditPlanSchema.extend({
  operations: z.array(inAppTimelineOperationSchema).min(1), from: z.array(z.array(z.string()).min(1)).optional(),
});
const applyEditPlanInputSchema = inAppTimelineEditPlanSchema.extend({ operation: z.literal("apply_edit_plan") });
export const undoTimelineEditInputBaseSchema = z.strictObject({
  changeId: changeIdSchema,
  expectedRevision: revisionSchema.optional(),
  reason: z.string().trim().max(300).optional(),
});
const undoTimelineEditInputSchema = undoTimelineEditInputBaseSchema.extend({
  operation: z.literal("undo_timeline_edit"),
});

export const timelineWriteSemanticInputSchema = z.union([
  applyEditPlanInputSchema,
  undoTimelineEditInputSchema,
]);

const timelineDiagnosticSchema = z
  .strictObject({
    code: canonicalIdSchema.max(120),
    severity: z.enum(["error", "warning"]),
    path: z.string().max(500),
    message: z.string().max(1_000),
    operationIndex: z.int().nonnegative().optional(),
  });

/** 每一列最多列这么多段；再多就在 notes 里说还有几段、重新读一次。 */
export const TIMELINE_RECEIPT_LIMIT = 30;
/** 每条回执说明的字符上限：timelineReceipt.ts 共用同一常量，源头杜绝超出回执校验导致 capability_receipt_unresolved。 */
export const TIMELINE_RECEIPT_NOTE_MAX_CHARS = 1_000;
const frameSchema = z.int().nonnegative();
const shiftedSchema = z.array(z.strictObject({ clipId: canonicalIdSchema, startFrame: frameSchema, wasStartFrame: frameSchema, ...timelineLocationFields })).max(TIMELINE_RECEIPT_LIMIT).optional();
/** 改完以后时间轴上哪几段成了什么样。没有内容的列不写。 */
export const timelineReceiptSchema = z.strictObject({
  timelineId: z.literal("main"),
  totalFrames: frameSchema,
  durationSeconds: durationSecondsSchema,
  aspectRatio: previewAspectSchema.optional(),
  /** 点名改的。删掉的没有起止帧。 */
  changed: z.array(z.strictObject({
    op: z.string(), clipId: canonicalIdSchema, sourceId: canonicalIdSchema.optional(),
    ...timelineLocationFields,
    startFrame: frameSchema.optional(), endFrame: frameSchema.optional(), layer: z.int().optional(),
  })).max(TIMELINE_RECEIPT_LIMIT).optional(),
  /** 没点名、被带着动了的画面和声音。 */
  pushed: shiftedSchema,
  captionsMoved: shiftedSchema,
  captionsRemoved: z.array(z.strictObject({ clipId: canonicalIdSchema, text: z.string(), ...timelineLocationFields })).max(TIMELINE_RECEIPT_LIMIT).optional(),
  notes: z.array(z.string().max(TIMELINE_RECEIPT_NOTE_MAX_CHARS)).optional(),
});
export type TimelineReceipt = z.infer<typeof timelineReceiptSchema>;

export const timelineWriteResultSchema = z.discriminatedUnion("operation", [
  z
    .strictObject({
      operation: z.literal("apply_edit_plan"),
      ok: z.boolean(),
      revision: revisionSchema,
      code: canonicalIdSchema.max(120).optional(),
      planId: canonicalIdSchema.max(120).optional(),
      summary: z.string().max(500).optional(),
      applied: z.boolean().optional(),
      replayed: z.boolean().optional(),
      validateOnly: z.boolean().optional(),
      baseRevision: revisionSchema.optional(),
      appliedOperationCount: z.int().nonnegative().optional(),
      diagnostics: z.array(timelineDiagnosticSchema).optional(),
      changeId: changeIdSchema.optional(),
    })
    .extend(timelineReceiptSchema.partial().shape),
  z
    .strictObject({
      operation: z.literal("undo_timeline_edit"),
      ok: z.boolean(),
      revision: revisionSchema,
      code: canonicalIdSchema.max(120).optional(),
      undone: z.boolean(),
      changeId: changeIdSchema.optional(),
      /** 回到留过的一版时，换掉的那一版的编号：拿它再撤一次就回到退之前。 */
      previousCut: changeIdSchema.optional(),
    }),
]);

export type TimelineWriteInput = z.infer<typeof timelineWriteSemanticInputSchema>;
export type TimelineWriteResult = z.infer<typeof timelineWriteResultSchema>;

/** The model supplied the words, but learns their generated ids only from this receipt.
 * Join by id, since rows can be reordered or omitted and the kernel can move the span. */
export function offerAddedTimelineTexts(reader: EditReader, input: TimelineWriteInput, result: unknown) {
  if (input.operation !== "apply_edit_plan") return;
  const parsed = timelineWriteResultSchema.safeParse(result);
  if (!parsed.success) return;
  const receipt = parsed.data;
  if (receipt.operation !== input.operation || !receipt.ok || !receipt.applied || receipt.replayed || receipt.validateOnly
    || receipt.planId !== input.planId || receipt.baseRevision !== input.baseRevision) return;
  const landed = new Map(receipt.changed?.filter(row => row.op === "text").map(row => [row.clipId, row]));
  const fields = input.operations.flatMap(op => {
    if (op.kind !== "text" || op.action !== "add") return [];
    const row = landed.get(op.id);
    if (row?.startFrame === undefined || row.endFrame === undefined) return [];
    const { kind: _kind, action: _action, id, ...values } = op;
    return timelineTextFields(id, { ...values, startFrame: row.startFrame, endFrame: row.endFrame });
  });
  if (fields.length) reader.show({ now: JSON.stringify(result), fields });
}

export function projectTimelineWriteResult(
  source: unknown,
  expectedOperation: TimelineWriteInput["operation"],
): TimelineWriteResult {
  const result = timelineWriteResultSchema.parse(source);
  if (result.operation !== expectedOperation) throw new Error("timeline operation mismatch");
  return result;
}

export const TIMELINE_WRITE_ALIASES = Object.freeze({
  applyPlan: "apply_edit_plan",
  undo: "undo_timeline_edit",
});

export function timelineWritePiInputSchemaForAlias(alias: string) {
  switch (alias) {
    case TIMELINE_WRITE_ALIASES.applyPlan:
      return inAppTimelineEditPlanSchema;
    case TIMELINE_WRITE_ALIASES.undo:
      return undoTimelineEditInputBaseSchema;
    default:
      return undefined;
  }
}

export function timelineWriteInputForAlias(alias: string, value: unknown): TimelineWriteInput | undefined {
  const schema = timelineWritePiInputSchemaForAlias(alias);
  if (!schema) return undefined;
  const parsed = schema.parse(value);
  return timelineWriteSemanticInputSchema.parse({ operation: alias, ...parsed });
}


export const TIMELINE_WRITE_CAPABILITY = {
  id: "timeline.write",
  version: 1,
  // 模型可见动词是工具表里那几个与 `undo`；apply_edit_plan / undo_timeline_edit 是传输层的方法词表。
  aliases: { pi: "undo", mcp: "nomi_timeline_edit", method: TIMELINE_WRITE_ALIASES.applyPlan },
  additionalAliases: { pi: Object.freeze(Object.keys(TIMELINE_TOOLS)), method: Object.freeze([TIMELINE_WRITE_ALIASES.undo]) },
  inputSchema: timelineWriteSemanticInputSchema,
  outputSchema: timelineWriteResultSchema,
  effect: "reversible_write",
  effectClass: "reversible_local",
  execution: { port: "timeline", availability: "renderer_required" },
  exposure: "mcp_safe",
  requiredScope: "timeline:write",
  targetKind: "timeline",
} as const satisfies CapabilityContract<TimelineWriteInput, TimelineWriteResult>;

/** 告诉外部助手「把这些镜头排上时间轴」怎么调。工具名和写法都取自声明：工具改名这里跟着变，操作改名、删掉或换了写法，这里编译不过。 */
export const placeShotsCall = (sourceIds: readonly string[]) => ({
  tool: TIMELINE_WRITE_CAPABILITY.aliases.mcp,
  field: "plan.operations",
  operations: JSON.stringify([{ kind: "place", items: sourceIds.map((sourceId) => ({ sourceId })) }] satisfies ModelTimelineOperation[]),
});
