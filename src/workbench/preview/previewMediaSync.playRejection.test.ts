import { describe, expect, it } from 'vitest'
import { isPlayInterruption } from './previewMediaSync'

describe('play() rejection split', () => {
  it('treats AbortError (our own source swap / pause / unmount) as an interruption, not a failure', () => {
    expect(isPlayInterruption(new DOMException('interrupted by a new load request', 'AbortError'))).toBe(true)
  })
  it.each(['NotAllowedError', 'NotSupportedError'])('keeps %s a real failure', (name) => {
    expect(isPlayInterruption(new DOMException('x', name))).toBe(false)
  })
  it('keeps non-DOM errors a real failure', () => {
    expect(isPlayInterruption(new Error('boom'))).toBe(false)
    expect(isPlayInterruption(undefined)).toBe(false)
  })
})
