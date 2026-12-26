import { laneFailureOfThrown, laneToolPublicFailure, renderLaneToolFailure } from '../shared/agentLane/laneToolContract.js';
import { hasCredentialBearingDiagnostic, laneToolFailureOf } from '../shared/agentLane/laneToolFailureEnvelope.js';
// Agent lane · 流式包装、中断工具恢复、失败尝试折叠与工具结算辅助（从 `laneHostDrive.mts` 拆出，单文件 < 300 行）
import type { AgentMessage, AgentTool } from '@earendil-works/pi-agent-core';
import type { AssistantMessage, JsonValue } from '@earendil-works/pi-ai';
import { logWarn } from '../logging/logger.js';
import { redactKernel } from '../shared/redaction/redactKernel.js';
import { isLaneInputMessage } from '../shared/agentLane/laneInputMessage.js';
import type { LaneRunningToolSnapshot, LaneSnapshot } from '../shared/agentLane/laneSnapshotTypes.js';
import type { createLaneApprovalGate } from './laneApprovalGate.js';
import type { openLaneHistoryPage } from './laneHistoryPage.mjs';
import type { OpenLaneOptions } from './laneRuntimePort.js';
import type { LaneSession } from './laneSession.mjs';
import { recordSupersededReadEdits } from './laneContextBudget.mjs';
import { takeLaneToolFailure, takePendingToolFailure, type checkedExecutableTools } from './laneTools.mjs';
import type { createLaneToolInputBoundary } from './laneToolInputBoundary.mjs';

export interface LaneOrderObservation {
  reported: number;
  partType: string;
}

export interface QueuedMessageRecord {
  readonly submittedAt?: number;
  readonly entryId: string;
  readonly kind: 'steer' | 'followUp';
  readonly message: AgentMessage;
}

export interface LiveLaneOperation {
  readonly isRestartRecovery?: boolean;
  id: string;
  /** 这一轮的编号（发话那条记录）。时间轴用它把同一轮的改动收成一步撤销。 */
  turnId?: string;
  startedAt: number;
  fromTipId: string | null;
  promptEntryIds: string[];
  streamingMessage?: AssistantMessage;
  runningTools: LaneRunningToolSnapshot[];
  retry?: { attempt: number; maxAttempts: number; nextAttemptAt: number };
  abortController: AbortController;
  abortRequested: boolean;
  nextRequestIsRetry: boolean;
  overflowRecoveryAttempted: boolean;
  lastAssistant?: AssistantMessage;
}

type RunningToolChange =
  | Readonly<{ type: 'started'; toolCallId: string; toolName: string; args: unknown }>
  | Readonly<{ type: 'tool_execution_update'; toolCallId: string; partialResult: unknown }>
  | Readonly<{ type: 'tool_execution_end'; toolCallId: string }>;

/** 正在跑的工具：放行后记上、报了进度就换那一句、跑完拿掉。返回面板要不要重画。 */
export function trackRunningTool(operation: LiveLaneOperation | null, change: RunningToolChange): boolean {
  if (!operation) return false;
  const others = operation.runningTools.filter((tool) => tool.toolCallId !== change.toolCallId);
  if (change.type === 'started') {
    operation.runningTools = [...others, { toolCallId: change.toolCallId, toolName: change.toolName, args: change.args }];
  } else if (change.type === 'tool_execution_end') {
    operation.runningTools = others;
  } else {
    const block = (change.partialResult as { content?: readonly { type?: string; text?: string }[] } | undefined)?.content?.[0];
    const note = block?.type === 'text' ? block.text : undefined;
    if (!note) return false;
    operation.runningTools = operation.runningTools.map((tool) => (tool.toolCallId === change.toolCallId ? { ...tool, note } : tool));
  }
  return true;
}

export function continuationTurnId(getEntry: LaneSession['getEntry'], fromTipId: string | null): string | null {
  const seen = new Set<string>();
  let id = fromTipId;
  while (id && !seen.has(id)) {
    seen.add(id);
    const entry = getEntry(id);
    if (!entry) break;
    if (entry.type === 'message' && (entry.message.role === 'user' || isLaneInputMessage(entry.message))) return entry.id;
    id = entry.parentId;
  }
  return fromTipId;
}

