// 能力核 · 助手写分镜表的一行：这一行存不存方式、参数按哪种方式核。
// 方式只有一个算法（行的主人 `resolveShotModeFromInputs`）。行上、报价、发出去时都现算，所以没人点过名的方式不写进行里；
// 这里拿同一个答案去核参数——核的和发的各算一份，参数就会按文生核、按图生发。
import { referenceDemandsForCandidate } from "../shared/canvas/edgeAdmission";
import type { ModelArchetype } from "../shared/modelArchetypes";
import { inputSlotsForMode, modeForInputs, type ModeInput } from "../shared/modelArchetypes/modeForInputs";
import { resolveShotModeFromInputs, shotInputsForMode, statedShotMode, type ShotModeResolutionInput } from "../shared/storyboard/shotFrameResolver";
import { applyLegacyKeyframePatch, type LegacyKeyframeInput, type ShotFrameFields } from "../shared/storyboard/shotFrames";
import { storyboardReferenceSlot } from "../shared/storyboard/storyboardSubjectAdapter";
import type { ArchetypeMode } from "../shared/videoCapabilities/types";
import type { PlanCandidate } from "./executionContract";
import type { DraftParameterAdjustment } from "./generationAuthoredSettings";

/** 这一行上放着的东西：画面、首尾选择、参考。 */
export type RowInputs = ShotFrameFields & Pick<ShotModeResolutionInput, "referenceBindings">;

export type SettledRow = {
  /** 这一行这次按它发：参数、报价都照它核。 */
  mode: ArchetypeMode;
  /** 写进行里的方式：点过名、又收得了这一镜画面的才有；没有 = 自动。 */
  modeId: string | undefined;
  /** 助手给的参考，各自写明落哪一格。没说用途的图在只收首尾帧的方式里就是首尾帧。 */
  references: PlanCandidate["references"];
  /** 行上别的输入（画面，和这次没重发的参考）：判必填、判收不收得下都要算上。这个方式什么都不收就没有。 */
  inputs: ModeInput[];
  /** 还有要先出的画面：它跟这一镜的画幅走，视频这边没有画幅可选，写着的画幅也还有用。 */
  pendingPicture: boolean;
  /** 点名的（或原来存着的）方式这次不作数：回执照实说。 */
  adjustment?: DraftParameterAdjustment;
};

const bindingsOf = (references: PlanCandidate["references"]): NonNullable<RowInputs["referenceBindings"]> =>
  Object.fromEntries([...new Set(references.map(storyboardReferenceSlot))].map((slot) =>
    [slot, references.filter((reference) => storyboardReferenceSlot(reference) === slot).map(({ assetId }) => ({ url: assetId }))]));

/** 没点名（或点名的不采用）就由行的主人现算；给了新参考就换掉行上原来的，没给照行上的算。 */
export function settleRowMode(
  archetype: ModelArchetype,
  choice: Parameters<typeof statedShotMode>[1],
  row: RowInputs,
  references?: PlanCandidate["references"],
): SettledRow {
  const { kept, refused } = statedShotMode(archetype, choice, references ? { ...row, referenceBindings: bindingsOf(references) } : row);
  const placed = references && !row.frames?.length ? placeReferences(archetype, kept, references) : references ?? [];
  const shot: ShotModeResolutionInput = {
    ...row, shotKind: "video", modeId: kept?.id,
    ...(references ? { referenceBindings: bindingsOf(placed) } : {}),
  };
  const { mode, frameDisplay } = resolveShotModeFromInputs(archetype, shot);
  const settled = mode ?? archetype.modes[0]!;
  return {
    mode: settled, modeId: kept?.id, references: placed,
    inputs: settled.slots.length ? shotInputsForMode(archetype, references ? { ...shot, referenceBindings: undefined } : shot, frameDisplay) : [],
    pendingPicture: Boolean(row.frames?.some(({ source }) => source.kind === "generate")),
    ...(refused ? { adjustment: { field: "modeId", requested: refused.as, applied: settled.id,
      reason: "that mode takes no picture and this shot has one" } }
      // 刚写的首帧图存下了，这个方式却收不了它：不画也不发。不说，它会告诉用户片子从这张图开始。
      : !choice.hadPictures && row.frames?.length && frameDisplay.capability.maxFrames === 0 ? { adjustment: { field: "firstFramePrompt", requested: "first frame", applied: null,
        reason: `"${settled.id}" takes no picture, so the first frame is saved but not generated or sent` } } : {}),
  };
}

/** 改一行：先把这次的首帧图折进去，再定方式。`before` = 改之前这一行按哪种方式发（换了模型就没有）。 */
export function settleRevisedRow(
  archetype: ModelArchetype,
  saved: RowInputs & { modeId?: string; sameModel: boolean },
  change: { modeId?: string; keyframe?: LegacyKeyframeInput; references?: PlanCandidate["references"] },
): SettledRow & { before?: ArchetypeMode; row: RowInputs } {
  const { modeId, sameModel, ...inputs } = saved;
  const row = { ...inputs, ...(change.keyframe ? applyLegacyKeyframePatch(inputs, change.keyframe) : {}) };
  const choice = { named: change.modeId, saved: sameModel ? modeId : undefined, hadPictures: Boolean(inputs.frames?.length) };
  return {
    ...settleRowMode(archetype, choice, row, change.references), row,
    ...(sameModel ? { before: resolveShotModeFromInputs(archetype, { ...inputs, shotKind: "video", modeId }).mode ?? undefined } : {}),
  };
}

/** 有画面时首尾帧归画面；没有画面，没说用途的图落进这个方式真有的那一格（只收首帧的模型就当首帧）。 */
function placeReferences(archetype: ModelArchetype, kept: ArchetypeMode | undefined, references: PlanCandidate["references"]): PlanCandidate["references"] {
  const inputs = referenceDemandsForCandidate(references);
  const slots = inputSlotsForMode(kept ?? modeForInputs(archetype, inputs, null).mode, inputs);
  return references.map((reference, index) => {
    const slot = slots[index];
    return slot === "first_frame" || slot === "last_frame" ? { ...reference, role: slot } : reference;
  });
}
