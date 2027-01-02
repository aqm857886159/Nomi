/**
 * 发送前拒收的原话（taskParams.applyHeadlessParamDefaults 第 ④ 步判出违例后，在这里拼给人看的话）。
 * 判定本身只在 crossFieldConstraints.validateModeConstraints；这里只管「怎么说」：按槽名说缺什么，并点名现有输入能用的方式。
 */
import { desktopT } from "../desktopStrings";
import { PreSendError, type DefiniteSendRefusal } from "../shared/generationDefiniteSendRefusal";
import type { ArchetypeMode, ArchetypeReferenceSlotKind, ModelArchetype } from "../shared/modelArchetypes/types";
import { modeThatFitsInputs, type ModeConstraintViolation, type ReferenceCounts } from "../shared/videoCapabilities/crossFieldConstraints";

/**
 * 发送前拒收：方式要的输入请求里没有。`code` 供机读（尺子、Agent 回执）；原话给人看。
 * `fitsModeId`：原话后半句点名的方式号（没点名 = undefined），和句子同一次算出，供测试和机读方按号取，不从句子里抠字。
 */
export class ModeInputMissingError extends Error implements DefiniteSendRefusal {
  readonly code = "mode_input_missing";
  readonly definiteSendRefusal = true as const;
  constructor(message: string, readonly fitsModeId?: string) {
    super(message);
  }
}

/** 发送前拒收：素材给了，但当前这家的请求里没有这个方式要的那一族素材的位置（发出去一定丢素材）。`fitsModeId` 同上。 */
export class ModeRouteMissingError extends Error implements DefiniteSendRefusal {
  readonly code = "mode_route_missing";
  readonly definiteSendRefusal = true as const;
  constructor(message: string, readonly fitsModeId?: string) {
    super(message);
  }
}

function slotName(mode: ArchetypeMode, kind: ArchetypeReferenceSlotKind): string {
  const label = mode.slots.find((slot) => slot.kind === kind)?.label ?? "";
  // 英文轨按槽的种类说；编辑 / 续写方式里的视频是被改的那段「源视频」，不是参考视频（中文轨用档案的槽名，本来就写着源视频）。
  const spoken: ArchetypeReferenceSlotKind | "source_video" = kind === "video_ref" && mode.intent === "edit" ? "source_video" : kind;
  return desktopT("modeInput.slotName", { label, kind: desktopT(`modeInput.slotKind.${spoken}`) });
}

/** 这个方式收的几种参考，说成「一张图、一段视频或一段声音」；种类只从槽声明取。 */
function referenceChoices(mode: ArchetypeMode): string {
  const media = (kind: ArchetypeReferenceSlotKind) => kind.startsWith("video") || kind === "source_video" ? "video" : kind.startsWith("audio") ? "audio" : "image";
  const names = [...new Set(mode.slots.map((slot) => media(slot.kind)))].map((name) => desktopT(`modeInput.oneOf.${name}`));
  const last = names.pop() ?? "";
  return names.length ? `${names.join(desktopT("modeInput.comma"))}${desktopT("modeInput.or")}${last}` : last;
}

/**
 * 首尾帧方式放不下多出来的普通参考图（外部助手那条路）。点名与「点名即可用」同一个推导（modeThatFitsInputs）；
 * 点到的方式没有首帧格时，要一起说明首帧那张改按参考图给，否则原样换个方式号还是会被拒。
 */
export function frameModeReferenceRefusal(archetype: ModelArchetype | null, mode: ArchetypeMode, counts: ReferenceCounts, positions: readonly number[]): string {
  const fits = archetype ? modeThatFitsInputs(archetype, mode, counts) : undefined;
  const takes = mode.slots.map((slot) => slotName(mode, slot.kind)).join(desktopT("modeInput.comma"));
  const message = desktopT("modeInput.referenceNoRoom", { mode: mode.vendorTerm, takes, positions: positions.join(desktopT("modeInput.comma")) });
  if (!fits) return message;
  const keepsFrame = fits.slots.some((slot) => slot.kind === "first_frame");
  return `${message}${desktopT(keepsFrame ? "modeInput.fitsMode" : "modeInput.fitsModeFrameAsReference", { mode: fits.vendorTerm, modeId: fits.id })}`;
}

/** 违例 → 拒收错误（缺输入类是确定拒收，带 code；参数组合 / 参考合计沿用原来的普通错误）。 */
export function modeInputRefusal(archetype: ModelArchetype, mode: ArchetypeMode, counts: ReferenceCounts, violation: ModeConstraintViolation): Error {
  const fits = modeThatFitsInputs(archetype, mode, counts);
  const hint = fits ? desktopT("modeInput.fitsMode", { mode: fits.vendorTerm, modeId: fits.id }) : "";
  const refuse = (message: string): Error => new ModeInputMissingError(`${message}${hint}`, fits?.id);
  switch (violation.kind) {
    case "slotUnrouted":
      return new ModeRouteMissingError(`${desktopT("modeInput.routeMissing", { mode: mode.vendorTerm, slot: slotName(mode, violation.slot) })}${hint}`, fits?.id);
    case "referenceMissing":
      return refuse(desktopT("modeInput.referenceMissing", { choices: referenceChoices(mode) }));
    case "slotMissing":
      return refuse(desktopT("modeInput.slotMissing", { slot: slotName(mode, violation.slot) }));
    case "companionMissing":
      return refuse(desktopT("modeInput.companionMissing", {
        slot: slotName(mode, violation.slot),
        companions: violation.companions.map((kind) => slotName(mode, kind)).join(desktopT("modeInput.or")),
      }));
    case "excluded":
      return refuse(desktopT("modeInput.excluded", {
        slot: slotName(mode, violation.slot),
        others: violation.others.map((kind) => slotName(mode, kind)).join(desktopT("modeInput.or")),
      }));
    case "optionNeedsSlot": {
      const control = mode.params.find((candidate) => candidate.key === violation.key);
      const option = control?.options.find((candidate) => String(candidate.value) === String(violation.value));
      return refuse(desktopT("modeInput.optionNeedsSlot", {
        parameter: violation.key, parameterLabel: control?.label ?? violation.key,
        value: String(violation.value), valueLabel: option?.label ?? String(violation.value),
        slot: slotName(mode, violation.slot),
      }));
    }
    case "parameter":
      // eslint-disable-next-line pre-send-reason/no-restricted-syntax -- 这一类按参数拒收的原话显示
      return new Error(desktopT("modelConstraints.parameterCombination", { parameter: violation.key }));
    case "references":
      return new PreSendError("reference-limit-exceeded", desktopT("modelConstraints.referenceTotal", { max: violation.max }), {
        max: String(violation.max), count: String(violation.count ?? Object.values(counts).reduce((sum, value) => sum + (value ?? 0), 0)),
      });
  }
}