export function toolCallArgsInTranscript(entries: ReturnType<LaneSession['activeTranscript']>, toolCallId: string): unknown {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (!entry || entry.type !== 'message' || entry.message.role !== 'assistant') continue;
    for (const block of entry.message.content) {
      if (block.type === 'toolCall' && block.id === toolCallId) return block.arguments;
    }
  }
  return undefined;
}

export function interruptedToolCalls(snapshot: LaneSnapshot): {
  ids: string[];
  assistantMessage?: AssistantMessage;
  unpairedCalls: Array<Extract<AssistantMessage['content'][number], { type: 'toolCall' }>>;
} {
  const paired = new Set<string>();
  let lastAssistant: AssistantMessage | undefined;
  const allCalled = new Set<string>();
  for (const entry of snapshot.transcript) {
    if (entry.type !== 'message') continue;
    const message = entry.message;
    if (message.role === 'assistant') {
      if (message.stopReason !== 'aborted' && message.stopReason !== 'error') {
        lastAssistant = message;
        for (const part of message.content) {
          if (part.type === 'toolCall') allCalled.add(part.id);
        }
      } else {
        lastAssistant = undefined;
      }
      continue;
    }
    if (message.role === 'toolResult') {
      allCalled.delete(message.toolCallId);
      paired.add(message.toolCallId);
    }
  }
  const unpairedCalls = lastAssistant
    ? lastAssistant.content.filter(
        (part): part is Extract<AssistantMessage['content'][number], { type: 'toolCall' }> =>
          part.type === 'toolCall' && !paired.has(part.id),
      )
    : [];
  return { ids: [...allCalled], assistantMessage: lastAssistant, unpairedCalls };
}

export function renderLaneAuthoritySection(
  gate: ReturnType<typeof createLaneApprovalGate> | undefined,
  currentTools: readonly AgentTool<object, unknown>[],
  options: OpenLaneOptions,
): string {
  if (!gate) return '';
  return currentTools
    .filter((tool) => options.tools.some((spec) => spec.name === tool.name))
    .flatMap((tool) => {
      const operation = (tool.parameters as unknown as { properties?: Record<string, { enum?: unknown[] }> }).properties?.operation;
      const operations = operation?.enum?.filter((value): value is string => typeof value === 'string') ?? [undefined];
      return operations.map((value) => {
        let description: string;
        try {
          description = gate.describe({
            toolCallId: '',
            toolName: tool.name,
            args: value ? { operation: value } : {},
          });
        } catch {
          description = 'denied by policy';
        }
        return `- ${tool.name}${value ? `.${value}` : ''}: ${description}`;
      });
    })
    .join('\n');
}

function safeFailureText(toolName: string, candidate: ReturnType<typeof laneFailureOfThrown>, stop?: string) {
  const rendered = renderLaneToolFailure(candidate, stop);
  if (!hasCredentialBearingDiagnostic(rendered)) return { safe: candidate, text: rendered };
  const fallback = laneFailureOfThrown(toolName, undefined);
  return { safe: fallback, text: renderLaneToolFailure(fallback, stop) };
}

