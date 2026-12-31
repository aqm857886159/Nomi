// pi 已把价格乘进每次请求的 usage。这里只选行、核当时的计价依据、按范围相加。
import type { Usage } from '@earendil-works/pi-ai';
import { LOCAL_TEXT_VENDOR_KEY } from '../localRuntime/localTextVendorSeed.js';
import { ANTIGRAVITY_VENDOR_KEY } from '../shared/antigravity.js';
import { PI_CONTEXT_OVERFLOW_MESSAGE } from '../shared/agentLane/laneAssistantFault.js';
import type { LaneMetric } from '../shared/agentLane/laneContracts.js';
import { LANE_INPUT_TYPE } from '../shared/agentLane/laneInputMessage.js';
import { editedSummaryTarget, usageReported } from '../shared/agentLane/laneProjection.js';
import { builtinVendorKeyOfKey } from '../shared/builtinVendorIdentity.js';
import type { ModelUsagePeriod, ProjectChatUsageBucket, ProjectChatUsagePeriods } from '../shared/contracts/modelSettingsAccount.js';
import { isTurnInput, runBasis, runsFor } from './laneTrace.mjs';
import type { LaneEntryIndex } from './laneSessionEntries.mjs';

const empty: LaneMetric = { state: 'unknown', reason: 'no-settled-turn' };
export const incomplete: LaneMetric = { state: 'unknown', reason: 'incomplete-cost-history' };
const external: LaneMetric = { state: 'not-applicable', reason: 'local-assistant' };
const free: LaneMetric = { state: 'not-applicable', reason: 'model-is-free' };
const LOCAL_ASSISTANT_VENDORS = new Set([LOCAL_TEXT_VENDOR_KEY, 'codex-local', ANTIGRAVITY_VENDOR_KEY]);
const DAY = 86_400_000;
const USAGE_PERIODS: readonly ModelUsagePeriod[] = ['today', 7, 30];

export function isLocalAssistantProvider(provider: string | null | undefined): boolean {
  if (!provider) return false;
  return LOCAL_ASSISTANT_VENDORS.has(provider) || LOCAL_ASSISTANT_VENDORS.has(builtinVendorKeyOfKey(provider));
}

export function emptyProjectChatUsage(): ProjectChatUsagePeriods {
  return {
    today: { messages: 0, estimatedUsd: null, unknownMessages: 0 },
    7: { messages: 0, estimatedUsd: null, unknownMessages: 0 },
    30: { messages: 0, estimatedUsd: null, unknownMessages: 0 },
  };
}

export function markProjectChatUsageIncomplete(target: ProjectChatUsagePeriods): void {
  for (const period of USAGE_PERIODS) target[period].incomplete = true;
}

export function mergeProjectChatUsage(target: ProjectChatUsagePeriods, delta: ProjectChatUsagePeriods): void {
  for (const period of USAGE_PERIODS) {
    const dst = target[period];
    const src = delta[period];
    dst.messages += src.messages;
    dst.unknownMessages += src.unknownMessages;
    if (src.estimatedUsd !== null) dst.estimatedUsd = (dst.estimatedUsd ?? 0) + src.estimatedUsd;
    if (src.incomplete) dst.incomplete = true;
  }
}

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
  if (isLocalAssistantProvider(basis.provider)) return external;
  if (basis.pricing === 'free') return free;
  if (basis.pricing !== 'priced') return { state: 'unknown', reason: 'model-has-no-pricing' };
  if (!usage) return incomplete;
  const counts = [usage.input, usage.output, usage.cacheRead, usage.cacheWrite];
  const value = usage.cost?.total;
  if (!counts.every(n => Number.isFinite(n) && n >= 0) || !usageReported(usage)
    || !Number.isFinite(value) || value < 0) return incomplete;
  return { state: 'known', value };
}

