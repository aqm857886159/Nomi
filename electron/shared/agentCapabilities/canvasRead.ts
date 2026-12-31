import { modelHandleOf } from "./modelHandle";
import {
  archetypeChoiceInMeta,
  resolveArchetypeVariant,
  resolveModelArchetype,
  variantRecordedInMeta,
} from "../modelArchetypes";
import { currentModelAddress } from "../modelRetirement";
import { z } from "zod";
import { boxedAreaSchema } from "./areaEdit";
import { taskReferenceSchema } from './taskReference';
import { resolveShotIdentities } from "../canvas/shotNumbering";
import { formatStoryboardShotLabelForAgent, resolveStoryboardShotLabel, storyboardLabelSourceSchema } from "../canvas/storyboardShotLabel";
import { generationNodeStatusSchema, parseGenerationNodeStatus } from "../canvas/generationNodeStatus";
import { DIRECTOR_PREVIEW_STATUSES } from "../director/directorPreviewStatus";
import type { CapabilityContract } from "./capabilityContract";
import { textNodeBody } from "../canvas/textNodeBody";
import type { RemadeNodeFacts } from "../canvas/remake";
import { canvasReadShotTableSchema, projectShotTableForAgent } from "./canvasReadShotTable";

const URI_SCHEME_RESULT_ID = /^[a-z][a-z0-9+.-]*:/i;
const trimmedNonEmptyStringSchema = z.string().trim().min(1);
const opaqueResultIdSchema = trimmedNonEmptyStringSchema.refine((id) => !URI_SCHEME_RESULT_ID.test(id), {
  error: "Result identity must be opaque",
});

/** 文本节点正文给 Agent 的上限（字符）。 */
export const MAX_CANVAS_TEXT_NODE_CHARACTERS = 4_000;

export function projectCanvasBody(body: string) {
  return body.length > MAX_CANVAS_TEXT_NODE_CHARACTERS
    ? { text: `${body.slice(0, MAX_CANVAS_TEXT_NODE_CHARACTERS - 1)}…`, textTruncated: true as const }
    : { text: body };
}

const canvasReadPositionSchema = z
  .strictObject({
    x: z.number(),
    y: z.number(),
  });

function isNonnegativeSafeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

const nonnegativeSafeIntegerSchema = z
  .number()
  .refine(isNonnegativeSafeInteger, { error: "Sequence number must be a nonnegative safe integer" });

/** Shared persisted-domain vocabulary; canvas read and write boundaries consume this same list. */
export const CANVAS_NODE_KINDS = Object.freeze([
  "shot_table", "text", "character", "scene", "image", "keyframe", "video", "audio", "clip", "shot", "output", "panorama",
  "director", "whiteboard", "model3d", "asset", "agent-artifact",
] as const);
export const CANVAS_EDGE_MODES = Object.freeze([
  "reference", "first_frame", "last_frame", "style_ref", "character_ref", "composition_ref",
] as const);

