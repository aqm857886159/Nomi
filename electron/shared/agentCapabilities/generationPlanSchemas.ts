import { authoredPlanAnchorSchema, planShotSchema } from '../storyboard/storyboardPlanSchema'
import { legacyKeyframeSchema } from '../storyboard/shotFrames'
import type { GenerationShotEnvelope } from '../generationShotEnvelope'
import { z } from "zod";
import { areaChangeSchema } from "./areaEdit";

export const GENERATION_RECONCILE_OUTCOMES = ["found", "not_found"] as const;

/**
 * 一条**已钉住**的参考：内容哈希与版本都在，执行契约按它签名（`contractHash` 覆盖 references）。
 * 它是候选里存的形状，不是模型填的形状。
 */
const reference = z.lazy(() => z.strictObject({
  assetId: z.string().trim().min(1),
  contentHash: z.string().trim().min(1),
  version: z.int().min(1),
  kind: z.enum(["image", "video", "audio"]).optional(),
  role: z.enum(["character", "first_frame", "last_frame", "reference", "audio"]).optional(),
}));

/** Shared pinned asset identity; UI inputs derive from this exact contract. */
export const generationReferenceSchema = reference.unwrap();
export type GenerationReference = z.infer<typeof generationReferenceSchema>;

/**
 * 一条**模型填的**参考：只要 assetId。
 *
 * 2026-09-18 根因：这里原本就是上面那条已钉住的形状，于是 写镜头 只要带一张参考图就
 * 100% 被判 `generation_input_invalid` —— 而 `contentHash` / `version` 是模型**拿不到**的东西
 * （`look_at_media` 与 `look_at_canvas` 都不返回它们）。「宿主要求动词给不出的字段」与多镜那次
 * 硬要整只 `candidate` 是同一类，解法也同一条：模型给语义（哪份素材、当什么用），身份由宿主按
 * 项目素材库补（`resolveProjectAssetReferenceIdentity`）。已经钉好的调用方照常直接给，逐字节不变。
 */
const planReferenceInput = z.lazy(() => z.strictObject({
  assetId: z.string().trim().min(1),
  contentHash: z.string().trim().min(1).optional(),
  version: z.int().min(1).optional(),
  kind: z.enum(["image", "video", "audio"]).optional(),
  role: z.enum(["character", "first_frame", "last_frame", "reference", "audio"]).optional(),
}));

/**
 * JSON values retain arbitrary nesting; the selected model catalog validates named parameters.
 * This is the one answer to "what a generation parameter value can be" for every producer — the
 * agent / MCP JSON transports share it, so a producer that could emit `undefined` (IPC structured
 * clone keeps it, JSON drops it) fails to type-check instead of being refused here at confirm time
 * (2026-09-26, real paid T5: the paid card's patch did; since 2026-10-24 the card edits no parameters).
 */
export const generationJsonValueSchema = z.json();
const parameters = z.record(z.string(), generationJsonValueSchema);

/** Original author-only fields; candidate identity and prompt keep their existing input owner. */
const authorFieldDescriptions: Record<string,string> = {
  kind:'What the picture shows. Style goes in every prompt',
  referenceUrl:'Media URL',referenceKind:'Media type',referenceSourceNodeId:'Node id',
  anchorIds:'Reused anchor ids',referenceBindings:'Slot media',promptSegments:'Prompt ranges',
  variationType:'Variation strength',camIdx:'Camera index',ffDesc:'First-frame description',lfDesc:'Last-frame description',
  motionDesc:'Frame-to-frame motion',continuity:'Continuity',keyframe:'Independent keyframe',
  enabled:'Enable',prompt:'Prompt',modelKey:'Model id',modelVendor:'Provider',modeId:'Mode',variantId:'Tier',params:'Model parameters',
  url:'Media URL',name:'Media name',sourceNodeId:'Source node id',anchorId:'Source anchor id',ignore:'Features to ignore',
  key:'Segment name',start:'Start offset',end:'End offset',durationSec:'Seconds for stills too',
};
/**
 * 作者字段的说明文字由上面那张表**逐个**登记。缺一条就在装配期抛，不许退回裸 key。
 *
 * 为什么不留 `?? key`：分镜 schema（`electron/shared/storyboard/storyboardPlanSchema.ts`）新长一个
 * 字段，它会自动出现在模型的工具 schema 里，说明就是那个字段的裸变量名——不报错、不红、没人看见，
 * 而模型据此写出来的东西要花钱。这条断言的位置就是「能让门岗拦的别留给人」（R17）。
 */
