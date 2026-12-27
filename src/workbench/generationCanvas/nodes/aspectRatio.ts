// 画布和磁盘上的节点按同一组键和输入边读比例。只有选项的展示顺序属于界面。
import { isAutoOptionValue, normalizeAspectRatioToWH } from '../../../../electron/shared/aspectRatioValue'
export { nodeAspectRatioValue, readNodeAspectRatio, collectInputAspectRatios, isAspectInputEdgeMode } from '../../../../electron/shared/canvas/videoAspectSeed'

/** 常用比例的展示优先序（2026-07-17 用户拍板：常用的排最上，16:9 领头）。不在表内的保持声明序殿后。 */
export const COMMON_RATIO_ORDER: readonly string[] = [
  "16:9", "9:16", "1:1", "4:3", "3:4", "3:2", "2:3", "21:9", "9:21", "2:1", "1:2",
];

/**
 * 比例选项排序键：auto/adaptive 这类「自动」语义恒最前（-1，它是所有下拉的默认惯例位），
 * 常用表内按表序，未知比例排最后（大数，调用方用稳定排序保持声明相对序）。
 */
export function commonRatioSortKey(rawValue: string, rawLabel: string): number {
  if (isAutoOptionValue(rawValue) || isAutoOptionValue(rawLabel)) return -1;
  const wh = normalizeAspectRatioToWH(rawValue) ?? normalizeAspectRatioToWH(rawLabel);
  if (!wh) return COMMON_RATIO_ORDER.length + 1;
  const idx = COMMON_RATIO_ORDER.indexOf(wh);
  return idx >= 0 ? idx : COMMON_RATIO_ORDER.length;
}
