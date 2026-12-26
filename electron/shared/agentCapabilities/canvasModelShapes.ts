// 能力契约 · `canvas.write` 的**模型可见形状**（分镜 / 站位 / 运镜）。
//
// ── 为什么这些形状搬到了这里 ──
//
// 它们原来住在 `electron/harness/tools/canvasDescriptors.ts`——旧通路发给 pi 的工具表里。
// 于是同一件事在仓库里有两份说法：
//   · 这一份是**typed 的**（`storyboardShotSchema` 25 个字段、每个带 `.describe()`）；
//   · 能力契约 `canvasWrite.ts` 那一份是 `z.record(z.unknown())`——「一个由任意对象组成的数组」。
// 后者正是对外 MCP 广播出去的那份，也就是说**外部宿主拿到的 schema 比内部 agent 还松**
// （方案 §3.6 的 S9：信任方向反了）。而 #547 实测 `canvas.write` 真实成功率 **0/18**，
// 模型在写 24 行分镜时，25 个字段名一个都没被告诉过。
//
// 搬到能力契约层之后只有**一个** owner，新通路的 lane 工具直接 import 同一份。
// （旧通路的 `canvasDescriptors.ts` 阶段 2 起只是 re-export 壳，2026-09-07 已整份删除。）
//
// ⚠️ 一条明着标的欠账（不是遗漏，是排期）：`canvasWrite.ts` 里对外 MCP 那一份仍然是
// `z.record(z.unknown())`。理由是 `check:mcp-payload` 是 shrink-only 棘轮，而 main
// **恰好卡在上限**（实测 28047 / max 28047，零余量）——把 typed 形状接进共享契约会让
// `tools/list` 当场顶穿。它由 `check:model-schema` 登记成身份式债，到阶段 4（工具数量
// 收敛腾出字节）归零。登记不是防线，但它至少让这条债不会被忘掉（R28）。
import { TRANSITION_TYPES } from "../timeline/transitionTypes";
import { z } from "zod";

import { jsonTolerantArray } from "./jsonArgTolerance";

/**
 * 生成参数的值。**不是 `z.unknown()`**：`z.record(z.unknown())` 发布出去是
 * `{"additionalProperties":{}}`——键名不可枚举是真话（参数名由所选模型的档案决定），
 * 但「值随便什么都行」不是。模型据此会塞进嵌套对象、数组，而执行侧只认标量。
 * 键名开放、值有类型，才是这个字段的实话。
 */
const generationParamValueSchema = z.union([z.string(), z.number(), z.boolean()]);

// ── 分镜方案 schema（propose_storyboard_plan 的参数；镜像渲染层 StoryboardPlan，
// electron/renderer 进程隔离故两处各一份，与 plannedNodeSchema 同例）。──
const storyboardAnchorSchema = z.object({
  id: z
    .string()
    .min(1)
    .describe("Stable ID becomes canvas clientId."),
  kind: z.enum(["character", "scene", "prop", "style"]).describe("Anchor kind."),
  name: z.string().describe("Name and shot key in the user's language."),
  description: z
    .string()
    .describe("Reusable appearance or prompt."),
  carrier: z
    .enum(["visual", "text"])
    .describe("visual uses an image, text augments shot prompts."),
  scope: z
    .enum(["all", "selective"])
    .optional()
    .describe("all covers every shot, selective only named shots."),
});

