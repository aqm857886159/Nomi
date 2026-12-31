import { z } from "zod";
import { TRANSITION_TYPES } from "./transitionTypes";
import { framingPatchSchema, previewAspectSchema, textLayoutPatchSchema } from "../agentCapabilities/timelineVisuals";

const canonicalIdSchema = z.string().trim().min(1);
const nonNegativeFrameSchema = z.int().nonnegative();
const positiveFrameSchema = z.int().positive();
const integerFrameSchema = z.int();

const targetClip = canonicalIdSchema.describe("Clip id (read_timeline)");
const startFrame = nonNegativeFrameSchema.describe("Start frame (>=0)");
const deltaFrame = integerFrameSchema.describe("Frames, minus = earlier");
const ripple = z.boolean().optional().describe("Later shots follow");
const editAction = <T extends string>(action: T) => z.enum([action]).describe("Op action");

/** 放在哪一处的两种说法：排在哪一段前面，或从第几帧起。不能都写。 */
const landing = {
  beforeClipId: canonicalIdSchema.optional().describe("Insert before"),
  startFrame: startFrame.optional(),
};
/** 叠在第几层：0 是一镜接一镜的主行，往上盖住下面的，负数垫在主行下面；声音从上往下数。不写就不换行。 */
export const layer = z.int().optional().describe("Row: 0 = main, higher covers lower");
const oneLanding = (value: { beforeClipId?: string; startFrame?: number }) => value.beforeClipId === undefined || value.startFrame === undefined;
export const exactlyOneLanding = [(value: { beforeClipId?: string; startFrame?: number }) => oneLanding(value) && (value.beforeClipId ?? value.startFrame) !== undefined,
  { message: "write exactly one of beforeClipId and startFrame" }] as const;
/** 几项都选填，但总得写一项。 */
export const atLeastOne = (fields: object) => [(value: object) => Object.entries(value).some(([key, written]) => key in fields && written !== undefined),
  { message: `write at least one of ${Object.keys(fields).join(", ")}` }] as const;
export const PLACE_MOST = 48;

const sourceId = canonicalIdSchema.describe("Shot, shot:version or asset");
const sourceStartFrame = nonNegativeFrameSchema.optional().describe("Source in");

/** 一种填法。 */
const form = <K extends string, F extends z.ZodRawShape>(kind: K, fields: F) => z.strictObject({ kind: z.enum([kind]).describe("Timeline op kind") }).extend(fields);

const removal = { clipIds: z.array(canonicalIdSchema).min(1).describe("Clips and captions"), ripple: z.boolean().optional().describe("Close gap") };

const transitionEndpoints = { fromClipId: canonicalIdSchema.describe("Outgoing clip id"), toClipId: canonicalIdSchema.describe("Incoming clip id") };

const textFields = {
  text: z.string().trim().min(1).describe("Display text"),
  style: z.enum(["caption", "title"]).describe("caption: bottom; title: centered"),
  startFrame,
  endFrame: nonNegativeFrameSchema.describe("Exclusive end frame"),
};
const textPatch = { ...z.object(textFields).partial().shape, ...textLayoutPatchSchema.shape };
const textEdit = <A extends [string, ...string[]]>(...actions: A) => form("text", { clipId: targetClip, action: z.enum(actions as A).describe("Op action"), ...textPatch })
  .refine(...atLeastOne(textPatch));

/** 只写要改的几项。音量和淡入淡出的范围由内核定，不在这里再写一份。 */
const audioPatch = z.strictObject({
  gainDb: z.number().optional().describe("Gain in dB"),
  muted: z.boolean().optional().describe("Mute audio"),
  fadeInFrames: nonNegativeFrameSchema.optional().describe("Fade-in frames"),
  fadeOutFrames: nonNegativeFrameSchema.optional().describe("Fade-out frames"),
}).refine((value) => Object.keys(value).length > 0, { message: "audio patch requires at least one field" });

/** 下一步怎么办。带数字的，由拒绝的那一处把数字递进来。 */
type NextStep = string | ((...facts: never[]) => string);
type OperationRow = {
  /** 应用内哪几个工具会用到它（`timelineTools.ts`）。空的 = 只给外部客户端：应用内用 `trim`（带 `ripple`）、`replace`、`remove` 就够了。 */
  tools: readonly string[];
  /** 有几种填法就列几份。 */
  forms: readonly [z.ZodType, ...z.ZodType[]];
  /** 会因为什么做不成，各自下一步怎么办。没写进这里的，内核里拒绝不了（编译不过）。 */
  refusals: Record<string, NextStep>;
};

