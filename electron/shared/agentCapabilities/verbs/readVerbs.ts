// 读动词（设计正本 §5.1）：模型看到的世界 = 用户看到的世界。执行那一半住 `electron/agentLane/`
// （`laneCanvasTools.ts` / `laneDocumentTools.ts` / `laneTimelineTools.ts` / `laneModelRead.mts` / `laneExtendedDesktopPorts.ts`）。
import { rangeRefinement, readTimelineArgs, timelineRangeArgs } from "../timelineRead";
import {
  TRANSCRIPT_READ_ALIASES,
  findTranscriptPiInputSchema,
  readTranscriptPiInputSchema,
} from "../transcriptRead";
import { z } from "zod";
import { ARCHETYPE_REFERENCE_SLOT_KINDS } from "../../contracts/modelAccessCapabilities";
import { agentModelEntrySchema } from "../availableModelsSchema";

import { LANE_MODEL_OUTPUT_MAX_BYTES, LANE_MODEL_OUTPUT_MAX_LINES } from "../../agentLane/laneContracts";
import type { DocumentReadInput } from "../documentRead";
import { modelArgumentTolerance } from "../modelArgumentTolerance";
import type { VerbDeclaration } from "../verbDeclaration";
import { checkJobModelSchema, readScriptModelSchema, searchLibraryModelSchema, READ_SCRIPT_SCOPE_DEFAULT } from "./verbProjections";
import { assetReadInputOf, searchMediaInputOf, timelineReadInputOf } from "./verbSemanticInput";

const OUTPUT_LIMIT = `Truncated at ${LANE_MODEL_OUTPUT_MAX_LINES} lines/${LANE_MODEL_OUTPUT_MAX_BYTES / 1024}KB.`;

export const READ_GUIDELINES = Object.freeze([
  "Read before you write: use only IDs read in this conversation.",
]);

/** 「哪一份文稿」只有外部宿主需要说；Agent lane 永远写用户此刻正看着的那份（传输字段，不进语义输入）。 */
export const DOCUMENT_ID_TRANSPORT_FIELD = Object.freeze({
  documentId: Object.freeze({
    type: "string" as const,
    minLength: 1,
    description: "Defaults to the active creation document.",
  }),
});

const assetId = z.string().trim().min(1).max(512).describe("Asset id (never a path/filename).");

export function appendedReadVerbs(): VerbDeclaration[] {
  const inspectMedia: VerbDeclaration = {
    name: "inspect_media", contractId: "asset.read", effect: "read", nextAction: "none", internalGroup: "media",
    describe: {
      does: "Inspect asset metadata and sound frames.",
      useWhen: "Duration, resolution, fps or audible spans.",
      notWhen: "No visuals/speech. Not for searching (search_media), dialogue (read_transcript) or canvas (look_at_canvas).",
      params: "assetId alone or with startFrame+endFrame.",
    },
    mcpGuidelines: READ_GUIDELINES,
    schema: z.object({
      assetId,
      startFrame: z.number().int().min(0).optional().describe("Start frame."),
      endFrame: z.number().int().min(1).optional().describe("Exclusive end frame."),
    }).strict().superRefine((value, context) => {
      rangeRefinement("startFrame", "endFrame")(value as Record<string, unknown>, context);
    }),
    examples: [
      { when: "Read one asset's record and container facts:", arguments: { assetId: "asset-1" } },
      { when: "Validate source frames 0-120 of a clip:", arguments: { assetId: "asset-1", startFrame: 0, endFrame: 120 } },
    ],
    prepareArguments: modelArgumentTolerance({}),
    semanticInputOf: (args) => assetReadInputOf(args) as unknown as Record<string, unknown>,
  };
  return [inspectMedia];
}

