// 「哪几样功能、哪个模型暂时停用，哪次更新不推给这台电脑」只在这里答。名单从哪来、多久取一次在 pausedFeaturesFeed.ts。
//
// 停的只是「开新的」：正在跑的活照常跑完落地，花了的钱照常结算，取消和查看都不问这里。
// 拿不准一律当没停：没取到过、存着的超过一天、电脑的钟对不上，都照常能用。
import { NOTHING_PAUSED, type PausableFeature, type PausedList } from "../shared/contracts/pausedFeatures";

/** 一直连不上时，上一次取到的名单最多再管这么久。 */
export const PAUSED_LIST_MAX_AGE_MS = 24 * 60 * 60 * 1000;

let adopted: Readonly<{ list: PausedList; fetchedAt: number }> | null = null;
let announced = JSON.stringify(NOTHING_PAUSED);
const listeners = new Set<() => void>();

/** 此刻算数的那一份。 */
export function pausedNow(): PausedList {
  if (!adopted) return NOTHING_PAUSED;
  const age = Date.now() - adopted.fetchedAt;
  return age >= 0 && age <= PAUSED_LIST_MAX_AGE_MS ? adopted.list : NOTHING_PAUSED;
}

export function isFeaturePaused(feature: PausableFeature): boolean {
  return pausedNow().pausedFeatures.includes(feature);
}

/** 这一家的这个模型是不是停了。界面和助手不直接问：它们读目录行上的可用性（`model_paused`）。 */
export function isModelPaused(vendorKey: string, modelKey: string): boolean {
  return pausedNow().pausedModels.some((paused) => paused.vendor === vendorKey && paused.model === modelKey);
}

/** 这一版是不是不推给这台电脑。 */
export function isUpdateHeld(version: string): boolean {
  return pausedNow().heldUpdates.some((held) => held.version === version
    && (held.platform === undefined || held.platform === process.platform)
    && (held.arch === undefined || held.arch === process.arch));
}

export function adoptPausedList(list: PausedList, fetchedAt: number): void {
  adopted = { list, fetchedAt };
  announcePausedChange();
}

/** 算数的那一份和上次说的不一样了就通知一声。过了一天自己作废也算变化，所以取不到时也要叫一次。 */
export function announcePausedChange(): void {
  const current = JSON.stringify(pausedNow());
  if (current === announced) return;
  announced = current;
  for (const listener of listeners) listener();
}

export function onPausedChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
