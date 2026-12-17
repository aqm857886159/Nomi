// Agent lane · 能力契约 → pi 的 `AgentTool` 工具面（`pi-agent-core@1.7.0` + `pi-coding-agent@1.7.0`）
import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core';
import type { Tool } from '@earendil-works/pi-ai';
import { makeStrictJsonSchema } from '@earendil-works/pi-ai/api/constrained-sampling';
import { formatSize, truncateHead } from '@earendil-works/pi-coding-agent';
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
import type { LaneToolPublicFailure } from '../shared/agentLane/laneToolFailureEnvelope.js';
import type { LaneApprovalDecision } from '../shared/agentLane/laneContracts.js';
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

const pendingToolFailures = new Map<string, LaneToolPublicFailure>();

function rememberToolFailure(toolCallId: string, failure: LaneToolFailureShape): void {
  pendingToolFailures.set(toolCallId, laneToolPublicFailure(failure));
}

/** pi keeps only Error.message. Preserve the same typed decision for afterToolCall and replay. */
export function throwLaneToolFailure(toolCallId: string, failure: LaneToolFailureShape): never {
  rememberToolFailure(toolCallId, failure);
  throw new LaneToolFailure(failure);
}

export function takeLaneToolFailure(toolCallId: string): LaneToolPublicFailure | undefined {
  const failure = pendingToolFailures.get(toolCallId);
  if (failure) pendingToolFailures.delete(toolCallId);
  return failure;
}

export interface LaneOutputTruncation {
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
  if (result.firstLineExceedsLimit) {
    const bytes = Buffer.from(text, 'utf8');
    let end = LANE_MODEL_OUTPUT_MAX_BYTES;
    while (end > 0 && (bytes[end]! & 0xc0) === 0x80) end -= 1;
    result.content = bytes.subarray(0, end).toString('utf8');
    result.outputBytes = end;
    result.outputLines = 1;
  }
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
export type LaneApprovalAnswerReader = (toolCallId: string) => string | undefined;

/**
 * 上游严格语法编译器（OpenAI / Anthropic Structured Outputs `strict: true`）拒绝的值级校验关键字：
 * `pi-ai@1.7.0` 的 `makeStrictJsonSchema` 默认不剥离数值上下界、
 * 数组长度或正则；携带这些关键字的工具保持 `constrainedSampling: false`，交由 `execute` 内 Zod 运行时精确校验。
 */
const STRICT_COMPILER_UNSUPPORTED_KEYS = new Set([
  'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf',
  'minLength', 'maxLength', 'pattern', 'minItems', 'maxItems', 'uniqueItems', 'format',
]);

export function hasStrictCompilerUnsupportedKeywords(node: unknown): boolean {
  if (Array.isArray(node)) return node.some(hasStrictCompilerUnsupportedKeywords);
  if (!node || typeof node !== 'object') return false;
  for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
    if (STRICT_COMPILER_UNSUPPORTED_KEYS.has(key) && value !== undefined) return true;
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
 * 其余含开放字典（如 `z.record`）或数值/长度/正则界限的工具显式回退为 `false`。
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
      description: laneToolModelDescription(descriptor),
      parameters,
      constrainedSampling: deriveConstrainedSampling(parameters),
      executionMode,
      replay,
      ...(descriptor.prepareArguments
        ? { prepareArguments: descriptor.prepareArguments }
        : {}),
      execute: async (toolCallId, params, parentSignal) => {
        parentSignal?.throwIfAborted();
        const fail = (error: unknown): never => {
          if (parentSignal?.aborted) throw parentSignal.reason;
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
            if (parentSignal?.aborted) { reject(parentSignal.reason); return; }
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

export type LaneNativeTool = LaneExecutableTool & {
  promptSnippet?: string;
  promptGuidelines?: readonly string[];
};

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
