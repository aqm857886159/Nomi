// Agent 工具失败 → 一条匿名遥测（2026-11-07）。
//
// 用户反馈「经常参数不合法 然后重试」；修完以后线上要能数出来：哪个工具、哪种失败、连到第几次、熔断拦没拦、
// 用的是哪一类模型。lane 在入参边界和 `after_tool` 各报一次失败事实（`OpenLaneOptions.onToolFailure`），
// 这里把它压成五格标识符——不带入参、不带正文、不带模型 id。
import { isShotWriter, shotDiagnosticField } from '../shared/agentCapabilities/shotDiagnosticFields'
import { isTimelineFailureCause, isTimelineFailureOperation, type TimelineFailureRecord } from '../shared/agentLane/timelineFailureRecord'
import { builtinVendorKeyOfKey } from '../shared/builtinVendorIdentity'
import { builtinVendorSeed, isLocalSeed } from '../catalog/builtinVendorSeeds'
import {
  agentToolCallsBucket, clampAgentRetryCount,
  type TelemetryResult,
} from '../shared/contracts/telemetry'
import {
  durationBucket, TELEMETRY_IDENTIFIER_PATTERN,
  type AgentToolFailedProps, type AgentTurnCompletedProps, type ModelClass,
} from './telemetryEvents'
import { generationIdentity, type NomiProblemIdentity } from '../shared/observability/errorTaxonomy'
import { isGenerationProblemCode } from '../shared/generationProblem'

/** `reason` = 起草期被拒的闭合原因码（`generationProblem.ts`），只有 `generation_input_invalid` 那一档才有。 */
export type AgentToolFailureFact = Readonly<{ toolName: string; code: string; attempt: number; breakerTripped: boolean; reason?: string; issues?: readonly string[]; record?: TimelineFailureRecord }>

export type AgentTurnCompletedFact = Readonly<{
  result: TelemetryResult
  durationMs: number
  toolCallCount: number
  retryCount: number
  breakerTripped: boolean
  problem?: NomiProblemIdentity
}>

/**
 * 模型只到「种类」：内置云端家 = builtin，种子在本机的内置家 = local，其余（用户自建 / 中转）= custom。
 * 判据和出门的模型目录同一个（`catalog/outboundVendor.ts`：判种子，不判当前地址）；没选模型按 custom 算。
 */
export function modelClassOfVendor(vendorKey: string | undefined): ModelClass {
  const seed = vendorKey ? builtinVendorSeed(builtinVendorKeyOfKey(vendorKey)) : undefined
  if (!seed) return 'custom'
  return isLocalSeed(seed) ? 'local' : 'builtin'
}

/**
 * 失败事实 → 事件的标识符和按需附带的闭合原因与字段。
 *
 * 工具名的闭合表在构造上：只有这条 lane **注册过**的工具会报失败（入参边界只包注册的工具，pi 也只对
 * 找得到的工具跑 `after_tool`），而注册的全是我们自己的名字（目录里的动词 + 编码工具 + `list_models` 这类原生工具）。
 * 这里再守一道形状：不是小写标识符就记 `other`。失败码过不了形状记 `unknown`；次数封顶 5。
 */
export function agentToolFailedProps(fact: AgentToolFailureFact, input: Readonly<{ vendorKey?: string }>): AgentToolFailedProps {
  const toolName = TELEMETRY_IDENTIFIER_PATTERN.test(fact.toolName) ? fact.toolName : 'other'
  // 时间轴写入记真正的原因，不记那个约 40 种原因共用的公开码。
  const code = isTimelineFailureCause(fact.record?.cause) ? fact.record.cause : fact.code
  const failureCode = TELEMETRY_IDENTIFIER_PATTERN.test(code) ? code : 'unknown'
  const attempt = Math.min(5, Math.max(1, Math.trunc(Number.isFinite(fact.attempt) ? fact.attempt : 1))) as AgentToolFailedProps['attempt']
  return {
    toolName, failureCode, attempt, breakerTripped: fact.breakerTripped, modelClass: modelClassOfVendor(input.vendorKey),
    // 不在码表里的原因不记（宁可少一格，也不让一个表外字符串出门）。
    ...(isGenerationProblemCode(fact.reason) ? { reason: fact.reason } : {}),
    ...(isShotWriter(toolName) && fact.issues?.length ? { field: shotDiagnosticField(fact.issues[0]!) } : {}),
    ...(isTimelineFailureOperation(fact.record?.operation) ? { operation: fact.record.operation } : {}),
  }
}



/** Agent 一回合结算 → 匿名遥测属性（含总分母与 retryCount===0 一次做对率）。 */
export function agentTurnCompletedProps(
  fact: AgentTurnCompletedFact,
  input: Readonly<{ vendorKey?: string }>,
): AgentTurnCompletedProps {
  return {
    result: fact.result,
    durationBucket: durationBucket(fact.durationMs),
    modelClass: modelClassOfVendor(input.vendorKey),
    toolCallsBucket: agentToolCallsBucket(fact.toolCallCount),
    retryCount: clampAgentRetryCount(fact.retryCount),
    breakerTripped: Boolean(fact.breakerTripped),
    ...(fact.result === 'failure' ? fact.problem ?? generationIdentity('unknown') : {}),
  }
}