const canvasReadNodeSchema = z
  .strictObject({
    id: trimmedNonEmptyStringSchema,
    kind: trimmedNonEmptyStringSchema,
    title: z.string(),
    prompt: z.string(),
    status: generationNodeStatusSchema,
    position: canvasReadPositionSchema,
    /**
     * 分镜镜头的名字（「镜 03」/「<分镜名> · 镜 03」，owner = canvas/storyboardShotLabel）。
     * 全局镜号（画布 shotIndex）只是内部排序键，读面一律不输出：没挂在分镜上的节点没有镜号，只有节点名。
     */
    shotLabel: z.string().min(1).optional(),
    shotRole: z.enum(["first_frame", "video", "image"]).optional(),
    shotOwnerNodeIds: z.array(trimmedNonEmptyStringSchema).optional(),
    /** 文本节点的正文（纯文本，和下游拼进提示词的是同一份）；超长截断并带 textTruncated。 */
    text: z.string().optional(),
    textTruncated: z.literal(true).optional(),
    /** 分镜表节点的行 / 列 / 勾选（有上限，见 `canvasReadShotTable.ts`）。只有 kind=shot_table 且表读得出来时才有。 */
    shotTable: canvasReadShotTableSchema.optional(),
    hasResult: z.boolean(),
    /** 他正开着「改一块」、已经在这张图上框好的那一块（会话里的草稿，不存盘）。 */
    boxedArea: boxedAreaSchema.optional(),
    currentResultId: opaqueResultIdSchema.optional(),
    resultIds: z.array(opaqueResultIdSchema).optional(),
    taskRef: taskReferenceSchema.optional(),
    operationId: trimmedNonEmptyStringSchema.optional(),
    shotId: trimmedNonEmptyStringSchema.optional(),
    /**
     * 这个节点挂着的模型身份（只有标识，不含参数——参数按需去 `nomi_read{target:"model"}` 查，
     * 那是分级披露的详情那一档；整张画布每个节点都拖着一份参数表会把回合上下文撑爆）。
     *
     * 修复前这份投影**一个模型字段都不返回**：写路径又不校验模型键，于是外部宿主写错一个
     * modelKey，既拦不住也读不回来——错误完全不可观测。
     */
    /**
     * 3D-BOX 节点：补丁要用的修订号与名字，或手建舞台标志。完整计划在每次 `stage_scene` / `stage_cast` / `stage_camera` 的结果里，
     * 这里只放一行能装下的东西——整张画布共用一份摘要预算，不让一个预演挤掉别的节点。
     */
    director: z
      .strictObject({
        manualStage: z.literal(true).optional(),
        revision: trimmedNonEmptyStringSchema.optional(),
        shots: z.array(z.string()).max(64).optional(),
        actors: z.array(z.string()).max(64).optional(),
        setPieces: z.array(z.string()).max(64).optional(),
        issueCount: z.int().nonnegative().optional(),
        handAdjusted: z.literal(true).optional(),
        preview: z.enum(DIRECTOR_PREVIEW_STATUSES).optional(),
        previewTargetNodeId: trimmedNonEmptyStringSchema.optional(),
        /** 预演就绪后在项目素材库里的 id（`add_shots` 的 references 收它）。 */
        previewAssetId: trimmedNonEmptyStringSchema.optional(),
      })
      .optional(),
    model: trimmedNonEmptyStringSchema.optional(),
    variantId: trimmedNonEmptyStringSchema.optional(),
    /** 没人给这张卡点过档：`variantId` 是发出去时会用的默认档，卡上没存它。 */
    variantByDefault: z.literal(true).optional(),
    modeId: trimmedNonEmptyStringSchema.optional(),
  });

const canvasReadEdgeSchema = z
  .strictObject({
    id: trimmedNonEmptyStringSchema,
    source: trimmedNonEmptyStringSchema,
    target: trimmedNonEmptyStringSchema,
    mode: z.string(),
    order: nonnegativeSafeIntegerSchema.optional(),
  });

const canvasReadGroupSchema = z
  .strictObject({
    id: trimmedNonEmptyStringSchema,
    name: z.string(),
    nodeIds: z.array(trimmedNonEmptyStringSchema),
    collapsed: z.boolean(),
  });

function duplicateIndexes(values: readonly string[]): number[] {
  const seen = new Set<string>();
  const duplicates: number[] = [];
  values.forEach((value, index) => {
    if (seen.has(value)) duplicates.push(index);
    seen.add(value);
  });
  return duplicates;
}

export const canvasReadSemanticInputSchema = z.strictObject({});

