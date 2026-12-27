// 写镜头 的回执里「这份草稿到底有没有落到画布上」这一格——宿主写、回执读，形状只有这一份。
//
// 为什么存在：草稿落画布是宿主的另一条旁路（`productionGenerationOperationStore` 的 `onPlanChanged` →
// `canvasLandingHost.landDraftOnCanvas`）：画布 Agent 的草稿每次改动都当场落成节点，文稿来源的草稿不落
// （要用户点「放入画布」），项目没开着也不落。回执原先是一句写死的话，模型照着它对用户说反话
// （节点明明建好了，却说「画布上还没有节点」）。现在回执只渲染这一格——落没落、落成哪几个节点，
// 都来自落地之后读到的那份 Run 账本，不是回执自己猜。
//
// 本文件放 写镜头 回执的两块共享纯投影：
//   · `draftCanvasLandingOf` / `describeDraftCanvasLanding`：宿主写、回执读的画布落地状态；
//   · `summarizeDraftedShotsForModel`：回执第 1 行置顶的「实际落成摘要」，直接问方式主人（`modeForInputs`）
//     与参数主人（`effectiveModeParams`），暴露显式值、档案默认补上的值（如 `generate_audio: true`）与未填缺口。
import { resolveArchetypeVariant, resolveModelArchetype, type ArchetypeMode } from "../modelArchetypes";
import { modeForInputs, slotCountsForMode } from "../modelArchetypes/modeForInputs";
import { effectiveModeParams } from "../modelArchetypes/modeParams";
import { referenceDemandForRole, referenceDemandsForCandidate, type ReferenceDemand } from "../canvas/edgeAdmission";
import { validateModeConstraints } from "../videoCapabilities/crossFieldConstraints";
import type { SavedStoryboardRows } from "../storyboard/storyboardSubjectAdapter";
import { modelHandleOf } from "../agentCapabilities/modelHandle";
import { isShotStill } from "../visualAnchorKind";
import { LEAST_REMAKE_DENSITY, type RemakePace } from "../canvas/remake";

export const DRAFT_CANVAS_LANDING_KEY = "canvasLanding";

// 内置 Agent 与规划器在同一进程。跨出主进程的 MCP JSON 保持原有形状。
export const SAVED_STORYBOARD_ROWS = Symbol("savedStoryboardRows");
export const WRITTEN_SHOT_IDS = Symbol("writtenShotIds");
export type DocumentRowReceipt = { [SAVED_STORYBOARD_ROWS]?: SavedStoryboardRows; editEffects?: readonly GenerationEditEffect[] };

export type GenerationEditEffect = {
  shotId: string; nodeId: string; effect: "withheld" | "restored" | "running"; revision?: number;
};
export function readEditEffects(value: unknown, ids?: ReadonlySet<unknown>): GenerationEditEffect[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): GenerationEditEffect[] => {
    const { shotId, nodeId, effect, revision } = item ?? {};
    if (ids && !ids.has(shotId)) return [];
    if (typeof shotId !== "string" || typeof nodeId !== "string" || !["withheld", "restored", "running"].includes(effect)) return [];
    return [{ shotId, nodeId, effect, ...(typeof revision === "number" ? { revision } : {}) }];
  });
}

export function readRemakePace(value: unknown): RemakePace | undefined {
  const { seconds, shots, filmShots } = (value ?? {}) as Partial<RemakePace>;
  return typeof seconds === "number" && typeof shots === "number" && typeof filmShots === "number" ? { seconds, shots, filmShots } : undefined;
}

export type DraftCanvasLanding =
  /** 草稿的镜头已有节点在画布上（`nodes` = 已绑定的；`shotCount` = 草稿一共几镜，可能多于已落的）。 */
  | Readonly<{
    state: "placed";
    nodes: ReadonlyArray<Readonly<{ shotId: string; nodeId: string }>>;
    shotCount: number;
    editEffects?: readonly GenerationEditEffect[];
    /** 画布上此刻真有的「锚 → 视频」边（渲染层落地后报回的事实）。回执里「参考件数 / 接没接上」只读它，不读计划里的意图。 */
    edges?: ReadonlyArray<Readonly<{ anchorNodeId: string; shotNodeId: string }>>;
    /** 照着一条片子拍，可切得比它稀太多：两边各几镜。 */
    sparse?: RemakePace;
  }>
  /**
   * 没落到画布：
   *   · `document_plan` 文稿来源的方案，等用户在方案行上点「放入画布」；
   *   · `project_closed` 项目此刻没开着，下次打开时才补落；
   *   · `not_landed` 项目开着、本该落，但这一次没落成（渲染层没接住）——不知道原因，不替它编。
   */
  | Readonly<{ state: "not_placed"; reason: "document_plan" | "project_closed" | "not_landed" }>;

