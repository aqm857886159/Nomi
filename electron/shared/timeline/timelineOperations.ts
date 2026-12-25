import { z } from "zod";
import { framingPatchSchema, textLayoutPatchSchema } from "../agentCapabilities/timelineVisuals";

const canonicalIdSchema = z.string().trim().min(1);
const nonNegativeFrameSchema = z.number().int().nonnegative();
const positiveFrameSchema = z.number().int().positive();
const integerFrameSchema = z.number().int();

const targetClip = canonicalIdSchema.describe("Target");
const startFrame = nonNegativeFrameSchema.describe("First frame");
const deltaFrame = integerFrameSchema.describe("Frames to move, minus = earlier");
const editAction = <T extends string>(action: T) => z.enum([action]).describe("Mode");

/** 放在哪一处的两种说法：排在哪一段前面，或从第几帧起。不能都写。 */
const landing = {
  beforeClipId: canonicalIdSchema.optional().describe("Insert before"),
  startFrame: startFrame.optional(),
};
const oneLanding = (value: { beforeClipId?: string; startFrame?: number }) => value.beforeClipId === undefined || value.startFrame === undefined;

const sourceId = canonicalIdSchema.describe("Shot, shot:version or asset");
const sourceStartFrame = nonNegativeFrameSchema.optional().describe("Source in");

/** 一种填法。 */
const form = <K extends string, F extends z.ZodRawShape>(kind: K, fields: F) => z.object({ kind: z.enum([kind]).describe("Edit") }).extend(fields).strict();

const removal = { clipIds: z.array(canonicalIdSchema).min(1).describe("Clips and captions"), ripple: z.boolean().optional().describe("Close gap") };

const transitionEndpoints = { fromClipId: canonicalIdSchema.describe("Outgoing"), toClipId: canonicalIdSchema.describe("Incoming") };

const textFields = {
  text: z.string().trim().min(1).describe("Display text"),
  style: z.enum(["caption", "title"]).describe("Preset"),
  startFrame,
  endFrame: nonNegativeFrameSchema.describe("End frame"),
};
const textPatch = { ...z.object(textFields).partial().shape, ...textLayoutPatchSchema.shape };
const textEdit = <A extends [string, ...string[]]>(...actions: A) => form("text", { clipId: targetClip, action: z.enum(actions as A).describe("Mode"), ...textPatch })
  .refine((value) => Object.keys(textPatch).some((key) => value[key as keyof typeof value] !== undefined), { message: `write at least one of ${Object.keys(textPatch).join(", ")}` });

/** 只写要改的几项。音量和淡入淡出的范围由内核定，不在这里再写一份。 */
const audioPatch = z.object({
  gainDb: z.number().finite().optional().describe("Gain in dB"),
  muted: z.boolean().optional().describe("Silence"),
  fadeInFrames: nonNegativeFrameSchema.optional().describe("Fade in"),
  fadeOutFrames: nonNegativeFrameSchema.optional().describe("Fade out"),
}).strict().refine((value) => Object.keys(value).length > 0, { message: "audio patch requires at least one field" });

/** 下一步怎么办。带数字的，由拒绝的那一处把数字递进来。 */
type NextStep = string | ((...facts: never[]) => string);
type OperationRow = {
  /** 归应用内哪个工具。null = 只给外部客户端：应用内用 `trim`（带 `ripple`）、`replace`、`remove` 就够了。 */
  tool: "edit_timeline" | null;
  /** 有几种填法就列几份。 */
  forms: readonly [z.ZodTypeAny, ...z.ZodTypeAny[]];
  /** 会因为什么做不成，各自下一步怎么办。没写进这里的，内核里拒绝不了（编译不过）。 */
  refusals: Record<string, NextStep>;
};

