/**
 * 一镜的静帧在画布草稿里怎么落：起草时给一镜写了首帧提示词，方案里就多一张图，人物卡和产品图照那一镜的，
 * 出好了接回那一镜当参考。以前这段提示词只存在镜头上，画布草稿没有人拿它出图——助手说「静帧写好了」，画布上什么都没多。
 *
 * 静帧自己一行之后，它的提示词就只住那一行，镜头上不再留第二份；改稿也改那一行。
 * 文稿方案不走这里：分镜表自己给一镜建首帧（`storyboardPlan.buildShotRowNodes`）。
 */
import { ASPECT_RATIO_SEMANTIC_KEY } from "../shared/aspectRatioValue";
import type { StoryboardAuthorFields } from "../shared/agentCapabilities/generationPlanSchemas";
import { SHOT_STILL_KIND, shotStillId } from "../shared/visualAnchorKind";
import type { PlanCandidate } from "./executionContract";
import { hostAssignedSubjectIds, type GenerationOperationDraftShot } from "./mcpGenerationMultiShot";
import type { ResolveAssetReferenceIdentity } from "./semanticGenerationCandidate";
import { refuseArgument } from "./transportFailure";

type Fields = Record<string, unknown> & { storyboard?: StoryboardAuthorFields; references?: unknown; parameters?: Record<string, unknown> };
type Still = NonNullable<StoryboardAuthorFields["keyframe"]>;
type PlanRow = Readonly<{ shotId: string; role?: string; anchorIds?: readonly string[]; candidate: Pick<PlanCandidate, "references" | "parameters"> }>;
type AssetKind = ResolveAssetReferenceIdentity;

const isFields = (value: unknown): value is Fields => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const written = (still: Still | undefined): still is Still & { prompt: string } => still?.enabled !== false && Boolean(still?.prompt?.trim());

/** 静帧照着的只有图：参考视频、参考声音留给镜头自己。 */
const pictures = (references: unknown, kindOf: AssetKind): unknown[] =>
  (Array.isArray(references) ? references : []).filter((item) => {
    const kind = (item as { kind?: string }).kind ?? kindOf(String((item as { assetId?: unknown }).assetId))?.kind;
    return kind === undefined || kind === "image";
  });

const SHAPE_KEYS = [ASPECT_RATIO_SEMANTIC_KEY, "aspect_ratio", "size", "ratio"];
/** 静帧和它那一镜同一个画幅。 */
function sameShape(parameters: Record<string, unknown> | undefined) {
  const shape = SHAPE_KEYS.map((key) => parameters?.[key]).find((value) => typeof value === "string" && /^\d+:\d+$/.test(value));
  return shape ? { [ASPECT_RATIO_SEMANTIC_KEY]: shape } : {};
}

const chosenModel = ({ modelKey, modelVendor, modeId }: Still) => ({
  ...(modelKey && { modelId: modelKey }), ...(modelVendor && { providerId: modelVendor }), ...(modeId && { modeId }),
});

function stillRow(shotId: string, still: Still & { prompt: string }, like: { references: unknown; cards: readonly string[]; parameters?: Record<string, unknown> }, kindOf: AssetKind): Fields {
  const references = pictures(like.references, kindOf);
  return {
    shotId: shotStillId(shotId), role: "anchor", anchorKind: SHOT_STILL_KIND, prompt: still.prompt,
    ...chosenModel(still), taskKind: references.length || like.cards.length ? "image_edit" : "text_to_image", references,
    parameters: { ...sameShape(like.parameters), ...still.params },
    ...(like.cards.length ? { storyboard: { anchorIds: [...like.cards] } } : {}),
  };
}

