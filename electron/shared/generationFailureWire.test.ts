import { describe, expect, it } from 'vitest'
import { decideProblem } from './observability/errorTaxonomy'
import { parseVendorErrorFromMessage, stripVendorErrorMarker } from './generationFailureWire'
import { readGenerationFailureEvidence } from './generationFailureDetect'

const SHOT_06_MESSAGE =
  '[vendor-error:{"provider":"apimart","code":"1301","status":400,"message":"内容安全审核拒绝：画面描述含违规敏感元素"}] 内容安全审核拒绝：画面描述含违规敏感元素'

const SHOT_06_MARKER_ONLY =
  '[vendor-error:{"provider":"apimart","code":"1301","status":400,"message":"内容安全审核拒绝：画面描述含违规敏感元素"}]'

describe('legacy [vendor-error:{...}] shared wire boundary', () => {
  it('parses provider, code, status, and message from Shot 06 marker without leaking raw marker', () => {
    expect(parseVendorErrorFromMessage(SHOT_06_MESSAGE)).toMatchObject({
      vendorKey: 'apimart',
      upstreamCode: '1301',
      httpStatus: 400,
      upstreamMsg: '内容安全审核拒绝：画面描述含违规敏感元素',
      category: 'input',
      retryable: false,
    })

    expect(stripVendorErrorMarker(SHOT_06_MESSAGE)).toBe('内容安全审核拒绝：画面描述含违规敏感元素')
    expect(stripVendorErrorMarker(SHOT_06_MARKER_ONLY)).toBe('内容安全审核拒绝：画面描述含违规敏感元素')
  })

  it('handles nested brackets and braces inside quoted JSON message values', () => {
    const nested =
      '[vendor-error:{"provider":"apimart","code":"4001","status":400,"message":"bad [bracket] and {brace} payload"}] bad [bracket] and {brace} payload'
    expect(parseVendorErrorFromMessage(nested)).toMatchObject({
      vendorKey: 'apimart',
      upstreamCode: '4001',
      httpStatus: 400,
      upstreamMsg: 'bad [bracket] and {brace} payload',
    })
    expect(stripVendorErrorMarker(nested)).toBe('bad [bracket] and {brace} payload')
  })

  it('classifies Shot 06 moderation refusal coherently without leaking [vendor-error:{...}]', () => {
    for (const input of [SHOT_06_MESSAGE, SHOT_06_MARKER_ONLY]) {
      const decision = decideProblem(readGenerationFailureEvidence({ message: input, locale: 'zh-CN' }))
      expect(decision.kind).toBe('content-policy')
      expect(decision.vendorSide).toBe(true)
      expect(decision.providerMessage).toBe('内容安全审核拒绝：画面描述含违规敏感元素')
      expect(decision.raw).toBe('内容安全审核拒绝：画面描述含违规敏感元素')
      expect(decision.raw).not.toContain('[vendor-error:')
      expect(JSON.stringify(decision)).not.toContain('[vendor-error:')
    }
  })

  it('negative guards: ignores malformed JSON and unrelated bracketed text, and avoids false moderation hits', () => {
    expect(parseVendorErrorFromMessage('[vendor-error:{not-json}] fallback')).toBeNull()
    expect(stripVendorErrorMarker('[info] normal error text')).toBe('[info] normal error text')
    expect(parseVendorErrorFromMessage('[info] normal error text')).toBeNull()

    const pending = '[vendor-error:{"provider":"apimart","status":400,"message":"请求正在等待内容安全审核"}]'
    const decision = decideProblem(readGenerationFailureEvidence({ message: pending, locale: 'zh-CN' }))
    expect(decision.kind).not.toBe('content-policy')
    expect(decision.raw).not.toContain('[vendor-error:')
  })
})
