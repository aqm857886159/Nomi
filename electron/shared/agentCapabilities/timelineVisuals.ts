import { z } from 'zod'

// Canonical values shared by the renderer controls, edit kernel and wire projections.
export const FRAMING_SCALE_MIN = 0.25
export const FRAMING_SCALE_MAX = 4
export const OVERLAY_SCALE_MIN = 0.2
export const OVERLAY_SCALE_MAX = 5
export const TEXT_FONT_IDS = ['default', 'songti', 'kaiti', 'yuanti', 'serif-en'] as const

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

export const textLayoutSchema = z.strictObject({
  position: z.strictObject({
    x: z.number().min(0).max(1).describe('Center from left, fraction of width.'),
    y: z.number().min(0).max(1).describe('Center from top, fraction of height.'),
  }).describe('Text center'),
  scale: z.number().min(OVERLAY_SCALE_MIN).max(OVERLAY_SCALE_MAX).describe('Text zoom'),
  fontFamily: z.enum(TEXT_FONT_IDS).describe('Typeface'),
})

export const textLayoutPatchSchema = textLayoutSchema.partial()
export type TextLayoutPatch = z.infer<typeof textLayoutPatchSchema>

export function hasTextLayout(patch: TextLayoutPatch): boolean {
  return patch.position !== undefined || patch.scale !== undefined || patch.fontFamily !== undefined
}
