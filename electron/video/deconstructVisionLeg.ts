// 拆解「读图腿」用哪个模型——唯一的解析点（与转写腿 `resolveTranscribeLeg` 同形：显式身份 + 软偏好 + 自动）。
//
// 2026-10-11 用户走查第 1 条：读图腿原来只有「自动挑目录序第一个能读图的」一条路——用户只连了一家免费限流的就必中它，
// 逐镜撞 429，既换不了模型也看不到原话。三种来源，按优先级：
//   · requested（显式）：用户在拆解栏选的。**解不出、或它声明不能读图，就整次拒绝**，绝不悄悄回落到别家——
//     「我选了 A，它偷偷用了 B 并扣了 B 的钱」是这条路上最糟的失败（同转写腿的规矩）。
//   · preferred（软偏好）：渲染层带来的「用户在 Agent 面板里选的脑」。**只要它此刻可用、又不是「不能读图」就采用**，
//     否则当没给——软偏好从不报错、也不拦路。
//   · 都没有：自动挑（`resolveTextBrainKeys({preferImageInput})`）；挑出的第一名都是「不能」= 没有读图模型。
// 能不能读图的判据是现成的三态 `modelImageInputSupport`（能 / 不能 / 不知道，只认声明），三条来源用同一个、
// 都只拒「不能」——「不知道」交给真后端（2026-10-27：此前显式点名不核能力，点了纯文本模型照样报价、逐镜调用）。
// 可用性是现成的 `findExecutableModel`；这里不另写第二份。
import { findExecutableModel } from "../catalog/executableModel";
import { readCatalog } from "../catalog/catalogStore";
import { catalogModelAvailability } from "../catalog/catalogModelAvailability";
import { modelImageInputSupport, type ImageInputSupport } from "../ai/agentUserContent";
import { resolveTextBrainKeys, TextModelUnavailableError } from "../ai/textBrainResolver";
import { PreSendError } from "../shared/generationDefiniteSendRefusal";
import { quoteFinalRequest } from "../ai/onboarding/vendorPricePreview";
import { ledgerShotPriceOf } from "../shared/contracts/shotPricingRule";
import { deconstructVisionRequest, type VisionPreclickObservation } from "../shared/canvas/shotTable";

export type VisionLegIdentity = { vendorKey: string; modelKey: string };

/** payload 来自 IPC（未经 schema）：两段必须是非空字符串。 */
function cleanIdentity(value: unknown): VisionLegIdentity | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { vendorKey, modelKey } = value as { vendorKey?: unknown; modelKey?: unknown };
  return typeof vendorKey === "string" && vendorKey.trim() && typeof modelKey === "string" && modelKey.trim()
    ? { vendorKey: vendorKey.trim(), modelKey: modelKey.trim() }
    : undefined;
}

/** 解出一行此刻可执行的 text 模型，带上它的读图三态；用不了就照 `findExecutableModel` 原样抛。 */
function executableTextModel(identity: VisionLegIdentity): { leg: VisionLegIdentity; imageInput: ImageInputSupport } {
  const state = readCatalog("shared");
  const { vendor, model } = findExecutableModel(identity.vendorKey, identity.modelKey, "text", state);
  // An unavailable exact row must never be resolved as another row whose alias happens to match.
  const exact = state.models.find(row => row.vendorKey === identity.vendorKey && row.modelKey === identity.modelKey);
  const selected = exact ?? model;
  const availability = catalogModelAvailability(state, selected);
  if (!availability.usable) throw new TextModelUnavailableError(availability.reason, vendor.key, selected.modelKey, selected.labelZh);
  if (selected.modelKey !== model.modelKey) throw new TextModelUnavailableError("model_incompatible", vendor.key, selected.modelKey, selected.labelZh);
  return { leg: { vendorKey: vendor.key, modelKey: model.modelKey }, imageInput: modelImageInputSupport(model) };
}

/** 用不了就抛，原因带着码：点名的那个为什么用不了，或者一个能读图的都没有。 */
export function resolveVisionLeg(raw: { requested?: unknown; preferred?: unknown; shown?: unknown }): VisionLegIdentity {
  const leg = chooseVisionLeg(raw);
  if (raw.shown !== undefined) {
    const shown = cleanIdentity(raw.shown);
    if (shown?.vendorKey !== leg.vendorKey || shown?.modelKey !== leg.modelKey) {
      throw new PreSendError("price-changed", "The vision model changed after the estimate was shown; nothing was sent");
    }
  }
  return leg;
}

/** 首拆按钮只显示目录授权逐镜数，绑定这次解析的地址；估不出价格也认得出身份。 */
export function quoteVisionPreclick(raw: { requested?: unknown; preferred?: unknown }): VisionPreclickObservation {
  const vision = resolveVisionLeg(raw);
  const quote = quoteFinalRequest({ vendorKey: vision.vendorKey, request: deconstructVisionRequest(vision.modelKey, "") }, readCatalog("shared"));
  return { ...vision, price: ledgerShotPriceOf(quote) };
}

function chooseVisionLeg(raw: { requested?: unknown; preferred?: unknown }): VisionLegIdentity {
  const input = { requested: cleanIdentity(raw.requested), preferred: cleanIdentity(raw.preferred) };
  if (raw.requested !== undefined && !input.requested) {
    throw new PreSendError("unfit-model", "The selected vision model identity is incomplete", { context: "vision" });
  }
  if (input.requested) {
    const { leg, imageInput } = executableTextModel(input.requested);
    if (imageInput === "unsupported") {
      throw new PreSendError("unfit-model", `Model does not accept image input: ${leg.modelKey}`, { subject: leg.modelKey, context: "vision" });
    }
    return leg;
  }
  if (input.preferred) {
    try {
      const { leg, imageInput } = executableTextModel(input.preferred);
      if (imageInput !== "unsupported") return leg;
    } catch {
      /* 软偏好用不了：当没给，走自动 */
    }
  }
  const brain = resolveTextBrainKeys({ preferImageInput: true });
  // 带图选型把「不能」排在最后：第一名就是「不能」，目录里就没有能（或可能能）读图的文本模型。
  const auto = brain && executableTextModel({ vendorKey: brain.vendor, modelKey: brain.modelKey });
  if (!auto || auto.imageInput === "unsupported") throw new PreSendError("unfit-model", "No text model accepts image input", { context: "noVision" });
  return auto.leg;
}
