// 升级版 `stage_shot`（3D-BOX，契约 `director.write`）的**模型面**与参数翻译。
// 声明本身仍住 `writeVerbs.ts`（唯一声明处）；这里只放它要用的 schema、容忍与「动词参数 → 契约语义输入」。
//
// 模型面 = 宿主计划 schema 的投影（`directorPlanModelSchema`：strict、每个字段有描述、无根级 union / const），
// 根是扁平对象：新建交 `plan`，修改交 `edits`（按名字寻址的 RFC 6902 子集），跨字段约束在 superRefine 里
// 给说得清的拒绝。宿主解析仍只用 `directorPlanSchema` 这一份。
import { z } from "zod";

import { directorPlanModelSchema, normalizeDirectorPlan, parseDirectorPlan } from "../../director/directorPlanSchema";
import { DIRECTOR_PLAN_EDIT_OPS } from "../../director/planPatch";
import { LaneDomainFailure } from "../../agentLane/laneToolContract";
import { directorWriteSemanticInputSchema, type DirectorWriteInput } from "../directorWrite";
import { modelArgumentTolerance } from "../modelArgumentTolerance";

/**
 * 工具面上的计划 = 宿主投影去掉 `scene.dressing`：那一支是按米写坐标的灰模几何，与「计划只写意图、几何归编译器」
 * 相悖，也是整份 schema 里最大的一块（约 2k 字符，工具面预算 10k token 卡在它身上）。宿主照收
 * （旧数据 / 评测仍可带），只是不再请模型写。
 */
const basePlan = directorPlanModelSchema.shape;
const shotEntity = basePlan.shots.element.partial({ id: true }).strict();
const actorEntity = basePlan.actors.element.partial({ id: true }).strict();
const setPieceEntity = basePlan.scene.shape.setPieces.removeDefault().element.partial({ id: true }).strict();
const blockingEntity = basePlan.blocking.removeDefault().element.partial({ actor: true }).strict();

const planModel = directorPlanModelSchema.extend({
  scene: basePlan.scene.omit({ dressing: true }).extend({
    setPieces: z.array(setPieceEntity).default([]).describe("Named scene objects."),
  }).strict().describe("Setting, lighting and set pieces."),
  actors: z.array(actorEntity).min(1).describe("Brief subjects."),
  blocking: z.array(blockingEntity).default([]).describe("Timed actor movement."),
  shots: z.array(shotEntity).min(1).describe("Ordered shots."),
}).strict().describe("Full plan for a new preview.");

/** 补丁值：与 plan 共用实体定义（shareRepeatedSchemas 收进 $defs，避免重复发两份）。 */
const editValueModel = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.array(z.string()),
  z.array(z.number()),
  shotEntity.shape.move,
  shotEntity,
  actorEntity,
  setPieceEntity,
  z.array(blockingEntity),
  shotEntity.shape.angle,
]);

