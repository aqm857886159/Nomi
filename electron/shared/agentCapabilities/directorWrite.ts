/**
 * `director.write`：3D-BOX 导演计划写入的**仅内部**契约（方案 §5 + #486 三件扁平工具面）。
 *
 * - `exposure: internal_only`、没有 `aliases.mcp`——对外 MCP 面一个字节都不会因为它而变；内部由
 *   `stage_scene` / `stage_cast` / `stage_camera` 三个单用途动词共用此契约（2026-12-28 起淘汰单体 `stage_shot`
 *   与 RFC-6902 `patch_director_plan`）。对外 MCP 的摆位参考 / 运镜参考仍是 `canvas.write` 的两个操作，
 *   建出来的导演节点同样在 3D-BOX 导演台里打开。
 * - 传输复用画布写的 surface port（capture / execute 两条现成 IPC）、审批、收据、changeId 与撤销日志：
 *   导演工程就住在画布节点 meta 里，它的修订就是画布历史里的一条。preload 的操作白名单在画布写那份之后追加
 *   这三条操作（`surfacePortPreloadBridge.ts`）。
 * - 永不花钱：`reversible_local`。出片只走 `generate`。
 */
import { z } from "zod";

import type { CapabilityContract } from "./capabilityContract";
import { DIRECTOR_PREVIEW_STATUSES } from "../director/directorPreviewStatus";
import { directorPlanSchema, validateDirectorUpsertIdentities, validateNewDirectorBlocking } from "../director/directorPlanSchema";
import { CAMERA_MOVES, DIRECTOR_PLACEMENT_RELATIONS, DIRECTOR_SCENE_TEMPLATES, EVAL_SHOT_SIZES } from "../director/vocab";

const MAX_TOUCHED = 200;
const MAX_TOUCH_LENGTH = 512;
const MAX_ENTITY_ID = MAX_TOUCH_LENGTH - "shot:/camera".length;

const canonicalIdSchema = z.string().trim().min(1).max(512);
const changeIdSchema = z.string().trim().min(1).max(200);
const entityIdSchema = z.string().min(1).max(MAX_ENTITY_ID);
const actorIdSchema = entityIdSchema.regex(/^[a-zA-Z][a-zA-Z0-9_-]*$/);
const touchedSchema = z.array(z.string().max(MAX_TOUCH_LENGTH)).max(MAX_TOUCHED);
const finiteNumber = z.number().finite();
const windowSchema = z.tuple([finiteNumber.nonnegative(), finiteNumber.nonnegative()])
  .refine(([a, b]) => b > a, "window end must be greater than start");
const relationEnum = z.enum(DIRECTOR_PLACEMENT_RELATIONS);
const environmentEnum = z.enum(["day", "night", "studio"]);
const templateEnum = z.enum(DIRECTOR_SCENE_TEMPLATES);
const actorKindEnum = z.enum(["person", "vehicle", "product", "prop"]);
const anchorNameSchema = z.string().regex(/^[a-z][a-z0-9_]*$/);
const blockingVerbEnum = z.enum(["walk_to", "run_to", "stop", "sidestep", "turn_to", "hold_pose", "drive_along", "chase", "static"]);
const moveKindEnum = z.enum([...CAMERA_MOVES, "pan", "tilt", "whip", "rack_focus", "follow", "static"]);

export const DIRECTOR_WRITE_OPERATIONS = ["create_director_plan", "upsert_director_cast", "upsert_director_camera"] as const;
export type DirectorWriteOperation = (typeof DIRECTOR_WRITE_OPERATIONS)[number];

export function isDirectorWriteOperation(value: unknown): value is DirectorWriteOperation {
  return typeof value === "string" && (DIRECTOR_WRITE_OPERATIONS as readonly string[]).includes(value);
}

export function isDirectorWriteInput(input: { readonly operation: string }): input is DirectorWriteInput {
  return isDirectorWriteOperation(input.operation);
}

const createDirectorPlanInputSchema = z.object({
  operation: z.literal("create_director_plan"),
  /** 为哪一镜（画布上的视频 / 镜头节点）搭预演；省略 = 独立预演，不挂任何节点。 */
  shotNodeId: canonicalIdSchema.optional(),
  plan: directorPlanSchema
    .superRefine(validateNewDirectorBlocking)
    .superRefine((plan, ctx) => {
      const groups = [
        { path: ["actors"], rows: plan.actors },
        { path: ["scene", "setPieces"], rows: plan.scene.setPieces },
        { path: ["shots"], rows: plan.shots },
      ];
      let count = 0;
      for (const { path, rows } of groups) {
        count += rows.length;
        rows.forEach(({ id }, index) => {
          if (id.length > MAX_ENTITY_ID) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: [...path, index, "id"],
              message: `Entity id exceeds ${MAX_ENTITY_ID} characters`,
            });
          }
        });
      }
      if (count > MAX_TOUCHED) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `A scene may create at most ${MAX_TOUCHED} entities`,
        });
      }
    }),
}).strict();

