// 验证失败 → 说人话的原因 + 该点哪个按钮。
//
// **归类不在这里判**：category 由 vendorHttp 在抛出点查表定好（401/403→auth、402→balance、
// 429→quota、400/422→input、5xx→server），经 verifier → service → meta 一路带过来。
// 这里只做「归类 → 文案 + 动作」的映射。绝不用关键词去猜 error 字符串——那是已经反复漏了
// 5 轮的反模式（见 2026-08-12 `fix(errors): 文本侧错误也在源头留住 category`）。
//
// 唯一例外是 404/405：它们不在 vendorHttp 的查表里（会落 unknown），但恰恰是最常见的一种
// ——地址少写/多写一段。用 httpStatus 数值判定，仍然是确定性的，不是猜措辞。

import type { DesktopProviderAdapterRun } from '../../desktop/onboardingBridgeTypes'
import { redactKernel } from '../../../electron/shared/redaction/redactKernel'
import { adapterModelProgressState, shouldShowAdapterModelRecovery } from './adapterVerificationViewModel'

type AdapterFailureAction = 'fixUrl' | 'fixKey' | 'retry' | 'askAssistant' | 'topUp'

export type AdapterFailureAdvice = {
  /** i18n key 后缀，落在 onboardingProviders.adapterVerification.why.* */
  reasonKey: string
  /** 主按钮。null = 只解释，不催用户做什么（如「对方服务器故障」，等就行）。 */
  action: AdapterFailureAction | null
}

export type AdapterFailureInput = {
  errorCategory?: string
  httpStatus?: number
  stage?: string
  /** 编译失败的结构化细分原因，主进程带过来（见 onboardingBridgeTypes.DesktopAdapterModeResult）。 */
  compileFailureReason?: string
  /**
   * 「**我们这边**缺什么」这一维（selfCheck.ts 的 AdapterSelfCheckReason）。
   *
   * 这张表此前只有一个维度——「上游怎么拒绝我们」。于是 Nomi 自己的能力缺口（缺一条查询接口、
   * 改图模式没声明参考图槽）全部落进 `unknown`，界面把一串英文甩给用户，再配一个「你自己接」
   * 的按钮：用户唯一能推断的是「我填错了」，而他没填错。09-11 群反馈那句「手动添加的模型都没法
   * 通过验证」看到的就是这一格。两维正交，我们这边的缺口优先说。
   */
  selfCheckReason?: string
}

export function adapterFailureAdvice(input: AdapterFailureInput): AdapterFailureAdvice {
  // 我们这边的缺口先说——它不是上游拒绝了用户，改地址改密钥都没用。
  switch (input.selfCheckReason) {
    case 'async_without_query':
      return { reasonKey: 'asyncWithoutQuery', action: 'askAssistant' }
    case 'reference_slot_missing':
      return { reasonKey: 'referenceSlotMissing', action: 'askAssistant' }
    case 'no_channel':
      return { reasonKey: 'noGenericContract', action: 'askAssistant' }
    case 'credential_rejected':
      return { reasonKey: 'auth', action: 'fixKey' }
    case 'endpoint_unreachable':
      return { reasonKey: 'network', action: 'fixUrl' }
    default:
      break
  }
  // 「这个 kind 在通用协议上没有标准端点」是编译失败里**性质不同**的一种：不是我们没读懂、
  // 也不是用户填错，而是这条路本来就不通（当前只有 3D）。这时候还说「我们没读懂文档」等于
  // 把用户往「换个地址再试」上引——他该走的是直接脚本 / ComfyUI 工作流那条真的走得通的路。
  // 判据是生产者带来的结构化原因，不是 error 文案里的关键词。
  if (input.compileFailureReason === 'no_generic_contract') {
    return { reasonKey: 'noGenericContract', action: 'askAssistant' }
  }
  // 编译失败 = 我们没读懂这家的文档，跟用户的配置无关 —— 直接给逃生口，别让他改地址瞎试。
  if (input.stage === 'compile' || input.stage === 'docs') {
    return { reasonKey: 'compile', action: 'askAssistant' }
  }
  // 地址类：404/405 不在 category 查表里，但它是最常见的一种，且用状态码判定是确定的。
  if (input.httpStatus === 404 || input.httpStatus === 405) {
    return { reasonKey: 'notFound', action: 'fixUrl' }
  }
  switch (input.errorCategory) {
    case 'auth':
      return { reasonKey: 'auth', action: 'fixKey' }
    case 'balance':
      return { reasonKey: 'balance', action: 'topUp' }
    case 'quota':
      // 限流是暂时的，重验就好；催他改配置反而误导。
      return { reasonKey: 'quota', action: 'retry' }
    case 'input':
      // 参数被拒 = 我们猜的请求形状不合这家口味 —— 让助手先核实文档。
      return { reasonKey: 'input', action: 'askAssistant' }
    case 'server':
      return { reasonKey: 'server', action: 'retry' }
    case 'network':
      return { reasonKey: 'network', action: 'fixUrl' }
    case 'timeout':
      return { reasonKey: input.selfCheckReason === 'step_timeout' ? 'selfCheckTimeout' : 'network', action: 'retry' }
    default:
      // 不认得就**别装懂**：说清「没看懂这个错」，把原文摆出来（UI 侧），给最通用的两条路。
      return { reasonKey: 'unknown', action: 'askAssistant' }
  }
}

