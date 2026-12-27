import { refuseGeneration } from "../capabilityCore/transportFailure";
import { desktopT } from "../desktopStrings";
import { modelHandleOf } from "../shared/agentCapabilities/modelHandle";
import { PreSendError } from "../shared/generationDefiniteSendRefusal";
import { isModelPaused } from "../update/pausedFeatures";
import { readCatalog } from "./catalogStore";

/** 名单停住的模型不许再发新的一笔（付费闸 `admitApprovedRequest` 上核）。什么都还没发出去、没花钱，带码抛出，界面给的是「换一个」。 */
export function refusePausedModel(vendorKey: string, modelKey: string): void {
  if (!isModelPaused(vendorKey, modelKey)) return;
  const subject = readCatalog().models.find((row) => row.vendorKey === vendorKey && row.modelKey === modelKey)?.labelZh?.trim() || modelKey;
  throw new PreSendError("model-paused", `${subject}: ${desktopT("catalog.modelPaused")}`, { subject });
}

/** 同一条规矩，拒的是助手还在起草、要摆付款卡的那一刻：带闭合原因，它才说得出是停用、去问他换哪个。 */
export function refusePausedCandidate({ providerId, modelId }: { providerId: string; modelId: string }): void {
  if (isModelPaused(providerId, modelId)) refuseGeneration({ code: "model_paused", model: modelHandleOf({ vendor: providerId, modelId }) });
}
