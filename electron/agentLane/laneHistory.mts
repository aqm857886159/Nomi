import { openLaneHistoryPage } from './laneHistoryPage.mjs';
import { registerLiveLaneTrace } from './laneTraceRecorder.mjs';
import { writeLaneTrace } from './laneTrace.mjs';
import type { OpenLaneOptions } from './laneRuntimePort.js';
import { findLaneReceiptAuthority } from './laneReceiptAuthority.mjs';
// Opening saved conversation history does not require a configured model or credentials.
// Reads use pi's SessionManager v3; execution still has exactly one owner, openLane.
import type { LaneSnapshot } from '../shared/agentLane/laneSnapshotTypes.js';
import { laneTidyAtOf, type LaneHandle, type LaneThinkingLevel } from '../shared/agentLane/laneContracts.js';
import type { NomiModelConfig } from '../shared/agentLane/laneModelConfig.js';
import { projectLaneSnapshot } from '../shared/agentLane/laneProjection.js';
import { getSupportedThinkingLevels, isContextOverflow, isRetryableAssistantError } from '@earendil-works/pi-ai';
import { createLaneContextMeter } from './laneContextMeter.mjs';
import { createNomiModelDescriptor, pricingBasisOf } from './laneModelProvider.mjs';
import { laneThinkingLevel, savedThinkingLevel } from './laneThinkingStart.mjs';
import { openEmptyPreview, openLaneSession } from './laneSession.mjs';

export async function openLaneHistory(
  options: Pick<OpenLaneOptions, 'projectDir' | 'laneName' | 'createSessionId' | 'attachments' | 'tidyAt'> & {
    modelPreview?: NomiModelConfig;
    persistSession?: boolean;
    damagedSessionId?: string;
  },
): Promise<LaneHandle> {
  const laneName = options.laneName ?? 'main';
  const readError = options.damagedSessionId ? 'agent_lane_conversation_damaged' as const : undefined;
  const opened = options.damagedSessionId
    ? await openEmptyPreview(laneName, options.damagedSessionId)
    : await openLaneSession({ ...options, readOnly: !options.persistSession });
  let unregisterTrace: (() => void) | undefined;
  try {
    const history = await openLaneHistoryPage(opened.session);
    // Runtime usage is separate from paged historical rows.
    const transcript = opened.session.activeTranscript();
    const stats = opened.session.getStats();
    let currentPreview = options.modelPreview;
    let requestedLevel: LaneThinkingLevel | undefined = savedThinkingLevel(opened.session);
    const descriptorOf = (preview: NomiModelConfig | undefined) => (preview ? createNomiModelDescriptor(preview) : undefined);
    const overflowed = (message: Parameters<typeof isContextOverflow>[0]) => isContextOverflow(message, currentPreview?.contextWindow);
    const meter = createLaneContextMeter({
      session: opened.session,
      config: () => currentPreview,
      model: () => descriptorOf(currentPreview),
      tidyAt: () => laneTidyAtOf(options.tidyAt?.()),
      isContextOverflow: overflowed,
    });
    const resolveFacts = () => {
      const descriptor = descriptorOf(currentPreview);
      const supported = descriptor
        ? (getSupportedThinkingLevels(descriptor) as readonly LaneThinkingLevel[])
        : (['off'] as const);
      const effectiveLevel = descriptor
        ? laneThinkingLevel(descriptor, requestedLevel)
        : 'off';
      return {
        effectiveLevel,
        modelFacts: {
          pricing: currentPreview ? pricingBasisOf(currentPreview) : ('unpriced' as const),
          supportedThinkingLevels: supported,
          isTransientError: isRetryableAssistantError,
          isContextOverflow: overflowed,
          context: meter.usage(),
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
      ...projectLaneSnapshot(snapshot, modelFacts, undefined, history.entries(), history.previousInputId(), options.attachments),
      history: history.state(),
      ...(readError ? { readError } : {}),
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
    if (opened.session.metadata.path) {
      unregisterTrace = registerLiveLaneTrace(opened.session.metadata.path, () => writeLaneTrace(opened.session));
    }
    return {
      laneName,
      sessionId: opened.sessionId,
      previewModel: (nextPreview) => {
        currentPreview = nextPreview;
        publish();
      },
      chosenThinkingLevel: () => requestedLevel,
      refreshTidyAt: publish,
      receiptAuthority: (proposalId) => findLaneReceiptAuthority(snapshot, proposalId),
      projection: () => projection,
      subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
      execute: async (command) => {
        if (command.kind === 'abort') return {};
        if (readError) throw new Error(readError);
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
