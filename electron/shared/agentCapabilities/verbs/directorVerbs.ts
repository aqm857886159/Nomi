// 3D-BOX 导演台三件扁平工具（契约 `director.write`，分组 `internalGroup: "director"`，设计卡
// `docs/plan/2026-12-28-director-3d-flat-tools.md`）：
//   - `stage_scene`  ：仅新建 3D-BOX 节点（无 `directorNodeId` / `baseRevision` / `edits`，类型层不可能覆盖已有舞台）
//   - `stage_cast`   ：已有 3D-BOX 节点按名字扁平增/改/删角色、场景件、走位与布景
//   - `stage_camera` ：已有 3D-BOX 节点按镜头名扁平增/改/删镜头与机位（含 `move` 局部合并与 `subjects` 无缝增改）
//
// 模型面不暴露米制坐标字段（`scene.dressing`、`actors[].anchors`），镜头角度拍平为字符串
// （`front|three_quarter|side|side_rear|back|over_shoulder:<id>|pov:<id>`，同时 `prepareArguments` 容忍对象写法），
// 消灭 11 路 `anyOf` 与 RFC-6902 路径字符串。
import { z } from "zod";

import {
  normalizeDirectorAngleString,
  normalizeDirectorEnumAlias,
  normalizeDirectorMove,
  normalizeDirectorPlan,
  parseDirectorPlan,
  validateDirectorPlanReferences,
} from "../../director/directorPlanSchema";
import { CAMERA_MOVES, DIRECTOR_PLACEMENT_RELATIONS, DIRECTOR_SCENE_TEMPLATES, EVAL_SHOT_SIZES } from "../../director/vocab";
import { LaneDomainFailure } from "../../agentLane/laneToolContract";
import { directorWriteSemanticInputSchema, type DirectorWriteInput } from "../directorWrite";
import { modelArgumentTolerance } from "../modelArgumentTolerance";
import type { VerbDeclaration } from "../verbDeclaration";

export const DIRECTOR_TOOL_NAMES = ["stage_scene", "stage_cast", "stage_camera"] as const;
export type DirectorToolName = (typeof DIRECTOR_TOOL_NAMES)[number];

const nonEmpty = () => z.string().refine((value) => value.trim().length > 0, "must not be blank");
const actorIdSchema = () => z.string().refine((value) => /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(value), "ASCII id starting with a letter");
const finiteNumber = z.number().finite();
const windowModel = z.array(finiteNumber).min(2).max(2)
  .refine((value) => value[0]! >= 0 && value[1]! > value[0]!, "window [start,end] must have 0 <= start < end")
  .describe("[start,end]s");
const relationModel = z.enum(DIRECTOR_PLACEMENT_RELATIONS).describe("Rel");
const environmentModel = z.enum(["day", "night", "studio"]).describe("Light");
const templateModel = z.enum(DIRECTOR_SCENE_TEMPLATES).describe("Tpl");
const actorKindModel = z.enum(["person", "vehicle", "product", "prop"]).describe("Kind");
const blockingVerbModel = z.enum(["walk_to", "run_to", "stop", "sidestep", "turn_to", "hold_pose", "drive_along", "chase", "static"]).describe("Verb");
const moveKindModel = z.enum([...CAMERA_MOVES, "pan", "tilt", "whip", "rack_focus", "follow", "static"]).describe("Kind");
const directionModel = z.enum(["left", "right", "up", "down", "forward", "backward"]).describe("Dir");
const speedModel = z.enum(["slow", "medium", "fast"]).describe("Speed");
const easingModel = z.enum(["linear", "ease_in", "ease_out", "ease_in_out"]).describe("Ease");
const angleStringModel = () => nonEmpty().refine((value) => {
  const trimmed = value.trim();
  if (/^(?:front|three_quarter|side|side_rear|back)$/.test(trimmed)) return true;
  return /^(?:over_shoulder|pov):[a-zA-Z0-9_.-]+$/.test(trimmed);
}, "use front, three_quarter, side, side_rear, back, over_shoulder:<id> or pov:<id>")
  .describe("front|three_quarter|side|side_rear|back|over_shoulder:id|pov:id");

const setPieceModel = z.object({
  id: nonEmpty().describe("Id"),
  kind: nonEmpty().describe("Noun"),
  relation: z.object({ type: relationModel, ref: nonEmpty().describe("Ref") }).strict().optional().describe("Pos"),
}).strict();