const sourceRefusals = {
  source_not_found: "read the canvas and copy the id of a shot or of one of its versions, or copy an asset id from the project media",
  source_not_ready: (finished?: string, firstFrame?: string, audioOnly?: boolean) => finished
    ? (audioOnly ? `write ${finished} if it is a finished sound, or pick an audio asset/shot` : `write ${finished} to use its last finished version`)
    : audioOnly
      ? "use a finished audio shot or audio asset, or generate the audio first"
      : firstFrame ? `write ${firstFrame} to hold its place with its first frame, or leave it out and send the rest`
      : "generate it first, or leave it out and send the rest",
  source_unreadable: "use another version or source, or leave it out and send the rest",
  source_list_unreadable: "send the same edit once more",
} as const;
const windowRefusals = {
  source_window_out_of_range: (total: number) => `keep sourceStartFrame below ${total} and sourceEndFrame at most ${total}`,
  source_window_invalid: "write a sourceEndFrame after sourceStartFrame",
} as const;
const orderRefusals = { before_needs_picture: "name a picture as beforeClipId" } as const;

/** 哪种操作都可能碰上的。 */
const COMMON_REFUSALS = {
  clip_not_found: "use one of the clip ids listed here",
  clips_overlap: "move, shorten or remove one of the two",
  operation_frame_invalid: "write a whole frame number, 0 or higher",
  operation_delta_invalid: "write a whole number of frames",
  track_not_found: "read the timeline again and use what it lists",
  track_type_mismatch: "leave the track out",
} as const satisfies OperationRow["refusals"];

