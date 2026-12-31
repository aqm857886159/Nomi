// pi 已把价格乘进每次请求的 usage。这里只选行、核当时的计价依据、按范围相加。
import type { Usage } from '@earendil-works/pi-ai';
import { LOCAL_TEXT_VENDOR_KEY } from '../localRuntime/localTextVendorSeed.js';
import { PI_CONTEXT_OVERFLOW_MESSAGE } from '../shared/agentLane/laneAssistantFault.js';
import type { LaneMetric } from '../shared/agentLane/laneContracts.js';
import { isLaneInputMessage } from '../shared/agentLane/laneInputMessage.js';
import type { LaneEntry, LaneUsageEntry } from '../shared/agentLane/laneSnapshotTypes.js';
import { editedSummaryTarget, usageReported } from '../shared/agentLane/laneProjection.js';
import { LANE_TRACE_NOTE, type LaneTraceRun } from './laneTrace.mjs';
import type { LaneEntryIndex } from './laneSessionEntries.mjs';

const empty: LaneMetric = { state: 'unknown', reason: 'no-settled-turn' };
export const incomplete: LaneMetric = { state: 'unknown', reason: 'incomplete-cost-history' };
const external: LaneMetric = { state: 'not-applicable', reason: 'local-assistant' };
const free: LaneMetric = { state: 'not-applicable', reason: 'model-is-free' };

// 空会话没有应加项。未知不能被别的会话的已知小计盖掉。
export function addChatCosts(a: LaneMetric, b: LaneMetric): LaneMetric {
  if (a.state === 'unknown' && a.reason === 'no-settled-turn') return b;
  if (b.state === 'unknown' && b.reason === 'no-settled-turn') return a;
  if (a.state === 'unknown' || b.state === 'unknown') {
    if (a.state === 'not-applicable') return b;
    if (b.state === 'not-applicable') return a;
    return a.state === 'unknown' && b.state === 'unknown' && a.reason === b.reason ? a : incomplete;
  }
  if (a.state === 'not-applicable' && b.state === 'not-applicable') {
    return a.reason === 'local-assistant' || b.reason === 'local-assistant' ? external : free;
  }
  if (a.state !== 'known') return b;
  if (b.state !== 'known') return a;
  const value = a.value + b.value;
  return Number.isFinite(value) ? { state: 'known', value } : incomplete;
}

type Basis = { provider: string; pricing: string };
function estimate(usage: Usage | undefined, basis?: Basis): LaneMetric {
  if (!basis?.provider) return incomplete;
  if (basis.provider === LOCAL_TEXT_VENDOR_KEY) return external;
  if (basis.pricing === 'free') return free;
  if (basis.pricing !== 'priced') return { state: 'unknown', reason: 'model-has-no-pricing' };
  if (!usage) return incomplete;
  const counts = [usage.input, usage.output, usage.cacheRead, usage.cacheWrite];
  const value = usage.cost?.total;
  if (!counts.every(n => Number.isFinite(n) && n >= 0) || !usageReported(usage)
    || !Number.isFinite(value) || value < 0) return incomplete;
  return { state: 'known', value };
}

// 一次恢复可接着同一句话说。逐行匹配 (fromTipId, tipId]，不拿最后一次的模型套整句。
function runsFor(entries: readonly LaneEntry[], byId: Map<string, LaneEntry>) {
  const result = new Map<string, LaneTraceRun | null>();
  for (const note of entries) {
    if (note.type !== 'custom' || note.customType !== LANE_TRACE_NOTE) continue;
    const run = note.data as unknown as LaneTraceRun | undefined;
    if (!run?.model || typeof run.model.provider !== 'string' || !run.tipId) continue;
    const path = new Set<string>();
    let id: string | null = run.tipId;
    while (id && id !== run.fromTipId && !path.has(id)) {
      const entry = byId.get(id);
      if (!entry) break;
      path.add(id);
      id = entry.parentId;
    }
    if (id !== run.fromTipId) continue;
    for (const key of path) result.set(key, result.has(key) ? null : run);
  }
  return result;
}

function input(entry: LaneEntry): boolean {
  return entry.type === 'message' && (entry.message.role === 'user' || isLaneInputMessage(entry.message));
}

