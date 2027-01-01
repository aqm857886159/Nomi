import { awaitWithAbortSignal, createLaneInputAdmission } from './laneInputAdmission.mjs';
import { laneSwitchStillCurrent } from '../shared/agentLane/laneConversation.js';
// Agent lane · 一个项目的多条对话（方案 §2.2 G2「多线程 = 多 lane」）
//
// 一条对话 = 一条 pi `SessionManager` v3 会话，住在 `<project>/.nomi/agent-sessions/--nomi-lane-<名字>--/` 下。
//   · 列表 = `listLaneSessions`（只读每个文件的表头和他说的第一句话，不读整份转录）
//   · 新建 = `openLaneSession`（`SessionManager.create`）
//   · 删除 = `deleteLaneSession`
// 项目只另存当前选择的 laneName/sessionId 指针；恢复时必须重新对上盘上的真实会话列表。
import type {
  LaneCommand, LaneCommandOutcome, LaneConversationRef, LaneHandle, LaneMetric, LaneProjection, LaneQueuedMessage, LaneSummary, LaneWorkspaceHandle, LaneWorkspaceProjection,
} from '../shared/agentLane/laneContracts.js';
import type { LaneUnsentLoad } from '../shared/agentLane/laneUnsentContracts.js';
import { conversationTitle } from '../shared/agentLane/laneInputMessage.js';
import { openLaneHistory } from './laneHistory.mjs';
import { openLaneUnsentStore } from './laneUnsentStore.js';
import { deleteLaneSession, listLaneSessions, openLaneSession, otherChatCosts } from './laneSession.mjs';
import { addChatCosts, incomplete } from './laneChatCosts.mjs';
import { logWarn } from '../logging/logger.js';
import type { OpenLaneOptions } from './laneRuntimePort.js';
import type { PendingSpendRead } from '../shared/contracts/pendingSpendConfirm.js';
import { readLaneWorkspaceSelection, writeLaneWorkspaceSelection } from './laneWorkspaceSelection.js';

/** 打开一个项目的对话工作区。冷开只读路径零落盘；首次激活模型或显式新建/切换对话时才落盘。 */
export type LaneWorkspaceOptions = Omit<OpenLaneOptions, 'sessionId' | 'model'> & {
  model?: OpenLaneOptions['model'];
  /** 冷开项目时只读预览模型推理档位（零落盘、不要求凭据先解密）。 */
  modelPreview?: OpenLaneOptions['model'];
  /** 显式新建对话（尚未配置模型）时落盘该空会话。 */
  persistSession?: boolean;
  /** 项目级的待决出价（付费卡）。工作区每次发布时现读一次，摊进投影；它不属于任何一条 lane。 */
  spend?: () => PendingSpendRead;
};

/** 换 lane 时怎么造那条 lane 的宿主。测试用它注入一个假宿主；生产恒 `openLane`。 */
export type LaneOpener = (options: LaneWorkspaceOptions) => Promise<LaneHandle>;

const DEFAULT_LANE = 'main';

