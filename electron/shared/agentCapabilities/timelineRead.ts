import { z } from "zod";
import { changedFields, checkSeenWrite, stamp, type Edit, type EditReader, type Evidence, type Observation, type Target } from './seenWrite'
import { DEFAULT_TEXT_FONT_ID, DEFAULT_TEXT_POSITION, framingSchema, previewAspectSchema, resolveCaptionLook, textLayoutSchema, type TextLayoutPatch } from "./timelineVisuals";
import { TRANSITION_TYPES } from "../timeline/transitionTypes";
import { timelineOperationSchema, type InAppTimelineOperation } from "../timeline/timelineOperations";

import type { CapabilityContract } from "./capabilityContract";
import { drawnPictureSchema, filmFindingSchema, noPicture } from "./filmSheet";

export { timelineOperationRequirements } from "../timeline/timelineOperations";

const canonicalIdSchema = z.string().trim().min(1);
const revisionSchema = canonicalIdSchema.max(64);
const nonNegativeFrameSchema = z.int().nonnegative();
const positiveFrameSchema = z.int().positive();

/** 只给人读的投影。旧记录没有它，编辑和核对手改仍只认原字段。 */
export const timelineLocationFields = {
  time: z.string().min(1).optional(),
  shot: z.string().min(1).optional(),
};
export const durationSecondsSchema = z.number().nonnegative().optional();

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

/**
 * 一个范围的两条跨字段约束：**要么都给要么都不给**、且末端大于起点。
 *
 * 为什么它必须在动词这一层（2026-09-18 扫描 · R17「防线建在最早能拦住的那层」）：宿主的
 * `inspect_source_range` 强制这两条约束，而动词把两端各自声明成可选。
 * 模型只给 `startFrame` 时，翻译层过去会替它补一个 `endFrame: 0`，于是宿主回的是
 * 「Number must be greater than 0」——一个模型没写过的字段、一个它看不懂的数字。约束搬到动词上
 * 之后，pi 的校验器在**调用发出之前**就用动词自己的字段名说清哪儿不对，翻译层也不必再编造缺省值。
 */
export function rangeRefinement(startField: string, endField: string) {
  return (value: Record<string, unknown>, context: z.RefinementCtx): void => {
    const start = value[startField] as number | undefined;
    const end = value[endField] as number | undefined;
    if (start === undefined && end === undefined) return;
    if (start === undefined || end === undefined) {
      context.addIssue({
        code: "custom", path: [start === undefined ? startField : endField],
        message: `give both ${startField} and ${endField}, or neither`,
      });
      return;
    }
    if (end <= start) {
      context.addIssue({ code: "custom", path: [endField], message: `${endField} must be greater than ${startField}` });
    }
  };
}
const optionalRangeFields = {
  startFrame: z.int().min(0).optional().describe("Inclusive."),
  endFrame: z.int().min(1).optional().describe("Exclusive."),
};
const wholeOrRange = rangeRefinement("startFrame", "endFrame");
/** 读时间轴和看成片同一套参数：两个都给就是那一截，都不给就是整条。 */
export const timelineRangeArgs = z.strictObject(optionalRangeFields).superRefine(wholeOrRange);
/** `read_timeline` 参数：可选范围（成对）或全量翻页 `offset`（不和范围混用）。 */
export const readTimelineArgs = z
  .strictObject({
    ...optionalRangeFields,
    offset: z.int().min(0).optional().describe("Next page offset."),
  })
  .superRefine((value, context) => {
    wholeOrRange(value, context);
    if (value.offset !== undefined && !Number.isSafeInteger(value.offset)) {
      context.addIssue({
        code: "custom",
        path: ["offset"],
        message: "offset must be a safe integer",
      });
    }
    if (value.offset !== undefined && (value.startFrame !== undefined || value.endFrame !== undefined)) {
      context.addIssue({
        code: "custom",
        path: ["offset"],
        message: "offset applies to whole-timeline reads; omit startFrame and endFrame",
      });
    }
  });

const previewFacts = {
  operation: z.literal("preview_timeline"),
  projectId: canonicalIdSchema.max(256),
  revision: revisionSchema,
  aspectRatio: previewAspectSchema,
  fps: z.number().positive(),
  /** 实际看的那一截：都不给就是整片，超出片尾的已经夹到片尾。 */
  startFrame: nonNegativeFrameSchema,
  endFrame: nonNegativeFrameSchema,
  /** 这一截里量过几条字幕的位置；出画的在 `findings` 里。 */
  captionsChecked: nonNegativeFrameSchema,
  /** `time` 是同一截的几分几秒：创作者问的、听的都是第几秒，不让模型自己换算。 */
  findings: z.array(filmFindingSchema.extend({ shot: timelineLocationFields.shot, time: z.string().min(1) })),
  findingsOmitted: nonNegativeFrameSchema,
  unfinished: z.string().min(1).optional(),
};
export const previewResultSchema = z.strictObject({ ...previewFacts, picture: drawnPictureSchema });