// 沿原树找当前这句，整理后的投影和分页都可能已看不见原话。
function currentTurn({ list, byId }: LaneEntryIndex, tip: string | null) {
  const current = new Set<string>();
  for (let id = tip; id && !current.has(id);) {
    const entry = byId.get(id);
    if (!entry) break;
    if (isTurnInput(entry)) {
      // 自动整理可能先于输入落盘。一次找出两次输入之间的区间，不逐条整理重扫会话。
      let first = entry.seq;
      while (first > 1 && !isTurnInput(list[first - 2]!)) first--;
      return { current, turn: entry, first };
    }
    current.add(id);
    id = entry.parentId;
  }
  return undefined;
}

export interface ChatCostItem {
  readonly provider: string | undefined;
  readonly timestamp: number;
  readonly turnId: string | null;
  readonly countMessage: boolean;
  readonly entryId: string;
  readonly inTurn: boolean;
  readonly cost: LaneMetric;
}

function buildOwnerTurnLookup(byId: LaneEntryIndex['byId']) {
  const cache = new Map<string, string | null>();
  const isTurnEntry = (entry: LaneEntryIndex['list'][number]) =>
    isTurnInput(entry) || (entry.type === 'message' && (entry.message as { role?: unknown }).role === LANE_INPUT_TYPE);
  return (startId: string): string | null => {
    const cached = cache.get(startId);
    if (cached !== undefined) return cached;
    const trail: string[] = [];
    const seen = new Set<string>();
    let id: string | null = startId;
    let found: string | null = null;
    while (id && !seen.has(id)) {
      const hit = cache.get(id);
      if (hit !== undefined) { found = hit; break; }
      seen.add(id);
      trail.push(id);
      const entry = byId.get(id);
      if (!entry) break;
      if (isTurnEntry(entry)) { found = entry.id; break; }
      id = entry.parentId;
    }
    for (const key of trail) cache.set(key, found);
    return found;
  };
}

function isOverflowDuplicate(entry: Extract<LaneEntryIndex['list'][number], { type: 'message' }>, byId: LaneEntryIndex['byId']): boolean {
  const m = entry.message;
  if (m.role !== 'assistant' || m.errorMessage !== PI_CONTEXT_OVERFLOW_MESSAGE || m.stopReason !== 'error' || m.content.length) return false;
  const parent = entry.parentId && byId.get(entry.parentId);
  return Boolean(parent && parent.type === 'message' && parent.message.role === 'assistant'
    && parent.message.timestamp === m.timestamp && parent.message.provider === m.provider
    && parent.message.model === m.model && parent.message.usage?.cost?.total === m.usage?.cost?.total);
}

/** 全仓唯一的聊天逐笔算钱规则：顶栏（`recordedCosts`）与用量页（`summarizeSessionChatUsage`）共用。 */
export function chatCostItems(index: LaneEntryIndex, active?: ReturnType<typeof currentTurn>): ChatCostItem[] | null {
  const { list: entries, byId } = index;
  if (byId.size !== entries.length || entries.some(e => !e.id || (e.parentId !== null && !byId.has(e.parentId)))) {
    return null;
  }
  const { runs, summaryBasis } = runsFor(entries, byId);
  const ownerTurnId = buildOwnerTurnLookup(byId);
  const items: ChatCostItem[] = [];
  let preparedSummary = false;
  for (const entry of entries) {
    const run = runs.get(entry.id);
    let cost: LaneMetric;
    let inTurn = active?.current.has(entry.id) ?? false;
    let provider: string | undefined;
    let timestamp = entry.timestamp;
    let countMessage = false;
    if (entry.type === 'message' && entry.message.role === 'assistant') {
      const m = entry.message;
      // laneHostDrive.recordFailure 在超长回复后补写的空故障行复制了原回复的 usage。
      if (isOverflowDuplicate(entry, byId)) continue;
      const isOverflowStub = m.errorMessage === PI_CONTEXT_OVERFLOW_MESSAGE && m.stopReason === 'error' && !m.content.length;
      const basis = runBasis(run, m);
      cost = isOverflowStub ? incomplete : estimate(m.usage, basis);
      provider = m.provider || basis?.provider;
      timestamp = Number.isFinite(entry.timestamp) && entry.timestamp > 0 ? entry.timestamp : m.timestamp;
      countMessage = true;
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
      const basis = runBasis(run);
      provider = basis?.provider;
      cost = estimate(entry.usage, basis);
    } else if (entry.type === 'usage') {
      if (entry.kind === 'compaction') preparedSummary = true;
      const own = summaryBasis(entry);
      if (entry.kind === 'v4_import_adjustment' || !runs.has(entry.id)) inTurn = false;
      else if (own !== undefined && (!own?.source || !active?.current.has(own.source))) inTurn = false;
      const basis = own === null ? undefined : (own ?? runBasis(run, entry));
      provider = basis?.provider ?? entry.provider;
      cost = own === null ? incomplete : estimate(entry.usage, basis);
    } else continue;
    items.push({ provider, timestamp, turnId: ownerTurnId(entry.id), countMessage, entryId: entry.id, inTurn, cost });
  }
  return items;
}