export async function openLaneWorkspace(
  options: LaneWorkspaceOptions,
  openOne: LaneOpener = async (next) => next.model
    ? (await import('./laneHost.mjs')).openLane({ ...next, model: next.model })
    : openLaneHistory(next),
): Promise<LaneWorkspaceHandle> {
  const inputs = createLaneInputAdmission();
  const unsent = openLaneUnsentStore(options.projectDir);
  options = { ...options, onQueue: unsent.saveQueue };
  const listeners = new Set<(projection: LaneWorkspaceProjection) => void>();
  let closed = false;
  let structuralPending = 0;
  let laneChangePending = 0;
  let structure = Promise.resolve();
  let diskLanes: readonly LaneSummary[] = await readLanes();
  let selection = readLaneWorkspaceSelection(options.projectDir);
  const selected = diskLanes.find((lane) => lane.laneName === selection?.laneName && lane.sessionId === selection.sessionId);
  const explicit = options.laneName === undefined ? undefined : diskLanes.find((lane) => lane.laneName === options.laneName);
  if (options.laneName !== undefined && diskLanes.length && !explicit) {
    throw new Error('agent_lane_conversation_missing');
  }
  const initialLane = explicit?.laneName ?? selected?.laneName ?? diskLanes[0]?.laneName ?? options.laneName ?? DEFAULT_LANE;
  const openedAt = Date.now();
  // Preserve the selected identity, never route a pending prompt to a different conversation.
  async function openSelected(next: LaneWorkspaceOptions): Promise<LaneHandle> {
    try {
      return await openOne(next);
    } catch (error) {
      const saved = diskLanes.find((lane) => lane.laneName === next.laneName);
      if (!saved || !(error instanceof Error) || error.message !== 'agent_lane_conversation_damaged') throw error;
      return openLaneHistory({ ...next, damagedSessionId: saved.sessionId });
    }
  }
  let active: LaneHandle = await openSelected({ ...options, laneName: initialLane });
  let ephemeralSummary: LaneSummary | undefined;
  try {
    if (options.model || options.persistSession) rememberSelection();
    diskLanes = await readLanes();
    if (!diskLanes.some((lane) => lane.laneName === active.laneName && lane.sessionId === active.sessionId)) {
      ephemeralSummary = {
        laneName: active.laneName,
        sessionId: active.sessionId,
        createdAt: openedAt,
        updatedAt: openedAt,
      };
    }
  } catch (error) {
    await active.close();
    throw error;
  }
  let lanes: readonly LaneSummary[] = composeLanes();
  let others: LaneMetric = incomplete;
  let costScan: AbortController | undefined;
  // 旧页迟到只会要求再发布。会话快照和其他对话的用量没变时，保留当前对话的对象身份。
  let priced: { source: LaneProjection; others: LaneMetric; value: LaneProjection } | undefined;
  let projection: LaneWorkspaceProjection = projectWorkspace();
  let unsubscribeActive = active.subscribe(() => publish());
  refreshCosts();

  function invalidateCosts(): void {
    costScan?.abort();
    costScan = undefined;
    others = incomplete;
  }

  // 先交出当前对话。只有结构变化才重读其他文件，刷新时从当前宿主取最新回执。
  function refreshCosts(): void {
    if (closed || structuralPending || costScan) return;
    costScan = new AbortController();
    const { signal } = costScan;
    const { projectDir } = options;
    const { laneName, sessionId } = active;
    setImmediate(() => {
      if (signal.aborted) return;
      void otherChatCosts(projectDir, sessionId, laneName, signal).then(cost => {
        if (signal.aborted || closed || active.sessionId !== sessionId || active.laneName !== laneName) return;
        others = cost;
        if (!active.projection().running) publish();
      }).catch(error => logWarn('agent', 'lane-project-cost-refresh-failed', undefined, error));
    });
  }

  function composeLanes(): readonly LaneSummary[] {
    if (!ephemeralSummary || diskLanes.some((lane) => lane.laneName === ephemeralSummary!.laneName)) {
      return diskLanes;
    }
    return [ephemeralSummary, ...diskLanes];
  }

  function rememberSelection(): void {
    if (selection?.laneName === active.laneName && selection.sessionId === active.sessionId) return;
    const next = { laneName: active.laneName, sessionId: active.sessionId };
    writeLaneWorkspaceSelection(options.projectDir, next);
    selection = next;
  }

  function projectWorkspace(): LaneWorkspaceProjection {
    const snapshot = active.projection();
    if (priced?.source !== snapshot || priced.others !== others) {
      const usage = { ...snapshot.usage, projectCost: addChatCosts(others, snapshot.usage.cost) };
      priced = { source: snapshot, others, value: { ...snapshot, usage } };
    }
    return {
      lanes: lanesWithActiveTitle(snapshot),
      active: priced.value,
      ...(options.spend ? { spend: options.spend() } : {}),
    };
  }

  function publish(): void {
    if (closed || structuralPending) return;
    projection = projectWorkspace();
    for (const listener of listeners) listener(projection);
  }

  function publishClosed(): void {
    if (projection.closed) return;
    closed = true;
    invalidateCosts();
    unsubscribeActive();
    const snapshot = active.projection();
    const parts = snapshot.parts.map((part) => {
      if (part.kind === 'tool' && part.toolCall.status === 'in_progress') return { ...part, toolCall: { ...part.toolCall, status: 'pending' as const } };
      if (part.kind === 'assistant-text' && part.streaming) return { ...part, streaming: false, interrupted: true as const };
      if (part.kind === 'thinking') return { ...part, streaming: false };
      return part;
    });
    projection = {
      lanes,
      closed: true,
      active: {
        ...snapshot,
        parts,
        running: false,
        operationId: undefined,
        pending: undefined,
        awaitingDecisionToolCallIds: undefined,
        retry: undefined,
        compacting: undefined,
        queues: [],
      },
    };
    try {
      for (const listener of listeners) listener(projection);
    } finally {
      listeners.clear();
    }
  }

  function assertOpen(): void {
    if (closed) throw new Error('agent_lane_disposed');
  }

  async function settleStructure(): Promise<void> {
    for (let step = 0; structuralPending && !laneChangePending && step < 8; step += 1) {
      const awaited = structure;
      await awaited;
      if (structure === awaited) break;
    }
  }

  async function awaitReady(): Promise<void> {
    assertOpen();
    if (laneChangePending) throw new Error('agent_lane_workspace_stale');
    if (structuralPending) await settleStructure();
    assertOpen();
    if (laneChangePending) throw new Error('agent_lane_workspace_stale');
    if (structuralPending) throw new Error('agent_lane_opening');
  }

  function changeStructure(change: () => Promise<void>, changesLane = false): Promise<void> {
    if (closed) return Promise.reject(new Error('agent_lane_disposed'));
    structuralPending += 1;
    if (changesLane) laneChangePending += 1;
    const next = structure.then(async () => { assertOpen(); await change(); }).finally(() => {
      structuralPending -= 1;
      if (changesLane) laneChangePending -= 1;
      publish();
      refreshCosts();
    });
    structure = next.catch(() => undefined);
    return next;
  }

  async function readLanes(): Promise<readonly LaneSummary[]> {
    const summaries = await listLaneSessions(options.projectDir);
    return summaries.map((summary) => ({
      laneName: summary.laneName,
      sessionId: summary.sessionId,
      createdAt: summary.createdAt,
      updatedAt: summary.updatedAt,
      ...(summary.title === undefined ? {} : { title: summary.title }),
    }));
  }

  /** 正在聊的这条刚说了第一句：盘上那份列表是切换时读的，名字从眼前的对话里补上，不为它再读一遍盘。 */
  function lanesWithActiveTitle(snapshot: LaneProjection): readonly LaneSummary[] {
    const untitled = lanes.find((lane) => lane.laneName === active.laneName && lane.title === undefined);
    if (!untitled) return lanes;
    for (const part of snapshot.parts) {
      if (part.kind !== 'user') continue;
      const title = conversationTitle(part.text, Boolean(part.attachments?.length), part.pointed);
      if (title === undefined) continue;
      lanes = lanes.map((lane) => lane === untitled ? { ...lane, title } : lane);
      break;
    }
    return lanes;
  }

  type Recover = (entries: readonly LaneQueuedMessage[]) => void;
  async function switchTo(laneName: string, nextOptions = options, change?: { createLane?: boolean; recover?: Recover }): Promise<void> {
    invalidateCosts();
    unsubscribeActive();
    try {
      const priorEphemeral = ephemeralSummary;
      const priorLevel = priorEphemeral?.laneName === laneName ? active.chosenThinkingLevel?.() : undefined;
      await active.close(change?.recover);
      if (laneName !== active.laneName) options.toolLifecycle?.conversationClosed?.(active, 'switch');
      assertOpen();
      const createSessionId = priorEphemeral?.laneName === laneName ? priorEphemeral.sessionId : undefined;
      const openInput: LaneWorkspaceOptions = {
        ...nextOptions,
        laneName,
        ...(createSessionId ? { createSessionId } : {}),
        ...(change?.createLane ? { persistSession: true } : {}),
      };
      const opened = await openSelected(openInput);
      if (closed) { await opened.close(); assertOpen(); }
      if (priorEphemeral && priorEphemeral.laneName !== laneName && (nextOptions.model || change?.createLane)) {
        const seeded = await openLaneSession({
          projectDir: nextOptions.projectDir,
          laneName: priorEphemeral.laneName,
          createSessionId: priorEphemeral.sessionId,
        });
        await seeded.release();
        ephemeralSummary = undefined;
      }
      active = opened;
      const { createSessionId: _consumedId, persistSession: _consumedPersist, ...storedOptions } = nextOptions;
      options = storedOptions;
      if (priorLevel && active.projection().thinking.supportedLevels.includes(priorLevel) && active.projection().thinking.level !== priorLevel) {
        await active.execute({ kind: 'thinking-level', level: priorLevel });
      }
      diskLanes = await readLanes();
      if (diskLanes.some((lane) => lane.laneName === active.laneName && lane.sessionId === active.sessionId)) {
        if (ephemeralSummary?.laneName === active.laneName) ephemeralSummary = undefined;
      }
      rememberSelection();
      lanes = composeLanes();
      unsubscribeActive = active.subscribe(() => publish());
    } catch (error) {
      publishClosed();
      await active.close();
      throw error;
    }
  }

  async function handleLaneCommand(command: Extract<LaneCommand, { laneName: string }>, recover?: Recover): Promise<void> {
    // 在串行队列里复核实际宿主；排队时之前那份公开投影可能还没更新。
    if (command.kind !== 'lane-delete' && command.switchFrom && !laneSwitchStillCurrent(
      { lanes, active: active.projection() }, command.switchFrom, command.kind === 'lane-select' ? command.laneName : undefined,
    )) throw new Error('agent_lane_workspace_stale');
    if (command.kind === 'lane-create') {
      if (lanes.some((lane) => lane.laneName === command.laneName)) {
        throw new Error('agent_lane_conversation_exists');
      }
      await switchTo(command.laneName, options, { createLane: true, recover });
      return;
    }
    if (command.kind === 'lane-select') {
      if (command.laneName === active.laneName) return;
      if (!lanes.some((lane) => lane.laneName === command.laneName)) {
        throw new Error('agent_lane_conversation_missing');
      }
      await switchTo(command.laneName, options, { recover });
      return;
    }
    if (command.laneName === active.laneName) {
      throw new Error('agent_lane_conversation_in_use');
    }
    unsent.forget(command.laneName);
    if (ephemeralSummary?.laneName === command.laneName) {
      options.toolLifecycle?.conversationClosed?.(ephemeralSummary, 'delete');
      ephemeralSummary = undefined;
      lanes = composeLanes();
      return;
    }
    invalidateCosts();
    if (!(await deleteLaneSession(options.projectDir, command.laneName))) {
      throw new Error('agent_lane_conversation_missing');
    }
    const deleted = diskLanes.find(lane => lane.laneName === command.laneName);
    if (deleted) options.toolLifecycle?.conversationClosed?.(deleted, 'delete');
    diskLanes = await readLanes();
    lanes = composeLanes();
  }

  let closing: Promise<void> | undefined;
  /**
   * 上次留下的话交给界面。认不出是哪条对话的（那条从没说过话，重开是新的一条）挂到现在开着的这条，
   * 否则它在盘上、却哪儿都看不见。
   */
  function loadUnsent(): LaneUnsentLoad {
    const known = new Set(lanes.map((lane) => lane.sessionId));
    const here = { laneName: active.laneName, sessionId: active.sessionId };
    const placed = <T extends { conversation?: LaneConversationRef }>(item: T): T =>
      item.conversation && known.has(item.conversation.sessionId) ? item : { ...item, conversation: here };
    const stored = unsent.load();
    return { here, composer: stored.composer, drafts: stored.drafts.map(placed), returned: stored.returned.map(placed) };
  }

  return {
    loadUnsent,
    saveUnsent: unsent.saveClient,
    captureInputSignal: () => { assertOpen(); return inputs.capture(); },
    configureModel: (model) => changeStructure(async () => {
      const { running, readError } = active.projection();
      if (readError) throw new Error(readError);
      if (running) throw new Error('agent_lane_busy_running');
      await switchTo(active.laneName, { ...options, model, modelPreview: model });
    }),
    previewModel: (modelPreview) => {
      options = { ...options, modelPreview };
      if (!closed && !structuralPending) {
        active.previewModel?.(modelPreview);
        publish();
      }
    },
    isRestartRecovery: () => active.isRestartRecovery?.() === true,
    receiptAuthority: (proposalId) => closed || structuralPending ? undefined : active.receiptAuthority(proposalId),
    projection: () => projection,
    subscribe: (listener) => {
      assertOpen();
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    execute: async (command: LaneCommand, executionOptions): Promise<LaneCommandOutcome> => {
      if (command.kind === 'lane-select' || command.kind === 'lane-create' || command.kind === 'lane-delete') {
        // 只有带来源、经串行队列核过的主动切换才能把旧会话的话带回给调用者。
        const result: { restoredInput?: readonly LaneQueuedMessage[] } = {};
        const recover: Recover | undefined = command.kind !== 'lane-delete' && command.switchFrom
          ? entries => { result.restoredInput = entries; } : undefined;
        try {
          await changeStructure(() => handleLaneCommand(command, recover), true);
        } catch (error) {
          if (result.restoredInput?.length) executionOptions?.onSwitchFailure?.(result.restoredInput);
          throw error;
        }
        return result;
      }
      const expected = executionOptions?.expectedConversation;
      if (command.kind === 'abort') {
        if (expected && (expected.laneName !== active.laneName || expected.sessionId !== active.sessionId)) {
          throw new Error('agent_lane_workspace_stale');
        }
        inputs.cancel();
      }
      const admission = command.kind === 'prompt' || command.kind === 'steer' || command.kind === 'follow-up'
        ? inputs.capture(executionOptions?.admissionSignal)
        : undefined;
      if (admission) await awaitWithAbortSignal(awaitReady(), admission);
      else await awaitReady();
      if (expected && (expected.laneName !== active.laneName || expected.sessionId !== active.sessionId)) {
        throw new Error('agent_lane_workspace_stale');
      }
      admission?.throwIfAborted();
      const outcome = await active.execute(command, {
        ...executionOptions,
        ...(admission ? { admissionSignal: admission } : {}),
      });
      if (command.kind !== 'trace-visible-ack') publish();
      return outcome;
    },
    refreshSpend: () => publish(),
    refreshTidyAt: () => {
      active.refreshTidyAt();
      publish();
    },
    close: () => {
      if (closing) return closing;
      inputs.cancel();
      closing = Promise.resolve().then(async () => {
        await structure;
        try { await active.close(); }
        finally { await unsent.flush(); }
      });
      publishClosed();
      return closing;
    },
  };
}
