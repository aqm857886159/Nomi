import { z } from 'zod'
import type { ProjectBinding } from '../projectBinding'

export const CHARACTER_IMAGES = ['headshot', 'fullBody', 'expressions', 'turnaround'] as const
export type CharacterImage = typeof CHARACTER_IMAGES[number]

const displayText = (max: number) => z.string().trim().min(1).max(max)
const characterId = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,79}$/)
const imagePath = z.string().max(240)
  .regex(/^[^\\/:]+(?:\/[^\\/:]+)*\.(?:webp|png|jpe?g)$/i)
  .refine(value => value.split('/').every(part => part !== '.' && part !== '..' &&
    Array.from(part).every(character => character.charCodeAt(0) >= 32)))
const image = z.strictObject({ path: imagePath, sha256: z.string().regex(/^[0-9a-f]{64}$/) })
const images = z.strictObject({ headshot: image, fullBody: image, expressions: image, turnaround: image })
  .refine(value => new Set(CHARACTER_IMAGES.map(role => value[role].sha256)).size === CHARACTER_IMAGES.length)

const entry = z.strictObject({
  id: characterId,
  name: displayText(120),
  description: displayText(1200).optional(),
  tags: z.array(displayText(80)).max(32),
  attribution: displayText(240),
  images,
  preview: imagePath.optional(),
})

export const characterCatalogSchema = z.strictObject({
  version: z.literal(1),
  characters: z.array(entry),
}).refine(value => new Set(value.characters.map(character => character.id)).size === value.characters.length)

export type CharacterCatalogEntry = z.infer<typeof entry>
export type CharacterCard = Pick<CharacterCatalogEntry, 'id' | 'name' | 'description' | 'tags' | 'attribution'> & {
  fingerprint: string
}
export type CharacterCatalog = { revision: string; characters: CharacterCard[] }
export type CharacterImages<T> = Record<CharacterImage, T>

export type CharacterLibraryRequest =
  | { action: 'list' | 'choose' }
  | { action: 'preview'; revision: string; id: string; image: CharacterImage }
  | { action: 'import'; revision: string; id: string; projectBinding: ProjectBinding }

export type CharacterLibraryResponse =
  | { status: 'catalog'; catalog: CharacterCatalog }
  | { status: 'preview'; src: string }
  | { status: 'imported'; images: CharacterImages<string> }
  | { status: 'cancelled' | 'unavailable' | 'invalid' | 'missing-image' | 'no-space' | 'failed' }
