// Agent lane · 能力契约 → pi 的 AgentTool 工具面
import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core';
import type { Tool } from '@earendil-works/pi-ai';
import { makeStrictJsonSchema } from '@earendil-works/pi-ai/api/constrained-sampling';
import { formatSize, truncateHead } from '@earendil-works/pi-coding-agent';
import { desktopT } from '../desktopStrings.js';
import { logWarn } from '../logging/logger.js';
import { LANE_MODEL_OUTPUT_MAX_BYTES, LANE_MODEL_OUTPUT_MAX_LINES } from '../shared/agentLane/laneContracts.js';
import {
  LANE_READ_TOOL_TIMEOUT_MS,
  LaneDomainFailure,
  laneFailureOfThrown,
  safeLaneFailure,
  laneToolBillable,
  laneToolModelDescription,
  laneExecutionFields,
  laneExecutionPolicy,
  type LaneExecutionFields,
  laneToolPublicFailure,
  renderLaneToolFailure,
  renderLaneToolNextAction,
  toolArgumentsRejected,
  type LaneToolFailureShape,
} from '../shared/agentLane/laneToolContract.js';
import { issuesFromZod } from '../shared/agentLane/toolInputIssues.js';
import { creatorSentenceOf, type LaneToolPublicFailure } from '../shared/agentLane/laneToolFailureEnvelope.js';
import type { LaneApprovalAnswer, LaneApprovalDecision } from '../shared/agentLane/laneContracts.js';
import type { LaneToolDescriptor } from './laneRuntimePort.js';
import { toModelVisibleSchema } from './laneToolSchema.mjs';

const TOOL_NAME = /^[a-zA-Z_][a-zA-Z0-9_-]*$/;
const LANE_TOOL_DEADLOCK_GUARD_MARGIN_MS = 5_000;

class LaneToolFailure extends LaneDomainFailure {
  readonly code: string;
  constructor(input: LaneToolFailureShape) {
    super(safeLaneFailure(input));
    this.message = renderLaneToolFailure(this.failure);
    this.code = this.failure.code;
  }
}

// Keep the model instruction until settlement knows whether the retry breaker tripped.
const pendingToolFailures = new Map<string, LaneToolFailureShape>();

export function rememberToolFailure(toolCallId: string, failure: LaneToolFailureShape): void {
  pendingToolFailures.set(toolCallId, safeLaneFailure(failure));
}

/** pi keeps only Error.message. Preserve the same typed decision for tool_result and replay. */
export function throwLaneToolFailure(toolCallId: string, failure: LaneToolFailureShape): never {
  rememberToolFailure(toolCallId, failure);
  throw new LaneToolFailure(failure);
}

/**
 * 他按了停、或把软件关了，这一步没走完。这不是失败：说清停在哪、怎么接着来。
 * `sentence` 由知道进度的那个工具在跑的时候给（`LaneToolExecutionContext.ifStopped`）。
 */
export function stoppedToolFailure(toolName: string, sentence = desktopT('agent.toolStopped')): LaneToolFailureShape {
  return { ...laneFailureOfThrown(toolName, { code: 'capability_cancelled' }), ...creatorSentenceOf(sentence) };
}

export function takePendingToolFailure(toolCallId: string): LaneToolFailureShape | undefined {
  const failure = pendingToolFailures.get(toolCallId);
  if (failure) pendingToolFailures.delete(toolCallId);
  return failure;
}

export function takeLaneToolFailure(toolCallId: string): LaneToolPublicFailure | undefined {
  const failure = takePendingToolFailure(toolCallId);
  return failure && laneToolPublicFailure(failure);
}

interface LaneOutputTruncation {
  readonly truncatedBy: 'lines' | 'bytes';
  readonly shownLines: number;
  readonly totalLines: number;
  readonly shownBytes: number;
  readonly totalBytes: number;
}

function truncateForModel(text: string): { text: string; truncation?: LaneOutputTruncation } {
  const result = truncateHead(text, {
    maxLines: LANE_MODEL_OUTPUT_MAX_LINES,
    maxBytes: LANE_MODEL_OUTPUT_MAX_BYTES,
  });
  if (!result.truncated || result.truncatedBy === null) return { text };
  const note = `\n\n[Truncated: showing the first ${result.outputLines} of ${result.totalLines} lines `
    + `(${formatSize(result.outputBytes)} of ${formatSize(result.totalBytes)}). `
    + 'The rest was not sent, so do not assume the content ends here. '
    + 'Ask for a narrower scope — a selection, a section — and call again.]';
  return {
    text: `${result.content}${note}`,
    truncation: {
      truncatedBy: result.truncatedBy,
      shownLines: result.outputLines,
      totalLines: result.totalLines,
      shownBytes: result.outputBytes,
      totalBytes: result.totalBytes,
    },
  };
}

