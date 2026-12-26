import { z } from 'zod'

// Canonical values shared by the renderer controls, edit kernel and wire projections.
export const FRAMING_SCALE_MIN = 0.25
export const FRAMING_SCALE_MAX = 4
export const OVERLAY_SCALE_MIN = 0.2
export const OVERLAY_SCALE_MAX = 5
export const TEXT_FONT_IDS = ['default', 'songti', 'kaiti', 'yuanti', 'serif-en'] as const

export const framingSchema = z.object({
  fit: z.enum(['contain', 'cover']).describe('Contain or cover'),
  scale: z.number().finite().min(FRAMING_SCALE_MIN).max(FRAMING_SCALE_MAX).describe('Zoom vs fit'),
  offsetX: z.number().finite().describe('Widths right'),
  offsetY: z.number().finite().describe('Heights down'),
}).strict()

export const framingPatchSchema = framingSchema.partial().refine(
  patch => Object.values(patch).some(value => value !== undefined),
  'framing requires at least one field',
)

export const captionLookSchema = z.object({
  preset: z.string().describe('Preset ID'),
  color: z.string().regex(/^#[0-9a-f]{6}$/i).describe('#RRGGBB').optional(),
}).strict()
export type CaptionLook = z.infer<typeof captionLookSchema>

export const textLayoutSchema = z.object({
  position: z.object({
    x: z.number().min(0).max(1).describe('X (0-1)'),
    y: z.number().min(0).max(1).describe('Y (0-1)'),
  }).strict().describe('Center'),
  scale: z.number().finite().min(OVERLAY_SCALE_MIN).max(OVERLAY_SCALE_MAX).describe('Zoom'),
  look: captionLookSchema.describe('Look'),
  fontFamily: z.enum(TEXT_FONT_IDS).describe('Font'),
}).strict()

/** 只写要改的：位置也可以只写一个方向，另一个留原来的。 */
export const textLayoutPatchSchema = textLayoutSchema.partial().extend({
  look: captionLookSchema.partial().refine(({ preset, color }) => (preset ?? color) !== undefined, 'write preset, color or both').optional(),
  position: textLayoutSchema.shape.position.partial().refine(({ x, y }) => (x ?? y) !== undefined, { message: 'write x, y or both' }).optional(),
})
export type TextLayoutPatch = z.infer<typeof textLayoutPatchSchema>

export function hasTextLayout(patch: TextLayoutPatch): boolean {
  return patch.look !== undefined || patch.position !== undefined || patch.scale !== undefined || patch.fontFamily !== undefined
}
