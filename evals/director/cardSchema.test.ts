import { describe, expect, it } from 'vitest'
import { parseDirectorCard } from './cardSchema'

describe('director card schema', () => {
  it('applies nested defaults when the scene is omitted', () => {
    const card = { id: 'x', prompt: 'p' }
    expect(parseDirectorCard(card).scene).toEqual({ tags: [], required: [], aliases: {}, relations: [] })
    expect(parseDirectorCard(card)).toEqual(parseDirectorCard({ ...card, scene: {} }))
  })

  it('accepts a benchmark card and rejects missing identity', () => {
    expect(parseDirectorCard({ id: 'x', prompt: 'p', scene: {}, actors: [], shots: [] }).id).toBe('x')
    expect(() => parseDirectorCard({ prompt: 'p' })).toThrow()
  })
})
