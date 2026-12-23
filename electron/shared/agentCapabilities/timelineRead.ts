import { z } from "zod";
import { framingSchema, textLayoutSchema } from "./timelineVisuals";
import { inAppTimelineOperationSchema, timelineOperationSchema } from "../timeline/timelineOperations";

import type { CapabilityContract } from "./capabilityContract";

export { timelineOperationSchema, timelineTextRequirements } from "../timeline/timelineOperations";

const canonicalIdSchema = z.string().trim().min(1);
const revisionSchema = canonicalIdSchema.max(64);
const nonNegativeFrameSchema = z.number().int().safe().nonnegative();
const positiveFrameSchema = z.number().int().safe().positive();
const orderedEdits = <T extends z.ZodTypeAny>(operation: T) => z.array(operation).min(1).max(128).describe("Ordered edits");

export const timelineEditPlanSchema = z
  .object({
    planId: canonicalIdSchema.max(120),
    baseRevision: revisionSchema,
    summary: canonicalIdSchema.max(500),
    operations: orderedEdits(timelineOperationSchema),
  })
  .strict();

export const timelineEditPlanModelSchema = timelineEditPlanSchema;
export const inAppTimelineEditPlanModelSchema = timelineEditPlanSchema.extend({ operations: orderedEdits(inAppTimelineOperationSchema) });

const timelineRangeFields = {
  startFrame: nonNegativeFrameSchema,
  // `endFrame > startFrame ≥ 0` ⇒ endFrame 至少是 1。把它写进**类型**而不是只写进下面的
  // refine，是因为 refine 到不了模型可见 schema：模型读到的只有 `minimum: 0`，于是
  // `{startFrame:0, endFrame:0}` 在它看来完全合法，要撞一次执行边界才知道不行。
  // 阶段 5a 之前对外那份手抄的传输 schema 恰恰写对了这条（`endFrame: {minimum: 1}`），
  // 而内部那份没有——同源要求两边一致，那就取更准的那一版，两边一起变准。
  endFrame: positiveFrameSchema,
} as const;
const timelineRangeSchema = z
  .object(timelineRangeFields)
  .strict()
  .refine((value) => value.endFrame > value.startFrame, {
    message: "endFrame must be greater than startFrame",
  });

export const previewTimelineArgs = z.object({ frame: nonNegativeFrameSchema.describe("Zero-based.") }).strict();
export const PREVIEW_MAX_BASE64 = 512 * 1024;
export const previewMetadataSchema = z.object({
  operation: z.literal("preview_timeline"),
  frame: nonNegativeFrameSchema,
  projectId: canonicalIdSchema.max(256),
  revision: revisionSchema,
  aspectRatio: z.enum(["16:9", "9:16", "1:1", "4:5", "3:4", "4:3", "21:9"]),
  width: positiveFrameSchema.max(768),
  height: positiveFrameSchema.max(768),
}).strict();
export const previewResultSchema = previewMetadataSchema.extend({
  image: z.object({
    type: z.literal("image"),
    mimeType: z.literal("image/jpeg"),
    data: z.string().max(PREVIEW_MAX_BASE64).startsWith("/9j/").base64(),
  }).strict(),
});

export function splitPreview(result: z.infer<typeof previewResultSchema>) {
  const { image, ...metadata } = result;
  return { metadata, images: [image] };
}

const readTimelineInputSchema = z.object({ operation: z.literal("read_timeline") }).strict();
const inspectTimelineRangeInputSchema = z
  .object({ operation: z.literal("inspect_timeline_range"), ...timelineRangeFields })
  .strict()
  .refine((value) => value.endFrame > value.startFrame, {
    message: "endFrame must be greater than startFrame",
  });
const proposeEditPlanInputSchema = timelineEditPlanSchema.extend({
  operation: z.literal("propose_edit_plan"),
});

export const timelineReadSemanticInputSchema = z.union([
  readTimelineInputSchema,
  previewTimelineArgs.extend({ operation: z.literal("preview_timeline") }),
  inspectTimelineRangeInputSchema,
  proposeEditPlanInputSchema,
]);
export type TimelineEditPlanInput = z.infer<typeof timelineEditPlanSchema>;
export type TimelineReadInput = z.infer<typeof timelineReadSemanticInputSchema>;

const timelineDiagnosticSchema = z
  .object({
    code: canonicalIdSchema.max(120),
    severity: z.enum(["error", "warning"]),
    path: z.string().max(500),
    message: z.string().max(1_000),
    operationIndex: z.number().int().safe().nonnegative().optional(),
  })
  .strict();

const timelineDiffEntrySchema = z
  .object({
    path: z.string().max(500),
    change: z.enum(["added", "removed", "changed"]),
  })
  .strict();

export const TIMELINE_DIFF_ENTRY_LIMIT = 4_096;

export const timelineDiffResultSchema = z
  .object({
    changed: z.boolean(),
    totalEntryCount: z.number().int().safe().nonnegative(),
    truncated: z.boolean(),
    entries: z.array(timelineDiffEntrySchema).max(TIMELINE_DIFF_ENTRY_LIMIT),
  })
  .strict();

const sourceWindowSchema = z
  .object({ startFrame: nonNegativeFrameSchema, endFrame: nonNegativeFrameSchema })
  .strict()
  .nullable();
