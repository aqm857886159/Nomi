// Agent lane · 失败结果 → 界面文案的**唯一**边界。
//
// 2026-09-11 用户真机截图：Agent 面板顶部飘出一行红色英文原文
// 「The agent is opening a conversation. Try again after it opens.」。那不是文案没翻译，
// 是主进程的一句**内部不变量断言**被当成了产品文案：
//
//   laneIpc 的 catch 把 `error.message` 原样过桥 → `checked()` 把它重新包成
//   `new Error(result.message)`（丢掉同一份结果里已经带着的 `code`）→ `friendlyError`
//   在分类表里找不到这句散句，就把它当「服务商原话」印进了红色横幅。
//
// 这一层就是那条通路的收口：**只认码**。`diagnostic` 只进 console 与「技术详情」，
// 任何情况下都不会成为界面文字——它可能是内部断言、第三方栈文本，或一句没翻译的英文，
// 三者都不是用户能据以行动的事实。
import { isLaneErrorCode } from '../../../../electron/shared/agentLane/laneErrorCodes'
import { projectDomainProblem, type LaneErrorCode, type NomiProblemIdentity } from '../../../../electron/shared/observability/errorTaxonomy'
import type { LaneAssistantFault } from '../../../../electron/shared/agentLane/laneAssistantFault'
import type { TranslationKey } from '../../../i18n/translationKey'
import { describeSurfaceFailure } from '../../observability/classifyError'
import { logRendererError } from '../../../desktop/rendererLog'
import type { UserText } from '../../project/projectOperationFailureText'

type Translate = (key: string, options?: Record<string, unknown>) => string

/**
 * 码 → **整键**。存整键而不是在别处拼 `agentLaneError.${code}`：整键字面量才是死键门岗认的
 * 精确引用，拼出来的动态前缀会盖掉整个命名空间的死键检测（`src/i18n/translationKey.ts` 的理由）。
 * `satisfies` 让编译器顺带校验每个键真的在词典里，且一个码都不许漏。
 */
export const LANE_ERROR_TEXT_KEY = {
  agent_lane_bridge_absent: 'agentLaneError.agent_lane_bridge_absent',
  agent_lane_closed: 'agentLaneError.agent_lane_closed',
  agent_lane_disposed: 'agentLaneError.agent_lane_disposed',
  agent_lane_opening: 'agentLaneError.agent_lane_opening',
  agent_lane_owner_mismatch: 'agentLaneError.agent_lane_owner_mismatch',
  agent_lane_workspace_stale: 'agentLaneError.agent_lane_workspace_stale',
  agent_lane_invalid_command: 'agentLaneError.agent_lane_invalid_command',
  agent_lane_request_duplicate: 'agentLaneError.agent_lane_request_duplicate',
  agent_lane_provider_error: 'agentLaneError.agent_lane_provider_error',
  agent_lane_model_unconfigured: 'agentLaneError.agent_lane_model_unconfigured',
  agent_skill_unavailable: 'agentLaneError.agent_skill_unavailable',
  agent_skill_version_changed: 'agentLaneError.agent_skill_version_changed',
  agent_lane_input_reference_invalid: 'agentLaneError.agent_lane_input_reference_invalid',
  agent_lane_input_cancelled: 'agentLaneError.agent_lane_input_cancelled',
  agent_lane_original_media_unavailable: 'agentLaneError.agent_lane_original_media_unavailable',
  agent_lane_attachment_gone: 'agentLaneError.agent_lane_attachment_gone',
  agent_lane_attachment_unread: 'agentLaneError.agent_lane_attachment_unread',
  project_agent_attachment_invalid: 'agentLaneError.project_agent_attachment_invalid',
  project_binding_stale: 'agentLaneError.project_binding_stale',
  project_identity_unavailable: 'agentLaneError.project_identity_unavailable',
  project_agent_unavailable: 'agentLaneError.project_agent_unavailable',
  agent_lane_conversation_missing: 'agentLaneError.agent_lane_conversation_missing',
  agent_lane_conversation_private_access: 'agentLaneError.agent_lane_conversation_private_access',
  agent_lane_conversation_damaged: 'agentLaneError.agent_lane_conversation_damaged',
  agent_lane_conversation_exists: 'agentLaneError.agent_lane_conversation_exists',
  agent_lane_conversation_in_use: 'agentLaneError.agent_lane_conversation_in_use',
  agent_lane_busy_running: 'agentLaneError.agent_lane_busy_running',
  agent_lane_tidy_nothing: 'agentLaneError.agent_lane_tidy_nothing',
  agent_lane_tidy_failed: 'agentLaneError.agent_lane_tidy_failed',
  agent_lane_approval_missing: 'agentLaneError.agent_lane_approval_missing',
  agent_lane_execute_failed: 'agentLaneError.agent_lane_execute_failed',
} as const satisfies Record<LaneErrorCode, TranslationKey>