const sourceRefusals = {
  source_not_found: "copy a shot id or resultIds entry from look_at_canvas, or an asset id from look_at_media",
  source_not_ready: (finished?: string, firstFrame?: string) => finished ? `write ${finished} to use its last finished version`
    : firstFrame ? `write ${firstFrame} to hold its place with its first frame, or leave it out and send the rest`
    : "generate it first, or leave it out and send the rest",
  source_unreadable: "use another version or source, or leave it out and send the rest",
  source_list_unreadable: "send the same edit once more",
} as const;
const windowRefusals = {
  source_window_out_of_range: (total: number) => `keep sourceStartFrame below ${total} and sourceEndFrame at most ${total}`,
  source_window_invalid: "write a sourceEndFrame after sourceStartFrame",
} as const;
const orderRefusals = {
  position_needs_picture: (frame: number) => `write startFrame ${frame} instead of beforeClipId`,
} as const;

/** 哪种操作都可能碰上的。 */
const COMMON_REFUSALS = {
  clip_not_found: "use one of the clip ids listed here",
  clips_overlap: "move, shorten or remove one of the two in the same batch",
  operation_frame_invalid: "write a whole frame number, 0 or higher",
  operation_delta_invalid: "write a whole number of frames",
  track_not_found: "read the timeline again and use what it lists",
  track_type_mismatch: "leave the track out",
} as const satisfies OperationRow["refusals"];

