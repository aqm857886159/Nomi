import { describe, expect, it } from 'vitest'
import { composeResidentSystemPrompt } from './residentPromptSelection'

describe('resident prompt library selection', () => {
  it('adds a selected library prompt to the existing system contract', () => {
    expect(composeResidentSystemPrompt('base agent contract', { prompt: 'preserve the subject identity' })).toBe(
      'base agent contract\n\npreserve the subject identity',
    )
  })

  it('keeps empty prompt-library selections from creating a blank system prompt', () => {
    expect(composeResidentSystemPrompt(undefined, null)).toBeUndefined()
    expect(composeResidentSystemPrompt('  ', { prompt: '  ' })).toBeUndefined()
  })
})
