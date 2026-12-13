import type React from 'react'
import type { ClipFraming } from '../../../electron/shared/timeline/clipFraming'

// 预览取景 → DOM 表现的纯函数（从 TimelinePreview 抽出，守 800 行门岗）。
// 与 WebM canvas computeFramedRect / filtergraph 表达式同一套取景语义。

type StageSize = { width: number; height: number } | null

/** 取景是否存在非恒等变换（缩放 != 1 或存在偏移）。恒等时省略 transform 与 will-change-transform 以允许核显直通硬件叠加层。 */
export function hasNonIdentityFramingTransform(framing: ClipFraming): boolean {
  return framing.scale !== 1 || framing.offsetX !== 0 || framing.offsetY !== 0
}

/** 取景（frac 偏移 + 缩放）→ 媒体元素 transform。恒等变换返回 undefined，避免强制离屏合成层。 */
export function framingToMediaStyle(framing: ClipFraming, stageSize: StageSize): React.CSSProperties | undefined {
  if (!hasNonIdentityFramingTransform(framing)) return undefined
  const offsetX = stageSize ? framing.offsetX * stageSize.width : 0
  const offsetY = stageSize ? framing.offsetY * stageSize.height : 0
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
