// 读动词（设计正本 §5.1）：模型看到的世界 = 用户看到的世界。执行那一半住 `electron/agentLane/`
// （`laneCanvasTools.ts` / `laneDocumentTools.ts` / `laneTimelineTools.ts` / `laneModelRead.mts` / `laneExtendedDesktopPorts.ts`）。
import { rangeRefinement, readTimelineArgs, timelineRangeArgs } from "../timelineRead";
import {
  TRANSCRIPT_READ_ALIASES,
  findTranscriptPiInputSchema,
  readTranscriptPiInputSchema,
} from "../transcriptRead";
import { z } from "zod";
import { agentModelEntrySchema } from "../availableModelsSchema";

import { LANE_MODEL_OUTPUT_MAX_BYTES, LANE_MODEL_OUTPUT_MAX_LINES } from "../../agentLane/laneContracts";
import type { DocumentReadInput } from "../documentRead";
import { modelArgumentTolerance, noArgumentTolerance } from "../modelArgumentTolerance";
import { NO_ARGUMENTS_SCHEMA } from "../verbDeclaration";
import type { VerbDeclaration } from "../verbDeclaration";
import { checkJobModelSchema, readScriptModelSchema, searchLibraryModelSchema, READ_SCRIPT_SCOPE_DEFAULT } from "./verbProjections";
import { assetReadInputOf, timelineReadInputOf } from "./verbSemanticInput";

const OUTPUT_LIMIT = `Truncated to ${LANE_MODEL_OUTPUT_MAX_LINES} lines or ${LANE_MODEL_OUTPUT_MAX_BYTES / 1024}KB if longer.`;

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

const assetId = z.string().trim().min(1).max(512).describe("ID from media search, canvas or timeline. Never a path or filename.");

