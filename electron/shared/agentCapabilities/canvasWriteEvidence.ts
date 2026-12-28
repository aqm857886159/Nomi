import { z } from "zod";
import { docToPlainText, tiptapDocFromPlainText } from '../canvas/textNodeBody'
import { checkSeenWrite, stamp, type EditReader, type Target } from './seenWrite'

import type { PreconditionSet, TargetRef } from "../capabilityTargeting";
import { synchronousSha256 } from "../synchronousSha256";
import type { CanvasWriteInput } from "./canvasWrite";
import { CANVAS_WRITE_MAX_PROMPT_CHARS, isNodeTargetedWriteOperation, type NodeTargetedWriteOperation } from "./canvasWrite";
import type { DirectorWriteInput } from "./directorWrite";

const canonicalIdSchema = z.string().trim().min(1).max(512);
const optionalCanonicalIdSchema = canonicalIdSchema.nullable();

export const canvasAmbiguousCandidateSchema = z
  .object({
    id: canonicalIdSchema,
    title: z.string().max(4_096),
  })
  .strict();
export type CanvasAmbiguousCandidate = z.infer<typeof canvasAmbiguousCandidateSchema>;

export const canvasAmbiguousReferenceSchema = z
  .object({
    requestedId: canonicalIdSchema,
    candidates: z.array(canvasAmbiguousCandidateSchema).min(2).max(96),
  })
  .strict();
export type CanvasAmbiguousReference = z.infer<typeof canvasAmbiguousReferenceSchema>;

export const canvasWriteAmbiguousRawEvidenceSchema = z
  .object({
    ambiguousReferences: z.array(canvasAmbiguousReferenceSchema).min(1).max(96),
  })
  .strict();
export type CanvasWriteAmbiguousRawEvidence = z.infer<typeof canvasWriteAmbiguousRawEvidenceSchema>;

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
    ambiguousReferences: z.array(canvasAmbiguousReferenceSchema).max(96).optional(),
    activeCategoryId: canonicalIdSchema.optional(),
  })
  .strict();
export type CanvasWriteBatchRawEvidence = z.infer<typeof canvasWriteBatchRawEvidenceSchema>;

/** 整理画布的分类唯一裁决口：显式传入 > 取证时的当前分类 > 默认 shots。 */
export function resolveTidyCanvasCategoryId(
  input: Pick<Extract<CanvasWriteInput, { operation: "tidy_canvas" }>, "categoryId">,
  evidence?: Pick<CanvasWriteBatchRawEvidence, "activeCategoryId">,
): string {
  const explicit = typeof input.categoryId === "string" ? input.categoryId.trim() : "";
  if (explicit) return explicit;
  const captured = typeof evidence?.activeCategoryId === "string" ? evidence.activeCategoryId.trim() : "";
  return captured || "shots";
}

/** 从已确认的前置条件里读回锁定的整理分类，供执行器与回执复用同一份分类。 */
export function extractConfirmedTidyCategoryId(preconditions: unknown): string | null {
  if (!preconditions || typeof preconditions !== "object") return null;
  const category = (preconditions as { category?: unknown }).category;
  if (!category || typeof category !== "object") return null;
  const categoryId = (category as { categoryId?: unknown }).categoryId;
  return typeof categoryId === "string" && categoryId.trim() ? categoryId.trim() : null;
}

export type CanvasWriteAdmission<TInput = CanvasWriteInput | DirectorWriteInput> = Readonly<{
  target: Extract<TargetRef, { kind: "canvas" }>;
  preconditions: PreconditionSet;
  canonicalInput?: TInput;
}>;

type CanvasWriteEvidenceErrorCode = "capability_input_invalid" | "capability_target_stale";

export class CanvasWriteEvidenceError extends Error {
  constructor(readonly code: CanvasWriteEvidenceErrorCode) {
    super(code);
    this.name = "CanvasWriteEvidenceError";
  }
}

function formatAmbiguousCandidates(candidates: readonly CanvasAmbiguousCandidate[]): string {
  return candidates
    .map((candidate) => (candidate.title.trim() ? `"${candidate.title.trim()}" (id: ${candidate.id})` : candidate.id))
    .join(", ");
}

