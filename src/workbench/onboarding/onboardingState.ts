/**
 * 上手清单与遥测 0.24 只读迁移标记（跨会话）。
 *
 * 走 localStorage（不进 workbenchStore——那边的持久化绑定项目存档）。
 * 遥测同意的唯一写入真源为主进程 `telemetry-settings.json`：渲染层不再双写
 * `nomi:agent-consent-asked:v1` / `nomi:agent-consent-scope-asked:v2`，仅保留只读读取供
 * `ensureTelemetryMigrated()` 一次性迁入主进程（★1c 老用户升级路径）。
 */

import { getDesktopBridge } from '../../desktop/bridge'
import type { ModelClass, OnboardingStep, TelemetrySettingsView } from '../../../electron/shared/contracts/telemetry'
import { generationIdentity, type NomiProblemIdentity } from '../../../electron/shared/observability/errorTaxonomy'

const CHECKLIST_KEY = 'nomi:checklist:v1'
const CHECKLIST_FIRST_SHOWN_KEY = 'nomi:checklist-first-shown:v1'
const CHECKLIST_DISMISSED_KEY = 'nomi:checklist-dismissed:v1'
const FIRST_GENERATION_TELEMETRY_KEY = 'nomi:first-generation-telemetry:v1'
/** 第一次点开「改一块」时自动演一遍框选与写字（图 32）；演过或被用户手停后不再重复演。 */
const REGION_EDIT_FIRST_DEMO_KEY = 'nomi:region-edit-first-demo:v1'
let promptShownReportedThisSession = false

/** 0.24 只读迁移键：不再由渲染层写入，仅在升级首启读取并移交主进程 telemetry-settings.json。 */
const LEGACY_AGENT_CONSENT_KEY = 'nomi:agent-consent-asked:v1'
const LEGACY_AGENT_CONSENT_SCOPE_KEY = 'nomi:agent-consent-scope-asked:v2'
/** 用户是否已完成过至少一轮 Agent 对话（用于延后首次遥测询问卡，避免新建空项目首屏打断）。 */
const FIRST_AGENT_TURN_KEY = 'nomi:first-agent-turn-completed:v1'
/** 引导清单图 33「拆片子第一次」：首次导入视频上画布时演一遍拆镜预览，跨会话只演一次。 */
export const VIDEO_SPLIT_FIRST_DEMO_KEY = 'nomi:video-split-first-demo:v1'

/** 同窗口内跨组件同步 onboardingState 持久标记变更的事件名（例如画布完成首图生成后通知空态询问卡）。 */
export const ONBOARDING_STATE_SYNC_EVENT = 'nomi-onboarding-state-sync'

function ignoreStorageUnavailable(error: unknown): void {
  void error
}

function notifyOnboardingStateChanged(): void {
  try {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new Event(ONBOARDING_STATE_SYNC_EVENT))
    }
  } catch (error) {
    ignoreStorageUnavailable(error)
  }
}

/** 上手清单生命周期上限：首次显示满 2 天仍未完成 → 自动永久关闭，不再回来。 */
export const CHECKLIST_TTL_MS = 2 * 24 * 60 * 60 * 1000

export type ChecklistStep = 'model' | 'storyboard' | 'generated' | 'exported'
export type ChecklistState = Record<ChecklistStep, boolean>

const EMPTY: ChecklistState = { model: false, storyboard: false, generated: false, exported: false }

export function readChecklist(): ChecklistState {
  try {
    const raw = window.localStorage.getItem(CHECKLIST_KEY)
    if (!raw) return { ...EMPTY }
    const parsed = JSON.parse(raw) as Partial<ChecklistState>
    return { ...EMPTY, ...parsed }
  } catch (error) {
    ignoreStorageUnavailable(error)
    return { ...EMPTY }
  }
}

export function markChecklistStep(step: ChecklistStep): void {
  try {
    const state = readChecklist()
    state[step] = true
    window.localStorage.setItem(CHECKLIST_KEY, JSON.stringify(state))
    notifyOnboardingStateChanged()
  } catch (error) {
    ignoreStorageUnavailable(error)
  }
}

/** 0.24 只读迁移读口：检查旧版 localStorage 是否记过首次询问标记。localStorage 不可用时 fail-closed 返回 true。 */
export function hasAskedAgentConsent(): boolean {
  try {
    return window.localStorage.getItem(LEGACY_AGENT_CONSENT_KEY) === 'asked'
  } catch (error) {
    ignoreStorageUnavailable(error)
    return true
  }
}

/** 0.24 只读迁移读口：检查旧版 localStorage 是否记过 v2 范围升级再确认标记。 */
function hasAskedAgentConsentScope(): boolean {
  try {
    return window.localStorage.getItem(LEGACY_AGENT_CONSENT_SCOPE_KEY) === 'asked'
  } catch (error) {
    ignoreStorageUnavailable(error)
    return true
  }
}

