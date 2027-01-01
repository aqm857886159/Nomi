// 草稿事实来自文稿正本或落地后的 Run 和节点。逐镜回执和会话已写字段共用同一份保留记录。
import { resolveArchetypeVariant, resolveModelArchetype, type ArchetypeMode } from "../modelArchetypes";
import { modeForInputs, slotCountsForMode } from "../modelArchetypes/modeForInputs";
import { effectiveModeParams } from "../modelArchetypes/modeParams";
import { referenceDemandForRole, referenceDemandsForCandidate, type ReferenceDemand } from "../canvas/edgeAdmission";
import { taskSourceFor, validateModeConstraints } from "../videoCapabilities/crossFieldConstraints";
import type { SavedStoryboardRows } from "../storyboard/storyboardSubjectAdapter";
import { projectPromptForDisplay } from "../storyboard/promptMentions";
import { modelHandleOf } from "../agentCapabilities/modelHandle";
import { isShotStill } from "../visualAnchorKind";
import { LEAST_REMAKE_DENSITY, type RemakePace } from "../canvas/remake";
import { SECONDS_KEYS } from "../videoCapabilities/paramValue";
import { uiActionLabel, type UiActionLocale } from "../contracts/uiActionLabels";

export const DRAFT_CANVAS_LANDING_KEY = "canvasLanding";

// 内置 Agent 与规划器在同一进程。跨出主进程的 MCP JSON 保持原有形状。
export const SAVED_STORYBOARD_ROWS = Symbol("savedStoryboardRows");
export const DRAFT_PROMPT_OMISSIONS = Symbol('draftPromptOmissions');
export const WRITTEN_DRAFT_FIELDS = Symbol('writtenDraftFields');
export const WRITTEN_SHOT_IDS = Symbol("writtenShotIds");
/** `opened`：写完那一刻，他左边开着的就是这一份（渲染层照实报，不是「该打开了」）。 */
export type DocumentRowReceipt = { notice?: string; changeId?: string; [SAVED_STORYBOARD_ROWS]?: SavedStoryboardRows; opened?: boolean; editEffects?: readonly GenerationEditEffect[] };

export type CheckedCanvasEdit = {
  shotId: string; nodeId: string; prior?: number; fields: Record<string, string | null>;
};
export type CanvasLandingEdit = CheckedCanvasEdit & { revision: number };

