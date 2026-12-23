import { createLanePhaseTiming } from './lanePhaseTiming.mjs';
import { collectTraceRedactions, LANE_TRACE_REDACTIONS_NOTE } from './laneTraceRedaction.mjs';
import type { AssistantMessage, JsonValue } from '@earendil-works/pi-ai';
import type { LaneSession } from './laneSession.mjs';
import type { NomiPricingBasis } from '../shared/agentLane/laneModelConfig.js';
import { logError } from '../logging/logger.js';
import { clampAgentRetryCount, type TelemetryResult } from '../shared/contracts/telemetry.js';
import { isClosedTrajectoryToolFailureCode } from '../shared/agentLane/laneToolFailureEnvelope.js';
import { laneAssistantFaultOf, laneOutputTruncatedOf, laneVendorFailureText } from '../shared/agentLane/laneAssistantFault.js';
import { readGenerationFailureEvidence } from '../shared/generationFailureDetect.js';
import { BALANCE_CLASSIFIER_MARKER } from './laneProviderGuard.mjs';
import type { LaneToolFailureEvent, LaneTurnCompletedEvent, OpenLaneOptions } from './laneRuntimePort.js';
import { decideProblem, generationIdentity, isDomainWireCode, projectDomainProblem, type NomiProblemIdentity } from '../shared/observability/errorTaxonomy.js';
import { LANE_RUN_FAILED, LANE_TRACE_NOTE, laneErrorKind, traceSafeValue, writeLaneTrace, type LaneTraceRun } from './laneTrace.mjs';

export type LaneTraceBridge = {
  readonly pricing: NomiPricingBasis;
  readonly options: Pick<OpenLaneOptions, 'model' | 'onToolFailure' | 'onTurnCompleted' | 'onTrajectory'>;
  readonly isTurnOver: (runId?: string) => boolean;
  readonly bindFailure: (handler: (event: LaneToolFailureEvent) => void) => void;
  readonly onFailure: (event: LaneToolFailureEvent) => void;
};

export function createLaneTraceBridge(
  options: Pick<OpenLaneOptions, 'model' | 'onToolFailure' | 'onTurnCompleted' | 'onTrajectory'>,
  pricing: NomiPricingBasis,
  turn: { isOver: (runId?: string) => boolean },
): LaneTraceBridge {
  let listener: ((event: LaneToolFailureEvent) => void) | undefined;
  return {
    pricing,
    options,
    isTurnOver: (runId) => turn.isOver(runId),
    bindFailure: (handler) => { listener = handler; },
    onFailure: (event) => { listener?.(event); options.onToolFailure?.(event); },
  };
}

export interface LaneTraceRunStartEvent {
  readonly submittedAt?: number;
  readonly turnId?: string;
  readonly runId: string;
  readonly startedAt: number;
}

export interface LaneTraceToolStartEvent {
  readonly toolName?: string;
  readonly runId: string;
  readonly toolCallId: string;
}

export interface LaneTraceToolEndEvent {
  readonly runId: string;
  readonly toolCallId: string;
  readonly toolName: string;
  readonly isError: boolean;
}

export interface LaneTraceRunEndEvent {
  readonly runId: string;
  readonly fromTipId: string | null;
  readonly tipId: string | null;
  readonly endedAt: number;
  readonly status: LaneTraceRun['status'];
}

// Only transient timings live here; durable facts use pi's standard custom entry.
const liveViews = new Map<string, () => Promise<string>>();
export function registerLiveLaneTrace(sessionPath: string, refresh: () => Promise<string>): () => void {
  liveViews.set(sessionPath, refresh);
  return () => { if (liveViews.get(sessionPath) === refresh) liveViews.delete(sessionPath); };
}
export function refreshLiveLaneTrace(sessionPath: string): Promise<string> | undefined {
  return liveViews.get(sessionPath)?.();
}

