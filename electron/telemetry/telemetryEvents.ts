import { isE2eModeEnabled } from '../shared/productionRunE2eFixtureGate'
import { isShotWriter, shotDiagnosticField } from '../shared/agentCapabilities/shotDiagnosticFields'
import { isTimelineFailureOperation, type TimelineFailureOperation } from '../shared/agentLane/timelineFailureRecord'
import { isPerfSummaryProps, type PerfSummaryProps } from '../shared/contracts/perfTelemetry'
import {
  AGENT_RETRY_COUNTS, AGENT_TOOL_CALLS_BUCKETS,
  GENERATION_FAILURE_STAGES, GENERATION_MODES, GENERATION_STAGE_DURATIONS, GENERATION_UPSTREAM_STATUSES,
  INSTALL_AGE_BUCKETS, LAST_EXIT_VALUES, MAIN_STALL_COUNT_VALUES, MAIN_STALL_MAX_VALUES, MODEL_CLASS_VALUES,
  ONBOARDING_STEPS, STARTUP_STAGES, TELEMETRY_IDENTIFIER_PATTERN, TELEMETRY_RESULT_VALUES, TIMELINE_ADOPTED_SOURCES,
  type AgentRetryCount, type AgentToolCallsBucket, type CapabilitySlot, type DurationBucket,
  type GenerationFailureStage, type GenerationMode, type GenerationStageDuration,
  type GenerationUpstreamStatus, type InstallAgeBucket, type LastExit, type MainStallCount, type MainStallMax, type ModelClass,
  type OnboardingStep, type StartupStage, type TelemetrySettingsView, type TelemetryResult, type TimelineAdoptedSource,
} from '../shared/contracts/telemetry'
import { isGenerationProblemCode, type GenerationProblemCode } from '../shared/generationProblem'

import { isProblemIdentity, type NomiProblemIdentity } from '../shared/observability/errorTaxonomy'
import { isTaskSettledProps, type TaskSettledProps } from '../shared/contracts/taskSettlement'
import { isTrajectorySubmissionProps, type TrajectorySubmissionProps } from '../shared/contracts/trajectorySubmission'

export { TELEMETRY_IDENTIFIER_PATTERN }
export type { DurationBucket, ModelClass };
const TELEMETRY_SCHEMA_VERSION = 1 as const
export const TELEMETRY_EVENT_NAMES = [
  'app.started',
  'app.previous_exit',
  'onboarding.step',
  'generation.completed',
  'timeline.adopted',
  'export.completed',
  'update.action',
  'agent.tool.failed',
  'agent.turn.completed',
  'perf.session.summary',
  'task.settled',
  'agent.trajectory.submitted',
] as const
export type TelemetryEventName = typeof TELEMETRY_EVENT_NAMES[number]
/**
 * 告知范围的版本号。用户在设置页 / 同意卡上看到并同意的是哪一版文字，就记哪一版。
 *   1 = 完成情况、耗时区间、失败原因类别、Agent 工具失败
 *   3 = 任务结算与按回合上传的 Agent 轨迹（正文另有开关）
 *   2 = 在 1 之上加「界面流畅度分档数字 + 粗略场景与设备档位」（perf.session.summary）
 * 加新**一类**数据 = 改告知文字 + 这里 +1 + 在下面的表里给新事件标上它需要的版本。
 * 给已有事件补一格、且这一格落在它已有的类里，不升档、不对已开启的人重新确认（用户 2026-11-13「已经开了 说明他愿意做数据反馈」）。
 * 2026-11-28 全维度闭环第 1 刀补的漏斗事件全部落在范围 1 的「完成情况、耗时区间、失败原因类别」内，物理闭合枚举，零内容字段。
 * 告知文字照样要改成属实：设置页说明与事件表的对账在 telemetryClaims.test.ts。
 */
