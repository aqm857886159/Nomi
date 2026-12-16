// 「失败动作只读一张表」五种失败的真实形状（测试共用）。每一条都取自真正抛错 / 落盘的那一处，不手编新形状：
// 守卫拦下 = vendorHttp.requestJson 的发送前请求头守卫真抛出来的那个错（非鉴权头有非法字符），按节点存盘的样子带上 IPC 外壳；
// 400 = 秘塔真实回包（#1990 的节点卡测试同一份）；429 / 结果不明 / 余额不足 = 既有测试里的原文。
import { vi } from 'vitest'
import { requestJson } from '../../../../electron/vendor/vendorHttp'
import { encodeStructuredErrorMessage, encodeVendorErrorMessage, VendorRequestError } from '../../../../electron/shared/vendorFailure'
import type { Vendor } from '../../../../electron/catalog/types'

export const FIVE_FAILURE_KINDS = ['guard', 'rejected', 'ratelimit', 'unknown-result', 'insufficient-balance'] as const
export type FiveFailureKind = typeof FIVE_FAILURE_KINDS[number]

const SUBMIT_URL = 'https://api.apimart.ai/v1/videos/generations'
export const METASO_400 = 'Idempotency-Key 不能超过 128 个字符 (2013)'
const ipcWrapped = (message: string) => `Error invoking remote method 'nomi:tasks:run': Error: ${message}`

/** 守卫拦下：真去调一次 requestJson（请求头 X-Note 写中文），它在发请求之前抛错；fetch 一次都不许被调到。 */
export async function guardFailureRaw(): Promise<string> {
  const fetchSpy = vi.fn()
  vi.stubGlobal('fetch', fetchSpy)
  try {
    const vendor = { key: 'apimart', authType: 'bearer', baseUrlHint: 'https://api.apimart.ai' } as unknown as Vendor
    const error = await requestJson(vendor, 'k', 'POST', SUBMIT_URL, { 'X-Note': '标题' }, {}, { a: 1 }).then(() => null, (caught: unknown) => caught)
    if (!(error instanceof VendorRequestError)) throw new Error('guard fixture: requestJson did not throw the structured header error')
    if (fetchSpy.mock.calls.length !== 0) throw new Error('guard fixture: fetch was called')
    return ipcWrapped(encodeVendorErrorMessage(error))
  } finally {
    vi.unstubAllGlobals()
  }
}

/** 服务商回 400、没点名参数（节点存的 node.error 真实形状）。 */
export function rejected400Raw(upstreamMsg = METASO_400): string {
  const structured = { vendorKey: 'apimart', method: 'POST', url: SUBMIT_URL, httpStatus: 400, upstreamMsg, category: 'input', retryable: false }
  return ipcWrapped(encodeStructuredErrorMessage(structured, `Provider request failed (HTTP 400) at apimart POST ${SUBMIT_URL}: ${upstreamMsg}`))
}

export async function fiveFailureRaws(): Promise<Record<FiveFailureKind, string>> {
  return {
    guard: await guardFailureRaw(),
    rejected: rejected400Raw(),
    ratelimit: '429 concurrency limit exceeded',
    'unknown-result': 'NOMI_ERR::submission-unknown::The provider did not confirm this submission',
    'insufficient-balance': 'insufficient balance (taskId=x, kind=video)',
  }
}

/**
 * 付费重跑入口（主或次里含 retry；结果不明不在里面）的期望——照今天的判法逐种写死，改前改后同一份。
 * 余额不足今天在里面：动作表给它「去模型接入」为主、「重试」为次（对照表 §四写的 false 与代码不符，以代码为准）。
 */
export const PAID_RERUN_EXPECTED: Readonly<Record<FiveFailureKind, boolean>> = {
  guard: true,
  rejected: true,
  ratelimit: true,
  'unknown-result': false,
  'insufficient-balance': true,
}
