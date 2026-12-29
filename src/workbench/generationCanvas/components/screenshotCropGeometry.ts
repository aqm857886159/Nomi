// The preview and PNG both use decoded image pixels, including on high-DPI displays.
export type SelectionRect = { x: number; y: number; width: number; height: number }

/** 两个拖拽端点 → 归一化矩形（反向拖也要正常出矩形，别出负宽高）。 */
export function normalizeSelectionRect(
  start: { x: number; y: number },
  end: { x: number; y: number },
): SelectionRect {
  const clamp = (value: number) => Math.min(1, Math.max(0, value))
  const x1 = clamp(start.x)
  const y1 = clamp(start.y)
  const x2 = clamp(end.x)
  const y2 = clamp(end.y)
  return {
    x: Math.min(x1, x2),
    y: Math.min(y1, y2),
    width: Math.abs(x2 - x1),
    height: Math.abs(y2 - y1),
  }
}

export type PixelRect = { sx: number; sy: number; sw: number; sh: number }

/** A failed selection is never permission to use the entire screen. */
export function selectionToPixelRect(
  selection: SelectionRect,
  imageWidth: number,
  imageHeight: number,
): PixelRect | null {
  const { x, y, width, height } = selection
  if (![x, y, width, height, imageWidth, imageHeight].every(Number.isFinite) ||
    x < 0 || y < 0 || x >= 1 || y >= 1 || width <= 0 || height <= 0) return null
  const sx = Math.round(x * imageWidth)
  const sy = Math.round(y * imageHeight)
  const sw = Math.min(imageWidth - sx, Math.round(width * imageWidth))
  const sh = Math.min(imageHeight - sy, Math.round(height * imageHeight))
  return sw > 0 && sh > 0 ? { sx, sy, sw, sh } : null
}

/** Use the decoded preview itself. Never re-fetch an asset or put a data URL in the graph. */
export async function cropScreenshotRegion(image: HTMLImageElement, rect: PixelRect): Promise<Blob | null> {
  const { sx, sy, sw, sh } = rect
  const canvas = document.createElement('canvas')
  canvas.width = sw
  canvas.height = sh
  const context = canvas.getContext('2d')
  if (!context) return null
  context.drawImage(image, sx, sy, sw, sh, 0, 0, sw, sh)
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
}
