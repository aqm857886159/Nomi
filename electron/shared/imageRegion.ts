// 图上的一块：框怎么记、换成像素是哪几个。窗口画圈图、画框，主进程按框裁图给助手看，用的都是这一份。

/** 框的位置，按图的宽高算 0–1：画布放大缩小、换窗口、换张大小不同的图，都是同一块。 */
export type RegionRect = Readonly<{ x: number; y: number; width: number; height: number }>
export type PixelSize = Readonly<{ width: number; height: number }>

/** 框最小占图宽 / 高的这么多：再小连一行小字都圈不住。 */
export const MIN_REGION_SIDE = 0.02

const unit = (value: number): number => Math.min(1, Math.max(0, value))

/** 框在原图上的像素：向外取整（宁可多圈一个像素，不把边上那一笔字切掉）。 */
export function regionPixels(rect: RegionRect, size: PixelSize): { x: number; y: number; width: number; height: number } {
  const x = Math.floor(unit(rect.x) * size.width)
  const y = Math.floor(unit(rect.y) * size.height)
  return {
    x, y,
    width: Math.max(1, Math.ceil(unit(rect.x + rect.width) * size.width) - x),
    height: Math.max(1, Math.ceil(unit(rect.y + rect.height) * size.height) - y),
  }
}
