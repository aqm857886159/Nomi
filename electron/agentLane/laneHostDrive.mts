import { laneFailureOfThrown, renderLaneToolFailure } from '../shared/agentLane/laneToolContract.js';
import { sanitizeCapabilityErrorText, toolFailureAdvice, toolField } from '../shared/agentCapabilities/capabilityErrorProjection.js';
// Agent lane · `pi-agent-core@1.7.0` `Agent` 驱动循环、工具前后钩子与崩溃恢复
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { Agent, type AgentMessage, type AgentOptions } from '@earendil-works/pi-agent-core';
import { convertToLlm as convertCodingAgentMessagesToLlm } from '@earendil-works/pi-coding-agent';
import {
  createInitialSystemMessage, isContextOverflow, isRecoverableLength, isRetryableAssistantError,
  retryDelayMs, toToolDeclaration,
  type Api, type AssistantMessage, type JsonValue, type Model, type Models, type RetryPolicy,
} from '@earendil-works/pi-ai';
import { PI_CONTEXT_OVERFLOW_MESSAGE } from '../shared/agentLane/laneAssistantFault.js';
import { capabilityContractById } from '../shared/agentCapabilities/registry.js';
import { modelToolCapabilityId } from '../shared/agentCapabilities/modelFacingTools.js';
import { ASK_USER_VERB_NAME } from '../shared/agentCapabilities/askUser.js';
import type { LaneComposerContext } from '../shared/agentLane/laneDesktopContracts.js';
import { isLaneInputMessage } from '../shared/agentLane/laneInputMessage.js';
import { LANE_APPROVAL_NOTE_TYPE, type LaneApprovalNote, type LaneTracePublish, type LaneThinkingLevel } from '../shared/agentLane/laneContracts.js';
import { laneToolFailureOf } from '../shared/agentLane/laneToolFailureEnvelope.js';

const NATIVE_TOOL_ERROR_FALLBACK = new Set(['read', 'edit', 'write', 'bash', 'ls', 'grep', 'find']);
import type { createLaneApprovalGate } from './laneApprovalGate.js';
import { appendLaneContinuation, laneContinuationText } from './laneContinuation.mjs';
import {
  maybeCompactLaneSession,
  recordSupersededReadEdits,
  type CompactionSettings,
} from './laneContextBudget.mjs';
import type { openLaneHistoryPage } from './laneHistoryPage.mjs';
import {
  continuationTurnId,
  interruptedToolCalls,
  omitFailedAssistantAttempt,
  renderLaneAuthoritySection,
  replayInterruptedToolCalls,
  settleLaneToolResult,
  toolCallArgsInTranscript,
  type LaneOrderObservation,
  type LiveLaneOperation,
  type QueuedMessageRecord,
} from './laneHostRecovery.mjs';
import { logWarn } from '../logging/logger.js';
import { wrapTimedExecutableTools } from './lanePhaseTiming.mjs';
import { createLaneStreamFn, laneErrorAssistant, isLaneNoAnswerTimeout, LANE_NO_ANSWER_MAX_RESENDS } from './laneProviderGuard.mjs';
import { laneInputIntent, type LaneActiveRunMeta } from './laneInputIntent.mjs';
import { laneOriginalText } from './laneOriginalInput.mjs';
import type { OpenLaneOptions } from './laneRuntimePort.js';
import type { LaneSession } from './laneSession.mjs';
import { checkedExecutableTools, type LaneExecutableTool } from './laneTools.mjs';
import { beforeToolRefusal, type createLaneToolInputBoundary } from './laneToolInputBoundary.mjs';
import type { LaneTraceRun } from './laneTrace.mjs';
import type { attachLaneTrace } from './laneTraceRecorder.mjs';
import type { createLaneTurnBudget } from './laneTurnBudget.mjs';

export { interruptedToolCalls };
export type { LaneOrderObservation, LiveLaneOperation, QueuedMessageRecord };

