import { z } from "zod";
import { framingPatchSchema, hasTextLayout, textLayoutPatchSchema } from "../agentCapabilities/timelineVisuals";

const canonicalIdSchema = z.string().trim().min(1);
const nonNegativeFrameSchema = z.number().int().nonnegative();
const positiveFrameSchema = z.number().int().positive();
const integerFrameSchema = z.number().int();

const targetClip = canonicalIdSchema.describe("Target");
const startFrame = nonNegativeFrameSchema.describe("First frame");
const deltaFrame = integerFrameSchema.describe("Signed shift");
const operationKind = <T extends string>(kind: T) => z.enum([kind]).describe("Edit");
const editAction = <T extends string>(action: T) => z.enum([action]).describe("Mode");

/** 放在哪一处的两种说法：排在哪一段前面，或从第几帧起。不能都写。 */
const landing = {
  beforeClipId: canonicalIdSchema.optional().describe("Insert before"),
  startFrame: startFrame.optional(),
};
const oneLanding = (value: { beforeClipId?: string; startFrame?: number }) => value.beforeClipId === undefined || value.startFrame === undefined;

const sourceId = canonicalIdSchema.describe("Shot, shot:version or asset");
const sourceStartFrame = nonNegativeFrameSchema.optional().describe("Source in");

const placeOperation = z.object({
  kind: operationKind("place"),
  items: z.array(z.object({
    sourceId,
    sourceStartFrame,
    sourceEndFrame: positiveFrameSchema.optional().describe("Source out"),
    clipId: canonicalIdSchema.optional().describe("New clip"),
  }).strict()).min(1).max(48).describe("Play order"),
  ...landing,
}).strict().refine(oneLanding, { message: "write beforeClipId or startFrame, not both" });

const replaceOperation = z.object({ kind: operationKind("replace"), clipId: targetClip, sourceId: sourceId.optional(), sourceStartFrame }).strict()
  .refine((value) => (value.sourceId ?? value.sourceStartFrame) !== undefined, { message: "write sourceId, sourceStartFrame or both" });

const moveOperationSchema = z
  .object({
    kind: operationKind("move"),
    clipId: targetClip,
    ...landing,
  })
  .strict()
  .refine((value) => oneLanding(value) && (value.beforeClipId ?? value.startFrame) !== undefined, { message: "write exactly one of beforeClipId and startFrame" });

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

const transitionOperations = [
  z.object({
    ...transitionEndpoints, action: editAction("set"),
    type: z.enum(["cut", "dissolve", "fade", "match_cut", "whip_pan"]).describe("Effect"),
    durationFrames: positiveFrameSchema.optional().describe("Length"),
  }).strict(),
  z.object({ ...transitionEndpoints, action: editAction("remove") }).strict(),
] as const;

/** 模型能用的操作，一行一个；同一个操作有几种填法就列几份。只有我们自己代码用的操作写在内核里，模型看不见。 */
const TIMELINE_OPERATIONS = {
  place: [placeOperation],
  replace: [replaceOperation],
  move: [moveOperationSchema],
  remove: [removeOperation.extend({ clipId: targetClip, clipIds: removeOperation.shape.clipIds.optional() }), removeOperation],
  split: [splitOperationSchema],
  trim: [trimOperationSchema],
  "source-window": [sourceWindowOperationSchema],
  ripple: [rippleOperationSchema],
  transition: transitionOperations,
  text: textOperations,
  "clip-audio": [clipAudioOperationSchema],
  "clip-framing": [z.object({ kind: operationKind("clip-framing"), clipId: targetClip, framing: framingPatchSchema.describe("View patch") }).strict()],
} as const;

type ModelOperationSchema = (typeof TIMELINE_OPERATIONS)[keyof typeof TIMELINE_OPERATIONS][number];
const operationsOf = (hidden: readonly (keyof typeof TIMELINE_OPERATIONS)[] = []) => z.union(
  Object.entries(TIMELINE_OPERATIONS).flatMap(([kind, forms]) => hidden.some((name) => name === kind) ? [] : [...forms]) as unknown as [ModelOperationSchema, ModelOperationSchema, ...ModelOperationSchema[]],
);
/** 给模型看的参数说明，从上面那张表按行序拼出来。 */
export const timelineOperationSchema = operationsOf();
/** 应用内的模型看的是同一张表，少几行：`trim` 和 `replace` 合起来已经盖住 `source-window`。外部客户端照旧看得到。 */
export const inAppTimelineOperationSchema = operationsOf(["source-window"]);
export type ModelTimelineOperation = z.infer<ModelOperationSchema>;
