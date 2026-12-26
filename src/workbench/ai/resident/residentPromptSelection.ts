import type { LibraryPrompt } from '../../api/promptLibraryApi'

/**
 * Compose a library prompt into the caller's existing system contract.
 *
 * A library prompt is user-selected wording, not a new capability or owner,
 * so it is appended to the surface/skill contract and never replaces it.
 */
export function composeResidentSystemPrompt(
  basePrompt: string | undefined,
  selectedPrompt: Pick<LibraryPrompt, 'prompt'> | null,
): string | undefined {
  const parts = [basePrompt?.trim(), selectedPrompt?.prompt.trim()].filter((part): part is string => Boolean(part))
  return parts.length ? parts.join('\n\n') : undefined
}
