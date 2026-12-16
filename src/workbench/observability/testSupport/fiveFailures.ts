// 「失败动作只读一张表」五种失败的真实形状（测试共用）。每一条都取自真正抛错 / 落盘的那一处，不手编新形状：
// 守卫拦下 = 发送前请求头守卫的唯一判据 illegalHeaderRequestError（vendorHttp.requestJson 与 Agent 出门都原样抛它，
// 非鉴权头有非法字符），按节点存盘的样子带上 IPC 外壳；不经 requestJson（原始出网口只给传输主人，见 eslint raw-vendor-send）。
// 400 = 秘塔真实回包（#1990 的节点卡测试同一份）；429 / 结果不明 / 余额不足 = 既有测试里的原文。
import { illegalHeaderRequestError } from '../../../../electron/jsonUtils'
import { encodeStructuredErrorMessage, encodeVendorErrorMessage } from '../../../../electron/shared/vendorFailure'

export const FIVE_FAILURE_CASES = ['guard', 'rejected', 'ratelimit', 'unknown-result', 'insufficient-balance'] as const
export type FiveFailureCase = typeof FIVE_FAILURE_CASES[number]

const SUBMIT_URL = 'https://api.apimart.ai/v1/videos/generations'
export const METASO_400 = 'Idempotency-Key 不能超过 128 个字符 (2013)'
const ipcWrapped = (message: string) => `Error invoking remote method 'nomi:tasks:run': Error: ${message}`

/** 守卫拦下：请求头 X-Note 写中文，守卫判出的那个结构化错（requestJson 在发请求之前原样抛出它）。 */
export async function guardFailureRaw(): Promise<string> {
  const error = illegalHeaderRequestError({ Authorization: 'Bearer k', 'Content-Type': 'application/json', 'X-Note': '标题' },
    { vendorKey: 'apimart', method: 'POST', url: SUBMIT_URL })
  if (!error) throw new Error('guard fixture: the header guard did not reject a non-ByteString header')
  return ipcWrapped(encodeVendorErrorMessage(error))
}

/** 服务商回 400、没点名参数（节点存的 node.error 真实形状）。 */
export function rejected400Raw(upstreamMsg = METASO_400): string {
  const structured = { vendorKey: 'apimart', method: 'POST', url: SUBMIT_URL, httpStatus: 400, upstreamMsg, category: 'input', retryable: false }
  return ipcWrapped(encodeStructuredErrorMessage(structured, `Provider request failed (HTTP 400) at apimart POST ${SUBMIT_URL}: ${upstreamMsg}`))
}

export async function fiveFailureRaws(): Promise<Record<FiveFailureCase, string>> {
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
export const PAID_RERUN_EXPECTED: Readonly<Record<FiveFailureCase, boolean>> = {
  guard: true,
  rejected: true,
  ratelimit: true,
  'unknown-result': false,
  'insufficient-balance': true,
}