export const TELEMETRY_SCOPE_VERSION = 3 as const
export type TelemetryScopeVersion = TelemetrySettingsView['scopeVersion']
/** 每个事件至少要用户同意过哪一版告知范围才能入队。Record 是穷举的：新增事件名不标版本就编译不过。 */
export const TELEMETRY_EVENT_MIN_SCOPE: Record<TelemetryEventName, TelemetryScopeVersion> = {
  'app.started': 1,
  'app.previous_exit': 1,
  'onboarding.step': 1,
  'generation.completed': 1,
  'timeline.adopted': 1,
  'export.completed': 1,
  'update.action': 1,
  // 范围 1 的「失败类别、Agent 工具失败」：工具名与失败码都是我们自己写的标识符，没有用户的一个字。
  'agent.tool.failed': 1,
  'agent.turn.completed': 1,
  'perf.session.summary': 2,
  'task.settled': 3,
  'agent.trajectory.submitted': 3,
}
type ExportFormat = 'mp4' | 'webm' | 'gif' | 'unknown'
type UpdateAction = 'check' | 'download' | 'install'
/**
 * 一次 Agent 工具调用失败（2026-11-07）。回答的是「哪个工具、哪种失败、第几次、熔断拦没拦」——
 * 用户反馈「经常参数不合法 然后重试」，线上要能数出来这件事是不是变少了。
 * 只有标识符：工具名是这条 lane 注册过的名字（否则 `other`），失败码是我们自己的码；不带入参、不带正文。
 *
 * `reason`（2026-11-08，可选第 6 格）：起草期被拒的**闭合原因**（`generationProblem.ts` 的码表，如 `unknown_model`）。
 * 粗码 `generation_input_invalid` 数不出「点名的模型不存在」和「没配默认模型」各几次；这一格数得出。
 * 仍在告知范围 1 的「失败类别」里：只能是码表里的值，校验拒收表外的任何字符串。
 */
export type AgentToolFailedProps = { toolName: string; failureCode: string; attempt: 1 | 2 | 3 | 4 | 5; breakerTripped: boolean; modelClass: ModelClass; reason?: GenerationProblemCode; field?: string; operation?: TimelineFailureOperation }

type OptionalIdentity = Partial<NomiProblemIdentity>
type OnboardingStepProps = OptionalIdentity & {
  step: OnboardingStep
  providerClass: ModelClass

}

export type AgentTurnCompletedProps = OptionalIdentity & {
  result: TelemetryResult
  durationBucket: DurationBucket
  modelClass: ModelClass
  toolCallsBucket: AgentToolCallsBucket
  retryCount: AgentRetryCount
  breakerTripped: boolean

}

type TimelineAdoptedProps = {
  capability: CapabilitySlot
  source: TimelineAdoptedSource
}

/**
 * 一次画布生成的结局（2026-11-13 补细）。每一格回答一个问题，取值全是闭合集合（`shared/contracts/telemetry.ts`）：
 *   mode / modelClass —— 哪种方式、哪一类模型；submitDuration / waitDuration —— 提交、等待（含取回落地）各多久；
 *   upstreamStatus —— 上游怎么答的（成功、鉴权、限流、其它 4xx、5xx、网络、超时、没发出去、受理后报失败、说不清）；
 *   failureStage 记失败阶段，class/code 来自共享的错误分类。
 */
type GenerationCompletedProps = OptionalIdentity & {
  capability: CapabilitySlot
  durationBucket: DurationBucket
  result: TelemetryResult
  mode: GenerationMode
  modelClass: ModelClass
  submitDuration: GenerationStageDuration
  waitDuration: GenerationStageDuration
  /** 取消时不带。 */
  upstreamStatus?: GenerationUpstreamStatus
  failureStage?: GenerationFailureStage
}
/** 主进程补的两格：渲染层只交界面那一份（`PerfSummaryProps`），主进程停顿由主进程自己的监视器给。 */
type PerfSessionSummaryProps = PerfSummaryProps & { mainStallMax: MainStallMax; mainStallCount: MainStallCount }

