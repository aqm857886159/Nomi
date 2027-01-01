/**
 * 外部助手直接往画布上建节点（`nomi_canvas_edit` 的 create_canvas_nodes）时，每个节点的模型、档位、方式、参数
 * 怎么变成卡上的那一份 `meta`。
 *
 * 不另写一套：先过 Nomi 自己助手起草一镜的同一扇准入门（`admitSingleCandidate`），再用落地的同一个投影
 * （`candidateWire` → `plannedInputFromCandidate` → `plannedNodeMetaOf`）写成节点。所以同一个模型、同一组设置，
 * 从哪个助手嘴里说出来，卡上、确认时、发出去的都是同一份。
 *
 * 2026-12-27 之前这条路只把模型名带到画布上：档位、清晰度、时长收下了却没落，回执也不提，点生成按默认那一档收钱。
 * 现在回执逐个核「写下的」和「真落在卡上的」，对不上的都列出来——核的是最后那份 meta，不是中间某一步的说法。
 */
import { plannedNodeIdentity, type CanvasNodeAdjustment, type PlannedCanvasEdge, type PlannedCanvasNode } from "../shared/agentCapabilities/canvasWrite";
import type { AgentModelEntry } from "../shared/agentCapabilities/availableModels";
import { generationCandidateSchema } from "../shared/agentCapabilities/generationPlanSchemas";
import { modelHandleOf } from "../shared/agentCapabilities/modelHandle";
import { ASPECT_RATIO_META_KEYS, aspectRatioParameter, isAutoOptionValue, sameAspectRatio } from "../shared/aspectRatioValue";
import { referenceDemandForEdge, type EdgeEndpoint, type ReferenceDemand } from "../shared/canvas/edgeAdmission";
import { plannedInputFromCandidate } from "../shared/canvas/materializeShotCandidate";
import { NODE_EXECUTION_KIND_BY_NODE_KIND } from "../shared/canvas/nodeExecutionKinds";
import { buildModelEntryIndex, entryArchetype, plannedNodeMetaOf } from "../shared/canvas/plannedNodeMeta";
import type { GenerationDefaultTaskKind } from "../shared/contracts/generationModelDefaultsContract";
import { modeForInputs } from "../shared/modelArchetypes/modeForInputs";
import { taskKindForModeId } from "../shared/generationShotKind";
import { modelKindForTaskKind } from "../shared/capabilityModeManifest";
import { paramSeconds, SECONDS_KEYS } from "../shared/videoCapabilities/paramValue";
import { candidateWire } from "../productionRun/multiShotCanvasLanding";
import { assertCatalogModelIdentity } from "./canvasModelIdentity";
import { rejectInvalidShots, type AuthoredCandidate, type DraftIssue } from "./generationAuthoredSettings";
import { admitSingleCandidate } from "./generationDraftAdmission";
import { draftModelForTaskKind } from "./semanticGenerationCandidate";
import type { GenerationCatalogSource, LiveGenerationCallCatalog } from "./liveGenerationRuntime";

export type CanvasNodeAdmission = (input: Readonly<{
  projectId: string;
  nodes: readonly PlannedCanvasNode[];
  edges: readonly PlannedCanvasEdge[];
  /** 画布上已经有的节点：连线的那一头可以是它们。 */
  existingNodes: readonly (EdgeEndpoint & Readonly<{ id: string }>)[];
}>) => Readonly<{
  /** 与入参同序；`undefined` = 这个节点没有要写进卡里的。 */
  metas: readonly (Record<string, unknown> | undefined)[];
  adjustments: readonly CanvasNodeAdjustment[];
}>;

type Scalar = string | number | boolean;
type Settled = Readonly<{ meta: Record<string, unknown> | undefined; reasonFor: (field: string, applied: Scalar | null) => string }>;

const DEFAULT_TASK_KIND: Readonly<Partial<Record<string, GenerationDefaultTaskKind>>> = { image: "text_to_image", video: "text_to_video" };

const scalar = (value: unknown): Scalar | null =>
  typeof value === "string" || typeof value === "number" || typeof value === "boolean" ? value : null;

const sameValue = (left: Scalar, right: Scalar | null) =>
  right !== null && String(left).trim().toLowerCase() === String(right).trim().toLowerCase();