export class CanvasAmbiguousReferenceError extends Error {
  readonly code = "capability_input_invalid" as const;
  readonly detail: string;
  readonly nextAction: string;
  constructor(readonly references: readonly CanvasAmbiguousReference[]) {
    const descriptions = references.map(
      (reference) =>
        `Reference "${reference.requestedId}" matches ${reference.candidates.length} live canvas cards: ${formatAmbiguousCandidates(reference.candidates)}`,
    );
    const detail = descriptions.join("; ");
    const sampleIds = references[0]?.candidates.slice(0, 3).map((candidate) => candidate.id).join(", ") ?? "";
    super(`${detail}. Nothing was changed.`);
    this.name = "CanvasAmbiguousReferenceError";
    this.detail = detail;
    this.nextAction = sampleIds
      ? `Ask the user which card they mean by name (listing those titles), or call look_at_canvas and retry using the exact real card id (for example: ${sampleIds}).`
      : "Ask the user which card they mean by name, or call look_at_canvas and retry using the exact real card id.";
  }
}

export type CanvasCollidingClientIdCollision = Readonly<{
  clientId: string;
  requestedId: string;
  existingNodeId: string;
}>;

export class CanvasCollidingClientIdError extends Error {
  readonly code = "capability_input_invalid" as const;
  readonly detail: string;
  readonly nextAction: string;
  constructor(readonly collisions: readonly CanvasCollidingClientIdCollision[]) {
    const descriptions = collisions.map(
      (collision) =>
        `Planned node clientId "${collision.clientId}" collides with existing canvas card "${collision.existingNodeId}" referenced by edge endpoint "${collision.requestedId}"`,
    );
    const detail = descriptions.join("; ");
    const uniqueClientIds = Array.from(new Set(collisions.map((collision) => collision.clientId)));
    const quotedClientIds = uniqueClientIds.map((id) => `"${id}"`).join(", ");
    super(`${detail}. Rename planned node clientId ${quotedClientIds} so the edge endpoint is unambiguous. Nothing was changed.`);
    this.name = "CanvasCollidingClientIdError";
    this.detail = detail;
    const example = uniqueClientIds[0] ? ` (for example "new-${uniqueClientIds[0]}")` : "";
    this.nextAction = `Rename planned node clientId ${quotedClientIds} to a fresh plan-local ID${example} and retry create_canvas_nodes.`;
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
      return (input.edges ?? []).flatMap((edge) => [edge.sourceClientId, edge.targetClientId]);
    case "create_canvas_nodes": {
      const localClientIds = new Set(input.nodes.map((node) => node.clientId.trim()).filter(Boolean));
      return (input.edges ?? [])
        .flatMap((edge) => [edge.sourceClientId, edge.targetClientId])
        .filter((id) => !localClientIds.has(id.trim()));
    }
  }
}

function frozenEntry<T extends object>(value: T) {
  return Object.freeze([Object.freeze(value)]);
}

export function buildCanvasWriteAdmission(
  value: unknown,
  input?: Extract<CanvasWriteInput, { operation: NodeTargetedWriteOperation }>,
): CanvasWriteAdmission<Extract<CanvasWriteInput, { operation: NodeTargetedWriteOperation }>> {
  const ambiguous = canvasWriteAmbiguousRawEvidenceSchema.safeParse(value);
  if (ambiguous.success) {
    throw new CanvasAmbiguousReferenceError(ambiguous.data.ambiguousReferences);
  }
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
  const canonicalInput = input
    ? ({ ...input, nodeId: evidence.node.id } as Extract<CanvasWriteInput, { operation: NodeTargetedWriteOperation }>)
    : undefined;
  return Object.freeze({ target, preconditions, ...(canonicalInput ? { canonicalInput } : {}) });
}