function timeoutFailure(toolName: string, timeoutMs: number): LaneToolFailureShape {
  return {
    code: 'tool_timed_out',
    message: `${toolName} did not finish within ${Math.round(timeoutMs / 1000)}s and was stopped.`,
    nextAction: 'Do not resend the identical call — it will hit the same budget. '
      + 'Read the current state with the matching read tool, then either narrow the request '
      + '(fewer items, a smaller scope) or tell the user this step needs their attention.',
  };
}

function detailsWithTruncation(details: unknown, truncation: LaneOutputTruncation): Record<string, unknown> {
  if (details === undefined) return { truncation };
  if (!details || typeof details !== 'object' || Array.isArray(details)) return { value: details, truncation };
  return { ...(details as Record<string, unknown>), truncation };
}

export type LaneApprovalDecisionReader = (toolCallId: string) => LaneApprovalDecision | undefined;
export type LaneApprovalAnswerReader = (toolCallId: string) => LaneApprovalAnswer | undefined;

/**
 * 工具装配只取协议交集，实际是否开启由 pi-ai 按连接能力决定。核对于 2026-12-19。
 * OpenAI（标准模型）https://developers.openai.com/api/docs/guides/structured-outputs#supported-schemas
 * 严格工具 https://developers.openai.com/api/docs/guides/function-calling#strict-mode
 * Anthropic https://platform.claude.com/docs/en/build-with-claude/structured-outputs#json-schema-limitations
 *
 * 结构归 @earendil-works/pi-ai 1.10.0 的 makeStrictJsonSchema（dist/api/constrained-sampling.js）。
 * 它将对象封闭、全部字段列入 required，缺省字段允许 null，并拒绝以下结构，无需在此重复判断：
 * $ref、$defs、definitions、allOf、oneOf、patternProperties、dependentSchemas、dependencies、
 * unevaluatedProperties、propertyNames、contains、prefixItems、not、if、then、else，
 * 非 false 的 additionalProperties、含对象或数组的 anyOf、元组 items、无 type 且无 anyOf/enum 的节点。
 * OpenAI 两个适配器只用此结构检查。anthropic-messages.js:1381-1414 另查部分取值，未覆盖字符串长度。
 */
const STRICT_COMPILER_UNSUPPORTED_KEYS = new Set([
  // OpenAI 支持以下数值和长度边界，Anthropic 的 Not supported 明确拒绝两类约束（HTTP 400）。
  'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf',
  'minLength', 'maxLength',
  // Anthropic 数组只允许 minItems 0/1。OpenAI 还支持 maxItems，未列出其余三项。
  'maxItems', 'uniqueItems', 'minContains', 'maxContains',
  // 两份支持清单均未列出对象计数，pi-ai 也明确按 Anthropic 400 处理这两项。
  'minProperties', 'maxProperties',
  // OpenAI 的不支持组合项，Anthropic 未列为支持，pi-ai 的结构检查未拦。
  'dependentRequired',
]);

// OpenAI 的九种 format 均在 Anthropic 支持清单内。后者另有 uri，不在交集内。
const STRICT_COMPILER_SUPPORTED_STRING_FORMATS = new Set([
  'date-time', 'time', 'date', 'duration', 'email', 'hostname', 'ipv4', 'ipv6', 'uuid',
]);

