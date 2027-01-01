import { isLaneInputEntry } from './laneOriginalInput.mjs';
import type { LaneBranchQuery, LaneEntry } from '../shared/agentLane/laneSnapshotTypes.js';
import type { LaneProjectionHistory } from '../shared/agentLane/laneProjection.js';
import { collectDraftCardLinks } from '../shared/agentLane/draftCardLinks.js';
import type { LaneSession } from './laneSession.mjs';
import { LANE_TRACE_CUSTOM_TYPES } from './laneSessionV4Migration.mjs';

const LANE_HISTORY_PAGE_SIZE = 80;

/** 轨迹和对话自己的记账（停在哪一句、选没选过档、后台写要点花了多少）也在这条分支上，但不给人看，也不占一页的位置。 */
const isBookkeeping = (entry: LaneEntry) => entry.type === 'usage' || (entry.type === 'custom'
  && (LANE_TRACE_CUSTOM_TYPES.has(entry.customType) || entry.customType.startsWith('nomi.session.')));

type HistoryPage = LaneProjectionHistory & { hasMore: boolean };

function emptyPage(): HistoryPage {
  return { entries: [], hasMore: false, previousInputId: undefined, previousDraftCards: new Map() };
}

/** Disposable UI page cache. Every row comes from the current pi branch; never used by the model. */
export async function openLaneHistoryPage(session: LaneSession, initialTip?: string | null) {
  let page = emptyPage();
  let generation = 0;
  let loading: Promise<void> | undefined;
  const read = (tip: string | null, cursor?: number): HistoryPage => {
    if (tip === null) return emptyPage();
    const query: LaneBranchQuery = {
      start: tip,
      order: 'newestFirst',
      ...(cursor === undefined ? {} : { cursor: { seq: cursor } }),
    };
    const branch = session.findBranchEntries(query).filter((entry) => !isBookkeeping(entry));
    const entries = branch.slice(0, LANE_HISTORY_PAGE_SIZE).reverse();
    // 页首可能刚好切在回执与回话之间。只读同一分支、距页首最近一次输入后的回执，按原顺序合并地址。
    const prior = branch.slice(LANE_HISTORY_PAGE_SIZE);
    const inputIndex = prior.findIndex(isLaneInputEntry);
    const previousDraftCards = new Map<string, string | null>();
    if (inputIndex >= 0) {
      for (const entry of prior.slice(0, inputIndex).reverse()) {
        if (entry.type === 'message') collectDraftCardLinks(previousDraftCards, entry.message);
      }
    }
    return { entries, hasMore: prior.length > 0, previousInputId: prior[inputIndex]?.id, previousDraftCards };
  };
  const reset = async (tip?: string | null) => {
    const epoch = ++generation;
    loading = undefined;
    const next = read(tip === undefined ? session.getTipId() : tip);
    if (epoch !== generation) return;
    page = next;
  };
  await reset(initialTip);
  return {
    projection: (): LaneProjectionHistory => page,
    state: () => ({ hasMore: page.hasMore, ...(page.entries[0] ? { before: page.entries[0].id } : {}) }),
    reset,
    append: (entry: LaneEntry) => {
      if (entry.seq <= (page.entries.at(-1)?.seq ?? -1)) return;
      page = { ...page, entries: [...page.entries, entry] };
    },
    older: (before: string): Promise<void> => {
      if (!page.hasMore || before !== page.entries[0]?.id) return Promise.reject(new Error('agent_lane_workspace_stale'));
      if (loading) return loading;
      const epoch = generation;
      const cursor = page.entries[0].seq;
      const tipId = page.entries.at(-1)!.id;
      loading = Promise.resolve().then(() => {
        const older = read(tipId, cursor);
        if (epoch !== generation) return;
        page = { ...older, entries: [...older.entries, ...page.entries] };
      }).finally(() => { if (epoch === generation) loading = undefined; });
      return loading;
    },
  };
}