const storyboardShotSchema = z.object({
  index: z.number().int().describe("Script order from 1."),
  sceneId: z
    .string()
    .min(1)
    .optional()
    .describe("Group adjacent shots by scene ID."),
  // 外部新输入省略 shotKind 就是 image（与说明一致，也不让外部 Agent 无意建出更贵的视频节点）：
  // 默认值落在这份「模型入参」契约上，主进程解析后才转发给渲染层。持久化 / 旧草稿读口
  // （storyboardPlanSchema.planShotSchema）不加默认值——旧数据省略时仍按 video 兜底。
  shotKind: z
    .enum(["image", "video"])
    .default("image")
    .describe("image is still. video adds duration and motion."),
  durationSec: z
    .number()
    .describe("Seconds capped by model. Stills use 0."),
  anchorIds: z
    .array(z.string())
    .describe("Referenced anchor ids."),
  prompt: z
    .string()
    .describe("Action and camera only. Omit static anchors."),
  // P0-9:让 AI 一并产出每镜的模型/模式/参数(含负面词)。取值必须来自用户消息里的「可用模型」清单,
  // 不要编不存在的 modelKey/参数名;不确定就留空,落画布时系统用默认视频模型兜底。
  modelKey: z
    .string()
    .optional()
    .describe("User's model key. Omit for default."),
  modeId: z
    .string()
    .optional()
    .describe("modelKey mode/variant. Omit for default."),
  params: z
    .record(generationParamValueSchema)
    .optional()
    .describe("Declared model keys only. Omit for defaults."),
  subtitle: z
    .string()
    .optional()
    .describe("Exact caption."),
  dialogue: z
    .string()
    .optional()
    .describe("Speaker and exact line."),
  transition: z
    .object({
      type: z.enum(TRANSITION_TYPES).describe("Transition type."),
      durationFrames: z.number().int().positive().describe("Duration in frames.").optional(),
    })
    .optional()
    .describe("To next shot. cut is hard. Omit if unspecified."),
  keyframe: z
    .object({
      enabled: z
        .boolean()
        .optional()
        .describe("Only for image-plus-video. Generate first frame first."),
      prompt: z
        .string()
        .optional()
        .describe("Still composition, light, pose and setting."),
      modelKey: z
        .string()
        .optional()
        .describe("Image model key. Omit for saved default."),
      modeId: z
        .string()
        .optional()
        .describe("Image mode. Prefer reference/edit for visual anchors."),
      params: z
        .record(generationParamValueSchema)
        .optional()
        .describe("Declared image model parameters."),
    })
    .optional()
    .describe("This shot's first-frame plan."),
});

// Bound explicit model input batches, independent of the length of a saved storyboard.
export const STORYBOARD_INPUT_BATCH_LIMIT = 24;

export const storyboardPlanParamsSchema = z.object({
  title: z.string().describe("Short plan title in the user's language."),
  // 这两条以前一个有容错、一个没有：`shots` 包了本地的 `parseJsonArrayString`，
  // `anchors` 是裸数组。同一次调用里模型不会只把其中一个字段字符串化——
  // 容错必须覆盖整类，否则它只是把失败点从一个字段挪到另一个字段。
  anchors: jsonTolerantArray(z.array(storyboardAnchorSchema).max(24)),
  shots: jsonTolerantArray(z.array(storyboardShotSchema).min(1).max(STORYBOARD_INPUT_BATCH_LIMIT)),
});

// Shared gray-model prop contract. Staging and camera-move references render the
// same prop vocabulary; keeping one schema also makes the MCP operation union
// lossless when it is flattened for model-facing JSON Schema.
export const grayModelPropsSchema = z
  .array(
    z.object({
      kind: z.enum([
        "car", "building", "tree", "streetlamp", "wall", "suv", "bus",
        "bicycle", "scooter", "sofa", "diningTable", "fridge",
        "washingMachine", "trashBins", "atm", "backpack",
      ]).describe("Gray-model prop kind."),
      position: z.array(z.number()).length(2).optional().describe("Ground [x,z] in meters from subject."),
      rotationY: z.number().optional().describe("Yaw in degrees."),
      scale: z.number().optional().describe("Uniform scale (0.1–10, default 1)."),
    }),
  )
  .max(12)
  .optional()
  .describe("Placed gray-model props; use sceneTemplate for a full backdrop.");