/** 模型能用的操作，一行一个（应用内外不一样的写法分两行）：归哪个工具、怎么填、做不成时说什么。只有我们自己代码用的操作写在内核里，模型看不见。 */
export const TIMELINE_OPERATIONS = {
  place: {
    tools: ["add_clips", "insert_clips"],
    forms: [form("place", {
      items: z.array(z.strictObject({
        sourceId,
        sourceStartFrame,
        sourceEndFrame: positiveFrameSchema.optional().describe("Source out"),
        clipId: canonicalIdSchema.optional().describe("New clip"),
      })).min(1).max(PLACE_MOST).describe("Play order"),
      ...landing,
      layer,
    }).refine(oneLanding, { message: "write beforeClipId or startFrame, not both" })],
    refusals: {
      ...sourceRefusals, ...windowRefusals, ...orderRefusals,
      place_occupied: (free: number) => `put it at frame ${free}, write layer 1 to play both, or shorten or remove that sound first`,
      clip_id_duplicate: "give the new clip an id that is not on the timeline yet, or none",
      end_frame_invalid: "use a source with at least one frame",
    },
  },
  replace: {
    tools: ["swap_clip_media"],
    forms: [form("replace", { clipId: targetClip, sourceId: sourceId.optional(), sourceStartFrame })
      .refine(...atLeastOne({ sourceId, sourceStartFrame }))],
    refusals: {
      ...sourceRefusals,
      replace_same_picture: "write the sourceId of another picture or video",
      replace_kind_mismatch: (clipId: string) => `use a source of the same kind, or remove ${clipId} and add this one`,
      /** length = 这一段多长；total = 新素材多长；from = 要从素材的第几帧放起。 */
      replace_too_short: (clipId: string, { length, total, from }: { length: number; total: number; from: number }) => total >= length ? `write sourceStartFrame ${total - length} or lower`
        : `pick a longer source, or first shorten ${clipId} to ${from < total ? `${total - from} frames` : `${total} frames and write sourceStartFrame 0`}`,
    },
  },
  move: {
    tools: ["move_clips"],
    forms: [form("move", { clipId: targetClip, ...landing, beforeClipId: landing.beforeClipId.describe('"end" = last'), layer })
      .refine(...exactlyOneLanding)],
    refusals: {
      ...orderRefusals,
      position_needs_picture: (frame: number) => `write startFrame ${frame} instead of beforeClipId`,
      move_position_required: "write beforeClipId or startFrame",
    },
  },
  remove: {
    tools: ["remove_clips"],
    forms: [form("remove", { ...removal, clipId: targetClip, clipIds: removal.clipIds.optional() }), form("remove", removal)],
    refusals: { remove_ids_required: "write the clipIds to remove" },
  },
  split: {
    tools: ["split_clips"],
    forms: [form("split", { clipId: targetClip, atFrame: nonNegativeFrameSchema.describe("Cut point"), rightClipId: canonicalIdSchema.optional().describe("New segment") })],
    refusals: {
      split_out_of_range: (first: number, last: number) => first > last ? "it is one frame long, so leave it whole" : `write atFrame from ${first} to ${last}`,
      split_id_conflict: "give the new half an id that is not on the timeline yet, or none",
    },
  },
  trim: {
    tools: ["set_clip_properties"],
    forms: [
      form("trim", { clipId: targetClip, edge: z.enum(["left", "right"]).describe("Trim side"), deltaFrame, ripple }),
      form("trim", { clipId: targetClip, durationFrames: positiveFrameSchema.describe("New length; the end moves"), ripple }),
    ],
    refusals: { trim_ripple_needs_shot: "leave ripple out" },
  },
  "source-window": {
    tools: [],
    forms: [form("source-window", { clipId: targetClip, sourceStartFrame: nonNegativeFrameSchema.describe("Source in"), sourceEndFrame: nonNegativeFrameSchema.describe("Source out") })],
    refusals: {
      ...windowRefusals,
      source_window_unsupported: "change how long that picture stays instead",
      source_window_overlap: (room: number) => `keep the window at most ${room} frames long, or move the next clip first`,
    },
  },
  ripple: {
    tools: [],
    forms: [form("ripple", { fromFrame: nonNegativeFrameSchema.describe("Shift from"), deltaFrame })],
    refusals: {
      ripple_inside_clip: "write a fromFrame where a clip starts",
      ripple_before_zero: "write a smaller negative deltaFrame",
      ripple_overlap: "write a smaller negative deltaFrame, or remove the clip in the way first",
    },
  },
  transition: {
    tools: ["set_transitions"],
    forms: [
      form("transition", {
        ...transitionEndpoints, action: editAction("set"),
        type: z.enum(TRANSITION_TYPES).describe("Transition type"),
        durationFrames: positiveFrameSchema.optional().describe("Transition frames"),
      }),
      form("transition", { ...transitionEndpoints, action: editAction("remove") }),
    ],
    refusals: {
      transition_type_required: "write type",
      transition_duration_invalid: "write durationFrames as a whole number from 1 up",
      transition_missing_endpoint: "use clip ids that are on the timeline",
      transition_non_visual: "use two pictures; sound fades in and out on its own clip",
      transition_different_track: "use two videos or two stills in a row",
      transition_wrong_order: "write the earlier clip as fromClipId",
      transition_not_contiguous: (gap: number) => `These two clips do not touch (${gap} frames between them). Use two clips where one starts exactly where the other ends; if nothing sits between these two, close the gap first`,
      transition_invalid_duration: (most: number) => `write durationFrames from 1 to ${most}`,
      transition_duplicate_connection: "remove the transition already on that cut first",
    },
  },
  text: {
    tools: ["add_texts", "update_texts"],
    forms: [
      form("text", { action: editAction("add"), id: canonicalIdSchema.describe("New clip"), ...textFields, sourceNodeId: canonicalIdSchema.optional().describe("Canvas source"), ...textLayoutPatchSchema.shape }),
      textEdit("edit"),
    ],
    refusals: {
      text_clip_not_found: "use one of the text ids listed here",
      text_id_conflict: "give the new text an id that is not on the timeline yet",
      text_time_invalid: "write an endFrame after startFrame",
      text_title_preset: "drop preset for titles (color, position, scale and fontFamily work), or use style caption",
      text_layout_invalid: "write x and y from 0 to 1, and scale or fontFamily within their limits",
    },
  },
  "text-by-part": { tools: [], forms: [textEdit("style", "time", "layout"), form("text", { clipId: targetClip, action: editAction("remove") })], refusals: {} },
  "clip-audio": {
    tools: ["set_clip_properties"],
    forms: [form("clip-audio", { clipId: targetClip, audio: audioPatch.describe("Mix patch") })],
    refusals: {
      clip_audio_unsupported: "write the id of a video or sound clip",
      clip_audio_gain_invalid: (low: number, high: number) => `write gainDb from ${low} to ${high}`,
      clip_audio_fade_invalid: (most: number) => `write at most ${most} frames`,
      clip_audio_fade_overlap: (most: number) => `make fadeInFrames plus fadeOutFrames at most ${most}`,
    },
  },
  "clip-framing": {
    tools: ["set_clip_properties"],
    forms: [form("clip-framing", { clipId: targetClip, framing: framingPatchSchema.describe("View patch") })],
    refusals: { clip_framing_unsupported: "write the id of a picture", clip_framing_invalid: "write fit, scale, offsetX or offsetY within their limits" },
  },
  aspect: {
    tools: ["set_aspect_ratio"],
    forms: [form("aspect", { aspectRatio: previewAspectSchema.describe("Target aspect ratio: 16:9, 9:16, 1:1, 4:5, 3:4, 4:3 or 21:9") })],
    refusals: {},
  },
} as const satisfies Record<string, OperationRow>;