export function settleLaneToolResult(input: {
  toolCall: { id: string; name: string };
  args: unknown;
  result: { content: ReadonlyArray<{ type: string; text?: string }>; details?: unknown };
  isError: boolean;
  options: Pick<OpenLaneOptions, 'toolLifecycle'>;
  gate: ReturnType<typeof createLaneApprovalGate> | undefined;
  directlyApplied: Set<string>;
  toolInput: Pick<ReturnType<typeof createLaneToolInputBoundary>, 'settle'>;
}) {
  const { toolCall, args, result, isError, options, gate, directlyApplied, toolInput } = input;
  options.toolLifecycle?.settled({
    toolCallId: toolCall.id,
    toolName: toolCall.name,
    args,
  });
  gate?.forget(toolCall.id);
  const appliedDirectly = directlyApplied.delete(toolCall.id);
  const text = result.content.map((part) => (part.type === 'text' ? (part.text ?? '') : '')).join('');
  const recorded = isError ? takePendingToolFailure(toolCall.id) : undefined;
  // Native pi tools can throw before a Nomi descriptor has created a failure receipt.
  const decision = isError ? recorded ?? laneFailureOfThrown(toolCall.name, undefined) : undefined;
  const failure = decision && laneToolPublicFailure(decision);
  const { consecutive, stop } = toolInput.settle(toolCall.name, isError, failure, args, toolCall.id);
  if (decision && failure) {
    // Native stderr is data, even when it contains a line starting with "Next:".
    const unsafeText = hasCredentialBearingDiagnostic(text);
    const diagnostic = !recorded && !unsafeText ? redactKernel(text) : undefined;
    const keepRecorded = Boolean(recorded && !stop && !unsafeText);
    let body = text;
    let outFailure = failure;
    if (!keepRecorded) {
      if (diagnostic !== undefined) body = diagnostic;
      else {
        const chosen = safeFailureText(toolCall.name, recorded && unsafeText ? recorded : decision, stop);
        outFailure = laneToolPublicFailure(chosen.safe);
        body = chosen.text;
      }
    }
    logWarn('agent', 'lane-tool-failed', { tool: toolCall.name, firstLine: body.split('\n', 1)[0]!.slice(0, 200), consecutive });
    const details = { failure: outFailure };
    if (keepRecorded) return { details };
    const contentText = diagnostic !== undefined && stop && !body.endsWith(stop) ? `${body}\n\n${stop}` : body;
    return { details, content: [{ type: 'text' as const, text: contentText }] };
  }
  if (appliedDirectly && !isError) {
    const undoNote = '\n[Applied directly; user can undo with Cmd+Z / Ctrl+Z.]';
    return {
      content: [{ type: 'text' as const, text: `${text}${undoNote}${stop ? `\n\n${stop}` : ''}` }],
    };
  }
}

export async function omitFailedAssistantAttempt(
  session: LaneSession,
  entryIdByMessage: WeakMap<object, string>,
  failed: AssistantMessage,
): Promise<void> {
  const assistantEntryId = entryIdByMessage.get(failed as object)
    ?? [...session.branchEntries()].reverse().find(
      (e) => e.type === 'message' && e.message === failed,
    )?.id;
  if (!assistantEntryId) return;
  const toolCallIds = new Set(
    failed.content.flatMap((block) => (block.type === 'toolCall' ? [block.id] : [])),
  );
  await session.appendContextEdit(assistantEntryId, null);
  if (toolCallIds.size > 0) {
    const branch = session.branchEntries();
    const startIdx = branch.findIndex((e) => e.id === assistantEntryId);
    if (startIdx >= 0) {
      for (const entry of branch.slice(startIdx + 1)) {
        if (entry.type !== 'message') continue;
        if (entry.message.role === 'assistant') break;
        if (entry.message.role === 'toolResult' && toolCallIds.has(entry.message.toolCallId)) {
          await session.appendContextEdit(entry.id, null);
        }
      }
    }
  }
}

