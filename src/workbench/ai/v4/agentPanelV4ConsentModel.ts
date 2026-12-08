import type { TelemetrySettingsView } from '../../../../electron/shared/contracts/telemetry'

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
