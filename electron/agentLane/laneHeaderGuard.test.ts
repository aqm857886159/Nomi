// 对照表 #29：Agent 对话出门前的请求头守卫，与生成那边（vendorHttp.requestJson）同一份判据、同一个结构。
// 头里混进中文 / 全角时，真 SDK 拼头那一步会同步抛英文 ByteString 原文，分类器只能判「未知」；守卫在这之前拦下：
// fetch 一次都不调、errorMessage 是不带数字的固定句（不让 pi 的状态码正则误判成 502 去重试）、
// 守卫的结构化失败记成这次调用的留证（refused），lane 投影读诊断槽、文本任务 / 编译器读 lastAttempt，拿到的是同一份，
// 经同一个分类核判成守卫类（非鉴权头 → 没发出去；密钥 → 密钥有误）。
import { createModels, isRetryableAssistantError } from '@earendil-works/pi-ai'
import { describe, expect, it, vi } from 'vitest'
import { createNomiProvider } from './laneModelProvider.mts'
import { callModelOnce } from './laneModelCall.mts'
import { LANE_STREAM_WATCHDOG, normalizeProviderErrorText } from './laneProviderGuard.mts'
import { laneAssistantFaultOf, laneVendorFailureText } from '../shared/agentLane/laneAssistantFault'
import { decideProblem } from '../shared/observability/errorTaxonomy'
import { readGenerationFailureEvidence } from '../shared/generationFailureDetect'
import { parseVendorErrorFromMessage } from '../shared/generationFailureWire'
import { VendorRequestError, encodeVendorErrorMessage } from '../shared/vendorFailure'
import { illegalHeaderRequestError } from '../jsonUtils'
import { observeModelFetch } from '../ai/modelCallFetch'
import { modelCallFailure } from '../ai/runtimeVendorError'

const base = { kind: 'openai-compatible', providerId: 'fixture', modelId: 'chat', baseURL: 'https://fixture.invalid/v1' } as const
const NON_AUTH = { ...base, authType: 'none', headers: { 'X-Note': '标题' } } as const
const BAD_KEY = { ...base, authType: 'api-key', apiKey: 'sk-键abc' } as const

const identityOf = (message: string) => decideProblem(readGenerationFailureEvidence({ message, locale: 'zh-CN' })).code

/** 走 lane 真正用的那条：provider 带看门狗（LANE_STREAM_WATCHDOG，与 laneHost / 一次性调用同一层）、真 SDK 协议。 */
async function runOnce(config: Record<string, unknown>) {
  const fetchSpy = vi.fn(async () => new Response('{}', { status: 500 }))
  const { model, provider, credentials } = await createNomiProvider(config as never, fetchSpy as unknown as typeof fetch, LANE_STREAM_WATCHDOG)
  const models = createModels({ credentials })
  models.setProvider(provider)
  const stream = models.streamSimple(model, { messages: [{ role: 'user', content: 'hi', timestamp: 0 }] })
  const events = []
  for await (const event of stream) events.push(event)
  return { result: await stream.result(), events, fetchSpy }
}

describe('Agent 出门请求头守卫（#29）', () => {
  it.each([
    ['非鉴权头含中文 → 没发出去', NON_AUTH, 'generation.submission-not-sent', 'input'],
    ['密钥含中文 → 密钥有误', BAD_KEY, 'generation.auth', 'auth'],
  ] as const)('%s', async (_label, config, code, category) => {
    const { result, events, fetchSpy } = await runOnce(config)
    expect(fetchSpy, '一个字节都没出本机').toHaveBeenCalledTimes(0)
    expect(result.stopReason).toBe('error')
    expect(events.at(-1)).toEqual({ type: 'error', reason: 'error', error: result })
    expect(result.errorMessage, '固定句：不带码点数字、不带 SDK 原文').not.toMatch(/\d|ByteString/)
    expect(isRetryableAssistantError(result), 'pi 不许当瞬时错误自动重试').toBe(false)
    expect(laneAssistantFaultOf(result.errorMessage), '不被认成超时 / 断流 / 输出截断').toBeUndefined()
    expect(normalizeProviderErrorText(result.errorMessage!, { structured: true }), '不被贴上归类标记').toBe(result.errorMessage)

    const payload = laneVendorFailureText(result)
    expect(payload).toBeDefined()
    expect(identityOf(payload!)).toBe(code)
    expect(parseVendorErrorFromMessage(payload!)).toMatchObject({ category, retryable: false })
    expect(parseVendorErrorFromMessage(payload!)?.httpStatus).toBeUndefined()
  })

  it('与生成那边同一份结构：同一组头喂进共用守卫，得到同形的载荷', async () => {
    const { result } = await runOnce(NON_AUTH)
    const lane = parseVendorErrorFromMessage(laneVendorFailureText(result)!)
    const shared = illegalHeaderRequestError({ 'X-Note': '标题' }, { vendorKey: 'fixture', method: 'POST', url: 'https://fixture.invalid/v1' })!.structured
    expect(lane).toEqual(shared)
  })

  it('文本任务 / 编译器那条（callModelOnce + 自己包的传输 + modelCallFailure）读到同一份守卫失败', async () => {
    const fetchSpy = vi.fn(async () => new Response('{}', { status: 500 }))
    const transport = observeModelFetch(fetchSpy as unknown as typeof fetch, { modelId: 'chat' })
    const { message } = await callModelOnce({ model: NON_AUTH as never, fetch: transport.fetch, content: 'hi', signal: new AbortController().signal })
    expect(fetchSpy).toHaveBeenCalledTimes(0)
    expect(message.stopReason).toBe('error')
    const failure = modelCallFailure({ vendorKey: 'fixture', errorMessage: message.errorMessage, attempt: transport.lastAttempt(), redact: transport.redact })
    expect(failure).toBeInstanceOf(VendorRequestError)
    expect(identityOf(encodeVendorErrorMessage(failure as VendorRequestError))).toBe('generation.submission-not-sent')
  })

  it('头全安全时照常出门（守卫不误伤）', async () => {
    const { fetchSpy } = await runOnce({ ...base, authType: 'api-key', apiKey: 'sk-ascii-only', headers: { 'X-Note': 'title' } })
    expect(fetchSpy.mock.calls.length).toBeGreaterThan(0)
  })
})