/** 图单独给，其余原样给。收不了图的模型照样拿到逐段结果，并且看得出这次没给图。 */
export function splitPreview({ picture: drawn, ...facts }: z.infer<typeof previewResultSchema>, modelSees = true) {
  if (!drawn.given) return { metadata: { ...facts, picture: drawn }, images: [] };
  if (!modelSees) return { metadata: { ...facts, picture: noPicture("This model cannot receive images.") }, images: [] };
  const { image, ...picture } = drawn;
  return { metadata: { ...facts, picture }, images: [image] };
}

/** 问的是哪一截，答的就得是哪一截：终点只会因为片尾变早；起点只有整截都在片尾之后才会变早。 */
export function answersPreview(input: TimelineReadInput, result: { startFrame: number; endFrame: number }): boolean {
  if (input.operation !== "preview_timeline") return false;
  const { startFrame = 0, endFrame = Infinity } = input;
  return result.endFrame <= endFrame && (result.startFrame === startFrame || result.endFrame <= startFrame);
}

const readTimelineInputSchema = z.strictObject({
  operation: z.literal("read_timeline"),
  offset: nonNegativeFrameSchema.optional(),
});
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
  z.strictObject({ operation: z.literal("preview_timeline"), ...optionalRangeFields }).superRefine(wholeOrRange),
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
    sourceNodeId: canonicalIdSchema,
    label: z.string(),
    startFrame: nonNegativeFrameSchema,
    endFrame: nonNegativeFrameSchema,
    durationFrames: nonNegativeFrameSchema,
    ...timelineLocationFields,
    sourceWindow: sourceWindowSchema,
    audio: projectedClipAudioSchema.optional(),
    framing: framingSchema.optional(),
    text: z.string().optional(),
    /** 不在主行（声音的第一行）上的才写。填回 move_clips 的 layer 就是同一行。 */
    layer: z.int().optional(),
    sourceAvailable: z.boolean(),
  });
const projectedTextClipSchema = z
  .strictObject({
    id: canonicalIdSchema,
    sourceNodeId: canonicalIdSchema.optional(),
    text: z.string(),
    style: z.enum(["caption", "title"]),
    ...textLayoutSchema.partial().shape,
    ...timelineLocationFields,
    startFrame: nonNegativeFrameSchema,
    endFrame: nonNegativeFrameSchema,
  });
const projectedTransitionSchema = z
  .strictObject({
    fromClipId: canonicalIdSchema,
    toClipId: canonicalIdSchema,
    type: z.enum(TRANSITION_TYPES),
    durationFrames: z.int().positive().optional(),
  });
/** 给模型看的只有画面、声音、文字三列，各按先后排，叠着的写在第几层。没有轨道编号和轨道名：写操作里也没有地方填。 */
const projectedContents = {
  pictures: z.array(projectedClipSchema),
  sounds: z.array(projectedClipSchema),
  textClips: z.array(projectedTextClipSchema),
} as const;
const projectedTimelineFields = {
  revision: revisionSchema,
  aspectRatio: previewAspectSchema,
  fps: z.number().positive(),
  scale: z.number().positive(),
  playheadFrame: nonNegativeFrameSchema,
  playheadSeconds: durationSecondsSchema,
  durationSeconds: durationSecondsSchema,
  durationFrames: nonNegativeFrameSchema,
  valid: z.boolean(),
  diagnostics: z.array(timelineDiagnosticSchema).optional(),
  ...projectedContents,
  transitions: z.array(projectedTransitionSchema),
} as const;

const projectedTimelineSchema = z.strictObject(projectedTimelineFields);

