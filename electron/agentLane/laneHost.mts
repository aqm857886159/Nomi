// Agent lane · 主进程宿主生命周期与命令装配（一轮话怎么跑见 `laneHostDrive.mts`）
import { randomUUID } from 'node:crypto';
import type { AgentMessage } from '@earendil-works/pi-agent-core';
import {
  createModels,
  getSupportedThinkingLevels,
  isContextOverflow,
  isRetryableAssistantError,
  type JsonValue,
} from '@earendil-works/pi-ai';
import { awaitWithAbortSignal, createLaneInputAdmission } from './laneInputAdmission.mjs';
import { laneThinkingLevel, noteThinkingChoice, savedThinkingLevel } from './laneThinkingStart.mjs';
import { originalLaneEntry, precedingLaneInput, resolveLaneReplay } from './laneOriginalInput.mjs';
import { prepareCanvasQuestion } from './laneCanvasQuestion.js';
import { CANVAS_READ_CAPABILITY } from '../shared/agentCapabilities/canvasRead.js';
import { withRestoredTemplate } from './laneInputIntent.mjs';
import { openLaneHistoryPage } from './laneHistoryPage.mjs';
import { attachLaneTrace, createLaneTraceBridge } from './laneTraceRecorder.mjs';
import type { LaneInputMessage } from '../shared/agentLane/laneDesktopContracts.js';
import { LANE_CODING_TOOL_NAMES } from './laneCodingTools.mjs';
import { LANE_LEGACY_NOTE, LANE_LEGACY_TOOLS_NOTE, laneLegacyFacts } from '../shared/agentLane/laneLegacyNote.js';
import { findLaneReceiptAuthority } from './laneReceiptAuthority.mjs';
import { createLaneRepeatedFailureTracker } from './laneRepeatedFailure.mjs';
import { createLaneTurnBudget } from './laneTurnBudget.mjs';
import { createLaneToolInputBoundary } from './laneToolInputBoundary.mjs';
import { ASK_USER_VERB_NAME } from '../shared/agentCapabilities/askUser.js';
import { createLaneContextMeter } from './laneContextMeter.mjs';
import { formatLaneModelIndex, withResolvedLaneAvailableModels } from './laneModelContext.js';
import { draftInputFromMessage, isLaneInputMessage, laneInputMessage } from '../shared/agentLane/laneInputMessage.js';
import { createNomiProvider } from './laneModelProvider.mjs';
import { LANE_STREAM_WATCHDOG } from './laneProviderGuard.mjs';
import type {
  LaneOperationSnapshot,
  LaneQueueItem,
  LaneSnapshot,
} from '../shared/agentLane/laneSnapshotTypes.js';
import {
  LANE_APPROVAL_NOTE_TYPE,
  LANE_UI_NOTE_PREFIX,
  laneTidyAtOf,
  laneNoteEntersModelContext,
  type LaneCommand,
  type LaneCommandOutcome,
  type LaneHandle,
  type LaneProjection,
  type LaneSkillIndexEntry,
  type LaneThinkingLevel,
} from '../shared/agentLane/laneContracts.js';
import { createLaneApprovalGate } from './laneApprovalGate.js';
import type { OpenLane, OpenLaneOptions } from './laneRuntimePort.js';
import { composeLaneSystemPrompt } from './lanePromptSections.js';
import { loadPiSkillFormatter, renderLaneSkillSection, laneSkillUnlockReason } from './laneSkillCatalog.mjs';
import { openLaneSession } from './laneSession.mjs';
import { createLaneTools, type LaneExecutableTool } from './laneTools.mjs';
import { projectLaneSnapshot, type LaneModelFacts } from '../shared/agentLane/laneProjection.js';
import { LANE_DEFERRED_TOOL_GROUPS } from './laneToolCatalog.js';
import { laneContinuationText } from './laneContinuation.mjs';
import {
  createLaneHostDrive,
  interruptedToolCalls,
} from './laneHostDrive.mjs';

type LaneNativeDesktop = Awaited<ReturnType<typeof import('./laneNativeDesktop.mjs').openLaneNativeDesktop>>;
const loadLaneNativeDesktop = () => import('./laneNativeDesktop.mjs');

export const LANE_RETRY_POLICY = Object.freeze({ enabled: true, maxRetries: 3, baseDelayMs: 1_000 } as const);
export const LANE_MAX_MODEL_REQUESTS: number | undefined = undefined;