const audioSourceId = canonicalIdSchema.describe("Audio id");
const audioRefusals = { source_not_audio: "use the sourceId of an audio file" } as const;

const INTERNAL_AUDIO_OPERATIONS = {
  "place-voiceovers": {
    tools: ["add_voiceovers"],
    forms: [form("place-voiceovers", {
      items: z.array(z.strictObject({
        sourceId: audioSourceId,
        startFrame,
      })).min(1).max(PLACE_MOST).describe("Voiceovers"),
    })],
    refusals: audioRefusals,
  },
  "replace-clip-audio": {
    tools: ["replace_clip_audio"],
    forms: [form("replace-clip-audio", {
      clipId: targetClip,
      sourceId: audioSourceId,
    })],
    refusals: {
      ...audioRefusals,
      replace_needs_video: "use the clipId of a video",
      replace_audio_ambiguous: (audioIds?: readonly string[]) => `swap or remove the existing audio clip${Array.isArray(audioIds) && audioIds.length ? ` (${audioIds.join(", ")})` : ""} before replacing audio again`,
    },
  },
} as const satisfies Record<string, OperationRow>;

type Rows = typeof TIMELINE_OPERATIONS;
export const IN_APP_TIMELINE_OPERATIONS = { ...TIMELINE_OPERATIONS, ...INTERNAL_AUDIO_OPERATIONS } as const;
type RefusalRows = typeof IN_APP_TIMELINE_OPERATIONS;
type Together<T> = (T extends unknown ? (each: T) => void : never) extends (all: infer A) => void ? A : never;
/** 同一个码写在两行里，下一步也得一样，否则编译不过。 */
type Refusals = typeof COMMON_REFUSALS & Together<RefusalRows[keyof RefusalRows]["refusals"]>;
export type RefusalCode = keyof Refusals;
export type RefusalFacts<C extends RefusalCode> = Refusals[C] extends (...facts: infer F) => string ? F : [];
const NEXT_STEPS: Record<string, NextStep> = Object.assign({}, COMMON_REFUSALS, ...Object.values(IN_APP_TIMELINE_OPERATIONS).map(({ refusals }) => refusals));
export const TIMELINE_REFUSAL_CODES: readonly string[] = Object.keys(NEXT_STEPS);
/** 拒绝的整句：事实，加上表里那句下一步。 */
export const refusalText = <C extends RefusalCode>(code: C, fact: string, ...facts: RefusalFacts<C>): string => {
  const step = NEXT_STEPS[code];
  return `${fact}. Next: ${typeof step === "function" ? step(...facts as never[]) : step}`;
};

type Peeled<S> = S extends z.ZodOptional<infer I> ? Peeled<I> : S extends z.ZodObject<infer F> ? F : never;
/** 一份 schema 里的字段：选填、附加条件这几层壳剥掉。 */
export const shapeOf = <S extends z.ZodType>(schema: S): Peeled<S> => {
  let at: z.core.$ZodType = schema;
  while (at instanceof z.ZodOptional || at instanceof z.ZodDefault || at instanceof z.ZodNullable || at instanceof z.ZodPipe) {
    at = at instanceof z.ZodPipe ? at.in : at.unwrap();
  }
  if (at instanceof z.ZodObject) return at.shape as Peeled<S>;
  throw new Error("shapeOf: expected an object schema");
};
type ModelOperationSchema = Rows[keyof Rows]["forms"][number];
const EVERY_FORM = Object.values(TIMELINE_OPERATIONS).flatMap(({ forms }): readonly z.ZodType[] => forms);
/** 给外部客户端看的参数说明，从上面那张表按行序拼出来。应用内的看 `timelineTools.ts`。 */
export const timelineOperationSchema = z.union(EVERY_FORM as unknown as [ModelOperationSchema, ModelOperationSchema, ...ModelOperationSchema[]]);
/** 每种操作必填哪几项。对外的参数表把所有操作摊平成一张，看不出来，靠这一行说。几种填法用 or 连，要的一样的操作写在一起。 */
const requiredByKind = new Map<string, string>();
for (const form of EVERY_FORM) {
  const { kind, action, ...fields } = shapeOf(form) as Record<string, z.ZodType>;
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
export type ModelTimelineOperation = z.infer<ModelOperationSchema>;

export const inAppTimelineOperationSchema = z.union([
  timelineOperationSchema,
  INTERNAL_AUDIO_OPERATIONS["place-voiceovers"].forms[0],
  INTERNAL_AUDIO_OPERATIONS["replace-clip-audio"].forms[0],
]);
export type InAppTimelineOperation = z.infer<typeof inAppTimelineOperationSchema>;
