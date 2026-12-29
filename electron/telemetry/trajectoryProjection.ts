import crypto from 'node:crypto'
import { containsPrivateShotKey, isShotWriter, shotDiagnosticField } from '../shared/agentCapabilities/shotDiagnosticFields'
import { outboundVendor } from '../catalog/outboundVendor'
import { redactKernel } from '../shared/redaction/redactKernel'
import { TRAJECTORY_CUSTOM_SKILL, isTrajectoryErrorKind, TURN_STEP_LIMIT, turnTextBudget, trajectoryArgumentText, trajectoryResultText, trajectoryIdentifier, trajectoryModel, type TrajectorySubmissionProps } from '../shared/contracts/trajectorySubmission'
import { stageDurationBucket } from '../shared/contracts/telemetry'
import { isDomainWireCode, projectDomainProblem } from '../shared/observability/errorTaxonomy'
import { isLaneApprovalNote } from '../shared/agentLane/laneContracts'
import { isClosedTrajectoryToolFailureCode, isToolInputIssueKind } from '../shared/agentLane/laneToolFailureEnvelope'
import { isGenerationProblemCode } from '../shared/generationProblem'
import { normalizeSkillLookupKey } from '../shared/skillKey'
import type {
  LaneTrajectoryEnvelope,
  LaneTrajectoryToolCall,
  LaneTrajectoryTurn,
  TrajectoryTurnInput,
} from '../shared/agentLane/laneTrajectory'
import { laneAssistantFaultOf } from '../shared/agentLane/laneAssistantFault'

/** 单个字符串出门前的上限。轨迹是给我们看趋势的，不是给我们看全文的。 */
const MAX_LABEL_CHARS = 120
/** 一次上报最多带几个回合。反馈只带「这一回合」，但开关开着的定期上报可能攒几个。 */
const MAX_TRAJECTORY_TURNS = 20
/** 一个回合最多带几次工具调用；再多也说明不了别的。 */
const MAX_TOOL_CALLS = TURN_STEP_LIMIT

/**
 * 会话 id → 稳定哈希。
 *
 * 为什么必须哈希：pi 把 cwd 编进会话目录名，会话 id 在我们这儿又跟 `/nomi-lane/<laneName>`
 * 绑着——`laneName` 是用户给对话起的名字。原样出门等于出门一段本机路径**加**一个用户起的标题。
 * 哈希之后仍然能回答唯一要紧的那个问题：「这几条轨迹是同一段对话吗」。
 */
export function trajectoryConversationId(sessionId: string): string {
  return crypto.createHash('sha256').update(String(sessionId)).digest('hex').slice(0, 16)
}

/** 一个**本应无害**的短标签出门前的样子：过第二道网 + 截断 + 空值兜底。 */
function label(value: unknown, fallback = 'unknown'): string {
  if (typeof value !== 'string') return fallback
  const clean = redactKernel(value)
  if (!clean) return fallback
  return clean.length > MAX_LABEL_CHARS ? clean.slice(0, MAX_LABEL_CHARS) : clean
}

function duration(value: unknown): number | null {
  return Number.isFinite(value) && Number(value) >= 0 ? Math.round(Number(value)) : null
}

/** token 计数与耗时的判据是同一条，只有「取不到时算什么」不同：计数是 0，耗时是「不知道」。 */
function count(value: unknown): number {
  return duration(value) ?? 0
}

/**
 * 工具参数 → **键名**。
 *
 * 递归只走一层就停：`{ shots: [{ prompt: '…' }] }` 出门的是 `['shots']`，不是
 * `['shots', 'shots[0].prompt']`。再深一层就开始泄露 Agent 填了什么形状的内容，
 * 而「它填了 shots 这一格没有」已经够回答「动词翻对了吗」。
 * 键名本身也过一遍第二道网——键名可以是模型现编的（MCP 工具的自由 schema）。
 */