/** 只把可公开的引用传给外部助手。显示名只在本机使用；文档、原始错误和凭据不交接。 */
export type AssistedModelTask = Readonly<{
  vendorKey: string
  modelKey: string
  baseUrl: string
  taskKind?: string
  reasonKey: string
  status?: number
  /** 只供当前页展示，不进任务正文。 */
  label: string
}>

function safeIdentifier(value: string): boolean {
  return value.length <= 160 && /^[\p{L}\p{N}][\p{L}\p{N}._:+-]*(?:\/[\p{L}\p{N}][\p{L}\p{N}._+-]*)*$/u.test(value)
    && redactKernel(value) === value
}

// 登记会把地址写回。不能只截取 origin 后提交，私有路径和签名会被覆盖。
function publicBaseUrl(value: string | undefined): string | undefined {
  if (!value || !/^https?:\/\/[\w.-]+(?::\d+)?(?:\/(?:api|openai|compatible-mode))?(?:\/v\d+(?:\.\d+)?(?:beta\d*|alpha\d*)?)?\/?$/i.test(value)) return
  try {
    const url = new URL(value)
    if (!url.hostname.includes('.') || /(?:^|\.)(?:localhost|local|internal)\.?$/i.test(url.hostname)) return
    if (/^(?:0|10|127|169\.254|172\.(?:1[6-9]|2\d|3[01])|192\.168)\./.test(url.hostname)) return
    if (redactKernel(url.hostname) === url.hostname) return value
  } catch { /* 无效地址留在本机 */ }
  return undefined
}

type RunModel = DesktopProviderAdapterRun['models'][number]

export function adapterSubmissionPending(run: DesktopProviderAdapterRun): boolean {
  return run.recovery?.userAction === 'reconcile_or_contact_provider'
    || Object.values(run.certificationOperations ?? {}).some(({ submissionState }) =>
      submissionState !== 'idle' && submissionState !== 'settled')
}

/** 失败行和打开后的任务复用同一个判定。重新读到已失效的结果时不能再复制旧目标。 */
export function adapterModelRecovery(run: DesktopProviderAdapterRun, model: RunModel, address?: string, pending = adapterSubmissionPending(run)) {
  if (!shouldShowAdapterModelRecovery(run.stage)) return null
  const state = adapterModelProgressState(model, true)
  const failure = model.modes.find(mode => mode.state === 'failed')
  // 同一模型的其他用法能用时，只请助手补上有明确失败记录的这一项。
  if (state !== 'failed' && state !== 'needs_attention' && !(state === 'partial' && failure)) return null
  const advice = adapterFailureAdvice(failure ?? {})
  const taskKind = failure?.taskKind ?? model.modes[0]?.taskKind
  const baseUrl = publicBaseUrl(address)
  const task: AssistedModelTask | undefined = advice.action === 'askAssistant' && !pending && baseUrl
    && run.selectedModelKeys.includes(model.modelKey) && safeIdentifier(run.vendorKey) && safeIdentifier(model.modelKey)
    && (!taskKind || safeIdentifier(taskKind))
    ? {
        vendorKey: run.vendorKey,
        modelKey: model.modelKey,
        label: model.labelZh,
        baseUrl,
        ...(taskKind ? { taskKind } : {}),
        reasonKey: advice.reasonKey,
        status: typeof failure?.httpStatus === 'number' ? failure.httpStatus : undefined,
      }
    : undefined
  return { advice, failure, task }
}