/** 是否已完成过首轮 Agent 对话。localStorage 不可用时退化成 false。 */
export function hasCompletedFirstAgentTurn(): boolean {
  try {
    return window.localStorage.getItem(FIRST_AGENT_TURN_KEY) === '1'
  } catch (error) {
    ignoreStorageUnavailable(error)
    return false
  }
}

/** 记录首轮 Agent 对话已完成，并广播同窗同步事件。 */
export function markFirstAgentTurnCompleted(): void {
  try {
    window.localStorage.setItem(FIRST_AGENT_TURN_KEY, '1')
    notifyOnboardingStateChanged()
  } catch (error) {
    ignoreStorageUnavailable(error)
  }
}

/** 同窗口内跨组件同步遥测设置变更的事件名（例如设置页开关切换 / 删除全部后通知 Agent 面板告知卡）。 */
export const TELEMETRY_SETTINGS_SYNC_EVENT = 'nomi-telemetry-settings-sync'

export function notifyTelemetrySettingsChanged(): void {
  try {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new Event(TELEMETRY_SETTINGS_SYNC_EVENT))
    }
  } catch (error) {
    ignoreStorageUnavailable(error)
  }
}

const telemetryMigrationsByApi = new WeakMap<object, Promise<void>>()

/** 将 0.24 渲染层本地标记一次性迁入主进程单一真源；同一 bridge 实例幂等，仅保证迁移完成，不返回状态快照。 */
export async function ensureTelemetryMigrated(): Promise<void> {
  const api = getDesktopBridge()?.settings?.telemetry
  if (!api || typeof api.migrate !== 'function') return
  let pending = telemetryMigrationsByApi.get(api)
  if (!pending) {
    pending = api
      .migrate({ asked: hasAskedAgentConsent(), scopeAsked: hasAskedAgentConsentScope() })
      .then(() => undefined)
      .catch((error: unknown) => {
        ignoreStorageUnavailable(error)
        telemetryMigrationsByApi.delete(api)
      })
    telemetryMigrationsByApi.set(api, pending)
  }
  return pending
}

/** 是否已跨过首次遥测告知门槛（首次生成、首轮 Agent 对话或已有历史线程）。 */
export function hasReachedFirstConsentMilestone(options?: { hasHistoricalAgentThread?: boolean }): boolean {
  return readChecklist().generated || hasCompletedFirstAgentTurn() || options?.hasHistoricalAgentThread === true
}

/**
 * 首次遥测询问卡的唯一准入谓词（UX-A4）：
 * 仅在未问过且已完成首次生成、首轮 Agent 对话或已有历史线程时返回 true。
 * localStorage 不可用时 hasAskedAgentConsent() 退化为 true → 此处 fail-closed 返回 false。
 * @internal 只给测试用
 */
export function canAskFirstAgentConsent(options?: { hasHistoricalAgentThread?: boolean }): boolean {
  if (hasAskedAgentConsent()) return false
  return hasReachedFirstConsentMilestone(options)
}

/** 上手清单是否已永久关闭（用户点「不再提示」或满 2 天自动过期）。关了不再回来。 */
export function isChecklistDismissed(): boolean {
  try {
    return window.localStorage.getItem(CHECKLIST_DISMISSED_KEY) === '1'
  } catch (error) {
    ignoreStorageUnavailable(error)
    return false
  }
}

export function markChecklistDismissed(): void {
  try {
    window.localStorage.setItem(CHECKLIST_DISMISSED_KEY, '1')
  } catch (error) {
    ignoreStorageUnavailable(error)
  }
}

/** 是否已经看过首次「改一块」自动演示。localStorage 不可用时 fail-closed 返回 true，避免每次都重复演。 */
export function hasSeenRegionEditFirstDemo(): boolean {
  try {
    return window.localStorage.getItem(REGION_EDIT_FIRST_DEMO_KEY) === '1'
  } catch (error) {
    ignoreStorageUnavailable(error)
    return true
  }
}

/** 记下首次「改一块」演示已经看过或被用户手动打断，跨项目、跨重启不再自动演。 */
export function markRegionEditFirstDemoSeen(): void {
  try {
    window.localStorage.setItem(REGION_EDIT_FIRST_DEMO_KEY, '1')
    notifyOnboardingStateChanged()
  } catch (error) {
    ignoreStorageUnavailable(error)
  }
}

/** @internal 仅测试用 */
export function resetRegionEditFirstDemoForTests(): void {
  try {
    window.localStorage.removeItem(REGION_EDIT_FIRST_DEMO_KEY)
  } catch (error) {
    ignoreStorageUnavailable(error)
  }
}

