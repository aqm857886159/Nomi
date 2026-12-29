// Agent lane · 助手的一轮话。怎么跑、断了重发几次、什么时候整理、停下怎么收尾，全是 pi 的 `AgentSession`
// （`lanePiSession.mts` 打开它）。这里只留它没有的：排队的话归谁、这一轮记在哪句话名下、界面看到的状态、重开以后怎么接。
import { randomUUID } from 'node:crypto';
import type { AgentEvent } from '@earendil-works/pi-agent-core';
import type { AgentSession, AgentSessionEvent } from '@earendil-works/pi-coding-agent';
import {
  isContextOverflow, isRecoverableLength,
  type Api, type AssistantMessage, type CredentialStore, type JsonValue, type Model, type Models, type Provider, type RetryPolicy,
} from '@earendil-works/pi-ai';
import { logWarn } from '../logging/logger.js';
import { toolField } from '../shared/agentCapabilities/capabilityErrorProjection.js';
import { PI_CONTEXT_OVERFLOW_MESSAGE } from '../shared/agentLane/laneAssistantFault.js';
import type { LaneTracePublish, LaneThinkingLevel } from '../shared/agentLane/laneContracts.js';
import type { LaneComposerContext } from '../shared/agentLane/laneDesktopContracts.js';
import { isLaneInputMessage, isLaneResumeMessage, LANE_RESUME_MESSAGE_TYPE } from '../shared/agentLane/laneInputMessage.js';
import type { LaneEntry } from '../shared/agentLane/laneSnapshotTypes.js';
import type { createLaneApprovalGate } from './laneApprovalGate.js';
import type { LaneContextMeter } from './laneContextMeter.mjs';
import type { openLaneHistoryPage } from './laneHistoryPage.mjs';
import {
  continuationTurnId, interruptedToolCalls, replayInterruptedToolCalls, trackRunningTool,
  type LiveLaneOperation, type QueuedMessageRecord,
} from './laneHostRecovery.mjs';
import { wrapTimedExecutableTools } from './lanePhaseTiming.mjs';
import { openLanePiSession } from './lanePiSession.mjs';
import { createLaneStreamFn, laneErrorAssistant, isLaneNoAnswerTimeout, LANE_NO_ANSWER_MAX_RESENDS } from './laneProviderGuard.mjs';
import { createLaneRequestComposer } from './laneRequestComposer.mjs';
import type { OpenLaneOptions } from './laneRuntimePort.js';
import type { LaneSession } from './laneSession.mjs';
import { checkLaneSessionFile } from './laneFileSystem.mjs';
import { editLaneSummary } from './laneSummaryEdits.mjs';
import { keepThinkingChoice } from './laneThinkingStart.mjs';
import { createLaneTidying } from './laneTidying.mjs';
import { createLaneToolHooks } from './laneToolHooks.mjs';
import type { createLaneToolInputBoundary } from './laneToolInputBoundary.mjs';
import { checkedExecutableTools, createLaneTools, type LaneExecutableTool } from './laneTools.mjs';
import type { LaneTraceRun } from './laneTrace.mjs';
import type { attachLaneTrace } from './laneTraceRecorder.mjs';
import type { createLaneTurnBudget } from './laneTurnBudget.mjs';

export { interruptedToolCalls };
export type { LiveLaneOperation, QueuedMessageRecord };

type LaneInput = Pick<QueuedMessageRecord, 'message' | 'submittedAt'> & Pick<LiveLaneOperation, 'canvasQuestion'>;

