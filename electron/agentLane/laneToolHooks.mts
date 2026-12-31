// Agent lane · 工具跑之前、跑完以后我们独有的几件事，挂在 pi 的 `tool_call` / `tool_result` / `message_end` 上：
// 花钱和改动先点头、参数写错怎么说、同一个错连着出就停手、跑完的结果怎么交代。
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type { JsonValue } from '@earendil-works/pi-ai';
import { ASK_USER_VERB_NAME } from '../shared/agentCapabilities/askUser.js';
import { sanitizeCapabilityErrorText, toolFailureAdvice, toolField } from '../shared/agentCapabilities/capabilityErrorProjection.js';
import { modelToolCapabilityId } from '../shared/agentCapabilities/modelFacingTools.js';
import { capabilityContractById } from '../shared/agentCapabilities/registry.js';
import { TAKE_APART_VIDEO_CAPABILITY } from '../shared/agentCapabilities/takeApartVideo.js';
import { LANE_APPROVAL_NOTE_TYPE, type LaneApprovalNote } from '../shared/agentLane/laneContracts.js';
import type { LaneComposerContext } from '../shared/agentLane/laneDesktopContracts.js';
import { laneFailureOfThrown, laneToolPublicFailure, renderLaneToolFailure } from '../shared/agentLane/laneToolContract.js';
import { laneToolFailureOf } from '../shared/agentLane/laneToolFailureEnvelope.js';
import type { createLaneApprovalGate } from './laneApprovalGate.js';
import { unchangedRead } from './laneContextBudget.mjs';
import { latestWordsId } from './laneInputIntent.mjs';
import { fallbackToolFailure, settleLaneToolResult, toolCallArgsInTranscript, trackRunningTool, type LiveLaneOperation } from './laneHostRecovery.mjs';
import type { OpenLaneOptions } from './laneRuntimePort.js';
import type { LaneSession } from './laneSession.mjs';
import { beforeToolRefusal, type createLaneToolInputBoundary } from './laneToolInputBoundary.mjs';
import { stoppedToolFailure, type LaneExecutableTool } from './laneTools.mjs';
import type { attachLaneTrace } from './laneTraceRecorder.mjs';
import type { createLaneTurnBudget } from './laneTurnBudget.mjs';

/** pi-agent-core `agent-loop.js`：停下以后还没跑起来的调用，正文就是这一句。 */
const PI_ABORTED_RESULT = 'Operation aborted';
type ToolRefusal = { block: true; reason?: string };
type ToolResultMessage = Extract<AgentMessage, { role: 'toolResult' }>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toolResultText(content: ReadonlyArray<{ type: string; text?: string }>): string {
  return content.map((part) => (part.type === 'text' ? (part.text ?? '') : '')).join('');
}