const PART_TYPE_BY_EVENT: Readonly<Record<string, string>> = {
  text_start: 'text', text_delta: 'text', text_end: 'text',
  thinking_start: 'thinking', thinking_delta: 'thinking', thinking_end: 'thinking',
  toolcall_start: 'toolCall', toolcall_delta: 'toolCall', toolcall_end: 'toolCall',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toolResultText(content: ReadonlyArray<{ type: string; text?: string }>): string {
  return content.map((part) => (part.type === 'text' ? (part.text ?? '') : '')).join('');
}

export function createLaneHostDrive(deps: {
  laneName: string;
  session: LaneSession;
  sessionId: string;
  history: Awaited<ReturnType<typeof openLaneHistoryPage>>;
  options: OpenLaneOptions;
  model: Model<Api>;
  models: Models;
  getThinkingLevel: () => LaneThinkingLevel;
  compactionSettings: CompactionSettings;
  retryPolicy: RetryPolicy;
  turn: ReturnType<typeof createLaneTurnBudget>;
  toolInput: ReturnType<typeof createLaneToolInputBoundary>;
  gate: ReturnType<typeof createLaneApprovalGate> | undefined;
  toolAccessDenial: (toolName: string) => Promise<string | undefined>;
  trace: ReturnType<typeof attachLaneTrace>;
  executableTools: () => LaneExecutableTool[];
  registeredToolNames: ReadonlySet<string>;
  initialPrompt: string;
  renderModelIndex: (context: LaneComposerContext) => string;
  systemPromptForRun: (runId: string) => Promise<{ prompt: string; closing: string }>;
  pendingSteer: QueuedMessageRecord[];
  pendingFollowUp: QueuedMessageRecord[];
  consumedQueueIds: Set<string>;
  appendCustomDuringOrAfterRun: (customType: string, data?: JsonValue) => Promise<void>;
  flushDeferredNotes: () => Promise<void>;
  publish: (stamp?: LaneTracePublish) => void;
  isClosed: () => boolean;
  interrupted: ReturnType<typeof interruptedToolCalls>;
}) {
  const {
    laneName, session, sessionId, history, options, model, models, getThinkingLevel,
    compactionSettings, retryPolicy, turn, toolInput, gate, toolAccessDenial,
    trace, registeredToolNames, initialPrompt, renderModelIndex, systemPromptForRun,
    pendingSteer, pendingFollowUp, consumedQueueIds,
    appendCustomDuringOrAfterRun, flushDeferredNotes, publish, isClosed, interrupted,
  } = deps;

  const executableTools = wrapTimedExecutableTools(() => checkedExecutableTools(deps.executableTools()), trace);
  let liveOperation: LiveLaneOperation | null = null;
  let activeDrivePromise: Promise<void> | null = null;
  let consumedContext: LaneComposerContext | undefined;
  const directlyApplied = new Set<string>();
  const observations: LaneOrderObservation[] = [];
  const entryIdByMessage = new WeakMap<object, string>();

  const streamFn = createLaneStreamFn(models, options);
  const compactionStreamFn = createLaneStreamFn(models, options, { rewritePayload: false });

  async function compactSession(signal?: AbortSignal, force = false): Promise<boolean> {
    const compacted = await maybeCompactLaneSession({
      session,
      model,
      streamFn: compactionStreamFn,
      settings: compactionSettings,
      options,
      retry: retryPolicy,
      signal,
      force,
      systemTokens: async (estimateTokens) => {
        const { head } = await composeSystemHead(session.buildSessionContext().messages);
        return head ? estimateTokens(head) : 0;
      },
    }).catch((error: unknown) => {
      if (signal?.aborted || liveOperation?.abortRequested || isClosed()) throw error;
      logWarn('agent', 'lane-compaction-failed', { lane: laneName, force }, error);
      return false;
    });
    signal?.throwIfAborted();
    if (liveOperation?.abortRequested || isClosed()) throw new Error('agent_lane_input_cancelled');
    return compacted;
  }

  async function recordFailure(runId: string, message: AssistantMessage): Promise<void> {
    trace.onAssistantMessageEnd(runId, message);
    const id = await session.appendMessage(message);
    const persisted = session.getEntry(id);
    if (persisted) history.append(persisted);
  }

  const buildRequestContext = async (baseMessages: readonly AgentMessage[]): Promise<{
    messages: AgentMessage[];
    tools: LaneExecutableTool[];
  }> => {
    const { input, nonSystem, currentTools, head } = await composeSystemHead(baseMessages);
    consumedContext = input?.context;
    if (input && options.input) options.input.activate(input.context);

    return {
      messages: head ? [head, ...nonSystem] : [...nonSystem],
      tools: currentTools,
    };
  };

  async function composeSystemHead(baseMessages: readonly AgentMessage[]) {
    const runId = liveOperation?.id ?? 'idle';
    const runMeta: LaneActiveRunMeta | undefined = liveOperation
      ? { sourceTipId: liveOperation.fromTipId, promptEntryIds: liveOperation.promptEntryIds }
      : undefined;
    const nonSystem = baseMessages.filter((msg) => msg.role !== 'system');
    const { quote, input, catalogInput } = laneInputIntent(session, runMeta, nonSystem);
    const currentTools = executableTools();
    const authority = renderLaneAuthoritySection(gate, currentTools, options);

    const { prompt, closing } = await systemPromptForRun(runId);
    const fullSystemPrompt = [
      prompt,
      catalogInput ? renderModelIndex(catalogInput.context) : '',
      input?.context.systemPrompt,
      input?.context.skillPrompt,
      quote,
      authority,
      closing,
    ].filter(Boolean).join('\n\n');

    const head = createInitialSystemMessage(fullSystemPrompt, currentTools.map(toToolDeclaration));
    return { input, nonSystem, currentTools, head };
  }

  const drainQueuesForAbort = () => {
    const drained = [
      ...pendingSteer.splice(0).map((item) => ({ kind: 'steer' as const, message: item.message })),
      ...pendingFollowUp.splice(0).map((item) => ({ kind: 'followUp' as const, message: item.message })),
    ];
    agent.clearAllQueues();
    return drained;
  };

  const refuseTool = (name: string, reason: string) => ({ block: true as const, reason: toolInput.refuse(name, reason) });
  const preflightTool = async (
    toolCallId: string,
    toolName: string,
    args: unknown,
    signal?: AbortSignal,
  ): Promise<{ block: true; reason?: string } | undefined> => {
    const spec = options.tools.find((tool) => tool.name === toolName);
    const contract = spec ? capabilityContractById(modelToolCapabilityId(spec, args)) : undefined;
    const accessDenial = await toolAccessDenial(toolName);
    if (accessDenial) return refuseTool(toolName, accessDenial);
    let forceConfirmation = false;
    if (liveOperation?.isRestartRecovery) {
      const tool = executableTools().find((t) => t.name === toolName);
      forceConfirmation = tool?.executionPolicy.kind === 'paid_or_external';
      if (forceConfirmation && !gate) {
        return refuseTool(toolName, 'This action requires fresh user confirmation after restart; cannot auto-spend without an interactive gate.');
      }
    }
    const preflightSignal = signal ?? new AbortController().signal;
    const rejected = await toolInput.prepare(
      toolName,
      args,
      () => options.toolLifecycle?.prepare({ toolCallId, toolName, args }, preflightSignal),
      toolCallId,
    );
    if (rejected !== undefined) return { block: true, reason: rejected };

    const target = contract?.targetKind;
    const revision = target === 'document' || target === 'timeline' ? consumedContext?.preconditions?.[target] : undefined;
    trace.phase?.approval(toolCallId, args, revision);
    if (gate) {
      const exhausted = toolName === ASK_USER_VERB_NAME ? turn.batch.exhausted() : undefined;
      const askArgs = exhausted && isRecord(args)
        ? { ...args, askReason: { code: 'retry_exhausted', attempts: exhausted.attempts } }
        : args;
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
        ...(liveOperation?.turnId ? { turnId: liveOperation.turnId } : {}),
        canAskUser: Boolean(gate) && options.approval?.hasUserInterface === true,
        waitForUser: () => {
          if (gate) trace.phase?.waiting(toolCallId);
          return gate ? {
              outcome: gate.hold({ toolCallId, toolName }, preflightSignal).then(result => {
                trace.phase?.decided(toolCallId);
                return result;
              }),
              settle: (outcome) => gate.settleHold(toolCallId, outcome),
            }
          : {
              outcome: Promise.resolve({ kind: 'cancelled' as const, cause: 'stopped' as const }),
              settle: () => false,
            };
        },
      },
    );
    if (!signal?.aborted && liveOperation) {
      liveOperation.runningTools = [
        ...liveOperation.runningTools.filter((t) => t.toolCallId !== toolCallId),
        { toolCallId, toolName, args },
      ];
      publish();
    }
    return undefined;
  };

  const runBeforeToolHook: typeof preflightTool = async (id, name, args, signal) => {
    toolInput.endPreparingCall(id);
    try {
      const preflight = () => preflightTool(id, name, args, signal);
      return await (trace.phase ? trace.phase.observe(id, preflight) : preflight());
    } catch (error) {
      return refuseTool(name, beforeToolRefusal(error) ?? renderLaneToolFailure(laneFailureOfThrown(name, error, { args })));
    } finally {
      trace.phase?.approved(id);
    }
  };

  const agentOptions: AgentOptions = {
    initialState: {
      systemPrompt: initialPrompt,
      model,
      thinkingLevel: getThinkingLevel(),
      tools: executableTools(),
      messages: session.buildSessionContext().messages,
    },
    streamFn,
    sessionId: `${sessionId}:${laneName}`,
    steeringMode: 'one-at-a-time',
    followUpMode: 'one-at-a-time',
    toolExecution: 'sequential',
    identity: { attribution: null },
    convertToLlm: async (messages) => {
      options.input?.resetPdfStash?.();
      const mapped = await Promise.all(messages.map(async (message, index) => {
        if (!isLaneInputMessage(message)) return message;
        if (!options.input) throw new Error('This lane cannot resolve its recorded input context.');
        const source = message.context.continueFromEntryId && message.context.retryFromEntryId
          ? session.getEntry(message.context.retryFromEntryId)
          : undefined;
        const originalText = source ? laneOriginalText(source) : undefined;
        const providerInput = originalText
          ? { ...message, content: `${message.content}\n\nOriginal task to continue:\n${originalText}` }
          : message;
        const content = await options.input.providerContent(
          providerInput,
          messages.slice(0, index).reverse().find(isLaneInputMessage)?.context,
        );
        const reference = message.context.continueFromEntryId;
        return {
          role: 'user' as const,
          content: reference === undefined
            ? content
            : appendLaneContinuation(content, laneContinuationText(session.getEntry(reference))),
          timestamp: message.timestamp,
        };
      }));
      return convertCodingAgentMessagesToLlm(mapped);
    },
    prepareRequest: async () => {
      const runId = liveOperation?.id ?? 'idle';
      const isRetry = Boolean(liveOperation?.nextRequestIsRetry);
      if (liveOperation) liveOperation.nextRequestIsRetry = false;
      const allowed = turn.onBeforeRequest({
        runId,
        isRetry,
        abortWithQueued: () => {
          if (liveOperation) liveOperation.abortRequested = true;
          const drained = drainQueuesForAbort();
          agent.abort();
          return drained;
        },
      });
      if (!allowed) return undefined;
      trace.phase?.request();
      const projectedMessages = session.buildSessionContext().messages;
      const nextContext = await buildRequestContext(projectedMessages);
      return {
        context: nextContext,
        model,
        thinkingLevel: getThinkingLevel(),
      };
    },
    prepareNextTurnWithContext: async (turnCtx, signal) => {
      await compactSession(signal);
      await history.reset(session.getTipId());
      const projectedMessages = session.buildSessionContext().messages;
      const nextContext = await buildRequestContext(projectedMessages);
      return {
        ...turnCtx,
        context: nextContext,
        model,
        thinkingLevel: getThinkingLevel(),
      };
    },
    beforeToolCall: async ({ toolCall, args }, signal) =>
      runBeforeToolHook(toolCall.id, toolCall.name, args, signal),
    finishTurn: async (_completedTurn, signal) =>
      signal?.aborted || liveOperation?.abortRequested ? { action: 'end' as const } : undefined,
    afterToolCall: async ({ toolCall, args, result, isError }) => {
      trace.phase?.finalize(toolCall.id, true);
      return settleLaneToolResult({
        toolCall,
        args,
        result,
        isError,
        options,
        gate,
        directlyApplied,
        toolInput,
      });
    },
  };
  const agent = new Agent(agentOptions);

  const submissions = new WeakMap<object, number>();
  const consume = (item: QueuedMessageRecord) => {
    consumedQueueIds.add(item.entryId);
    if (item.submittedAt !== undefined) submissions.set(item.message, item.submittedAt);
    if (liveOperation) liveOperation.overflowRecoveryAttempted = false;
    publish();
  };
  const stopSubscription = agent.subscribe(async (event) => {
    const runId = liveOperation?.id ?? 'idle';
    if (event.type === 'message_start') {
      const steerIndex = pendingSteer.findIndex((item) => item.message === event.message);
      if (steerIndex !== -1) {
        const [consumed] = pendingSteer.splice(steerIndex, 1);
        if (consumed) consume(consumed);
      } else {
        const followIndex = pendingFollowUp.findIndex((item) => item.message === event.message);
        if (followIndex !== -1) {
          const [consumed] = pendingFollowUp.splice(followIndex, 1);
          if (consumed) consume(consumed);
        }
      }
      if (event.message.role === 'assistant' && liveOperation) {
        liveOperation.streamingMessage = event.message;
        publish();
      }
      return;
    }
    if (event.type === 'message_update') {
      const inner = event.assistantMessageEvent;
      if (inner.type === 'text_delta' || inner.type === 'thinking_delta' || inner.type === 'toolcall_delta') trace.phase?.delta();
      const partType = PART_TYPE_BY_EVENT[inner.type];
      if (partType !== undefined && 'contentIndex' in inner) {
        observations.push({ reported: inner.contentIndex, partType });
      }
      if (event.message.role === 'assistant' && liveOperation) {
        // 重发的请求开口了：「正在重试」到这里为止（开口之前它一直在）。
        liveOperation.retry = undefined;
        liveOperation.streamingMessage = event.message;
        publish();
      }
      return;
    }
    if (event.type === 'tool_execution_start') {
      toolInput.beginPreparingCall(event.toolCallId);
      trace.onToolStart({ runId, toolCallId: event.toolCallId, toolName: toolField(event.toolName) || 'unknown' });
      return;
    }
    if (event.type === 'tool_execution_update') {
      const block = (event.partialResult as { content?: readonly { type?: string; text?: string }[] } | undefined)?.content?.[0];
      const note = block?.type === 'text' ? block.text : undefined;
      if (liveOperation && note) {
        liveOperation.runningTools = liveOperation.runningTools.map((t) => (t.toolCallId === event.toolCallId ? { ...t, note } : t));
        publish();
      }
      return;
    }
    if (event.type === 'tool_execution_end') {
      toolInput.endPreparingCall(event.toolCallId);
      trace.onToolEnd({ runId, toolCallId: event.toolCallId, toolName: event.toolName, isError: event.isError });
      if (liveOperation) {
        liveOperation.runningTools = liveOperation.runningTools.filter((t) => t.toolCallId !== event.toolCallId);
        publish();
      }
      return;
    }
    if (event.type === 'message_end') {
      if (event.message.role === 'system') return;
      turn.onMessageEnd(runId, event.message);
      if (event.message.role === 'assistant') {
        // pi emits the complete assistant message before preparing any of its calls.
        turn.beginToolBatch(event.message.content.filter(part => part.type === 'toolCall'), registeredToolNames);
        trace.onAssistantMessageEnd(runId, event.message);
      }
      let persistedMessage: AgentMessage = event.message;
      if (event.message.role === 'toolResult' && event.message.isError && !laneToolFailureOf(event.message.details)) {
        const failure = toolInput.failureOf({
          toolName: event.message.toolName,
          toolCallId: event.message.toolCallId,
          args: toolCallArgsInTranscript(session.activeTranscript(), event.message.toolCallId),
          text: toolResultText(event.message.content),
        }) ?? (NATIVE_TOOL_ERROR_FALLBACK.has(event.message.toolName)
          ? { code: 'tool_execution_failed', recoveryAction: 'feedback' as const }
          : undefined);
        if (!registeredToolNames.has(event.message.toolName)) {
          // Unknown tools never enter pi's prepare/execute hooks.
          persistedMessage = {
            ...event.message, toolName: toolField(event.message.toolName) || 'unknown',
            content: [{ type: 'text', text: turn.unknownToolReply() }],
          };
        } else if (failure) {
          persistedMessage = {
            ...event.message,
            details: { ...(isRecord(event.message.details) ? event.message.details : {}), failure } as unknown as JsonValue,
          };
        }
      }
      const entryId = await session.appendMessage(persistedMessage);
      entryIdByMessage.set(event.message as object, entryId);
      let stamp: LaneTracePublish | undefined;
      if (event.message.role === 'user' || isLaneInputMessage(event.message)) {
        stamp = trace.phase?.publish();
        trace.phase?.startTurn(entryId, Date.now(), submissions.get(event.message));
      }
      const persisted = session.getEntry(entryId);
      if (persisted) history.append(persisted);
      if (event.message.role === 'toolResult') {
        await recordSupersededReadEdits(session, options.tools, entryId);
        stamp = trace.phase?.persisted(event.message.toolCallId);
      }
      if (event.message.role === 'assistant' && liveOperation) {
        liveOperation.retry = undefined;
        liveOperation.streamingMessage = undefined;
        liveOperation.lastAssistant = event.message;
        if (event.message.stopReason !== 'error' && event.message.stopReason !== 'length') {
          liveOperation.overflowRecoveryAttempted = false;
        }
      }
      publish(stamp);
      return;
    }
    if (event.type === 'turn_end') {
      toolInput.finishBatch();
      if (liveOperation) {
        liveOperation.runningTools = [];
      }
      if (!liveOperation?.abortRequested) {
        await flushDeferredNotes();
      }
      publish();
    }
  });

  async function driveOperation(
    initialPromptEntryIds: string[], fromTipId: string | null, opts?: { isRestartRecovery?: boolean; submittedAt?: number },
  ): Promise<void> {
    const runId = randomUUID();
    const startedAt = Date.now();
    const op: LiveLaneOperation = {
      id: runId,
      isRestartRecovery: opts?.isRestartRecovery === true,
      startedAt,
      fromTipId,
      promptEntryIds: [...initialPromptEntryIds],
      streamingMessage: undefined,
      runningTools: [],
      retry: undefined,
      abortController: new AbortController(),
      abortRequested: false,
      nextRequestIsRetry: false,
      overflowRecoveryAttempted: false,
      lastAssistant: undefined,
    };
    liveOperation = op;
    let retryAttempt = 0;
    let noAnswerResends = 0;
    let status: LaneTraceRun['status'] = 'completed';
    try {
      turn.onRunStart(runId);
      const turnId = initialPromptEntryIds.at(-1) ?? continuationTurnId((id) => session.getEntry(id), fromTipId) ?? runId;
      op.turnId = turnId;
      trace.onRunStart({ runId, startedAt, turnId, submittedAt: opts?.submittedAt });
      publish();
      for (;;) {
        if (op.abortRequested || isClosed()) {
          status = 'aborted';
          break;
        }
        if (retryAttempt === 0 && !op.overflowRecoveryAttempted) {
          const preCompacted = await compactSession(op.abortController.signal);
          if (preCompacted) {
            await history.reset(session.getTipId());
          }
        }
        op.lastAssistant = undefined;
        const currentCtx = await buildRequestContext(session.buildSessionContext().messages);
        agent.state.thinkingLevel = getThinkingLevel();
        agent.state.tools = currentCtx.tools;
        agent.state.messages = currentCtx.messages;
        await agent.continue();
        await agent.waitForIdle();

        const readLastAssistant = (): AssistantMessage | undefined => op.lastAssistant;
        const last = readLastAssistant();
        if (op.abortRequested || isClosed() || last?.stopReason === 'aborted') {
          status = 'aborted';
          break;
        }
        if (
          last
          && !op.overflowRecoveryAttempted
          && (
            isContextOverflow(last, model.contextWindow)
            || (last.stopReason === 'length' && isRecoverableLength(last, model.maxTokens))
          )
        ) {
          op.overflowRecoveryAttempted = true;
          await omitFailedAssistantAttempt(session, entryIdByMessage, last);
          const compacted = await compactSession(op.abortController.signal, true);
          if (compacted) {
            await history.reset(session.getTipId());
            publish();
            continue;
          }
          if (!last.errorMessage) {
            const overflowFailure: AssistantMessage = {
              ...last,
              content: [],
              stopReason: 'error',
              errorMessage: PI_CONTEXT_OVERFLOW_MESSAGE,
            };
            await recordFailure(runId, overflowFailure);
            status = 'failed';
            break;
          }
        }
        if (
          retryPolicy.enabled
          && last?.stopReason === 'error'
          && isRetryableAssistantError(last)
          && retryAttempt < retryPolicy.maxRetries
          && !(isLaneNoAnswerTimeout(last.errorMessage) && noAnswerResends >= LANE_NO_ANSWER_MAX_RESENDS)
        ) {
          retryAttempt += 1;
          const noAnswer = isLaneNoAnswerTimeout(last.errorMessage);
          if (noAnswer) noAnswerResends += 1;
          const delayMs = retryDelayMs(retryPolicy, retryAttempt);
          op.retry = {
            attempt: retryAttempt + 1,
            maxAttempts: noAnswer ? retryAttempt + 1 : retryPolicy.maxRetries + 1,
            nextAttemptAt: Date.now() + delayMs,
          };
          publish();
          let slept = true;
          try {
            await delay(delayMs, undefined, { signal: op.abortController.signal });
          } catch (error) {
            if (!op.abortController.signal.aborted && (error as { name?: string })?.name !== 'AbortError') throw error;
            slept = false;
          }
          if (!slept || op.abortRequested || isClosed()) {
            status = 'aborted';
            break;
          }
          await omitFailedAssistantAttempt(session, entryIdByMessage, last);
          trace.onBeforeRetry(runId);
          op.nextRequestIsRetry = true;
          publish();
          continue;
        }
        if (last?.stopReason === 'error') {
          status = 'failed';
          break;
        }
        const compacted = await compactSession(op.abortController.signal);
        if (compacted) {
          await history.reset(session.getTipId());
        }
        status = 'completed';
        break;
      }
    } catch (error) {
      if (op.abortRequested || isClosed()) {
        status = 'aborted';
      } else {
        status = 'failed';
        await recordFailure(runId, laneErrorAssistant(model, error));
      }
    } finally {
      const endedAt = Date.now();
      liveOperation = null;
      await flushDeferredNotes();
      for (const item of turn.drainUnconsumed()) {
        const entryId = randomUUID();
        if (item.kind === 'steer') {
          pendingSteer.push({ entryId, kind: 'steer', message: item.message });
          agent.steer(item.message);
        } else {
          pendingFollowUp.push({ entryId, kind: 'followUp', message: item.message });
          agent.followUp(item.message);
        }
      }
      publish(trace.onRunEnd({ runId, fromTipId, tipId: session.getTipId(), endedAt, status }));
    }
  }

  const startDrive = (promptEntryIds: string[], fromTipId: string | null, submittedAt?: number): Promise<void> => {
    const tracked = driveOperation(promptEntryIds, fromTipId, { submittedAt }).finally(() => {
      if (activeDrivePromise === tracked) activeDrivePromise = null;
    });
    activeDrivePromise = tracked;
    return tracked;
  };

  let recoveryAbortController: AbortController | null = null;
  if (interrupted.unpairedCalls.length > 0 && interrupted.assistantMessage) {
    turn.beginToolBatch(interrupted.unpairedCalls, registeredToolNames);
    const controller = new AbortController();
    recoveryAbortController = controller;
    const recoveryPromise = replayInterruptedToolCalls({
      laneName, session, history, interrupted, executableTools, toolInput,
      runBeforeToolHook, cancelRestored: gate?.cancelRestored, flushDeferredNotes, publish, signal: controller.signal,
      driveOperation: (promptEntryIds, fromTipId) => driveOperation(promptEntryIds, fromTipId, { isRestartRecovery: true }),
    }).finally(() => {
      if (recoveryAbortController === controller) recoveryAbortController = null;
      if (activeDrivePromise === recoveryPromise) activeDrivePromise = null;
    });
    void recoveryPromise.catch(() => undefined);
    activeDrivePromise = recoveryPromise;
  }

  return {
    agent,
    observations,
    entryIdByMessage,
    setThinkingLevel: (next: LaneThinkingLevel) => {
      agent.state.thinkingLevel = next;
    },
    getLiveOperation: () => liveOperation,
    isRestartRecovery: () => liveOperation?.isRestartRecovery === true,
    hasActiveDrive: () => activeDrivePromise !== null,
    waitActiveDrive: async () => {
      if (activeDrivePromise) await activeDrivePromise.catch(() => undefined);
    },
    abortLiveOperation: () => {
      recoveryAbortController?.abort();
      if (liveOperation) {
        liveOperation.abortRequested = true;
        liveOperation.abortController.abort();
      }
    },
    drainQueuesForAbort,
    startDrive,
    stopSubscription,
  };
}
