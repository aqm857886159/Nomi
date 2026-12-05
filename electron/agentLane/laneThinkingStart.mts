// Agent lane · 一条对话此刻用哪一档（唯一主人）。
// 照 pi 的取档：`@earendil-works/pi-coding-agent@1.7.0` dist/core/sdk.js:121-143（存过用存的、没存过用默认档、再夹档）。
// pi 只在 `createAgentSession` 里有这条规则、没有导出，我们走更底层的 Agent + SessionManager，所以这里自写这几行；
// 夹档、可选档、请求映射照旧全交 pi-ai。复盘：docs/engineering/direction-checks/2026-12-05-agent-thinking-level-start.md。
import { clampThinkingLevel } from '@earendil-works/pi-ai';
import { LANE_THINKING_LEVELS, type LaneThinkingLevel } from '../shared/agentLane/laneContracts.js';
import type { LaneBranchQuery, LaneEntry } from '../shared/agentLane/laneSnapshotTypes.js';

type PiModel = Parameters<typeof clampThinkingLevel>[0];

/**
 * 没存过档的对话从这一档起步，再按模型夹到它有的最近一档。产品值（不是照抄 pi 常量）：
 * 和 pi 新会话默认、OpenAI Responses 不传 effort 时的默认同为「中」。
 */
export const LANE_DEFAULT_THINKING_LEVEL: LaneThinkingLevel = 'medium';

/**
 * 会话里最近一条 `thinking_level_change` 记的档；没有这一条 = 没存过。
 * 不读 `buildSessionContext().thinkingLevel`：pi 在没存过时也投影成 "off"，「没存过」和「选了关」就分不开了。
 */
export function savedThinkingLevel(session: { findBranchEntries(query?: LaneBranchQuery): LaneEntry[] }): LaneThinkingLevel | undefined {
  const entry = session.findBranchEntries({ type: 'thinking_level_change', order: 'newestFirst', limit: 1 })[0];
  const level = entry?.type === 'thinking_level_change' ? entry.thinkingLevel : undefined;
  return (LANE_THINKING_LEVELS as readonly string[]).includes(level ?? '') ? (level as LaneThinkingLevel) : undefined;
}

/** 开对话、只读预览、换模型后重开，都只调这一个。 */
export function laneThinkingLevel(model: PiModel, saved: LaneThinkingLevel | undefined): LaneThinkingLevel {
  return clampThinkingLevel(model, saved ?? LANE_DEFAULT_THINKING_LEVEL) as LaneThinkingLevel;
}