export type TelemetryProps =
  | { eventName: 'app.started'; props: { appMajor: number; appMinor: number; osFamily: 'macos' | 'windows' | 'linux' | 'other'; locale: 'zh-CN' | 'en'; /** 上一次启动是怎么结束的（本机退出标记，下次启动才知道）。 */ lastExit: LastExit; /** 安装至今粗账龄分档（兼容旧队列可选）。 */ installAgeBucket?: InstallAgeBucket } }
  // 上一次没好好结束时最远走到哪一步。收件口和日报已认得；客户端发送要等设置里的清单补上这半句。
  | { eventName: 'app.previous_exit'; props: { stage: StartupStage } }
  | { eventName: 'onboarding.step'; props: OnboardingStepProps }
  | { eventName: 'generation.completed'; props: GenerationCompletedProps }
  | { eventName: 'timeline.adopted'; props: TimelineAdoptedProps }
  | { eventName: 'export.completed'; props: OptionalIdentity & { format: ExportFormat; durationBucket: DurationBucket; result: TelemetryResult } }
  | { eventName: 'update.action'; props: OptionalIdentity & { action: UpdateAction; result: TelemetryResult } }
  | { eventName: 'agent.tool.failed'; props: AgentToolFailedProps }
  | { eventName: 'agent.turn.completed'; props: AgentTurnCompletedProps }
  | { eventName: 'task.settled'; props: TaskSettledProps }
  | { eventName: 'agent.trajectory.submitted'; props: TrajectorySubmissionProps }
  | { eventName: 'perf.session.summary'; props: PerfSessionSummaryProps }

type HistoricalGeneration = { eventName: 'generation.completed'; props: OptionalIdentity & { capability: CapabilitySlot; durationBucket: DurationBucket; result: TelemetryResult } }
export type TelemetryEnvelope = (TelemetryProps | HistoricalGeneration) & {
  schemaVersion: typeof TELEMETRY_SCHEMA_VERSION
  timestamp: string
  sessionId: string
  systemProps: { locale: 'zh-CN' | 'en'; osFamily: 'macos' | 'windows' | 'linux' | 'other'; appMajor: number; appMinor: number; /** 补丁位（2026-11-13）：「这版修好了吗」要分得开 0.24.0 和 0.24.1。 */ appPatch?: number; /** 只在「这个进程是被测试 / 走查启动的」时出现，值恒为 true；真实用户的事件里根本没有这一格。 */ automated?: true }
}

const EVENT_SET = new Set<string>(TELEMETRY_EVENT_NAMES)
const RESULT_SET = new Set<TelemetryResult>(TELEMETRY_RESULT_VALUES)
const DURATION_SET = new Set<DurationBucket>(['<1s', '1-5s', '>5s'])
const CAPABILITY_SET = new Set<CapabilitySlot>(['text', 'image', 'image-edit', 'video', 'audio', '3d'])
const EXPORT_SET = new Set<ExportFormat>(['mp4', 'webm', 'gif', 'unknown'])
const UPDATE_SET = new Set<UpdateAction>(['check', 'download', 'install'])
const MODEL_CLASS_SET = new Set<string>(MODEL_CLASS_VALUES)
const MODE_SET = new Set<string>(GENERATION_MODES)
const STAGE_DURATION_SET = new Set<string>(GENERATION_STAGE_DURATIONS)
const UPSTREAM_SET = new Set<string>(GENERATION_UPSTREAM_STATUSES)
const FAILURE_STAGE_SET = new Set<string>(GENERATION_FAILURE_STAGES)
const LAST_EXIT_SET = new Set<string>(LAST_EXIT_VALUES)
const STARTUP_STAGE_SET = new Set<string>(STARTUP_STAGES)
const INSTALL_AGE_SET = new Set<string>(INSTALL_AGE_BUCKETS)
const ONBOARDING_STEP_SET = new Set<string>(ONBOARDING_STEPS)
const AGENT_TOOL_CALLS_SET = new Set<string>(AGENT_TOOL_CALLS_BUCKETS)
const AGENT_RETRY_COUNT_SET = new Set<number>(AGENT_RETRY_COUNTS)
const TIMELINE_ADOPTED_SOURCE_SET = new Set<string>(TIMELINE_ADOPTED_SOURCES)
const MAIN_STALL_MAX_SET = new Set<string>(MAIN_STALL_MAX_VALUES)
const MAIN_STALL_COUNT_SET = new Set<string>(MAIN_STALL_COUNT_VALUES)