export function recordedCosts(index: LaneEntryIndex, tip: string | null = null) {
  const active = currentTurn(index, tip);
  const items = chatCostItems(index, active);
  if (!items) return { cost: incomplete, turnCost: incomplete };
  let cost: LaneMetric = empty;
  let turnCost: LaneMetric = empty;
  for (const item of items) {
    cost = addChatCosts(cost, item.cost);
    if (item.inTurn) turnCost = addChatCosts(turnCost, item.cost);
  }
  return { cost, turnCost, ...(active ? { turnId: active.turn.id } : {}) };
}

type PeriodChatAcc = { turns: Set<string>; unknownTurns: Set<string>; knownUsd: number; hasKnown: boolean; incomplete: boolean };

/** 消费 `chatCostItems` 按供应商与时间窗口分组相加，不另写第二套计价规则。 */
export function summarizeSessionChatUsage(index: LaneEntryIndex, vendor: string, now: number): ProjectChatUsagePeriods {
  const result = emptyProjectChatUsage();
  if (!vendor || isLocalAssistantProvider(vendor)) return result;
  const items = chatCostItems(index);
  if (!items) {
    markProjectChatUsageIncomplete(result);
    return result;
  }
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const within: Record<ModelUsagePeriod, (age: number) => boolean> = {
    today: age => now - age >= midnight,
    7: age => age <= 7 * DAY,
    30: age => age <= 30 * DAY,
  };
  const accs: Record<ModelUsagePeriod, PeriodChatAcc> = {
    today: { turns: new Set(), unknownTurns: new Set(), knownUsd: 0, hasKnown: false, incomplete: false },
    7: { turns: new Set(), unknownTurns: new Set(), knownUsd: 0, hasKnown: false, incomplete: false },
    30: { turns: new Set(), unknownTurns: new Set(), knownUsd: 0, hasKnown: false, incomplete: false },
  };
  for (const item of items) {
    const age = now - item.timestamp;
    if (!Number.isFinite(age) || age < 0 || age > 30 * DAY) continue;
    if (!item.provider) {
      if (item.cost.state === 'unknown') {
        for (const period of USAGE_PERIODS) if (within[period](age)) accs[period].incomplete = true;
      }
      continue;
    }
    if (isLocalAssistantProvider(item.provider) || item.provider !== vendor) continue;
    if (item.cost.state === 'not-applicable' && item.cost.reason === 'local-assistant') continue;
    const key = item.turnId ?? item.entryId;
    for (const period of USAGE_PERIODS) {
      if (!within[period](age)) continue;
      const bucket = accs[period];
      if (item.countMessage) bucket.turns.add(key);
      if (item.cost.state === 'known') {
        bucket.knownUsd += item.cost.value;
        bucket.hasKnown = true;
      } else if (item.cost.state === 'not-applicable' && item.cost.reason === 'model-is-free') {
        bucket.hasKnown = true;
      } else {
        bucket.unknownTurns.add(key);
      }
    }
  }
  const finish = (acc: PeriodChatAcc): ProjectChatUsageBucket => ({
    messages: acc.turns.size,
    estimatedUsd: acc.hasKnown ? acc.knownUsd : null,
    unknownMessages: acc.unknownTurns.size,
    ...(acc.incomplete ? { incomplete: true } : {}),
  });
  return { today: finish(accs.today), 7: finish(accs[7]), 30: finish(accs[30]) };
}