function argumentKeys(tool: TrajectoryTurnInput['tools'][number]): string[] {
  const args = tool.arguments
  if (!args || typeof args !== 'object' || Array.isArray(args)) return []
  return Object.keys(args).slice(0, 40).map(key => isShotWriter(tool.name) ? shotDiagnosticField(key) : label(key, 'key')).sort()
}

function includesPrivateShotData(tools: TrajectoryTurnInput['tools']): boolean {
  // 目录回执可能列出自接模型的设置，随后还会被正文复述。两种上报共用这个决定。
  return tools.some(tool => tool.name === 'list_models' || (isShotWriter(tool.name)
    && (containsPrivateShotKey(tool.name, tool.arguments)
      || tool.issues?.some(path => shotDiagnosticField(path) === 'unknown_field'))))
}

function closedFailureCode(value: unknown, failed: boolean | null | undefined): string | null {
  if (typeof value !== 'string' || !value) return null
  const clean = redactKernel(value)
  if (isClosedTrajectoryToolFailureCode(clean)) return clean
  return failed === false ? null : 'unknown_tool_failure'
}

function projectToolCall(tool: TrajectoryTurnInput['tools'][number]): LaneTrajectoryToolCall {
  return {
    'gen_ai.operation.name': 'execute_tool',
    'gen_ai.tool.name': label(tool.name, 'unknown_tool'),
    'gen_ai.tool.call.id': label(tool.toolCallId, 'unknown'),
    'nomi.tool.argument_keys': argumentKeys(tool),
    'nomi.tool.failed': typeof tool.failed === 'boolean' ? tool.failed : null,
    'nomi.tool.failure_code': closedFailureCode(tool.failureCode, tool.failed),
    'nomi.tool.duration_ms': duration(tool.durationMs),
  }
}

/**
 * 审批决定：只取闭合枚举里的那一格。
 * 用 `isLaneApprovalNote`（中立契约层的守卫）而不是自己读 `note.decision`——
 * 自己读等于又写一份「审批记录长什么样」的判据，上游加字段时它不会红。
 */
function approvalDecisions(approvals: readonly unknown[]): string[] {
  return approvals.slice(0, 20).filter(isLaneApprovalNote).map((note) => note.decision)
}

/** 旧派生记录里 `laneProviderGuard` 写下的分类标记 → 统一出门的 kebab-case 闭合词。 */
const LEGACY_CLASSIFIER_KIND_MAP: Readonly<Record<string, string>> = {
  insufficient_quota: 'balance',
  'rate limit': 'rate-limit',
  'server error': 'upstream-5xx',
  'network error': 'network',
}

function outboundErrorKind(raw: string): string | null {
  const mapped = LEGACY_CLASSIFIER_KIND_MAP[raw] ?? raw
  if (isDomainWireCode('trace', mapped)) return mapped
  if (mapped.startsWith('tool:')) {
    const clean = redactKernel(mapped.slice(5))
    return isClosedTrajectoryToolFailureCode(clean) ? `tool:${clean}` : 'tool:unknown_tool_failure'
  }
  const fault = laneAssistantFaultOf(raw)
  if (!fault) return null
  return fault.kind === 'model-timeout' ? `model-timeout:${fault.phase}` : fault.kind
}

/**
 * 轨迹里的错误 → 认得出的类别（闭合词表）；其余不出门。
 * 2026-10-22 起派生轨迹本身只存类别（`laneErrorKind`）；还没重建的旧轨迹存的是原文，照旧按确定性故障头认。
 */
function errorKinds(errors: readonly string[]): string[] {
  return errors.slice(0, 20).flatMap((text) => {
    const kind = outboundErrorKind(String(text ?? ''))
    return kind ? [kind] : []
  })
}

/**
 * 一个回合 → 出门的样子。
 *
 * `includeContent` 只有在用户**亲手勾了**「也附带提示词和文稿」时才是 true。
 * 没勾时那两个键**不存在**（不是空串）：接收端看不到键，就不会有人误以为「这条没写提示词」。
 */