const anchorNameModel = z.string().refine((value) => /^[a-z][a-z0-9_]*$/.test(value), "anchor name must be lowercase snake_case");
const vectorModel = z.object({ x: finiteNumber.describe("x"), y: finiteNumber.describe("y"), z: finiteNumber.describe("z") }).strict();

const actorModel = z.object({
  id: actorIdSchema().describe("Id"),
  kind: actorKindModel,
  desc: nonEmpty().describe("Noun"),
  placement: z.object({ relation: relationModel, ref: nonEmpty().describe("Ref") }).strict().describe("Pos"),
  anchors: z.record(anchorNameModel, vectorModel).optional().describe("Parts"),
}).strict();

const blockingItemModel = z.object({
  actor: nonEmpty().describe("Actor"),
  verb: blockingVerbModel,
  target: nonEmpty().optional().describe("Target"),
  window: windowModel,
  action: nonEmpty().optional().describe("Action"),
}).strict();

const sceneMoveModel = z.object({
  kind: moveKindModel,
  direction: directionModel.optional(),
  amount: finiteNumber.refine((value) => value > 0, "must be > 0").optional().describe("Amt"),
  speed: speedModel.optional(),
  easing: easingModel.optional(),
}).strict().describe("Move");

const cameraMovePartialModel = z.object({
  kind: moveKindModel.optional(),
  direction: directionModel.optional(),
  amount: finiteNumber.refine((value) => value > 0, "must be > 0").optional().describe("Amt"),
  speed: speedModel.optional(),
  easing: easingModel.optional(),
}).strict().describe("Move");

const sceneShotModel = z.object({
  id: nonEmpty().describe("Id"),
  window: windowModel,
  transitionIn: z.enum(["cut", "continuous"]).describe("In"),
  subject: nonEmpty().describe("Subj"),
  subjects: z.array(nonEmpty()).optional().describe("Extra"),
  size: z.enum(EVAL_SHOT_SIZES).describe("Size"),
  angle: angleStringModel(),
  height: z.enum(["eye", "low", "high", "overhead"]).describe("Height"),
  move: sceneMoveModel,
}).strict();

export const stageSceneModelSchema = z.object({
  shotId: nonEmpty().optional().describe("Shot id"),
  scene: z.object({
    environment: environmentModel,
    template: templateModel.optional(),
    tags: z.array(nonEmpty()).optional().describe("Tags"),
    setPieces: z.array(setPieceModel).optional().describe("Pieces"),
  }).strict().describe("Scene"),
  actors: z.array(actorModel).min(1).describe("Actors"),
  blocking: z.array(blockingItemModel).optional().describe("Moves"),
  shots: z.array(sceneShotModel).min(1).describe("Shots"),
}).strict().superRefine((value, ctx) => {
  validateDirectorPlanReferences({ scene: value.scene, actors: value.actors, shots: value.shots }, ctx);
});

export const stageCastModelSchema = z.object({
  directorNodeId: nonEmpty().describe("Node"),
  baseRevision: nonEmpty().describe("Rev"),
  actors: z.array(actorModel.partial({ kind: true, desc: true, placement: true }).extend({
    remove: z.boolean().optional().describe("Del"),
  }).strict()).optional().describe("Actors"),
  setPieces: z.array(setPieceModel.partial({ kind: true }).extend({
    remove: z.boolean().optional().describe("Del"),
  }).strict()).optional().describe("Pieces"),
  blocking: z.array(z.object({
    actor: nonEmpty().describe("Actor"),
    remove: z.boolean().optional().describe("Del"),
    actions: z.array(blockingItemModel.omit({ actor: true })).optional().describe("Actions"),
  }).strict()).optional().describe("Moves"),
  scene: z.object({
    environment: environmentModel.optional(),
    template: templateModel.optional(),
    tags: z.array(nonEmpty()).optional().describe("Tags"),
  }).strict().optional().describe("Scene"),
}).strict().superRefine((value, ctx) => {
  const hasActors = (value.actors?.length ?? 0) > 0;
  const hasPieces = (value.setPieces?.length ?? 0) > 0;
  const hasBlocking = (value.blocking?.length ?? 0) > 0;
  const hasScene = Boolean(value.scene && Object.values(value.scene).some((entry) => entry !== undefined));
  if (!hasActors && !hasPieces && !hasBlocking && !hasScene) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["actors"], message: "provide at least one of actors, setPieces, blocking or scene" });
  }
  if (value.actors !== undefined && value.actors.length === 0) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["actors"], message: "actors must not be empty when supplied" });
  }
  if (value.setPieces !== undefined && value.setPieces.length === 0) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["setPieces"], message: "setPieces must not be empty when supplied" });
  }
  if (value.blocking !== undefined && value.blocking.length === 0) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["blocking"], message: "blocking must not be empty when supplied" });
  }
});

