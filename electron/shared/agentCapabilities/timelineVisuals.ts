import { z } from 'zod'

// Canonical values shared by the renderer controls, edit kernel and wire projections.
export const previewAspectSchema = z.enum(['16:9', '9:16', '1:1', '4:5', '3:4', '4:3', '21:9'])
export const FRAMING_SCALE_MIN = 0.25
export const FRAMING_SCALE_MAX = 4
export const OVERLAY_SCALE_MIN = 0.2
export const OVERLAY_SCALE_MAX = 5
export const TEXT_FONT_IDS = ['default', 'songti', 'kaiti', 'yuanti', 'serif-en'] as const

export const DEFAULT_TEXT_FONT_ID: typeof TEXT_FONT_IDS[number] = 'default'
export const DEFAULT_TEXT_POSITION = {
  caption: { x: 0.5, y: 0.86 },
  title: { x: 0.5, y: 0.5 },
} as const

export const framingSchema = z.strictObject({
  fit: z.enum(['contain', 'cover']).describe('Contain the whole image or cover the frame.'),
  scale: z.number().min(FRAMING_SCALE_MIN).max(FRAMING_SCALE_MAX).describe('Zoom relative to fit.'),
  offsetX: z.number().describe('Frame widths right of center.'),
  offsetY: z.number().describe('Frame heights below center.'),
})

export const framingPatchSchema = framingSchema.partial().refine(
  patch => Object.values(patch).some(value => value !== undefined),
  'framing requires at least one field',
)

export const captionLookSchema = z.strictObject({
  preset: z.string().describe('Caption preset ID'),
  color: z.string().regex(/^#[0-9a-f]{6}$/i).describe('Text color override (#RRGGBB)').optional(),
})
export type CaptionLook = z.infer<typeof captionLookSchema>

/** 单改颜色沿用预设；切换预设时只保留这次指定的颜色。 */
export function resolveCaptionLook(previous: CaptionLook | undefined, patch: Partial<CaptionLook>): CaptionLook {
  return { preset: patch.preset ?? previous?.preset ?? 'legacy-bar', ...(patch.color ? { color: patch.color } : {}) }
}

const textPositionDescription = 'Text center'

export const textLayoutSchema = z.strictObject({
  position: z.strictObject({
    x: z.number().min(0).max(1).describe('Fraction of width from left'),
    y: z.number().min(0).max(1).describe('Fraction of height from top'),
  }).describe(textPositionDescription),
  scale: z.number().min(OVERLAY_SCALE_MIN).max(OVERLAY_SCALE_MAX).describe('Text zoom'),
  look: captionLookSchema.describe('Caption appearance'),
  fontFamily: z.enum(TEXT_FONT_IDS).describe('Typeface'),
})

/** 只写要改的：位置也可以只写一个方向，另一个留原来的。 */
export const textLayoutPatchSchema = textLayoutSchema.partial().extend({
  look: captionLookSchema.partial().refine(({ preset, color }) => (preset ?? color) !== undefined, 'write preset, color or both').optional(),
  position: textLayoutSchema.shape.position.partial()
    .refine(({ x, y }) => (x ?? y) !== undefined, { error: 'write x, y or both' })
    .describe(textPositionDescription).optional(),
})
export type TextLayoutPatch = z.infer<typeof textLayoutPatchSchema>

export function hasTextLayout(patch: TextLayoutPatch): boolean {
  return patch.look !== undefined || patch.position !== undefined || patch.scale !== undefined || patch.fontFamily !== undefined
}