// OpenAI 支持 pattern。Anthropic 的 Pattern support 允许全串或局部匹配、字符类、分组和简单量词，
// 排除反向引用、环视和词边界。复杂大范围量词无公开阈值，不猜上限。
function hasUnsupportedStrictRegexFeatures(value: unknown): boolean {
  if (typeof value !== 'string') return true;
  try { new RegExp(value); } catch { return true; }
  let inClass = false;
  for (let i = 0; i < value.length; i++) {
    const char = value[i];
    if (char === '\\') {
      // 成对消费转义，避免把 \\b 当成词边界，或让 \] 提前结束字符类。类内 \b 是退格。
      const escaped = value[++i];
      if (!inClass && (/[1-9bB]/.test(escaped) || (escaped === 'k' && value[i + 1] === '<'))) return true;
    } else if (char === '[') inClass = true;
    else if (char === ']') inClass = false;
    else if (!inClass && char === '(' && /^\(\?<?[=!]/.test(value.slice(i, i + 4))) return true;
  }
  return false;
}

export function hasStrictCompilerUnsupportedKeywords(node: unknown): boolean {
  if (Array.isArray(node)) return node.some(hasStrictCompilerUnsupportedKeywords);
  if (!node || typeof node !== 'object') return false;
  for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
    if (value === undefined) continue;
    if (STRICT_COMPILER_UNSUPPORTED_KEYS.has(key)) return true;
    if (key === 'pattern' && hasUnsupportedStrictRegexFeatures(value)) return true;
    if (key === 'format' && (typeof value !== 'string' || !STRICT_COMPILER_SUPPORTED_STRING_FORMATS.has(value))) return true;
    // OpenAI 支持 minItems，Anthropic 仅接受数字 0 和 1（同 pi-ai anthropic-messages.js:1409）。
    if (key === 'minItems' && value !== 0 && value !== 1) return true;
    // `properties` 的键名是业务字段名（如叫 `format` 的业务属性），只递归检查属性自身的 schema 对象。
    if (key === 'properties' && value && typeof value === 'object' && !Array.isArray(value)) {
      if (Object.values(value as Record<string, unknown>).some(hasStrictCompilerUnsupportedKeywords)) return true;
      continue;
    }
    if (hasStrictCompilerUnsupportedKeywords(value)) return true;
  }
  return false;
}

/**
 * 语法级约束采样派生：仅当工具发布 schema 可无损转为 strict JSON schema 且不含上游严格语法编译器拒绝的值级校验关键字时开启，
 * 其余工具保留完整发布参数并关闭严格采样，执行时仍用原始 Zod 校验。
 */
function deriveConstrainedSampling(parameters: Tool['parameters']): AgentTool<Record<string, unknown>, unknown>['constrainedSampling'] {
  if (hasStrictCompilerUnsupportedKeywords(parameters)) return false;
  try {
    makeStrictJsonSchema(parameters);
    return { type: 'json_schema', strict: 'prefer' };
  } catch {
    return false;
  }
}