export function draftCanvasLandingOf(result: unknown): DraftCanvasLanding | undefined {
  if (!result || typeof result !== "object") return undefined;
  const value = (result as Record<string, unknown>)[DRAFT_CANVAS_LANDING_KEY];
  if (!value || typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  if (record.state === "not_placed") {
    return record.reason === "document_plan" || record.reason === "project_closed" || record.reason === "not_landed"
      ? { state: "not_placed", reason: record.reason } : undefined;
  }
  if (record.state !== "placed" || !Array.isArray(record.nodes) || typeof record.shotCount !== "number") return undefined;
  const nodes = record.nodes.flatMap((entry) => {
    const node = entry && typeof entry === "object" ? entry as Record<string, unknown> : {};
    return typeof node.shotId === "string" && typeof node.nodeId === "string" ? [{ shotId: node.shotId, nodeId: node.nodeId }] : [];
  });
  const edges = Array.isArray(record.edges)
    ? record.edges.flatMap((entry) => {
        const edge = entry && typeof entry === "object" ? entry as Record<string, unknown> : {};
        return typeof edge.anchorNodeId === "string" && typeof edge.shotNodeId === "string" ? [{ anchorNodeId: edge.anchorNodeId, shotNodeId: edge.shotNodeId }] : [];
      })
    : undefined;
  const editEffects = readEditEffects(record.editEffects);
  const sparse = readRemakePace(record.sparse);
  return { state: "placed", nodes, shotCount: record.shotCount, ...(edges ? { edges } : {}), ...(editEffects.length ? { editEffects } : {}), ...(sparse ? { sparse } : {}) };
}

/** 切得太稀：两边的数和下一步。说在起草的回执里，助手给用户看之前就能补。 */
const tooFewCuts = ({ seconds, shots, filmShots }: RemakePace): string =>
  ` Too few cuts: the film he gave you cuts ${filmShots} times in its first ${seconds}s, this one has ${shots} shots in ${seconds}s. Before showing it to him, split lines across more shots (at least ${Math.ceil(filmShots * LEAST_REMAKE_DENSITY)} cuts, counting cuts written inside one clip), each with its own framing and one visible action, not a person standing and talking.`;

/** 给模型转述的一句话（英文，对模型说、带下一步）。`undefined` = 宿主没报落地结果，回执就不提画布。 */
export function describeDraftCanvasLanding(landing: DraftCanvasLanding | undefined): string | undefined {
  if (!landing) return undefined;
  if (landing.state === "placed") {
    const ids = landing.nodes.map((node) => node.nodeId).join(", ");
    const partial = landing.nodes.length < landing.shotCount
      ? ` Only ${landing.nodes.length} of the ${landing.shotCount} shots have a node so far; do not claim the rest are on the canvas.`
      : "";
    const edgeCount = landing.edges?.length ?? 0;
    const linked = edgeCount > 0
      ? ` ${edgeCount} anchor-to-video connection${edgeCount === 1 ? " is" : "s are"} on the canvas; do not draw those connections again.`
      : "";
    return `The draft is saved AND is already on the canvas: ${landing.nodes.length} node${landing.nodes.length === 1 ? "" : "s"} exist for it now (${ids}) and the user can see them. This edit did not start generation or incur a charge. Do not tell the user the canvas has no nodes, and do not create the same nodes again with canvas tools; edit the draft with update_shots and the nodes follow.${linked}${partial}${landing.sparse ? tooFewCuts(landing.sparse) : ""}`;
  }
  if (landing.reason === "document_plan") {
    return "The draft is saved as a plan on the user's document and is NOT on the canvas: the user places it with \"Place on canvas\" on that plan. This edit did not start generation or incur a charge. Do not say canvas nodes exist for it.";
  }
  if (landing.reason === "project_closed") {
    return "The draft is saved in the project but the project is not open right now, so it is NOT on the canvas yet; it appears when the user opens the project. This edit did not start generation or incur a charge. Do not say canvas nodes exist for it.";
  }
  return "The draft is saved in the project, but placing it on the canvas did not complete, so you cannot say the nodes exist. This edit did not start generation or incur a charge. Check with look_at_canvas before telling the user what is on the canvas.";
}

type DraftCandidateLike = Readonly<{
  candidateId?: string;
  providerId: string;
  modelId: string;
  variantId?: string;
  modeId?: string;
  mode?: string;
  prompt?: string;
  parameters?: Record<string, unknown>;
  references?: ReadonlyArray<Readonly<{ kind?: "image" | "video" | "audio"; role?: string }>>;
}>;

type DraftShotLike = Readonly<{
  shotId: string;
  title?: string;
  role?: string;
  anchorKind?: string;
  candidate: DraftCandidateLike;
  storyboard?: Readonly<{ carrier?: string; anchorIds?: readonly string[] }>;
}>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function asDraftCandidate(value: unknown): DraftCandidateLike | undefined {
  if (!isRecord(value)) return undefined;
  const providerId = typeof value.providerId === "string" ? value.providerId.trim() : "";
  const modelId = typeof value.modelId === "string" ? value.modelId.trim() : "";
  if (!providerId || !modelId) return undefined;
  return {
    ...(typeof value.candidateId === "string" ? { candidateId: value.candidateId } : {}),
    providerId,
    modelId,
    ...(typeof value.variantId === "string" && value.variantId.trim() ? { variantId: value.variantId.trim() } : {}),
    ...(typeof value.modeId === "string" && value.modeId.trim() ? { modeId: value.modeId.trim() } : {}),
    ...(typeof value.mode === "string" && value.mode.trim() ? { mode: value.mode.trim() } : {}),
    ...(typeof value.prompt === "string" ? { prompt: value.prompt } : {}),
    ...(isRecord(value.parameters) ? { parameters: value.parameters } : {}),
    ...(Array.isArray(value.references) ? { references: value.references as DraftCandidateLike["references"] } : {}),
  };
}

function draftShotsFromResult(result: unknown): DraftShotLike[] {
  const record = isRecord(result) ? result : undefined;
  const container = record && isRecord(record.drafted) ? record.drafted : record;
  const operation = container && isRecord(container.operation) ? container.operation : undefined;
  if (!operation) return [];
  if (Array.isArray(operation.shots) && operation.shots.length > 0) {
    const out: DraftShotLike[] = [];
    for (const [index, entry] of operation.shots.entries()) {
      if (!isRecord(entry)) continue;
      const candidate = asDraftCandidate(entry.candidate);
      if (!candidate) continue;
      const shotId = typeof entry.shotId === "string" && entry.shotId.trim() ? entry.shotId.trim() : `shot-${index + 1}`;
      out.push({
        shotId,
        ...(typeof entry.title === "string" && entry.title.trim() ? { title: entry.title.trim() } : {}),
        ...(typeof entry.role === "string" ? { role: entry.role } : {}),
        ...(typeof entry.anchorKind === "string" ? { anchorKind: entry.anchorKind } : {}),
        candidate,
        ...(isRecord(entry.storyboard) ? { storyboard: entry.storyboard as DraftShotLike["storyboard"] } : {}),
      });
    }
    return out;
  }
  const single = asDraftCandidate(operation.candidate);
  return single ? [{ shotId: single.candidateId ?? "shot-1", candidate: single }] : [];
}

function formatParamPairs(entries: ReadonlyArray<readonly [string, unknown]>): string {
  return entries.map(([key, value]) => `${key}: ${JSON.stringify(value)}`).join(", ");
}

function shortQuote(shot: DraftShotLike): string {
  const raw = (shot.title || shot.candidate.prompt || "").replace(/\s+/g, " ").trim();
  if (!raw) return "";
  const clipped = raw.length > 36 ? `${raw.slice(0, 35)}…` : raw;
  return ` "${clipped}"`;
}

function missingSlotText(mode: ArchetypeMode, effective: Record<string, unknown>, counts: ReturnType<typeof slotCountsForMode>): string {
  const violation = validateModeConstraints(mode, effective, counts);
  if (violation && (violation.kind === "slotMissing" || violation.kind === "companionMissing" || violation.kind === "optionNeedsSlot")) {
    const slot = mode.slots.find((item) => item.kind === violation.slot);
    return slot?.label ? `${slot.label} (${violation.slot})` : violation.slot;
  }
  const required = mode.slots.filter((slot) => slot.min > 0).map((slot) => (slot.label ? `${slot.label} (${slot.kind})` : slot.kind));
  return required.length ? required.join(", ") : "required reference input";
}

function anchorDemandsForDraftShot(
  shot: DraftShotLike,
  allShots: readonly DraftShotLike[],
  onCanvas?: (anchorShotId: string) => boolean,
): { demands: ReferenceDemand[]; unresolvedExternalIds: string[]; usedAnchorNodeIds: Set<string> } {
  const anchorIds = shot.storyboard?.anchorIds;
  if (!Array.isArray(anchorIds) || anchorIds.length === 0) {
    return { demands: [], unresolvedExternalIds: [], usedAnchorNodeIds: new Set() };
  }
  const anchors = new Map(allShots.filter((item) => item.role === "anchor").map((item) => [item.shotId, item] as const));
  const demands: ReferenceDemand[] = [];
  const unresolvedExternalIds: string[] = [];
  const usedAnchorNodeIds = new Set<string>();
  for (const id of anchorIds) {
    const anchor = anchors.get(id);
    if (!anchor) {
      if (!onCanvas) unresolvedExternalIds.push(id);
      continue;
    }
    if (anchor.storyboard?.carrier === "text") continue;
    if (onCanvas && !onCanvas(id)) continue;
    usedAnchorNodeIds.add(id);
    const mode = (anchor.candidate.mode ?? "").toLowerCase();
    const asset = mode.includes("audio") ? "audio" : mode.includes("video") ? "video" : "image";
    demands.push(referenceDemandForRole(undefined, asset));
  }
  return { demands, unresolvedExternalIds, usedAnchorNodeIds };
}

function editedShotsOf(record: Record<string, unknown>): Array<{ shotId: string; changedFields: string[]; changeset?: Record<string, unknown> }> {
  const raw = Array.isArray(record.editedShots) ? record.editedShots : [];
  if (raw.length > 0) {
    return raw.flatMap((entry) => {
      if (!isRecord(entry) || typeof entry.shotId !== "string" || !entry.shotId.trim()) return [];
      const changedFields = Array.isArray(entry.changedFields) ? entry.changedFields.filter((item): item is string => typeof item === "string" && item.trim() !== "") : [];
      return [{ shotId: entry.shotId.trim(), changedFields, ...(isRecord(entry.changeset) ? { changeset: entry.changeset } : {}) }];
    });
  }
  const changesets = Array.isArray(record.changesets) ? record.changesets : [];
  return changesets.flatMap((entry) => {
    if (!isRecord(entry) || typeof entry.shotId !== "string" || !entry.shotId.trim()) return [];
    return [{ shotId: entry.shotId.trim(), changedFields: [], changeset: entry }];
  });
}

function formatEditDiff(entry: { shotId: string; changedFields: string[]; changeset?: Record<string, unknown> }): string {
  const parts = [...entry.changedFields];
  const changeset = entry.changeset;
  if (changeset && Array.isArray(changeset.changedParameters)) {
    for (const item of changeset.changedParameters) {
      if (!isRecord(item) || typeof item.key !== "string") continue;
      const diff = `${item.key}: ${JSON.stringify(item.before)} -> ${JSON.stringify(item.after)}`;
      const idx = parts.indexOf(item.key);
      if (idx >= 0) parts[idx] = diff;
      else parts.push(diff);
    }
  }
  if (changeset?.modelChanged && typeof changeset.nextModel === "string") {
    const idx = parts.indexOf("model");
    const diff = `model: ${String(changeset.previousModel ?? "")} -> ${changeset.nextModel}`;
    if (idx >= 0) parts[idx] = diff;
    else parts.push(diff);
  }
  return parts.length ? `${entry.shotId} [${parts.join(", ")}]` : `${entry.shotId}`;
}

function draftParameterAdjustmentsOf(result: unknown): Array<{ shotId?: string; field: string; requested: unknown; applied: unknown; reason?: string }> {
  const record = isRecord(result) ? result : undefined;
  const container = record && isRecord(record.drafted) ? record.drafted : record;
  const raw = Array.isArray(container?.adjustments) ? container.adjustments : Array.isArray(record?.adjustments) ? record.adjustments : [];
  return raw.flatMap((entry) => {
    if (!isRecord(entry) || typeof entry.field !== "string") return [];
    return [{
      ...(typeof entry.shotId === "string" ? { shotId: entry.shotId } : {}),
      field: entry.field,
      requested: entry.requested,
      applied: entry.applied,
      ...(typeof entry.reason === "string" ? { reason: entry.reason } : {}),
    }];
  });
}

/**
 * 给模型看的 写镜头 回执置顶第 1 段：按保存的草稿逐镜写出有效值（方式、参考件数/槽位、
 * 显式传的值、档案补上的默认值、参数确定性吸附记录 `adjustments`、以及纯图生空卡的 `NEEDS_INPUT` 缺口）。
 * 标题依宿主确认的逐镜节点映射，只有每镜均有节点时才称已落地。
 * 严格复用 `modeForInputs` + `slotCountsForMode` + `effectiveModeParams` + `validateModeConstraints`，不另算一份。
 */
export function summarizeDraftedShotsForModel(result: unknown, operationId?: string): string | undefined {
  const root = isRecord(result) && isRecord(result.drafted) ? result.drafted : result;
  const record = isRecord(root) ? root : {};
  if (Array.isArray(record.revised)) {
    const lines = record.revised.map(row => summarizeDraftedShotsForModel(row));
    if (Array.isArray(record.unchanged) && record.unchanged.length) lines.push("unchanged: " + record.unchanged.join(", "));
    return lines.filter(Boolean).join("\n");
  }
  const operation = isRecord(record.operation) ? record.operation : record;
  const document = [record, record.storyboardExtended, record.storyboardSaved].find(
    (entry): entry is DocumentRowReceipt => isRecord(entry) && SAVED_STORYBOARD_ROWS in entry,
  );
  const rows = document?.[SAVED_STORYBOARD_ROWS];
  const allShots = rows ? [] : draftShotsFromResult(result);
  const written = (record as { [WRITTEN_SHOT_IDS]?: readonly string[] })[WRITTEN_SHOT_IDS];
  const editedShots = editedShotsOf(record);
  const effectiveWritten = written?.length ? written : editedShots.map((entry) => entry.shotId);
  const ids = effectiveWritten.length && allShots.length > 1 ? new Set(effectiveWritten) : undefined;
  // 只报告实际写到的镜头。引用仍向完整的计划查，保留原来的镜号。
  const shots = allShots.flatMap((shot, index) => !ids || ids.has(shot.shotId) ? [{ shot, index }] : []);
  const id = operationId ?? operation.operationId;
  if (!rows?.length && shots.length === 0 && !id) return undefined;
  const landing = draftCanvasLandingOf(result);
  const adjustments = draftParameterAdjustmentsOf(result);
  const nodeByShot = new Map(landing?.state === "placed" ? landing.nodes.map((node) => [node.shotId, node.nodeId] as const) : []);
  // 已经落在画布上的草稿：锚算不算参考，看画布上有没有那条边（创作者删了边 = 不再参考）；没落的草稿、以及宿主没报边的（老 Run / 重启后，edges 缺省）按计划里的意图数——「不知道」与「报了零条」不是一回事。
  const landingEdges = landing?.state === "placed" ? landing.edges : undefined;
  const connected = landingEdges ? new Set(landingEdges.map((edge) => `${edge.anchorNodeId}\u0000${edge.shotNodeId}`)) : undefined;
  const editDiffByShot = new Map(editedShots.map((entry) => [entry.shotId, formatEditDiff(entry)] as const));
  const lines = rows ? rows.map(row => {
    const model = row.modelId && row.providerId ? modelHandleOf({ vendor: row.providerId, modelId: row.modelId }) : row.modelId ?? "not selected";
    // 真会跑的那一档：行上点了哪档就是哪档，没点就如实说是这个模型的默认档。
    const picked = { variantId: row.variantId, modelId: row.modelId };
    const archetype = row.modelId ? resolveModelArchetype({ modelKey: row.modelId, vendorKey: row.providerId }, { variant: picked }) : null;
    const variant = archetype && resolveArchetypeVariant(archetype, picked)?.id;
    const facts = [
      `model=${model}`, variant && `variant=${variant}${row.variantId ? "" : " (model default)"}`, row.modeId && `mode=${row.modeId}`, row.aspect && `aspect=${row.aspect}`,
      row.durationSec && `durationSec: ${row.durationSec}`, `references=${row.references}`, row.anchors && `linkedCards=${row.anchors}`,
      `savedParams={${formatParamPairs(Object.entries(row.parameters))}}`,
    ];
    const label = row.role === "anchor" ? "Anchor" : `Shot ${row.index}`;
    return `- ${label} ${JSON.stringify(row.title)} (shotId=${row.shotId}): ${facts.filter(Boolean).join(", ")}`;
  }) : shots.map(({ shot, index }) => {
    const { candidate } = shot;
    // 静帧的号就是它那一镜的号加 `-frame`（`shotStillId`）：标题写明，助手才知道一起 generate 哪几个。
    const label = shot.role !== "anchor" ? `Shot ${index + 1}` : isShotStill(shot) ? "Still" : `Anchor ${index + 1}`;
    const nodeId = nodeByShot.get(shot.shotId);
    const targetId = nodeId ? `shotId=${shot.shotId}, nodeId=${nodeId}` : `shotId=${shot.shotId}`;
    const handle = modelHandleOf({ vendor: candidate.providerId, modelId: candidate.modelId });
    const modelHandle = candidate.variantId ? `${handle} (variant=${candidate.variantId})` : handle;
    const stored = candidate.parameters ?? {};
    const refsKnown = candidate.references !== undefined;
    const refs = candidate.references ?? [];
    const anchorInfo = anchorDemandsForDraftShot(shot, allShots, connected ? (anchorId) => connected.has(`${nodeByShot.get(anchorId) ?? ""}\u0000${nodeByShot.get(shot.shotId) ?? ""}`) : undefined);
    const samePlanAnchorNodeIds = new Set([...anchorInfo.usedAnchorNodeIds].map((anchorId) => nodeByShot.get(anchorId)).filter((value): value is string => Boolean(value)));
    const externalEdgeDemands: ReferenceDemand[] = landingEdges && nodeId
      ? landingEdges
          .filter((edge) => edge.shotNodeId === nodeId && !samePlanAnchorNodeIds.has(edge.anchorNodeId))
          .map(() => referenceDemandForRole(undefined, "image"))
      : [];
    const demands = [...referenceDemandsForCandidate(refs), ...anchorInfo.demands, ...externalEdgeDemands];
    const totalRefs = demands.length;
    const refsAreUnknown = totalRefs === 0 && (anchorInfo.unresolvedExternalIds.length > 0 || (!refsKnown && !landingEdges));
    const editDiff = editDiffByShot.get(shot.shotId);
    const diffSuffix = editDiff ? `, changed=${editDiff}` : "";
    const archetype = resolveModelArchetype(
      { modelKey: candidate.modelId, vendorKey: candidate.providerId },
      { variant: { variantId: candidate.variantId, modelId: candidate.modelId } },
    );
    if (!archetype) {
      const explicitEntries = Object.entries(stored).filter(([, value]) => value !== undefined);
      const refText = refsAreUnknown
        ? `references=unknown${anchorInfo.unresolvedExternalIds.length ? ` (${anchorInfo.unresolvedExternalIds.length} external ref(s) not in this plan)` : " (references not reported)"}`
        : totalRefs === 0
          ? "references=0 (none attached)"
          : `references=${totalRefs}`;
      return `- ${label}${shortQuote(shot)} (${targetId}): model=${modelHandle}, mode=${candidate.modeId ?? candidate.mode ?? "unknown"}, ${refText}, explicitParams={${formatParamPairs(explicitEntries)}}${diffSuffix}`;
    }
    if (refsAreUnknown) {
      const explicitEntries = Object.entries(stored).filter(([, value]) => value !== undefined);
      const refText = anchorInfo.unresolvedExternalIds.length
        ? `references=unknown (${anchorInfo.unresolvedExternalIds.length} external ref(s) not in this plan)`
        : "references=unknown (references not reported)";
      const modeText = candidate.modeId ? `mode=${candidate.modeId}` : "effectiveMode=unknown (references not reported)";
      return `- ${label}${shortQuote(shot)} (${targetId}): model=${modelHandle}, ${modeText}, ${refText}, explicitParams={${formatParamPairs(explicitEntries)}}${diffSuffix}`;
    }
    const modeResult = modeForInputs(
      archetype,
      demands,
      candidate.modeId ? { modeId: candidate.modeId, chosenBy: "unknown" } : null,
    );
    const effectiveMode = modeResult.mode;
    const counts = slotCountsForMode(effectiveMode, demands);
    const { params: effectiveParams } = effectiveModeParams({
      archetype,
      variantId: candidate.variantId,
      modeId: effectiveMode.id,
      stored,
    });
    const explicitEntries: Array<readonly [string, unknown]> = [];
    const defaultedEntries: Array<readonly [string, unknown]> = [];
    for (const [key, value] of Object.entries(effectiveParams)) {
      if (stored[key] !== undefined) explicitEntries.push([key, value]);
      else defaultedEntries.push([key, value]);
    }
    const slotBreakdown = Object.entries(counts)
      .filter(([, count]) => typeof count === "number" && count > 0)
      .map(([kind, count]) => `${kind}:${count}`)
      .join(", ");
    const refText = totalRefs === 0
      ? "references=0 (none attached)"
      : slotBreakdown
        ? `references=${totalRefs} (${slotBreakdown})`
        : `references=${totalRefs}`;
    const needsInput = modeResult.status === "needsInput"
      ? `, NEEDS_INPUT: missing required ${missingSlotText(effectiveMode, effectiveParams, counts)} before generation`
      : "";
    return `- ${label}${shortQuote(shot)} (${targetId}): model=${modelHandle}, effectiveMode=${effectiveMode.id} (${effectiveMode.vendorTerm}), ${refText}, explicitParams={${formatParamPairs(explicitEntries)}}, defaultedParams={${formatParamPairs(defaultedEntries)}}${needsInput}${diffSuffix}`;
  });
  const placed = shots.length > 0 && shots.every(({ shot }) => nodeByShot.has(shot.shotId));
  const heading = `${placed ? "Landed" : "Saved"} draft summary${id ? ` operationId=${id}` : ""}`;
  const changed = adjustments.map(adj =>
    `Changed to fit: ${adj.shotId ? adj.shotId + " " : ""}${adj.field} ${JSON.stringify(adj.requested)} -> ${JSON.stringify(adj.applied)}${adj.reason ? ` (${adj.reason})` : ""}`);
  const unused = Array.isArray(record.clearedParameters) ? record.clearedParameters.flatMap(key => typeof key === "string"
    ? [`Not used: ${key} (${key === "keyframe" ? "an image has no first frame" : "not available for this shot or model"})`] : []) : [];
  const effects = document ? readEditEffects(document.editEffects) : readEditEffects(
    landing?.state === "placed" ? landing.editEffects : record.editEffects, ids);
  const outcomes = effects.map(({ shotId, nodeId, effect }) => `${shotId} (${nodeId}): ` + (effect === "withheld"
    ? "The queued request no longer matches and will not be sent. It was not charged. Choose Generate again for this edit."
    : effect === "restored" ? "The original settings are back. The previously approved request is queued again and will be charged when sent."
    : "Generation is already in progress. The edit applies to the next run."));
  const saved = record.storyboardSaved;
  if (isRecord(saved)) {
    const { designId, title, opened, openFrom } = saved;
    lines.push("Storyboard: " + JSON.stringify({ designId, title, opened }));
    if (typeof openFrom === "string") lines.push(openFrom);
  }
  if (Array.isArray(record.modelDeviatesFromUserDefault)) {
    for (const item of record.modelDeviatesFromUserDefault) if (isRecord(item)) {
      const { shotId, used, userDefaultName, usedName } = item;
      lines.push("Model change: " + JSON.stringify({ shotId, used, userDefaultName, usedName }));
    }
    if (typeof record.defaultDeviationNote === "string") lines.push(record.defaultDeviationNote);
  }
  for (const note of [record.note, record.notice]) if (typeof note === "string") lines.push(note);
  return [heading, ...lines, ...changed, ...unused, ...(changed.length || unused.length ? ["Tell the user in one sentence."] : []), ...outcomes].join("\n");
}
