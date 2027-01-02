// Agent 工具入参的**一个**边界（pi 1.7.0）：形状校验（`@earendil-works/pi-schema`）、契约 parse（Zod）、连续撞墙，同一处说话、同一处计数。
//
// `pi-ai@1.7.0` 的 `validateToolArguments` 底层直接用 `@earendil-works/pi-schema` 的
// `compile(schema, { formats, coerce: true, unresolvedRefs: "reject" }).parse(...)`。
// 这里复用同一个 `compile` 实例（零 TypeBox 双轨、零正则拆错文）：
//   ① 已结束，或模型读过停用警告后又调同一工具 → 结束本轮（`turn.end()`），请求不再发出；
//   ② 跑工具自己的 `prepareArguments`（容忍畸形输入与 `LaneDomainFailure`）；
//   ③ 用 `pi-schema` 的 `parse(structuredClone(args))` 跑同一把强转+校验尺子（并用 `validateToolArguments` 复核）；
//   ④ 失败 → `issuesFromPiSchema` 直接消费结构化 `ValidationError[]` → `toolArgumentsRejected`，记进熔断。
import { BoundedCache } from '../shared/boundedCache.js';
import { validateToolArguments } from '@earendil-works/pi-ai';
import type { AgentTool } from '@earendil-works/pi-agent-core';
import { compile, type CoercingValidator, type JsonSchema } from '@earendil-works/pi-schema';
import { formats } from '@earendil-works/pi-schema/formats';
import {
  issuesFromPiSchema,
  type ToolInputIssue,
} from '../shared/agentLane/toolInputIssues.js';
import {
  laneFailureOfThrown,
  laneToolPublicFailure,
  renderLaneToolFailure,
  toolArgumentsRejected,
  type LaneToolFailureShape,
} from '../shared/agentLane/laneToolContract.js';
import type { LaneToolPublicFailure } from '../shared/agentLane/laneToolFailureEnvelope.js';
import type { LaneToolOwnFailureCode } from '../shared/observability/errorTaxonomy.js';
import {
  sanitizeCapabilityErrorText,
  toolField,
} from '../shared/agentCapabilities/capabilityErrorProjection.js';
import {
  LANE_IDENTICAL_FAILURE_BLOCK,
  type LaneFailureIdentity,
  type LaneFailureBatch,
} from './laneRepeatedFailure.mjs';
import { MalformedJsonArgumentError } from '../shared/agentCapabilities/modelArgumentTolerance.js';
import { hasCredentialBearingDiagnostic } from '../shared/agentLane/laneToolFailureEnvelope.js';
import { isShotWriter, shotDiagnosticField } from '../shared/agentCapabilities/shotDiagnosticFields.js';
import type { LaneToolFailureEvent } from './laneRuntimePort.js';
import { withoutThingUrlsIn } from '../shared/thingLink.js';

/** 被熔断拦下的那一次调用的码（立即结果没有 `details`，码写在正文首行）。 */
const LANE_TOOL_RETRY_STOPPED_CODE = 'tool_retry_stopped' satisfies LaneToolOwnFailureCode;

/** before_tool may reject with a plain instruction. Typed failures keep their own projection. */
export function beforeToolRefusal(error: unknown): string | undefined {
  if (!(error instanceof Error) || error.constructor !== Error || 'code' in error || 'errorCode' in error) return;
  const text = error.message;
  if (!text.trim() || toolField(text) || hasCredentialBearingDiagnostic(text)) return;
  return sanitizeCapabilityErrorText(text) === text ? text : undefined;
}

/** 两种立即结果的首行头。`Validation failed for tool "X"` 也是走查脚本数「参数被拒」的那个头。 */
const rejectedHead = (toolName: string): string => `Validation failed for tool "${toolName}"`;
const stoppedHead = (toolName: string): string => `${toolName} was not run (${LANE_TOOL_RETRY_STOPPED_CODE}). `;

const TURN_OVER_REASON = 'This turn\'s retries are used up: a tool that was told to stop after failing repeatedly was called again, '
  + 'so this turn ended here and this call did not run. Tools become available again with the user\'s next message; '
  + 'then tell the user plainly what kept failing and what you need from them.';

/** 这一轮的停止权（宿主持有，按 run 计）。 */
export type LaneTurnStop = Readonly<{ batch: LaneFailureBatch; isOver(): boolean; end(): void }>;

type BoundaryTool = Pick<AgentTool<object>, 'name' | 'parameters' | 'prepareArguments'>;
type ContractSpec = Readonly<{
  name: string;
  schema: { safeParse(value: unknown): { success: boolean; error?: unknown } };
  examples: readonly { arguments: unknown }[];
}>;

