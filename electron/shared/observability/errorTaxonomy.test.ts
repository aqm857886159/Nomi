import { describe, expect, it } from 'vitest'
import { encodeStructuredErrorMessage, type VendorErrorCategory } from '../vendorFailure'
import { readGenerationFailureEvidence } from '../generationFailureDetect'
import { decideProblem, projectDomainProblem } from './errorTaxonomy'
import { PUBLIC_ERROR_CODES } from './errorTaxonomyDomains'
import { captureErrorCode } from '../contracts/browserCaptureError'
import { confirmPublicError } from '../generationFailureWire'

describe('structured generation failures', () => {
  it('keeps the machine identity when the UI shares a card between multiple codes', () => {
    const decision = decideProblem(readGenerationFailureEvidence({ message: 'NOMI_ERR::retrieval-timeout:: retry later', locale: 'en' }))
    expect(decision).toMatchObject({ code: 'nomi.retrieval-timeout', class: 'network', kind: 'retrieval-incomplete', primary: 'view-task' })
    const publicFailure = decideProblem(readGenerationFailureEvidence({ message: 'private cause', code: 'node_not_found', locale: 'en' }))
    expect(publicFailure).toMatchObject({ code: 'mcp.node_not_found', class: 'user', publicCode: 'node_not_found' })
  })

  const categories = {
    auth: ['account', 'auth'], balance: ['account', 'balance'], quota: ['vendor', 'quota'],
    server: ['vendor', 'server'], input: ['user', 'input'], timeout: ['network', 'network'],
    network: ['network', 'network'], unknown: ['unknown', 'unknown'],
  } as const satisfies Record<VendorErrorCategory, readonly [string, string]>

  // 传输层的 input 只说「被拒了」：服务商回过话且码点名了参数才是 input；服务商没回过话（本机请求头守卫拦下）是没发出去。
  const answeredBy = { input: { httpStatus: 400, upstreamCode: 'invalid_value' } } as Partial<Record<VendorErrorCategory, Record<string, unknown>>>

  it.each(Object.entries(categories))('projects %s even when there is no readable explanation', (category, [problemClass, kind]) => {
    const message = encodeStructuredErrorMessage({ category, ...answeredBy[category as VendorErrorCategory] }, '')
    const decision = decideProblem(readGenerationFailureEvidence({ message, locale: 'en' }))
    expect(decision).toMatchObject({ class: problemClass, code: `generation.${kind}`, kind })
    expect(decision.titleKey).toBeTruthy()
    expect(decision.reasonKey).toBeTruthy()
    expect(decision.hintAction).toBe(decision.primary)
  })

  it('input the provider never answered (local header guard) is not-sent, not a provider rejection', () => {
    const decision = decideProblem(readGenerationFailureEvidence({ message: encodeStructuredErrorMessage({ category: 'input' }, ''), locale: 'en' }))
    expect(decision).toMatchObject({ class: 'ours', code: 'generation.submission-not-sent', kind: 'submission-not-sent' })
  })
})

describe('structured domain failures', () => {
  it('keeps unrecognized external markers within the capture vocabulary', () => {
    expect(captureErrorCode('[nomi-capture:unexpected]')).toBe('unknown')
    expect(captureErrorCode('[nomi-capture:network]')).toBe('network')
    expect(captureErrorCode('unmarked')).toBeNull()
  })

  it('preserves domain identity when wire spellings overlap', () => {
    expect(projectDomainProblem('modelList', 'auth')).toEqual({ class: 'account', code: 'modelList.auth' })
    expect(projectDomainProblem('tikhub', 'auth')).toEqual({ class: 'account', code: 'tikhub.auth' })
    expect(projectDomainProblem('capture', 'network')).toEqual({ class: 'network', code: 'capture.network' })
    expect(projectDomainProblem('trash', 'unknown')).toEqual({ class: 'unknown', code: 'trash.unknown' })
    expect(projectDomainProblem('providerRemoval', 'cancelled')).toEqual({ class: 'user', code: 'providerRemoval.cancelled' })
    expect(projectDomainProblem('transcript', 'cancelled')).toEqual({ class: 'user', code: 'transcript.cancelled' })
  })

  it('maps request, task and local operation codes to their registered class', () => {
    expect(projectDomainProblem('nomi', 'local-processing').class).toBe('ours')
    expect(projectDomainProblem('lane', 'agent_lane_provider_error').class).toBe('vendor')
    expect(projectDomainProblem('laneTool', 'tool_timed_out').class).toBe('network')
    expect(projectDomainProblem('trajectory', 'approval_denied_by_policy').class).toBe('account')
    expect(projectDomainProblem('videoDepth', 'media-failed').class).toBe('ours')
    expect(projectDomainProblem('resolve', 'generation_input_invalid').class).toBe('user')
    expect(projectDomainProblem('connection', 'CREDENTIAL_MISSING').class).toBe('account')
    expect(projectDomainProblem('draft', 'ratio_not_in_mode').class).toBe('user')
    expect(projectDomainProblem('admission', 'unknown_parameter').class).toBe('user')
    expect(projectDomainProblem('speech', 'engine-start-failed').class).toBe('ours')
    expect(projectDomainProblem('adapter', 'docs_not_understood').class).toBe('ours')
  })

  it('gives every accepted public MCP code a bounded identity', () => {
    for (const code of PUBLIC_ERROR_CODES) {
      expect(confirmPublicError(code, '').code).toBe(code)
      expect(projectDomainProblem('mcp', code).code).toBe(`mcp.${code}`)
    }
    expect(confirmPublicError('unregistered_failure', '').code).toBeNull()
  })
})