export const canvasReadResultSchema = z
  .strictObject({
    nodes: z.array(canvasReadNodeSchema),
    edges: z.array(canvasReadEdgeSchema),
    groups: z.array(canvasReadGroupSchema),
    selectedNodeIds: z.array(trimmedNonEmptyStringSchema),
    truncated: z.boolean().optional(),
  })
  .superRefine((result, context) => {
    for (const index of duplicateIndexes(result.nodes.map((node) => node.id))) {
      context.addIssue({ code: "custom", message: "Node ID must be unique", path: ["nodes", index, "id"] });
    }
    for (const index of duplicateIndexes(result.edges.map((edge) => edge.id))) {
      context.addIssue({ code: "custom", message: "Edge ID must be unique", path: ["edges", index, "id"] });
    }
    for (const index of duplicateIndexes(result.groups.map((group) => group.id))) {
      context.addIssue({ code: "custom", message: "Group ID must be unique", path: ["groups", index, "id"] });
    }

    const nodeIds = new Set(result.nodes.map((node) => node.id));
    result.edges.forEach((edge, edgeIndex) => {
      for (const field of ["source", "target"] as const) {
        if (!nodeIds.has(edge[field])) {
          context.addIssue({
            code: "custom",
            message: `Edge ${field} must reference a node`,
            path: ["edges", edgeIndex, field],
          });
        }
      }
    });
    result.groups.forEach((group, groupIndex) => {
      for (const nodeIndex of duplicateIndexes(group.nodeIds)) {
        context.addIssue({
          code: "custom",
          message: "Group node IDs must be unique",
          path: ["groups", groupIndex, "nodeIds", nodeIndex],
        });
      }
      group.nodeIds.forEach((nodeId, nodeIndex) => {
        if (!nodeIds.has(nodeId)) {
          context.addIssue({
            code: "custom",
            message: "Group node ID must reference a node",
            path: ["groups", groupIndex, "nodeIds", nodeIndex],
          });
        }
      });
    });
    for (const index of duplicateIndexes(result.selectedNodeIds)) {
      context.addIssue({
        code: "custom",
        message: "Selected node IDs must be unique",
        path: ["selectedNodeIds", index],
      });
    }
    result.selectedNodeIds.forEach((nodeId, index) => {
      if (!nodeIds.has(nodeId)) {
        context.addIssue({
          code: "custom",
          message: "Selected node ID must reference a node",
          path: ["selectedNodeIds", index],
        });
      }
    });
    result.nodes.forEach((node, nodeIndex) => {
      for (const ownerIndex of duplicateIndexes(node.shotOwnerNodeIds ?? [])) {
        context.addIssue({ code: "custom", message: "Shot owner IDs must be unique", path: ["nodes", nodeIndex, "shotOwnerNodeIds", ownerIndex] });
      }
      node.shotOwnerNodeIds?.forEach((ownerId, ownerIndex) => {
        if (!nodeIds.has(ownerId)) context.addIssue({ code: "custom", message: "Shot owner must reference a node", path: ["nodes", nodeIndex, "shotOwnerNodeIds", ownerIndex] });
      });
      for (const resultIndex of duplicateIndexes(node.resultIds ?? [])) {
        context.addIssue({
          code: "custom",
          message: "Result IDs must be unique",
          path: ["nodes", nodeIndex, "resultIds", resultIndex],
        });
      }
    });
  });

export type CanvasReadInput = z.infer<typeof canvasReadSemanticInputSchema>;
export type CanvasReadResult = z.infer<typeof canvasReadResultSchema>;
type CanvasReadNode = CanvasReadResult["nodes"][number];
type CanvasReadEdge = CanvasReadResult["edges"][number];
type CanvasReadGroup = CanvasReadResult["groups"][number];
type UnknownRecord = Record<string, unknown>;

function asRecord(value: unknown): UnknownRecord | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as UnknownRecord) : undefined;
}

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value.trim();
  return normalized || undefined;
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function resultId(value: unknown): string | undefined {
  const id = nonEmptyString(asRecord(value)?.id);
  return id && !URI_SCHEME_RESULT_ID.test(id) ? id : undefined;
}