export const timelineReadResultSchema = z.discriminatedUnion("operation", [
  previewResultSchema,
  z.strictObject({
    operation: z.literal("read_timeline"),
    ...projectedTimelineFields,
    remainingCount: nonNegativeFrameSchema.optional(),
    nextOffset: nonNegativeFrameSchema.optional(),
    /** 最近留过的几版，一行一版：几点、谁、做了什么、编号。一版都没留过就没有这一项。 */
    versions: z.strictObject({ how: z.string(), recent: z.array(z.string()).min(1) }).optional(),
  }),
  z
    .strictObject({
      operation: z.literal("inspect_timeline_range"),
      revision: revisionSchema,
      startFrame: nonNegativeFrameSchema,
      endFrame: nonNegativeFrameSchema,
      fps: projectedTimelineFields.fps.optional(),
      time: timelineLocationFields.time,
      ...projectedContents,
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

const textTarget = (id: string): Target => ['timeline', 'text', id]
const structure: Target = ['timeline', 'layout', 'main']

// A one-axis move leaves the other axis to the renderer. Its default is not an
// observed value, and comparing the partial position to both axes fakes a change.
function textValues({ position, ...rest }: Record<string, unknown>) {
  if (position && typeof position === 'object') {
    for (const [axis, value] of Object.entries(position)) if (value !== undefined) rest[axis] = value
  }
  return rest
}

export function timelineTextFields(id: string, values: Record<string, unknown>): Evidence[] {
  return Object.entries(textValues(values)).map(([field, value]) =>
    ({ target: textTarget(id), field, stamp: stamp(value), coverage: 'full' }))
}

function editable<T extends { time?: string; shot?: string; label?: string }>({ time: _time, shot: _shot, label: _label, ...fields }: T) {
  return fields
}

// Only compactTextClip omits known defaults. Patches and addition receipts are sparse.
function readTextValues(clip: z.infer<typeof projectedTextClipSchema>) {
  return textValues({ ...editable(clip), sourceNodeId: clip.sourceNodeId, position: clip.position ?? DEFAULT_TEXT_POSITION[clip.style],
    scale: clip.scale ?? 1, fontFamily: clip.fontFamily ?? DEFAULT_TEXT_FONT_ID })
}

function sequence(read: Extract<TimelineReadResult, { operation: 'read_timeline' }>) {
  return stamp([read.fps, read.aspectRatio, read.pictures.map(editable), read.sounds.map(editable), read.transitions])
}

export function timelineObservation(read: TimelineReadResult): Observation {
  if (read.operation !== 'read_timeline' && read.operation !== 'inspect_timeline_range') return { fields: [] }
  const fields = read.textClips.flatMap(clip => timelineTextFields(clip.id, readTextValues(clip)))
  // A delivered range anchors the revision, but describes only the clips it actually returned.
  if (read.operation === 'read_timeline') fields.push({ target: structure, field: 'sequence', stamp: sequence(read), coverage: 'full' })
  return { fields, revision: read.revision }
}

/** A removal can name both media and text. Locate the ids in the live projection
 * before deciding which fields the model needs to have seen. */
export function timelineTextTargets(operations: readonly InAppTimelineOperation[]) {
  type Patch = Record<string, unknown> & Pick<TextLayoutPatch, 'look'>
  const targets = new Map<string, Patch[] | 'remove'>()
  for (const op of operations) {
    if (op.kind === 'remove') {
      if ('clipId' in op) targets.set(op.clipId, 'remove')
      for (const id of op.clipIds ?? []) targets.set(id, 'remove')
    } else if (op.kind === 'text' && op.action === 'edit') {
      const { clipId, kind: _kind, action: _action, ...patch } = op
      const prior = targets.get(clipId)
      if (!prior) targets.set(clipId, [patch])
      else if (prior !== 'remove') prior.push(patch)
    }
  }
  return targets
}

/** Compare only affected fields for an edit, but every field for a deletion.
 * The kernel still checks the structural revision at commit. */
export function checkTimelineText(targets: ReturnType<typeof timelineTextTargets>, read: TimelineReadResult, reader: EditReader, lastRevision?: string) {
  if (read.operation !== 'read_timeline') throw new Error('timeline_read_required')
  const edits = read.textClips.flatMap<Edit>(clip => {
    const patches = targets.get(clip.id)
    if (!patches) return []
    const before = readTextValues(clip)
    if (patches === 'remove') return timelineTextFields(clip.id, before).map(field => ({ ...field, effect: 'depends' as const }))
    const after = { ...before, look: clip.look }
    for (const { look, ...values } of patches) {
      Object.assign(after, textValues(values))
      if (look) after.look = resolveCaptionLook(after.look, look)
    }
    return changedFields(textTarget(clip.id), before, after)
  })
  if (!edits.some(edit => edit.effect !== 'keep')) return { action: 'apply' as const, permit: undefined }
  const basis = reader.capture([structure, ...Array.from(targets.keys(), textTarget)])
  if (read.revision !== lastRevision && basis.fields.some(field => field.field === 'sequence')) {
    edits.push({ target: structure, field: 'sequence', stamp: sequence(read), effect: 'depends' })
  }
  return checkSeenWrite(reader.origin, basis, edits)
}

export const TIMELINE_READ_ALIASES = Object.freeze({
  read: "read_timeline",
  preview: "preview_timeline",
  inspectRange: "inspect_timeline_range",
  proposePlan: "propose_edit_plan",
});

const readTimelinePiInputSchema = z.strictObject({
  offset: nonNegativeFrameSchema.optional(),
});

export function timelineReadPiInputSchemaForAlias(alias: string) {
  switch (alias) {
    case TIMELINE_READ_ALIASES.preview:
      return timelineRangeArgs;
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
