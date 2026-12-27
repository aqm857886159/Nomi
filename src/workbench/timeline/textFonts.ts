/**
 * 文字叠加层可选字体（按 id 存，渲染时解析成 CSS font stack）。
 * 用系统自带 CJK 字体（不绑字体文件）——预览(Chromium DOM) 与导出(离屏 canvas) 同一套渲染，零漂移。
 * 字体栈都带 macOS / Windows 回退，保证中文可读。
 */
import { TEXT_FONT_IDS } from '../../../electron/shared/agentCapabilities/timelineVisuals'

export type TextFontId = typeof TEXT_FONT_IDS[number]

export type TextFontOption = { id: TextFontId; stack: string }

const stacks: Record<TextFontId, string> = {
  'default': 'Inter, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", system-ui, sans-serif',
  'songti': '"Songti SC", "STSong", "SimSun", "Source Han Serif SC", serif',
  'kaiti': '"Kaiti SC", "STKaiti", "KaiTi", serif',
  'yuanti': '"Yuanti SC", "PingFang SC", system-ui, sans-serif',
  'serif-en': 'Georgia, "Times New Roman", "Songti SC", serif',
}

export const TEXT_FONTS: TextFontOption[] = TEXT_FONT_IDS.map(id => ({ id, stack: stacks[id] }))

export { DEFAULT_TEXT_FONT_ID } from '../../../electron/shared/agentCapabilities/timelineVisuals'

export function resolveFontStack(fontId: string | undefined): string {
  return (TEXT_FONTS.find((font) => font.id === fontId) ?? TEXT_FONTS[0]).stack
}

export function normalizeTextFontId(value: unknown): TextFontId | undefined {
  return TEXT_FONTS.some((font) => font.id === value) ? (value as TextFontId) : undefined
}
