import { cancellationVerbs } from "./cancellationVerbs";
// 写动词（设计正本 §5.2）：一个动词一种状态一种效果。执行那一半住 `electron/agentLane/`：常驻的
// （write_script / 三个画布写 / start_model_setup）在 `laneDocumentTools.ts` / `laneCanvasTools.ts` /
// `laneDesktopTools.ts` 各自绑定；延迟组的经 `laneVerbTransport.ts` 翻成传输方法，`laneExtendedDesktopPorts.ts` 执行。
//
// 只有 `add_shots` 和 `add_anchors` 能在画布上造出生成类节点；`link_canvas_nodes` / `tidy_canvas` / `make_artifact` / `stage_shot` 收到生成类 kind
// 一律 `wrong_verb` 拒绝并点名 `add_shots`（判据 `electron/shared/canvas/nodeExecutionKinds.ts`，不手写名单）。
// 只有 `generate` 会把报价卡摆到用户面前；它的返回值是 GitHub MCP `issue_write` 的形状：isError + 明文「不要再调工具」。
import { z } from "zod";
import { TIMELINE_WRITE_ALIASES, timelineWriteResultSchema } from "../timelineWrite";
import { shapeOf } from "../../timeline/timelineOperations";
import { TIMELINE_TOOLS, type TimelineToolName } from "../../timeline/timelineTools";
import { exportWriteResultSchema } from "../exportCapabilities";

import { canvasDeletePiInputSchema } from "../canvasDelete";
import { plannedEdgeSchema } from "../canvasWrite";
import { modelArgumentTolerance } from "../modelArgumentTolerance";
import { isGeneratingNodeKind } from "../../canvas/nodeExecutionKinds";
import { authoredPlanAnchorSchema } from "../../storyboard/storyboardPlanSchema";
import { LaneDomainFailure, wrongVerbFailure } from "../../agentLane/laneToolContract";
import type { VerbDeclaration } from "../verbDeclaration";
import { DOCUMENT_ID_TRANSPORT_FIELD, READ_GUIDELINES } from "./readVerbs";
import { canvasWriteInputOf, documentWriteInputOf } from "./verbSemanticInput";
import { directorStageShotModelSchema, directorWriteInputOf, prepareDirectorStageShotArguments } from "./directorStageShotFace";
import { DIRECTOR_PLAN_MODEL_GUIDELINES } from "../../director/directorPlanGuidelines";
import {
  cancelJobModelSchema, exportVideoModelSchema, generateModelSchema,
  saveSkillModelSchema, startModelSetupModelSchema, undoModelSchema,
} from "./verbProjections";