export function createLaneHostDrive(deps: {
  laneName: string;
  session: LaneSession;
  history: Awaited<ReturnType<typeof openLaneHistoryPage>>;
  options: OpenLaneOptions;
  model: Model<Api>;
  models: Models;
  provider: Provider;
  credentials: CredentialStore;
  getThinkingLevel: () => LaneThinkingLevel;
  meter: LaneContextMeter;
  retryPolicy: RetryPolicy;
  turn: ReturnType<typeof createLaneTurnBudget>;
  toolInput: ReturnType<typeof createLaneToolInputBoundary>;
  gate: ReturnType<typeof createLaneApprovalGate> | undefined;
  toolAccessDenial: (toolName: string) => Promise<string | undefined>;
  trace: ReturnType<typeof attachLaneTrace>;
  executableTools: () => LaneExecutableTool[];
  registeredToolNames: ReadonlySet<string>;
  renderModelIndex: (context: LaneComposerContext) => string;
  systemPromptForRun: (runId: string) => Promise<{ prompt: string; closing: string }>;
  appendCustomDuringOrAfterRun: (customType: string, data?: JsonValue) => Promise<void>;
  flushDeferredNotes: () => Promise<void>;
  publish: (stamp?: LaneTracePublish) => void;
  isClosed: () => boolean;
  interrupted: ReturnType<typeof interruptedToolCalls>;
}) {
  const {
    laneName, session, history, options, model, models, turn, toolInput, gate, trace, registeredToolNames,
    flushDeferredNotes, publish, isClosed, interrupted,
  } = deps;

  const tools = wrapTimedExecutableTools(() => checkedExecutableTools(deps.executableTools()), trace)();
  const pendingSteer: QueuedMessageRecord[] = [];
  const pendingFollowUp: QueuedMessageRecord[] = [];
  const consumedQueueIds = new Set<string>();
  let liveOperation: LiveLaneOperation | null = null;
  let active: Promise<void> | null = null;
  let pi: AgentSession | undefined;
  let opening: Promise<AgentSession> | undefined;
  let recoveryAbort: AbortController | undefined;

  const composer = createLaneRequestComposer({
    session, options, tools, gate, renderModelIndex: deps.renderModelIndex, systemPromptForRun: deps.systemPromptForRun,
  });
  const toolHooks = createLaneToolHooks({
    session, options, tools, registeredToolNames, gate, turn, toolInput, toolAccessDenial: deps.toolAccessDenial, trace,
    getLiveOperation: () => liveOperation, consumedContext: composer.consumedContext,
    appendCustomDuringOrAfterRun: deps.appendCustomDuringOrAfterRun, publish,
  });
  const tidying = createLaneTidying({
    laneName, session, options, model, meter: deps.meter, retry: deps.retryPolicy, publish,
    streamFn: createLaneStreamFn(models, options, { rewritePayload: false }),
    tools: deps.executableTools,
    stopped: () => liveOperation?.abortRequested === true,
    failed: () => liveOperation?.tidyError !== undefined,
  });
  const isOver = (op: LiveLaneOperation) => op.abortRequested || isClosed();

  // ── pi 的那一份对话：第一次真要用时才打开（光是翻看旧对话，不往文件里写一个字）。

  const openPi = async (op: LiveLaneOperation): Promise<AgentSession> => {
    // A cached Pi session appends directly to its manager. Check it again before each run or compaction.
    if (process.platform === 'win32' && session.metadata.path) await checkLaneSessionFile(session.metadata.path);
    return openOnce(op);
  };
  const openOnce = (op: LiveLaneOperation): Promise<AgentSession> => opening ??= (async () => {
    await keepThinkingChoice(session);
    const question = op.canvasQuestion;
    let turnTools = tools;
    if (question) {
      const owner = deps.executableTools().find(tool => tool.name === question.tool.name);
      if (!owner || owner.executionPolicy.kind !== 'pure_read') throw new Error('agent_lane_invalid_command');
      // Keep the registered argument/budget boundary, but never bind the ordinary price/full-canvas reader.
      const [reader] = createLaneTools([question.tool]);
      if (!reader) throw new Error('agent_lane_invalid_command');
      turnTools = wrapTimedExecutableTools(() => checkedExecutableTools([
        { ...reader, prepareArguments: owner.prepareArguments },
      ]), trace)();
    }
    const opened = await openLanePiSession({
      manager: session.manager, provider: deps.provider, credentials: deps.credentials, model, tools: turnTools,
      systemPrompt: question ? question.tool.description : (await deps.systemPromptForRun(op.id)).prompt,
      thinkingLevel: deps.getThinkingLevel(),
      compaction: question ? () => ({ ...tidying.settings(), enabled: false }) : tidying.settings,
      retry: question ? { ...deps.retryPolicy, enabled: false } : deps.retryPolicy,
      send: createLaneStreamFn(models, options, question ? { rewritePayload: false } : undefined),
      beforeTool: ({ toolCallId, toolName, args }, signal) => question && liveOperation !== op
        ? Promise.resolve({ block: true as const })
        : toolHooks.beforeTool(toolCallId, toolName, args, signal),
      composeRequest: async (messages) => {
        const op = liveOperation;
        if (!op || isOver(op) || op.canvasQuestion !== question) return undefined;
        if (question && op.lastAssistant) {
          const calls = op.lastAssistant.content.filter(part => part.type === 'toolCall');
          const last = messages.at(-1);
          if (!question.received() || calls.length !== 1 || calls[0]?.name !== question.tool.name
            || last?.role !== 'toolResult' || last.toolName !== question.tool.name || last.isError
            || last.toolCallId !== calls[0]?.id || (last.details && typeof last.details === 'object' && 'truncation' in last.details)) {
            op.abortRequested = true;
            return undefined;
          }
        }
        const isRetry = op.nextRequestIsRetry;
        op.nextRequestIsRetry = false;
        if (isRetry) trace.onBeforeRetry(op.id);
        if (!turn.onBeforeRequest({ runId: op.id, isRetry })) {
          // 请求数到顶：这一轮停下，排着的话留在队里等创作者下一句。
          op.abortRequested = true;
          return undefined;
        }
        trace.phase?.request();
        return composer.compose(op, messages, turnTools);
      },
      summarize: question ? async () => { throw new Error('agent_lane_invalid_command'); } : tidying.summarize,
      onSummaryFailed: (error) => {
        if (liveOperation) liveOperation.tidyError = error;
        logWarn('agent', 'lane-compaction-failed', { lane: laneName }, error);
      },
      listen: (extension) => {
        toolHooks.listen(extension);
        extension.on('session_compact', async () => {
          await history.reset(session.getTipId());
          publish();
        });
      },
      onListenerError: ({ event, error }) => logWarn('agent', 'lane-extension-failed', { lane: laneName, event }, new Error(error)),
    });
    // 创作者按了停，跑着的工具收完尾就结束；pi 自己会再发起一次注定被取消的回答，多留一行空记录。
    const finishTurn = opened.agent.finishTurn;
    opened.agent.finishTurn = async (completed, signal) => {
      const decision = await finishTurn?.(completed, signal);
      return decision ?? (signal?.aborted ? { action: 'end' } : undefined);
    };
    opened.subscribe(onSessionEvent);
    // 挂在 pi 自己之后：轮到这里时，那条消息已经写进对话文件。
    opened.agent.subscribe(onAgentEvent);
    pi = opened;
    return opened;
  })().catch((error: unknown) => {
    opening = undefined;
    throw error;
  });

  function disposePi(): void {
    pi?.dispose();
    pi = undefined;
    opening = undefined;
  }

  // ── pi 发生的事 → 界面状态、轨迹、连败计数。

  function onSessionEvent(event: AgentSessionEvent): void {
    const op = liveOperation;
    if (!op) return;
    if (event.type === 'auto_retry_start') {
      const noAnswer = isLaneNoAnswerTimeout(event.errorMessage);
      if (noAnswer) op.noAnswerResends += 1;
      op.nextRequestIsRetry = true;
      op.retry = {
        attempt: event.attempt + 1,
        maxAttempts: noAnswer ? event.attempt + 1 : event.maxAttempts + 1,
        nextAttemptAt: Date.now() + event.delayMs,
      };
      publish();
    } else if (event.type === 'compaction_start' || event.type === 'compaction_end') {
      op.compacting = event.type === 'compaction_start';
      publish();
    }
  }

  /** pi 刚写进对话文件的那一条。 */
  const lastPersisted = (): LaneEntry | undefined =>
    session.findBranchEntries({ type: 'message', order: 'newestFirst', limit: 1 })[0];

  function takeOffQueue(message: object): QueuedMessageRecord | undefined {
    for (const queue of [pendingSteer, pendingFollowUp]) {
      const index = queue.findIndex((item) => item.message === message);
      if (index === -1) continue;
      const [item] = queue.splice(index, 1);
      consumedQueueIds.add(item!.entryId);
      return item;
    }
    return undefined;
  }

  const queuedSubmittedAt = new WeakMap<object, number>();

  async function onAgentEvent(event: AgentEvent): Promise<void> {
    const op = liveOperation;
    if (!op) return;
    switch (event.type) {
      case 'message_start': {
        const taken = takeOffQueue(event.message);
        if (taken?.submittedAt !== undefined) queuedSubmittedAt.set(event.message, taken.submittedAt);
        if (event.message.role === 'assistant') op.streamingMessage = event.message;
        if (taken || event.message.role === 'assistant') publish();
        return;
      }
      case 'message_update': {
        const inner = event.assistantMessageEvent;
        if (inner.type === 'text_delta' || inner.type === 'thinking_delta' || inner.type === 'toolcall_delta') trace.phase?.delta();
        if (event.message.role !== 'assistant') return;
        // 重发的请求开口了：「正在重试」到这里为止（开口之前它一直在）。
        op.retry = undefined;
        op.streamingMessage = event.message;
        publish();
        return;
      }
      case 'tool_execution_start':
        toolInput.beginPreparingCall(event.toolCallId);
        trace.onToolStart({ runId: op.id, toolCallId: event.toolCallId, toolName: toolField(event.toolName) || 'unknown' });
        return;
      case 'tool_execution_update':
        if (trackRunningTool(op, event)) publish();
        return;
      case 'tool_execution_end':
        toolInput.endPreparingCall(event.toolCallId);
        trace.onToolEnd({ runId: op.id, toolCallId: event.toolCallId, toolName: event.toolName, isError: event.isError });
        if (trackRunningTool(op, event)) publish();
        return;
      case 'message_end': {
        const { message } = event;
        if (message.role === 'system' || isLaneResumeMessage(message)) return;
        const entry = lastPersisted();
        if (!entry) return;
        turn.onMessageEnd(op.id, message);
        let stamp: LaneTracePublish | undefined;
        if (message.role === 'user' || isLaneInputMessage(message)) {
          composer.changeInput(message, entry.timestamp);
          if (op.turnId === undefined) {
            begin(op, entry);
            return;
          }
          stamp = trace.phase?.publish();
          trace.phase?.startTurn(entry.id, Date.now(), queuedSubmittedAt.get(message));
        }
        if (message.role === 'assistant') {
          // pi emits the complete assistant message before preparing any of its calls.
          turn.beginToolBatch(message.content.filter((part) => part.type === 'toolCall'),
            op.canvasQuestion ? new Set([op.canvasQuestion.tool.name]) : registeredToolNames);
          trace.onAssistantMessageEnd(op.id, message);
        }
        history.append(entry);
        if (!op.canvasQuestion && (message.role === 'assistant' || message.role === 'toolResult')) await tidying.afterMessage();
        if (message.role === 'toolResult') stamp = trace.phase?.persisted(message.toolCallId);
        if (message.role === 'assistant') {
          op.retry = undefined;
          op.streamingMessage = undefined;
          op.lastAssistant = message;
          // 等第一个字等到超时的，每次都是整份上下文重发、上游可能照样算钱：只再发一次。
          const resendAgain = !isLaneNoAnswerTimeout(message.errorMessage) || op.noAnswerResends < LANE_NO_ANSWER_MAX_RESENDS;
          pi?.setAutoRetryEnabled(!op.canvasQuestion && deps.retryPolicy.enabled && resendAgain);
        }
        publish(stamp);
        return;
      }
      case 'turn_end':
        toolInput.finishBatch();
        op.runningTools = [];
        if (!op.abortRequested) await flushDeferredNotes();
        publish();
        return;
      default:
    }
  }

  // ── 一轮话。

  function newOperation(kind: LiveLaneOperation['kind'], fromTipId: string | null, isRestartRecovery = false): LiveLaneOperation {
    return {
      id: randomUUID(), kind, isRestartRecovery, startedAt: Date.now(), fromTipId,
      promptEntryIds: [], runningTools: [], compacting: false, abortRequested: false, nextRequestIsRetry: false, noAnswerResends: 0,
    };
  }

  /** 这句话已经在对话文件里了：这一轮记在它名下，输入框可以清了。 */
  function begin(op: LiveLaneOperation, entry: LaneEntry): void {
    op.turnId = entry.id;
    op.promptEntryIds.push(entry.id);
    trace.onRunStart({ runId: op.id, startedAt: op.startedAt, turnId: entry.id, submittedAt: op.submittedAt });
    history.append(entry);
    publish();
    op.onAccepted?.();
  }

  async function appendInput({ message }: LaneInput): Promise<LaneEntry> {
    turn.onMessageEnd('pending', message);
    return session.getEntry(await session.appendMessage(message))!;
  }

  async function recordFailure(op: LiveLaneOperation, message: AssistantMessage): Promise<void> {
    trace.onAssistantMessageEnd(op.id, message);
    const entry = session.getEntry(await session.appendMessage(message));
    if (entry) history.append(entry);
  }

  /** 上一轮整理过还是装不下：pi 把「已经试过一次」记在这份对话上，换一份新的，下一句才肯再试。 */
  let overflowGaveUp = false;

  async function sendToPi(op: LiveLaneOperation, trigger: LaneInput | undefined): Promise<void> {
    if (op.canvasQuestion || overflowGaveUp) disposePi();
    overflowGaveUp = false;
    const live = await openPi(op);
    if (isOver(op)) return;
    live.refreshContext();
    live.setAutoRetryEnabled(!op.canvasQuestion && deps.retryPolicy.enabled);
    live.agent.clearAllQueues();
    for (const item of pendingSteer) live.agent.steer(item.message);
    for (const item of pendingFollowUp) live.agent.followUp(item.message);
    const message = trigger?.message;
    if (!message) {
      await live.sendCustomMessage({ customType: LANE_RESUME_MESSAGE_TYPE, content: 'Continue.', display: false }, { triggerTurn: true });
    } else if (message.role === 'custom') {
      await live.sendCustomMessage(message, { triggerTurn: true });
    } else if (message.role === 'user') {
      await live.sendUserMessage(message.content);
    }
  }

  async function runOnce(
    inputs: readonly LaneInput[], start: { onAccepted?: () => void; recoveringFrom?: string | null } = {},
  ): Promise<LaneTraceRun['status']> {
    const recovering = start.recoveringFrom !== undefined;
    const op = newOperation('run', start.recoveringFrom ?? session.getTipId(), recovering);
    const trigger = inputs.at(-1);
    op.canvasQuestion = trigger?.canvasQuestion;
    op.onAccepted = start.onAccepted;
    op.submittedAt = trigger?.submittedAt;
    liveOperation = op;
    let status: LaneTraceRun['status'] = 'completed';
    const keepWords = async () => {
      if (op.turnId === undefined && trigger) begin(op, await appendInput(trigger));
    };
    try {
      turn.onRunStart(op.id);
      if (recovering) {
        op.turnId = continuationTurnId((id) => session.getEntry(id), op.fromTipId) ?? op.id;
        trace.onRunStart({ runId: op.id, startedAt: op.startedAt, turnId: op.turnId });
      }
      for (const earlier of inputs.slice(0, -1)) {
        const entry = await appendInput(earlier);
        op.promptEntryIds.push(entry.id);
        history.append(entry);
      }
      publish();
      await sendToPi(op, trigger);
      await keepWords();
      const last = op.lastAssistant;
      if (isOver(op) || last?.stopReason === 'aborted') status = 'aborted';
      else if (last) {
        const tooLong = last.stopReason !== 'stop' && (isContextOverflow(last, model.contextWindow) || isRecoverableLength(last, model.maxTokens));
        overflowGaveUp = tooLong;
        if (tooLong && !last.errorMessage) {
          await recordFailure(op, { ...last, content: [], stopReason: 'error', errorMessage: PI_CONTEXT_OVERFLOW_MESSAGE });
          status = 'failed';
        } else if (last.stopReason === 'error') status = 'failed';
      }
    } catch (error) {
      await keepWords();
      if (isOver(op)) status = 'aborted';
      else {
        status = 'failed';
        await recordFailure(op, laneErrorAssistant(model, error));
      }
    } finally {
      const endedAt = Date.now();
      if (op.canvasQuestion) disposePi();
      composer.changeInput();
      liveOperation = null;
      await flushDeferredNotes();
      publish(op.turnId === undefined ? undefined
        : trace.onRunEnd({ runId: op.id, fromTipId: op.fromTipId, tipId: session.getTipId(), endedAt, status }));
    }
    return status;
  }

  async function tidyOnce(instructions?: string): Promise<LaneTraceRun['status']> {
    const op = liveOperation = newOperation('tidy', session.getTipId());
    op.compacting = true;
    publish();
    try {
      const live = await openPi(op);
      if (isOver(op)) return 'aborted';
      live.refreshContext();
      await live.compact(instructions);
      return 'completed';
    } catch (error) {
      if (isOver(op)) return 'aborted';
      const why = op.tidyError ?? error;
      const message = why instanceof Error ? why.message : String(why);
      const nothingLeft = /^(?:Already compacted|Nothing to compact)/.test(message);
      throw Object.assign(new Error(message), { code: nothingLeft ? 'agent_lane_tidy_nothing' : 'agent_lane_tidy_failed' });
    } finally {
      liveOperation = null;
      await flushDeferredNotes();
      publish();
    }
  }

  /** 同一时间只有一件事在跑；它跑完队里还有话，就接着说下去。停下来的不接，留着等创作者开口。 */
  function occupy(first: () => Promise<LaneTraceRun['status']>): Promise<void> {
    const running = (async () => {
      try {
        let status = await first();
        while (status !== 'aborted' && !isClosed() && pendingSteer.length + pendingFollowUp.length > 0) {
          status = await runOnce(consumeQueue());
        }
      } finally {
        active = null;
      }
    })();
    active = running;
    return running;
  }

  // ── 排着的话。归这里管，pi 手里那份只是照抄，好让它在一轮中间就能插进去。

  function takeQueue(): QueuedMessageRecord[] {
    pi?.agent.clearAllQueues();
    return [...pendingSteer.splice(0), ...pendingFollowUp.splice(0)];
  }

  function consumeQueue(): QueuedMessageRecord[] {
    const taken = takeQueue();
    for (const item of taken) consumedQueueIds.add(item.entryId);
    return taken;
  }

  function enqueue(kind: QueuedMessageRecord['kind'], input: LaneInput): string {
    if (input.canvasQuestion || liveOperation?.canvasQuestion) throw new Error('agent_lane_busy_running');
    const item: QueuedMessageRecord = { ...input, entryId: randomUUID(), kind };
    if (kind === 'steer') {
      pendingSteer.push(item);
      pi?.agent.steer(item.message);
    } else {
      pendingFollowUp.push(item);
      pi?.agent.followUp(item.message);
    }
    publish();
    return item.entryId;
  }

  function cancelQueued(entryId: string): 'already_consumed' | 'not_found' | QueuedMessageRecord {
    for (const [queue, clear, add] of [
      [pendingSteer, () => pi?.agent.clearSteeringQueue(), (item: QueuedMessageRecord) => pi?.agent.steer(item.message)],
      [pendingFollowUp, () => pi?.agent.clearFollowUpQueue(), (item: QueuedMessageRecord) => pi?.agent.followUp(item.message)],
    ] as const) {
      const index = queue.findIndex((item) => item.entryId === entryId);
      if (index === -1) continue;
      const [removed] = queue.splice(index, 1);
      clear();
      queue.forEach(add);
      publish();
      return removed!;
    }
    return consumedQueueIds.has(entryId) ? 'already_consumed' : 'not_found';
  }

  // ── 重开以后，上次断在工具中间的，先把能安全重读的读完，再接着跑。

  if (interrupted.unpairedCalls.length > 0 && interrupted.assistantMessage) {
    turn.beginToolBatch(interrupted.unpairedCalls, registeredToolNames);
    const controller = recoveryAbort = new AbortController();
    void occupy(async () => {
      let status: LaneTraceRun['status'] = 'aborted';
      await replayInterruptedToolCalls({
        laneName, session, history, interrupted, executableTools: () => tools, toolInput,
        runBeforeToolHook: toolHooks.beforeTool, cancelRestored: gate?.cancelRestored, flushDeferredNotes, publish,
        signal: controller.signal,
        driveOperation: async (recoveringFrom) => { status = await runOnce([], { recoveringFrom }); },
      });
      return status;
    }).catch(() => undefined);
  }

  return {
    getLiveOperation: () => liveOperation,
    isRestartRecovery: () => liveOperation?.isRestartRecovery === true,
    isBusy: () => active !== null,
    queued: (): readonly QueuedMessageRecord[] => [...pendingSteer, ...pendingFollowUp],
    enqueue,
    cancelQueued,
    /** 说一句话并等这一轮跑完。正忙着就排进去，话不会丢。 */
    say: async (input: LaneInput, onAccepted?: () => void): Promise<void> => {
      if (input.canvasQuestion && (active || pendingSteer.length || pendingFollowUp.length)) {
        throw new Error('agent_lane_busy_running');
      }
      if (active) {
        enqueue('steer', input);
        onAccepted?.();
        return active;
      }
      const waiting = consumeQueue();
      return occupy(() => runOnce([...waiting, input], { onAccepted }));
    },
    /** 队里有话而没人在跑：现在就跑。 */
    runQueued: (): void => {
      if (!active && pendingSteer.length + pendingFollowUp.length > 0) {
        void occupy(() => runOnce(consumeQueue())).catch(() => undefined);
      }
    },
    /** 把前面的对话整理成要点（创作者自己点的那一下）。 */
    tidy: (instructions?: string): Promise<void> => new Promise((resolve, reject) => {
      if (active) throw new Error('agent_lane_busy_running');
      void occupy(() => tidyOnce(instructions).then(
        (status) => { resolve(); return status; },
        (error: unknown) => { reject(error as Error); return 'failed'; },
      )).catch(() => undefined);
    }),
    /** 创作者改了整理出来的要点。正忙着就不改：这一轮用的还是旧的那份。 */
    editSummary: async (entryId: string, text: string): Promise<void> => {
      if (active) throw new Error('agent_lane_busy_running');
      for (const entry of await editLaneSummary(session, entryId, text)) history.append(entry);
      publish();
    },
    tidyChoiceChanged: tidying.choiceChanged,
    /** 停下。先让点头闸和 pi 在同一刻都知道「停了」，再等收尾。返回还没说出去的话。 */
    stop: async (cause: 'stopped' | 'window-closed'): Promise<QueuedMessageRecord[]> => {
      const unsaid = takeQueue();
      gate?.cancelAll(cause);
      if (liveOperation) liveOperation.abortRequested = true;
      tidying.stop();
      recoveryAbort?.abort();
      const aborted = pi?.abort();
      await active?.catch(() => undefined);
      await aborted;
      await flushDeferredNotes();
      return unsaid;
    },
    setThinkingLevel: (next: LaneThinkingLevel): void => { pi?.setThinkingLevel(next); },
    dispose: (): void => {
      tidying.dispose();
      disposePi();
    },
  };
}
