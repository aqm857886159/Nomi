import { describe, expect, it } from 'vitest'
import { asGenerationProposalArgs, asSemanticGenerationProposalArgs } from './generationProposalEditing'

describe('generation proposal editing', () => {
  const args = {
    operation: 'create_canvas_nodes',
    summary: 'create one shot',
    nodes: [{ clientId: 'shot-1', kind: 'video', title: 'Shot 1', prompt: 'cat', model: 'video-a@kie', modeId: 't2v', variantId: 'standard', params: { duration: 5, resolution: '720p' } }],
  }

  it('parses only a valid generation proposal payload', () => {
    expect(asGenerationProposalArgs(args)).not.toBeNull()
    expect(asGenerationProposalArgs({ nodes: [] })).toBeNull()
    expect(asSemanticGenerationProposalArgs({ prompt: 'cat', taskKind: 'text_to_image', parameters: { size: '1:1' } })).not.toBeNull()
    expect(asSemanticGenerationProposalArgs({ operationId: 'op-1' })).toBeNull()
  })

  it('keeps the selected vendor and variant in the editable canvas proposal', () => {
    const parsed = asGenerationProposalArgs(args)
    expect(parsed?.nodes[0]).toMatchObject({ model: 'video-a@kie', variantId: 'standard' })
  })

})