// ── 站位参考 schema（create_staging_reference 的参数；镜像渲染层 stagingBuilder 的 StagingSpec，
// 进程隔离故两处各一份，与 storyboardPlan 同例。pose 枚举=已校准的预设 id）。──
export const stagingReferenceParamsSchema = z.object({
  shotClientId: z
    .string()
    .optional()
    .describe("Shot/keyframe/video clientId or nodeId; omit for standalone staging."),
  characters: z
    .array(
      z.object({
        name: z.string().optional().describe("Label in the user's language."),
        pose: z
          .enum([
            "standing",
            "t-pose",
            "walk",
            "run",
            "sit",
            "squat",
            "crouch",
            "single-knee",
            "double-knee",
            "hands-on-hips",
            "point",
            "wave",
            "cheer",
          ])
          .optional()
          .describe("Pose, default standing."),
        facing: z
          .enum(["toward", "away", "camera", "left", "right"])
          .optional()
          .describe("toward faces partner or circle center."),
      }),
    )
    .max(6)
    .optional()
    .describe("1–6 staged characters, or use customBlocking."),
  layout: z
    .enum(["solo", "facing", "side-by-side", "line", "behind", "circle"])
    .optional()
    .describe("Layout: side-by-side is a row; line is a front-to-back queue."),
  camera: z
    .object({
      angle: z.enum(["front", "three-quarter", "side", "back"]).describe("Reference camera angle.").optional(),
      height: z
        .enum(["eye", "low", "high", "overhead"])
        .optional()
        .describe("low looks up, high down, overhead straight down."),
      shot: z.enum(["wide", "medium", "close"]).describe("Reference framing.").optional(),
    })
    .optional(),
  environment: z.enum(["studio", "day", "night"]).optional(),
  crowd: z
    .object({ rows: z.number().int().describe("Crowd row count."), columns: z.number().int().describe("Crowd column count.") })
    .optional()
    .describe("Optional background crowd grid behind the main characters."),
  // 灰模布景（走 UI 同一套 builder）：整套场景模板 + 单件语义道具，给参考图一个可读的环境/尺度背景。
  sceneTemplate: z
    .enum(["street", "room"])
    .optional()
    .describe("Gray backdrop: street or room; environment=day lights the street."),
  props: grayModelPropsSchema,
  // 词表外逃生口（站位）：词表(layout/pose/facing…)是精确首选，但站位/构图意图不在词表里时
  // 不要硬塞最近的词——填自由文本，执行器不渲站位图、把它当 composition 指令追加进关键帧图 prompt。
  customBlocking: z
    .string()
    .optional()
    .describe("Composition outside the vocabulary, injected into the keyframe prompt."),
});

// ── 运镜参考 schema（create_camera_move 的参数；镜像渲染层 cameraMoveBuilder 的 CameraMoveSpec，
// 进程隔离故两处各一份，与 staging 同例。move/speed/shot 枚举=S1 cameraMoveVocab 词表）。──
export const cameraMoveParamsObjectSchema = z.object({
  shotClientId: z
    .string()
    .describe("Target video nodeId or this turn's clientId."),
  move: z
    .enum([
      "orbit_left",
      "orbit_right",
      "push_in",
      "pull_out",
      "crane_up",
      "crane_down",
      "track_left",
      "track_right",
      "arc_left",
      "arc_right",
      "zoom_in",
      "zoom_out",
      "dolly_zoom",
    ])
    .optional()
    .describe("One dominant vocabulary camera move; otherwise use customMove."),
  // 词表外逃生口（运镜）：enum 是精确首选(确定性渲 3D 参考)，但意图不在 enum 里时
  // 不要硬塞最近的词——填自由文本，执行器不渲小片、把它当运镜指令追加进目标视频 prompt。
  customMove: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe("Out-of-vocabulary cinematography, injected into video prompt; excludes move."),
  speed: z
    .enum(["slow", "medium", "fast"])
    .optional()
    .describe("Move speed → clip duration (slow≈8s, medium≈5s, fast≈3s). Default medium."),
  shot: z
    .enum(["wide", "medium", "close"])
    .optional()
    .describe("Framing of the move (wide / medium / close). Default medium."),
  subjectPose: z
    .enum([
      "standing",
      "t-pose",
      "walk",
      "run",
      "sit",
      "squat",
      "crouch",
      "single-knee",
      "double-knee",
      "hands-on-hips",
      "point",
      "wave",
      "cheer",
    ])
    .optional()
    .describe("Subject body-pose preset; default standing."),
  // 灰模布景（走站位/UI 同一套 builder）：让运镜小片的参考里带上环境/尺度背景。相机仍绕主体运镜。
  sceneTemplate: z
    .enum(["street", "room"])
    .optional()
    .describe("Gray backdrop beneath the subject at origin."),
  props: grayModelPropsSchema,
});

