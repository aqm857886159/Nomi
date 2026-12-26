import { z } from "zod";
import { docToPlainText, tiptapDocFromPlainText } from '../canvas/textNodeBody'
import { checkSeenWrite, stamp, type EditReader, type Target } from './seenWrite'

import type { PreconditionSet, TargetRef } from "../capabilityTargeting";
import { synchronousSha256 } from "../synchronousSha256";
import type { CanvasWriteInput } from "./canvasWrite";
import { CANVAS_WRITE_MAX_PROMPT_CHARS, isNodeTargetedWriteOperation, type NodeTargetedWriteOperation } from "./canvasWrite";

const canonicalIdSchema = z.string().trim().min(1).max(512);
const optionalCanonicalIdSchema = canonicalIdSchema.nullable();

const canvasWriteModelEvidenceSchema = z
  .object({
    modelKey: optionalCanonicalIdSchema,
    vendorKey: optionalCanonicalIdSchema,
    archetypeId: optionalCanonicalIdSchema,
    modeId: optionalCanonicalIdSchema,
    variantId: optionalCanonicalIdSchema,
  })
  .strict();

const canvasWriteResultPointerEvidenceSchema = z
  .object({
    id: canonicalIdSchema,
    type: canonicalIdSchema,
    taskId: canonicalIdSchema.optional(),
    assetId: canonicalIdSchema.optional(),
    assetRefId: canonicalIdSchema.optional(),
  })
  .strict();

const groups = z.array(z.object({
  id: canonicalIdSchema,
  categoryId: canonicalIdSchema,
  nodeIds: z.array(canonicalIdSchema).max(20_000),
}).strict()).max(16);

export const canvasWriteRawEvidenceSchema = z
  .object({
    node: z
      .object({
        id: canonicalIdSchema,
        kind: z.string().trim().min(1).max(128),
        title: z.string().max(4_096),
        prompt: z.string().max(CANVAS_WRITE_MAX_PROMPT_CHARS),
        /** 文本节点正文的指纹（只有文本节点带）：取证之后用户又改了正文，这次写就是过期的。 */
        bodyHash: z.string().max(128).optional(),
        // Private capture, never a model argument. Only the hash is part of the approval.
        bodyText: z.string().optional(),
        categoryId: optionalCanonicalIdSchema,
        groupId: optionalCanonicalIdSchema,
        model: canvasWriteModelEvidenceSchema,
        currentResult: canvasWriteResultPointerEvidenceSchema.nullable(),
      })
      .strict(),
    groups,
  })
  .strict();

export type CanvasWriteRawEvidence = z.infer<typeof canvasWriteRawEvidenceSchema>;

export function checkCanvasBody(input: Extract<CanvasWriteInput, { operation: 'set_node_text' }>, body: { id: string; text: string }, reader: EditReader) {
  const { id, text } = body
  const target: Target = ['canvas', id]
  const append = input.mode === 'append' && text.length > 0
  const added = docToPlainText(tiptapDocFromPlainText(input.text))
  const after = append ? [text, added].filter(Boolean).join('\n') : added
  return checkSeenWrite(reader.origin, reader.capture([target]), [{
    target, field: 'body', stamp: stamp(text || undefined), effect: !text ? 'create' : append ? 'append' : 'replace',
    next: stamp(after || undefined), result: 'exact',
  }])
}

const canvasWritePositionEvidenceSchema = z.object({ x: z.number().finite(), y: z.number().finite() }).strict();
const canvasWriteBatchNodeEvidenceSchema = canvasWriteRawEvidenceSchema.shape.node
  .omit({ bodyHash: true, bodyText: true })
  .extend({ position: canvasWritePositionEvidenceSchema });
const canvasWriteBatchEdgeEvidenceSchema = z
  .object({
    id: canonicalIdSchema,
    source: canonicalIdSchema,
    target: canonicalIdSchema,
    mode: z.string().trim().min(1).max(128),
    order: z.number().int().nonnegative().optional(),
  })
  .strict();
export const canvasWriteBatchRawEvidenceSchema = z
  .object({
    nodes: z.array(canvasWriteBatchNodeEvidenceSchema).max(20_000),
    edges: z.array(canvasWriteBatchEdgeEvidenceSchema).max(40_000),
    groups,
    storyboard: z.object({
      documentId: canonicalIdSchema,
      storyboardId: canonicalIdSchema.nullable(),
      contentHash: canonicalIdSchema,
    }).strict().optional(),
    resolvedReferences: z.array(z.object({ requestedId: canonicalIdSchema, nodeId: canonicalIdSchema }).strict()).max(96),
  })
  .strict();
export type CanvasWriteBatchRawEvidence = z.infer<typeof canvasWriteBatchRawEvidenceSchema>;