export function readVerbs(): VerbDeclaration[] {
  const lookAtCanvas: VerbDeclaration = {
    name: "look_at_canvas", contractId: "canvas.read", effect: "read", nextAction: "none",
    describe: {
      does: "Read canvas nodes, shots, links, groups, selection and prices.",
      useWhen: "Before editing shots/links/groups, answering price questions, or resolving shot numbers.",
      notWhen: "Not for script (read_script), timeline (read_timeline) or media (search_media).",
      params: "No args: all cards (short prompts); source of canvas ids.",
    },
    mcpGuidelines: READ_GUIDELINES,
    // 点名只决定应用内回哪几张的整句；读口本身照旧整张画布一份，参数不往下传。
    schema: z.object({ nodeIds: z.array(z.string()).optional().describe("Only these cards, prompts in full.") }).strict(),
    semanticInputOf: () => ({}),
    examples: [{ when: "See the whole canvas:", arguments: {} }],
    prepareArguments: modelArgumentTolerance({ arrayFields: ["nodeIds"], knownFields: ["nodeIds"] }),
  };
  const readScript: VerbDeclaration = {
    name: "read_script", contractId: "document.read", effect: "read", nextAction: "none",
    describe: {
      does: "Read the script or current selection as plain text.",
      useWhen: `Before editing/splitting script, or when user says "this" (scope selection).`,
      notWhen: "Not for canvas shots (look_at_canvas). Ask if selection is empty.",
      params: OUTPUT_LIMIT,
    },
    mcpGuidelines: READ_GUIDELINES,
    // 模型面从宿主契约 schema 派生（`verbProjections.ts`）：宿主的 `scope` 必填，模型面让它可选，
    // 缺省由宿主补（下面的 `semanticInputOf`）。宿主改字段名或改枚举，这里是 tsc 红。
    schema: readScriptModelSchema,
    examples: [{ when: "Read the whole document:", arguments: {} }, { when: "Resolve \"this part\":", arguments: { scope: "selection" } }],
    mcpTransportFields: DOCUMENT_ID_TRANSPORT_FIELD,
    prepareArguments: modelArgumentTolerance({ knownFields: ["scope"] }),
    // 「缺省 full」是**声明**的一部分，所以它住在翻译层（两个 profile 共用），不住在某个执行器里。
    // 2026-09-18 扫描：`document.read` 契约的 `scope` 是必填，而动词说它可选、示例就是 `{}`。
    // 内部 lane 靠 `laneDocumentTools` 里一句手写的 `?? "full"` 兜住，对外 MCP 面没有那句，
    // 于是 `nomi_document_read` 只带租约调用时当场 `capability_input_invalid`——同一个默认值，
    // 一边有一边没有，就是漂移。补在这里之后那句手写兜底已删（P1）。
    semanticInputOf: (args) => ({ scope: (args as { scope?: DocumentReadInput["scope"] }).scope ?? READ_SCRIPT_SCOPE_DEFAULT }),
  };
  const readTimeline: VerbDeclaration = {
    // 常驻（设计正本 §5.1 / PR A 的常驻 10 个）：读时间轴不需要先请求 timeline 组；执行绑在 laneTimelineTools。
    name: "read_timeline", contractId: "timeline.read", effect: "read", nextAction: "none",
    describe: {
      does: "Read timeline clips, fps and revision.",
      useWhen: "Before edits or to inspect a moment.",
      notWhen: "Not for unplaced canvas shots (look_at_canvas).",
      params: "Both startFrame+endFrame or neither. Page via offset=nextOffset without range. Restart on revision change. Frames = seconds × fps.",
    },
    mcpGuidelines: READ_GUIDELINES,
    schema: readTimelineArgs,
    examples: [{ when: "Read the whole timeline and its revision:", arguments: {} }, { when: "Look at the fourth to sixth second at 30fps:", arguments: { startFrame: 120, endFrame: 180 } }],
    prepareArguments: modelArgumentTolerance({}),
    semanticInputOf: (args) => timelineReadInputOf(args) as unknown as Record<string, unknown>,
  };
  const previewTimeline: VerbDeclaration = {
    name: "preview_timeline", contractId: "timeline.read", effect: "read", nextAction: "none", internalGroup: "timeline",
    describe: {
      does: "Render a 6-12 frame contact sheet and measured clip/gap findings.",
      useWhen: "After edits before finishing, or range review.",
      notWhen: "Not for clip ids/revision (read_timeline).",
      params: "Both startFrame+endFrame or neither. Measured findings (broken/usable/unchecked). User decides fixes. No image, no visual claims.",
    },
    schema: timelineRangeArgs,
    examples: [{ when: "Look at the whole film:", arguments: {} }, { when: "Look closely at the first four seconds at 30fps:", arguments: { startFrame: 0, endFrame: 120 } }],
    prepareArguments: modelArgumentTolerance({}),
    semanticInputOf: (args) => ({ operation: "preview_timeline", ...timelineRangeArgs.parse(args) }),
  };
  // 素材读按组延迟披露（与 export_video / cancel_job 同组），拆成「搜库」与「查单条/帧区间」两只平铺动词，
  // 彻底消灭跨模式 XOR 互斥；对外 MCP `nomi_media_query` 按 `assetId` 有无分派到各自 `.strict()` schema（合法搜库/单查保持兼容，混传 `{ query, assetId }` 明确拒收），执行走 `laneVerbTransport` → phase4 读适配器。
  const searchMedia: VerbDeclaration = {
    name: "search_media", contractId: "asset.read", effect: "read", nextAction: "none", internalGroup: "media",
    describe: {
      does: "Search project library media by text or kind to get asset ids.",
      useWhen: "Finding library assets (canvas shots go directly to add_clips via look_at_canvas).",
      notWhen: "Not for one asset's metadata/sound (inspect_media), canvas (look_at_canvas) or timeline (read_timeline).",
    },
    mcpGuidelines: READ_GUIDELINES,
    schema: z.object({
      query: z.string().trim().max(200).optional().describe("Search text."),
      kinds: z.array(z.enum(["image", "video", "audio"])).max(3).optional().describe("Kind filter."),
      limit: z.number().int().min(1).max(100).optional().describe("Max results."),
    }).strict(),
    examples: [
      { when: "Find rainy footage:", arguments: { query: "雨天", kinds: ["video"] } },
    ],
    prepareArguments: modelArgumentTolerance({ arrayFields: ["kinds"] }),
    semanticInputOf: (args) => searchMediaInputOf(args) as unknown as Record<string, unknown>,
  };
  // `models` 组由原生装配层绑定执行（`laneModelRead.mts`），按组延迟披露。
  // 真实返回（`laneModelRead.mts`）：薄名单 `{models: 行[]}`，或单模型 `{model: 详情 | null, …拒收出路}`。
  // 行 = `modelSpecRow(entry)`：身份头是完整名字 `model`，不是条目的 modelId + vendor 两半。
  // 条目里本来就有的事实（label / kind / modes …）取条目 schema 的同一份，不另抄。来源核对（verbFieldProvenance）按这份认。
  const entry = (agentModelEntrySchema as unknown as z.AnyZodObject).shape;
  const laneModelRow = z.object({
    model: z.string(), label: entry.label!, kind: entry.kind!, modeIds: z.array(z.string()), variantIds: z.array(z.string()).optional(),
    accepts: z.object({ image: z.boolean(), video: z.boolean(), audio: z.boolean(), multiImage: z.boolean() }).strict(),
    keyStatus: z.string().optional(), usable: z.boolean().optional(), statusReason: z.string().optional(),
  }).strict();
  const slotKind = z.enum(ARCHETYPE_REFERENCE_SLOT_KINDS);
  const slotCount = z.number().int().nonnegative();
  const laneModelDetail = laneModelRow.extend({
    archetypeId: entry.archetypeId!, modelAlias: entry.modelAlias!, defaultModeId: entry.defaultModeId!, defaultVariantId: entry.defaultVariantId!,
    modes: entry.modes!, variants: z.array(z.object({ id: z.string(), label: z.string(),
      modeIds: z.array(z.string()).optional(),
      referenceLimitsByMode: z.record(z.object({
        maxTotalReferences: slotCount.optional(),
        slots: z.array(z.object({
          kind: slotKind, max: slotCount.optional(), requiresAnyOf: z.array(slotKind).optional(),
        }).strict()).max(64),
      }).strict()).optional(),
      parameterOverridesByMode: z.record(z.record(z.unknown())).optional() }).strict()).optional(),
  });
  const listModels: VerbDeclaration = {
    outputSchema: z.union([
      z.object({ models: z.array(laneModelRow) }).strict(),
      z.object({ model: laneModelDetail.nullable(), resolvedFrom: z.string().optional(), errorCode: z.string().optional(),
        error: z.string().optional(), candidates: z.array(z.string()).optional(), recoveryActions: z.array(z.string()).optional() }).strict(),
    ]),
    name: "list_models", profiles: ["internal"], profileReason: "mcpHandwrittenTransport", contractId: "generation.context.read", effect: "read", nextAction: "none", internalGroup: "models",
    describe: {
      does: "List connected models or inspect one model's modes, options and slots.",
      useWhen: "Before picking model/options in add_shots, add_anchors, update_shots.",
      notWhen: "Cannot connect providers (start_model_setup); never invent names.",
    },
    mcpGuidelines: READ_GUIDELINES,
    schema: z.object({
      kind: z.enum(["image", "video", "audio"]).optional().describe("Filter by output kind."),
      // 2026-11-15：入参与 add_shots, add_anchors or update_shots 同一个名字（完整名字 `模型id@供应商`），不再是 modelId + vendor 两半。
      model: z.string().trim().min(1).optional().describe("Full id@vendor for full spec."),
    }).strict(),
    examples: [{ when: "Which models can make video:", arguments: { kind: "video" } }],
    prepareArguments: modelArgumentTolerance({}),
  };
  // 任务读经 `laneVerbTransport` 走生成域→导出域两跳（`laneExtendedDesktopPorts.executeRead`），与 add_shots, add_anchors or update_shots / generate 同组延迟披露。
  const checkJob: VerbDeclaration = {
    name: "check_job", profiles: ["internal"], profileReason: "mcpHandwrittenTransport", contractId: "generation.run.read", alsoCovers: ["export.read"],
    domainCapabilityIds: { generation: "generation.run.read", export: "export.read" },
    effect: "read", nextAction: "none", internalGroup: "generation",
    effectGroups: ["job-status-cancel"],
    describe: {
      does: "Read generation/export job status, progress, result and cost.",
      useWhen: "Checking status/cost, before cancel_job, or untilDone to wait when the next step needs the results.",
      notWhen: "Read-only; stop jobs with cancel_job.",
      params: "Copy domain+jobId from taskRef (never node ids).",
    },
    mcpGuidelines: READ_GUIDELINES,
    // **双域动词**：模型面投在导出域上（`export.read` 的 `inspect_export_job` 分支减掉 `operation`，
    // 零 rename 的真投影）；生成域那一半的改名在 `verbDualDomain.ts`，理由是两个域各有一份持久化。
    schema: checkJobModelSchema,
    examples: [{ when: "Check a running job:", arguments: { domain: 'generation', jobId: "op-1" } }],
    prepareArguments: modelArgumentTolerance({}),
  };
  const searchLibrary: VerbDeclaration = {
    name: "search_library", profiles: ["internal"], profileReason: "headlessHost", contractId: "skill.read", effect: "read", nextAction: "none", internalGroup: "skills",
    describe: {
      does: "Search prompt recipes and creator skills by keyword (max 5).",
      useWhen: "Finding prompt recipes, styles, or skills before drafting/reading.",
      notWhen: "Not for media (search_media) or models (list_models); save via save_skill, open via read.",
    },
    schema: searchLibraryModelSchema,
    examples: [{ when: "Search video prompt recipes for product turntable:", arguments: { query: "turntable", kind: "video" } }],
    prepareArguments: modelArgumentTolerance({}),
  };
  const readTranscript: VerbDeclaration = {
    name: "read_transcript", contractId: "transcript.read", effect: "read", nextAction: "none", internalGroup: "media",
    describe: {
      does: "Timestamped dialogue of a media asset on project frames; listens if needed.",
      notWhen: "Not for search (find_transcript) or sound activity (inspect_media).",
    },
    mcpGuidelines: READ_GUIDELINES,
    schema: readTranscriptPiInputSchema,
    aliasBoundInput: { operation: TRANSCRIPT_READ_ALIASES.read },
    examples: [{ when: "Read transcript page:", arguments: { fromFrame: 0, toFrame: 900 } }],
    prepareArguments: modelArgumentTolerance({}),
  };
  const findTranscript: VerbDeclaration = {
    name: "find_transcript", contractId: "transcript.read", effect: "read", nextAction: "none", internalGroup: "media",
    describe: {
      does: "Search cached transcripts for spoken phrases and frame ranges.",
      notWhen: "Not for paging dialogue (read_transcript) or media files (search_media).",
    },
    mcpGuidelines: READ_GUIDELINES,
    schema: findTranscriptPiInputSchema,
    aliasBoundInput: { operation: TRANSCRIPT_READ_ALIASES.find },
    examples: [{ when: "Find spoken phrase:", arguments: { query: "price" } }],
    prepareArguments: modelArgumentTolerance({}),
  };
  return [lookAtCanvas, readScript, readTimeline, previewTimeline, searchMedia, listModels, checkJob, searchLibrary, readTranscript, findTranscript];
}