export type GenerationEditEffect = {
  shotId: string; nodeId: string; effect: "withheld" | "restored" | "running" | "kept"; revision?: number; fields?: string[];
  referenceCount?: number;
};
export function readEditEffects(value: unknown, ids?: ReadonlySet<unknown>): GenerationEditEffect[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): GenerationEditEffect[] => {
    const { shotId, nodeId, effect, revision, fields, referenceCount } = item ?? {};
    if (ids && !ids.has(shotId)) return [];
    if (typeof shotId !== "string" || typeof nodeId !== "string" || !["withheld", "restored", "running", "kept"].includes(effect)) return [];
    const kept = effect === "kept" && Array.isArray(fields) ? fields.filter(field => typeof field === "string") : [];
    const counted = kept.includes("references") && Number.isSafeInteger(referenceCount) && referenceCount >= 0;
    return [{ shotId, nodeId, effect, ...(typeof revision === "number" ? { revision } : {}), ...(kept.length ? { fields: kept } : {}),
      ...(counted ? { referenceCount } : {}) }];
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
    /** 落地这一笔自己写上去的格子；只给主进程记「见过」，不进回执。 */
    wrote?: readonly import('../agentCapabilities/seenWrite').LandedWrite[];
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
  | Readonly<{ state: "not_placed"; reason: "document_plan"; /** 读回执时才有：渲染层写完那一刻报的。 */ opened?: boolean }>
  | Readonly<{ state: "not_placed"; reason: "project_closed" | "not_landed" }>;

export function draftCanvasLandingOf(result: unknown): DraftCanvasLanding | { state: "edited"; updated: string[] } | undefined {
  // 只有本次写入的节点回执能证明投影。文稿 Run 缺节点号、或留着旧号，均不能替代它。
  const rows = isRecord(result) ? documentReceiptOf(result)?.[SAVED_STORYBOARD_ROWS] : undefined;
  if (rows?.some(row => row.projection)) return { state: "edited", updated: rows.flatMap(({ projection }) =>
    projection?.state === "updated" && projection.nodeId ? [projection.nodeId] : []) };
  const record = isRecord(result) && result[DRAFT_CANVAS_LANDING_KEY];
  if (!isRecord(record)) return undefined;
  if (record.state === "not_placed") {
    if (record.reason === "document_plan") return { state: "not_placed", reason: "document_plan", opened: documentReceiptOf(result as Record<string, unknown>)?.opened === true };
    return record.reason === "project_closed" || record.reason === "not_landed" ? { state: "not_placed", reason: record.reason } : undefined;
  }
  if (record.state !== "placed" || !Array.isArray(record.nodes) || typeof record.shotCount !== "number") return undefined;
  const nodes = record.nodes.flatMap(node => isRecord(node) && typeof node.shotId === "string" && typeof node.nodeId === "string"
    ? [{ shotId: node.shotId, nodeId: node.nodeId }] : []);
  const edges = Array.isArray(record.edges) ? record.edges.flatMap(edge =>
    isRecord(edge) && typeof edge.anchorNodeId === "string" && typeof edge.shotNodeId === "string"
      ? [{ anchorNodeId: edge.anchorNodeId, shotNodeId: edge.shotNodeId }] : []) : undefined;
  const editEffects = readEditEffects(record.editEffects);
  const sparse = readRemakePace(record.sparse);
  return { state: "placed", nodes, shotCount: record.shotCount, ...(edges ? { edges } : {}), ...(editEffects.length ? { editEffects } : {}), ...(sparse ? { sparse } : {}) };
}

/** 切得太稀：两边的数和下一步。说在起草的回执里，助手给用户看之前就能补。 */
const tooFewCuts = ({ seconds, shots, filmShots }: RemakePace): string =>
  ` Too few cuts: the film he gave you cuts ${filmShots} times in its first ${seconds}s, this one has ${shots} shots in ${seconds}s. Before showing it to him, split lines across more shots (at least ${Math.ceil(filmShots * LEAST_REMAKE_DENSITY)} cuts, counting cuts written inside one clip), each with its own framing and one visible action, not a person standing and talking.`;

/** 给模型转述的一句话（英文，对模型说、带下一步）。`undefined` = 宿主没报落地结果，回执就不提画布。 */
const KEPT_NOTICE = "The user's changes were kept on the canvas. Read the current node before describing or editing it.";
export function describeDraftCanvasLanding(
  landing: ReturnType<typeof draftCanvasLandingOf>,
  locale: UiActionLocale = "en",
): string | undefined {
  if (!landing) return undefined;
  if (landing.state === "edited") {
    const cards = landing.updated.length
      ? `Updated ${landing.updated.length} canvas card${landing.updated.length === 1 ? "" : "s"}.`
      : "No full canvas card update was confirmed.";
    return "Saved the document edits. " + cards + " See each shot for the actual changes. This edit did not start generation or incur a charge.";
  }
  if (landing.state === "placed") {
    if (landing.editEffects?.some(effect => effect.effect === "kept")) return KEPT_NOTICE + " This edit did not start generation or incur a charge.";
    const partial = landing.nodes.length < landing.shotCount
      ? ` Only ${landing.nodes.length} of the ${landing.shotCount} shots have a node so far; do not claim the rest are on the canvas.`
      : "";
    const edgeCount = landing.edges?.length ?? 0;
    const linked = edgeCount > 0
      ? ` ${edgeCount} anchor-to-video connection${edgeCount === 1 ? " is" : "s are"} on the canvas; do not draw those connections again.`
      : "";
    return `The draft is saved AND is already on the canvas: ${landing.nodes.length} node${landing.nodes.length === 1 ? "" : "s"} exist for it now and the user can see them. This edit did not start generation or incur a charge. Do not tell the user the canvas has no nodes, and do not create the same nodes again with canvas tools; edit the draft with update_shots and the nodes follow.${linked}${partial}${landing.sparse ? tooFewCuts(landing.sparse) : ""}`;
  }
  if (landing.reason === "document_plan") {
    const placeLabel = uiActionLabel("placeOnCanvas", locale);
    return `The plan is ${landing.opened ? "open in front of the user" : "one click away for the user, linked in this chat"}, so do not list its shots again: say only what you chose for them and what you still need. It is NOT on the canvas until the user clicks "${placeLabel}". This edit did not start generation or incur a charge.`;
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

/** 写进文稿方案的那份回执：新建、接着写、改镜头各在各的位置，读法只有这一处。 */
function documentReceiptOf(record: Record<string, unknown>): DocumentRowReceipt | undefined {
  return [record, record.storyboardExtended, record.storyboardSaved].find(
    (entry): entry is DocumentRowReceipt => isRecord(entry) && SAVED_STORYBOARD_ROWS in entry,
  );
}

/** 分镜方案写回执带的撤销编号（单份方案变动才发，多份混改不发以免只撤一半）。 */
export function draftChangeIdOf(result: unknown): string | undefined {
  if (!isRecord(result)) return undefined;
  if (Array.isArray(result.revised)) {
    const ids = result.revised.map(draftChangeIdOf).filter((id): id is string => Boolean(id));
    return ids.length === 1 ? ids[0] : undefined;
  }
  const record = isRecord(result.drafted) ? result.drafted : result;
  return documentReceiptOf(record)?.changeId;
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

function draftShotsFromResult(record: Record<string, unknown>): DraftShotLike[] {
  const op = record.operation;
  if (!isRecord(op)) return [];
  const multi = Array.isArray(op.shots) && op.shots.length > 0;
  const rows = multi ? op.shots as unknown[] : [{ candidate: op.candidate }];
  return rows.flatMap((entry, index): DraftShotLike[] => {
    if (!isRecord(entry)) return [];
    const candidate = asDraftCandidate(entry.candidate);
    if (!candidate) return [];
    const id = multi ? entry.shotId : candidate.candidateId;
    return [{ shotId: typeof id === "string" && id.trim() ? id.trim() : `shot-${index + 1}`, candidate,
      title: typeof entry.title === "string" ? entry.title.trim() : undefined,
      role: typeof entry.role === "string" ? entry.role : undefined,
      anchorKind: typeof entry.anchorKind === "string" ? entry.anchorKind : undefined,
      storyboard: isRecord(entry.storyboard) ? entry.storyboard as DraftShotLike["storyboard"] : undefined }];
  });
}

function formatParamPairs(entries: ReadonlyArray<readonly [string, unknown]>): string {
  return entries.map(([key, value]) => `${key}: ${JSON.stringify(value)}`).join(", ");
}

function shortQuote(shot: DraftShotLike): string {
  const raw = (shot.title || projectPromptForDisplay(shot.candidate.prompt ?? "", [])).replace(/\s+/g, " ").trim();
  if (!raw) return "";
  const clipped = raw.length > 36 ? `${raw.slice(0, 35)}…` : raw;
  return ` "${clipped}"`;
}

function missingSlotText(mode: ArchetypeMode, effective: Record<string, unknown>, counts: ReturnType<typeof slotCountsForMode>): string | undefined {
  const violation = validateModeConstraints(mode, effective, counts);
  // 素材槽没有视频时，只有通过同一份准入校验的源任务号才能补足。旧参数中的视频不算画布上的边。
  const task = taskSourceFor(mode);
  if (!violation && task?.enabled && (effective[task.key] || (task.alias && effective[task.alias]))) return undefined;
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
  const anchors = new Map(allShots.filter((item) => item.role === "anchor").map((item) => [item.shotId, item] as const));
  const demands: ReferenceDemand[] = [];
  const unresolvedExternalIds: string[] = [];
  const usedAnchorNodeIds = new Set<string>();
  for (const id of Array.isArray(anchorIds) ? anchorIds : []) {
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
  const edits = Array.isArray(record.editedShots) && record.editedShots.length ? record.editedShots : undefined;
  const rows = edits ?? (Array.isArray(record.changesets) ? record.changesets : []);
  return rows.flatMap(entry => {
    if (!isRecord(entry) || typeof entry.shotId !== "string" || !entry.shotId.trim()) return [];
    const fields = edits && Array.isArray(entry.changedFields) ? entry.changedFields : [];
    const changedFields = fields.filter((item): item is string => typeof item === "string" && !!item.trim());
    return [{ shotId: entry.shotId.trim(), changedFields, changeset: !edits ? entry : isRecord(entry.changeset) ? entry.changeset : undefined }];
  });
}

function semanticField(field: string) {
  const key = field.replace(/^parameters\./, "");
  if (SECONDS_KEYS.some(name => name === key)) return "durationSec";
  return ["modelId", "providerId", "mode", "modeId", "variantId", "derivedVideoAspectKey",
    "modelKey", "modelVendor", "archetype"].includes(key) ? "model" : key;
}

function retained(edit: GenerationEditEffect, key: string) {
  return !edit.fields || edit.fields.some(field => semanticField(field) === semanticField(key));
}

function formatEditDiff(entry: ReturnType<typeof editedShotsOf>[number], kept?: GenerationEditEffect): string {
  const parts = new Map(entry.changedFields.map(key => [key, key]));
  const changes = entry.changeset;
  for (const item of Array.isArray(changes?.changedParameters) ? changes.changedParameters : []) {
    if (isRecord(item) && typeof item.key === "string") parts.set(item.key, `${item.key}: ${JSON.stringify(item.before)} -> ${JSON.stringify(item.after)}`);
  }
  if (changes?.modelChanged && typeof changes.nextModel === "string") parts.set("model", `model: ${String(changes.previousModel ?? "")} -> ${changes.nextModel}`);
  if (kept) for (const key of parts.keys()) if (retained(kept, key)) parts.delete(key);
  return parts.size ? `${entry.shotId} [${[...parts.values()].join(", ")}]` : "";
}

function documentEdit(row: SavedStoryboardRows[number]) {
  const edit = row.projection;
  if (!edit) return "";
  const saved = row.written?.map(write => write.field).join(", ") || "none";
  const status = {
    updated: "updated", partial: "partly updated; check the other fields before generating",
    protected: "kept the user's edits", pending: "update not confirmed yet",
    missing: "no matching main card", ambiguous: "could not confirm a unique current card", unchanged: "no input changed",
  }[edit.state];
  const changed = edit.fields.length ? " (" + edit.fields.join(", ") + ")" : "";
  return ", document changes: " + saved + ", canvas" + (edit.nodeId ? " nodeId=" + edit.nodeId : "") + " " + status + changed;
}

export function writtenDraftFields(result: unknown): readonly import('../agentCapabilities/seenWrite').Evidence[] {
  if (!isRecord(result)) return [];
  if (Array.isArray(result.revised)) return result.revised.flatMap(writtenDraftFields);
  const record = isRecord(result.drafted) ? result.drafted : result;
  if (WRITTEN_DRAFT_FIELDS in record) {
    const writes = record[WRITTEN_DRAFT_FIELDS] as readonly import('../agentCapabilities/seenWrite').Evidence[];
    const landing = draftCanvasLandingOf(record);
    const effects = landing?.state === "placed" && landing.editEffects;
    return !effects ? writes : writes.filter(write => !effects.some(edit => edit.effect === "kept"
      && edit.shotId === write.target.at(-1) && retained(edit, write.field)));
  }
  return documentReceiptOf(record)?.[SAVED_STORYBOARD_ROWS]?.flatMap(row => row.written ?? []) ?? [];
}

function promptOmissionLines(record: Record<string, unknown>, rows: SavedStoryboardRows | undefined, kept: readonly GenerationEditEffect[]) {
  const lines: string[] = [];
  const omissions = rows ? rows.flatMap(row => row.omissions ?? [])
    : DRAFT_PROMPT_OMISSIONS in record ? record[DRAFT_PROMPT_OMISSIONS] as readonly import('../agentCapabilities/seenWrite').PromptOmission[] : [];
  if (omissions.length) {
    const written = writtenDraftFields(record);
    for (const { shotId, field, parts } of omissions) {
      if (kept.some(edit => edit.shotId === shotId && retained(edit, field))) continue;
      if (written.some(cell => cell.target.at(-1) === shotId && cell.field === field && cell.coverage === 'full')) {
        lines.push(shotId + ' ' + field + ' 原稿有、新稿没有 ' + JSON.stringify(parts));
      }
    }
  }
  return lines;
}

function availableOptionHintLines(record: Record<string, unknown>, result: unknown, show: boolean): string[] {
  if (!show) return [];
  const raw = isRecord(record.availableOptions)
    ? record.availableOptions
    : isRecord(result) && isRecord(result.availableOptions) ? result.availableOptions : undefined;
  if (!raw) return [];
  return Object.entries(raw).flatMap(([modelLabel, spec]) =>
    typeof spec === "string" && spec ? [`Allowed options for ${modelLabel}: ${spec}`] : []);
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
  const document = documentReceiptOf(record);
  const rows = document?.[SAVED_STORYBOARD_ROWS];
  const allShots = rows ? [] : draftShotsFromResult(record);
  const written = (record as { [WRITTEN_SHOT_IDS]?: readonly string[] })[WRITTEN_SHOT_IDS];
  const editedShots = editedShotsOf(record);
  const effectiveWritten = written?.length ? written : editedShots.map((entry) => entry.shotId);
  const ids = effectiveWritten.length && allShots.length > 1 ? new Set(effectiveWritten) : undefined;
  // 只报告实际写到的镜头。引用仍向完整的计划查，保留原来的镜号。
  const shots = allShots.flatMap((shot, index) => !ids || ids.has(shot.shotId) ? [{ shot, index }] : []);
  const id = operationId ?? operation.operationId;
  if (!rows?.length && shots.length === 0 && !id) return undefined;
  const landing = draftCanvasLandingOf(record);
  const adjustments = Array.isArray(record.adjustments) ? record.adjustments : isRecord(result) && Array.isArray(result.adjustments) ? result.adjustments : [];
  const nodeByShot = new Map(landing?.state === "placed" ? landing.nodes.map((node) => [node.shotId, node.nodeId] as const) : []);
  // 已经落在画布上的草稿：锚算不算参考，看画布上有没有那条边（创作者删了边 = 不再参考）；没落的草稿、以及宿主没报边的（老 Run / 重启后，edges 缺省）按计划里的意图数——「不知道」与「报了零条」不是一回事。
  const landingEdges = landing?.state === "placed" ? landing.edges : undefined;
  const connected = landingEdges ? new Set(landingEdges.map((edge) => `${edge.anchorNodeId}\u0000${edge.shotNodeId}`)) : undefined;
  const effects = document ? readEditEffects(document.editEffects) : readEditEffects(
    landing?.state === "placed" ? landing.editEffects : record.editEffects, ids);
  const kept = effects.filter(edit => edit.effect === "kept");
  const editDiffByShot = new Map(editedShots.map(entry => [entry.shotId, entry]));
  const lines = rows ? rows.map(row => {
    const model = row.modelId && row.providerId ? modelHandleOf({ vendor: row.providerId, modelId: row.modelId }) : row.modelId ?? "not selected";
    // 真会跑的那一档：行上点了哪档就是哪档，没点就如实说是这个模型的默认档。
    const picked = { variantId: row.variantId, modelId: row.modelId };
    const archetype = row.modelId ? resolveModelArchetype({ modelKey: row.modelId, vendorKey: row.providerId }, { variant: picked }) : null;
    const variant = archetype && resolveArchetypeVariant(archetype, picked)?.id;
    const facts = [
      `model=${model}`, variant && `variant=${variant}${row.variantId ? "" : " (model default)"}`, row.modeId ? `mode=${row.modeId}` : row.autoModeId && `mode=${row.autoModeId} (auto)`, row.aspect && `aspect=${row.aspect}`,
      row.durationSec && `durationSec: ${row.durationSec}`, `references=${row.references}`, row.anchors && `linkedCards=${row.anchors}`, row.cost && `cost=${row.cost}`,
      // 画幅前面已经说过；行里存的就是那一个时不再说第二遍。
      `savedParams={${formatParamPairs(Object.entries(row.parameters).filter(([key, value]) => key !== "aspect_ratio" || value !== row.aspect))}}`,
    ];
    const label = row.role === "anchor" ? "Anchor" : `Shot ${row.index}`;
    return `- ${label} ${JSON.stringify(row.title)} (shotId=${row.shotId}): ${facts.filter(Boolean).join(", ")}${documentEdit(row)}`;
  }) : shots.map(({ shot, index }) => {
    const { candidate } = shot;
    // 静帧的号就是它那一镜的号加 `-frame`（`shotStillId`）：标题写明，助手才知道一起 generate 哪几个。
    const label = shot.role !== "anchor" ? `Shot ${index + 1}` : isShotStill(shot) ? "Still" : `Anchor ${index + 1}`;
    const nodeId = nodeByShot.get(shot.shotId);
    const targetId = nodeId ? `shotId=${shot.shotId}, nodeId=${nodeId}` : `shotId=${shot.shotId}`;
    const preserved = kept.find(edit => edit.shotId === shot.shotId);
    const entry = editDiffByShot.get(shot.shotId);
    const editDiff = entry && formatEditDiff(entry, preserved);
    const diffSuffix = editDiff ? `, changed=${editDiff}` : "";
    if (preserved) {
      const count = preserved.referenceCount === undefined ? "" : `, references=${preserved.referenceCount}`;
      return `- ${label} (${targetId}): ${KEPT_NOTICE}${count}${diffSuffix}`;
    }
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
    const archetype = resolveModelArchetype(
      { modelKey: candidate.modelId, vendorKey: candidate.providerId },
      { variant: { variantId: candidate.variantId, modelId: candidate.modelId } },
    );
    if (!archetype || refsAreUnknown) {
      const explicitEntries = Object.entries(stored).filter(([, value]) => value !== undefined);
      const missing = anchorInfo.unresolvedExternalIds.length;
      const refText = refsAreUnknown
        ? `references=unknown${missing ? ` (${missing} external ref(s) not in this plan)` : " (references not reported)"}`
        : totalRefs === 0 ? "references=0 (none attached)" : `references=${totalRefs}`;
      const modeText = archetype && !candidate.modeId ? "effectiveMode=unknown (references not reported)" : `mode=${candidate.modeId ?? candidate.mode ?? "unknown"}`;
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
    const missing = modeResult.status === "needsInput" ? missingSlotText(effectiveMode, effectiveParams, counts) : undefined;
    const needsInput = missing ? `, NEEDS_INPUT: missing required ${missing} before generation` : "";
    return `- ${label}${shortQuote(shot)} (${targetId}): model=${modelHandle}, effectiveMode=${effectiveMode.id} (${effectiveMode.vendorTerm}), ${refText}, explicitParams={${formatParamPairs(explicitEntries)}}, defaultedParams={${formatParamPairs(defaultedEntries)}}${needsInput}${diffSuffix}`;
  });
  const placed = !kept.length && shots.length > 0 && shots.every(({ shot }) => nodeByShot.has(shot.shotId));
  const heading = `${placed ? "Landed" : "Saved"} draft summary`;
  const changed = adjustments.flatMap(item => {
    if (!isRecord(item)) return [];
    const { shotId, field, requested, applied, reason } = item;
    if (typeof field !== "string" || kept.some(edit => (typeof shotId !== "string" || edit.shotId === shotId) && retained(edit, field))) return [];
    return [`Changed to fit: ${typeof shotId === "string" ? shotId + " " : ""}${field} ${JSON.stringify(requested)} -> ${JSON.stringify(applied)}${typeof reason === "string" && reason ? ` (${reason})` : ""}`];
  });
  const unused = Array.isArray(record.clearedParameters) ? record.clearedParameters.flatMap(key => {
    if (typeof key !== "string") return [];
    const sources = editedShots.filter(({ changeset }) => Array.isArray(changeset?.clearedParameters) && changeset.clearedParameters.includes(key));
    if (sources.length && sources.every(row => kept.some(edit => edit.shotId === row.shotId && retained(edit, key)))) return [];
    return [`Not used: ${key} (${key === "keyframe" ? "an image has no first frame" : "not available for this shot or model"})`];
  }) : [];
  const optionHints = availableOptionHintLines(record, result, changed.length > 0 || unused.length > 0);
  const outcomes = effects.filter(edit => edit.effect !== "kept").map(({ shotId, nodeId, effect }) => `${shotId} (${nodeId}): ` + (effect === "withheld"
    ? "The queued request no longer matches and will not be sent. It was not charged. Start a new generation request if this edited version should be generated."
    : effect === "restored" ? "The original settings are back. The previously approved request is queued again and will be charged when sent."
    : "Generation is already in progress. The edit applies to the next run."));
  if (Array.isArray(record.modelDeviatesFromUserDefault)) {
    for (const item of record.modelDeviatesFromUserDefault) if (isRecord(item)) {
      const { shotId, used, userDefaultName, usedName } = item;
      lines.push("Model change: " + JSON.stringify({ shotId, used, userDefaultName, usedName }));
    }
    if (typeof record.defaultDeviationNote === "string") lines.push(record.defaultDeviationNote);
  }
  lines.push(...promptOmissionLines(record, rows, kept));
  for (const note of [record.note, !kept.length && record.notice, document !== record && document?.notice]) if (typeof note === "string") lines.push(note);
  const handleLine = typeof id === "string" && id ? `Tool arguments (internal, not shown in UI): operationId=${id}` : undefined;
  return [heading, ...lines, ...changed, ...unused, ...optionHints, ...(changed.length || unused.length ? ["Tell the user in one sentence."] : []), ...outcomes, ...(handleLine ? [handleLine] : [])].join("\n");
}