export const stageCameraModelSchema = z.object({
  directorNodeId: nonEmpty().describe("Node"),
  baseRevision: nonEmpty().describe("Rev"),
  shots: z.array(sceneShotModel.partial({ window: true, transitionIn: true, subject: true, size: true, angle: true, height: true, move: true }).extend({
    remove: z.boolean().optional().describe("Del"),
    move: cameraMovePartialModel.optional(),
  }).strict()).min(1).describe("Shots"),
}).strict();

const tolerateScene = modelArgumentTolerance({ objectFields: ["scene"], arrayFields: ["actors", "blocking", "shots"] });
const tolerateCast = modelArgumentTolerance({ objectFields: ["scene"], arrayFields: ["actors", "setPieces", "blocking"] });
const tolerateCamera = modelArgumentTolerance({ arrayFields: ["shots"] });

function normalizeAngleToCanonical(value: unknown): unknown {
  const normalized = normalizeDirectorAngleString(value);
  if (typeof normalized !== "string") return normalized;
  const over = normalized.match(/^over_shoulder:(.+)$/);
  if (over) return { over_shoulder: over[1] };
  const pov = normalized.match(/^pov:(.+)$/);
  if (pov) return { pov: pov[1] };
  return normalized;
}

function normalizeScenePayloadForModel(record: Record<string, unknown>): Record<string, unknown> {
  const normalized = normalizeDirectorPlan({
    scene: record.scene,
    actors: record.actors,
    ...(record.blocking !== undefined ? { blocking: record.blocking } : {}),
    shots: record.shots,
  }) as Record<string, unknown>;
  const shots = Array.isArray(normalized.shots)
    ? normalized.shots.map((shot) => (shot && typeof shot === "object"
      ? { ...(shot as Record<string, unknown>), angle: normalizeDirectorAngleString((shot as Record<string, unknown>).angle) }
      : shot))
    : normalized.shots;
  return {
    ...record,
    ...(record.shotId !== undefined ? { shotId: typeof record.shotId === "string" ? record.shotId.trim() : record.shotId } : {}),
    scene: normalized.scene,
    actors: normalized.actors,
    ...(record.blocking !== undefined ? { blocking: normalized.blocking } : {}),
    shots,
  };
}

