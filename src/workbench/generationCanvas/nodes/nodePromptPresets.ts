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

function findUniqueBoundaryMatch(text: string, token: string, hasSeparator: boolean): number {
  let match = -1
  let from = 0
  while (from <= text.length - token.length) {
    const index = text.indexOf(token, from)
    if (index < 0) break
    const end = index + token.length
    const leftOk = hasSeparator || index === 0 || text[index - 1] === '\n'
    const rightOk = end === text.length || text[end] === '\n'
    if (leftOk && rightOk) {
      if (match >= 0) return -1
      match = index
    }
    from = index + 1
  }
  return match
}

/** Compute a minimal live-node patch that removes only this preset's intact text and newly added images. */
export function computePromptPickerUndoPatch(
  livePrompt: string,
  liveMeta: Record<string, unknown>,
  applied: AppliedPromptPickerItem,
): { nextPrompt: string; patch: { prompt?: string; meta?: Record<string, unknown> } } {
  const patch: { prompt?: string; meta?: Record<string, unknown> } = {}
  let nextPrompt = livePrompt
  if (applied.inserted) {
    const hasSeparator = applied.separator.length > 0
    const token = applied.separator + applied.inserted
    let at = -1
    if (livePrompt.startsWith(token, applied.insertedAt)) {
      const end = applied.insertedAt + token.length
      const leftOk = hasSeparator || applied.insertedAt === 0 || livePrompt[applied.insertedAt - 1] === '\n'
      const rightOk = end === livePrompt.length || livePrompt[end] === '\n'
      if (leftOk && rightOk) at = applied.insertedAt
    } else if (!(hasSeparator && livePrompt[applied.insertedAt] === '\n')) {
      at = findUniqueBoundaryMatch(livePrompt, token, hasSeparator)
    }
    if (at >= 0) {
      const end = at + token.length
      nextPrompt = livePrompt.slice(0, at) + livePrompt.slice(end)
      if (at === 0 && nextPrompt.startsWith('\n')) {
        nextPrompt = nextPrompt.slice(1)
      } else if (!hasSeparator && end === livePrompt.length && nextPrompt.endsWith('\n')) {
        nextPrompt = nextPrompt.slice(0, -1)
      }
      if (nextPrompt !== livePrompt) patch.prompt = nextPrompt
    }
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
