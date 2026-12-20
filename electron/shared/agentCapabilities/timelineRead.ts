import { z } from "zod";
import { framingPatchSchema, framingSchema, hasTextLayout, textLayoutPatchSchema, textLayoutSchema } from "./timelineVisuals";

import type { CapabilityContract } from "./capabilityContract";

const canonicalIdSchema = z.string().trim().min(1);
const revisionSchema = canonicalIdSchema.max(64);
const nonNegativeFrameSchema = z.int().nonnegative();
const positiveFrameSchema = z.int().positive();
const integerFrameSchema = z.int();

const targetClip = canonicalIdSchema.describe("Target");
const startFrame = nonNegativeFrameSchema.describe("First frame");
const deltaFrame = integerFrameSchema.describe("Signed shift");
const operationKind = <T extends string>(kind: T) => z.enum([kind]).describe("Edit");
const editAction = <T extends string>(action: T) => z.enum([action]).describe("Mode");

const moveOperationSchema = z
  .strictObject({
    kind: operationKind("move"),
    clipId: targetClip,
    startFrame,
    targetTrackId: canonicalIdSchema.optional().describe("Destination"),
  });

const removeOperation = z.strictObject({
  kind: operationKind("remove"),
  clipIds: z.array(canonicalIdSchema).min(1).describe("Targets"),
  ripple: z.boolean().optional().describe("Close gap"),
});

const splitOperationSchema = z
  .strictObject({
    kind: operationKind("split"),
    clipId: targetClip,
    atFrame: nonNegativeFrameSchema.describe("Cut point"),
    rightClipId: canonicalIdSchema.optional().describe("New segment"),
  });

const trimOperationSchema = z
  .strictObject({
    kind: operationKind("trim"),
    clipId: targetClip,
    edge: z.enum(["left", "right"]).describe("Trim side"),
    deltaFrame,
  });

const sourceWindowOperationSchema = z
  .strictObject({
    kind: operationKind("source-window"),
    clipId: targetClip,
    sourceStartFrame: nonNegativeFrameSchema.describe("Source in"),
    sourceEndFrame: nonNegativeFrameSchema.describe("Source out"),
  });

const rippleOperationSchema = z
  .strictObject({
    kind: operationKind("ripple"),
    fromFrame: nonNegativeFrameSchema.describe("Shift from"),
    deltaFrame,
    trackId: canonicalIdSchema.optional().describe("Limit to track"),
    includeText: z.boolean().optional().describe("Shift text too"),
  });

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
  z.strictObject({
    kind: textKind, action: editAction("add"), id: canonicalIdSchema.describe("New clip"),
    text: textContent, style: textStyle, ...textRange,
    sourceNodeId: canonicalIdSchema.optional().describe("Canvas source"), ...textLayoutPatchSchema.shape,
  }),
  z.strictObject({ ...textTarget, action: editAction("edit"), text: textContent }),
  z.strictObject({ ...textTarget, action: editAction("style"), style: textStyle }),
  z.strictObject({ ...textTarget, action: editAction("time"), ...textRange }),
  z.strictObject({ ...textTarget, action: editAction("layout"), ...textLayoutPatchSchema.shape })
    .refine(hasTextLayout, { error: "text layout requires position, scale or fontFamily" }),
  z.strictObject({ ...textTarget, action: editAction("remove") }),
] as const;

export const timelineTextRequirements = textOperations.map(operation => {
  const { action, kind: _kind, ...fields } = operation.shape;
  const required = Object.entries(fields).filter(([, field]) => !field.safeParse(undefined).success).map(([key]) => key);
  const name = action.options[0];
  return "text " + name + " requires " + required.join(", ") + (name === "layout" ? " and position, scale or fontFamily" : "");
}).join(". ");

const clipAudioOperationSchema = z
  .strictObject({
    kind: operationKind("clip-audio"),
    clipId: targetClip,
    /**
     * Patch: omitted fields keep the clip's current value. Gain range and fade bounds are owned by
     * the timeline kernel (clip_audio_gain_invalid / clip_audio_fade_*) so the limits live in one place.
     */
    audio: z
      .strictObject({
        gainDb: z.number().optional().describe("Gain in dB"),
        muted: z.boolean().optional().describe("Silence"),
        fadeInFrames: nonNegativeFrameSchema.optional().describe("Fade in"),
        fadeOutFrames: nonNegativeFrameSchema.optional().describe("Fade out"),
      })
      .refine((value) => Object.keys(value).length > 0, {
        error: "audio patch requires at least one field",
      }).describe("Mix patch"),
  });

export const timelineOperationSchema = z.union([
  moveOperationSchema,
  removeOperation.extend({ clipId: targetClip, clipIds: removeOperation.shape.clipIds.optional() }),
  removeOperation,
  splitOperationSchema,
  trimOperationSchema,
  sourceWindowOperationSchema,
  rippleOperationSchema,
  z.strictObject({
    ...transitionEndpoints, action: editAction("set"),
    type: z.enum(["cut", "dissolve", "fade", "match_cut", "whip_pan"]).describe("Effect"),
    durationFrames: positiveFrameSchema.optional().describe("Length"),
  }),
  z.strictObject({ ...transitionEndpoints, action: editAction("remove") }),
  ...textOperations,
  clipAudioOperationSchema,
  z.strictObject({ kind: operationKind("clip-framing"), clipId: targetClip, framing: framingPatchSchema.describe("View patch") }),
]);

