import { z } from "zod";
import { framingPatchSchema, framingSchema, hasTextLayout, textLayoutPatchSchema, textLayoutSchema } from "./timelineVisuals";

import type { CapabilityContract } from "./capabilityContract";

const canonicalIdSchema = z.string().trim().min(1);
const revisionSchema = canonicalIdSchema.max(64);
const nonNegativeFrameSchema = z.number().int().safe().nonnegative();
const positiveFrameSchema = z.number().int().safe().positive();
const integerFrameSchema = z.number().int().safe();

const targetClip = canonicalIdSchema.describe("Target");
const startFrame = nonNegativeFrameSchema.describe("First frame");
const deltaFrame = integerFrameSchema.describe("Signed shift");
const operationKind = <T extends string>(kind: T) => z.enum([kind]).describe("Edit");
const editAction = <T extends string>(action: T) => z.enum([action]).describe("Mode");

const moveOperationSchema = z
  .object({
    kind: operationKind("move"),
    clipId: targetClip,
    startFrame,
    targetTrackId: canonicalIdSchema.optional().describe("Destination"),
  })
  .strict();

const removeOperation = z.object({
  kind: operationKind("remove"),
  clipIds: z.array(canonicalIdSchema).min(1).describe("Targets"),
  ripple: z.boolean().optional().describe("Close gap"),
}).strict();

const splitOperationSchema = z
  .object({
    kind: operationKind("split"),
    clipId: targetClip,
    atFrame: nonNegativeFrameSchema.describe("Cut point"),
    rightClipId: canonicalIdSchema.optional().describe("New segment"),
  })
  .strict();

const trimOperationSchema = z
  .object({
    kind: operationKind("trim"),
    clipId: targetClip,
    edge: z.enum(["left", "right"]).describe("Trim side"),
    deltaFrame,
  })
  .strict();

const sourceWindowOperationSchema = z
  .object({
    kind: operationKind("source-window"),
    clipId: targetClip,
    sourceStartFrame: nonNegativeFrameSchema.describe("Source in"),
    sourceEndFrame: nonNegativeFrameSchema.describe("Source out"),
  })
  .strict();

const rippleOperationSchema = z
  .object({
    kind: operationKind("ripple"),
    fromFrame: nonNegativeFrameSchema.describe("Shift from"),
    deltaFrame,
    trackId: canonicalIdSchema.optional().describe("Limit to track"),
    includeText: z.boolean().optional().describe("Shift text too"),
  })
  .strict();

const transitionEndpoints = {
  kind: operationKind("transition"),
  fromClipId: canonicalIdSchema.describe("Outgoing"),
  toClipId: canonicalIdSchema.describe("Incoming"),
};

const textKind = operationKind("text");
const textTarget = { kind: textKind, clipId: targetClip };
const textStyle = z.enum(["caption", "title"]).describe("Preset");
const textRange = { startFrame, endFrame: nonNegativeFrameSchema.describe("End frame") };
const textContent = z.string().trim().min(1).describe("Display text");
const textOperations = [
  z.object({
    kind: textKind, action: editAction("add"), id: canonicalIdSchema.describe("New clip"),
    text: textContent, style: textStyle, ...textRange,
    sourceNodeId: canonicalIdSchema.optional().describe("Canvas source"), ...textLayoutPatchSchema.shape,
  }).strict(),
  z.object({ ...textTarget, action: editAction("edit"), text: textContent }).strict(),
  z.object({ ...textTarget, action: editAction("style"), style: textStyle }).strict(),
  z.object({ ...textTarget, action: editAction("time"), ...textRange }).strict(),
  z.object({ ...textTarget, action: editAction("layout"), ...textLayoutPatchSchema.shape }).strict()
    .refine(hasTextLayout, { message: "text layout requires position, scale or fontFamily" }),
  z.object({ ...textTarget, action: editAction("remove") }).strict(),
] as const;

export const timelineTextRequirements = textOperations.map(operation => {
  const { action, kind: _kind, ...fields } = (operation instanceof z.ZodEffects ? operation.innerType() : operation).shape;
  const required = Object.entries(fields).filter(([, field]) => !field.isOptional()).map(([key]) => key);
  const name = action.options[0];
  return "text " + name + " requires " + required.join(", ") + (name === "layout" ? " and position, scale or fontFamily" : "");
}).join(". ");

const clipAudioOperationSchema = z
  .object({
    kind: operationKind("clip-audio"),
    clipId: targetClip,
    /**
     * Patch: omitted fields keep the clip's current value. Gain range and fade bounds are owned by
     * the timeline kernel (clip_audio_gain_invalid / clip_audio_fade_*) so the limits live in one place.
     */
    audio: z
      .object({
        gainDb: z.number().finite().optional().describe("Gain in dB"),
        muted: z.boolean().optional().describe("Silence"),
        fadeInFrames: nonNegativeFrameSchema.optional().describe("Fade in"),
        fadeOutFrames: nonNegativeFrameSchema.optional().describe("Fade out"),
      })
      .strict()
      .refine((value) => Object.keys(value).length > 0, {
        message: "audio patch requires at least one field",
      }).describe("Mix patch"),
  })
  .strict();

export const timelineOperationSchema = z.union([
  moveOperationSchema,
  removeOperation.extend({ clipId: targetClip, clipIds: removeOperation.shape.clipIds.optional() }),
  removeOperation,
  splitOperationSchema,
  trimOperationSchema,
  sourceWindowOperationSchema,
  rippleOperationSchema,
  z.object({
    ...transitionEndpoints, action: editAction("set"),
    type: z.enum(["cut", "dissolve", "fade", "match_cut", "whip_pan"]).describe("Effect"),
    durationFrames: positiveFrameSchema.optional().describe("Length"),
  }).strict(),
  z.object({ ...transitionEndpoints, action: editAction("remove") }).strict(),
  ...textOperations,
  clipAudioOperationSchema,
  z.object({ kind: operationKind("clip-framing"), clipId: targetClip, framing: framingPatchSchema.describe("View patch") }).strict(),
]);

export const timelineEditPlanSchema = z
  .object({
    planId: canonicalIdSchema.max(120),
    baseRevision: revisionSchema,
    summary: canonicalIdSchema.max(500),
    operations: z.array(timelineOperationSchema).min(1).max(128).describe("Ordered edits"),
  })
  .strict();

export const timelineEditPlanModelSchema = timelineEditPlanSchema;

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
  aliases: { pi: "read_timeline", mcp: "nomi_timeline_read", method: TIMELINE_READ_ALIASES.inspectRange },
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
