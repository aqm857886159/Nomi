import React from 'react'
import { computeFramedRect, type ClipFraming } from '../timeline/clipFraming'

// 预览取景 → DOM 表现的纯函数（从 TimelinePreview 抽出，守 800 行门岗）。
// 与 WebM canvas computeFramedRect / filtergraph 表达式同一套取景语义。

type StageSize = { width: number; height: number } | null

/** 老片段可能缺原始比例；解码后用当前地址对应的真实尺寸。 */
export function useFramingSourceRatio(url: string | undefined, declared?: number) {
  const [measured, setMeasured] = React.useState<{ url: string; ratio: number } | null>(null)
  const measure = (width: number, height: number) => {
    if (!url || width <= 0 || height <= 0) return
    const ratio = width / height
    if (!Number.isFinite(ratio) || ratio <= 0) return
    setMeasured((prev) => prev?.url === url && prev.ratio === ratio
      ? prev
      : { url, ratio })
  }
  return {
    ratio: measured && measured.url === url ? measured.ratio : declared,
    measure,
  }
}

/** 取景是否存在非恒等变换（缩放 != 1 或存在偏移）。恒等时省略 transform 与 will-change-transform 以允许核显直通硬件叠加层。 */
export function hasNonIdentityFramingTransform(framing: ClipFraming): boolean {
  return framing.scale !== 1 || framing.offsetX !== 0 || framing.offsetY !== 0
}

/**
 * 取景（frac 偏移 + 缩放）→ 媒体元素样式。恒等变换返回 undefined，避免强制离屏合成层。
 * 铺满时只挪框里的画面（object-position），被裁掉的那部分跟着露出来，和导出一样；挪整个框会把裁好的边一起带走，露出黑底。
 */
export function framingToMediaStyle(
  framing: ClipFraming,
  stageSize: StageSize,
  sourceAspectRatio?: number,
): React.CSSProperties | undefined {
  if (!hasNonIdentityFramingTransform(framing)) return undefined
  if (
    framing.fit === 'cover' && framing.scale < 1 && stageSize &&
    sourceAspectRatio !== undefined && Number.isFinite(sourceAspectRatio) &&
    sourceAspectRatio > 0
  ) {
    const rect = computeFramedRect(
      framing, stageSize.width, stageSize.height, sourceAspectRatio, 1,
    )
    return {
      left: rect.x,
      top: rect.y,
      right: 'auto',
      bottom: 'auto',
      width: rect.width,
      height: rect.height,
      maxWidth: 'none',
      maxHeight: 'none',
    }
  }
  const offsetX = stageSize ? framing.offsetX * stageSize.width : 0
  const offsetY = stageSize ? framing.offsetY * stageSize.height : 0
  if (framing.fit === 'cover') {
    return {
      objectPosition: `calc(50% + ${offsetX / framing.scale}px) calc(50% + ${offsetY / framing.scale}px)`,
      ...(framing.scale !== 1 ? { transform: `scale(${framing.scale})` } : {}),
    }
  }
  return { transform: `translate(${offsetX}px, ${offsetY}px) scale(${framing.scale})` }
}

/** 「适应」=contain（object-contain，留边）/「填充」=cover（object-cover，铺满裁边）。 */
export function mediaFitClass(framing: ClipFraming): string {
  return framing.fit === 'cover' ? 'object-cover' : 'object-contain'
}

/** 拖动像素位移 → 归一化偏移（除以 stage 尺寸）。stage 未测量时返回原偏移。 */
export function framingOffsetFromDrag(
  origin: { originOffsetX: number; originOffsetY: number },
  deltaPx: { x: number; y: number },
  stageSize: StageSize,
): { offsetX: number; offsetY: number } {
  if (!stageSize) return { offsetX: origin.originOffsetX, offsetY: origin.originOffsetY }
  return {
    offsetX: origin.originOffsetX + deltaPx.x / stageSize.width,
    offsetY: origin.originOffsetY + deltaPx.y / stageSize.height,
  }
}