const describeAuthorFields = <T extends Record<string, z.ZodType>>(shape:T):T => Object.fromEntries(Object.entries(shape).map(([key,value])=>{
  // partial() can wrap an already optional field. Keep metadata on its original schema.
  let inner: z.core.$ZodType = value;
  while (inner instanceof z.ZodOptional && !inner.description) inner = inner.unwrap();
  if (inner instanceof z.ZodType && inner.description) return [key,value];
  const described = authorFieldDescriptions[key];
  if (!described) throw new Error(`storyboard author field has no model-visible description: ${key}`);
  return [key,value.describe(described)];
})) as T;
const originalBindings=planShotSchema.shape.referenceBindings.unwrap();
const authorBindings=z.record(z.string(), z.array(z.object(describeAuthorFields(originalBindings.valueType.element.shape))));
// Only opt writable fields into the author schema. Editor state such as autoReferenced stays in the project.
const authorKeyframe=legacyKeyframeSchema
  .pick({enabled:true,prompt:true,modelKey:true,modelVendor:true,modeId:true,variantId:true})
  .extend({params:parameters.optional(),referenceBindings:authorBindings.optional()});
// 卡片的样子只写在 `prompt` 里，创作者在描述框里看得见：staticFeatures / dynamicFeatures 只存不发；variants 会拼进卡片提示词，框里却看不见。
const authorShape=authoredPlanAnchorSchema.omit({id:true,name:true,description:true,staticFeatures:true,dynamicFeatures:true,variants:true,modelKey:true,modelVendor:true,modeId:true,variantId:true,params:true,referenceBindings:true})
  .extend(planShotSchema.omit({shotId:true,index:true,autoReferenced:true,prompt:true,shotKind:true,modelKey:true,modelVendor:true,modeId:true,variantId:true,params:true,referenceBindings:true,frames:true,frameTransitions:true,endpointChoice:true,inactiveFirstFrameDraft:true,continuity:true,promptSegments:true,title:true}).shape).partial().extend({
    referenceBindings:authorBindings.optional(),
    promptSegments:z.array(z.object(describeAuthorFields(planShotSchema.shape.promptSegments.unwrap().element.shape))).optional(),
    continuity:z.union([z.string(),z.number(),parameters]).optional(),
    keyframe:z.strictObject(describeAuthorFields(authorKeyframe.shape)).optional(),
  });
export const storyboardAuthorFieldsSchema=z.lazy(()=>z.strictObject(describeAuthorFields(authorShape.shape)));
export type StoryboardAuthorFields=z.infer<typeof storyboardAuthorFieldsSchema>;
/** The explicit candidate accepted by the generation domain owner. */
export const generationCandidateSchema = z.object({
  candidateId: z.string().trim().min(1), revision: z.int().min(1),
  moduleId: z.string().trim(), providerId: z.string().trim(), modelId: z.string().trim(),
  mode: z.string().trim(), modeId: z.string().trim().min(1).optional(),
  variantId: z.string().trim().min(1).optional(), prompt: z.string(),
  parameters: parameters.default({}), references: z.array(reference).default([]),
});

// Single and multi-shot drafts must name the same provider, model and settings.
// Updates accept an empty string for clearing a field. A new draft still requires trimmed values.
const draftFields = (text: z.ZodString) => ({
  prompt: text.optional(),
  taskKind: z.enum(["text_to_image", "image_edit", "text_to_video", "image_to_video"]).optional(),
  moduleId: text.optional(),
  providerId: text.optional(),
  modelId: text.optional(),
  mode: text.optional(),
  modeId: text.optional(),
  variantId: text.optional(),
  parameters: parameters.optional(),
  references: z.array(planReferenceInput).optional(),
});
const candidatePatch = z.strictObject({
  storyboard: storyboardAuthorFieldsSchema.optional(),
  ...draftFields(z.string()),
});
const newDraftFields = draftFields(z.string().trim().min(1));

