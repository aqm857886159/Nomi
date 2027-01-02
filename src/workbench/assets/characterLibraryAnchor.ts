import {
  CHARACTER_IMAGES, type CharacterCard, type CharacterImages,
} from '../../../electron/shared/contracts/characterLibrary'
import type { PlanAnchor, StoryboardPlan } from '../generationCanvas/agent/storyboardPlan'

const LIBRARY_CHARACTER_PREFIX = 'library-character-'

export type CharacterAnchorStatus = 'added' | 'added-variant' | 'already-added' | 'already-edited'

export function isLibraryCharacterAnchor(anchor: PlanAnchor): boolean {
  return anchor.kind === 'character' && anchor.id.startsWith(LIBRARY_CHARACTER_PREFIX)
}

export function libraryCharacterImage(anchor: PlanAnchor, url: string) {
  if (!isLibraryCharacterAnchor(anchor)) return undefined
  return anchor.referenceBindings?.image_ref?.find(binding => binding.url === url)
}

export function addLibraryCharacter<P extends StoryboardPlan>(plan: P, character: CharacterCard,
  images: CharacterImages<string>, labels: CharacterImages<string>): { plan: P; status: CharacterAnchorStatus } {
  const prefix = `${LIBRARY_CHARACTER_PREFIX}${character.id}--`
  const id = prefix + character.fingerprint
  const existing = plan.anchors.find(anchor => anchor.id === id)
  if (existing) {
    const bindings = existing.referenceBindings?.image_ref
    const current = existing.kind === 'character' && existing.referenceUrl === images.headshot
      && bindings?.length === CHARACTER_IMAGES.length && CHARACTER_IMAGES.every((role, index) => bindings[index]?.url === images[role])
    return { plan, status: current ? 'already-added' : 'already-edited' }
  }
  const hasVariant = plan.anchors.some(anchor => anchor.id.startsWith(prefix) && /^[0-9a-f]{24}$/.test(anchor.id.slice(prefix.length)))
  return {
    status: hasVariant ? 'added-variant' : 'added',
    plan: {
      ...plan,
      anchors: [...plan.anchors, {
        id,
        kind: 'character',
        name: character.name,
        description: character.description ?? '',
        carrier: 'visual',
        referenceUrl: images.headshot,
        referenceKind: 'image',
        referenceBindings: { image_ref: CHARACTER_IMAGES.map(role => ({
          url: images[role], name: labels[role],
        })) },
      }],
    },
  }
}