export async function replayInterruptedToolCalls(input: {
  laneName: string;
  session: LaneSession;
  history: Awaited<ReturnType<typeof openLaneHistoryPage>>;
  interrupted: ReturnType<typeof interruptedToolCalls>;
  executableTools: () => ReturnType<typeof checkedExecutableTools>;
  toolInput: Pick<ReturnType<typeof createLaneToolInputBoundary>, 'settle' | 'finishBatch'>;
  cancelRestored?: ReturnType<typeof createLaneApprovalGate>['cancelRestored'];
  runBeforeToolHook: (toolCallId: string, toolName: string, args: unknown, signal?: AbortSignal) => Promise<{ block: true; reason?: string } | undefined>;
  flushDeferredNotes: () => Promise<void>;
  publish: () => void;
  driveOperation: (promptEntryIds: string[], fromTipId: string | null) => Promise<void>;
  signal: AbortSignal;
}): Promise<void> {
  const { laneName, session, history, interrupted, executableTools, toolInput, runBeforeToolHook, flushDeferredNotes, publish, driveOperation, signal } = input;
  const fromTipId = session.getTipId();
  async function replay() {
    for (const call of interrupted.unpairedCalls) {
      if (signal.aborted) break;
      const tool = executableTools().find((t) => t.name === call.name);
      const replayable = tool?.executionPolicy.kind === 'pure_read' && tool.executionPolicy.replay === 'safe' && tool.replay === 'safe';
      const blocked = replayable ? await runBeforeToolHook(call.id, call.name, call.arguments, signal) : undefined;
      let content: Extract<AgentMessage, { role: 'toolResult' }>['content'];
      let details: unknown = {};
      let isError: boolean;
      if (signal.aborted) {
        isError = true;
        content = [{ type: 'text', text: 'Tool execution was cancelled before completion. Next: Wait for the user to continue.' }];
      } else if (blocked?.block) {
        isError = true;
        content = [{ type: 'text', text: blocked.reason || 'Tool execution was cancelled before completion. Next: Wait for the user to continue.' }];
      } else if (replayable) {
        try {
          const res = await tool.execute(call.id, call.arguments, signal);
          content = res.content;
          details = res.details;
          isError = res.isError === true;
          if (isError) {
            let rawDetails = '';
            try { rawDetails = details === undefined ? '' : JSON.stringify(details) ?? ''; } catch { rawDetails = ''; }
            const joined = content.map((p) => (p.type === 'text' ? (p.text ?? '') : '')).join('');
            if (hasCredentialBearingDiagnostic(joined + '\n' + rawDetails)) {
              const fb = laneFailureOfThrown(call.name, undefined);
              details = { failure: laneToolPublicFailure(fb) };
              content = [{ type: 'text', text: renderLaneToolFailure(fb) }];
            }
          }
        } catch (err) {
          isError = true;
          const recorded = takeLaneToolFailure(call.id);
          const candidate = laneFailureOfThrown(call.name, err, { args: call.arguments });
          const { safe, text } = safeFailureText(call.name, candidate);
          details = { failure: safe === candidate && recorded ? recorded : laneToolPublicFailure(safe) };
          content = [{ type: 'text', text }];
        }
        // Blocked reads were settled by preflight. Only executed reads bypass pi's afterToolCall.
        const failure = isError ? laneToolFailureOf(details) : undefined;
        const { stop } = toolInput.settle(call.name, isError, failure, call.arguments, call.id);
        if (stop) content = [...content, { type: 'text', text: stop }];
      } else {
        isError = true;
        const reason =
          `Nomi restarted before "${call.name}" finished recording a result, so automatic replay was cancelled. `
          + 'Do not automatically re-run or re-submit this action. '
          + (tool?.executionPolicy.kind === 'paid_or_external'
            ? 'If a generation or external task may already have been submitted, check its status first before proposing anything new. '
            : 'Check the current state if needed. ')
          + 'Tell the user which step was interrupted and ask how they want to proceed before taking another action.';
        if (tool) input.cancelRestored?.(call.id, call.name, reason);
        content = [{ type: 'text', text: reason }];
      }
      const toolResultMsg: AgentMessage = {
        role: 'toolResult',
        toolCallId: call.id,
        toolName: call.name,
        content,
        details: details as JsonValue,
        isError,
        timestamp: Date.now(),
      };
      const id = await session.appendMessage(toolResultMsg);
      if (call.name === 'preview_timeline' && !isError) await recordSupersededReadEdits(session, [], id);
      const persisted = session.getEntry(id);
      if (persisted) history.append(persisted);
    }
  }
  try {
    // Close unexecuted slots even if replay was interrupted. The next drive owns a new batch.
    await replay().finally(toolInput.finishBatch);
    await flushDeferredNotes();
    publish();
    if (!signal.aborted) {
      await driveOperation([], fromTipId);
    }
  } catch (error: unknown) {
    logWarn('agent', 'lane-resume-failed', { lane: laneName }, hasCredentialBearingDiagnostic(error instanceof Error ? error.message : String(error ?? '')) ? new Error('<redacted>') : error);
  }
}