type CanvasWriteAdmission = Readonly<{
  target: Extract<TargetRef, { kind: "canvas" }>;
  preconditions: PreconditionSet;
}>;

type CanvasWriteEvidenceErrorCode = "capability_input_invalid" | "capability_target_stale";

export class CanvasWriteEvidenceError extends Error {
  constructor(readonly code: CanvasWriteEvidenceErrorCode) {
    super(code);
    this.name = "CanvasWriteEvidenceError";
  }
}

function stableJson(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number" && Number.isFinite(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>)
      .filter(([, child]) => child !== undefined)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, child]) => `${JSON.stringify(key)}:${stableJson(child)}`)
      .join(",")}}`;
  }
  throw new CanvasWriteEvidenceError("capability_input_invalid");
}

export function canvasWriteEvidenceHash(domain: "node" | "result" | "membership" | "canvas" | "storyboard" | "storyboard-target", value: unknown): string {
  const text = `nomi-canvas-write:${domain}:v1\0${stableJson(value)}`;
  return `sha256-${synchronousSha256(text)}`;
}

function stale(): never {
  throw new CanvasWriteEvidenceError("capability_target_stale");
}

function assertUnique(values: readonly string[]): void {
  if (new Set(values).size !== values.length) stale();
}

/**
 * Every canvas.write operation that names existing nodes must bind those ids
 * into the captured snapshot.  Keeping this mapping in one helper prevents a
 * newly added operation from silently receiving an empty target (the old
 * failure mode for storyboard/staging/camera tools).
 */
export function requestedReferenceIds(
  input: Exclude<CanvasWriteInput, { operation: NodeTargetedWriteOperation }>,
): string[] {
  switch (input.operation) {
    case "tidy_canvas":
    case "propose_storyboard_plan":
    case "patch_shots":
      return [];
    case "create_staging_reference":
    case "create_camera_move":
      return input.shotClientId ? [input.shotClientId] : [];
    case "connect_canvas_edges":
    case "create_canvas_nodes":
      return (input.edges ?? []).flatMap((edge) => [edge.sourceClientId, edge.targetClientId]);
  }
}

function frozenEntry<T extends object>(value: T) {
  return Object.freeze([Object.freeze(value)]);
}

export function buildCanvasWriteAdmission(value: unknown): CanvasWriteAdmission {
  const parsed = canvasWriteRawEvidenceSchema.safeParse(value);
  if (!parsed.success) throw new CanvasWriteEvidenceError("capability_input_invalid");
  const evidence = parsed.data;
  assertUnique(evidence.groups.map((group) => group.id));
  for (const group of evidence.groups) assertUnique(group.nodeIds);

  const containingGroups = evidence.groups.filter((group) => group.nodeIds.includes(evidence.node.id));
  const group = containingGroups[0];
  if (containingGroups.length > 1 || (group?.id ?? null) !== evidence.node.groupId) stale();
  if (group && evidence.node.categoryId !== null && evidence.node.categoryId !== group.categoryId) stale();

  const effectiveCategoryId = group?.categoryId ?? evidence.node.categoryId;
  const membership = Object.freeze({
    nodeId: evidence.node.id,
    groupId: group?.id ?? null,
    categoryId: effectiveCategoryId,
  });
  const nodeContentHash = canvasWriteEvidenceHash("node", {
    id: evidence.node.id,
    kind: evidence.node.kind,
    title: evidence.node.title,
    prompt: evidence.node.prompt,
    ...(evidence.node.bodyHash ? { bodyHash: evidence.node.bodyHash } : {}),
    model: evidence.node.model,
    currentResult: evidence.node.currentResult,
    membership,
  });

  const target = Object.freeze({
    kind: "canvas" as const,
    nodeIds: Object.freeze([evidence.node.id]),
    ...(group ? { groupIds: Object.freeze([group.id]) } : {}),
  });
  const result = evidence.node.currentResult;
  const preconditions: PreconditionSet = Object.freeze({
    nodes: frozenEntry({ nodeId: evidence.node.id, contentHash: nodeContentHash }),
    ...(group ? {
      groups: frozenEntry({
        groupId: group.id,
        membershipHash: canvasWriteEvidenceHash("membership", membership),
      }),
    } : {}),
    ...(result ? {
      results: frozenEntry({
        nodeId: evidence.node.id,
        resultId: result.id,
        pointerHash: canvasWriteEvidenceHash("result", result),
      }),
    } : {}),
  });
  return Object.freeze({ target, preconditions });
}

/** 批量证据的结构核验 + 关系哈希：画布写的批量分支与 `director.write` 共用这一份（不抄第二份）。 */
function verifiedBatchEvidence(value: unknown): Readonly<{ evidence: CanvasWriteBatchRawEvidence; resolved: Map<string, string>; relationHash: string }> {
  const parsed = canvasWriteBatchRawEvidenceSchema.safeParse(value);
  if (!parsed.success) throw new CanvasWriteEvidenceError("capability_input_invalid");
  const evidence = parsed.data;
  assertUnique(evidence.nodes.map((node) => node.id));
  assertUnique(evidence.edges.map((edge) => edge.id));
  assertUnique(evidence.groups.map((group) => group.id));
  const nodeIds = new Set(evidence.nodes.map((node) => node.id));
  for (const edge of evidence.edges) {
    if (!nodeIds.has(edge.source) || !nodeIds.has(edge.target)) stale();
  }
  for (const group of evidence.groups) {
    assertUnique(group.nodeIds);
    if (group.nodeIds.some((nodeId) => !nodeIds.has(nodeId))) stale();
  }
  assertUnique(evidence.resolvedReferences.map((reference) => reference.requestedId));
  const resolved = new Map(evidence.resolvedReferences.map((reference) => [reference.requestedId, reference.nodeId]));
  if (evidence.resolvedReferences.some((reference) => !nodeIds.has(reference.nodeId))) stale();
  return { evidence, resolved, relationHash: canvasWriteEvidenceHash("canvas", evidence) };
}

function canvasBatch(targetNodeIds: string[], relationHash: string): CanvasWriteAdmission {
  const target = Object.freeze({ kind: "canvas" as const, nodeIds: Object.freeze(targetNodeIds) });
  const preconditions = Object.freeze({ edges: frozenEntry({ relationHash }) });
  return Object.freeze({ target, preconditions });
}

function buildBatchCanvasWriteAdmission(
  value: unknown,
  input: Exclude<CanvasWriteInput, { operation: NodeTargetedWriteOperation }>,
): CanvasWriteAdmission {
  const { evidence, resolved, relationHash } = verifiedBatchEvidence(value);
  if (input.operation === "tidy_canvas" && input.categoryId) {
    if (!evidence.groups.every((group) => group.categoryId.trim())) stale();
  }
  const inputReferenceIds = requestedReferenceIds(input);
  const targetNodeIds =
    input.operation === "tidy_canvas"
      ? evidence.nodes
          .filter((node) => (node.categoryId ?? "shots") === (input.categoryId ?? "shots"))
          .map((node) => node.id)
      : Array.from(new Set(inputReferenceIds.map((id) => resolved.get(id)).filter((id): id is string => Boolean(id))));
  return canvasBatch(targetNodeIds, relationHash);
}

export function buildCanvasWriteAdmissionForOperation(value: unknown, input: CanvasWriteInput): CanvasWriteAdmission {
  return isNodeTargetedWriteOperation(input.operation)
    ? buildCanvasWriteAdmission(value)
    : buildBatchCanvasWriteAdmission(value, input as Exclude<CanvasWriteInput, { operation: NodeTargetedWriteOperation }>);
}

function verifyAdmission(admission: CanvasWriteAdmission, expected: { target: unknown; preconditions: unknown }) {
  if (stableJson(admission.target) !== stableJson(expected.target) ||
      stableJson(admission.preconditions) !== stableJson(expected.preconditions)) stale();
  return admission;
}

export function assertCanvasWriteAdmissionMatches(
  value: unknown,
  expected: Readonly<{ target: unknown; preconditions: unknown }>,
  input?: CanvasWriteInput,
): CanvasWriteAdmission {
  const admission = input ? buildCanvasWriteAdmissionForOperation(value, input) : buildCanvasWriteAdmission(value);
  return verifyAdmission(admission, expected);
}

/**
 * `director.write` 的准入：它点名的那一个节点（目标镜头或要改的 3D-BOX 节点）必须在快照里；
 * 前置条件 = 整张画布的关系哈希（与画布写批量分支同一份）。修订号的比对在渲染端执行时做（计划正文住节点 meta）。
 */
export function buildDirectorWriteAdmission(value: unknown, referenceIds: readonly string[]): CanvasWriteAdmission {
  const { resolved, relationHash } = verifiedBatchEvidence(value);
  const targetNodeIds = Array.from(new Set(referenceIds.map((id) => resolved.get(id))));
  if (targetNodeIds.some((id) => !id)) stale();
  return canvasBatch(targetNodeIds as string[], relationHash);
}

export function assertDirectorWriteAdmissionMatches(
  value: unknown,
  expected: Readonly<{ target: unknown; preconditions: unknown }>,
  referenceIds: readonly string[],
): CanvasWriteAdmission {
  const admission = buildDirectorWriteAdmission(value, referenceIds);
  return verifyAdmission(admission, expected);
}