export const timelineEditPlanSchema = z
  .strictObject({
    planId: canonicalIdSchema.max(120),
    baseRevision: revisionSchema,
    summary: canonicalIdSchema.max(500),
    operations: z.array(timelineOperationSchema).min(1).max(128).describe("Ordered edits"),
  });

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
  .strictObject(timelineRangeFields)
  .refine((value) => value.endFrame > value.startFrame, {
    error: "endFrame must be greater than startFrame",
  });

export const previewTimelineArgs = z.strictObject({ frame: nonNegativeFrameSchema.describe("Zero-based.") });
export const PREVIEW_MAX_BASE64 = 512 * 1024;
export const previewMetadataSchema = z.strictObject({
  operation: z.literal("preview_timeline"),
  frame: nonNegativeFrameSchema,
  projectId: canonicalIdSchema.max(256),
  revision: revisionSchema,
  aspectRatio: z.enum(["16:9", "9:16", "1:1", "4:5", "3:4", "4:3", "21:9"]),
  width: positiveFrameSchema.max(768),
  height: positiveFrameSchema.max(768),
});
export const previewResultSchema = previewMetadataSchema.extend({
  image: z.strictObject({
    type: z.literal("image"),
    mimeType: z.literal("image/jpeg"),
    data: z.string().max(PREVIEW_MAX_BASE64).startsWith("/9j/").base64(),
  }),
});

export function splitPreview(result: z.infer<typeof previewResultSchema>) {
  const { image, ...metadata } = result;
  return { metadata, images: [image] };
}

const readTimelineInputSchema = z.strictObject({ operation: z.literal("read_timeline") });
const inspectTimelineRangeInputSchema = z
  .strictObject({ operation: z.literal("inspect_timeline_range"), ...timelineRangeFields })
  .refine((value) => value.endFrame > value.startFrame, {
    error: "endFrame must be greater than startFrame",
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
  .strictObject({
    code: canonicalIdSchema.max(120),
    severity: z.enum(["error", "warning"]),
    path: z.string().max(500),
    message: z.string().max(1_000),
    operationIndex: z.int().nonnegative().optional(),
  });

const timelineDiffEntrySchema = z
  .strictObject({
    path: z.string().max(500),
    change: z.enum(["added", "removed", "changed"]),
  });

export const TIMELINE_DIFF_ENTRY_LIMIT = 4_096;

export const timelineDiffResultSchema = z
  .strictObject({
    changed: z.boolean(),
    totalEntryCount: z.int().nonnegative(),
    truncated: z.boolean(),
    entries: z.array(timelineDiffEntrySchema).max(TIMELINE_DIFF_ENTRY_LIMIT),
  });

const sourceWindowSchema = z
  .strictObject({ startFrame: nonNegativeFrameSchema, endFrame: nonNegativeFrameSchema })
  .nullable();
const projectedClipAudioSchema = z.strictObject({
  gainDb: z.number(),
  muted: z.boolean(),
  fadeInFrames: nonNegativeFrameSchema,
  fadeOutFrames: nonNegativeFrameSchema,
});
const projectedClipSchema = z
  .strictObject({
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
  });
const projectedTrackSchema = z
  .strictObject({
    id: canonicalIdSchema,
    type: z.enum(["image", "video", "audio"]),
    label: z.string().optional(),
    clips: z.array(projectedClipSchema),
  });
const projectedTextClipSchema = z
  .strictObject({
    id: canonicalIdSchema,
    sourceNodeId: canonicalIdSchema.optional(),
    text: z.string(),
    style: z.enum(["caption", "title"]),
    ...textLayoutSchema.shape,
    startFrame: nonNegativeFrameSchema,
    endFrame: nonNegativeFrameSchema,
  });
const projectedTransitionSchema = z
  .strictObject({
    fromClipId: canonicalIdSchema,
    toClipId: canonicalIdSchema,
    type: z.enum(["cut", "dissolve", "fade", "match_cut", "whip_pan"]),
    durationFrames: z.int().positive().optional(),
  });
const projectedTimelineFields = {
  revision: revisionSchema,
  fps: z.number().positive(),
  scale: z.number().positive(),
  playheadFrame: nonNegativeFrameSchema,
  durationFrames: nonNegativeFrameSchema,
  valid: z.boolean(),
  diagnostics: z.array(timelineDiagnosticSchema).optional(),
  tracks: z.array(projectedTrackSchema),
  textClips: z.array(projectedTextClipSchema),
  transitions: z.array(projectedTransitionSchema),
} as const;

const projectedTimelineSchema = z.strictObject(projectedTimelineFields);

export const timelineReadResultSchema = z.discriminatedUnion("operation", [
  previewResultSchema,
  z.strictObject({ operation: z.literal("read_timeline"), ...projectedTimelineFields }),
  z
    .strictObject({
      operation: z.literal("inspect_timeline_range"),
      revision: revisionSchema,
      startFrame: nonNegativeFrameSchema,
      endFrame: nonNegativeFrameSchema,
      tracks: z.array(projectedTrackSchema),
      textClips: z.array(projectedTextClipSchema),
    }),
  z
    .strictObject({
      operation: z.literal("propose_edit_plan"),
      planId: canonicalIdSchema.max(120),
      summary: canonicalIdSchema.max(500),
      ok: z.boolean(),
      validateOnly: z.literal(true),
      baseRevision: revisionSchema,
      revision: revisionSchema,
      appliedOperationCount: z.int().nonnegative(),
      diagnostics: z.array(timelineDiagnosticSchema),
      diff: timelineDiffResultSchema,
      preview: projectedTimelineSchema.optional(),
    }),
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

const readTimelinePiInputSchema = z.strictObject({});

export function timelineReadPiInputSchemaForAlias(alias: string) {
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
