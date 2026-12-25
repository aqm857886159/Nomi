import type { LibraryPrompt } from '../../api/promptLibraryApi'
import { readReferenceList, withReferenceList } from './controls/referenceList'

export type AppliedPromptPickerItem = {
  inserted: string
  separator: string
  insertedAt: number
  addedImageUrls: readonly string[]
}

/** Recommendations must never define the selectable library. Curated prompts can span media kinds. */
export function compatibleNodePresets(publicItems: LibraryPrompt[], userItems: LibraryPrompt[], kind: string): LibraryPrompt[] {
  if (kind !== 'image' && kind !== 'video') return []
  return [...publicItems, ...userItems].filter(item => item.curation
    ? item.curation.appliesTo.some(target => target === kind)
    : item.promptType === kind)
}

/** Plan the appended prompt text and record the exact inserted snippet plus any leading separator. */
export function planPromptPickerAppend(before: string, inserted: string): { next: string; separator: string; insertedAt: number } {
  const separator = before && inserted ? '\n' : ''
  const next = inserted ? `${before}${separator}${inserted}` : before
  return { next, separator, insertedAt: before.length }
}

/** Compute a minimal live-node patch that removes only this preset's intact text and newly added images. */
export function computePromptPickerUndoPatch(
  livePrompt: string,
  liveMeta: Record<string, unknown>,
  applied: AppliedPromptPickerItem,
): { nextPrompt: string; patch: { prompt?: string; meta?: Record<string, unknown> } } {
  const patch: { prompt?: string; meta?: Record<string, unknown> } = {}
  const withSeparator = applied.separator + applied.inserted
  let nextPrompt = livePrompt
  if (applied.inserted && livePrompt.includes(withSeparator)) {
    const at = livePrompt.startsWith(withSeparator, applied.insertedAt)
      ? applied.insertedAt
      : livePrompt.lastIndexOf(withSeparator)
    nextPrompt = livePrompt.slice(0, at) + livePrompt.slice(at + withSeparator.length)
    if (!applied.separator && at === 0 && nextPrompt.startsWith('\n')) {
      nextPrompt = nextPrompt.slice(1)
    }
    if (nextPrompt !== livePrompt) patch.prompt = nextPrompt
  }
  if (applied.addedImageUrls.length) {
    const liveImages = readReferenceList(liveMeta)
    const removeSet = new Set(applied.addedImageUrls)
    const nextImages = liveImages.filter(url => !removeSet.has(url))
    if (nextImages.length !== liveImages.length) {
      patch.meta = withReferenceList(liveMeta, nextImages)
    }
  }
  return { nextPrompt, patch }
}
