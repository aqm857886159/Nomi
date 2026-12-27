// Agent lane · 一条对话此刻用哪一档（唯一主人）。
// 夹档、可选档、请求映射全交 pi；这里只多记一件它不分的事：这一档是创作者亲手选的，还是没选过、按默认档夹出来的。
// pi 的 `AgentSession` 每轮都把当时用的档写进对话（`thinking_level_change`），没选过也写；换到另一个模型时，
// 前者要跟着走，后者要重新按默认档来。复盘：docs/engineering/direction-checks/2026-12-05-agent-thinking-level-start.md。
import { clampThinkingLevel } from '@earendil-works/pi-ai';
import { LANE_THINKING_LEVELS, type LaneThinkingLevel } from '../shared/agentLane/laneContracts.js';
import type { LaneBranchQuery, LaneEntry } from '../shared/agentLane/laneSnapshotTypes.js';
import type { LaneSession } from './laneSession.mjs';

type PiModel = Parameters<typeof clampThinkingLevel>[0];

/**
 * 没选过档的对话从这一档起步，再按模型夹到它有的最近一档。产品值（不是照抄 pi 常量）：
 * 和 pi 新会话默认、OpenAI Responses 不传 effort 时的默认同为「中」。
 */
export const LANE_DEFAULT_THINKING_LEVEL: LaneThinkingLevel = 'medium';

/** 创作者选的是哪一档；`level: null` = 到这一刻还没选过。只是记账，不上屏、不进请求。 */
const LANE_THINKING_CHOICE_NOTE = 'nomi.session.thinking-choice';

const asLevel = (value: unknown): LaneThinkingLevel | undefined =>
  ((LANE_THINKING_LEVELS as readonly unknown[]).includes(value) ? value as LaneThinkingLevel : undefined);

type ReadableSession = { findBranchEntries(query?: LaneBranchQuery): LaneEntry[] };

function choiceNote(session: ReadableSession): { level: LaneThinkingLevel | undefined } | undefined {
  const entry = session.findBranchEntries({ type: 'custom', customType: LANE_THINKING_CHOICE_NOTE, order: 'newestFirst', limit: 1 })[0];
  if (entry?.type !== 'custom') return undefined;
  return { level: asLevel((entry.data as { level?: unknown } | undefined)?.level) };
}

/**
 * 创作者亲手选过的档；没选过 = `undefined`。
 * 没有这张便签的是换驾驶圈之前的对话：那时只有亲手选才写 `thinking_level_change`，照旧读它。
 */
export function savedThinkingLevel(session: ReadableSession): LaneThinkingLevel | undefined {
  const noted = choiceNote(session);
  if (noted) return noted.level;
  const entry = session.findBranchEntries({ type: 'thinking_level_change', order: 'newestFirst', limit: 1 })[0];
  return entry?.type === 'thinking_level_change' ? asLevel(entry.thinkingLevel) : undefined;
}

export function noteThinkingChoice(session: LaneSession, level: LaneThinkingLevel | undefined): Promise<string> {
  return session.appendCustomEntry(LANE_THINKING_CHOICE_NOTE, { level: level ?? null });
}

/** pi 开始往这条对话里写档之前叫一次：把「此刻选过没有」定下来，之后它写的就不会被当成创作者选的。 */
export async function keepThinkingChoice(session: LaneSession): Promise<void> {
  if (!choiceNote(session)) await noteThinkingChoice(session, savedThinkingLevel(session));
}

/** 开对话、只读预览、换模型后重开，都只调这一个。 */
export function laneThinkingLevel(model: PiModel, saved: LaneThinkingLevel | undefined): LaneThinkingLevel {
  return clampThinkingLevel(model, saved ?? LANE_DEFAULT_THINKING_LEVEL) as LaneThinkingLevel;
}
