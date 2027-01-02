import { describe, expect, it } from 'vitest'

import {
  assertProductionPolicyReady,
  evaluateProductionPolicyReadiness,
  ProductionPolicyIncompleteError,
} from './productionPolicyReadiness'

const jobs = [
  { provider: 'code-newcli-com', model: 'gpt-image-2' },
  { provider: 'code-newcli-com', model: 'gpt-image-2' },
]

describe('production policy readiness', () => {
  it('reports every missing contract prerequisite at once', () => {
    const readiness = evaluateProductionPolicyReadiness({
      allowedProviders: [],
      allowedModels: [],
    }, jobs)

    expect(readiness).toEqual({
      ready: false,
      issueCount: 2,
      requiredProviderModels: [{ provider: 'code-newcli-com', model: 'gpt-image-2' }],
      missingProviders: ['code-newcli-com'],
      missingModels: ['gpt-image-2'],
    })
    const policy = { allowedProviders: [], allowedModels: [] }
    expect(() => assertProductionPolicyReady({ policy }, jobs)).toThrowError(new ProductionPolicyIncompleteError(readiness, 'connected'))
  })

  it('a generation draft lists what it was approved for, so another connected provider is not called unconnected', () => {
    const policy = { allowedProviders: ['apimart'], allowedModels: ['gpt-image-2'] }
    const refuse = () => assertProductionPolicyReady({ policy, generationPlan: { state: 'sealed' } }, jobs)
    expect(refuse).toThrow(/这份计划没有批过「gpt-image-2（code-newcli-com）」/)
    expect(refuse).not.toThrow(/未接入/)
  })

  it('is ready without a global ceiling when both allowlists are present', () => {
    expect(evaluateProductionPolicyReadiness({
      allowedProviders: ['code-newcli-com'],
      allowedModels: ['gpt-image-2'],
    }, jobs)).toMatchObject({ ready: true, issueCount: 0 })
  })
})