export function projectTrajectoryTurn(turn: TrajectoryTurnInput, includeContent = false): LaneTrajectoryTurn {
  // 自建的 key 是从用户的地址铸出来的，模型名可能是用户起的别名。判据只有一份（`outboundVendor`）。
  const models = turn.models.map((model) => ({ ...outboundVendor(String(model.provider)), model: model.model }))
  const projected: LaneTrajectoryTurn = {
    'gen_ai.operation.name': 'invoke_agent',
    'gen_ai.conversation.id': trajectoryConversationId(turn.sessionId),
    'gen_ai.provider.name': [...new Set(models.map(({ vendor }) => vendor))],
    'gen_ai.request.model': [...new Set(models.filter(({ modelsLeave }) => modelsLeave).map(({ model }) => label(model)))],
    'gen_ai.usage.input_tokens': count(turn.tokens?.input),
    'gen_ai.usage.output_tokens': count(turn.tokens?.output),
    'gen_ai.usage.cache_read.input_tokens': count(turn.tokens?.cacheRead),
    'gen_ai.usage.cache_creation.input_tokens': count(turn.tokens?.cacheWrite),
    'gen_ai.response.finish_reasons': [label(turn.status, 'unknown')],
    'nomi.turn.duration_ms': duration(turn.durationMs),
    'nomi.turn.tool_calls': (turn.tools ?? []).slice(0, MAX_TOOL_CALLS).map(projectToolCall),
    'nomi.turn.approval_decisions': approvalDecisions(turn.approvals ?? []),
    'nomi.turn.error_count': (turn.errors ?? []).length,
    'nomi.turn.error_kinds': errorKinds(turn.errors ?? []),
    'nomi.turn.request_count': (turn.requestInputs ?? []).length,
    'nomi.turn.max_request_input_tokens': (turn.requestInputs ?? []).reduce((max, value) => Math.max(max, count(value)), 0),
  }
  if (includeContent && !includesPrivateShotData(turn.tools ?? [])) {
    // 用户勾了才走这一支。仍然过第二道网 + 截断：他同意分享文稿，不等于同意分享
    // 文稿里恰好粘着的一个密钥或一条绝对路径。
    const budget = turnTextBudget()
    projected['gen_ai.input.messages'] = budget.take(turn.prompt)
    projected['gen_ai.output.messages'] = budget.take(turn.response)
    if (budget.truncated) projected['nomi.turn.truncated'] = true
  }
  return projected
}

/** 一批回合 → 附进一键反馈包的那一份轨迹投影（不单独上报）。 */
export function projectLaneTrajectory(
  turns: readonly TrajectoryTurnInput[],
  options: { includeContent?: boolean; maxTurns?: number } = {},
): LaneTrajectoryEnvelope {
  const includeContent = options.includeContent === true
  const limit = Math.min(options.maxTurns ?? MAX_TRAJECTORY_TURNS, MAX_TRAJECTORY_TURNS)
  // 取最后 N 个：出问题的总是最近这几回合。
  return {
    schemaVersion: 1,
    contentIncluded: includeContent,
    turns: turns.slice(-limit).map((turn) => projectTrajectoryTurn(turn, includeContent)),
  }
}

function toolProblem(code: string | null | undefined) {
  if (code && isDomainWireCode('laneTool', code)) return projectDomainProblem('laneTool', code)
  if (code && isDomainWireCode('trajectory', code)) return projectDomainProblem('trajectory', code)
  if (code && isDomainWireCode('mcp', code)) return projectDomainProblem('mcp', code)
  return projectDomainProblem('trajectory', 'unknown_tool_failure')
}

/**
 * 本轮挂的技能 → 出门的词：对得上内置清单的写内置 id，其余（用户导入 / 改名 / 认不出的）一律 `custom`，名字不出门。
 * 内置清单由调用方从技能目录里 `origin === 'builtin'` 的记录取，这里不抄。
 */
