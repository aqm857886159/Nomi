// 应用内改时间轴的工具，一行一个：说什么、填什么、转成操作表里的哪几步。声明、转换、来源、面板名单都从这张表推。
// 这里只换写法，不带规则：落在哪、行不行、为什么不行，都归内核（`timelineOperationRules.ts`）。
import { z } from "zod";
import type { VerbDescription } from "../agentCapabilities/verbDeclaration";
import type { VerbFieldProvenance } from "../agentCapabilities/verbs/verbFieldProvenance";
import { atLeastOne, exactlyOneLanding, IN_APP_TIMELINE_OPERATIONS, layer, PLACE_MOST, shapeOf } from "./timelineOperations";

const TABLE = IN_APP_TIMELINE_OPERATIONS;

type Rows = typeof TABLE;
export type TimelineToolName = Rows[keyof Rows]["tools"][number];
/** 操作表里归这个工具的那几种。 */
type OperationOf<T> = { [K in keyof Rows]: T extends Rows[K]["tools"][number] ? z.infer<Rows[K]["forms"][number]> : never }[keyof Rows];
/** 一步操作，和它是参数里哪一处写的（拒绝时那句话的开头；它的 items 各从哪来，接在后面写）。 */
type Step<O> = Readonly<{ operation: O; from: string[] }>;
type Row<T, S extends z.ZodTypeAny> = Readonly<{
  describe: VerbDescription;
  schema: S;
  example?: Readonly<{ when: string; arguments: z.input<S> & Record<string, unknown> }>;
  /** 每个字段的值从哪来。 */
  source: Readonly<Record<keyof z.input<S>, readonly VerbFieldProvenance[]>>;
  toOperations(args: z.output<S>, step: (operation: OperationOf<T>, ...from: [string, ...string[]]) => Step<OperationOf<T>>): Step<OperationOf<T>>[];
}>;
const tool = <T extends TimelineToolName, S extends z.ZodTypeAny>(name: T, { toOperations, ...row }: Row<T, S>) => ({
  name, ...row, stepsOf: (args: unknown) => toOperations(row.schema.parse(args), (operation, ...from) => ({ operation, from })),
});

const object = <F extends z.ZodRawShape>(fields: F) => z.strictObject(fields);
const list = <I extends z.ZodType>(item: I, most: number) => z.array(item).min(1).max(most).describe("In order");
/** 换一句说明，写在最里层：发给模型前的检查认那一层，外层再写一句就是两句只发得出去一句。 */
const says = <Z extends z.ZodType>(field: Z, text: string): Z =>
  (field instanceof z.ZodOptional ? (field.unwrap() as z.ZodType).describe(text).optional() : field.describe(text)) as Z;
const fromCanvas = ["model-authored", "from-read:look_at_canvas.id"] as const;
const fromAudio = [...fromCanvas, "from-read:search_media.id"] as const;
const fromTimeline = ["model-authored", "from-read:read_timeline.pictures"] as const;

const { startFrame, beforeClipId, items } = shapeOf(TABLE.place.forms[0]);
const { sourceId, sourceStartFrame, sourceEndFrame } = shapeOf(items.element);
const move = shapeOf(TABLE.move.forms[0]);
const { clipId, ripple, durationFrames } = shapeOf(TABLE.trim.forms[1]);
const audio = shapeOf(TABLE["clip-audio"].forms[0].shape.audio);
const framing = shapeOf(TABLE["clip-framing"].forms[0].shape.framing);
const { kind: _transition, action: _set, ...transition } = shapeOf(TABLE.transition.forms[0]);
const { kind: _text, action: _edit, clipId: _clipId, position, look: appearance, ...text } = shapeOf(TABLE.text.forms[1]);
const { text: words, startFrame: textStart, endFrame, style } = shapeOf(TABLE.text.forms[0]);

const source = {
  sourceId: says(sourceId, "Shot, shot:version or asset id"),
  sourceStartFrame: says(sourceStartFrame, "Start frame (default 0)"),
  sourceEndFrame: says(sourceEndFrame, "Exclusive end frame (default full)"),
};
const length = {
  durationFrames: says(durationFrames.optional(), "New length (frames)"),
  trimStartFrames: says(shapeOf(TABLE.trim.forms[0]).deltaFrame.optional(), "Trim frames from start (negative extends)"),
};
const mix = { ...audio, gainDb: says(audio.gainDb, "Gain dB (0=as recorded)") };
const look = { x: says(shapeOf(position).x, "0-1 width"), y: says(shapeOf(position).y, "0-1 height"), scale: text.scale, fontFamily: text.fontFamily, ...shapeOf(appearance) };
/** 工具里平铺位置和外观，操作里分别合成补丁。 */
const placed = <V extends { x?: number; y?: number; preset?: string; color?: string }>({ x, y, preset, color, ...rest }: V) => ({
  ...rest,
  ...((x ?? y) === undefined ? {} : { position: { x, y } }),
  ...((preset ?? color) === undefined ? {} : { look: { ...(preset === undefined ? {} : { preset }), ...(color ? { color } : {}) } }),
});
/** 从一条里挑出归这一种操作的几项；一项都没写就没有这一步。 */
const picked = <F extends z.ZodRawShape>(fields: F, item: object) => [z.object(fields).parse(item)].filter((patch) => Object.keys(patch).length > 0);

