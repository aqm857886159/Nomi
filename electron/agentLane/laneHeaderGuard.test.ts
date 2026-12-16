// 对照表 #29：Agent 对话出门前的请求头守卫，与生成那边（vendorHttp.requestJson）同一份判据、同一个结构。
// 头里混进中文 / 全角时，真 SDK 拼头那一步会同步抛英文 ByteString 原文，分类器只能判「未知」；守卫在这之前拦下：
// fetch 一次都不调、errorMessage 是不带数字的固定句（不让 pi 的状态码正则误判成 502 去重试）、
// 诊断槽上挂与生成同结构的载荷，经同一个分类核判成守卫类（非鉴权头 → 没发出去；密钥 → 密钥有误）。
import { createModels, isRetryableAssistantError } from '@earendil-works/pi-ai'
import { describe, expect, it, vi } from 'vitest'
import { createNomiProvider } from './laneModelProvider.mts'
import { laneVendorFailureText } from '../shared/agentLane/laneAssistantFault'
import { decideProblem } from '../shared/observability/errorTaxonomy'
import { readGenerationFailureEvidence } from '../shared/generationFailureDetect'
import { parseVendorErrorFromMessage } from '../shared/generationFailureWire'
import { illegalHeaderRequestError } from '../jsonUtils'

const base = { kind: 'openai-compatible', providerId: 'fixture', modelId: 'chat', baseURL: 'https://fixture.invalid/v1' } as const

async function runOnce(config: Record<string, unknown>) {
  const fetchSpy = vi.fn(async () => new Response('{}', { status: 500 }))
  const { model, provider, credentials } = await createNomiProvider(config as never, fetchSpy as unknown as typeof fetch)
  const models = createModels({ credentials })
  models.setProvider(provider)
  const stream = models.streamSimple(model, { messages: [{ role: 'user', content: 'hi', timestamp: 0 }] })
  const events = []
  for await (const event of stream) events.push(event)
  return { result: await stream.result(), events, fetchSpy }
}

describe('Agent 出门请求头守卫（#29）', () => {
  it.each([
    ['非鉴权头含中文 → 没发出去', { ...base, authType: 'none', headers: { 'X-Note': '标题' } }, 'generation.submission-not-sent', 'input'],
    ['密钥含中文 → 密钥有误', { ...base, authType: 'api-key', apiKey: 'sk-键abc' }, 'generation.auth', 'auth'],
  ] as const)('%s', async (_label, config, code, category) => {
    const { result, events, fetchSpy } = await runOnce(config)
    expect(fetchSpy, '一个字节都没出本机').toHaveBeenCalledTimes(0)
    expect(result.stopReason).toBe('error')
    expect(events).toEqual([{ type: 'error', reason: 'error', error: result }])
    expect(result.errorMessage, '固定句：不带码点数字、不带 SDK 原文').not.toMatch(/\d|ByteString/)
    expect(isRetryableAssistantError(result), 'pi 不许当瞬时错误自动重试').toBe(false)

    const payload = laneVendorFailureText(result)
    expect(payload).toBeDefined()
    const problem = decideProblem(readGenerationFailureEvidence({ message: payload!, locale: 'zh-CN' }))
    expect(problem.code).toBe(code)
    expect(parseVendorErrorFromMessage(payload!)).toMatchObject({ category, retryable: false })
    expect(parseVendorErrorFromMessage(payload!).httpStatus).toBeUndefined()
  })

  it('与生成那边同一份结构：同一组头喂进共用守卫，得到同形的载荷', async () => {
    const { result } = await runOnce({ ...base, authType: 'none', headers: { 'X-Note': '标题' } })
    const lane = parseVendorErrorFromMessage(laneVendorFailureText(result)!)
    const shared = illegalHeaderRequestError({ 'X-Note': '标题' }, { vendorKey: 'fixture', method: 'POST', url: 'https://fixture.invalid/v1' })!.structured
    expect(lane).toEqual(shared)
  })

  it('头全安全时照常出门（守卫不误伤）', async () => {
    const { fetchSpy } = await runOnce({ ...base, authType: 'api-key', apiKey: 'sk-ascii-only', headers: { 'X-Note': 'title' } })
    expect(fetchSpy.mock.calls.length).toBeGreaterThan(0)
  })
})