export function durationBucket(durationMs: number): DurationBucket {
  if (!Number.isFinite(durationMs) || durationMs < 1000) return '<1s'
  if (durationMs <= 5000) return '1-5s'
  return '>5s'
}

function osFamily(platform = process.platform): 'macos' | 'windows' | 'linux' | 'other' {
  if (platform === 'darwin') return 'macos'
  if (platform === 'win32') return 'windows'
  if (platform === 'linux') return 'linux'
  return 'other'
}

function isPrimitive(value: unknown): value is string | number | boolean {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
}

/** 白名单查表不做类型转换：外来值可能是数组、对象，`String()` 会让 `['en']` 混过去、让 `{toString:null}` 抛错。 */
function inSet(set: ReadonlySet<string>, value: unknown): boolean {
  return set.has(value as string)
}

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value).sort()
  return actual.length === keys.length && actual.every((key, index) => key === [...keys].sort()[index])
}

/**
 * 生成完成：键集合由结果推出来、必须恰好相等（多一格少一格都拒）——
 *   成功 = 基础 7 格 + upstreamStatus（只能是 ok）；取消 = 基础 7 格；
 *   失败 = 基础 7 格 + upstreamStatus（ok 只许配取回 / 落地两段）+ class/code + failureStage。
 */
const GENERATION_BASE_KEYS = ['capability', 'durationBucket', 'result', 'mode', 'modelClass', 'submitDuration', 'waitDuration'] as const
function isGenerationProps(props: Record<string, unknown>): boolean {
  if (!(CAPABILITY_SET.has(props.capability as CapabilitySlot) && DURATION_SET.has(props.durationBucket as DurationBucket) && RESULT_SET.has(props.result as TelemetryResult)
    && inSet(MODE_SET, props.mode) && inSet(MODEL_CLASS_SET, props.modelClass)
    && inSet(STAGE_DURATION_SET, props.submitDuration) && inSet(STAGE_DURATION_SET, props.waitDuration))) return false
  if (props.result === 'cancel') return hasExactKeys(props, GENERATION_BASE_KEYS)
  if (props.result === 'success') return hasExactKeys(props, [...GENERATION_BASE_KEYS, 'upstreamStatus']) && props.upstreamStatus === 'ok'
  return hasExactKeys(props, [...GENERATION_BASE_KEYS, 'upstreamStatus', 'class', 'code', 'failureStage'])
    && inSet(UPSTREAM_SET, props.upstreamStatus)
    // 上游答「成了」的失败只可能在取回 / 落地两段（钱花了、失败在我们这一侧）。
    && (props.upstreamStatus !== 'ok' || props.failureStage === 'fetch' || props.failureStage === 'land')
    && inSet(FAILURE_STAGE_SET, props.failureStage) && isProblemIdentity(props)
}

/** perf 汇总 = 渲染层那一份（`isPerfSummaryProps` 的白名单）+ 主进程补的两格。 */
function isPerfSessionSummaryProps(props: Record<string, unknown>): boolean {
  const { mainStallMax, mainStallCount, ...renderer } = props
  return inSet(MAIN_STALL_MAX_SET, mainStallMax) && inSet(MAIN_STALL_COUNT_SET, mainStallCount) && isPerfSummaryProps(renderer)
}

/** 成功和取消只有基础字段，失败必须携带匹配的一对分类与码。 */
function acceptsOutcome(props: Record<string, unknown>, base: string[], failed: boolean): boolean {
  return failed ? hasExactKeys(props, [...base, 'class', 'code']) && isProblemIdentity(props) : hasExactKeys(props, base)
}

/** reason、operation、field 是可选格：只许是闭合词表里的值（旧队列里没有它们的事件照旧合法）。 */
function hasAgentToolFailedKeys(props: Record<string, unknown>): boolean {
  const base = ['toolName', 'failureCode', 'attempt', 'breakerTripped', 'modelClass']
  if ('reason' in props && !isGenerationProblemCode(props.reason)) return false
  if ('field' in props && (!isShotWriter(props.toolName) || typeof props.field !== 'string' || shotDiagnosticField(props.field) !== props.field)) return false
  if ('operation' in props && !isTimelineFailureOperation(props.operation)) return false
  return hasExactKeys(props, [...base, ...['reason', 'operation', 'field'].filter((key) => key in props)])
}