// 只在这里描述模型填写的格子。可用的设置和取值由当次目录提供。
const text = z.string().trim().min(1);
const names = z.array(text);
const title = text.max(120);
const prompt = z.string().min(1).max(8_000);
const planId = text.max(160);
const newPlan = planId.optional().describe("Plan id or \"new\" (default current)");
const media = z.enum(["image", "video"]);
const option = z.object({
  name: text.describe("Option key from list_models (never duration or aspectRatio)"),
  value: z.string().describe("Allowed value as string from list_models"),
}).strict();
export const shotModelSettings = {
  model: text.optional().describe("Model id@vendor (default user's)"),
  variantId: text.optional().describe("Variant id (list_models)"),
  modeId: text.optional().describe("Mode id (default matches refs)"),
  aspectRatio: text.optional().describe("e.g. 16:9 or auto"),
  options: z.array(option).optional().describe("Model-specific options from list_models (e.g. resolution)"),
};
const references = names.max(30).optional().describe("Asset ids from search_media");
const shotFields = {
  title: title.optional().describe("Short title"),
  prompt: prompt.describe("Visual, motion, camera; quoted speech with speaker (user language)"),
  durationSec: z.number().optional().describe("Seconds"),
  references,
  anchorIds: names.optional().describe("Cards from add_anchors"),
  firstFramePrompt: prompt.optional().describe("First-frame still prompt"),
  sceneId: text.optional().describe("Shared scene id"),
};
export const addShotsSchema = z.object({
  shots: z.array(z.object(shotFields).strict()).min(1).max(40).describe("In story order"),
  media: media.describe("image or video"),
  durationSec: shotFields.durationSec,
  ...shotModelSettings,
  firstFrameModel: text.optional().describe("Image model for first frame"),
  beforeShotId: text.optional().describe("Insert before id"),
  operationId: newPlan,
}).strict();
export const addAnchorsSchema = z.object({
  anchors: z.array(z.object({
    // 没有「风格」这一种：卡上的字不会替你写进镜头，写错时这句说明随拒收一起回给模型。
    kind: authoredPlanAnchorSchema.shape.kind.describe("What the picture shows. A style or colour tone has no card: write it in every shot's prompt"),
    title: title.describe("Name"),
    prompt: prompt.describe("Full look (face, clothes, marks), no action"),
    references,
  }).strict()).min(1).max(40).describe("Cards"),
  ...shotModelSettings, operationId: newPlan,
}).strict();
export const updateShotsSchema = z.object({
  items: z.array(z.object({
    shotId: text.describe("Shot, card or node id"),
    title: title.optional().describe("Title"),
    kind: authoredPlanAnchorSchema.shape.kind.optional().describe("Card kind"),
    prompt: prompt.optional().describe("Prompt"),
    durationSec: shotFields.durationSec,
    references: references.describe("Replaces list"),
    anchorIds: names.optional().describe("Replaces list"),
    firstFramePrompt: prompt.optional().describe("First-frame still prompt"),
    firstFrameModel: text.optional().describe("Image model for first frame"),
    sceneId: text.optional().describe("Scene id"),
    media: media.optional().describe("image or video"),
    ...shotModelSettings,
    reset: names.optional().describe("Fields/settings to reset"),
  }).strict()).min(1).max(40).describe("One per shot"),
  operationId: planId.optional().describe("Plan id (omit for canvas ids)"),
}).strict();
export const arrangeShotsSchema = z.object({
  operationId: planId.optional().describe("Plan id"),
  remove: names.max(40).optional().describe("Remove ids"),
  move: z.object({
    shotId: text.describe("Id"),
    toPosition: z.number().int().min(1).describe("Row"),
  }).strict().optional().describe("Move"),
  duplicate: text.optional().describe("Copy id"),
  title: title.optional().describe("Title"),
}).strict().refine(
  (value) => Boolean(value.remove?.length || value.move || value.duplicate || value.title),
  "Supply remove, move, duplicate or title.",
);

/**
 * 三个画布写动词的共同前置：模型想借它们造生成类节点 → `wrong_verb` 拒绝并点名 `add_shots`。
 * 判据是中立层词表 `isGeneratingNodeKind`，不手写名单；跑在 pi 的 ajv 之前（`prepareArguments`），
 * 所以拒绝的是**意图**（`nodes[]` / `kind` 里出现生成类种类），而不是等 schema 报一个「未知字段」。
 */
function rejectGeneratingNodes(attempted: string, tolerate: (args: unknown) => Record<string, unknown>) {
  return (args: unknown): Record<string, unknown> => {
    const record = tolerate(args);
    const kinds: string[] = [];
    if (typeof record.kind === "string") kinds.push(record.kind);
    for (const node of Array.isArray(record.nodes) ? record.nodes : []) {
      if (node && typeof node === "object" && typeof (node as { kind?: unknown }).kind === "string") kinds.push((node as { kind: string }).kind);
    }
    const generating = kinds.filter(isGeneratingNodeKind);
    if (generating.length > 0) {
      throw new LaneDomainFailure(wrongVerbFailure({
        attempted, useInstead: "add_shots",
        because: `${attempted} cannot create ${[...new Set(generating)].join("/")} nodes; only add_shots creates shots that generate media.`,
      }));
    }
    return record;
  };
}

