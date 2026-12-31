import type { RegionRect } from '../../../../electron/shared/imageRegion'

/**
 * 小图只露出圈住的那一块：窗口多宽多高、整张图在窗口后面多大、往左上挪多少。
 * 圈得又长又窄时窗口宽夹在上下限里，居中露一截。
 */
export function croppedPicture(box: RegionRect, aspect: number, height: number, limits: Readonly<{ min: number; max: number }>): Readonly<{
  width: number; height: number; image: Readonly<{ width: number; height: number; left: number; top: number }>
}> {
  const wanted = (box.width / box.height) * aspect * height
  const width = Math.min(limits.max, Math.max(limits.min, wanted))
  // 盖满窗口的最小放大：图的显示高 = 让圈住的那一块既够宽又够高。
  const imageHeight = Math.max(height / box.height, width / box.width / aspect)
  const imageWidth = imageHeight * aspect
  return {
    width, height,
    image: {
      width: imageWidth, height: imageHeight,
      left: width / 2 - (box.x + box.width / 2) * imageWidth,
      top: height / 2 - (box.y + box.height / 2) * imageHeight,
    },
  }
}