function hasAppStartedKeys(props: Record<string, unknown>): boolean {
  const base = ['appMajor', 'appMinor', 'osFamily', 'locale', 'lastExit']
  if (!('installAgeBucket' in props)) return hasExactKeys(props, base)
  return hasExactKeys(props, [...base, 'installAgeBucket']) && inSet(INSTALL_AGE_SET, props.installAgeBucket)
}

function isOnboardingStepProps(props: Record<string, unknown>): boolean {
  if (!inSet(ONBOARDING_STEP_SET, props.step) || !inSet(MODEL_CLASS_SET, props.providerClass)) return false
  return acceptsOutcome(props, ['step', 'providerClass'], props.step === 'verify_failed')
}

function isExportCompletedProps(props: Record<string, unknown>): boolean {
  const baseValid = EXPORT_SET.has(props.format as ExportFormat)
    && DURATION_SET.has(props.durationBucket as DurationBucket)
    && RESULT_SET.has(props.result as TelemetryResult)
  return baseValid && acceptsOutcome(props, ['format', 'durationBucket', 'result'], props.result === 'failure')
}

function isAgentTurnCompletedProps(props: Record<string, unknown>): boolean {
  const base = ['result', 'durationBucket', 'modelClass', 'toolCallsBucket', 'retryCount', 'breakerTripped']
  const baseValid = RESULT_SET.has(props.result as TelemetryResult)
    && DURATION_SET.has(props.durationBucket as DurationBucket)
    && inSet(MODEL_CLASS_SET, props.modelClass)
    && inSet(AGENT_TOOL_CALLS_SET, props.toolCallsBucket)
    && typeof props.retryCount === 'number' && AGENT_RETRY_COUNT_SET.has(props.retryCount)
    && typeof props.breakerTripped === 'boolean'
  return baseValid && acceptsOutcome(props, base, props.result === 'failure')
}

/**
 * 「这个进程是谁启动的」——以启动事实为准，不靠猜：tests/ux/_launchApp.mjs 是走查 / 评测唯一的
 * 启动器，它钉死 NOMI_E2E=1（真实资料副本跑的付费测试也走它）。普通用户的 App 不会有这个变量。
 */
export function isAutomatedLaunch(env: NodeJS.ProcessEnv = process.env): boolean {
  return isE2eModeEnabled(env)
}

export function isTelemetryProps(value: unknown, eventName: TelemetryEventName): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const props = value as Record<string, unknown>
  if (eventName === 'agent.trajectory.submitted') return isTrajectorySubmissionProps(props)
  if (eventName === 'task.settled') return isTaskSettledProps(props)
  if (Object.values(props).some((item) => !isPrimitive(item))) return false
  if (eventName === 'app.started') return hasAppStartedKeys(props) && Number.isInteger(props.appMajor) && Number.isInteger(props.appMinor) && (['macos', 'windows', 'linux', 'other'] as readonly unknown[]).includes(props.osFamily) && (['zh-CN', 'en'] as readonly unknown[]).includes(props.locale) && inSet(LAST_EXIT_SET, props.lastExit)
  if (eventName === 'onboarding.step') return isOnboardingStepProps(props)
  if (eventName === 'generation.completed') return isGenerationProps(props)
  if (eventName === 'timeline.adopted') return hasExactKeys(props, ['capability', 'source']) && CAPABILITY_SET.has(props.capability as CapabilitySlot) && inSet(TIMELINE_ADOPTED_SOURCE_SET, props.source)
  if (eventName === 'export.completed') return isExportCompletedProps(props)
  if (eventName === 'app.previous_exit') return hasExactKeys(props, ['stage']) && inSet(STARTUP_STAGE_SET, props.stage)
  if (eventName === 'update.action') return acceptsOutcome(props, ['action', 'result'], props.result === 'failure') && UPDATE_SET.has(props.action as UpdateAction) && RESULT_SET.has(props.result as TelemetryResult)
  if (eventName === 'agent.tool.failed') return hasAgentToolFailedKeys(props)
    && typeof props.toolName === 'string' && TELEMETRY_IDENTIFIER_PATTERN.test(props.toolName)
    && typeof props.failureCode === 'string' && TELEMETRY_IDENTIFIER_PATTERN.test(props.failureCode)
    && Number.isInteger(props.attempt) && (props.attempt as number) >= 1 && (props.attempt as number) <= 5
    && typeof props.breakerTripped === 'boolean' && inSet(MODEL_CLASS_SET, props.modelClass)
  if (eventName === 'agent.turn.completed') return isAgentTurnCompletedProps(props)
  if (eventName === 'perf.session.summary') return isPerfSessionSummaryProps(props)
  return false
}

