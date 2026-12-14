import { collectTraceRedactions, LANE_TRACE_REDACTIONS_NOTE } from './laneTraceRedaction.mjs';
import type { AssistantMessage, JsonValue } from '@earendil-works/pi-ai';
import type { LaneSession } from './laneSession.mjs';
import type { NomiPricingBasis } from '../shared/agentLane/laneModelConfig.js';
import { logError } from '../logging/logger.js';
import { clampAgentRetryCount, type TelemetryResult } from '../shared/contracts/telemetry.js';
import { isClosedTrajectoryToolFailureCode } from '../shared/agentLane/laneToolFailureEnvelope.js';
import { laneAssistantFaultOf, laneOutputTruncatedOf, laneVendorFailureText } from '../shared/agentLane/laneAssistantFault.js';
import { parseVendorErrorFromMessage } from '../shared/generationFailureWire.js';
import { BALANCE_CLASSIFIER_MARKER } from './laneProviderGuard.mjs';
import type { LaneToolFailureEvent, LaneTurnCompletedEvent, OpenLaneOptions } from './laneRuntimePort.js';
import { generationIdentity, projectDomainProblem, type NomiProblemIdentity } from '../shared/observability/errorTaxonomy.js';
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
  readonly runId: string;
  readonly startedAt: number;
}

export interface LaneTraceToolStartEvent {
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
  const starts = new Map<string, number>();
  const tools = new Map<string, { started: number; runId: string; durationMs?: number; failureCode?: string; issues?: readonly string[] }>();
  const pendingFailuresByTool = new Map<string, { code: string; issues?: readonly string[] }[]>();
  let closed = false;

