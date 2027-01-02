// 本机改图的位图活：解码一次、裁一格、旋转翻转，统一出 PNG Blob。
const PNG_TYPE = 'image/png'

export type EditedTile = { blob: Blob; width: number; height: number }
export type ImageTransformOp = 'rotate-left' | 'rotate-right' | 'flip-h' | 'flip-v'

export function clampNumber(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function loadImageForCanvas(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('Unable to load image.'))
    if (!url.startsWith('data:') && !url.startsWith('blob:')) {
      image.crossOrigin = 'anonymous'
    }
    image.src = url
  })
}

/** 源图解码一次，所有 cell 共用这一张位图（旧管线是每格重解一次整图）。 */
export async function decodeSourceBitmap(url: string): Promise<ImageBitmap> {
  return createImageBitmap(await loadImageForCanvas(url))
}

/** OffscreenCanvas → PNG Blob。convertToBlob 是异步的，编码不占主线程（toDataURL 是同步的，占）。 */
async function canvasToPngBlob(canvas: OffscreenCanvas, width: number, height: number): Promise<EditedTile | null> {
  const blob = await canvas.convertToBlob({ type: PNG_TYPE })
  return blob ? { blob, width, height } : null
}

/** 从已解码的源位图上裁一格（归一化坐标 → 像素）。 */
export async function cropBitmapRegion(source: ImageBitmap, rect: { x: number; y: number; w: number; h: number }): Promise<EditedTile | null> {
  const sx = clampNumber(Math.round(rect.x * source.width), 0, source.width - 1)
  const sy = clampNumber(Math.round(rect.y * source.height), 0, source.height - 1)
  const sw = clampNumber(Math.round(rect.w * source.width), 1, source.width - sx)
  const sh = clampNumber(Math.round(rect.h * source.height), 1, source.height - sy)
  const canvas = new OffscreenCanvas(sw, sh)
  const context = canvas.getContext('2d')
  if (!context) return null
  context.drawImage(source, sx, sy, sw, sh, 0, 0, sw, sh)
  return canvasToPngBlob(canvas, sw, sh)
}

/** 旋转 / 翻转：同一条 Blob 管线（不留第二个 base64 入口）。 */
export async function transformBitmap(source: ImageBitmap, op: ImageTransformOp): Promise<EditedTile | null> {
  const rotated = op === 'rotate-left' || op === 'rotate-right'
  const width = rotated ? source.height : source.width
  const height = rotated ? source.width : source.height
  const canvas = new OffscreenCanvas(width, height)
  const context = canvas.getContext('2d')
  if (!context) return null
  if (rotated) {
    context.translate(width / 2, height / 2)
    context.rotate(op === 'rotate-right' ? Math.PI / 2 : -Math.PI / 2)
    context.drawImage(source, -source.width / 2, -source.height / 2)
  } else if (op === 'flip-h') {
    context.translate(source.width, 0)
    context.scale(-1, 1)
    context.drawImage(source, 0, 0)
  } else {
    context.translate(0, source.height)
    context.scale(1, -1)
    context.drawImage(source, 0, 0)
  }
  return canvasToPngBlob(canvas, width, height)
}


// 图片本地编辑（切图 / 裁剪 / 旋转翻转）从 BaseGenerationNode 抽出（A1.5 接缝）。
// 图片类与素材类节点都复用这一处；以后新增图片编辑功能只动这里 + ImageQuickActionsToolbar，
// 不碰壳、不碰生成逻辑。编辑产物统一写回当前节点历史堆叠，并切为主图。

// 切图入口是浮条「宫格 ▾」给的 {rows, cols}；裁剪是 {1,1}。统一由可调框处理（见 CropGridSize）。