export function attachLaneTrace(input: {
  session: LaneSession;
  pricing?: NomiPricingBasis;
  secrets?: readonly string[];
  model?: LaneTraceRun['model'];
  runtimeBridge?: LaneTraceBridge;
  observeVisibility?: boolean;
  isTurnOver?: (runId?: string) => boolean;
  isContextOverflow?: (message: AssistantMessage) => boolean;
  onTurnCompleted?: (event: LaneTurnCompletedEvent) => void;
}) {
  const { session } = input;
  const bridge = input.runtimeBridge;
  const pricing = input.pricing ?? bridge?.pricing ?? 'unpriced';
  const model = input.model ?? { provider: bridge?.options.model.providerId ?? '', model: bridge?.options.model.modelId ?? '' };
  const secrets = input.secrets ?? [bridge?.options.model.apiKey ?? '', ...Object.values(bridge?.options.model.headers ?? {})];
  const onTurnCompleted = input.onTurnCompleted ?? bridge?.options.onTurnCompleted;
  const isTurnOver = input.isTurnOver ?? bridge?.isTurnOver;
  const isContextOverflow = input.isContextOverflow;
  const phases = new Map<string, ReturnType<typeof createLanePhaseTiming>>();
  const starts = new Map<string, number>();
  const tools = new Map<string, { started?: number; runId: string; durationMs?: number; failureCode?: string; issues?: readonly string[] }>();
  let closed = false;

  type TurnTelemetryState = {
    startedAt: number;
    frozenModel: { provider: string; model: string };
    toolCallCount: number;
    transportRetries: number;
    toolErrorCount: number;
    unattributedFailureCount: number;
    breakerTripped: boolean;
    lastAssistantFault: NomiProblemIdentity | null;
    lastToolFailureProblem: NomiProblemIdentity | null;
  };
  const turnTelemetry = new Map<string, TurnTelemetryState>();
  let latestRunId = '';
  const ensureTurnState = (runId: string, startedAt = Date.now()): TurnTelemetryState => {
    latestRunId = runId;
    const existing = turnTelemetry.get(runId);
    if (existing) return existing;
    const created: TurnTelemetryState = {
      startedAt,
      frozenModel: { provider: model.provider, model: model.model },
      toolCallCount: 0,
      transportRetries: 0,
      toolErrorCount: 0,
      unattributedFailureCount: 0,
      breakerTripped: false,
      lastAssistantFault: null,
      lastToolFailureProblem: null,
    };
    turnTelemetry.set(runId, created);
    return created;
  };
  const noteToolFailure = (_toolName: string, code: string, toolCallId?: string, issues?: readonly string[]): void => {
    if (closed || !latestRunId) return;
    // 只有模型无视熔断警告（同参 2 次 / 渐进 5 次）继续调用、真正触发 `tool_retry_stopped` 停轮时才记熔断失败；
    // 警告本身只是向模型发提示，若模型随后换路或询问用户并正常结束回合，不应误判为熔断失败。
    const state = ensureTurnState(latestRunId);
    if (code === 'tool_retry_stopped') state.breakerTripped = true;
    const closedCode = isClosedTrajectoryToolFailureCode(code) ? code : 'unknown_tool_failure';
    if (closedCode !== 'unknown_tool_failure' && isDomainWireCode('laneTool', closedCode)) {
      state.lastToolFailureProblem = projectDomainProblem('laneTool', closedCode);
    }
    if (!toolCallId?.trim()) {
      state.unattributedFailureCount += 1;
      return;
    }
    const existing = tools.get(toolCallId);
    tools.set(toolCallId, { runId: latestRunId, ...existing, failureCode: closedCode, ...(issues ? { issues } : {}) });
  };
  bridge?.bindFailure((event) => noteToolFailure(event.toolName, event.code, event.toolCallId, event.issues));

  let tail = Promise.resolve();
  const enqueue = (work: () => Promise<void>) => {
    tail = tail.then(work).catch(() => {
      logError('agent', 'derived-view-write-failed', new Error('Agent trace could not be written'));
    });
  };
  const appendDetached = (customType: string, data?: JsonValue) =>
    session.appendDetachedCustomEntry
      ? session.appendDetachedCustomEntry(customType, data)
      : session.appendCustomEntry(customType, data);
  const publish = async (settled?: Parameters<typeof writeLaneTrace>[2]) => {
    const redactions = collectTraceRedactions(session.entries(), secrets);
    if (redactions !== null) await appendDetached(LANE_TRACE_REDACTIONS_NOTE, redactions);
    return writeLaneTrace(session, secrets, settled);
  };
  const refresh = () => {
    const next = tail.then(() => publish());
    tail = next.then(() => undefined, () => {
      logError('agent', 'derived-view-write-failed', new Error('Agent trace could not be written'));
    });
    return next;
  };
  const unregister = registerLiveLaneTrace(session.metadata.path, refresh);

  return {
    noteToolFailure,
    get phase() { return phases.get(latestRunId); },
    onVisibleAck: (runId: string, seq: number) => phases.get(runId)?.ack(seq),
    onBeforeRetry: (runId: string) => {
      if (closed || !runId) return;
      ensureTurnState(runId).transportRetries += 1;
    },
    onRunStart: (event: LaneTraceRunStartEvent) => {
      if (closed) return;
      const phase = createLanePhaseTiming(event.runId, !!input.observeVisibility);
      phases.set(event.runId, phase);
      if (event.turnId) phase.startTurn(event.turnId, event.startedAt, event.submittedAt);
      starts.set(event.runId, event.startedAt);
      ensureTurnState(event.runId, event.startedAt);
    },
    onToolStart: (event: LaneTraceToolStartEvent) => {
      if (closed) return;
      if (event.toolName) phases.get(event.runId)?.prepare(event.toolCallId, event.toolName);
      const existing = tools.get(event.toolCallId);
      tools.set(event.toolCallId, {
        ...existing, started: performance.now(),
        runId: event.runId,
      });
    },
    onToolEnd: (event: LaneTraceToolEndEvent) => {
      if (closed) return;
      const turnState = ensureTurnState(event.runId);
      turnState.toolCallCount += 1;
      if (event.isError) {
        turnState.toolErrorCount += 1;
      }
      phases.get(event.runId)?.finalize(event.toolCallId, false);
      const tool = tools.get(event.toolCallId);
      if (tool?.started !== undefined) tool.durationMs = performance.now() - tool.started;
    },
    onAssistantMessageEnd: (runId: string, message: AssistantMessage) => {
      if (closed || !runId) return;
      phases.get(runId)?.assistant(message.content.some(part => part.type === 'toolCall'));
      ensureTurnState(runId).lastAssistantFault = assistantProblem(
        message,
        Boolean(isContextOverflow?.(message)),
      );
    },
    onRunEnd: (event: LaneTraceRunEndEvent) => {
      if (closed) return;
      if (event.runId === latestRunId) latestRunId = '';
      const turnState = turnTelemetry.get(event.runId);
      turnTelemetry.delete(event.runId);
      if (onTurnCompleted) {
        const durationMs = Math.max(0, event.endedAt - (turnState?.startedAt ?? event.endedAt));
        const breakerTripped = Boolean(turnState?.breakerTripped || isTurnOver?.(event.runId));
        let result: TelemetryResult = 'success';
        let problem: NomiProblemIdentity | undefined;
        if (breakerTripped) {
          result = 'failure';
          problem = projectDomainProblem('laneTool', 'tool_retry_stopped');
        } else if (event.status === 'aborted') {
          result = 'cancel';
        } else if (event.status === 'failed' || Boolean(turnState?.lastAssistantFault)) {
          result = 'failure';
          problem = turnState?.lastAssistantFault ?? turnState?.lastToolFailureProblem ?? generationIdentity('unknown');
        }
        const transportRetries = turnState?.transportRetries ?? 0;
        const toolErrorCount = turnState?.toolErrorCount ?? 0;
        onTurnCompleted({
          result,
          durationMs,
          toolCallCount: turnState?.toolCallCount ?? 0,
          retryCount: clampAgentRetryCount(transportRetries + toolErrorCount),
          breakerTripped,
          ...(result === 'failure' && problem ? { problem } : {}),
        });
      }
      const observations = [...tools].filter(([, tool]) => tool.runId === event.runId);
      const transportRetries = turnState?.transportRetries ?? 0;
      const toolErrorCount = turnState?.toolErrorCount ?? 0;
      const note: LaneTraceRun = {
        runId: event.runId,
        fromTipId: event.fromTipId,
        tipId: event.tipId,
        startedAt: starts.get(event.runId) ?? null,
        endedAt: event.endedAt,
        status: event.status,
        pricing,
        unattributedFailureCount: turnState?.unattributedFailureCount ?? 0,
        retryCount: transportRetries + toolErrorCount,
        transportRetries,
        toolErrorCount,
        stopped: Boolean(turnState?.breakerTripped || isTurnOver?.(event.runId)),
        model: turnState?.frozenModel ?? { provider: model.provider, model: model.model },
        error: event.status === 'failed' ? LANE_RUN_FAILED : null,
        tools: observations.flatMap(([toolCallId, tool]) => (
          tool.durationMs === undefined && !tool.failureCode
            ? []
            : [{
                toolCallId,
                ...(tool.durationMs === undefined ? {} : { durationMs: tool.durationMs }),
                ...(tool.issues?.length ? { issues: [...tool.issues] } : {}),
                ...(tool.failureCode ? { failureCode: tool.failureCode } : {}),
              }]
        )),
      };
      starts.delete(event.runId);
      for (const [id] of observations) tools.delete(id);
      const phase = phases.get(event.runId);
      const finalPublish = phase?.publish();
      const finished = phase?.finish();
      enqueue(async () => {
        note.timing = await finished;
        phases.delete(event.runId);
        await appendDetached(LANE_TRACE_NOTE, traceSafeValue(note, secrets) as JsonValue);
        const submit = bridge?.options.onTrajectory;
        await publish(submit ? { id: event.runId, submit } : undefined);
      });
      return finalPublish;
    },
    refresh,
    flush: async () => { await tail; },
    close: async () => {
      closed = true;
      unregister();
      await tail;
      await publish();
    },
  };
}