function stableResultIds(node: UnknownRecord): string[] {
  const values = [node.result, ...(Array.isArray(node.history) ? node.history : [])];
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const value of values) {
    const id = resultId(value);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

/**
 * 节点 meta 里的模型身份。读的键与解析器读的是**同一组**（`plannedNodeMeta.buildPlannedNodeMeta`
 * 写的那四件 + 变体/模式）——读写不许各认一套键，否则「读得回来」只是看起来读得回来。
 * 方式和档位存在 `meta.archetype` 里；这里以前读平铺的 `meta.modeId` / `meta.variantId`，那两个键没有任何地方写，
 * 所以助手读画布从来不知道一镜用的是哪一档（2026-12-26）。
 */
function projectNodeModel(meta: UnknownRecord | undefined) {
  const modelKey = nonEmptyString(meta?.modelKey) ?? nonEmptyString(meta?.modelAlias);
  if (!modelKey) return undefined;
  const vendor = nonEmptyString(meta?.modelVendor) ?? nonEmptyString(meta?.vendor);
  const { modeId, variantId } = archetypeChoiceInMeta(meta);
  const address = currentModelAddress({ modelKey, vendorKey: vendor ?? "" }, modeId);
  // 卡上没存档 = 用默认那一档；回答「这镜用什么档」问发送时问的同一个主人。
  const byDefault = variantId ? undefined : defaultVariantId(meta, address.modelKey, address.vendorKey);
  return {
    model: modelHandleOf({ modelId: address.modelKey, vendor: address.vendorKey || null }),
    ...(variantId ? { variantId } : {}),
    ...(byDefault ? { variantId: byDefault, variantByDefault: true as const } : {}),
    ...(modeId ? { modeId } : {}),
  };
}

function defaultVariantId(meta: UnknownRecord | undefined, modelKey: string, vendorKey: string): string | undefined {
  const storedId = archetypeChoiceInMeta(meta).id;
  const variant = variantRecordedInMeta(meta, modelKey);
  const archetype = resolveModelArchetype(
    { modelKey, vendorKey, meta: storedId ? { archetypeId: storedId } : undefined },
    { variant },
  );
  return archetype ? resolveArchetypeVariant(archetype, variant(archetype))?.id : undefined;
}

function namesOf(value: unknown, key: "id"): string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const name = nonEmptyString(asRecord(item)?.[key]);
    return name ? [name] : [];
  }).slice(0, 64);
}

/**
 * 3D-BOX 节点摘要。读的键与写的键同一组（导演节点 meta 的 `directorPlan` / `directorPreview`，
 * 写者是 `director.write` 的渲染端执行体）。无 `directorPlan` 的手建 / 旧版导演节点显式标 `manualStage: true`。
 */
function projectDirectorBox(meta: UnknownRecord | undefined, handAdjusted: boolean): CanvasReadNode["director"] {
  const planMeta = asRecord(meta?.directorPlan);
  const revision = nonEmptyString(planMeta?.revision);
  const plan = asRecord(planMeta?.plan);
  if (!revision || !plan) return { manualStage: true };
  const preview = asRecord(meta?.directorPreview);
  const status = preview?.status;
  const target = nonEmptyString(preview?.targetNodeId);
  const assetId = status === "ready" ? nonEmptyString(preview?.assetId) : undefined;
  const issueCount = finiteNumber(planMeta?.issueCount);
  const hasHandAdjustments = handAdjusted || planMeta?.handAdjusted === true;
  return {
    revision,
    shots: namesOf(plan.shots, "id"),
    actors: namesOf(plan.actors, "id"),
    setPieces: namesOf(asRecord(plan.scene)?.setPieces, "id"),
    issueCount: issueCount !== undefined && issueCount >= 0 ? Math.floor(issueCount) : 0,
    ...(hasHandAdjustments ? { handAdjusted: true as const } : {}),
    preview: status === "rendering" || status === "ready" || status === "failed" ? status : "none",
    ...(target ? { previewTargetNodeId: target } : {}),
    ...(assetId ? { previewAssetId: assetId } : {}),
  };
}