export type LaneToolInputBoundary = Readonly<{
  beginPreparingCall(toolCallId: string): void;
  endPreparingCall(toolCallId: string): void;
  wrap<T extends BoundaryTool>(tools: readonly T[]): T[];
  prepare(toolName: string, args: unknown, run: () => unknown, toolCallId?: string): Promise<string | undefined>;
  refuse(toolName: string, reason: string): string;
  finishBatch(): void;
  settle(toolName: string, isError: boolean, failure: LaneFailureIdentity | undefined, args?: unknown, toolCallId?: string): { consecutive: number; stop?: string };
  failureOf(input: Readonly<{ toolName: string; toolCallId?: string; args: unknown; text: string }>): LaneToolPublicFailure | undefined;
}>;

export function createLaneToolInputBoundary(options: Readonly<{
  turn: LaneTurnStop;
  specs: readonly ContractSpec[];
  onFailure?: (event: LaneToolFailureEvent) => void;
}>): LaneToolInputBoundary {
  // Argument parsing is synchronous between the start event and preflight.
  let preparing: string | undefined;
  const validators = new WeakMap<object, CoercingValidator>();
  const originals = new Map<string, BoundaryTool>();
  const specByName = new Map(options.specs.map((spec) => [spec.name, spec]));
  const exampleOf = (toolName: string): unknown => specByName.get(toolName)?.examples[0]?.arguments;
  const settledFailures = new BoundedCache<string, LaneToolPublicFailure | undefined>({ maxEntries: 512, order: 'fifo' });

  function validatorOf(schema: object): CoercingValidator {
    const cached = validators.get(schema);
    if (cached) return cached;
    const compiled = compile(schema as JsonSchema, { formats, coerce: true, unresolvedRefs: 'reject' });
    validators.set(schema, compiled);
    return compiled;
  }

  function piVerdict(tool: BoundaryTool, args: unknown): { ok: true; args: unknown } | { ok: false; issues: ToolInputIssue[] } {
    try {
      const validated = validateToolArguments(
        tool as never,
        { type: 'toolCall', id: '', name: tool.name, arguments: args } as never,
      );
      return { ok: true, args: validated };
    } catch {
      const schema = tool.parameters as unknown as object;
      const candidate = structuredClone(args);
      const parsed = validatorOf(schema).parse(candidate);
      if (!parsed.ok) {
        const issues = issuesFromPiSchema(parsed.errors, args, schema);
        if (issues.length > 0) return { ok: false, issues };
      }
      return { ok: false, issues: [{ path: '(root)', kind: 'invalid' }] };
    }
  }

  function settle(toolName: string, isError: boolean, failure: LaneFailureIdentity | undefined, args?: unknown, toolCallId?: string): { consecutive: number; stop?: string } {
    const { batch } = options.turn;
    const consecutive = batch.note(toolName, isError, failure, args);
    if (!isError) return { consecutive };
    const wall = batch.block(toolName);
    const paths = failure?.issues?.map(issue => issue.path) ?? [];
    if (isShotWriter(toolName) && !paths.length && failure?.problem?.field) paths.push(failure.problem.field);
    const issues = isShotWriter(toolName) ? paths.map(shotDiagnosticField) : paths;
    options.onFailure?.({
      toolName, toolCallId,
      code: failure?.code ?? 'unknown',
      ...(issues.length ? { issues } : {}),
      attempt: consecutive,
      breakerTripped: wall !== null,
      ...(failure?.problem?.code ? { reason: failure.problem.code } : {}),
      ...(failure?.record ? { record: failure.record } : {}),
    });
    return wall ? { consecutive, stop: wall.reason } : { consecutive };
  }

  function reject(toolName: string, failure: LaneToolFailureShape, args?: unknown, toolCallId?: string): string {
    const { stop } = settle(toolName, true, failure, args, toolCallId);
    return renderLaneToolFailure(failure, stop);
  }

  function refuse(toolName: string, reason: string): string {
    const stop = options.turn.batch.skip(toolName);
    return stop ? `${reason}\n\n${stop}` : reason;
  }

  function turnOver(toolName: string, toolCallId?: string): never {
    options.turn.end();
    options.turn.batch.skip(toolName);
    const attempt = options.turn.batch.exhausted()?.attempts ?? LANE_IDENTICAL_FAILURE_BLOCK;
    options.onFailure?.({ toolName, toolCallId, code: LANE_TOOL_RETRY_STOPPED_CODE, attempt, breakerTripped: true });
    throw new Error(`${stoppedHead(toolName)}${TURN_OVER_REASON}`);
  }

  function prepared(tool: BoundaryTool, raw: unknown): { ok: true; args: unknown } | { ok: false; failure: LaneToolFailureShape } {
    // 能点的链接只有回话里画得出来：写进提示词、文稿、卡名、选项的只留名字。
    const args = withoutThingUrlsIn(raw);
    try {
      return { ok: true, args: tool.prepareArguments ? tool.prepareArguments(args) : args };
    } catch (error) {
      if (error instanceof MalformedJsonArgumentError) {
        const base = toolArgumentsRejected(
          tool.name,
          [{ path: error.field || '(root)', kind: 'invalid', expected: 'valid JSON' }],
          exampleOf(tool.name),
        );
        return { ok: false, failure: { ...base, message: `${base.message} This field is not valid JSON. Send a JSON value directly.` } };
      }
      return { ok: false, failure: laneFailureOfThrown(tool.name, error, {
        args, schema: tool.parameters, example: exampleOf(tool.name),
      }) };
    }
  }

  function contractFailure(toolName: string, args: unknown): LaneToolFailureShape | undefined {
    const spec = specByName.get(toolName);
    if (!spec) return undefined;
    const parsed = spec.schema.safeParse(args);
    if (parsed.success) return undefined;
    return laneFailureOfThrown(toolName, parsed.error, {
      args, schema: originals.get(toolName)?.parameters, example: exampleOf(toolName),
    });
  }

  function derivedFailure({ toolName, args, text }: Readonly<{ toolName: string; args: unknown; text: string }>): LaneToolPublicFailure | undefined {
    if (text.startsWith(stoppedHead(toolName))) return { code: LANE_TOOL_RETRY_STOPPED_CODE, recoveryAction: 'feedback' };
    const tool = args === undefined ? undefined : originals.get(toolName);
    let own: ReturnType<typeof prepared> | undefined;
    try { own = tool ? prepared(tool, args) : undefined; } catch { own = undefined; }
    if (own && !own.ok) return text.startsWith(own.failure.message) ? laneToolPublicFailure(own.failure) : undefined;
    if (!text.startsWith(rejectedHead(toolName))) return undefined;
    let failure: LaneToolFailureShape | undefined;
    try {
      if (tool && own?.ok) {
        const verdict = piVerdict(tool, own.args);
        failure = verdict.ok
          ? contractFailure(toolName, verdict.args)
          : toolArgumentsRejected(toolName, verdict.issues);
      }
    } catch { failure = undefined; }
    return failure ? laneToolPublicFailure(failure) : { code: 'tool_arguments_invalid' };
  }

  return Object.freeze({
    beginPreparingCall(id) { preparing = id; },
    endPreparingCall(id) { if (preparing === id) preparing = undefined; },
    wrap<T extends BoundaryTool>(tools: readonly T[]): T[] {
      return tools.map((tool) => {
        originals.set(tool.name, tool);
        const prepareArguments = (args: unknown): never => {
          const toolCallId = preparing;
          if (options.turn.isOver() || options.turn.batch.block(tool.name)) turnOver(tool.name, toolCallId);
          const own = prepared(tool, args);
          if (!own.ok) throw new Error(reject(tool.name, own.failure, args, toolCallId));
          let verdict: ReturnType<typeof piVerdict>;
          try { verdict = piVerdict(tool, own.args); }
          catch (error) {
            // eslint-disable-next-line preserve-caught-error -- pi publishes the error; the validator cause is private.
            throw new Error(reject(tool.name, laneFailureOfThrown(tool.name, error), args, toolCallId));
          }
          if (!verdict.ok) {
            throw new Error(reject(tool.name, toolArgumentsRejected(tool.name, verdict.issues, exampleOf(tool.name)), args, toolCallId));
          }
          return own.args as never;
        };
        return Object.assign(Object.create(Object.getPrototypeOf(tool) as object) as T, tool, { prepareArguments });
      });
    },
    async prepare(toolName, args, run, toolCallId) {
      try {
        await run();
        return undefined;
      } catch (error) {
        const refusal = beforeToolRefusal(error);
        if (refusal) return refuse(toolName, refusal);
        const failure = laneFailureOfThrown(toolName, error, {
          args, schema: originals.get(toolName)?.parameters, example: exampleOf(toolName),
        });
        if (toolCallId) settledFailures.set(toolCallId, laneToolPublicFailure(failure));
        return reject(toolName, failure, args, toolCallId);
      }
    },
    refuse,
    finishBatch() { options.turn.batch.finish(); },
    settle,
    failureOf(input) {
      if (input.toolCallId === undefined) return derivedFailure(input);
      if (settledFailures.has(input.toolCallId)) return settledFailures.get(input.toolCallId);
      const failure = derivedFailure(input);
      settledFailures.set(input.toolCallId, failure);
      return failure;
    },
  });
}