// 沿原树找当前这句，整理后的投影和分页都可能已看不见原话。
function currentTurn({ list, byId }: LaneEntryIndex, tip: string | null) {
  const current = new Set<string>();
  for (let id = tip; id && !current.has(id);) {
    const entry = byId.get(id);
    if (!entry) break;
    if (input(entry)) {
      // 自动整理可能先于输入落盘。一次找出两次输入之间的区间，不逐条整理重扫会话。
      let first = entry.seq;
      while (first > 1 && !input(list[first - 2]!)) first--;
      return { current, turn: entry, first };
    }
    current.add(id);
    id = entry.parentId;
  }
  return undefined;
}

function runBasis(run: LaneTraceRun | null | undefined, request?: LaneTraceRun['model']): Basis | undefined {
  if (!run || (request && (request.provider !== run.model.provider || request.model !== run.model.model))) return undefined;
  return { provider: run.model.provider, pricing: run.pricing };
}

// 后台要点可能在回合结束后才写回。用量备注带发起时的定价依据，旧记录仍需匹配原回合。
function summaryBasis(entry: LaneUsageEntry): Basis | undefined {
  if (entry.kind !== 'compaction' || !entry.model) return undefined;
  const { note, provider } = entry;
  return note === 'priced' || note === 'free' || note === 'unpriced' ? { provider, pricing: note } : undefined;
}

export function recordedCosts(index: LaneEntryIndex, tip: string | null = null) {
  const { list: entries, byId } = index;
  if (byId.size !== entries.length || entries.some(e => !e.id || (e.parentId !== null && !byId.has(e.parentId)))) {
    return { cost: incomplete, turnCost: incomplete };
  }
  const runs = runsFor(entries, byId);
  const active = currentTurn(index, tip);
  let cost: LaneMetric = empty;
  let turnCost: LaneMetric = empty;
  let preparedSummary = false;
  for (const entry of entries) {
    const run = runs.get(entry.id);
    let item: LaneMetric;
    let inTurn = active?.current.has(entry.id) ?? false;
    if (entry.type === 'message' && entry.message.role === 'assistant') {
      const m = entry.message;
      // laneHostDrive.recordFailure 在超长回复后补写的空故障行复制了原回复的 usage。
      if (m.errorMessage === PI_CONTEXT_OVERFLOW_MESSAGE && m.stopReason === 'error' && !m.content.length) {
        const parent = entry.parentId && byId.get(entry.parentId);
        if (parent && parent.type === 'message' && parent.message.role === 'assistant'
          && parent.message.timestamp === m.timestamp && parent.message.provider === m.provider
          && parent.message.model === m.model && parent.message.usage?.cost?.total === m.usage?.cost?.total) continue;
        item = incomplete;
      } else {
        item = estimate(m.usage, runBasis(run, m));
      }
    } else if (entry.type === 'compaction' || entry.type === 'branch_summary') {
      // 本地编辑要点没有模型调用。提前写好的要点已在 usage 里计过，换上时不带用量。
      if (entry.type === 'compaction') {
        if (!entry.usage && editedSummaryTarget(entry.details)) continue;
        const usedDraft = preparedSummary && entry.fromHook && !entry.usage;
        preparedSummary = false;
        if (usedDraft) continue;
      }
      if (!runs.has(entry.id)) inTurn = false;
      else if (active && run && runs.get(active.turn.id) === run && entry.seq < active.turn.seq) {
        inTurn = entry.seq >= active.first;
      }
      item = estimate(entry.usage, runBasis(run));
    } else if (entry.type === 'usage') {
      if (entry.kind === 'compaction') preparedSummary = true;
      const basis = runBasis(run, entry);
      const own = summaryBasis(entry);
      if (entry.kind === 'v4_import_adjustment' || !runs.has(entry.id) || (own && basis?.pricing !== own.pricing)) inTurn = false;
      item = estimate(entry.usage, own ?? basis);
    } else continue;
    cost = addChatCosts(cost, item);
    if (inTurn) turnCost = addChatCosts(turnCost, item);
  }
  return { cost, turnCost, ...(active ? { turnId: active.turn.id } : {}) };
}