// The author may omit the host-assigned id. Only these four envelope fields are accepted
// on a new shot. Resolved anchor links and editorial fields have their own admission.
const shotIdentity = z.strictObject({ shotId: z.string().trim().min(1) });
const authoredEnvelope = shotIdentity.partial().extend({
  role: z.enum(["anchor", "shot"]).optional(),
  included: z.boolean().optional(),
  title: z.string().trim().min(1).max(120).optional(),
}) satisfies z.ZodType<Partial<Pick<GenerationShotEnvelope, "shotId" | "role" | "included" | "title">>>;

const createFields = {
  storyboard: storyboardAuthorFieldsSchema.optional(),
  ...newDraftFields,
  candidate: generationCandidateSchema.optional(),
  shots: z.array(z.strictObject({
    storyboard: storyboardAuthorFieldsSchema.optional(),
    ...authoredEnvelope.shape,
    candidate: generationCandidateSchema.optional(),
    ...newDraftFields,
  })).optional(),
  scriptText: z.string().trim().min(1).optional(),
  startSegment: z.int().min(1).optional().describe("From scriptBatch.nextStartSegment."),
  targetDurationSeconds: z.number().positive().optional().describe("Total seconds for the whole script."),
  /**
   * 建草稿时先不把报价卡摆到用户面前（写镜头 动词：草稿落画布、带单价角标、不出卡、不花钱）；
   * `present` 再翻成可见。缺省 = 卡立刻可见（外部 MCP 宿主与面板自己的路径，行为逐字不变）。
   */
  cardHidden: z.boolean().optional(),
  /**
   * 用户**明确**要另起一份方案（「另起一份」「再做一版」）。缺省时，同一请求里第二次起草文稿方案会补到这一请求
   * 已建的那一份上（一次请求一份方案，由宿主保证）。只对文稿方案有意义——对外 MCP 宿主没有文稿方案，
   * 它的工具目录不发布这个字段（`mcpGenerationToolCatalog.ts`）。
   */
  newPlan: z.boolean().optional(),
  /** 在已有分镜的指定镜头前插入新镜头（省略 operationId 时由宿主按镜头号找所属方案）。 */
  beforeShotId: z.string().trim().min(1).max(160).optional(),
} as const;

/**
 * 一次生成运行的 id。**上限是宿主这一侧的准入约束，不是模型面的装饰**：这个值直接当
 * `.nomi/runs/<operationId>/` 的目录名用（`mcpGenerationTools.ts` 里没给就发一个 `op-<uuid>`＝39 字），
 * 外部调用方给一个无界长串就是一条无界路径。2026-09-18 投影化之前这条上限只写在模型面上——
 * 也就是写在**最拦不住的那一层**（R17）；搬到宿主之后模型面从它派生，两边不可能再各写一份。
 */
const operationId = z.string().trim().min(1).max(160);

export const generationPlanInputSchema = z.discriminatedUnion("operation", [
  z.strictObject({ operation: z.literal("context"),
    taskKind: createFields.taskKind, scope: z.enum(["summary", "full"]).optional(),
  }),
  z.strictObject({ operation: z.literal("create"), ...createFields }),
  /** `shotId` + `patch`：改单镜或顶层候选；`patches`：一次原子批量改多镜。 */
  z.strictObject({
    operation: z.literal("patch"),
    operationId,
    shotId: authoredEnvelope.shape.shotId,
    patch: candidatePatch.optional(),
    patches: z.array(shotIdentity.extend({ patch: candidatePatch })).min(1).max(40).optional(),
  }),
  z.strictObject({ operation: z.literal("preview"), operationId }),
  /**
   * `generate` 动词：把已建草稿的报价卡摆到用户面前；`shotIds` 点名摆哪几镜，缺省 = 最近一张卡上还没定的
   * （第一次出价 = 勾着、没送过的；规则只在 `resolveUndecidedGenerationShotScope`）。
   * 对外 MCP 仍要求 `operationId`；内部 lane 的无计划号卡片寻址与 `change` 局部改图由下方 `lanePresentationFields` 扩展。
   */
  z.strictObject({ operation: z.literal("present"), operationId, shotIds: z.array(z.string().trim().min(1).max(160)).max(40).optional() }),
  // Strategy resolution is the separate GENERATION_RESOLVE_CAPABILITY owner.
  /**
   * 在一份已有的文稿方案后面补镜头 / 参考卡（写镜头 带 operationId、新镜头不带 shotId）。新行的 id 与
   * 镜号由方案正本那一侧发（`storyboardSubjectIdentity.ts`），回执里带回。只在内部面：对外目录不投影它。
   */
  z.strictObject({ operation: z.literal("extend"), operationId, shots: createFields.shots.unwrap().min(1).max(40), beforeShotId: operationId.optional() }),
]);