const ACTIVE_TOOLS_NOTE = 'nomi.ui.active-tools';

function assertUiOnlyNotes(...noteTypes: readonly string[]): void {
  for (const noteType of noteTypes) {
    if (!noteType.startsWith(LANE_UI_NOTE_PREFIX) || laneNoteEntersModelContext(noteType)) {
      throw new Error(`${noteType} is not a UI-only lane note; it needs a real projector, not () => undefined`);
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export const openLane: OpenLane = async (options: OpenLaneOptions): Promise<LaneHandle> => {
  assertUiOnlyNotes(LANE_APPROVAL_NOTE_TYPE, ACTIVE_TOOLS_NOTE);
  const inputs = createLaneInputAdmission();
  const laneName = options.laneName ?? 'main';
  const { session, sessionId, release } = await openLaneSession({ ...options, laneName });
  let native: LaneNativeDesktop | undefined;
  try {
    return await assemble();
  } catch (cause) {
    try { await native?.close(); }
    finally {
      await session.close().catch(() => undefined);
      await release();
    }
    throw cause;
  }

  async function assemble(): Promise<LaneHandle> {
    const { provider, model, credentials, pricingBasis } = await createNomiProvider(options.model, options.fetch, {
      firstTokenMs: options.watchdog?.firstTokenMs ?? LANE_STREAM_WATCHDOG.firstTokenMs,
      idleMs: options.watchdog?.idleMs ?? LANE_STREAM_WATCHDOG.idleMs,
    });

    if (options.native) {
      native = await (await loadLaneNativeDesktop()).openLaneNativeDesktop({
        projectDir: options.projectDir,
        ...options.native,
        includeExamples: !model.reasoning,
        deferredGroups: LANE_DEFERRED_TOOL_GROUPS.map((group) => ({
          ...group,
          toolNames: group.toolNames.filter((name) => options.tools.some((tool) => tool.name === name)),
        })).filter((group) => group.toolNames.length > 0),
        availableModels: () => {
          const explicit = snapshot.transcript.flatMap((entry) =>
            entry.type === 'message' && isLaneInputMessage(entry.message)
              ? [entry.message.details.availableModels]
              : []).at(-1);
          return explicit ?? options.availableModels?.() ?? [];
        },
        modelAvailability: options.modelAvailability,
      });
    }

    const failures = createLaneRepeatedFailureTracker();
    const turn = createLaneTurnBudget(failures, options.limits?.maxModelRequests ?? LANE_MAX_MODEL_REQUESTS);
    const traceBridge = createLaneTraceBridge(options, pricingBasis, turn);
    const toolInput = createLaneToolInputBoundary({
      specs: options.tools,
      onFailure: traceBridge.onFailure,
      turn,
    });

    const overflowed = (message: Parameters<typeof isContextOverflow>[0]) => isContextOverflow(message, options.model.contextWindow);
    const modelFacts: LaneModelFacts = {
      pricing: pricingBasis,
      supportedThinkingLevels: getSupportedThinkingLevels(model) as readonly LaneThinkingLevel[],
      toolInputFailure: toolInput.failureOf,
      isTransientError: isRetryableAssistantError,
      isContextOverflow: overflowed,
    };
    const meter = createLaneContextMeter({
      session,
      config: () => options.model,
      model: () => model,
      tidyAt: () => laneTidyAtOf(options.tidyAt?.()),
      isContextOverflow: overflowed,
    });

    const models = createModels({ credentials });
    models.setProvider(provider);

    const gateRef: { current: ReturnType<typeof createLaneApprovalGate> | undefined } = { current: undefined };
    const tools: LaneExecutableTool[] = toolInput.wrap([
      ...createLaneTools(
        options.tools,
        (toolCallId) => gateRef.current?.decisionFor(toolCallId),
        (toolCallId) => gateRef.current?.answerFor(toolCallId),
        { includeExamples: !model.reasoning },
      ),
      ...(native?.tools ?? []),
    ]);
    const registeredToolNames = new Set(tools.map((tool) => tool.name));
    let activeToolNames: string[] = [...registeredToolNames];

    const sessionCtx = session.buildSessionContext();
    if (sessionCtx.model?.provider !== model.provider || sessionCtx.model?.modelId !== model.id) {
      await session.appendModelChange(model.provider, model.id);
    }
    // 会话里只存用户亲手选的档；没选过就每次按当前模型从默认档夹（不把非推理模型夹出的「关」记成选择）。
    let thinkingLevel = laneThinkingLevel(model, savedThinkingLevel(session));

    const savedActiveToolsEntry = session.findBranchEntries({
      type: 'custom',
      customType: ACTIVE_TOOLS_NOTE,
      order: 'newestFirst',
      limit: 1,
    })[0];
    const restoredActiveTools = savedActiveToolsEntry?.type === 'custom'
      && isRecord(savedActiveToolsEntry.data)
      && Array.isArray(savedActiveToolsEntry.data.names)
      ? savedActiveToolsEntry.data.names.filter((n): n is string => typeof n === 'string' && registeredToolNames.has(n))
      : undefined;
    if (restoredActiveTools && restoredActiveTools.length > 0) {
      activeToolNames = restoredActiveTools;
    }

    const setActiveTools = async (nextNames: readonly string[]): Promise<void> => {
      activeToolNames = nextNames.filter((name) => registeredToolNames.has(name));
      await session.appendCustomEntry(ACTIVE_TOOLS_NOTE, { names: activeToolNames });
    };

    const legacySource = session.findBranchEntries({ type: 'custom', customType: LANE_LEGACY_NOTE, limit: 1 })[0];
    if (
      legacySource?.type === 'custom'
      && laneLegacyFacts(legacySource.data)
      && !session.findBranchEntries({ type: 'custom', customType: LANE_LEGACY_TOOLS_NOTE, limit: 1 }).length
    ) {
      await setActiveTools([...registeredToolNames]);
      await session.appendCustomEntry(LANE_LEGACY_TOOLS_NOTE, { version: 1 });
    }

    if (native) {
      const resident = native.activeToolNames().filter((name) => registeredToolNames.has(name));
      native.bindActiveTools(session);
      const hasLegacyToolsNote = session.findBranchEntries({ type: 'custom', customType: LANE_LEGACY_TOOLS_NOTE, limit: 1 }).length > 0;
      if (
        restoredActiveTools
        && !hasLegacyToolsNote
        && LANE_CODING_TOOL_NAMES.every((name) => restoredActiveTools.includes(name))
      ) {
        await native.unlockCoding();
      }
      if (resident.some((name) => !activeToolNames.includes(name))) {
        await setActiveTools([...resident, ...activeToolNames.filter((name) => !resident.includes(name))]);
      }
    }

    const staticSkills = options.skills ?? [];
    const staticSection = !native && staticSkills.length > 0
      ? renderLaneSkillSection(await loadPiSkillFormatter(), staticSkills)
      : '';
    const currentSkills = (): readonly LaneSkillIndexEntry[] => native?.skillIndex.current().entries ?? staticSkills;
    const composeSystemPrompt = (): string => composeLaneSystemPrompt(
      typeof options.systemPrompt === 'function' ? options.systemPrompt() : options.systemPrompt,
      native?.skillIndex.current().promptSection ?? staticSection,
    );
    const composeClosing = (): string =>
      typeof options.systemPromptClosing === 'function' ? options.systemPromptClosing() : options.systemPromptClosing ?? '';

    let promptRunId: string | undefined;
    let promptForRun = composeSystemPrompt();
    let closingForRun = composeClosing();
    const systemPromptForRun = async (runId: string): Promise<{ prompt: string; closing: string }> => {
      if (runId === promptRunId) return { prompt: promptForRun, closing: closingForRun };
      promptRunId = runId;
      await native?.skillIndex.refresh();
      promptForRun = composeSystemPrompt();
      closingForRun = composeClosing();
      return { prompt: promptForRun, closing: closingForRun };
    };

    const deferredCustomNotes: Array<{ entryId: string; customType: string; data?: JsonValue }> = [];
    let closed = false;
    let drive: ReturnType<typeof createLaneHostDrive> | undefined;

    const buildSnapshot = (): LaneSnapshot => {
      const liveOp = drive?.getLiveOperation();
      const queues: LaneQueueItem[] = [
        ...(drive?.queued() ?? []).map((item) => ({
          entryId: item.entryId,
          kind: item.kind,
          type: 'message' as const,
          message: item.message,
        })),
        ...deferredCustomNotes.map((note) => ({
          entryId: note.entryId,
          kind: 'write' as const,
          type: 'custom' as const,
          customType: note.customType,
          ...(note.data === undefined ? {} : { data: note.data }),
        })),
      ];
      const operation: LaneOperationSnapshot | null = liveOp
        ? {
            id: liveOp.id,
            kind: liveOp.kind,
            startedAt: liveOp.startedAt,
            fromTipId: liveOp.fromTipId,
            status: 'open',
            ...(liveOp.streamingMessage ? { streamingMessage: liveOp.streamingMessage } : {}),
            ...(liveOp.runningTools.length > 0 ? { runningTools: [...liveOp.runningTools] } : {}),
            ...(liveOp.retry ? { retry: liveOp.retry } : {}),
            ...(liveOp.compacting ? { compacting: true } : {}),
          }
        : null;
      return {
        lane: laneName,
        transcript: session.activeTranscript(),
        tipId: session.getTipId(),
        configuration: {
          model: { provider: model.provider, modelId: model.id },
          thinkingLevel,
          activeToolNames: [...activeToolNames],
        },
        stats: session.getStats(),
        operation,
        queues,
        faulted: false,
      };
    };

    let snapshot: LaneSnapshot = buildSnapshot();
    const interrupted = interruptedToolCalls(snapshot);
    const history = await openLaneHistoryPage(session, snapshot.tipId);

    const approval = options.approval;
    const gate = approval
      ? createLaneApprovalGate({
          specs: options.tools,
          hasUserInterface: approval.hasUserInterface,
          resolveSubject: (request) => native?.resolveApprovalSubject(request) ?? approval.resolveSubject?.(request),
          spendPolicy: approval.spendPolicy,
          ...(approval.workMode ? { workMode: approval.workMode } : {}),
          restoredToolCallIds: interrupted.ids,
          onChange: () => publish(),
        })
      : undefined;
    gateRef.current = gate;

    const sandboxFacts = native?.sandboxInactive ? { sandboxInactive: native.sandboxInactive.code } : {};
    const currentProjection = (): LaneProjection => {
      const awaitingDecisionToolCallIds = gate?.awaitingDecisionToolCallIds();
      return {
        ...projectLaneSnapshot(
          snapshot,
          { ...modelFacts, context: meter.usage() },
          gate?.pending(),
          history.entries(),
          history.previousInputId(),
          options.attachments,
        ),
        history: history.state(),
        ...sandboxFacts,
        ...(awaitingDecisionToolCallIds?.length ? { awaitingDecisionToolCallIds } : {}),
      };
    };
    let projection = currentProjection();
    const listeners = new Set<(next: LaneProjection) => void>();
    const publish = (tracePublish?: LaneProjection['tracePublish']) => {
      snapshot = buildSnapshot();
      projection = tracePublish ? { ...currentProjection(), tracePublish } : currentProjection();
      for (const listener of listeners) listener(projection);
    };

    const appendCustomDuringOrAfterRun = async (customType: string, data?: JsonValue): Promise<void> => {
      if (drive?.getLiveOperation()) {
        deferredCustomNotes.push({ entryId: randomUUID(), customType, ...(data === undefined ? {} : { data }) });
        publish();
        return;
      }
      const id = await session.appendCustomEntry(customType, data);
      const entry = session.getEntry(id);
      if (entry) history.append(entry);
      publish();
    };

    const flushDeferredNotes = async (): Promise<void> => {
      for (const note of deferredCustomNotes.splice(0)) {
        const id = await session.appendCustomEntry(note.customType, note.data);
        const entry = session.getEntry(id);
        if (entry) history.append(entry);
      }
      for (const note of gate?.drainNotes() ?? []) {
        const id = await session.appendCustomEntry(LANE_APPROVAL_NOTE_TYPE, { ...note });
        const entry = session.getEntry(id);
        if (entry) history.append(entry);
      }
    };

    const trace = attachLaneTrace({
      session,
      runtimeBridge: traceBridge,
      observeVisibility: options.observeVisibility,
      isContextOverflow: modelFacts.isContextOverflow,
    });
    await trace.refresh().catch(() => undefined);

    const lane = drive = createLaneHostDrive({
      laneName,
      session,
      history,
      options,
      model,
      models,
      provider,
      credentials,
      getThinkingLevel: () => thinkingLevel,
      meter,
      retryPolicy: LANE_RETRY_POLICY,
      turn,
      toolInput,
      gate,
      toolAccessDenial: async (toolName) => native?.toolAccessDenial(toolName),
      trace,
      executableTools: () => tools.filter((tool) => activeToolNames.includes(tool.name)),
      registeredToolNames,
      renderModelIndex: (context) => formatLaneModelIndex(
        withResolvedLaneAvailableModels(context, options.availableModels),
        options.modelDefaults?.(),
      ),
      systemPromptForRun,
      appendCustomDuringOrAfterRun,
      flushDeferredNotes,
      publish,
      isClosed: () => closed,
      interrupted,
    });

    async function inputMessage(
      text: string, submission?: ReturnType<NonNullable<OpenLaneOptions['input']>['capture']>,
    ): Promise<AgentMessage> {
      if (!options.input) {
        return { role: 'user', content: text, timestamp: Date.now() };
      }
      const captured = submission ?? structuredClone(options.input.capture());
      if (captured.readSelection !== undefined || 'selectionOnly' in captured) throw new Error('agent_lane_invalid_command');
      const { restoredIntent, ...currentAdmission } = captured;
      if (restoredIntent && (captured.continueFromEntryId || captured.retryFromEntryId)) {
        throw new Error('agent_lane_invalid_command');
      }
      let message: LaneInputMessage;
      if (captured.continueFromEntryId) {
        const stopped = originalLaneEntry(session, captured.continueFromEntryId);
        laneContinuationText(stopped);
        const original = precedingLaneInput(session, stopped.parentId);
        if (!original) throw new Error('agent_lane_input_reference_invalid');
        message = resolveLaneReplay(session, original, captured, text);
      } else if (captured.retryFromEntryId) {
        message = resolveLaneReplay(session, originalLaneEntry(session, captured.retryFromEntryId), captured, text);
      } else {
        const { admissionSurface: _submitted, ...intent } = withRestoredTemplate(currentAdmission, restoredIntent);
        message = laneInputMessage(text, {
          ...intent, ...(captured.target ? { admissionSurface: captured.target.kind } : {}),
        });
      }
      if (message.details.continueFromEntryId) {
        laneContinuationText(originalLaneEntry(session, message.details.continueFromEntryId));
      }
      if (options.input.prepare) message.details = await options.input.prepare(message.details, text);
      return message;
    }

    let closing: Promise<void> | undefined;
    return {
      laneName,
      sessionId,
      isRestartRecovery: lane.isRestartRecovery,
      chosenThinkingLevel: () => savedThinkingLevel(session),
      refreshTidyAt: () => {
        lane.tidyChoiceChanged();
        publish();
      },
      receiptAuthority: (proposalId) => findLaneReceiptAuthority(snapshot, proposalId),
      projection: () => projection,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => { listeners.delete(listener); };
      },
      execute: async (command: LaneCommand, executionOptions): Promise<LaneCommandOutcome> => {
        if (closed) throw new Error('Closed');
        if (command.kind === 'trace-visible-ack') {
          trace.onVisibleAck(command.runId, command.seq);
          return {};
        }
        if (command.kind === 'abort') inputs.cancel();
        const admission = inputs.capture(executionOptions?.admissionSignal);
        if (command.kind === 'history-older') {
          await history.older(command.before);
          publish();
          return {};
        }
        if (command.kind === 'thinking-level') {
          if (!modelFacts.supportedThinkingLevels.includes(command.level)) {
            throw new Error('agent_lane_invalid_command');
          }
          if (thinkingLevel !== command.level) {
            thinkingLevel = command.level;
            await noteThinkingChoice(session, thinkingLevel);
            lane.setThinkingLevel(thinkingLevel);
            publish();
          }
          return {};
        }
        const sending = command.kind === 'prompt' || command.kind === 'steer' || command.kind === 'follow-up';
        const submission = sending && options.input ? structuredClone(options.input.capture()) : undefined;
        if (sending && lane.getLiveOperation()?.canvasQuestion) throw new Error('agent_lane_busy_running');
        if (submission?.readSelection !== undefined) {
          const { readSelection, approvalPolicy, model, thinkingLevel: level, ...extra } = submission;
          const read = options.input?.readCanvasSelection;
          const name = CANVAS_READ_CAPABILITY.aliases.pi;
          const spec = options.tools.find(tool => tool.name === name);
          if (command.kind !== 'prompt' || !read || !spec || !activeToolNames.includes(name)
            || Object.values(extra).some(value => value !== undefined)) throw new Error('agent_lane_invalid_command');
          if (projection.running || gate?.pending() || gate?.holding() || lane.isBusy() || lane.queued().length) {
            throw new Error('agent_lane_busy_running');
          }
          const context = { approvalPolicy, model, thinkingLevel: level };
          const prepared = options.input?.prepare
            ? await awaitWithAbortSignal(Promise.resolve(options.input.prepare(context, command.text)), admission)
            : context;
          if (Object.entries(prepared).some(([key, value]) => value !== undefined && !Object.hasOwn(context, key))) {
            throw new Error('agent_lane_invalid_command');
          }
          const canvasQuestion = await awaitWithAbortSignal(prepareCanvasQuestion(readSelection, read, spec, admission), admission);
          admission.throwIfAborted();
          if (closed) throw new Error('Closed');
          const message = laneInputMessage(command.text, prepared);
          message.details.selectionOnly = true;
          await lane.say({ message, submittedAt: command.submittedAt, canvasQuestion }, executionOptions?.onAccepted);
          await trace.flush();
          return {};
        }
        if (command.kind === 'prompt' && !projection.running && !gate?.pending() && !lane.isBusy()) {
          const message = await awaitWithAbortSignal(inputMessage(command.text, submission), admission);
          await awaitWithAbortSignal(Promise.resolve(native?.skillIndex.refresh()), admission);
          const unlock = isLaneInputMessage(message)
            ? laneSkillUnlockReason(currentSkills(), [message.details.skillKey ?? ''])
            : null;
          if (native && unlock) {
            await native.unlockCoding(admission);
            admission.throwIfAborted();
          }
          admission.throwIfAborted();
          await lane.say({ message, submittedAt: command.submittedAt }, executionOptions?.onAccepted);
          await trace.flush();
          return {};
        }
        if (command.kind === 'steer' || command.kind === 'follow-up' || command.kind === 'prompt') {
          const question = gate?.pending();
          if (
            gate
            && question?.toolName === ASK_USER_VERB_NAME
            && command.text.trim()
            && gate.answer(question.toolCallId, 'answer', command.text)
          ) {
            failures.reset();
            executionOptions?.onAccepted?.();
            return {};
          }
          const held = gate?.holding();
          if (
            gate
            && held
            && command.text.trim()
            && gate.settleHold(held.toolCallId, { kind: 'redirected', text: command.text.trim() })
          ) {
            failures.reset();
            executionOptions?.onAccepted?.();
            return {};
          }
          const steering = command.kind !== 'follow-up' || Boolean(gate?.pending());
          const message = await awaitWithAbortSignal(inputMessage(command.text, submission), admission);
          admission.throwIfAborted();
          if (closed) throw new Error('Closed');
          const entryId = lane.enqueue(steering ? 'steer' : 'followUp', { message, submittedAt: command.submittedAt });
          if (steering) {
            while (gate?.pending()) {
              gate.answer(
                gate.pending()!.toolCallId,
                'deny',
                'The user interrupted this unapproved action. It did not run; follow the new user message.',
              );
            }
          }
          lane.runQueued();
          executionOptions?.onAccepted?.();
          return { queuedEntryId: entryId };
        }
        if (command.kind === 'cancel-queued') {
          const result = lane.cancelQueued(command.entryId);
          return typeof result === 'string'
            ? { cancelQueued: result }
            : { cancelQueued: 'cancelled', restoredInput: [draftInputFromMessage(result.message)] };
        }
        if (command.kind === 'lane-select' || command.kind === 'lane-create' || command.kind === 'lane-delete') {
          throw new Error(`A single agent lane cannot handle ${command.kind}; that command belongs to the workspace`);
        }
        if (command.kind === 'approval') {
          if (!gate) throw new Error('agent_lane_approval_missing');
          if (!gate.answer(command.toolCallId, command.action, command.reason)) {
            throw new Error('agent_lane_approval_missing');
          }
          return {};
        }
        if (command.kind === 'compact') {
          await lane.tidy(command.remember);
          return {};
        }
        if (command.kind === 'edit-summary') {
          await lane.editSummary(command.entryId, command.text);
          return {};
        }
        // abort
        const unsaid = await lane.stop('stopped');
        publish();
        await trace.refresh().catch(() => undefined);
        const restoredInput = unsaid.map((item) => draftInputFromMessage(item.message));
        return restoredInput.length > 0 ? { restoredInput } : {};
      },
      close: () => closing ??= (async () => {
        closed = true;
        inputs.cancel();
        try {
          if (gate?.pending() || lane.isBusy()) await lane.stop('window-closed');
        } finally {
          lane.dispose();
          listeners.clear();
          try {
            try {
              await trace.close();
            } finally {
              await session.close();
            }
          } finally {
            try { await native?.close(); }
            finally { await release(); }
          }
        }
      })(),
    };
  }
};