export function createLaneTools(
  descriptors: readonly LaneToolDescriptor[],
  approvalDecision?: LaneApprovalDecisionReader,
  approvalAnswer?: LaneApprovalAnswerReader,
  options?: { readonly includeExamples?: boolean },
): (AgentTool<Record<string, unknown>, unknown> & LaneExecutionFields)[] {
  const names = new Set<string>();
  return descriptors.map((descriptor) => {
    if (!TOOL_NAME.test(descriptor.name) || names.has(descriptor.name)) {
      throw new Error(`Invalid or duplicate Nomi lane tool name: ${descriptor.name}`);
    }
    if (!descriptor.description.trim()) {
      throw new Error(`Nomi lane tool ${descriptor.name} needs a model-visible description`);
    }
    const { executionMode, replay, ...metadata } = laneExecutionFields(descriptor);
    const billable = laneToolBillable(descriptor.effect);
    const timeoutMs = descriptor.execution.timeoutMs;
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) {
      throw new Error(`Nomi lane tool ${descriptor.name} needs a positive execution.timeoutMs budget.`);
    }
    if (billable && timeoutMs > LANE_READ_TOOL_TIMEOUT_MS) {
      throw new Error(
        `Nomi lane tool ${descriptor.name} spends money and claims a ${timeoutMs}ms budget. `
        + `A billable tool must submit and return an id within ${LANE_READ_TOOL_TIMEOUT_MS}ms; `
        + 'progress belongs to a separate status tool, not to this call.',
      );
    }
    names.add(descriptor.name);
    const parameters = toModelVisibleSchema(descriptor.schema, { toolName: descriptor.name });
    const tool = {
      ...metadata,
      name: descriptor.name,
      label: descriptor.name,
      description: laneToolModelDescription(descriptor, options),
      parameters,
      constrainedSampling: deriveConstrainedSampling(parameters),
      executionMode,
      replay,
      ...(descriptor.prepareArguments
        ? { prepareArguments: descriptor.prepareArguments }
        : {}),
      execute: async (toolCallId, params, parentSignal, onUpdate) => {
        parentSignal?.throwIfAborted();
        let stoppedSentence: string | undefined;
        const stoppedByUser = (): unknown => {
          rememberToolFailure(toolCallId, stoppedToolFailure(descriptor.name, stoppedSentence));
          return parentSignal?.reason;
        };
        const fail = (error: unknown): never => {
          if (parentSignal?.aborted) throw stoppedByUser();
          const failure = laneFailureOfThrown(descriptor.name, error, { args: params, schema: parameters, example: descriptor.examples[0]?.arguments });
          // The capability owner records its own timeout. Never record it as the deadlock guard firing.
          if (failure.code !== 'capability_timeout') rememberToolFailure(toolCallId, failure);
          throw new LaneToolFailure(failure);
        };
        let bound: ReturnType<typeof descriptor.schema.safeParse>;
        try { bound = descriptor.schema.safeParse(params); } catch (error) { return fail(error); }
        if (!bound.success) {
          const failure = toolArgumentsRejected(
            descriptor.name,
            issuesFromZod(bound.error.issues, params, parameters),
            descriptor.examples[0]?.arguments,
          );
          throwLaneToolFailure(toolCallId, failure);
        }
        const startedAt = performance.now();
        const guardTimeoutMs = timeoutMs + LANE_TOOL_DEADLOCK_GUARD_MARGIN_MS;
        const guard = AbortSignal.timeout(guardTimeoutMs);
        const signal = parentSignal ? AbortSignal.any([parentSignal, guard]) : guard;
        let onAbort!: () => void;
        const stopped = new Promise<never>((_resolve, reject) => {
          onAbort = () => {
            if (parentSignal?.aborted) { reject(stoppedByUser()); return; }
            const failure = timeoutFailure(descriptor.name, guardTimeoutMs);
            rememberToolFailure(toolCallId, failure);
            reject(new LaneToolFailure(failure));
            logWarn('agent', 'tool_timed_out', {
              toolName: descriptor.name,
              subOperation: 'descriptor.execute',
              elapsedMs: Math.round(performance.now() - startedAt),
              timeoutMs: guardTimeoutMs,
            });
          };
          signal.addEventListener('abort', onAbort, { once: true });
        });
        const execution = async () => descriptor.execute(bound.data, {
          toolCallId,
          signal,
          ifStopped: (sentence) => { stoppedSentence = sentence; },
          ...(onUpdate ? { onProgress: (note: string) => onUpdate({ content: [{ type: 'text', text: note }], details: {} }) } : {}),
          ...(() => { const decision = approvalDecision?.(toolCallId); return decision ? { approvalDecision: decision } : {}; })(),
          ...(() => { const answer = approvalAnswer?.(toolCallId); return answer ? { approvalAnswer: answer } : {}; })(),
        });
        const execPromise = execution();
        const outcome = await Promise.race([stopped, execPromise])
          .catch((error: unknown) => {
            if (error instanceof LaneToolFailure) throw error;
            return fail(error);
          })
          .finally(() => signal.removeEventListener('abort', onAbort));
        if (!outcome.ok) {
          throwLaneToolFailure(toolCallId, outcome.failure);
        }
        const shown = truncateForModel(outcome.text);
        const text = outcome.nextAction ? `${shown.text}\n${renderLaneToolNextAction(outcome.nextAction)}` : shown.text;
        const details = shown.truncation ? detailsWithTruncation(outcome.details, shown.truncation) : outcome.details ?? {};
        const result: AgentToolResult<unknown> = {
          content: [{ type: 'text', text }, ...(outcome.images ?? [])],
          details: outcome.nextAction && details && typeof details === 'object' && !Array.isArray(details)
            ? { ...(details as Record<string, unknown>), nextAction: outcome.nextAction }
            : details,
        };
        return result;
      },
    } satisfies AgentTool<Record<string, unknown>, unknown>;
    return tool;
  });
}

export type LaneExecutableTool = AgentTool<object, unknown> & LaneExecutionFields;

/** 校验输入包装和活动工具选择之后的实际列表，拒绝声明缺失、降级或投影漂移。 */
export function checkedExecutableTools(tools: readonly LaneExecutableTool[]): LaneExecutableTool[] {
  const names = new Set<string>();
  for (const tool of tools) {
    if (!tool.name || names.has(tool.name)) throw new Error(`Invalid or duplicate lane tool: ${tool.name}`);
    names.add(tool.name);
    const policy = tool.executionPolicy;
    if (!policy) throw new Error(`Missing executionPolicy for ${tool.name}`);
    const expected = laneExecutionPolicy(tool);
    if (policy.kind !== expected.kind || policy.executionMode !== expected.executionMode
      || (policy.replay !== expected.replay && policy.replay !== 'never')
      || tool.executionMode !== policy.executionMode || tool.replay !== policy.replay) {
      throw new Error(`Invalid executionPolicy for ${tool.name}`);
    }
  }
  return [...tools];
}