const castActorUpsertSchema = z.object({
  id: actorIdSchema,
  remove: z.boolean().optional(),
  kind: actorKindEnum.optional(),
  desc: z.string().min(1).optional(),
  placement: z.object({ relation: relationEnum, ref: z.string().min(1) }).strict().optional(),
  anchors: z.record(anchorNameSchema, z.object({ x: finiteNumber, y: finiteNumber, z: finiteNumber }).strict().optional()).optional(),
}).strict();

const castSetPieceUpsertSchema = z.object({
  id: entityIdSchema,
  remove: z.boolean().optional(),
  kind: z.string().min(1).optional(),
  relation: z.object({ type: relationEnum, ref: z.string().min(1) }).strict().optional(),
}).strict();

const castBlockingActionSchema = z.object({
  verb: blockingVerbEnum,
  target: z.string().min(1).optional(),
  window: windowSchema,
  action: z.string().min(1).optional(),
}).strict();

const castBlockingUpsertSchema = z.object({
  actor: entityIdSchema,
  remove: z.boolean().optional(),
  actions: z.array(castBlockingActionSchema).optional(),
}).strict();

const castSceneUpsertSchema = z.object({
  environment: environmentEnum.optional(),
  template: templateEnum.optional(),
  tags: z.array(z.string().min(1)).optional(),
}).strict();

const upsertDirectorCastInputSchema = z.object({
  operation: z.literal("upsert_director_cast"),
  directorNodeId: canonicalIdSchema,
  baseRevision: z.string().trim().min(1).max(64),
  actors: z.array(castActorUpsertSchema).min(1).max(MAX_TOUCHED).optional(),
  setPieces: z.array(castSetPieceUpsertSchema).min(1).max(MAX_TOUCHED).optional(),
  blocking: z.array(castBlockingUpsertSchema).min(1).max(MAX_TOUCHED).optional(),
  scene: castSceneUpsertSchema.optional(),
}).strict();

const cameraMovePartialSchema = z.object({
  kind: moveKindEnum.optional(),
  direction: z.enum(["left", "right", "up", "down", "forward", "backward"]).optional(),
  amount: finiteNumber.positive().optional(),
  speed: z.enum(["slow", "medium", "fast"]).optional(),
  easing: z.enum(["linear", "ease_in", "ease_out", "ease_in_out"]).optional(),
}).strict();

const cameraShotAngleSchema = z.union([
  z.enum(["front", "three_quarter", "side", "side_rear", "back"]),
  z.object({ over_shoulder: z.string().min(1) }).strict(),
  z.object({ pov: z.string().min(1) }).strict(),
]);

const cameraShotUpsertSchema = z.object({
  id: entityIdSchema,
  remove: z.boolean().optional(),
  window: windowSchema.optional(),
  transitionIn: z.enum(["cut", "continuous"]).optional(),
  subject: z.string().min(1).optional(),
  subjects: z.array(z.string().min(1)).optional(),
  size: z.enum(EVAL_SHOT_SIZES).optional(),
  angle: cameraShotAngleSchema.optional(),
  height: z.enum(["eye", "low", "high", "overhead"]).optional(),
  move: cameraMovePartialSchema.optional(),
}).strict();

const upsertDirectorCameraInputSchema = z.object({
  operation: z.literal("upsert_director_camera"),
  directorNodeId: canonicalIdSchema,
  baseRevision: z.string().trim().min(1).max(64),
  shots: z.array(cameraShotUpsertSchema).min(1).max(MAX_TOUCHED),
}).strict();

export const directorWriteSemanticInputSchema = z.discriminatedUnion("operation", [
  createDirectorPlanInputSchema,
  upsertDirectorCastInputSchema,
  upsertDirectorCameraInputSchema,
]).superRefine((input, ctx) => {
  if (input.operation !== "create_director_plan") {
    validateDirectorUpsertIdentities(input, ctx);
  }
  if (input.operation !== "upsert_director_cast") return;
  const hasScene = input.scene !== undefined
    && Object.values(input.scene).some((value) => value !== undefined);
  const count = (input.actors?.length ?? 0)
    + (input.setPieces?.length ?? 0)
    + (input.blocking?.length ?? 0)
    + Number(hasScene);
  if (count === 0) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "provide at least one of actors, setPieces, blocking or scene",
    });
  }
  if (count > MAX_TOUCHED) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `A cast edit may touch at most ${MAX_TOUCHED} entities`,
    });
  }
});
export type DirectorWriteInput = z.infer<typeof directorWriteSemanticInputSchema>;

/** 它点名的那一个节点：为哪一镜新建（可省略）/ 改哪个 3D-BOX 节点。主进程准入与渲染端取证用同一份。 */
export function directorWriteReferenceIds(input: DirectorWriteInput): string[] {
  return input.operation === "create_director_plan" ? (input.shotNodeId ? [input.shotNodeId] : []) : [input.directorNodeId];
}

const issueSchema = z.object({
  kind: z.string().trim().min(1).max(64),
  message: z.string().max(2_000),
  time: z.number().finite().optional(),
  ref: z.string().max(512).optional(),
}).strict();