export function createLaneToolHooks(deps: {
  session: LaneSession;
  options: OpenLaneOptions;
  tools: readonly LaneExecutableTool[];
  registeredToolNames: ReadonlySet<string>;
  gate: ReturnType<typeof createLaneApprovalGate> | undefined;
  turn: ReturnType<typeof createLaneTurnBudget>;
  toolInput: ReturnType<typeof createLaneToolInputBoundary>;
  toolAccessDenial: (toolName: string) => Promise<string | undefined>;
  trace: ReturnType<typeof attachLaneTrace>;
  getLiveOperation: () => LiveLaneOperation | null;
  consumedContext: () => LaneComposerContext | undefined;
  hasQueuedMessages: () => boolean;
  appendCustomDuringOrAfterRun: (customType: string, data?: JsonValue) => Promise<void>;
  publish: () => void;
}) {
  const {
    session, options, tools, registeredToolNames, gate, turn, toolInput, toolAccessDenial, trace,
    getLiveOperation, consumedContext, hasQueuedMessages, appendCustomDuringOrAfterRun, publish,
  } = deps;
  const directlyApplied = new Set<string>();
  const refuseTool = (name: string, reason: string): ToolRefusal => ({ block: true, reason: toolInput.refuse(name, reason) });

  function approvalArgsFor(toolCallId: string, toolName: string, args: unknown): { displayArgs: unknown; askArgs: unknown } {
    const displayArgs = options.toolLifecycle?.displayArgs?.(toolCallId) ?? args;
    const exhausted = toolName === ASK_USER_VERB_NAME ? turn.batch.exhausted() : undefined;
    const askArgs = exhausted && isRecord(displayArgs)
      ? { ...displayArgs, askReason: { code: 'retry_exhausted', attempts: exhausted.attempts } }
      : displayArgs;
    return { displayArgs, askArgs };
  }

  async function preflightTool(
    toolCallId: string, toolName: string, args: unknown, signal?: AbortSignal,
  ): Promise<ToolRefusal | undefined> {
    const op = getLiveOperation();
    const spec = options.tools.find((tool) => tool.name === toolName);
    const contract = spec ? capabilityContractById(modelToolCapabilityId(spec, args)) : undefined;
    const accessDenial = await toolAccessDenial(toolName);
    if (accessDenial) return refuseTool(toolName, accessDenial);
    // 强关以后接着跑的这一轮，花钱的动作不管什么档都要重新点头。
    const forceConfirmation = op?.isRestartRecovery === true
      && tools.find((tool) => tool.name === toolName)?.executionPolicy.kind === 'paid_or_external';
    if (forceConfirmation && !gate) {
      return refuseTool(toolName, 'This action requires fresh user confirmation after restart; cannot auto-spend without an interactive gate.');
    }
    const preflightSignal = signal ?? new AbortController().signal;
    const rejected = await toolInput.prepare(
      toolName,
      args,
      () => options.toolLifecycle?.prepare({ toolCallId, toolName, args }, preflightSignal),
      toolCallId,
    );
    if (rejected !== undefined) return { block: true, reason: rejected };

    const { displayArgs, askArgs } = approvalArgsFor(toolCallId, toolName, args);
    const target = contract?.targetKind;
    const revision = target === 'document' || target === 'timeline' ? consumedContext()?.preconditions?.[target] : undefined;
    trace.phase?.approval(toolCallId, displayArgs, revision);
    if (gate) {
      const decision = gate.preflight(
        { toolCallId, toolName, args: askArgs, forceConfirmation, nothingToRevoke: options.toolLifecycle?.nothingToRevoke?.(toolCallId) },
        signal,
      );
      if (gate.pending()?.toolCallId === toolCallId) trace.phase?.waiting(toolCallId);
      const outcome = await decision;
      trace.phase?.decided(toolCallId);
      if (outcome.allow && outcome.decision === 'auto-granted' && outcome.undoable) {
        directlyApplied.add(toolCallId);
      }
      if (outcome.decision !== 'cancelled' || outcome.cause === 'restart') {
        const note: LaneApprovalNote = {
          toolCallId,
          toolName,
          decision: outcome.decision,
          ...(outcome.reason === undefined ? {} : { reason: outcome.reason }),
          ...(outcome.cause === undefined ? {} : { cause: outcome.cause }),
        };
        await appendCustomDuringOrAfterRun(LANE_APPROVAL_NOTE_TYPE, { ...note });
      }
      if (!outcome.allow) {
        if (outcome.decision === 'cancelled' && outcome.cause === 'stopped') op?.creatorStops?.set(toolCallId, 'stopped');
        if (outcome.decision === 'cancelled' && outcome.cause !== 'restart' && signal?.aborted) {
          return refuseTool(toolName, 'Tool execution was cancelled before completion.');
        }
        // Explicit feedback is the user's instruction for the next turn.
        const reason = outcome.decision === 'denied' ? outcome.reason : sanitizeCapabilityErrorText(outcome.reason);
        return refuseTool(toolName, reason || toolFailureAdvice('gate_denied', {}).message);
      }
    }

    await options.toolLifecycle?.approved(
      { toolCallId, toolName, args },
      async (type, data) => { await appendCustomDuringOrAfterRun(type, data as JsonValue); },
      {
        signal: preflightSignal,
        ...(op?.turnId ? { turnId: op.turnId } : {}),
        wordsId: () => latestWordsId(session) ?? op?.turnId ?? toolCallId,
        canAskUser: Boolean(gate) && options.approval?.hasUserInterface === true,
        waitForUser: () => {
          if (!gate) {
            return {
              outcome: Promise.resolve({ kind: 'cancelled' as const, cause: 'stopped' as const }),
              settle: () => false,
            };
          }
          trace.phase?.waiting(toolCallId);
          return {
            outcome: gate.hold({ toolCallId, toolName }, preflightSignal).then((result) => {
              if (result.kind === 'cancelled' && result.cause === 'stopped') op?.creatorStops?.set(toolCallId, 'check');
              trace.phase?.decided(toolCallId);
              return result;
            }),
            settle: (outcome) => gate.settleHold(toolCallId, outcome),
          };
        },
        userWrote: hasQueuedMessages,
        onProgress: (note) => {
          if (preflightSignal.aborted) return;
          trackRunningTool(op, { type: 'started', toolCallId, toolName, args });
          if (trackRunningTool(op, { type: 'tool_execution_update', toolCallId, partialResult: { content: [{ type: 'text', text: note }] } })) publish();
        },
      },
    );
    if (!signal?.aborted && op) {
      trackRunningTool(op, { type: 'started', toolCallId, toolName, args });
      publish();
    }
    return undefined;
  }

  /** 这条失败的工具结果，存下来、发给模型之前要改成什么样；`undefined` = 原样。 */
  function explainedFailure(message: ToolResultMessage): ToolResultMessage | undefined {
    if (!message.isError || laneToolFailureOf(message.details)) return undefined;
    if (!registeredToolNames.has(message.toolName)) {
      // Unknown tools never enter pi's prepare/execute hooks.
      return {
        ...message, toolName: toolField(message.toolName) || 'unknown',
        content: [{ type: 'text', text: turn.unknownToolReply() }],
      };
    }
    // 还没轮到它跑（在准备、在等他点头）就叫停：pi 只留这一句，不经过 `tool_result`。
    const stopped = toolResultText(message.content) === PI_ABORTED_RESULT;
    const failure = stopped ? laneToolPublicFailure(stoppedToolFailure(message.toolName)) : toolInput.failureOf({
      toolName: message.toolName,
      toolCallId: message.toolCallId,
      args: toolCallArgsInTranscript(session.activeTranscript(), message.toolCallId),
      text: toolResultText(message.content),
    }) ?? fallbackToolFailure(message.toolName, getLiveOperation()?.abortRequested);
    return failure && {
      ...message,
      details: { ...(isRecord(message.details) ? message.details : {}), failure } as unknown as JsonValue,
    };
  }

  return {
    /** 放不放行。`undefined` = 放行；出错一律算不放行。 */
    beforeTool: async (id: string, name: string, args: unknown, signal?: AbortSignal): Promise<ToolRefusal | undefined> => {
      toolInput.endPreparingCall(id);
      try {
        const preflight = () => preflightTool(id, name, args, signal);
        return await (trace.phase ? trace.phase.observe(id, preflight) : preflight());
      } catch (error) {
        return refuseTool(name, beforeToolRefusal(error) ?? renderLaneToolFailure(laneFailureOfThrown(name, error, { args })));
      } finally {
        trace.phase?.approved(id);
      }
    },
    listen: (pi: ExtensionAPI): void => {
      pi.on('tool_result', async (event) => {
        trace.phase?.finalize(event.toolCallId, true);
        try {
          const stops = getLiveOperation()?.creatorStops;
          const policy = stops && tools.find(tool => tool.name === event.toolName)?.executionPolicy;
          const settled = settleLaneToolResult({
            toolCall: { id: event.toolCallId, name: event.toolName },
            args: event.input, result: event, isError: event.isError, options, gate, directlyApplied, toolInput,
            ...(stops && policy ? { onInterrupted: (unresolved: boolean) => {
              stops.set(event.toolCallId, !unresolved && policy.kind === 'pure_read' ? 'stopped' : 'check');
            } } : {}),
          });
          const same = settled || event.isError ? undefined
            : unchangedRead(session, options.tools, { toolName: event.toolName, args: event.input, content: event.content });
          return same === undefined ? settled : { content: [{ type: 'text' as const, text: same }] };
        } catch (error) {
          // pi 会吞掉这里抛出的错、把原结果当成功交出去；收尾没做成就如实说失败。
          return { content: [{ type: 'text' as const, text: renderLaneToolFailure(laneFailureOfThrown(event.toolName, error)) }], details: {}, isError: true };
        }
      });
      pi.on('message_end', async (event) => {
        if (event.message.role !== 'toolResult') return undefined;
        const message = explainedFailure(event.message);
        const result = message ?? event.message;
        const stopOutcome = result.isError && getLiveOperation()?.creatorStops?.get(result.toolCallId);
        if (!stopOutcome) return message && { message };
        // Keep the shot to resume from, without treating a pending write as a confirmed stop.
        const progress = stopOutcome === 'check' && result.toolName === TAKE_APART_VIDEO_CAPABILITY.aliases.pi
          ? laneToolFailureOf(result.details) : undefined;
        // One durable result for executed and gated calls. Keep pi's isError and model content unchanged.
        const details = {
          ...(isRecord(result.details) ? result.details : {}),
          stopOutcome,
          ...(stopOutcome === 'check' ? { failure: {
            code: 'capability_receipt_unresolved',
            ...(progress?.code === 'capability_cancelled' && progress.creatorSentence
              ? { creatorSentence: progress.creatorSentence } : {}),
          } } : {}),
        } as JsonValue;
        return { message: { ...result, details } };
      });
    },
  };
}
