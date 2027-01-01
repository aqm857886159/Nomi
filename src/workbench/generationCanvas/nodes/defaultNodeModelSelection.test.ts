import { describe, expect, it } from 'vitest'
import { createGenerationNode } from '../model/graphOps'
import { deriveGenerationDefaultMediaKind, recommendationTaskForNode } from './defaultNodeModelSelection'

// Use the same generation task resolver that drives the actual model menu and execution.
describe('recommendationTaskForNode', () => {
  it.each([
    ['image', 'text_to_image', 'image_edit'], ['video', 'text_to_video', 'image_to_video'],
  ] as const)('distinguishes the tasks of a %s card based on its actual references', (kind, plain, referenced) => {
    const node = createGenerationNode({ id: 'card', kind })
    const task = (meta: Record<string, unknown>) => recommendationTaskForNode({ ...node, meta }, { nodes: [{ ...node, meta }], edges: [] })
    expect(task({})).toBe(plain)
    expect(task({ referenceImages: ['https://example.com/reference.png'] })).toBe(referenced)
  })

  it('distinguishes media and has no generation recommendation for a text node', () => {
    expect(deriveGenerationDefaultMediaKind({ isImageLike: true, isVideoLike: false })).toBe('image')
    expect(deriveGenerationDefaultMediaKind({ isImageLike: false, isVideoLike: true })).toBe('video')
    const node = createGenerationNode({ id: 'text', kind: 'text' })
    expect(recommendationTaskForNode(node, { nodes: [node], edges: [] })).toBeNull()
  })
})