const cutSchema = z.object({
  /** 计划里覆盖这段时间的镜头名；测量切点与计划窗口对不上时为 null。 */
  shot: z.string().nullable(),
  start: z.number().finite(),
  end: z.number().finite(),
  /** 实测景别；没有可测主体 = null。 */
  shotSize: z.string().nullable(),
  /** 实测运镜 id。 */
  move: z.string(),
}).strict();

const previewSchema = z.object({
  status: z.enum(DIRECTOR_PREVIEW_STATUSES),
  targetNodeId: canonicalIdSchema.optional(),
  /** 挂接到的视频镜头标题（回执首行直接点名，不让模型只报节点 id）。 */
  targetShotTitle: z.string().max(200).optional(),
  /** 渲染好以后怎么挂：模型有参考视频槽 = video_ref；没有 = 只能写进提示词（精度低）。 */
  attach: z.enum(["video_ref", "prompt_only"]).optional(),
  /** ready 时预演在项目素材库里的 id（`add_shots` 的 references 收它）。 */
  assetId: z.string().trim().min(1).max(512).optional(),
  reason: z.string().max(200).optional(),
}).strict();

const directorWriteAppliedSchema = z.object({
  applied: z.literal(true),
  proposalId: canonicalIdSchema,
  changeId: changeIdSchema,
  operation: z.enum(DIRECTOR_WRITE_OPERATIONS),
  directorNodeId: canonicalIdSchema,
  revision: z.string().trim().min(1).max(64),
  /** 本次写入没改变规范化计划：画布、预演都没动。 */
  unchanged: z.boolean(),
  /** 规范化后的完整计划（Agent 下一次修改的基准）。 */
  plan: z.unknown(),
  issues: z.array(issueSchema).max(200),
  cuts: z.array(cutSchema).max(200),
  /** 本次写入直接改到的计划实体（`shot:<id>` / `actor:<id>` / `setPiece:<id>` / `scene` / `blocking:<actor>`）。 */
  touched: touchedSchema,
  /** 用户手改里被这次写入直接改到、因而丢弃的那几条（`<实体 id>.<属性>`，整实体增删写实体 id）；撤销这次写入即恢复。 */
  reorderedOverrides: z.array(z.string().max(512)).max(200),
  /** 没有直接点名、但重编译后变了的实体 id（其上的手改照常保留）。 */
  changedEntities: z.array(z.string().max(512)).max(400),
  preview: previewSchema,
}).strict();

/**
 * 领域拒绝（修订过期 / 改动不成立 / 编译不过）：渲染端在事务里**什么都不写**、照常提交一条空收据，
 * 再把原因交回来；lane 把它翻成模型读得懂的失败（`LaneDomainFailure`）。
 * 不走传输错误码：那是闭合词表，装不下「当前修订号是什么」「哪项参数为什么不对」。
 */
const MAX_REJECTION_MESSAGE_LENGTH = 2_000;

export function boundDirectorRejectionMessages(messages: readonly string[]): string[] {
  const bounded = messages.slice(0, MAX_TOUCHED).map((message) =>
    message.length > MAX_REJECTION_MESSAGE_LENGTH ? message.slice(0, MAX_REJECTION_MESSAGE_LENGTH) : message,
  );
  return bounded.length ? bounded : ["invalid director write"];
}

const directorWriteRejectedSchema = z.object({
  applied: z.literal(false),
  proposalId: canonicalIdSchema,
  operation: z.enum(DIRECTOR_WRITE_OPERATIONS),
  rejected: z.enum(["stale_revision", "invalid_patch", "compile_failed", "target_missing"]),
  messages: z.array(z.string().max(MAX_REJECTION_MESSAGE_LENGTH)).min(1).max(MAX_TOUCHED),
  currentRevision: z.string().max(64).optional(),
}).strict();

export const directorWriteResultSchema = z.union([directorWriteAppliedSchema, directorWriteRejectedSchema]);
export type DirectorWriteResult = z.infer<typeof directorWriteResultSchema>;

export const DIRECTOR_WRITE_CAPABILITY = {
  id: "director.write",
  version: 1,
  aliases: { pi: "stage_scene" },
  additionalAliases: {
    pi: Object.freeze(["stage_cast", "stage_camera"]),
  },
  // 计划 schema 带默认值（输入 ≠ 输出形状），契约类型只认单一形状：解析后的才是语义输入。
  inputSchema: directorWriteSemanticInputSchema as unknown as z.ZodType<DirectorWriteInput>,
  outputSchema: directorWriteResultSchema,
  effect: "reversible_write",
  effectClass: "reversible_local",
  operationEffectClasses: Object.freeze({
    create_director_plan: "reversible_local",
    upsert_director_cast: "reversible_local",
    upsert_director_camera: "reversible_local",
  }),
  execution: { port: "canvas", availability: "renderer_required" },
  exposure: "internal_only",
  requiredScope: "canvas:write",
  targetKind: "canvas",
} as const satisfies CapabilityContract<DirectorWriteInput, DirectorWriteResult>;