function projectNode(value: unknown, seen: Set<string>, handAdjustedIds: ReadonlySet<string>, canvas: readonly RemadeNodeFacts[]): CanvasReadNode | undefined {
  const node = asRecord(value);
  const id = nonEmptyString(node?.id);
  const kind = nonEmptyString(node?.kind);
  if (!node || !id || !kind || seen.has(id)) return undefined;
  if (!CANVAS_NODE_KINDS.includes(kind as typeof CANVAS_NODE_KINDS[number])) {
    throw Object.assign(new Error("Canvas snapshot contains an unknown node kind"), { code: "unknown_node_kind" });
  }
  seen.add(id);

  const rawPosition = asRecord(node.position);
  const position = {
    x: finiteNumber(rawPosition?.x) ?? 0,
    y: finiteNumber(rawPosition?.y) ?? 0,
  };
  const rawStatus = nonEmptyString(node.status);
  const status = parseGenerationNodeStatus(rawStatus) ?? "idle";
  const currentResultId = resultId(node.result);
  const resultIds = stableResultIds(node);
  const prompt = typeof node.prompt === "string" ? node.prompt : "";
  const meta = asRecord(node.meta);
  const runId = nonEmptyString(meta?.productionRunId);
  const shotId = nonEmptyString(meta?.productionShotId);
  const model = projectNodeModel(meta);
  const body = kind === "text" ? textNodeBody(node as Parameters<typeof textNodeBody>[0]) : "";
  const director = kind === "director" ? projectDirectorBox(meta, handAdjustedIds.has(id)) : undefined;
  const shotTable = kind === "shot_table" ? projectShotTableForAgent(node.meta, id, canvas) : undefined;
  const boxedArea = boxedAreaSchema.safeParse(node.boxedArea);

  return {
    id,
    kind,
    title: typeof node.title === "string" ? node.title : "",
    prompt: prompt.length > 8_192 ? `${prompt.slice(0, 8_191)}…` : prompt,
    status,
    position,
    ...(body ? projectCanvasBody(body) : {}),
    hasResult: asRecord(node.result) !== undefined,
    ...(boxedArea.success ? { boxedArea: boxedArea.data } : {}),
    ...(currentResultId ? { currentResultId } : {}),
    ...(resultIds.length ? { resultIds } : {}),
    ...(runId ? { taskRef: { domain: 'generation' as const, jobId: runId }, operationId: runId } : {}),
    ...(shotId ? { shotId } : {}),
    ...model,
    ...(director ? { director } : {}),
    ...(shotTable ? { shotTable } : {}),
  };
}

function projectEdges(values: unknown, survivingNodeIds: ReadonlySet<string>): CanvasReadEdge[] {
  if (!Array.isArray(values)) return [];
  const seen = new Set<string>();
  const edges: CanvasReadEdge[] = [];
  for (const value of values) {
    const edge = asRecord(value);
    const id = nonEmptyString(edge?.id);
    const source = nonEmptyString(edge?.source);
    const target = nonEmptyString(edge?.target);
    if (!edge || !id || !source || !target || seen.has(id)) continue;
    if (edge.mode !== undefined && !CANVAS_EDGE_MODES.includes(edge.mode as typeof CANVAS_EDGE_MODES[number])) {
      throw Object.assign(new Error("Canvas snapshot contains an unknown edge mode"), { code: "invalid_edge_mode" });
    }
    if (!survivingNodeIds.has(source) || !survivingNodeIds.has(target)) continue;
    seen.add(id);
    const order = edge.order;
    edges.push({
      id,
      source,
      target,
      mode: nonEmptyString(edge.mode) ?? "reference",
      ...(isNonnegativeSafeInteger(order) ? { order } : {}),
    });
  }
  return edges;
}

function survivingReferences(values: unknown, survivingNodeIds: ReadonlySet<string>): string[] {
  if (!Array.isArray(values)) return [];
  const seen = new Set<string>();
  const references: string[] = [];
  for (const value of values) {
    const id = nonEmptyString(value);
    if (!id || !survivingNodeIds.has(id) || seen.has(id)) continue;
    seen.add(id);
    references.push(id);
  }
  return references;
}

