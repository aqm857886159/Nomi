import { describe, expect, it } from 'vitest'
import { isOnboardingApiKeyReady, resolveOnboardingAuth, type OnboardingAuth } from './onboardingAuth'

describe('model onboarding authentication', () => {
  it('uses no authentication and discards any stale key for a keyless gateway', () => {
    expect(resolveOnboardingAuth('openai-compatible', 'stale-key', true)).toEqual({
      apiKey: '',
      authType: 'none',
    })
    expect(isOnboardingApiKeyReady('', true)).toBe(true)
  })

  it('keeps the existing authenticated provider contracts and shares canonical VendorAuthType (including query)', () => {
    expect(resolveOnboardingAuth('openai-compatible', ' sk-openai ', false)).toEqual({
      apiKey: 'sk-openai',
      authType: 'bearer',
    })
    expect(resolveOnboardingAuth('anthropic', ' sk-anthropic ', false)).toEqual({
      apiKey: 'sk-anthropic',
      authType: 'x-api-key',
    })
    const queryContract: OnboardingAuth = { apiKey: 'sk-query', authType: 'query' }
    expect(queryContract.authType).toBe('query')
    expect(isOnboardingApiKeyReady('  ', false)).toBe(false)
  })
})