/**
 * `write_script` 的容忍（#547 真机见过的三种「意思对、形状错」）：整个入参写成一段裸文本、
 * 字段名写成 `text`/`body`、正文拆成字符串数组。捏合不放松 schema：`where` 仍必填、仍 strict。
 */
const prepareWriteScriptArguments = (() => {
  const shared = modelArgumentTolerance({ fieldAliases: { content: ["text", "body"] } });
  return (args: unknown): Record<string, unknown> => {
    if (typeof args === "string" && !args.trim().startsWith("{")) return { content: args };
    const record = shared(args);
    if (Array.isArray(record.content)) {
      record.content = record.content.filter((part): part is string => typeof part === "string").join("");
    }
    return record;
  };
})();

const CANVAS_WRITE_GUIDELINES = Object.freeze([
  "Local and reversible. Report only what userSees confirms.",
]);

const APPENDED_TIMELINE_TOOLS: ReadonlySet<TimelineToolName> = new Set([
  "set_aspect_ratio",
  "add_voiceovers",
  "replace_clip_audio",
]);

const toTimelineVerbDeclaration = ({ name, describe, schema, example }: (typeof TIMELINE_TOOLS)[TimelineToolName]): VerbDeclaration => ({
  name, profiles: ["internal"], profileReason: "headlessHost", contractId: "timeline.write", effect: "reversible_local", nextAction: "none", internalGroup: "timeline",
  aliasBoundInput: { operation: TIMELINE_WRITE_ALIASES.applyPlan },
  describe, schema, outputSchema: timelineWriteResultSchema.options[0],
  mcpGuidelines: ["Use integer frames at the timeline fps for all positions and durations."],
  examples: example ? [example] : [],
  prepareArguments: modelArgumentTolerance({ arrayFields: Object.entries(shapeOf(schema) as z.ZodRawShape).flatMap(([field, type]) => type instanceof z.ZodArray ? [field] : []) }),
});

/** 后来追加的时间轴动词挂在 `VERB_DECLARATIONS` 最末尾，避免挪动前面已有动词的 prompt / KV-cache 前缀。 */
export function appendedTimelineVerbs(): VerbDeclaration[] {
  return Object.values(TIMELINE_TOOLS)
    .filter(({ name }) => APPENDED_TIMELINE_TOOLS.has(name))
    .map(toTimelineVerbDeclaration);
}