function projectGroups(values: unknown, survivingNodeIds: ReadonlySet<string>): CanvasReadGroup[] {
  if (!Array.isArray(values)) return [];
  const seen = new Set<string>();
  const groups: CanvasReadGroup[] = [];
  for (const value of values) {
    const group = asRecord(value);
    const id = nonEmptyString(group?.id);
    if (!group || !id || seen.has(id)) continue;
    seen.add(id);
    groups.push({
      id,
      name: typeof group.name === "string" ? group.name : "",
      nodeIds: survivingReferences(group.nodeIds, survivingNodeIds),
      collapsed: group.collapsed === true,
    });
  }
  return groups;
}

export function projectCanvasRead(source: unknown): CanvasReadResult {
  const canvas = asRecord(source);
  const truncated = Array.isArray(canvas?.nodes) && canvas.nodes.some((value) => {
    const node = asRecord(value);
    return typeof node?.prompt === "string" && node.prompt.length > 8_192;
  });
  const handAdjustedIds = new Set(
    Array.isArray(canvas?.directorHandAdjustedIds)
      ? canvas.directorHandAdjustedIds.flatMap((entry) => {
          const id = nonEmptyString(entry);
          return id ? [id] : [];
        })
      : [],
  );
  const identityInputs: Array<Parameters<typeof resolveShotIdentities>[0][number]> = [];
  const seenNodeIds = new Set<string>();
  const rawNodes = Array.isArray(canvas?.nodes) ? canvas.nodes as unknown[] : [];
  const facts = rawNodes.flatMap((value) => (nonEmptyString(asRecord(value)?.id) ? [value as RemadeNodeFacts] : []));
  const nodes = rawNodes.flatMap((value): CanvasReadNode[] => {
    const node = projectNode(value, seenNodeIds, handAdjustedIds, facts);
    if (!node) return [];
    const raw = asRecord(value)!;
    identityInputs.push({
      id: node.id, kind: node.kind, position: node.position,
      ...(typeof raw.categoryId === "string" ? { categoryId: raw.categoryId } : {}),
      ...(typeof raw.shotIndex === "number" ? { shotIndex: raw.shotIndex } : {}),
      meta: asRecord(raw.meta),
    });
    return [node];
  });
  const survivingNodeIds = new Set(nodes.map((node) => node.id));
  const edges = projectEdges(canvas?.edges, survivingNodeIds);
  const identities = resolveShotIdentities(identityInputs, edges);
  // 读面随画布一起带来的分镜编号源（渲染层 readCanvasReadSource）；没有 = 旧读面 / 外部图，照旧只有全局号。
  const storyboards = storyboardLabelSourceSchema.safeParse(canvas?.storyboards);
  const labelSource = storyboards.success ? storyboards.data : [];
  const metaById = new Map(identityInputs.map((input) => [input.id, input.meta]));

  return canvasReadResultSchema.parse({
    nodes: nodes.map((node) => {
      const identity = identities.get(node.id);
      const label = resolveStoryboardShotLabel({ meta: metaById.get(node.id) }, labelSource);
      // 内部排序键 shotIndex 不出读面：分镜镜头只有分镜号（shotLabel），其余节点没有镜号。
      const { shotIndex: _internalOrder, ...rest } = identity ?? {};
      return label ? { ...node, ...rest, shotLabel: formatStoryboardShotLabelForAgent(label) } : { ...node, ...rest };
    }),
    edges,
    groups: projectGroups(canvas?.groups, survivingNodeIds),
    selectedNodeIds: survivingReferences(canvas?.selectedNodeIds, survivingNodeIds),
    ...(truncated ? { truncated: true } : {}),
  });
}

export const CANVAS_READ_CAPABILITY = {
  id: "canvas.read",
  version: 1,
  aliases: {
    pi: "look_at_canvas",
    mcp: "nomi_canvas_read",
    method: "nomi_canvas_read",
  },
  inputSchema: canvasReadSemanticInputSchema,
  outputSchema: canvasReadResultSchema,
  effect: "read",
  effectClass: "reversible_local",
  execution: {
    port: "canvas",
    availability: "main_or_renderer",
  },
  exposure: "mcp_safe",
  requiredScope: "canvas:read",
  targetKind: "project",
} as const satisfies CapabilityContract<CanvasReadInput, CanvasReadResult>;