/** 起草 / 补镜：写了首帧提示词的镜，后面跟着它的静帧。号先发好，静帧才说得出自己是哪一镜的。 */
export function withShotStills(params: Record<string, unknown>, previous: readonly GenerationOperationDraftShot[], kindOf: AssetKind): Record<string, unknown> {
  const rows = params.shots;
  const stillOf = (row: unknown) => isFields(row) && row.role !== "anchor" && written(row.storyboard?.keyframe) ? row.storyboard.keyframe : undefined;
  if (!Array.isArray(rows) || !rows.some(stillOf)) return params;
  const ids = hostAssignedSubjectIds(rows, previous);
  const stills: Fields[] = [];
  const shots = rows.map((row: Fields, index) => {
    const shotId = ids[index]!, still = stillOf(row);
    if (!still) return isFields(row) ? { ...row, shotId } : row;
    const { keyframe: _moved, ...story } = row.storyboard!;
    const cards = story.anchorIds ?? [];
    stills.push(stillRow(shotId, still, { references: row.references, cards, parameters: row.parameters }, kindOf));
    return { ...row, shotId, storyboard: { ...story, anchorIds: [shotStillId(shotId), ...cards] } };
  });
  return { ...params, shots: [...shots, ...stills] };
}

type Edit = { shotId: string; patch: Fields };

/**
 * 改稿：首帧提示词改到静帧那一行上，原来没有静帧的补一张；换了人物、产品图或画幅，静帧跟着换。
 * 换人物时静帧那条参考也留着（「换成谁」是整份重写，不能顺手把静帧摘掉）。
 */
export function withStillEdits(plan: readonly PlanRow[], params: Record<string, unknown>, kindOf: AssetKind): { params: Record<string, unknown>; added: Fields[] } {
  const batch = Array.isArray(params.patches);
  const edits = (batch ? params.patches : [{ shotId: params.shotId, patch: params.patch }]) as Edit[];
  const rows = new Map(plan.map((row) => [row.shotId, row]));
  const added: Fields[] = [];
  const next = edits.flatMap((edit): Edit[] => {
    const row = rows.get(edit.shotId);
    if (!row || row.role === "anchor" || !isFields(edit.patch)) return [edit];
    const { storyboard, ...patch } = edit.patch;
    const { keyframe: still, ...story } = storyboard ?? {};
    const stillId = shotStillId(edit.shotId), existing = rows.has(stillId);
    if (!still && !existing) return [edit];
    const cards = story.anchorIds;
    if (!existing) {
      if (!written(still)) refuseArgument(`${edit.shotId} has no still yet. Next: send firstFramePrompt with the model.`, { field: "firstFramePrompt" });
      const like = { references: patch.references ?? row.candidate.references, cards: cards ?? row.anchorIds ?? [], parameters: { ...row.candidate.parameters, ...patch.parameters } };
      added.push(stillRow(edit.shotId, still, like, kindOf));
      return [{ shotId: edit.shotId, patch: { ...patch, storyboard: { ...story, anchorIds: [stillId, ...like.cards] } } }];
    }
    const shape = sameShape(patch.parameters);
    const follow: Fields = {
      ...(still?.prompt && { prompt: still.prompt }), ...(still && chosenModel(still)),
      ...(patch.references !== undefined && { references: pictures(patch.references, kindOf) }),
      ...((Object.keys(shape).length || still?.params) && { parameters: { ...shape, ...still?.params } }),
      ...(cards && { storyboard: { anchorIds: cards } }),
    };
    const own: Fields = { ...patch, ...(Object.keys(story).length && { storyboard: { ...story, ...(cards && { anchorIds: [stillId, ...cards] }) } }) };
    return [
      ...(Object.keys(own).length ? [{ shotId: edit.shotId, patch: own }] : []),
      ...(Object.keys(follow).length ? [{ shotId: stillId, patch: follow }] : []),
    ];
  });
  // 没有一处碰到静帧：这一次改稿原样过去，单镜草稿的地址写法不动。
  if (!added.length && next.length === edits.length && next.every((edit, index) => edit === edits[index])) return { params, added };
  const { shotId: _one, patch: _single, ...rest } = params;
  return { params: { ...rest, patches: next }, added };
}