export function readVerbs(): VerbDeclaration[] {
  const lookAtCanvas: VerbDeclaration = {
    name: "look_at_canvas", contractId: "canvas.read", effect: "read", nextAction: "none",
    describe: {
      does: "Read canvas nodes, shot rows, links, groups and selection.",
      useWhen: "Before editing shots, links or groups, or when resolving shot numbers.",
      notWhen: "Not for script (read_script), timeline (read_timeline) or media (look_at_media).",
      params: "No arguments. Source of all canvas ids.",
    },
    promptGuidelines: READ_GUIDELINES, schema: NO_ARGUMENTS_SCHEMA,
    examples: [{ when: "Always call it with no arguments:", arguments: {} }], prepareArguments: noArgumentTolerance,
  };
  const readScript: VerbDeclaration = {
    name: "read_script", contractId: "document.read", effect: "read", nextAction: "none",
    describe: {
      does: "Read the creation document or current selection as plain text.",
      useWhen: `Before editing/splitting the script, or when the user on the creation page says "this" (scope selection).`,
      notWhen: "Not for canvas shots (look_at_canvas). Ask if selection is empty.",
      params: `scope: full (default) or selection. ${OUTPUT_LIMIT}`,
    },
    promptGuidelines: READ_GUIDELINES,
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
      does: "Read timeline metadata and revision, optionally by frame range.",
      useWhen: "Before editing the timeline or inspecting a specific moment.",
      notWhen: "Not for canvas shots not on the timeline (look_at_canvas). Convert seconds using returned fps.",
      params: "Give both startFrame and endFrame, or neither; page with offset=nextOffset (mutually exclusive with frame range; restart if revision changes). Defaults omitted.",
    },
    promptGuidelines: READ_GUIDELINES,
    schema: readTimelineArgs,
    examples: [{ when: "Read the whole timeline and its revision:", arguments: {} }, { when: "Look at the fourth to sixth second at 30fps:", arguments: { startFrame: 120, endFrame: 180 } }],
    prepareArguments: modelArgumentTolerance({}),
    semanticInputOf: (args) => timelineReadInputOf(args) as unknown as Record<string, unknown>,
  };
  const previewTimeline: VerbDeclaration = {
    name: "preview_timeline", contractId: "timeline.read", effect: "read", nextAction: "none", internalGroup: "timeline",
    describe: {
      does: "Inspect the exported cut: 6-12 frame contact sheet and measured clip/gap findings.",
      useWhen: "After editing before declaring ready, or to inspect a stretch closely.",
      notWhen: "Not for clip ids, text or revision (read_timeline).",
      params: "Both startFrame and endFrame, or neither. findings report measured facts (broken/usable/unchecked); let the user decide fixes (never auto-delete/crop). Visual judgments only \"look like\" it; if no picture was given, you have not seen the film.",
    },
    schema: timelineRangeArgs,
    examples: [{ when: "Look at the whole film:", arguments: {} }, { when: "Look closely at the first four seconds at 30fps:", arguments: { startFrame: 0, endFrame: 120 } }],
    prepareArguments: modelArgumentTolerance({}),
    semanticInputOf: (args) => ({ operation: "preview_timeline", ...timelineRangeArgs.parse(args) }),
  };
  // 素材读按组延迟披露（与 export_video / cancel_job 同组），执行走 `laneVerbTransport` → phase4 读适配器。
  const lookAtMedia: VerbDeclaration = {
    name: "look_at_media", contractId: "asset.read", effect: "read", nextAction: "none", internalGroup: "media",
    describe: {
      does: "Search project media or inspect one asset's metadata, frame range or waveform.",
      useWhen: "Finding library footage or asset ids (canvas shots go straight into add_clips from look_at_canvas).",
      notWhen: "Container facts only (no visual/audio content). Not for canvas (look_at_canvas) or timeline (read_timeline).",
      params: "One mode per call: search, assetId, assetId+range, or assetId+waveform.",
    },
    promptGuidelines: READ_GUIDELINES,
    schema: z.object({
      query: z.string().trim().max(200).optional().describe("Search text."),
      kinds: z.array(z.enum(["image", "video", "audio"])).max(3).optional().describe("Kind filter."),
      limit: z.number().int().min(1).max(100).optional().describe("Max results."),
      assetId: assetId.optional(),
      startFrame: z.number().int().min(0).optional().describe("Start source frame (with assetId)."),
      endFrame: z.number().int().min(1).optional().describe("Exclusive end source frame."),
      waveform: z.object({
        startSeconds: z.number().min(0).optional().describe("Start (s)."),
        endSeconds: z.number().positive().optional().describe("End (s)."),
        buckets: z.number().int().min(1).max(256).optional().describe("Bucket count."),
      }).strict().superRefine(rangeRefinement("startSeconds", "endSeconds")).optional().describe("Peak/RMS buckets (with assetId)."),
    }).strict().superRefine((value, context) => {
      rangeRefinement("startFrame", "endFrame")(value as Record<string, unknown>, context);
      // 五合一读**按参数形状**派生方法名，所以「同时给两套参数」不是更精确，是有一套会被静默忽略。
      // 2026-09-18 扫描：`{assetId, startFrame, endFrame, waveform}` 过得了动词、翻出来只剩波形那一套，
      // 帧范围无声消失。把互斥写进声明，模型当场知道该给哪一套。
      const modes = [
        value.query !== undefined || value.kinds !== undefined || value.limit !== undefined ? "search" : undefined,
        value.startFrame !== undefined || value.endFrame !== undefined ? "frame range" : undefined,
        value.waveform !== undefined ? "waveform" : undefined,
      ].filter(Boolean);
      if (modes.length > 1) {
        context.addIssue({ code: z.ZodIssueCode.custom, path: ["assetId"], message: `give only one of: search (query/kinds/limit), frame range (startFrame+endFrame), waveform — got ${modes.join(" and ")}` });
      }
      if (value.assetId === undefined && modes.length > 0 && modes[0] !== "search") {
        context.addIssue({ code: z.ZodIssueCode.custom, path: ["assetId"], message: `assetId is required to read a ${modes[0]}` });
      }
    }),
    examples: [
      { when: "Find rainy footage:", arguments: { query: "雨天", kinds: ["video"] } },
      { when: "Read one asset's record and container facts:", arguments: { assetId: "asset-1" } },
      { when: "Validate source frames 0-120 of a clip:", arguments: { assetId: "asset-1", startFrame: 0, endFrame: 120 } },
    ],
    prepareArguments: modelArgumentTolerance({ arrayFields: ["kinds"], objectFields: ["waveform"] }),
    semanticInputOf: (args) => assetReadInputOf(args) as unknown as Record<string, unknown>,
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
  const laneModelDetail = laneModelRow.extend({
    archetypeId: entry.archetypeId!, modelAlias: entry.modelAlias!, defaultModeId: entry.defaultModeId!, defaultVariantId: entry.defaultVariantId!,
    modes: entry.modes!, variants: z.array(z.object({ id: z.string(), label: z.string(),
      modeIds: z.array(z.string()).optional(),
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
      does: "Read connected models: modes, allowed parameter values and reference slots.",
      useWhen: "Before picking a model or setting in add_shots, add_anchors or update_shots.",
      notWhen: "Cannot connect providers (start_model_setup). Never invent a model name.",
    },
    promptGuidelines: READ_GUIDELINES,
    schema: z.object({
      kind: z.enum(["image", "video", "audio"]).optional().describe("Only models that produce this kind of media."),
      // 2026-11-15：入参与 add_shots, add_anchors or update_shots 同一个名字（完整名字 `模型id@供应商`），不再是 modelId + vendor 两半。
      model: z.string().trim().min(1).optional().describe("Full model name (id@vendor) to inspect in full."),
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
      does: "Read a generation or export job's stage, progress, result ref and cost.",
      useWhen: "Checking job status/cost or before cancel_job.",
      notWhen: "Never starts or retries work; not for stopping a job (cancel_job).",
      params: "Copy domain and jobId from taskRef (generate, export_video, look_at_canvas). Node IDs are not task IDs.",
    },
    promptGuidelines: READ_GUIDELINES,
    // **双域动词**：模型面投在导出域上（`export.read` 的 `inspect_export_job` 分支减掉 `operation`，
    // 零 rename 的真投影）；生成域那一半的改名在 `verbDualDomain.ts`，理由是两个域各有一份持久化。
    schema: checkJobModelSchema,
    examples: [{ when: "Check a running job:", arguments: { domain: 'generation', jobId: "op-1" } }],
    prepareArguments: modelArgumentTolerance({}),
  };
  const searchLibrary: VerbDeclaration = {
    name: "search_library", profiles: ["internal"], profileReason: "headlessHost", contractId: "skill.read", effect: "read", nextAction: "none", internalGroup: "skills",
    describe: {
      does: "Search Nomi's prompt library and creator skills by keyword (up to 5 matches).",
      useWhen: "Looking for prompt recipes, camera moves, styles or on-demand creator skills before drafting or reading a full skill file.",
      notWhen: "Not for project media (look_at_media) or models (list_models); save new skills with save_skill, read full skill files with read.",
    },
    schema: searchLibraryModelSchema,
    examples: [{ when: "Search video prompt recipes for product turntable:", arguments: { query: "turntable", kind: "video" } }],
    prepareArguments: modelArgumentTolerance({}),
  };
  const readTranscript: VerbDeclaration = {
    name: "read_transcript", contractId: "transcript.read", effect: "read", nextAction: "none", internalGroup: "media",
    describe: {
      does: "Read cached timestamped dialogue segments of a video or audio asset.",
      useWhen: "Needing spoken lines, frame bounds, or transcript availability.",
      notWhen: "Not for keyword search (find_transcript) or waveforms (look_at_media).",
    },
    promptGuidelines: READ_GUIDELINES,
    schema: readTranscriptPiInputSchema,
    aliasBoundInput: { operation: TRANSCRIPT_READ_ALIASES.read },
    examples: [{ when: "Read transcript page:", arguments: { fromFrame: 0, toFrame: 900 } }],
    prepareArguments: modelArgumentTolerance({}),
  };
  const findTranscript: VerbDeclaration = {
    name: "find_transcript", contractId: "transcript.read", effect: "read", nextAction: "none", internalGroup: "media",
    describe: {
      does: "Search cached transcripts for spoken phrases and frame ranges.",
      useWhen: "Finding when a phrase was spoken in project media.",
      notWhen: "Not for paging dialogue (read_transcript) or media files (look_at_media).",
    },
    promptGuidelines: READ_GUIDELINES,
    schema: findTranscriptPiInputSchema,
    aliasBoundInput: { operation: TRANSCRIPT_READ_ALIASES.find },
    examples: [{ when: "Find spoken phrase:", arguments: { query: "price" } }],
    prepareArguments: modelArgumentTolerance({}),
  };
  return [lookAtCanvas, readScript, readTimeline, previewTimeline, lookAtMedia, listModels, checkJob, searchLibrary, readTranscript, findTranscript];
}