function assistantProblem(
  message: { readonly errorMessage?: string; readonly stopReason?: string; readonly diagnostics?: readonly { readonly type?: unknown; readonly details?: unknown }[] },
  contextOverflow: boolean,
): NomiProblemIdentity | null {
  if (laneOutputTruncatedOf(message)) return generationIdentity('output-truncated');
  if (contextOverflow) return generationIdentity('input');
  const fault = laneAssistantFaultOf(message.errorMessage);
  if (fault) {
    if (fault.kind === 'model-timeout') return generationIdentity('poll-timeout');
    if (fault.kind === 'stream-cut') return generationIdentity('network');
    if (fault.kind === 'context-overflow') return generationIdentity('input');
    if (fault.kind === 'output-truncated') return generationIdentity('output-truncated');
  }
  const vendorText = laneVendorFailureText(message);
  if (vendorText) {
    // 服务商的报错只由 errorTaxonomy 一处归类：卡片、遥测、这条轨迹记的是同一个身份。这里原有一张自写的状态码表
    // （每个 4xx 都记成 input），和卡片说法分叉（2026-12-16 删）。只取 class / code 两个字段，展示证据留在本机。
    const identity = decideProblem(readGenerationFailureEvidence({ message: vendorText, locale: 'en' }));
    return { class: identity.class, code: identity.code } as NomiProblemIdentity;
  }
  if (message.stopReason !== 'error' && !message.errorMessage) return null;
  const kind = laneErrorKind(message.errorMessage ?? '');
  if (kind === 'auth') return generationIdentity('auth');
  if (kind === 'balance' || kind === BALANCE_CLASSIFIER_MARKER) return generationIdentity('balance');
  if (kind === 'rate-limit' || kind === 'rate limit') return generationIdentity('quota');
  if (kind === 'timeout' || kind.startsWith('model-timeout:')) return generationIdentity('poll-timeout');
  if (kind === 'stream-cut') return generationIdentity('network');
  if (kind === 'context-overflow') return generationIdentity('input');
  if (kind === 'output-truncated') return generationIdentity('output-truncated');
  // 只有一个 4xx 状态、没有能点名参数的码：说不出原因，不记成「参数」。
  if (kind === 'upstream-4xx') return generationIdentity('request-rejected');
  if (kind === 'protocol-error') return projectDomainProblem('lane', 'agent_lane_provider_error');
  if (kind === 'network' || kind === 'network error') return generationIdentity('network');
  if (kind === 'upstream-5xx' || kind === 'server error') return generationIdentity('server');
  return generationIdentity('unknown');
}