export function writeVerbs(): VerbDeclaration[] {
  const writeScript: VerbDeclaration = {
    name: "write_script", contractId: "document.write", effect: "reversible_local", nextAction: "none",
    describe: {
      does: "Write prose at cursor, over selection, or at document end.",
      useWhen: "Writing or revising script text.",
      notWhen: "Not for shots (add_shots, add_anchors, update_shots). Read selection first (read_script) unless verbatim.",
    },
    mcpGuidelines: ["Write finished prose. Never send a diff, summary or plan."],
    schema: z.object({
      content: z.string().min(1).describe("Prose/Markdown (no diffs/summaries)."),
      where: z.enum(["cursor", "selection", "end"]).describe("cursor inserts, selection replaces, end appends."),
    }).strict(),
    examples: [{ when: "Append a closing line:", arguments: { content: "The rain had not stopped for three days.", where: "end" } }],
    mcpTransportFields: DOCUMENT_ID_TRANSPORT_FIELD,
    prepareArguments: prepareWriteScriptArguments,
    semanticInputOf: (args) => documentWriteInputOf(args),
  };

  const writing = {
    profiles: ["internal"], profileReason: "headlessHost", contractId: "generation.plan",
    effect: "reversible_local", nextAction: "none", internalGroup: "generation",
  } as const;
  const addShots: VerbDeclaration = {
    ...writing, name: "add_shots", schema: addShotsSchema, effectGroups: ["canvas-node-creation"],
    describe: {
      does: "Draft new shots in a plan.",
      useWhen: "Creating new shots or splitting a script.",
      notWhen: "Edit: update_shots; recurring subjects: add_anchors; links: link_canvas_nodes; artifacts: make_artifact; staging: stage_shot. Call generate only if asked.",
      params: "Top-level settings apply to all shots. Each shot sends only its own prompt+refs: repeat shared style in every prompt. Unsupported options snap/drop.",
    },
    examples: [{ when: "Write two new shots that share one look.", arguments: {"media":"video","aspectRatio":"16:9","options":[{"name":"resolution","value":"720p"}],"shots":[{"title":"雨夜街口","prompt":"远景，雨夜街口，镜头缓慢推近一盏路灯。暖色胶片感，细颗粒","durationSec":5},{"title":"推门","prompt":"近景，小周推开店门说：「有人吗？」暖色胶片感，细颗粒","durationSec":4}]} }],
    prepareArguments: modelArgumentTolerance({ arrayFields: ["shots"] }),
  };
  const addAnchors: VerbDeclaration = {
    ...writing, name: "add_anchors", schema: addAnchorsSchema, effectGroups: ["canvas-node-creation"],
    describe: {
      does: "Create reference cards for recurring subjects.",
      useWhen: "Before add_shots; link via anchorIds.",
      notWhen: "One-offs/styles: add_shots; edit: update_shots. Not for link_canvas_nodes, make_artifact, stage_shot.",
      params: "Each card renders one image from its prompt.",
    },
    examples: [{ when: "Create a recurring character.", arguments: {"anchors":[{"kind":"character","title":"小林","prompt":"二十多岁女生，齐肩黑发，左眉有一颗痣，米色风衣，正面半身，纯色背景"}]} }],
    prepareArguments: modelArgumentTolerance({ arrayFields: ["anchors"] }),
  };
  const updateShots: VerbDeclaration = {
    ...writing, name: "update_shots", schema: updateShotsSchema,
    describe: {
      does: "Edit existing shots or reference cards.",
      useWhen: "Changing prompt, title, duration, ratio, model, options or refs.",
      notWhen: "New shots: add_shots; links: link_canvas_nodes; text nodes: write_node_text.",
      params: "Patches supplied fields only; shotId from look_at_canvas or last reply. reset clears to default; lists replace; options merge by name. Repeat style across prompts.",
    },
    examples: [{ when: "Change two existing shots.", arguments: {"items":[{"shotId":"shot-3","prompt":"近景，她抬头看向窗外，手停在杯沿","durationSec":5},{"shotId":"shot-5","aspectRatio":"9:16"}]} }],
    prepareArguments: modelArgumentTolerance({ arrayFields: ["items"] }),
  };

  const generate: VerbDeclaration = {
    name: "generate", profiles: ["internal"], profileReason: "mcpHandwrittenTransport", contractId: "generation.plan", effect: "reversible_local", nextAction: "user_sees_spend_card", internalGroup: "generation",
    describe: {
      does: "Run drafted shots or edit one boxed picture area under user approval.",
      useWhen: "After add_shots/add_anchors/update_shots when asked to generate, for canvas cards (shotIds), or for his boxed area edit (shotIds + change).",
      notWhen: "Not for prices (look_at_canvas) or when told not to generate. Edit shots first with update_shots.",
      params: "For canvas cards, pass node ids from look_at_canvas in shotIds without operationId. For one picture area, pass one node id in shotIds plus change (without operationId); he draws the box.",
    },
    // 模型面 = `generation.plan` 的 `present` 分支减掉 `operation`，只覆写描述（`verbProjections.ts`）。
    schema: generateModelSchema,
    examples: [
      { when: "Generate the selected canvas card.", arguments: { shotIds: ["node-3"] } },
      { when: "Offer the remaining shots.", arguments: { operationId: "op-1" } },
      { when: "Change only the part of a picture he boxed:", arguments: { shotIds: ["node-7"], change: "杯子换成红的" } },
    ],
    prepareArguments: modelArgumentTolerance({ arrayFields: ["shotIds"] }),
  };

  // 拆成「连边（常驻）」与「排版（maintenance 组延迟披露）」两只平铺动词，彻底消灭 links vs tidy XOR；
  // 连边对外 MCP `nomi_canvas_edit` (`connect_canvas_edges`) 仍走手写传输，故如实记为 `mcpHandwrittenTransport`。
  const linkCanvasNodes: VerbDeclaration = {
    name: "link_canvas_nodes", profiles: ["internal"], profileReason: "mcpHandwrittenTransport", contractId: "canvas.write", effect: "reversible_local", nextAction: "none",
    effectGroups: ["canvas-node-creation"],
    describe: {
      does: "Link existing canvas nodes as references.",
      useWhen: "Connecting existing canvas cards with reference edges.",
      notWhen: "Not for layout (tidy_canvas), add_shots, add_anchors, make_artifact or stage_shot.",
    },
    mcpGuidelines: [...READ_GUIDELINES, ...CANVAS_WRITE_GUIDELINES],
    schema: z.object({
      links: z.array(z.object({
        fromId: z.string().trim().min(1).describe("Source node id from look_at_canvas."),
        toId: z.string().trim().min(1).describe("Target node id from look_at_canvas."),
        role: plannedEdgeSchema.shape.mode,
      }).strict()).min(1).max(48).describe("Reference links between existing canvas nodes."),
    }).strict(),
    examples: [{ when: "Use the character sheet as a reference for a shot:", arguments: { links: [{ fromId: "node-char", toId: "node-shot-2", role: "character_ref" }] } }],
    prepareArguments: rejectGeneratingNodes("link_canvas_nodes", modelArgumentTolerance({ arrayFields: ["links"] })),
    semanticInputOf: (args) => canvasWriteInputOf("link_canvas_nodes", args),
  };

  const makeArtifact: VerbDeclaration = {
    name: "make_artifact", profiles: ["internal"], profileReason: "mcpHandwrittenTransport", contractId: "canvas.write", effect: "reversible_local", nextAction: "none",
    effectGroups: ["canvas-node-creation"],
    describe: {
      does: "Add hand-authored SVG/HTML/Markdown/table/text node to canvas.",
      useWhen: "Creating non-generated charts, tables, diagrams or notes.",
      notWhen: "Not for add_shots, add_anchors, link_canvas_nodes or stage_shot.",
    },
    mcpGuidelines: CANVAS_WRITE_GUIDELINES,
    schema: z.object({
      fileType: z.enum(["svg", "html", "markdown", "table", "text"]).describe("Content format."),
      title: z.string().trim().min(1).max(120).describe("Node title (user language)."),
      content: z.string().min(1).describe("Full artifact body."),
    }).strict(),
    examples: [{ when: "A shot comparison table:", arguments: { fileType: "table", title: "Shot comparison", content: "| Shot | Content |\n|---|---|\n| 1 | Opening |" } }],
    prepareArguments: rejectGeneratingNodes("make_artifact", modelArgumentTolerance({ fieldAliases: { content: ["text", "body"] } })),
    semanticInputOf: (args) => canvasWriteInputOf("make_artifact", args),
  };

  // 只改画布上「文本节点」的正文：不生成、不花钱、不出确认卡；写入可撤销（和其它画布写一样走提议回执）。
  const writeNodeText: VerbDeclaration = {
    name: "write_node_text", profiles: ["internal"], profileReason: "mcpHandwrittenTransport", contractId: "canvas.write", effect: "reversible_local", nextAction: "none",
    describe: {
      does: "Replace or append text in an existing text node.",
      useWhen: "Editing a text node.",
      notWhen: "Not for shots (add_shots, add_anchors, update_shots), script (write_script) or new nodes (make_artifact).",
    },
    mcpGuidelines: CANVAS_WRITE_GUIDELINES,
    schema: z.object({
      nodeId: z.string().trim().min(1).describe("Text node id (look_at_canvas)."),
      text: z.string().min(1).max(20_000).describe("Body (newlines = paragraphs)."),
      mode: z.enum(["replace", "append"]).optional().describe("replace (default) or append."),
    }).strict(),
    examples: [{ when: "Rewrite a style note:", arguments: { nodeId: "node-text-1", text: "Warm film grain, soft backlight." } }],
    prepareArguments: modelArgumentTolerance({ fieldAliases: { text: ["content", "body"] } }),
    semanticInputOf: (args) => canvasWriteInputOf("write_node_text", args),
  };

  // 3D-BOX（2026-10-16 起唯一的导演台）：契约 `director.write`（仅内部，不投影到对外 MCP），新建交整份导演计划，
  // 修改交按名字寻址的补丁。旧的 canvas.write 版 stage_shot 已随开关删除；对外 MCP 的摆位参考 / 运镜参考仍在 canvas.write 上。
  const directorStageShot: VerbDeclaration = {
    name: "stage_shot", profiles: ["internal"], profileReason: "mcpHandwrittenTransport", contractId: "director.write", effect: "reversible_local", nextAction: "none",
    effectGroups: ["canvas-node-creation"],
    describe: {
      does: "Create or patch a 3D-BOX blocking/camera reference plan.",
      useWhen: "Staging 3D blocking/cameras or patching a preview.",
      notWhen: "Not for generate, update_shots, add_shots, add_anchors, link_canvas_nodes, make_artifact.",
      params: `Create: plan (+ target.shotId). Edit: target.directorNodeId, baseRevision and edits. ${DIRECTOR_PLAN_MODEL_GUIDELINES}`,
    },
    schema: directorStageShotModelSchema,
    examples: [
      {
        when: "Preview a two-person dialogue for a shot:",
        arguments: {
          target: { shotId: "shot-3" },
          plan: {
            scene: { environment: "day", template: "room", tags: ["图书馆"] },
            actors: [
              { id: "librarian", kind: "person", desc: "管理员", placement: { relation: "at", ref: "s1-room-floor" } },
              { id: "student", kind: "person", desc: "学生", placement: { relation: "in_front_of", ref: "librarian" } },
            ],
            shots: [
              { id: "over_librarian", window: [0, 3], transitionIn: "cut", subject: "student", size: "中景", angle: { over_shoulder: "librarian" }, height: "eye", move: { kind: "static" } },
              { id: "over_student", window: [3, 6], transitionIn: "cut", subject: "librarian", size: "中景", angle: { over_shoulder: "student" }, height: "eye", move: { kind: "push_in", speed: "slow" } },
            ],
          },
        },
      },
      { when: "Make the second shot a close-up:", arguments: { target: { directorNodeId: "node-director-1" }, baseRevision: "dplan-0123456789abcdef", edits: [{ op: "replace", path: "/shots/over_student/size", value: "特写" }] } },
    ],
    prepareArguments: prepareDirectorStageShotArguments,
    semanticInputOf: (args) => directorWriteInputOf(args),
  };

  // 改时间轴的那几个，一个工具一行都在 `timelineTools.ts`；它看到的是哪一版、编号、摘要由宿主填。
  // 后来追加的时间轴工具经 `appendedTimelineVerbs()` 挂到注册表最末尾，保护前缀缓存。
  const timelineTools = Object.values(TIMELINE_TOOLS)
    .filter(({ name }) => !APPENDED_TIMELINE_TOOLS.has(name))
    .map(toTimelineVerbDeclaration);

  const undo: VerbDeclaration = {
    name: "undo", profiles: ["internal"], profileReason: "mcpHandwrittenTransport", contractId: "timeline.write", effect: "reversible_local", nextAction: "none", internalGroup: "timeline",
    aliasBoundInput: { operation: TIMELINE_WRITE_ALIASES.undo },
    describe: {
      does: "Undo your last change (or a canvas changeId); timeline edits from one request undo together.",
    },
    // 不写 changeId = 这条对话里最近那处还没撤的，由宿主记着（`laneEditMemory.ts`）。
    schema: undoModelSchema,
    examples: [{ when: "Take back the last change:", arguments: {} }],
    prepareArguments: modelArgumentTolerance({}),
  };

  const deleteFromCanvas: VerbDeclaration = {
    name: "delete_from_canvas", profiles: ["internal"], profileReason: "mcpHandwrittenTransport", contractId: "canvas.delete", effect: "irreversible", nextAction: "user_sees_confirm_card", internalGroup: "maintenance",
    describe: {
      does: "Delete specific nodes from the canvas.",
      useWhen: "The user names nodes to delete.",
      notWhen: "Never auto-clean (tidy_canvas tidies layout) or delete unread nodes (look_at_canvas).",
    },
    // `canvas.delete` 的宿主面就定义成这份 pi schema `.extend({ operation })`——模型面与宿主面只有一份
    // 定义，宿主自补的那个值在 `verbProjections.ts` 的 `DELETE_FROM_CANVAS_HOST_FILL` 里显式声明。
    schema: canvasDeletePiInputSchema,
    examples: [{ when: "Delete two nodes the user pointed at:", arguments: { nodeIds: ["node-a", "node-b"] } }],
    prepareArguments: modelArgumentTolerance({ arrayFields: ["nodeIds"] }),
  };

  const exportVideo: VerbDeclaration = {
    name: "export_video", profiles: ["internal"], profileReason: "mcpHandwrittenTransport", contractId: "export.write", effect: "irreversible", nextAction: "job_running", internalGroup: "media",
    describe: {
      does: "Export the timeline to MP4 at an exact revision.",
      useWhen: "Only when the user asks.",
      notWhen: "Read timeline first (read_timeline). Stop with cancel_job; track with check_job.",
    },
    // 模型面 = `export.write` 的 `export_timeline` 分支减掉 `operation`，只覆写描述（`verbProjections.ts`）。
    schema: exportVideoModelSchema,
    outputSchema: z.union([exportWriteResultSchema.options[0], exportWriteResultSchema.options[1]]),
    examples: [{ when: "Export at 1080p:", arguments: { expectedRevision: "revision-3", resolution: "1080p" } }],
    prepareArguments: modelArgumentTolerance({}),
  };

  const cancelJob: VerbDeclaration = {
    name: "cancel_job", profiles: ["internal"], profileReason: "mcpHandwrittenTransport", contractId: "export.write", alsoCovers: ["generation.control"],
    domainCapabilityIds: { export: "export.write", generation: "generation.cancel" },
    effect: "irreversible", nextAction: "user_sees_confirm_card", internalGroup: "media",
    effectGroups: ["job-status-cancel"],
    describe: {
      does: "Cancel a running generation or export job.",
      useWhen: "Only when the user asks.",
      notWhen: "Not for drafts (delete_from_canvas); check first with check_job (spent credit not refunded).",
      params: "Copy domain+jobId from taskRef (never node ids).",
    },
    // **投影原型（2026-09-18，只有这一个动词）**：模型面不再手写，而是从它声明的那份宿主契约 schema
    // 派生——`.omit()` 掉宿主自补的分支判别值，只覆写描述。宿主字段改名时这里是 tsc 红。
    // 为什么只有这一个、它覆盖不到什么（双域动词），见 `verbs/verbProjections.ts` 的文件头与
    // `docs/plan/2026-09-18-tool-projection-cancel-job-prototype.md`。
    schema: cancelJobModelSchema,
    examples: [{ when: "Stop a running export:", arguments: { domain: 'export', jobId: "export-1" } }],
    prepareArguments: modelArgumentTolerance({}),
  };

  const saveSkill: VerbDeclaration = {
    name: "save_skill", profiles: ["internal"], profileReason: "mcpHandwrittenTransport", contractId: "skill.write", effect: "reversible_local", nextAction: "none", internalGroup: "skills",
    describe: {
      does: "Save a validated skill package to the user's library.",
      useWhen: "Only when the user asks.",
      notWhen: "Not for one-offs; search with search_library, read with read.",
    },
    // 模型面 = `skill.write` 宿主面减掉 `operation`，只覆写描述（`verbProjections.ts`）。
    schema: saveSkillModelSchema,
    examples: [{ when: "Save a skill:", arguments: { dirName: "talking-head-cut", skillMarkdown: "---\nname: talking-head-cut\ndescription: Cut a talking head.\n---\n1. Read the transcript." } }],
    prepareArguments: modelArgumentTolerance({}),
  };

  const startModelSetup: VerbDeclaration = {
    name: "start_model_setup", profiles: ["internal"], profileReason: "headlessHost", contractId: "model.setup.open", effect: "reversible_local", nextAction: "user_sees_panel",
    describe: {
      does: "Open model settings for a provider connection.",
      useWhen: "Only when the user asks.",
      notWhen: "Never ask for/store API keys. Inspect models with list_models.",
    },
    // 模型面 = `model.setup.open` 宿主面 + 一句描述覆写；宿主一个字段都不补（`verbProjections.ts`）。
    schema: startModelSetupModelSchema,
    examples: [{ when: "Connect DeepSeek:", arguments: { provider: "DeepSeek" } }],
    prepareArguments: modelArgumentTolerance({}),
  };

  return [writeScript, addShots, addAnchors, updateShots, generate, linkCanvasNodes, makeArtifact, writeNodeText, directorStageShot, ...timelineTools, undo, deleteFromCanvas, exportVideo, cancelJob, saveSkill, startModelSetup, ...cancellationVerbs()];
}

