import { mintDocumentId } from '../../../electron/shared/document/documentContent'
import type { WorkbenchDocument } from '../workbenchTypes'

/**
 * Convert a plain story (paragraphs separated by blank lines) into a
 * tiptap-compatible workbench document. Each paragraph becomes a
 * `paragraph` node with a single `text` child, which is the shape the
 * normalizer in `workbenchTypes` understands.
 */
export function buildStoryDocument(story: string, title = ''): WorkbenchDocument {
  return { id: mintDocumentId(), version: 1, title, contentJson: storyContent(story), updatedAt: Date.now() }
}

export function storyContent(story: string): WorkbenchDocument['contentJson'] {
  const paragraphs = story
    .split(/\n{2,}/g)
    .map((line) => line.trim())
    .filter(Boolean)
  return {
    type: 'doc',
    content: paragraphs.length === 0
      ? [{ type: 'paragraph' }]
      : paragraphs.map((text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })),
  }
}