/** 模型能用的操作，一行一个（应用内外不一样的写法分两行）：归哪个工具、怎么填、做不成时说什么。只有我们自己代码用的操作写在内核里，模型看不见。 */
export const TIMELINE_OPERATIONS = {
  place: {
    tool: "edit_timeline",
    forms: [form("place", {
      items: z.array(z.object({
        sourceId,
        sourceStartFrame,
        sourceEndFrame: positiveFrameSchema.optional().describe("Source out"),
        clipId: canonicalIdSchema.optional().describe("New clip"),
      }).strict()).min(1).max(48).describe("Play order"),
      ...landing,
    }).refine(oneLanding, { message: "write beforeClipId or startFrame, not both" })],
    refusals: {
      ...sourceRefusals, ...windowRefusals, ...orderRefusals,
      place_occupied: (free: number) => `write startFrame ${free}, or trim or remove that sound in the same batch`,
      clip_id_duplicate: "leave clipId out, or write one that is not on the timeline yet",
      end_frame_invalid: "use a source with at least one frame",
    },
  },
  replace: {
    tool: "edit_timeline",
    forms: [form("replace", { clipId: targetClip, sourceId: sourceId.optional(), sourceStartFrame })
      .refine((value) => (value.sourceId ?? value.sourceStartFrame) !== undefined, { message: "write sourceId, sourceStartFrame or both" })],
    refusals: {
      ...sourceRefusals,
      replace_same_picture: "write the sourceId of another picture or video",
      replace_kind_mismatch: (clipId: string) => `use place to add it, and remove ${clipId} if it should go`,
      replace_too_short: (clipId: string, spare: number) => spare >= 0 ? `write sourceStartFrame ${spare} or lower` : `pick a longer source, or first trim ${clipId} on the right by deltaFrame ${spare} in the same batch`,
    },
  },
  move: {
    tool: "edit_timeline",
    forms: [form("move", { clipId: targetClip, ...landing })
      .refine((value) => oneLanding(value) && (value.beforeClipId ?? value.startFrame) !== undefined, { message: "write exactly one of beforeClipId and startFrame" })],
    refusals: { ...orderRefusals, move_position_required: "write beforeClipId or startFrame" },
  },
  remove: {
    tool: "edit_timeline",
    forms: [form("remove", { ...removal, clipId: targetClip, clipIds: removal.clipIds.optional() }), form("remove", removal)],
    refusals: { remove_ids_required: "write the clipIds to remove" },
  },
  split: {
    tool: "edit_timeline",
    forms: [form("split", { clipId: targetClip, atFrame: nonNegativeFrameSchema.describe("Cut point"), rightClipId: canonicalIdSchema.optional().describe("New segment") })],
    refusals: {
      split_out_of_range: (first: number, last: number) => first > last ? "it is one frame long, so leave it whole" : `write atFrame from ${first} to ${last}`,
      split_id_conflict: "leave rightClipId out, or write one that is not on the timeline yet",
    },
  },
  trim: {
    tool: "edit_timeline",
    forms: [form("trim", { clipId: targetClip, edge: z.enum(["left", "right"]).describe("Trim side"), deltaFrame, ripple: z.boolean().optional().describe("Later shots follow") })],
    refusals: { trim_ripple_needs_shot: "leave ripple out" },
  },
  "source-window": {
    tool: null,
    forms: [form("source-window", { clipId: targetClip, sourceStartFrame: nonNegativeFrameSchema.describe("Source in"), sourceEndFrame: nonNegativeFrameSchema.describe("Source out") })],
    refusals: {
      ...windowRefusals,
      source_window_unsupported: "use trim to change how long a still picture stays",
      source_window_overlap: (room: number) => `keep the window at most ${room} frames long, or move the next clip first`,
    },
  },
  ripple: {
    tool: null,
    forms: [form("ripple", { fromFrame: nonNegativeFrameSchema.describe("Shift from"), deltaFrame })],
    refusals: {
      ripple_inside_clip: "write a fromFrame where a clip starts",
      ripple_before_zero: "write a smaller negative deltaFrame",
      ripple_overlap: "write a smaller negative deltaFrame, or remove the clip in the way first",
    },
  },
  transition: {
    tool: "edit_timeline",
    forms: [
      form("transition", {
        ...transitionEndpoints, action: editAction("set"),
        type: z.enum(["cut", "dissolve", "fade", "match_cut", "whip_pan"]).describe("Effect"),
        durationFrames: positiveFrameSchema.optional().describe("Length"),
      }),
      form("transition", { ...transitionEndpoints, action: editAction("remove") }),
    ],
    refusals: {
      transition_type_required: "write type",
      transition_duration_invalid: "write durationFrames as a whole number from 1 up",
      transition_missing_endpoint: "use clip ids that are on the timeline",
      transition_non_visual: "use two pictures; fade sound with clip-audio",
      transition_different_track: "use two videos or two stills in a row",
      transition_wrong_order: "write the earlier clip as fromClipId",
      transition_not_adjacent: "use two clips with nothing between them",
      transition_not_contiguous: (gap: number) => `close the ${gap} frame gap between them first`,
      transition_invalid_duration: (most: number) => `write durationFrames from 1 to ${most}`,
      transition_duplicate_connection: "remove the transition already on that cut first",
      transition_unsupported_type: "write cut, dissolve or fade",
    },
  },
  text: {
    tool: "edit_timeline",
    forms: [
      form("text", { action: editAction("add"), id: canonicalIdSchema.describe("New clip"), ...textFields, sourceNodeId: canonicalIdSchema.optional().describe("Canvas source"), ...textLayoutPatchSchema.shape }),
      textEdit("edit"),
    ],
    refusals: {
      text_clip_not_found: "use one of the text ids listed here",
      text_id_conflict: "write an id that is not on the timeline yet",
      text_time_invalid: "write an endFrame after startFrame",
      text_layout_invalid: "write a valid position, scale or fontFamily",
    },
  },
  "text-by-part": { tool: null, forms: [textEdit("style", "time", "layout"), form("text", { clipId: targetClip, action: editAction("remove") })], refusals: {} },
  "clip-audio": {
    tool: "edit_timeline",
    forms: [form("clip-audio", { clipId: targetClip, audio: audioPatch.describe("Mix patch") })],
    refusals: {
      clip_audio_unsupported: "write the id of a video or sound clip",
      clip_audio_gain_invalid: (low: number, high: number) => `write gainDb from ${low} to ${high}`,
      clip_audio_fade_invalid: (most: number) => `write at most ${most} frames`,
      clip_audio_fade_overlap: (most: number) => `make fadeInFrames plus fadeOutFrames at most ${most}`,
    },
  },
  "clip-framing": {
    tool: "edit_timeline",
    forms: [form("clip-framing", { clipId: targetClip, framing: framingPatchSchema.describe("View patch") })],
    refusals: { clip_framing_unsupported: "write the id of a picture", clip_framing_invalid: "write fit, scale, offsetX or offsetY within their limits" },
  },
} as const satisfies Record<string, OperationRow>;