/** 批量证据的结构核验 + 关系哈希：画布写的批量分支与 `director.write` 共用这一份（不抄第二份）。 */
function verifiedBatchEvidence(value: unknown): Readonly<{ evidence: CanvasWriteBatchRawEvidence; resolved: Map<string, string>; relationHash: string }> {
  const parsed = canvasWriteBatchRawEvidenceSchema.safeParse(value);
  if (!parsed.success) throw new CanvasWriteEvidenceError("capability_input_invalid");
  const evidence = parsed.data;
  if (evidence.ambiguousReferences && evidence.ambiguousReferences.length > 0) {
    throw new CanvasAmbiguousReferenceError(evidence.ambiguousReferences);
  }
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
  // Exclude resolvedReferences / ambiguousReferences so canonicalizing semanticInput
  // in prepare does not mismatch execute-time verify() when re-capturing with real ids.
  const relationHash = canvasWriteEvidenceHash("canvas", {
    nodes: evidence.nodes,
    edges: evidence.edges,
    groups: evidence.groups,
    ...(evidence.storyboard ? { storyboard: evidence.storyboard } : {}),
  });
  return { evidence, resolved, relationHash };
}

function canvasBatch<TInput>(
  targetNodeIds: string[],
  relationHash: string,
  canonicalInput?: TInput,
  categoryId?: string,
): CanvasWriteAdmission<TInput> {
  const target = Object.freeze({ kind: "canvas" as const, nodeIds: Object.freeze(targetNodeIds) });
  const preconditions: PreconditionSet = Object.freeze({
    edges: frozenEntry({ relationHash }),
    ...(categoryId ? { category: Object.freeze({ categoryId }) } : {}),
  });
  return Object.freeze({ target, preconditions, ...(canonicalInput ? { canonicalInput } : {}) });
}

function canonicalizeBatchCanvasWriteInput(
  input: Exclude<CanvasWriteInput, { operation: NodeTargetedWriteOperation }>,
  resolved: ReadonlyMap<string, string>,
  tidyCategoryId?: string,
): Exclude<CanvasWriteInput, { operation: NodeTargetedWriteOperation }> {
  switch (input.operation) {
    case "tidy_canvas":
      return tidyCategoryId ? { ...input, categoryId: tidyCategoryId } : input;
    case "propose_storyboard_plan":
    case "patch_shots":
      return input;
    case "create_staging_reference":
    case "create_camera_move":
      return input.shotClientId && resolved.has(input.shotClientId)
        ? { ...input, shotClientId: resolved.get(input.shotClientId)! }
        : input;
    case "connect_canvas_edges":
      return {
        ...input,
        edges: input.edges.map((edge) => ({
          ...edge,
          sourceClientId: resolved.get(edge.sourceClientId) ?? edge.sourceClientId,
          targetClientId: resolved.get(edge.targetClientId) ?? edge.targetClientId,
        })),
      };
    case "create_canvas_nodes": {
      if (!input.edges?.length) return input;
      const localClientIds = new Set(input.nodes.map((node) => node.clientId.trim()).filter(Boolean));
      return {
        ...input,
        edges: input.edges.map((edge) => ({
          ...edge,
          sourceClientId: localClientIds.has(edge.sourceClientId.trim())
            ? edge.sourceClientId
            : (resolved.get(edge.sourceClientId) ?? edge.sourceClientId),
          targetClientId: localClientIds.has(edge.targetClientId.trim())
            ? edge.targetClientId
            : (resolved.get(edge.targetClientId) ?? edge.targetClientId),
        })),
      };
    }
  }
}