/** 首次显示时间戳：仅第一次写入（已存在不覆盖），返回最终值。注入 now 便于测试。 */
export function ensureChecklistFirstShownAt(now: number): number {
  try {
    const raw = window.localStorage.getItem(CHECKLIST_FIRST_SHOWN_KEY)
    const existing = raw == null ? NaN : Number(raw)
    if (Number.isFinite(existing)) return existing
    window.localStorage.setItem(CHECKLIST_FIRST_SHOWN_KEY, String(now))
    return now
  } catch (error) {
    ignoreStorageUnavailable(error)
    return now
  }
}

/** 首次显示满 TTL（默认 2 天）即过期。从未记录首显 → 顺手记为 now，本次不算过期。 */
export function isChecklistExpired(now: number): boolean {
  const firstShown = ensureChecklistFirstShownAt(now)
  return now - firstShown >= CHECKLIST_TTL_MS
}

/**
 * 新手激活与模型接入闭合漏斗上报（仅枚举，零密钥 / URL / 文本内容）。
 * `vendorKey` 只作 IPC 侧归类线索，由主进程 `withMainProcessFacts` 转成 `builtin | local | custom` 后丢弃。
 */
export function trackOnboardingStep(input: {
  step: OnboardingStep
  providerClass?: ModelClass
  vendorKey?: string
  problem?: NomiProblemIdentity
}): void {
  try {
    const telemetry = getDesktopBridge()?.telemetry
    if (!telemetry?.track) return
    void telemetry.track({
      eventName: 'onboarding.step',
      props: {
        step: input.step,
        providerClass: input.providerClass ?? 'builtin',
        ...(input.step === 'verify_failed' ? (input.problem ?? generationIdentity('unknown')) : {}),
      },
      ...(input.vendorKey ? { vendorKey: input.vendorKey } : {}),
    })
  } catch (error) {
    ignoreStorageUnavailable(error)
  }
}

/** 首屏引导曝光去重：同一进程生命周期只记一次分母，避免重验刷高分母。 */
export function trackOnboardingPromptShownOnce(providerClass: ModelClass = 'builtin'): void {
  if (promptShownReportedThisSession) return
  promptShownReportedThisSession = true
  trackOnboardingStep({ step: 'prompt_shown', providerClass })
}

/**
 * 首次生成成功激活转化：同时检查 `readChecklist().generated`，避免升级前已出过片的老用户被误记成首日激活。
 * 返回 true 表示本次是该装机第一次成功生成，调用方随即发一次 `first_generation_succeeded`。
 */
export function tryConsumeFirstGenerationTelemetry(): boolean {
  try {
    if (window.localStorage.getItem(FIRST_GENERATION_TELEMETRY_KEY) === '1') return false
    if (readChecklist().generated) {
      window.localStorage.setItem(FIRST_GENERATION_TELEMETRY_KEY, '1')
      return false
    }
    window.localStorage.setItem(FIRST_GENERATION_TELEMETRY_KEY, '1')
    return true
  } catch (error) {
    ignoreStorageUnavailable(error)
    return false
  }
}

/** @internal 只给测试用 */
export function resetOnboardingTelemetrySessionForTests(): void {
  promptShownReportedThisSession = false
}

/** 是否已看过「拆片子第一次」示范。localStorage 不可用时保守返回 true（不重复弹演示）。 */
export function hasSeenVideoSplitFirstDemo(): boolean {
  try {
    return window.localStorage.getItem(VIDEO_SPLIT_FIRST_DEMO_KEY) === '1'
  } catch (error) {
    ignoreStorageUnavailable(error)
    return true
  }
}

/** 记下已看过「拆片子第一次」示范，跨会话不再重复演。 */
export function markVideoSplitFirstDemoSeen(): void {
  try {
    window.localStorage.setItem(VIDEO_SPLIT_FIRST_DEMO_KEY, '1')
  } catch (error) {
    ignoreStorageUnavailable(error)
  }
}

/** @internal 只给测试用 */
export function resetVideoSplitFirstDemoForTests(): void {
  try {
    window.localStorage.removeItem(VIDEO_SPLIT_FIRST_DEMO_KEY)
  } catch (error) {
    ignoreStorageUnavailable(error)
  }
}

export type ConsentMode = 'cn' | 'opt-in' | 'scope' | 'us'
export type ForceConsentMode = ConsentMode | 'first'

export function resolveConsentCardMode(
  settings: TelemetrySettingsView | null,
  milestoneReached: boolean,
): ConsentMode | null {
  if (!settings) return null
  if (settings.decidedAt !== null) return null
  // 0.24 已同意过旧范围（consentedAt 有值且仍开着）→ 范围扩到 0.25，升级后立即告知一次新选项。
  if (settings.enabled && settings.consentedAt !== null) return 'scope'
  // 0.24 已同意过但现居需要先问的地区（enabled=false，consentedAt 有值）→ 视为老用户需再问；全新用户则等首次里程碑。
  if (settings.consentedAt === null && !milestoneReached) return null
  if (settings.regionMode === 'cn') return 'cn'
  if (settings.regionMode === 'us') return 'us'
  return 'opt-in'
}