export const TIMELINE_TOOLS = {
  add_clips: tool("add_clips", {
    describe: { does: "Append shots or assets to the timeline in order.", params: "Audio starts at frame 0 unless startFrame is set. Use insert_clips to insert mid-timeline." },
    schema: object({ clips: list(object({ ...source, startFrame: says(startFrame, "Placement frame (optional)"), layer }), PLACE_MOST) }),
    example: { when: "Put the first 3 seconds of a shot at the end:", arguments: { clips: [{ sourceId: "node-4", sourceEndFrame: 90 }] } },
    source: { clips: fromCanvas },
    toOperations({ clips }, step) {
      const each = clips.map(({ startFrame, layer, ...item }, index) => ({ startFrame, layer, item, from: `clips[${index}]` }));
      const inOrder = each.filter(({ startFrame, layer }) => (startFrame ?? layer) === undefined);
      return [
        ...inOrder.length ? [step({ kind: "place", items: inOrder.map(({ item }) => item) }, "", ...inOrder.map(({ from }) => from))] : [],
        ...each.filter((clip) => !inOrder.includes(clip)).map(({ startFrame, layer, item, from }) => step({ kind: "place", items: [item], startFrame, layer }, from)),
      ];
    },
  }),
  insert_clips: tool("insert_clips", {
    describe: { does: "Insert shots or assets before a clip, shifting later clips." },
    schema: object({ beforeClipId: says(beforeClipId.unwrap(), "Insert before"), clips: list(object(source), PLACE_MOST) }),
    source: { beforeClipId: fromTimeline, clips: fromCanvas },
    toOperations: ({ beforeClipId, clips }, step) => [step({ kind: "place", items: clips, beforeClipId }, "beforeClipId", ...clips.map((_, index) => `clips[${index}]`))],
  }),
  move_clips: tool("move_clips", {
    describe: { does: "Move clips.", params: 'Pictures: beforeClipId or "end" (closes gaps). Audio, captions and titles: give startFrame.' },
    schema: object({ moves: list(object({ clipId, beforeClipId: move.beforeClipId, startFrame: move.startFrame, layer }).refine(...exactlyOneLanding), 64) }),
    source: { moves: fromTimeline },
    toOperations: ({ moves }, step) => moves.map((each, index) => step({ kind: "move", ...each }, `moves[${index}]`)),
  }),
  remove_clips: tool("remove_clips", {
    describe: { does: "Remove clips, captions or titles by id.", params: "ripple closes the gap; without it the gap stays." },
    schema: object({ clipIds: list(clipId, 128), ripple }),
    source: { clipIds: fromTimeline, ripple: ["model-authored"] },
    toOperations: (args, step) => [step({ kind: "remove", ...args }, "clipIds")],
  }),
  split_clips: tool("split_clips", {
    describe: { does: "Split clips in two without moving anything.", params: "Returns the new clip ids." },
    schema: object({ splits: list(object({ clipId: says(clipId, "Clip to cut; repeat the same id for several cuts"), atFrame: says(TABLE.split.forms[0].shape.atFrame, "Timeline frame") }), 64) }),
    source: { splits: fromTimeline },
    // 从后往前切：先切前面那刀，后面的画面会换编号，第二刀就找不到了。
    toOperations: ({ splits }, step) => splits.map((split, index) => step({ kind: "split", ...split }, `splits[${index}]`)).sort((left, right) => right.operation.atFrame - left.operation.atFrame),
  }),
  set_clip_properties: tool("set_clip_properties", {
    describe: { does: "Patch clip length, audio or framing (only supplied fields change).", params: "New length trims/extends the end; use swap_clip_media to change footage." },
    schema: object({ items: list(object({ clipId, ...length, ripple: says(ripple, "Shift later clips"), ...mix, ...framing }).refine(...atLeastOne({ ...length, ...mix, ...framing })), 64) }),
    example: { when: "Cut one clip to 3 seconds and turn another down:", arguments: { items: [{ clipId: "c1", durationFrames: 90, ripple: true }, { clipId: "c2", gainDb: -12 }] } },
    source: { items: fromTimeline },
    toOperations: ({ items }, step) => items.flatMap(({ clipId, durationFrames, trimStartFrames, ripple, ...patch }, index) => [
      ...trimStartFrames === undefined ? [] : [{ kind: "trim", clipId, edge: "left", deltaFrame: trimStartFrames, ripple } as const],
      ...durationFrames === undefined ? [] : [{ kind: "trim", clipId, durationFrames, ripple } as const],
      ...picked(mix, patch).map((audio) => ({ kind: "clip-audio", clipId, audio } as const)),
      ...picked(framing, patch).map((framing) => ({ kind: "clip-framing", clipId, framing } as const)),
    ].map((operation) => step(operation, `items[${index}]`))),
  }),
  swap_clip_media: tool("swap_clip_media", {
    describe: { does: "Replace a clip's source media or source offset, keeping position, length and framing." },
    schema: object({ clipId, sourceId: source.sourceId.optional(), sourceStartFrame: source.sourceStartFrame }).refine(...atLeastOne({ sourceId, sourceStartFrame })),
    source: { clipId: fromTimeline, sourceId: fromCanvas, sourceStartFrame: ["model-authored"] },
    toOperations: (args, step) => [step({ kind: "replace", ...args }, "")],
  }),
  set_transitions: tool("set_transitions", {
    describe: { does: "Set transitions on cuts between neighbouring clips.", params: "Use type cut to remove a transition." },
    schema: object({ items: list(object({ ...transition, durationFrames: says(transition.durationFrames, "Length in frames; omit for cut") }), 64) }),
    source: { items: fromTimeline },
    toOperations: ({ items }, step) => items.map(({ type, durationFrames, ...cut }, index) => step(type === "cut"
      ? { kind: "transition", action: "remove", ...cut } : { kind: "transition", action: "set", type, durationFrames, ...cut }, `items[${index}]`)),
  }),
  add_texts: tool("add_texts", {
    describe: { does: "Add captions or titles (use caption for subtitles; title only when asked)." },
    schema: object({ texts: list(object({ text: words, startFrame: textStart, endFrame: says(endFrame, "Exclusive end frame"), style, ...look }), 128) }),
    source: { texts: ["model-authored"] },
    toOperations: ({ texts }, step) => texts.map((text, index) => step({ kind: "text", action: "add", id: `text-${crypto.randomUUID()}`, ...placed(text) }, `texts[${index}]`)),
  }),
  update_texts: tool("update_texts", {
    describe: { does: "Patch captions or titles (supplied fields only; remove with remove_clips)." },
    schema: object({ items: list(object({ clipId, ...text, ...look }).refine(...atLeastOne({ ...text, ...look })), 128) }),
    source: { items: fromTimeline },
    toOperations: ({ items }, step) => items.map((item, index) => step({ kind: "text", action: "edit", ...placed(item) }, `items[${index}]`)),
  }),
  set_aspect_ratio: tool("set_aspect_ratio", {
    describe: {
      does: "Change the timeline aspect ratio, keeping all clips, timings and manual framings intact.",
      params: "Returns which clips show black bars or crop; use set_clip_properties to adjust framing.",
    },
    schema: object({
      aspectRatio: says(
        shapeOf(TABLE.aspect.forms[0]).aspectRatio,
        "Target aspect ratio (e.g. 9:16 or 16:9)",
      ),
    }),
    example: { when: "Switch the cut to 9:16 portrait:", arguments: { aspectRatio: "9:16" } },
    source: { aspectRatio: ["model-authored"] },
    toOperations: ({ aspectRatio }, step) => [step({ kind: "aspect", aspectRatio }, "aspectRatio")],
  }),
  add_voiceovers: tool("add_voiceovers", {
    describe: { does: "Place full voiceovers at exact timeline frames; overlapping items stack on new lines." },
    schema: TABLE["place-voiceovers"].forms[0].omit({ kind: true }),
    source: { items: fromAudio },
    toOperations: ({ items }, step) => [
      step({ kind: "place-voiceovers", items }, "", ...items.map((_, index) => `items[${index}]`)),
    ],
  }),
  replace_clip_audio: tool("replace_clip_audio", {
    describe: { does: "Mute a video clip and add matching audio from frame 0, trimmed to fit; short audio fails." },
    schema: TABLE["replace-clip-audio"].forms[0].omit({ kind: true }),
    source: { clipId: fromTimeline, sourceId: fromAudio },
    toOperations: (args, step) => [step({ kind: "replace-clip-audio", ...args }, "")],
  }),
} satisfies { [T in TimelineToolName]: { name: T } };

export const isTimelineTool = (name: string): name is TimelineToolName => Object.prototype.hasOwnProperty.call(TIMELINE_TOOLS, name);
/** 一次调用做哪几步，每一步是参数里哪一处写的；别的工具没有。 */
export function timelineEditOf(name: string, args: unknown) {
  const steps = isTimelineTool(name) ? TIMELINE_TOOLS[name].stepsOf(args) : undefined;
  return steps && { operations: steps.map(({ operation }) => operation), from: steps.map(({ from }) => from) };
}