/**
 * 把跨进程来的任意一格**当字符串用之前**先收成字符串。
 *
 * 这一层是用户看到字之前的最后一道。它的类型说 `diagnostic: string` / `message: string`，但
 * 那是**我们这侧的声明**，不是运行时保证：自定义 Error 子类过 IPC 会掉类型、只剩普通字段
 * （方案「先查别人」里 VS Code 踩过的那条），preload 与渲染层版本不齐时这一格就可能是
 * `undefined`。此时 `raw.trim()` 抛 TypeError——而抛的位置正是**接错误的 catch 里**，
 * 于是这次失败连一句兜底话都没有，用户什么都看不到。那比印出一句英文原文更糟。
 *
 * 所以这里不信类型、只看值：不是字符串就当空串，由调用处走兜底句那一档。
 */
function asText(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

/**
 * 一次 lane 命令的失败。**带着码过来**，不是一句话——`Error.message` 只是为了让它在
 * 日志/断点里仍然看得懂，读它的人要的是 `laneCode`。
 */
export class LaneCommandFailure extends Error {
  readonly laneCode: LaneErrorCode
  /** 诊断串：日志与「技术详情」用。**不是界面文案。** */
  readonly diagnostic: string
  /** 用不了的附件是哪几个素材（只有附件那两种失败才有）。 */
  readonly assetIds: readonly string[]
  constructor(laneCode: LaneErrorCode, diagnostic: string, assetIds: readonly string[] = []) {
    // 收在**构造处**，不是等到取文案时才收：这个构造器就长在 IPC 边界上
    // （`new LaneCommandFailure(result.code, result.diagnostic)`），实参是刚过完桥的原始格。
    // 早一步收，`this.diagnostic` 对所有下游就都是字符串了；晚一步收，连这里的模板拼接
    // 都可能先抛——而它跑在 catch 里，抛出去就等于这次失败彻底消失。
    const text = asText(diagnostic)
    super(`${laneCode}${text ? `: ${text}` : ''}`)
    this.name = 'LaneCommandFailure'
    this.laneCode = laneCode
    this.diagnostic = text
    this.assetIds = assetIds
  }
}

/** 将 LaneCommandFailure 转为桥结果，集中 `.diagnostic` 读取于单一错误边界 owner。 */
export function laneCommandFailureAsResult(error: LaneCommandFailure): {
  ok: false
  code: LaneErrorCode
  diagnostic: string
} {
  return { ok: false, code: error.laneCode, diagnostic: error.diagnostic }
}

/**
 * 把任意一个失败变成**一句可以印在界面上的话**。
 *
 * 三档：
 *   ① 带 lane 码（且不是兜底码）→ 按码取本地化文案。原始串一个字都不进界面。
 *   ② 兜底码 / 普通 Error → 交给生成域那份分类器（供应商配额、内容安全、余额…这些用户
 *      **必须**读到的服务商原话仍旧照常露出，D4「缺口明着标」）。
 *   ③ 分类器也不认（`unknown`）且原始串是拉丁散句 → 一句通用的本地化提示，原始串进 console。
 *      这一档就是这次泄漏的落点，现在 fail-closed。
 */
export type ProjectedLaneFailure = Readonly<{
  /** 已按当前语言翻好的用户可见原因；给 V4ErrorBar 作 localizedReason，绝不交给 describeSurfaceFailure 重猜。 */
  localizedReason: string
  /** 机器码或原始诊断串；给 V4ErrorBar 的技术详情与分类器参考，永不作为主摘要。 */
  raw: string
  /** 结构化问题身份；lane 错误直接保留 lane.*，绝不落成 generation.unknown。 */
  identity?: NomiProblemIdentity
}>

/** 把一次 lane 命令失败投影成结构化展示对象，保留真实本地化文案、技术详情与 lane.* 问题身份。 */
export function projectLaneCommandFailure(error: unknown, t: Translate, attachmentNames?: string): ProjectedLaneFailure {
  const laneCode: LaneErrorCode | null = error instanceof LaneCommandFailure && isLaneErrorCode(error.laneCode)
    ? error.laneCode
    : error instanceof Error && isLaneErrorCode(asText(error.message).trim())
      ? asText(error.message).trim() as LaneErrorCode
      : null
  const localizedReason = attachmentNames && laneCode === 'agent_lane_attachment_gone' ? t('agentPanelV4.attachmentsGone', { names: attachmentNames })
    : attachmentNames && laneCode === 'agent_lane_attachment_unread' ? t('agentPanelV4.attachmentsUnread', { names: attachmentNames })
      : laneFailureText(error, t)
  if (laneCode) {
    const diagnostic = error instanceof LaneCommandFailure ? error.diagnostic.trim() : ''
    const raw = laneCode === 'agent_lane_execute_failed'
      ? (diagnostic || laneCode)
      : (diagnostic && diagnostic !== laneCode ? `${laneCode}: ${diagnostic}` : laneCode)
    const identity = laneCode === 'agent_lane_execute_failed' && diagnostic
      ? (() => {
          const classified = describeSurfaceFailure(diagnostic)
          return classified.kind !== 'unknown' ? classified.identity : projectDomainProblem('lane', laneCode)
        })()
      : projectDomainProblem('lane', laneCode)
    return { localizedReason, raw, identity }
  }
  const raw = error instanceof Error ? asText(error.message) : typeof error === 'string' ? error : ''
  return { localizedReason, raw: raw || localizedReason }
}

export function laneFailureText(error: unknown, t: Translate): UserText {
  // fail-closed 取词（见上面注释）：返回值只来自词典键或分类后的本地化句，不含原文，可以当界面文案。
  return laneFailureTextOf(error, t) as UserText
}

function laneFailureTextOf(error: unknown, t: Translate): string {
  const code: LaneErrorCode | null = error instanceof LaneCommandFailure && isLaneErrorCode(error.laneCode) ? error.laneCode
    : isLaneErrorCode(error instanceof Error ? asText(error.message).trim() : '') ? asText((error as Error).message).trim() as LaneErrorCode
      : null
  if (code && code !== 'agent_lane_execute_failed') return t(LANE_ERROR_TEXT_KEY[code])

  const raw = asText(error instanceof LaneCommandFailure ? error.diagnostic
    : error instanceof Error ? error.message : typeof error === 'string' ? error : '')
  if (!raw.trim()) return t('agentResident.sendFailed')
  return classifiedFailureText(raw, t, 'agentResident.sendFailed', code)
}

/** 投影给一条出错助手消息的两样事实：pi 判的「瞬时」，以及不是服务商原话的那几类（`fault`）。 */
export type AssistantFailureFacts = { readonly transient?: boolean; readonly fault?: LaneAssistantFault }

/**
 * 超时这一类的问题身份：投影已经给了事实，直接用它原来的码（`model-timeout:<相位>`），不拿报文或界面上那句话重判。
 * 其余几类返回 `undefined`，维持原来的归类。
 */
export function assistantFaultProblem(fault: LaneAssistantFault | undefined): NomiProblemIdentity | undefined {
  return fault?.kind === 'model-timeout' ? projectDomainProblem('trace', `model-timeout:${fault.phase}`) : undefined
}

/**
 * 看门狗 / pi 自己判的那几类 → 一句人话。**按事实取词条，不读原文**：原文是我们或 pi 写的英文，
 * 印出去就是 NF-1001-0004 那句「Nomi model idle timeout after 120000ms」。整键字面量，死键门岗认得。
 */
function assistantFaultText(fault: LaneAssistantFault, t: Translate): string {
  switch (fault.kind) {
    case 'context-overflow': return t('agentResident.faultContextOverflow')
    case 'stream-cut': return t('agentResident.faultStreamCut')
    case 'output-truncated':
      return fault.cutToolCall
        ? t('agentResident.faultOutputTruncatedToolCall')
        : t('agentResident.faultOutputTruncated')
    case 'model-timeout':
      return fault.phase === 'first-token' ? t('agentResident.faultFirstToken', { seconds: fault.seconds })
        : t('agentResident.faultIdle', { seconds: fault.seconds })
  }
}

/**
 * 助手回合以 `stopReason: 'error'` 收场时带回来的服务商报文 → 面板那一行红字。
 * 与 `laneFailureText` 同一套分类、同一条 fail-closed 规矩；区别只在兜底句：这一路的原文来自
 * 服务商，认不出就老实说「服务商返回了一个没见过的错误」并给出能做的事。原始串只进日志。
 */
export function providerFailureText(raw: unknown, t: Translate, options?: AssistantFailureFacts): string {
  if (options?.fault) return assistantFaultText(options.fault, t)
  const text = asText(raw)
  if (!text.trim()) return t('agentResident.providerUnknownError')
  return classifiedFailure(text, t, 'agentResident.providerUnknownError', options).text
}

/**
 * 这条服务商报文会不会落到「认不出」兜底句。**纯判断，不记日志**——渲染层在 effect 里按条目去重后自己记一次。
 * 以前日志写在 `providerFailureText` 里，而它在 `useMemo` 的投影里每个流式快照重算一次，同一条错误记了 28 次。
 */
export function providerFailureIsUnclassified(raw: unknown, options?: AssistantFailureFacts): boolean {
  if (options?.fault) return false
  const text = asText(raw)
  return Boolean(text.trim()) && classifiedFailure(text, () => '', 'agentResident.providerUnknownError', options).unclassified
}

/**
 * 流里还没记过日志的「认不出」错误条目 → 要记的原始报文。`seen` 按条目 id 去重（调用方持有，跨渲染保留）：
 * 同一份投影重算多少次，同一条错误只出一次。纯函数——真正写日志的是调用方的 effect。
 */
export function takeUnclassifiedProviderFailures(
  items: readonly { readonly kind: string; readonly identity?: string; readonly raw?: string; readonly recovered?: true; readonly transient?: true; readonly fault?: LaneAssistantFault }[],
  seen: Set<string>,
): string[] {
  const diagnostics: string[] = []
  for (const item of items) {
    if (item.kind !== 'error' || item.recovered || !item.raw || !item.identity || seen.has(item.identity)) continue
    seen.add(item.identity)
    if (providerFailureIsUnclassified(item.raw, { transient: item.transient, fault: item.fault })) diagnostics.push(item.raw)
  }
  return diagnostics
}

function classifiedFailureText(raw: string, t: Translate, fallbackKey: 'agentResident.sendFailed' | 'agentResident.providerUnknownError', code: LaneErrorCode | null): string {
  const result = classifiedFailure(raw, t, fallbackKey)
  // 用户读不到的东西不留在界面上，但**必须**留在某处——否则这条错误就彻底消失了。
  // 发送失败是一次性事件（catch 里调一次），在这里记；服务商报文那一路在 effect 里记（见 providerFailureIsUnclassified）。
  if (result.unclassified) logRendererError('lane-unclassified-failure', undefined, { code, diagnostic: raw })
  return result.text
}

function classifiedFailure(raw: string, t: Translate, fallbackKey: 'agentResident.sendFailed' | 'agentResident.providerUnknownError', options?: { readonly transient?: boolean }): { text: string; unclassified: boolean } {
  // pi 判过「瞬时」（断线 / 超时 / 限流 / 5xx）是**输入事实**：判定处遇到「认不出」时归到网络类，这里不再改判。
  const report = describeSurfaceFailure(raw, options?.transient)
  return report.kind === 'unknown' ? { text: t(fallbackKey), unclassified: true } : { text: report.reason, unclassified: false }
}