type Rows = typeof TIMELINE_OPERATIONS;
type Together<T> = (T extends unknown ? (each: T) => void : never) extends (all: infer A) => void ? A : never;
/** 同一个码写在两行里，下一步也得一样，否则编译不过。 */
type Refusals = typeof COMMON_REFUSALS & Together<Rows[keyof Rows]["refusals"]>;
export type RefusalCode = keyof Refusals;
export type RefusalFacts<C extends RefusalCode> = Refusals[C] extends (...facts: infer F) => string ? F : [];
const NEXT_STEPS: Record<string, NextStep> = Object.assign({}, COMMON_REFUSALS, ...Object.values(TIMELINE_OPERATIONS).map(({ refusals }) => refusals));
export const TIMELINE_REFUSAL_CODES: readonly string[] = Object.keys(NEXT_STEPS);
/** 拒绝的整句：事实，加上表里那句下一步。 */
export const refusalText = <C extends RefusalCode>(code: C, fact: string, ...facts: RefusalFacts<C>): string => {
  const step = NEXT_STEPS[code];
  return `${fact}. Next: ${typeof step === "function" ? step(...facts as never[]) : step}`;
};

type ModelOperationSchema = Rows[keyof Rows]["forms"][number];
const operationsOf = (rows: readonly OperationRow[]) => z.union(rows.flatMap(({ forms }) => forms) as unknown as [ModelOperationSchema, ModelOperationSchema, ...ModelOperationSchema[]]);
/** 给模型看的参数说明，从上面那张表按行序拼出来。 */
export const timelineOperationSchema = operationsOf(Object.values(TIMELINE_OPERATIONS));
/** 每种操作必填哪几项。对外的参数表把所有操作摊平成一张，看不出来，靠这一行说。几种填法用 or 连，要的一样的操作写在一起。 */
const requiredByKind = new Map<string, string>();
for (const form of Object.values(TIMELINE_OPERATIONS).flatMap(({ forms }): readonly z.ZodTypeAny[] => forms)) {
  const { kind, action, ...fields } = ((form instanceof z.ZodEffects ? form.innerType() : form) as z.AnyZodObject).shape as Record<string, z.ZodTypeAny>;
  const name = [kind, action].flatMap((field) => field instanceof z.ZodEnum ? field.options.join("/") : []).join(" ");
  const required = Object.keys(fields).filter((field) => !fields[field].isOptional()).join(", ");
  requiredByKind.set(name, requiredByKind.has(name) ? `${requiredByKind.get(name)} or ${required}` : required);
}
const kindsByRequired = new Map<string, Map<string, string[]>>();
for (const [name, required] of requiredByKind) {
  const [kind, ...actions] = name.split(" ");
  const kinds = kindsByRequired.get(required) ?? new Map<string, string[]>();
  kindsByRequired.set(required, kinds.set(kind, [...kinds.get(kind) ?? [], ...actions]));
}
const kindNames = (kinds: ReadonlyMap<string, readonly string[]>) => [...kinds].map(([kind, actions]) => [kind, actions.join("/")].filter(Boolean).join(" ")).join(", ");
export const timelineOperationRequirements = `Needs: ${[...kindsByRequired].map(([required, kinds]) => `${kindNames(kinds)}: ${required}`).join("; ")}`;
/** 应用内的模型看的是同一张表里归它那个工具的几行。 */
export const inAppTimelineOperationSchema = operationsOf(Object.values(TIMELINE_OPERATIONS).filter(({ tool }) => tool !== null));
export type ModelTimelineOperation = z.infer<ModelOperationSchema>;