export const directorStageShotModelSchema = z.object({
  target: z.object({
    shotId: z.string().trim().min(1).max(160).optional()
      .describe("Attach preview to this shot."),
    directorNodeId: z.string().trim().min(1).max(160).optional()
      .describe("3D-BOX node to edit."),
  }).strict().optional()
    .describe("One target, or omit for standalone."),
  // 描述只挂在 planModel 上一处：外层再 describe 会盖掉内层，模型面就丢了一句契约声明的话（laneToolSchema 的无损断言）。
  plan: planModel.optional(),
  baseRevision: z.string().trim().min(1).max(64).optional()
    .describe("Current revision for edits."),
  edits: z.array(z.object({
    op: z.enum(DIRECTOR_PLAN_EDIT_OPS).describe("Patch op."),
    path: z.string().trim().min(2).max(240)
      .describe("/shots/<name>, /actors/<name>, /scene/setPieces/<name>, /scene/<field> or /blocking/<actor>, plus subfields like /shots/intro/move/kind."),
    value: editValueModel.optional().describe("Item or field value; omit for remove."),
  }).strict()).min(1).max(64).optional()
    .describe("Ordered patches."),
}).strict().superRefine((value, context) => {
  const creates = value.plan !== undefined;
  const edits = (value.edits?.length ?? 0) > 0;
  if (creates === edits) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["plan"], message: "give exactly one of plan (create a preview) or edits (change an existing one)" });
  }
  if (value.plan) {
    value.plan.actors.forEach((a, i) => { if (!a.id) context.addIssue({ code: z.ZodIssueCode.custom, path: ["plan", "actors", i, "id"], message: "actor id is required in plan" }); });
    value.plan.scene.setPieces.forEach((p, i) => { if (!p.id) context.addIssue({ code: z.ZodIssueCode.custom, path: ["plan", "scene", "setPieces", i, "id"], message: "setPiece id is required in plan" }); });
    value.plan.blocking.forEach((b, i) => { if (!b.actor) context.addIssue({ code: z.ZodIssueCode.custom, path: ["plan", "blocking", i, "actor"], message: "blocking actor is required in plan" }); });
    value.plan.shots.forEach((s, i) => { if (!s.id) context.addIssue({ code: z.ZodIssueCode.custom, path: ["plan", "shots", i, "id"], message: "shot id is required in plan" }); });
  }
  if (value.target?.shotId && value.target.directorNodeId) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["target"], message: "target is either shotId or directorNodeId, not both" });
  }
  if (creates && value.target?.directorNodeId) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["target", "directorNodeId"], message: "to change an existing 3D-BOX node send edits, not a whole plan" });
  }
  if (edits && (!value.target?.directorNodeId || !value.baseRevision)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["edits"], message: "edits need target.directorNodeId and baseRevision" });
  }
  if (!edits && value.baseRevision !== undefined) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["baseRevision"], message: "baseRevision only goes with edits" });
  }
});

const tolerate = modelArgumentTolerance({ objectFields: ["target", "plan"], arrayFields: ["edits"] });

/**
 * 容忍（JSON 文本化的字段）+ 计划的无损同义归一，然后在**发出之前**用宿主那份唯一的计划 schema 核一遍
 * 跨字段规则（引用的角色 / 场景件存在、窗口递增）。不过就当场说清哪一条，模型自修，画布一个字不动。
 */
export function prepareDirectorStageShotArguments(args: unknown): Record<string, unknown> {
  const record = tolerate(args);
  if (record.plan === undefined) return record;
  const normalized = normalizeDirectorPlan(record.plan);
  const parsed = parseDirectorPlan(normalized);
  if (!parsed.success && parsed.error.issues.some((issue) => issue.code === z.ZodIssueCode.custom)) {
    const problems = parsed.error.issues.filter((issue) => issue.code === z.ZodIssueCode.custom)
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`);
    throw new LaneDomainFailure({
      code: "capability_input_invalid",
      message: `The director plan refers to names it never defines: ${problems.join("; ")}.`,
      nextAction: "Define every actor and set piece you reference (or use a template anchor id), then send the plan again. Nothing was changed.",
    });
  }
  return { ...record, plan: normalized };
}

type StageShotArgs = Readonly<{
  target?: { shotId?: string; directorNodeId?: string };
  plan?: unknown;
  baseRevision?: string;
  edits?: Array<{ op: string; path: string; value?: unknown }>;
}>;

/** 动词参数 → `director.write` 语义输入（两条分支由上面的 superRefine 保证互斥）。 */
export function directorWriteInputOf(args: Readonly<Record<string, unknown>>): DirectorWriteInput {
  const { target, plan, baseRevision, edits } = args as StageShotArgs;
  const semantic = plan !== undefined
    ? { operation: "create_director_plan", ...(target?.shotId ? { shotNodeId: target.shotId } : {}), plan: normalizeDirectorPlan(plan) }
    : { operation: "patch_director_plan", directorNodeId: target?.directorNodeId, baseRevision, edits };
  return directorWriteSemanticInputSchema.parse(semantic);
}
