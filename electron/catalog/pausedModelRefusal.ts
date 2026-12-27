import { desktopT } from "../desktopStrings";
import { PreSendError } from "../shared/generationDefiniteSendRefusal";
import { isModelPaused } from "../update/pausedFeatures";
import { readCatalog } from "./catalogStore";

/** 名单停住的模型不许再发新的一笔。什么都还没发出去、没花钱，带码抛出，界面给的是「换一个」。 */
export function refusePausedModel(vendorKey: string, modelKey: string): void {
  if (!isModelPaused(vendorKey, modelKey)) return;
  const subject = readCatalog().models.find((row) => row.vendorKey === vendorKey && row.modelKey === modelKey)?.labelZh?.trim() || modelKey;
  throw new PreSendError("model-paused", `${subject}: ${desktopT("catalog.modelPaused")}`, { subject });
}