  type TurnTelemetryState = {
    startedAt: number;
    toolCallCount: number;
    retryCount: number;
    breakerTripped: boolean;
    lastAssistantFault: NomiProblemIdentity | null;
    hadToolError: boolean;
  };
  const turnTelemetry = new Map<string, TurnTelemetryState>();
  let latestRunId = '';
  const ensureTurnState = (runId: string, startedAt = Date.now()): TurnTelemetryState => {
    latestRunId = runId;
    const existing = turnTelemetry.get(runId);
    if (existing) return existing;
    const created: TurnTelemetryState = {
      startedAt,
      toolCallCount: 0,
      retryCount: 0,
      breakerTripped: false,
      lastAssistantFault: null,
      hadToolError: false,
    };
    turnTelemetry.set(runId, created);
    return created;
  };
  const noteToolFailure = (toolName: string, code: string, toolCallId?: string, issues?: readonly string[]): void => {
    // 只有模型无视第 3 次警告继续调用、真正触发 `tool_retry_stopped` 停轮时才记熔断失败；
    // 第 3 次连败本身只是向模型发提示，若模型随后换路或询问用户并正常结束回合，不应误判为熔断失败。
    if (code === 'tool_retry_stopped' && latestRunId) ensureTurnState(latestRunId).breakerTripped = true;
    const closedCode = isClosedTrajectoryToolFailureCode(code) ? code : 'unknown_tool_failure';
    if (toolCallId) {
      const existing = tools.get(toolCallId);
      if (existing) existing.failureCode = closedCode;
      else tools.set(toolCallId, { started: performance.now(), runId: '', failureCode: closedCode });
      return;
    }
    const list = pendingFailuresByTool.get(toolName) ?? [];
    list.push({ code: closedCode, issues });
    pendingFailuresByTool.set(toolName, list);
  };
  bridge?.bindFailure((event) => noteToolFailure(event.toolName, event.code, undefined, event.issues));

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
    onBeforeRetry: (runId: string) => {
      if (closed || !runId) return;
      ensureTurnState(runId).retryCount += 1;
    },
    onRunStart: (event: LaneTraceRunStartEvent) => {
      if (closed) return;
      starts.set(event.runId, event.startedAt);
      ensureTurnState(event.runId, event.startedAt);
    },
    onToolStart: (event: LaneTraceToolStartEvent) => {
      if (closed) return;
      const existing = tools.get(event.toolCallId);
      tools.set(event.toolCallId, {
        started: performance.now(),
        runId: event.runId,
        ...(existing?.failureCode ? { failureCode: existing.failureCode } : {}),
      });
    },
    onToolEnd: (event: LaneTraceToolEndEvent) => {
      if (closed) return;
      const turnState = ensureTurnState(event.runId);
      turnState.toolCallCount += 1;
      if (event.isError) {
        turnState.retryCount += 1;
        turnState.hadToolError = true;
      }
      const queued = event.isError ? pendingFailuresByTool.get(event.toolName)?.shift() : undefined;
      const tool = tools.get(event.toolCallId);
      if (tool) {
        if (!tool.runId) tool.runId = event.runId;
        tool.durationMs = Math.max(0, performance.now() - tool.started);
        if (queued) { tool.failureCode ??= queued.code; tool.issues = queued.issues; }
      } else if (event.isError && queued) {
        tools.set(event.toolCallId, { started: performance.now(), runId: event.runId, failureCode: queued.code, issues: queued.issues });
      }
    },
    onAssistantMessageEnd: (runId: string, message: AssistantMessage) => {
      if (closed || !runId) return;
      ensureTurnState(runId).lastAssistantFault = assistantProblem(
        message,
        Boolean(isContextOverflow?.(message)),
      );
    },
    onRunEnd: (event: LaneTraceRunEndEvent) => {
      if (closed) return;
      pendingFailuresByTool.clear();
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
          problem = turnState?.lastAssistantFault ?? (turnState?.hadToolError ? projectDomainProblem('laneTool', 'tool_retry_stopped') : generationIdentity('unknown'));
        }
        onTurnCompleted({
          result,
          durationMs,
          toolCallCount: turnState?.toolCallCount ?? 0,
          retryCount: clampAgentRetryCount(turnState?.retryCount ?? 0),
          breakerTripped,
          ...(result === 'failure' && problem ? { problem } : {}),
        });
      }
      const observations = [...tools].filter(([, tool]) => tool.runId === event.runId);
      const note: LaneTraceRun = {
        runId: event.runId,
        fromTipId: event.fromTipId,
        tipId: event.tipId,
        startedAt: starts.get(event.runId) ?? null,
        endedAt: event.endedAt,
        status: event.status,
        pricing,
        retryCount: turnState?.retryCount ?? 0,
        stopped: Boolean(turnState?.breakerTripped || isTurnOver?.(event.runId)),
        model,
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
      enqueue(async () => {
        await appendDetached(LANE_TRACE_NOTE, traceSafeValue(note, secrets) as JsonValue);
        const submit = bridge?.options.onTrajectory;
        await publish(submit ? { id: event.runId, submit } : undefined);
      });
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
    const structured = parseVendorErrorFromMessage(vendorText);
    const status = typeof structured?.httpStatus === 'number' ? structured.httpStatus : 0;
    if (structured?.category === 'auth' || status === 401 || status === 403) return generationIdentity('auth');
    if (structured?.category === 'balance' || status === 402) return generationIdentity('balance');
    if (structured?.category === 'quota' || status === 429) return generationIdentity('quota');
    if (structured?.category === 'timeout' || status === 408 || status === 504) return generationIdentity('poll-timeout');
    if (structured?.category === 'network') return generationIdentity('network');
    if (structured?.category === 'input' || (status >= 400 && status < 500)) return generationIdentity('input');
    return generationIdentity('server');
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
  if (kind === 'upstream-4xx') return generationIdentity('input');
  if (kind === 'protocol-error') return projectDomainProblem('lane', 'agent_lane_provider_error');
  if (kind === 'network' || kind === 'network error') return generationIdentity('network');
  if (kind === 'upstream-5xx' || kind === 'server error') return generationIdentity('server');
  return generationIdentity('unknown');
}