const isSecondsKey = (key: string) => SECONDS_KEYS.some((name) => name === key);
const isRatioKey = (key: string) => ASPECT_RATIO_META_KEYS.some((name) => name === key);

/** 写下的这一格，卡上最后是什么。秒数和比例在不同模型上键名不同，按意思找，不按键名。 */
function landedParam(meta: Record<string, unknown>, key: string): Scalar | null {
  if (isSecondsKey(key)) return paramSeconds(meta) ?? null;
  const own = scalar(meta[key]);
  return own === null && isRatioKey(key) ? aspectRatioParameter(meta, "recommendation") ?? null : own;
}

function landedAs(key: string, requested: Scalar, applied: Scalar | null): boolean {
  return sameValue(requested, applied)
    || (isRatioKey(key) && applied !== null
      && (sameAspectRatio(requested, applied) || (isAutoOptionValue(requested) && isAutoOptionValue(applied))));
}

export function createCanvasNodeAdmission(catalog: GenerationCatalogSource<LiveGenerationCallCatalog>): CanvasNodeAdmission {
  return ({ projectId, nodes, edges, existingNodes }) => {
    const call = catalog.openCall();
    const vendorOrder = call.defaultModelForTaskKind.orderedVendorKeys?.() ?? [];
    const byKey = buildModelEntryIndex(call.modelEntries, vendorOrder);
    const endpoints = new Map<string, EdgeEndpoint>([
      ...existingNodes.map((node) => [node.id, node] as const),
      ...nodes.map((node) => [node.clientId, node] as const),
    ]);
    /** 这个节点连进来的参考（文字是提示词，不算）。方式由它们定，和画布上点开这张卡时同一个算法。 */
    const demandsOf = (clientId: string): ReferenceDemand[] => edges.flatMap((edge) => {
      const source = edge.targetClientId === clientId ? endpoints.get(edge.sourceClientId) : undefined;
      return referenceDemandForEdge(source, edge.mode) ?? [];
    });

    const settle = (node: PlannedCanvasNode): Settled & Readonly<{ mode?: string; model?: string; modelId?: string; providerNote?: string; modelSelection?: "saved" | "starter" | "recommendation" }> => {
      const { model, modeId, variantId, params } = node;
      const marks = {
        referenceSheet: node.referenceSheet, storyboardKeyframe: node.storyboardKeyframe,
        staticFeatures: node.staticFeatures, dynamicFeatures: node.dynamicFeatures,
      };
      const kind = NODE_EXECUTION_KIND_BY_NODE_KIND[node.kind];
      const defaultTask = DEFAULT_TASK_KIND[kind ?? ""];
      if (!defaultTask && !model && !modeId && !variantId && !params) return { meta: plannedNodeMetaOf(marks, byKey), reasonFor: () => "" };
      const demands = demandsOf(node.clientId);
      const modeTask = modeId ? taskKindForModeId(modeId) : undefined;
      const taskKind = modeTask && modelKindForTaskKind(modeTask) === kind ? modeTask
        : demands.length && kind === "image" ? "image_edit"
        : demands.length && kind === "video" ? "image_to_video"
        : defaultTask;
      const named = model ? plannedNodeIdentity(call.modelEntries, model, undefined, vendorOrder) : undefined;
      if (named) {
        assertCatalogModelIdentity(
          call.modelEntries.map((entry) => ({ vendor: entry.vendor ?? "", modelKey: entry.modelId, kind: entry.kind })),
          { ...(named.vendor ? { vendor: named.vendor } : {}), modelKey: named.modelKey, kind: node.kind },
        );
      }
      const fallback = !model && taskKind ? draftModelForTaskKind(call.defaultModelForTaskKind, taskKind, { ...params }, !variantId) : undefined;
      const identity = named ? { vendor: named.vendor, modelKey: named.modelKey } : (fallback && { vendor: fallback.providerId, modelKey: fallback.modelId });
      if (!taskKind || !identity) {
        return {
          meta: plannedNodeMetaOf({ ...marks, ...identity, modeId, variantId, params }, byKey),
          reasonFor: () => identity || !taskKind
            ? `A ${node.kind} node has no such setting.`
            : "No model is named and the user has set no default, so there is nothing to apply this to. Name a model.",
        };
      }

      const entry: AgentModelEntry | undefined = byKey.get(identity.vendor ? `${identity.vendor}::${identity.modelKey}` : identity.modelKey);
      const selectedVariant = variantId ?? fallback?.variantId;
      const archetype = entry && entryArchetype(entry, { variantId: selectedVariant, modelId: identity.modelKey });
      const stated = modeId ?? named?.modeId;
      const effective = archetype && (demands.length > 0 || stated)
        ? modeForInputs(archetype, demands, stated ? { modeId: stated, chosenBy: "unknown" } : null).mode.id
        : undefined;
      const landedMode = demands.length > 0 ? effective : stated;
      const admitted: AuthoredCandidate = admitSingleCandidate({
        registry: call.registry,
        videoModelCandidates: call.videoModelCandidates,
        defaultModelForTaskKind: call.defaultModelForTaskKind,
        candidateFrom: (value) => generationCandidateSchema.parse(value),
      }, {
        projectId,
        operationId: node.clientId,
        params: {
          prompt: node.prompt.trim() || node.title,
          modelId: identity.modelKey,
          ...(fallback ? { taskKind } : {}),
          ...(identity.vendor ? { providerId: identity.vendor } : {}),
          ...(landedMode ? { modeId: landedMode } : {}),
          ...(selectedVariant ? { variantId: selectedVariant } : {}),
          parameters: { ...(!variantId && fallback?.starterResolution ? { resolution: fallback.starterResolution } : {}), ...params },
        },
        enforceExplicitModeInputs: false,
      });
      const candidate = fallback?.source === "starter" && !variantId ? { ...admitted.candidate, modelAuto: true as const } : admitted.candidate;
      return {
        meta: plannedNodeMetaOf({ ...marks, ...plannedInputFromCandidate(candidateWire(candidate, { projectId })) }, byKey),
        modelSelection: fallback?.source,
        ...(effective ? { mode: effective } : {}),
        model: modelHandleOf({ vendor: admitted.candidate.providerId, modelId: admitted.candidate.modelId }),
        modelId: admitted.candidate.modelId,
        ...(named?.note ? { providerNote: named.note } : {}),
        reasonFor: (field, applied) => admitted.adjustments.find((item) =>
          item.field === field || (item.field === "durationSec" && isSecondsKey(field)) || (item.field === "aspectRatio" && isRatioKey(field)))?.reason
          ?? (applied === null ? "This model has no such setting with these inputs." : "Not an offered value; the closest one is on the card."),
      };
    };

    const issues: DraftIssue[] = [];
    const adjustments: CanvasNodeAdjustment[] = [];
    const metas = nodes.map((node, index) => {
      try {
        const { meta, mode, model, modelId, providerNote, modelSelection, reasonFor } = settle(node);
        const archetype = meta?.archetype as { modeId?: string; variantId?: string } | undefined;
        const note = (field: string, requested: Scalar | null, applied: Scalar | null, reason = reasonFor(field, applied)) => {
          adjustments.push({ clientId: node.clientId, field, requested, applied, reason });
        };
        if (model && !node.model) note("model", null, model, modelSelection === "saved"
          ? "No model was named, so the user's default is on the card."
          : "No model was named, so the host's recommendation for this task is on the card.");
        if (model && node.model && providerNote) note("model", node.model, model, providerNote);
        else if (model && modelId && node.model && !sameValue(node.model, model) && !sameValue(node.model, modelId)) {
          note("model", node.model, model, "Closest catalog model name.");
        }
        const appliedMode = mode ?? archetype?.modeId ?? null;
        if (node.modeId && !sameValue(node.modeId, appliedMode)) {
          note("modeId", node.modeId, appliedMode, appliedMode === null ? undefined
            : `The mode follows what is linked into the node. With these links it generates as ${appliedMode}.`);
        }
        if (node.variantId && !sameValue(node.variantId, archetype?.variantId ?? null)) note("variantId", node.variantId, archetype?.variantId ?? null);
        for (const [key, requested] of Object.entries(node.params ?? {})) {
          const applied = meta ? landedParam(meta, key) : null;
          if (!landedAs(key, requested, applied)) note(key, requested, applied);
        }
        return meta;
      } catch (error) {
        issues.push({ index, error });
        return undefined;
      }
    });
    rejectInvalidShots(issues, "nodes");
    return { metas, adjustments };
  };
}
