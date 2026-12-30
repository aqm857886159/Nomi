import { describe, expect, it } from 'vitest'
import { makeChangeId, parseChangeId } from './changeId'

describe('shared reversible change ids', () => {
  it('uses a versioned prefix that undo can dispatch', () => {
    expect(makeChangeId('canvas', 'prop_123')).toBe('canvas:v1:prop_123')
    expect(makeChangeId('timeline', 'receipt_123')).toBe('timeline:v1:receipt_123')
    expect(makeChangeId('storyboard', 'edit_123')).toBe('storyboard:v1:edit_123')
    expect(parseChangeId('canvas:v1:prop_123')).toEqual({ kind: 'canvas', id: 'prop_123' })
    expect(parseChangeId('storyboard:v1:edit_123')).toEqual({ kind: 'storyboard', id: 'edit_123' })
    const kept = '20261227T044012Z-0a1b2c3d4e5f6071'
    expect(parseChangeId(makeChangeId('version', kept))).toEqual({ kind: 'version', id: kept })
  })

  it('rejects malformed or empty identities', () => {
    expect(parseChangeId('undo-1')).toBeNull()
    expect(() => makeChangeId('canvas', '  ')).toThrow('change_id_invalid')
  })
})