/** Internal edits can address more than one draft. Keep the public patch descriptor unchanged. */
export const shotRevisionSchema = z.strictObject({
  operation: z.literal("patch"), operationId: operationId.optional(),
  items: z.array(z.strictObject({
    shotId: operationId,
    patch: candidatePatch.extend({ title: createFields.shots.unwrap().element.shape.title }),
  })).min(1).max(40),
});
/** 分镜表的结构性编辑（删镜/删参考卡、挪镜、复制镜、改方案名）：只在内部面，不改变对外 MCP 描述符。 */
export const shotArrangementSchema = z.strictObject({
  operation: z.literal("patch"),
  operationId: operationId.optional(),
  arrange: z.strictObject({
    remove: z.array(operationId).min(1).max(40).optional(),
    move: z.strictObject({ shotId: operationId, toPosition: z.int().min(1) }).optional(),
    duplicate: operationId.optional(),
    title: z.string().trim().min(1).max(120).optional(),
  }),
});
export type ShotArrangement = z.infer<typeof shotArrangementSchema>;
// A lane can name cards instead of a plan, or edit one area he boxed on a picture. Public MCP descriptors still require a plan id.
export const lanePresentationFields = generationPlanInputSchema.options[4].extend({
  operationId: operationId.optional(),
  change: areaChangeSchema.optional(),
  anotherTake: z.boolean().optional(),
});
export const hasPresentationAddress = (args: { operationId?: string; shotIds?: string[]; change?: unknown; anotherTake?: boolean }) =>
  args.change !== undefined
    ? !args.operationId && !args.anotherTake && Array.isArray(args.shotIds) && args.shotIds.length === 1
    : Boolean(args.shotIds?.length) || (Boolean(args.operationId) && !args.anotherTake);
export const PRESENTATION_ADDRESS_RULE = "Supply either change with one card id in shotIds (edit one area he boxed) or operationId / shotIds (generate drafted shots or canvas cards), never both. anotherTake needs shotIds.";
const lanePresentation = lanePresentationFields.refine(hasPresentationAddress, PRESENTATION_ADDRESS_RULE);
export function lanePlanSchemaFor(args: unknown) {
  if (args && typeof args === "object") {
    if ("arrange" in args) return shotArrangementSchema;
    if ("items" in args) return shotRevisionSchema;
    if ("operation" in args && args.operation === "present") return lanePresentation;
  }
  return generationPlanInputSchema;
}

/** Host-only identity at inspection. Never accepted from a tool argument. */
export type PresentationTarget = { shotId: string; nodeId: string; prior?: number; resultId?: string; versionNo?: number; hasResult?: boolean; promptStamp?: string };
export type ShotRevision = z.infer<typeof shotRevisionSchema>;
export type ShotAddress = {
  operationId: string; shotId: string; nodeIds: string[]; title?: string; sourceDocumentId?: string;
  live?: { prompt: string; title: string; [key: string]: unknown };
  prior?: number;
  parameterKeys?: string[];
  presentation?: PresentationTarget;
  /** 画布上都说自己是这一镜的几张卡（他复制过）。有这一格就没有 `presentation`：新一版该归哪张，软件不替他选。 */
  copies?: string[];
  /** 他定了稿。放在这里不放进 `presentation`：那一格整个算进出价时的指纹，定不定稿不该让报价作废。 */
  frozen?: boolean;
};

export const generationStatusInputSchema = z.discriminatedUnion("operation", [
  z.strictObject({ operation: z.literal("read"), operationId }),
  z.strictObject({ operation: z.literal("cancel"), operationId }),
  z.strictObject({ operation: z.literal("reconcile"), operationId, outcome: z.enum(GENERATION_RECONCILE_OUTCOMES) }),
]);


