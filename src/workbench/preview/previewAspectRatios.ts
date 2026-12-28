import type { TFunction } from 'i18next'
import type { TranslationKey } from '../../i18n/translationKey'
import type { PreviewAspectRatio } from '../workbenchTypes'

export type PreviewRatioOption = {
  value: PreviewAspectRatio
  label: string
  css: string
  width: number
  height: number
  /** 常发在哪。 */
  note: TranslationKey
}

// 预览/导出可选画幅。css 给预览容器 aspect-ratio，width/height 给导出维度推算。
export const PREVIEW_RATIOS: PreviewRatioOption[] = [
  { value: '16:9', label: '16:9', css: '16 / 9', width: 16, height: 9, note: 'timelinePreview.aspect.notes.16x9' },
  { value: '9:16', label: '9:16', css: '9 / 16', width: 9, height: 16, note: 'timelinePreview.aspect.notes.9x16' },
  { value: '1:1', label: '1:1', css: '1 / 1', width: 1, height: 1, note: 'timelinePreview.aspect.notes.1x1' },
  { value: '4:5', label: '4:5', css: '4 / 5', width: 4, height: 5, note: 'timelinePreview.aspect.notes.4x5' },
  { value: '3:4', label: '3:4', css: '3 / 4', width: 3, height: 4, note: 'timelinePreview.aspect.notes.3x4' },
  { value: '4:3', label: '4:3', css: '4 / 3', width: 4, height: 3, note: 'timelinePreview.aspect.notes.4x3' },
  { value: '21:9', label: '21:9', css: '21 / 9', width: 21, height: 9, note: 'timelinePreview.aspect.notes.21x9' },
]

export function previewRatioOf(value: PreviewAspectRatio): PreviewRatioOption {
  return PREVIEW_RATIOS.find(option => option.value === value) ?? PREVIEW_RATIOS[0]
}

/** 「竖版 9:16」。 */
export function aspectName(t: TFunction, aspect: PreviewAspectRatio): string {
  const { width, height } = previewRatioOf(aspect)
  return t(width > height ? 'timelinePreview.aspect.wide' : width < height ? 'timelinePreview.aspect.tall' : 'timelinePreview.aspect.square', { ratio: aspect })
}

export function isPreviewAspectRatio(value: unknown): value is PreviewAspectRatio {
  return PREVIEW_RATIOS.some(option => option.value === value)
}

export function closestPreviewAspectRatio(source: number): PreviewAspectRatio {
  // Minimize proportional mismatch the same way on both landscape and portrait sources.
  const distance = (option: PreviewRatioOption) => Math.abs(Math.log(source / (option.width / option.height)))
  const closest = PREVIEW_RATIOS.reduce((best, candidate) => distance(candidate) < distance(best) ? candidate : best)
  return closest.value
}