export function prepareStageSceneArguments(args: unknown): Record<string, unknown> {
  const record = tolerateScene(args);
  const prepared = normalizeScenePayloadForModel(record);
  const parsed = parseDirectorPlan({
    scene: prepared.scene,
    actors: prepared.actors,
    ...(prepared.blocking !== undefined ? { blocking: prepared.blocking } : {}),
    shots: prepared.shots,
  });
  if (!parsed.success && parsed.error.issues.some((issue) => issue.code === z.ZodIssueCode.custom)) {
    const problems = parsed.error.issues
      .filter((issue) => issue.code === z.ZodIssueCode.custom)
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`);
    throw new LaneDomainFailure({
      code: "capability_input_invalid",
      message: `The director plan refers to names it never defines: ${problems.join("; ")}.`,
      nextAction: "Define every actor and set piece you reference (or use a template anchor id like s1-room-floor), then call stage_scene again. Nothing was changed.",
    });
  }
  return prepared;
}

function normalizeCastRecord(record: Record<string, unknown>): Record<string, unknown> {
  const next: Record<string, unknown> = { ...record };
  if (typeof next.directorNodeId === "string") next.directorNodeId = next.directorNodeId.trim();
  if (typeof next.baseRevision === "string") next.baseRevision = next.baseRevision.trim();
  if (next.scene && typeof next.scene === "object" && !Array.isArray(next.scene)) {
    const scene = { ...(next.scene as Record<string, unknown>) };
    if (scene.environment !== undefined) scene.environment = normalizeDirectorEnumAlias(scene.environment);
    if (scene.template !== undefined) scene.template = normalizeDirectorEnumAlias(scene.template);
    next.scene = scene;
  }
  if (Array.isArray(next.actors)) {
    next.actors = next.actors.map((actor) => {
      if (!actor || typeof actor !== "object") return actor;
      const item = { ...(actor as Record<string, unknown>) };
      if (item.kind !== undefined) item.kind = normalizeDirectorEnumAlias(item.kind);
      if (item.placement && typeof item.placement === "object" && !Array.isArray(item.placement)) {
        item.placement = {
          ...(item.placement as Record<string, unknown>),
          relation: normalizeDirectorEnumAlias((item.placement as Record<string, unknown>).relation),
        };
      }
      return item;
    });
  }
  if (Array.isArray(next.setPieces)) {
    next.setPieces = next.setPieces.map((piece) => {
      if (!piece || typeof piece !== "object") return piece;
      const item = { ...(piece as Record<string, unknown>) };
      if (item.relation && typeof item.relation === "object" && !Array.isArray(item.relation)) {
        item.relation = {
          ...(item.relation as Record<string, unknown>),
          type: normalizeDirectorEnumAlias((item.relation as Record<string, unknown>).type),
        };
      }
      return item;
    });
  }
  if (Array.isArray(next.blocking)) {
    next.blocking = next.blocking.map((entry) => {
      if (!entry || typeof entry !== "object") return entry;
      const item = { ...(entry as Record<string, unknown>) };
      if (Array.isArray(item.actions)) {
        item.actions = item.actions.map((action) => {
          if (!action || typeof action !== "object") return action;
          const act = { ...(action as Record<string, unknown>) };
          if (act.verb !== undefined) act.verb = normalizeDirectorEnumAlias(act.verb);
          if (typeof act.action === "string") act.action = act.action.trim().toLowerCase().replace(/[\s-]+/g, "_");
          return act;
        });
      }
      return item;
    });
  }
  return next;
}

export function prepareStageCastArguments(args: unknown): Record<string, unknown> {
  return normalizeCastRecord(tolerateCast(args));
}

function normalizeCameraRecord(record: Record<string, unknown>, angleMode: "string" | "canonical"): Record<string, unknown> {
  const next: Record<string, unknown> = { ...record };
  if (typeof next.directorNodeId === "string") next.directorNodeId = next.directorNodeId.trim();
  if (typeof next.baseRevision === "string") next.baseRevision = next.baseRevision.trim();
  if (Array.isArray(next.shots)) {
    next.shots = next.shots.map((shot) => {
      if (!shot || typeof shot !== "object") return shot;
      const item = { ...(shot as Record<string, unknown>) };
      if (item.size !== undefined) item.size = normalizeDirectorEnumAlias(item.size);
      if (item.transitionIn !== undefined) item.transitionIn = normalizeDirectorEnumAlias(item.transitionIn);
      if (item.angle !== undefined) {
        item.angle = angleMode === "string" ? normalizeDirectorAngleString(item.angle) : normalizeAngleToCanonical(item.angle);
      }
      if (item.move !== undefined) item.move = normalizeDirectorMove(item.move);
      return item;
    });
  }
  return next;
}

export function prepareStageCameraArguments(args: unknown): Record<string, unknown> {
  return normalizeCameraRecord(tolerateCamera(args), "string");
}

/** 三个 3D-BOX 动词参数 → `director.write` 契约语义输入（单一真相源）。 */
export function directorWriteInputOf(verb: DirectorToolName, args: Readonly<Record<string, unknown>>): DirectorWriteInput {
  if (verb === "stage_scene") {
    const { shotId, scene, actors, blocking, shots } = args as {
      shotId?: string;
      scene: unknown;
      actors: unknown;
      blocking?: unknown;
      shots: unknown;
    };
    const plan = normalizeDirectorPlan({
      scene,
      actors,
      ...(blocking !== undefined ? { blocking } : {}),
      shots,
    });
    return directorWriteSemanticInputSchema.parse({
      operation: "create_director_plan",
      ...(shotId ? { shotNodeId: shotId } : {}),
      plan,
    });
  }
  if (verb === "stage_cast") {
    const normalized = normalizeCastRecord({ ...args });
    return directorWriteSemanticInputSchema.parse({
      operation: "upsert_director_cast",
      directorNodeId: normalized.directorNodeId,
      baseRevision: normalized.baseRevision,
      ...(normalized.actors !== undefined ? { actors: normalized.actors } : {}),
      ...(normalized.setPieces !== undefined ? { setPieces: normalized.setPieces } : {}),
      ...(normalized.blocking !== undefined ? { blocking: normalized.blocking } : {}),
      ...(normalized.scene !== undefined ? { scene: normalized.scene } : {}),
    });
  }
  const normalized = normalizeCameraRecord({ ...args }, "canonical");
  return directorWriteSemanticInputSchema.parse({
    operation: "upsert_director_camera",
    directorNodeId: normalized.directorNodeId,
    baseRevision: normalized.baseRevision,
    shots: normalized.shots,
  });
}

export function directorVerbs(): VerbDeclaration[] {
  const shared = {
    profiles: ["internal"],
    profileReason: "headlessHost",
    contractId: "director.write",
    effect: "reversible_local",
    nextAction: "none",
    internalGroup: "director",
  } as const;

  const stageScene: VerbDeclaration = {
    ...shared,
    name: "stage_scene",
    effectGroups: ["canvas-node-creation"],
    describe: {
      does: "Create a new 3D-BOX preview.",
      notWhen: "Not stage_cast/stage_camera, add_shots, add_anchors, arrange_canvas, make_artifact or generate.",
    },
    schema: stageSceneModelSchema,
    examples: [
      {
        when: "Create a new two-person dialogue preview for a shot:",
        arguments: {
          shotId: "shot-3",
          scene: { environment: "day", template: "room", tags: ["图书馆"] },
          actors: [
            { id: "librarian", kind: "person", desc: "管理员", placement: { relation: "at", ref: "s1-room-floor" } },
            { id: "student", kind: "person", desc: "学生", placement: { relation: "in_front_of", ref: "librarian" } },
          ],
          shots: [
            { id: "over_librarian", window: [0, 3], transitionIn: "cut", subject: "student", size: "中景", angle: "over_shoulder:librarian", height: "eye", move: { kind: "static" } },
            { id: "over_student", window: [3, 6], transitionIn: "cut", subject: "librarian", size: "中景", angle: "over_shoulder:student", height: "eye", move: { kind: "push_in", speed: "slow" } },
          ],
        },
      },
    ],
    prepareArguments: prepareStageSceneArguments,
    semanticInputOf: (args) => directorWriteInputOf("stage_scene", args),
  };

  const stageCast: VerbDeclaration = {
    ...shared,
    name: "stage_cast",
    describe: {
      does: "Edit cast, set pieces, blocking or scene on a 3D-BOX node.",
      notWhen: "Not stage_scene or stage_camera.",
    },
    schema: stageCastModelSchema,
    examples: [
      {
        when: "Add a walking passerby to an existing street stage:",
        arguments: {
          directorNodeId: "node-director-1",
          baseRevision: "dplan-0123456789abcdef",
          actors: [{ id: "passerby", kind: "person", desc: "路人", placement: { relation: "near", ref: "s1-street-road-left" } }],
          blocking: [{ actor: "passerby", actions: [{ verb: "walk_to", target: "s1-street-road-right", window: [0, 6] }] }],
        },
      },
    ],
    prepareArguments: prepareStageCastArguments,
    semanticInputOf: (args) => directorWriteInputOf("stage_cast", args),
  };

  const stageCamera: VerbDeclaration = {
    ...shared,
    name: "stage_camera",
    describe: {
      does: "Edit shots, framing or camera moves on a 3D-BOX node.",
      notWhen: "Not stage_scene or stage_cast.",
    },
    schema: stageCameraModelSchema,
    examples: [
      {
        when: "Slow down the second shot's move and keep its kind:",
        arguments: {
          directorNodeId: "node-director-1",
          baseRevision: "dplan-0123456789abcdef",
          shots: [{ id: "over_student", size: "特写", move: { speed: "slow" } }],
        },
      },
    ],
    prepareArguments: prepareStageCameraArguments,
    semanticInputOf: (args) => directorWriteInputOf("stage_camera", args),
  };

  return [stageScene, stageCast, stageCamera];
}