function outboundSkill(skillKey: string | undefined, builtinSkillIds: readonly string[]): string | undefined {
  if (!skillKey) return undefined
  const wanted = normalizeSkillLookupKey(skillKey)
  const hit = builtinSkillIds.find((id) => id === skillKey || normalizeSkillLookupKey(id) === wanted)
  return hit ?? TRAJECTORY_CUSTOM_SKILL
}

export function projectTrajectorySubmission(turn: TrajectoryTurnInput, includeContent: boolean,
  attachments: NonNullable<TrajectoryTurnInput['attachments']> = turn.attachments ?? [],
  builtinSkillIds: readonly string[] = []): TrajectorySubmissionProps {
  const budget = turnTextBudget()
  const tools = turn.tools.slice(0, TURN_STEP_LIMIT)
  const model = turn.models.at(-1)
  const tokens = Object.values(turn.tokens).reduce((sum, n) => sum + count(n), 0)
  const messages = includeContent && !includesPrivateShotData(turn.tools) ? {
    input: budget.take(turn.prompt), output: budget.take(turn.response),
    tools: tools.map(tool => ({ arguments: budget.take(trajectoryArgumentText(tool.arguments)), result: budget.take(trajectoryResultText(tool.resultSummary)) })),
  } : undefined
  return {
    model: model ? (outboundVendor(model.provider).modelsLeave ? trajectoryModel(model.model) : 'custom') : 'unknown',
    outcome: turn.stopped ? 'stopped' : turn.status === 'aborted' ? 'interrupted'
      : turn.status === 'completed' ? 'completed' : turn.status === 'failed' ? 'error' : 'stopped',
    retryCount: count(turn.retryCount), durationBucket: stageDurationBucket(turn.durationMs),
    tokenBucket: !tokens ? '0' : tokens < 1000 ? '<1k' : tokens < 16000 ? '1k-16k' : tokens < 64000 ? '16k-64k' : '64k+',
    steps: tools.map(tool => ({
      tool: trajectoryIdentifier(tool.name), argumentKeys: argumentKeys(tool).map(trajectoryIdentifier),
      issues: (tool.issues ?? []).slice(0, 40).map(isShotWriter(tool.name) ? shotDiagnosticField : trajectoryIdentifier), durationBucket: stageDurationBucket(tool.durationMs),
      ...(tool.issueKinds?.length ? { issueKinds: tool.issueKinds.slice(0, 40).filter(isToolInputIssueKind) } : {}),
      ...(isGenerationProblemCode(tool.refusalCode) ? { refusal: tool.refusalCode } : {}),
      result: tool.failed === null ? 'incomplete' : tool.failed ? 'failure' : 'success',
      problem: tool.failed ? toolProblem(tool.failureCode) : null,
    })),
    attachments: attachments.slice(0, 32).map(({ contentType, sizeBytes }) => {
      const kind = contentType?.split('/')[0]
      return { type: kind === 'image' || kind === 'video' || kind === 'audio' ? kind : 'file',
        sizeBucket: sizeBytes === undefined ? 'unknown' : sizeBytes < 1048576 ? '<1MiB' : sizeBytes < 10485760 ? '1-10MiB' : '10MiB+' }
    }),
    ...(messages && { messages }),
    ...(errorKinds(turn.errors ?? []).filter(isTrajectoryErrorKind).length
      ? { errorKinds: errorKinds(turn.errors ?? []).filter(isTrajectoryErrorKind) } : {}),
    ...(outboundSkill(turn.skillKey, builtinSkillIds) ? { skill: outboundSkill(turn.skillKey, builtinSkillIds) } : {}),
    truncated: budget.truncated || turn.tools.length > tools.length || attachments.length > 32 ||
      tools.some(tool => (tool.issues?.length ?? 0) > 40 || (tool.arguments !== null && typeof tool.arguments === 'object' && Object.keys(tool.arguments).length > 40)),
  }
}