/** 后来追加的画布动词挂在 `VERB_DECLARATIONS` 最末尾，避免挪动前面已有动词的 prompt / KV-cache 前缀。 */
export function appendedWriteVerbs(): VerbDeclaration[] {
  const tidyCanvas: VerbDeclaration = {
    name: "tidy_canvas", profiles: ["internal"], profileReason: "headlessHost", contractId: "canvas.write", effect: "reversible_local", nextAction: "none", internalGroup: "maintenance",
    describe: {
      does: "Tidy layout of one canvas category automatically.",
      useWhen: "Re-laying out overlapping or messy cards in the open or named canvas category.",
      notWhen: "Not for linking nodes (link_canvas_nodes) or deleting nodes (delete_from_canvas).",
    },
    mcpGuidelines: CANVAS_WRITE_GUIDELINES,
    schema: z.object({
      categoryId: z.string().trim().min(1).optional().describe("Canvas category id to tidy (omit for the open category)."),
    }).strict(),
    examples: [{ when: "Tidy the open canvas category:", arguments: {} }],
    prepareArguments: rejectGeneratingNodes("tidy_canvas", modelArgumentTolerance({})),
    semanticInputOf: (args) => canvasWriteInputOf("tidy_canvas", args),
  };
  return [tidyCanvas];
}

/** 分镜结构性编辑（删镜/删参考卡、挪镜、复制镜、改方案名）挂在 `VERB_DECLARATIONS` 最末尾，不挪动既有前缀缓存。 */
export function appendedStoryboardVerbs(): VerbDeclaration[] {
  const arrangeShots: VerbDeclaration = {
    name: "arrange_shots", profiles: ["internal"], profileReason: "headlessHost", contractId: "generation.plan",
    effect: "reversible_local", nextAction: "none", internalGroup: "generation",
    describe: {
      does: "Remove shots/cards, move/copy a shot, or rename plan.",
      useWhen: "Deleting, moving, duplicating, or renaming.",
      notWhen: "Add: add_shots; edit/kind: update_shots; canvas: delete_from_canvas.",
    },
    schema: arrangeShotsSchema,
    examples: [],
    prepareArguments: modelArgumentTolerance({ arrayFields: ["remove"] }),
  };
  return [arrangeShots];
}
