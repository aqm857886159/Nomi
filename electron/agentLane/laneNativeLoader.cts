import type { MigrateLaneLegacy } from '../shared/agentLane/laneLegacyMigrationContract';
import type { SeedBundledConversation } from '../shared/agentLane/bundledConversationContract';
import type { SkillToolAuthorityPlacement } from '../shared/agentLane/skillPromptPlacement';
import type { OpenDesktopLaneWorkspace, RunLaneSingleShot } from './laneRuntimePort';
import type { CallModelOnce, PrewarmModelCall, TokenCostUsd } from '../shared/agentLane/modelCallPort';
import type { TrajectoryTurnInput } from '../shared/agentLane/laneTrajectory';
import type { ProjectChatUsagePeriods } from '../shared/contracts/modelSettingsAccount';
import type { SkillRecord } from '../skills/skillStore';

// 这里每一个 `import('./X.mjs')` / `require('./X.mjs')` 都要在 laneNativeLoader.entries.json 登记阶段（open = 打开项目路径上就装、
// 不许拖进 pi-coding-agent 入口；use = 用到时才装）。不登记 tests/agent-runtime/lane-open-graph.test.mts 当场红。

/**
 * 技能目录（pi 的 `loadSourcedSkills` 在岛上）。CJS 侧的 `skillStore.readSkillRecords()` 就是经这里拿的；
 * 返回类型刻意写成中立于岛的 `SkillRecord[]`——岛里的投影哪天不再结构兼容，编译在这里当场红。
 */
export const readSkillRecords = async (): Promise<SkillRecord[]> =>
  (await import('./laneSkillCatalog.mjs')).readSkillRecords();

/** 选中技能 → 提示词（pi 的 `formatSkillInvocation`）。CJS 侧的两个调用点（singleShot / configure）经这里拿。 */
export const renderSelectedSkillPrompt = async (
  skill: Pick<SkillRecord, 'name' | 'directoryName' | 'description' | 'content'>,
  placement?: SkillToolAuthorityPlacement,
): Promise<string> => (await import('./laneSkillPrompt.mjs')).renderSelectedSkillPrompt(skill, placement);

/** Native import survives CommonJS compilation; pi never enters preload or renderer. */
export const openDesktopLaneWorkspace: OpenDesktopLaneWorkspace = async (options) => {
  const { openLaneWorkspace } = await import('./laneWorkspace.mjs');
  return openLaneWorkspace(options);
}

export const runLaneSingleShot: RunLaneSingleShot = async (options) =>
  (await import('./laneSingleShot.mjs')).runLaneSingleShot(options);

/** 「调一次模型」的唯一核心（文本任务、接入说明卡编译器经 electron/ai/modelCallBridge.ts 走这里）。 */
export const callModelOnce: CallModelOnce = async (options) =>
  (await import('./laneModelCall.mjs')).callModelOnce(options);

/** 只装不调：有意图时的预热（electron/ai/modelCallBridge.ts 的 prewarmModelCall）。 */
export const prewarmModelCall: PrewarmModelCall = async (protocols) => {
  await (await import('./laneModelCall.mjs')).prewarmModelCall(protocols);
};

/** 还没发的一次调用约多少（electron/ai/onboarding/vendorPricePreview.ts）。同步装：报价那条路整条是同步的。 */
export const tokenCostUsd: TokenCostUsd = (pricing, tokens) =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- 本文件编译成 CommonJS，同步装同目录的 ESM 模块只有 require
  (require('./laneModelCost.mjs') as typeof import('./laneModelCost.mjs', { with: { 'resolution-mode': 'import' } })).tokenCostUsd(pricing, tokens);

export const migrateLaneLegacy: MigrateLaneLegacy = async (options) =>
  (await import('./laneLegacyMigration.mjs')).migrateLaneLegacy(options);

export const seedBundledConversation: SeedBundledConversation = async (options) =>
  (await import('./laneBundledConversation.mjs')).seedBundledConversation(options);

export const openLaneTraceDirectory = async (projectDir: string, laneName?: string): Promise<string> =>
  (await import('./laneSession.mjs')).openLaneTraceDirectory(projectDir, laneName);

/**
 * 轨迹取料口。**返回类型刻意写成中立契约层的 `TrajectoryTurnInput[]` 而不是岛里的 `LaneTraceTurn[]`**
 * —— 这一行就是两处形状的漂移守卫：岛里那个类型哪天不再结构兼容，编译在这里当场红
 * （`electron/shared/agentLane/laneTrajectory.ts` 的注释里写了这条依赖）。
 */
export const readLaneTraceTurns = async (projectDir: string, laneName: string): Promise<TrajectoryTurnInput[]> =>
  (await import('./laneSession.mjs')).readLaneTraceTurns(projectDir, laneName);

export const readProjectChatUsage = async (projectDir: string, vendor: string, now?: number): Promise<ProjectChatUsagePeriods> =>
  (await import('./laneSession.mjs')).readProjectChatUsage(projectDir, vendor, now);