const projectedClipAudioSchema = z.object({
  gainDb: z.number().finite(),
  muted: z.boolean(),
  fadeInFrames: nonNegativeFrameSchema,
  fadeOutFrames: nonNegativeFrameSchema,
}).strict();
const projectedClipSchema = z
  .object({
    id: canonicalIdSchema,
    type: z.enum(["image", "video", "audio"]),
    trackId: canonicalIdSchema,
    sourceNodeId: canonicalIdSchema,
    label: z.string(),
    startFrame: nonNegativeFrameSchema,
    endFrame: nonNegativeFrameSchema,
    durationFrames: nonNegativeFrameSchema,
    sourceWindow: sourceWindowSchema,
    audio: projectedClipAudioSchema.optional(),
    framing: framingSchema.optional(),
    text: z.string().optional(),
    sourceAvailable: z.boolean(),
  })
  .strict();
const projectedTrackSchema = z
  .object({
    id: canonicalIdSchema,
    type: z.enum(["image", "video", "audio"]),
    label: z.string().optional(),
    clips: z.array(projectedClipSchema),
  })
  .strict();
const projectedTextClipSchema = z
  .object({
    id: canonicalIdSchema,
    sourceNodeId: canonicalIdSchema.optional(),
    text: z.string(),
    style: z.enum(["caption", "title"]),
    ...textLayoutSchema.shape,
    startFrame: nonNegativeFrameSchema,
    endFrame: nonNegativeFrameSchema,
  })
  .strict();
const projectedTransitionSchema = z
  .object({
    fromClipId: canonicalIdSchema,
    toClipId: canonicalIdSchema,
    type: z.enum(["cut", "dissolve", "fade", "match_cut", "whip_pan"]),
    durationFrames: z.number().int().safe().positive().optional(),
  })
  .strict();
const projectedTimelineFields = {
  revision: revisionSchema,
  fps: z.number().finite().positive(),
  scale: z.number().finite().positive(),
  playheadFrame: nonNegativeFrameSchema,
  durationFrames: nonNegativeFrameSchema,
  valid: z.boolean(),
  diagnostics: z.array(timelineDiagnosticSchema).optional(),
  tracks: z.array(projectedTrackSchema),
  textClips: z.array(projectedTextClipSchema),
  transitions: z.array(projectedTransitionSchema),
} as const;

const projectedTimelineSchema = z.object(projectedTimelineFields).strict();

export const timelineReadResultSchema = z.discriminatedUnion("operation", [
  previewResultSchema,
  z.object({ operation: z.literal("read_timeline"), ...projectedTimelineFields }).strict(),
  z
    .object({
      operation: z.literal("inspect_timeline_range"),
      revision: revisionSchema,
      startFrame: nonNegativeFrameSchema,
      endFrame: nonNegativeFrameSchema,
      tracks: z.array(projectedTrackSchema),
      textClips: z.array(projectedTextClipSchema),
    })
    .strict(),
  z
    .object({
      operation: z.literal("propose_edit_plan"),
      planId: canonicalIdSchema.max(120),
      summary: canonicalIdSchema.max(500),
      ok: z.boolean(),
      validateOnly: z.literal(true),
      baseRevision: revisionSchema,
      revision: revisionSchema,
      appliedOperationCount: z.number().int().safe().nonnegative(),
      diagnostics: z.array(timelineDiagnosticSchema),
      diff: timelineDiffResultSchema,
      preview: projectedTimelineSchema.optional(),
    })
    .strict(),
]);

export type TimelineReadResult = z.infer<typeof timelineReadResultSchema>;

export function projectTimelineReadResult(
  source: unknown,
  expectedOperation: TimelineReadInput["operation"],
): TimelineReadResult {
  const result = timelineReadResultSchema.parse(source);
  if (result.operation !== expectedOperation) throw new Error("timeline operation mismatch");
  return result;
}

export const TIMELINE_READ_ALIASES = Object.freeze({
  read: "read_timeline",
  preview: "preview_timeline",
  inspectRange: "inspect_timeline_range",
  proposePlan: "propose_edit_plan",
});

const readTimelinePiInputSchema = z.object({}).strict();

export function timelineReadPiInputSchemaForAlias(alias: string): z.ZodTypeAny | undefined {
  switch (alias) {
    case TIMELINE_READ_ALIASES.preview:
      return previewTimelineArgs;
    case TIMELINE_READ_ALIASES.read:
      return readTimelinePiInputSchema;
    case TIMELINE_READ_ALIASES.inspectRange:
      return timelineRangeSchema;
    case TIMELINE_READ_ALIASES.proposePlan:
      return timelineEditPlanSchema;
    default:
      return undefined;
  }
}

export function timelineReadInputForAlias(alias: string, value: unknown): TimelineReadInput | undefined {
  const schema = timelineReadPiInputSchemaForAlias(alias);
  if (!schema) return undefined;
  return timelineReadSemanticInputSchema.parse({ operation: alias, ...schema.parse(value) });
}

export const TIMELINE_READ_CAPABILITY = {
  id: "timeline.read",
  version: 1,
  aliases: { pi: "read_timeline", method: TIMELINE_READ_ALIASES.inspectRange },
  additionalAliases: {
    pi: Object.freeze([TIMELINE_READ_ALIASES.preview]),
    method: Object.freeze([TIMELINE_READ_ALIASES.proposePlan]),
  },
  inputSchema: timelineReadSemanticInputSchema,
  outputSchema: timelineReadResultSchema,
  effect: "read",
  effectClass: "reversible_local",
  execution: { port: "timeline", availability: "renderer_required" },
  exposure: "mcp_safe",
  requiredScope: "timeline:read",
  targetKind: "timeline",
} as const satisfies CapabilityContract<TimelineReadInput, TimelineReadResult>;