function buildBatchCanvasWriteAdmission(
  value: unknown,
  input: Exclude<CanvasWriteInput, { operation: NodeTargetedWriteOperation }>,
): CanvasWriteAdmission<Exclude<CanvasWriteInput, { operation: NodeTargetedWriteOperation }>> {
  const { evidence, resolved, relationHash } = verifiedBatchEvidence(value);
  if (input.operation === "tidy_canvas" && input.categoryId) {
    if (!evidence.groups.every((group) => group.categoryId.trim())) stale();
  }
  if (input.operation === "create_canvas_nodes" && input.edges?.length) {
    const localClientIds = new Set(input.nodes.map((node) => node.clientId.trim()).filter(Boolean));
    const collisions: CanvasCollidingClientIdCollision[] = [];
    const seen = new Set<string>();
    for (const edge of input.edges) {
      for (const rawEndpoint of [edge.sourceClientId, edge.targetClientId]) {
        const trimmed = rawEndpoint.trim();
        if (!trimmed || localClientIds.has(trimmed)) continue;
        const targetId = (resolved.get(rawEndpoint) ?? resolved.get(trimmed) ?? "").trim();
        if (targetId && localClientIds.has(targetId)) {
          const key = `${targetId}\0${trimmed}`;
          if (!seen.has(key)) {
            seen.add(key);
            collisions.push({ clientId: targetId, requestedId: trimmed, existingNodeId: targetId });
          }
        }
      }
    }
    if (collisions.length > 0) {
      throw new CanvasCollidingClientIdError(collisions);
    }
  }
  const inputReferenceIds = requestedReferenceIds(input);
  const tidyCategoryId = input.operation === "tidy_canvas" ? resolveTidyCanvasCategoryId(input, evidence) : undefined;
  const targetNodeIds =
    input.operation === "tidy_canvas"
      ? evidence.nodes
          .filter((node) => (node.categoryId ?? "shots") === tidyCategoryId)
          .map((node) => node.id)
      : Array.from(new Set(inputReferenceIds.map((id) => resolved.get(id)).filter((id): id is string => Boolean(id))));
  return canvasBatch(
    targetNodeIds,
    relationHash,
    canonicalizeBatchCanvasWriteInput(input, resolved, tidyCategoryId),
    tidyCategoryId,
  );
}

export function buildCanvasWriteAdmissionForOperation(value: unknown, input: CanvasWriteInput): CanvasWriteAdmission<CanvasWriteInput> {
  return isNodeTargetedWriteOperation(input.operation)
    ? buildCanvasWriteAdmission(value, input as Extract<CanvasWriteInput, { operation: NodeTargetedWriteOperation }>)
    : buildBatchCanvasWriteAdmission(value, input as Exclude<CanvasWriteInput, { operation: NodeTargetedWriteOperation }>);
}

function verifyAdmission<TInput>(admission: CanvasWriteAdmission<TInput>, expected: { target: unknown; preconditions: unknown }) {
  if (stableJson(admission.target) !== stableJson(expected.target) ||
      stableJson(admission.preconditions) !== stableJson(expected.preconditions)) stale();
  return admission;
}

export function assertCanvasWriteAdmissionMatches(
  value: unknown,
  expected: Readonly<{ target: unknown; preconditions: unknown }>,
  input?: CanvasWriteInput,
): CanvasWriteAdmission<CanvasWriteInput> {
  const admission = input ? buildCanvasWriteAdmissionForOperation(value, input) : buildCanvasWriteAdmission(value);
  return verifyAdmission(admission, expected);
}

function canonicalizeDirectorWriteInput(
  input: DirectorWriteInput,
  resolved: ReadonlyMap<string, string>,
): DirectorWriteInput {
  if (input.operation === "create_director_plan") {
    return input.shotNodeId && resolved.has(input.shotNodeId)
      ? { ...input, shotNodeId: resolved.get(input.shotNodeId)! }
      : input;
  }
  return {
    ...input,
    directorNodeId: resolved.get(input.directorNodeId) ?? input.directorNodeId,
  };
}

/**
 * `director.write` 的准入：它点名的那一个节点（目标镜头或要改的 3D-BOX 节点）必须在快照里；
 * 前置条件 = 整张画布的关系哈希（与画布写批量分支同一份）。修订号的比对在渲染端执行时做（计划正文住节点 meta）。
 */
export function buildDirectorWriteAdmission(
  value: unknown,
  referenceIds: readonly string[],
  input?: DirectorWriteInput,
): CanvasWriteAdmission<DirectorWriteInput> {
  const { resolved, relationHash } = verifiedBatchEvidence(value);
  const targetNodeIds = Array.from(new Set(referenceIds.map((id) => resolved.get(id))));
  if (targetNodeIds.some((id) => !id)) stale();
  return canvasBatch(
    targetNodeIds as string[],
    relationHash,
    input ? canonicalizeDirectorWriteInput(input, resolved) : undefined,
  );
}

export function assertDirectorWriteAdmissionMatches(
  value: unknown,
  expected: Readonly<{ target: unknown; preconditions: unknown }>,
  referenceIds: readonly string[],
): CanvasWriteAdmission<DirectorWriteInput> {
  const admission = buildDirectorWriteAdmission(value, referenceIds);
  return verifyAdmission(admission, expected);
}
