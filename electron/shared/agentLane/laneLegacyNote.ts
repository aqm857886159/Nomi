export const LANE_LEGACY_NOTE = 'nomi.ui.legacy-source';
export const LANE_LEGACY_COMPLETE_NOTE = 'nomi.ui.legacy-complete';
export const LANE_LEGACY_TOOLS_NOTE = 'nomi.ui.legacy-tools-initialized';
/**
 * 退役的「生成任务卡」记录（2026-12-18 删，设计卡 docs/plan/2026-12-18-agent-task-card-removal.md ★1c）。
 * 旧版本 `draft_shots` 起草后在对话里写过这一条，投影时读那份停在草稿上的计划 Run，卡上永远「排队」在转。
 * 老会话里还躺着它：投影时整条跳过，不画、不另起一段；那几镜的状态看生成记录下面的节点指向。
 */
export const LANE_RETIRED_TASK_NOTE = 'nomi.ui.task';

export interface LaneLegacyFacts {
  arrayOrder: boolean;
  summaries: boolean;
  archivedItems: boolean;
  missingToolArguments: boolean;
}
export function laneLegacyFacts(value: unknown): LaneLegacyFacts | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  if ((value as { version?: unknown }).version !== 1) return;
  const facts = (value as { facts?: unknown }).facts;
  if (!facts || typeof facts !== 'object' || Array.isArray(facts)) return;
  const raw = facts as Record<string, unknown>;
  if (typeof raw.arrayOrder !== 'boolean' || typeof raw.summaries !== 'boolean'
    || typeof raw.archivedItems !== 'boolean' || typeof raw.missingToolArguments !== 'boolean') return;
  return { arrayOrder: raw.arrayOrder, summaries: raw.summaries, archivedItems: raw.archivedItems,
    missingToolArguments: raw.missingToolArguments };
}