export function buildTelemetryEnvelope(input: TelemetryProps, sessionId: string, appVersion: string, locale: 'zh-CN' | 'en' = 'zh-CN', platform = process.platform, automated = isAutomatedLaunch()): TelemetryEnvelope {
  const [major = 0, minor = 0, patch = 0] = String(appVersion || '0.0.0').split('.').map((part) => Number.parseInt(part, 10) || 0)
  const now = new Date()
  const timestamp = `${now.toISOString().slice(0, 10)}T00:00:00.000Z`
  return { schemaVersion: TELEMETRY_SCHEMA_VERSION, timestamp, sessionId, eventName: input.eventName, props: input.props, systemProps: { locale, osFamily: osFamily(platform), appMajor: major, appMinor: minor, appPatch: patch, ...(automated ? { automated: true as const } : {}) } } as TelemetryEnvelope
}

/**
 * 整份信封的白名单。待发队列读盘时也过这一道：升级前入队的旧形状（没有补丁号、带已删的事件名或格子）
 * 在这里被丢掉，不报错（★1c：待发 ≤100 条、≤7 天，平时入队即发）。
 */
export function isTelemetryEnvelope(value: unknown): value is TelemetryEnvelope {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const envelope = value as Record<string, unknown>
  if (!envelope.systemProps || typeof envelope.systemProps !== 'object' || Array.isArray(envelope.systemProps)) return false
  const system = envelope.systemProps as Record<string, unknown>
  const historical = system.appMajor === 0 && typeof system.appMinor === 'number' && system.appMinor <= 24 && !('appPatch' in system)
  const systemKeys = ['locale', 'osFamily', 'appMajor', 'appMinor', ...(historical ? [] : ['appPatch']), ...('automated' in system ? ['automated'] : [])]
  const validSystem = Boolean(hasExactKeys(system, systemKeys) && (!('automated' in system) || system.automated === true) && (['zh-CN', 'en'] as readonly unknown[]).includes(system.locale) && (['macos', 'windows', 'linux', 'other'] as readonly unknown[]).includes(system.osFamily) && Number.isInteger(system.appMajor) && Number.isInteger(system.appMinor) && (historical || Number.isInteger(system.appPatch)))
  return hasExactKeys(envelope, ['schemaVersion', 'timestamp', 'sessionId', 'eventName', 'props', 'systemProps']) && envelope.schemaVersion === TELEMETRY_SCHEMA_VERSION && typeof envelope.timestamp === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(envelope.timestamp)
    && typeof envelope.sessionId === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(envelope.sessionId) && inSet(EVENT_SET, envelope.eventName) && validSystem && (isTelemetryProps(envelope.props, envelope.eventName as TelemetryEventName)
      || (historical && envelope.eventName === 'generation.completed' && isHistoricalGeneration(envelope.props)))
}

function isHistoricalGeneration(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false
  const props = value as Record<string, unknown>
  return CAPABILITY_SET.has(props.capability as CapabilitySlot) && RESULT_SET.has(props.result as TelemetryResult)
    && DURATION_SET.has(props.durationBucket as DurationBucket)
    && acceptsOutcome(props, ['capability', 'result', 'durationBucket'], props.result === 'failure')
}
