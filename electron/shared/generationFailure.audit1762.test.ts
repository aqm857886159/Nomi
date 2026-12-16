import { describe, expect, it } from 'vitest'
import { decideProblem } from './observability/errorTaxonomy'
import { formatTaskFailureMessage } from './generationFailureWire'
import { readGenerationFailureEvidence } from './generationFailureDetect'
import { encodeStructuredErrorMessage } from './vendorFailure'

const refusal = '你的请求未通过内容安全审核，请调整提示词或输入素材后重试。'
const input = { category: 'input', httpStatus: 400, vendorKey: 'example' }
const decide = (message: string) => decideProblem(readGenerationFailureEvidence({ message, locale: 'zh-CN' }))

const requestRefusalMatrix = {
  savedText: refusal,
  asyncTask: formatTaskFailureMessage(refusal, { taskId: 't1', kind: 'image' }, 'zh-CN'),
  upstreamText: encodeStructuredErrorMessage({ ...input, upstreamMsg: refusal }, 'HTTP 400'),
  upstreamCode: encodeStructuredErrorMessage({ ...input, upstreamCode: 'content_policy_violation' }, 'HTTP 400'),
}

describe('issue 1762: the error-card body agrees with the reason above it', () => {
  it.each(Object.entries(requestRefusalMatrix))('%s: a rejection without an identified input does not blame only the prompt', (_transport, message) => {
    const report = decide(message)
    expect(report).toMatchObject({
      kind: 'content-policy',
      reason: { key: 'generationCommon.observability.error.contentPolicy.requestReason' },
      hint: { key: 'generationCommon.observability.error.contentPolicy.requestHint' },
    })
  })

  it.each([
    ['InputImageSensitiveContentDetected.PrivacyInformation', 'input-image-blocked', 'inputImageBlocked'],
    ['InputTextSensitiveContentDetected', 'content-policy', 'contentPolicy'],
  ])('preserves a specific refusal code alongside a generic message: %s', (upstreamCode, kind, key) => {
    const message = encodeStructuredErrorMessage({ ...input, upstreamMsg: refusal, upstreamCode }, 'HTTP 400')
    expect(decide(message)).toMatchObject({ kind, reason: { key: `generationCommon.observability.error.${key}.reason` } })
  })

  it('keeps unclassified readable feedback and the provider code together', () => {
    const words = '本次渲染缺少匹配的工作环境'
    const message = encodeStructuredErrorMessage({ vendorKey: 'example', httpStatus: 418, upstreamMsg: words, upstreamCode: 'render_env' }, words)
    expect(decide(message)).toMatchObject({
      kind: 'unknown', reason: { text: words },
      hint: { key: 'generationCommon.observability.error.unknown.detailHintWithCode', params: { code: 'render_env' } },
    })
    expect(decide(words).hint).toEqual({ key: 'generationCommon.observability.error.unknown.detailHint' })
    expect(decide('').unknownWithoutDetail).toBe(true)
    expect(decide('参考图未通过内容安全审核').kind).toBe('input-image-blocked')
    expect(decide('提示词未通过安全审核').reason).toEqual({ key: 'generationCommon.observability.error.contentPolicy.reason' })
  })

  it('a request-level code stays request-level when remediation mentions an input image', () => {
    const message = encodeStructuredErrorMessage({ ...input, upstreamCode: 'content_policy_violation',
      upstreamMsg: 'Request blocked due to sensitive content. Adjust your prompt or input image.' }, 'HTTP 400')
    expect(decide(message).reason).toEqual({ key: 'generationCommon.observability.error.contentPolicy.requestReason' })
  })

  it.each(['参考图正在等待安全审核', '服务暂时不可用。如果未通过内容安全审核，我们会另行通知。'])(
    'does not turn review status or a conditional instruction into a refusal: %s', message => {
      expect(decide(message).kind).not.toMatch(/content-policy|input-image-blocked/)
    })

  it('does not infer a rejection from a pending review or diagnostics around the reply', () => {
    expect(decide('请求正在等待内容安全审核').kind).toBe('unknown')
    const message = encodeStructuredErrorMessage({ ...input, upstreamMsg: 'invalid dimensions' }, refusal)
    // 400 没有参数码：说「服务商拒绝了这次请求」，不被尾巴里的审核句带成内容拦截。
    expect(decide(message).kind).toBe('request-rejected')
  })
})
