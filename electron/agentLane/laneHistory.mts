import { openLaneHistoryPage } from './laneHistoryPage.mjs';
import { logError } from '../logging/logger.js';
import { registerLiveLaneTrace } from './laneTraceRecorder.mjs';
import { writeLaneTrace } from './laneTrace.mjs';
import type { OpenLaneOptions } from './laneRuntimePort.js';
import { findLaneReceiptAuthority } from './laneReceiptAuthority.mjs';
// Opening saved conversation history does not require a configured model or credentials.
// Reads use pi's SessionManager v3; execution still has exactly one owner, openLane.
import type { LaneSnapshot } from '../shared/agentLane/laneSnapshotTypes.js';
import type { LaneHandle, LaneThinkingLevel } from '../shared/agentLane/laneContracts.js';
import type { NomiModelConfig } from '../shared/agentLane/laneModelConfig.js';
import { projectLaneSnapshot } from '../shared/agentLane/laneProjection.js';
import { clampThinkingLevel, getSupportedThinkingLevels, isContextOverflow, isRetryableAssistantError } from '@earendil-works/pi-ai';
import { createNomiModelDescriptor } from './laneModelProvider.mjs';
import { openLaneSession } from './laneSession.mjs';

export async function openLaneHistory(
  options: Pick<OpenLaneOptions, 'projectDir' | 'laneName' | 'tasks' | 'attachments'> & { modelPreview?: NomiModelConfig },
): Promise<LaneHandle> {
  const opened = await openLaneSession({ ...options, readOnly: true });
  const laneName = options.laneName ?? 'main';
  let unregisterTrace: (() => void) | undefined;
  try {
    await writeLaneTrace(opened.session).catch(() => {
      logError('agent', 'derived-view-write-failed', new Error('Agent trace could not be written'));
    });
    const history = await openLaneHistoryPage(opened.session);
    // Runtime usage is separate from paged historical rows.
    const transcript = opened.session.activeTranscript();
    const stats = opened.session.getStats();
    const savedLevel = (opened.session.buildSessionContext().thinkingLevel || 'off') as LaneThinkingLevel;
    let currentPreview = options.modelPreview;
    let requestedLevel: LaneThinkingLevel = savedLevel;
    const resolveFacts = () => {
      const descriptor = currentPreview ? createNomiModelDescriptor(currentPreview) : undefined;
      const supported = descriptor
        ? (getSupportedThinkingLevels(descriptor) as readonly LaneThinkingLevel[])
        : (['off'] as const);
      const effectiveLevel = descriptor
        ? (clampThinkingLevel(descriptor, requestedLevel as Parameters<typeof clampThinkingLevel>[1]) as LaneThinkingLevel)
        : 'off';
      return {
        effectiveLevel,
        modelFacts: {
          pricing: 'unpriced' as const,
          supportedThinkingLevels: supported,
          isTransientError: isRetryableAssistantError,
          isContextOverflow: (message: Parameters<typeof isContextOverflow>[0]) => isContextOverflow(message, currentPreview?.contextWindow),
          ...(currentPreview?.contextWindow === undefined ? {} : { contextWindow: currentPreview.contextWindow }),
        },
      };
    };
    let { effectiveLevel, modelFacts } = resolveFacts();
    let snapshot: LaneSnapshot = {
      lane: laneName,
      transcript,
      tipId: opened.session.getTipId(),
      stats,
      operation: null,
      queues: [],
      faulted: false,
      // Read-only view: model capabilities previewed without network/disk writes; credentials stay in main.
      configuration: {
        model: currentPreview ? { provider: currentPreview.providerId, modelId: currentPreview.modelId } : { provider: '', modelId: '' },
        thinkingLevel: effectiveLevel,
        activeToolNames: [],
      },
    };
    const buildProjection = () => ({
      ...projectLaneSnapshot(snapshot, modelFacts, undefined, options.tasks, history.entries(), history.previousInputId(), options.attachments),
      history: history.state(),
    });
    let projection = buildProjection();
    const listeners = new Set<(next: typeof projection) => void>();
    const publish = () => {
      const resolved = resolveFacts();
      effectiveLevel = resolved.effectiveLevel;
      modelFacts = resolved.modelFacts;
      snapshot = {
        ...snapshot,
        configuration: {
          model: currentPreview ? { provider: currentPreview.providerId, modelId: currentPreview.modelId } : { provider: '', modelId: '' },
          thinkingLevel: effectiveLevel,
          activeToolNames: [],
        },
      };
      projection = buildProjection();
      for (const listener of listeners) listener(projection);
    };
    const unavailable = () => { throw new Error('Model is not configured'); };
    let closing: Promise<void> | undefined;
    unregisterTrace = registerLiveLaneTrace(opened.session.metadata.path, () => writeLaneTrace(opened.session));
    return {
      laneName,
      sessionId: opened.sessionId,
      previewModel: (nextPreview) => {
        currentPreview = nextPreview;
        publish();
      },
      receiptAuthority: (proposalId) => findLaneReceiptAuthority(snapshot, proposalId),
      projection: () => projection,
      subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
      execute: async (command) => {
        if (command.kind === 'abort') return {};
        if (command.kind === 'history-older') {
          await history.older(command.before);
          publish();
          return {};
        }
        if (command.kind === 'thinking-level') {
          if (!modelFacts.supportedThinkingLevels.includes(command.level)) {
            throw new Error('agent_lane_invalid_command');
          }
          requestedLevel = command.level;
          publish();
          return {};
        }
        return unavailable();
      },
      appendTaskNote: async () => unavailable(),
      refreshTasks: () => {
        publish();
      },
      close: () => closing ??= (async () => {
        unregisterTrace?.();
        listeners.clear();
        await opened.release();
      })(),
    };
  } catch (error) {
    unregisterTrace?.();
    await opened.release();
    throw error;
  }
}
