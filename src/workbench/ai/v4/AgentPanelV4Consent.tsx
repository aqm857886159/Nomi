// O-loop 告知卡（S4 / S9 / S10，样张 o-loop-consent-zh / o-loop-consent-en，o-loop-copy.md ①）。
//
// 四种形态由主进程单一真源（TelemetrySettingsView）+ UX-A4 首次里程碑共同决定：
//   · cn（中国大陆）：默认开基础数据 + 首次生成或首轮对话后不挡操作告知 + 对话内容单独勾选（默认不勾）
//   · us（美国）：默认开基础数据与对话内容（已在本机脱敏、30 天删除），不挡操作告知
//   · opt-in（EU / UK / CH / KR / 未知地区）：默认关 + 两个等大按钮「不用了 / 开启」（不引导）
//   · scope（0.24 已同意过旧版范围的老用户）：范围扩大再告知一次；明确关过数据反馈的老用户保持关闭，本卡不出现
//
// 卡出现之前不调用 `markDisclosed()`，所有事件只存本机、零出站网络请求。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import type { TelemetrySettingsView } from '../../../../electron/shared/contracts/telemetry'
import { DesignButton, DesignCheckbox } from '../../../design'
import { getDesktopBridge } from '../../../desktop/bridge'
import {
  ensureTelemetryMigrated,
  hasAskedAgentConsent,
  hasReachedFirstConsentMilestone,
  markAgentConsentAsked,
  markAgentConsentScopeAsked,
  notifyTelemetrySettingsChanged,
  ONBOARDING_STATE_SYNC_EVENT,
  TELEMETRY_SETTINGS_SYNC_EVENT,
} from '../../onboarding/onboardingState'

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

function openTelemetrySettings(): void {
  window.dispatchEvent(new CustomEvent('nomi-open-settings', { detail: { tab: 'general', section: 'telemetry' } }))
}

export function V4ConsentCard({
  /** 实验室用：跳过主进程判断，强制渲染指定形态。生产路径不传。 */
  force,
}: {
  force?: ForceConsentMode
}): JSX.Element {
  const { t } = useTranslation()
  const [settings, setSettings] = React.useState<TelemetrySettingsView | null>(null)
  const [milestoneReached, setMilestoneReached] = React.useState<boolean>(() => hasReachedFirstConsentMilestone())
  const [includeConversations, setIncludeConversations] = React.useState(false)
  const [dismissed, setDismissed] = React.useState(false)
  const disclosedRef = React.useRef(false)

  React.useEffect(() => {
    if (force) return undefined
    let active = true
    const syncMilestone = (): void => {
      setMilestoneReached(hasReachedFirstConsentMilestone())
    }
    const syncSettings = async (): Promise<void> => {
      const api = getDesktopBridge()?.settings?.telemetry
      if (!api) return
      const next = await (disclosedRef.current ? api.get() : ensureTelemetryMigrated()).catch(() => null)
      if (active && next) setSettings(next)
    }
    syncMilestone()
    void syncSettings()
    const onTelemetrySync = (): void => { void syncSettings() }
    window.addEventListener(ONBOARDING_STATE_SYNC_EVENT, syncMilestone)
    window.addEventListener('storage', syncMilestone)
    window.addEventListener(TELEMETRY_SETTINGS_SYNC_EVENT, onTelemetrySync)
    return () => {
      active = false
      window.removeEventListener(ONBOARDING_STATE_SYNC_EVENT, syncMilestone)
      window.removeEventListener('storage', syncMilestone)
      window.removeEventListener(TELEMETRY_SETTINGS_SYNC_EVENT, onTelemetrySync)
    }
  }, [force])

  const resolvedForce: ConsentMode | null = force ? (force === 'first' ? 'cn' : force) : null
  const mode: ConsentMode | null = resolvedForce ?? (dismissed ? null : resolveConsentCardMode(settings, milestoneReached))

  // 告知卡真正渲出来给用户看之后，才解锁本机排队的上报门（仅对默认开启地区会放行；opt-in 仍保持 enabled=false）。
  React.useEffect(() => {
    if (force || !mode || !settings || settings.disclosedAt || disclosedRef.current) return undefined
    const api = getDesktopBridge()?.settings?.telemetry
    if (!api?.markDisclosed) return undefined
    disclosedRef.current = true
    let active = true
    void api.markDisclosed().then((next) => {
      if (active && next) setSettings(next)
    }).catch(() => {
      disclosedRef.current = false
    })
    return () => { active = false }
  }, [force, mode, settings])

  const answer = async (accepted: boolean): Promise<void> => {
    const activeMode = mode
    if (!activeMode) return
    setDismissed(true)
    if (activeMode === 'scope') markAgentConsentScopeAsked()
    if (!hasAskedAgentConsent()) markAgentConsentAsked()

    if (force) return
    const api = getDesktopBridge()?.settings?.telemetry
    if (!api) return
    try {
      if (!settings?.disclosedAt && !disclosedRef.current && api.markDisclosed) {
        disclosedRef.current = true
        await api.markDisclosed().catch(() => undefined)
      }
      const next = accepted
        ? await api.set({ enabled: true, contentEnabled: activeMode === 'us' ? true : includeConversations })
        : await api.set({ enabled: false })
      setSettings(next)
      notifyTelemetrySettingsChanged()
    } catch {
      /* ignore */
    }
  }

  if (!mode) return <></>

  const title = mode === 'cn' || mode === 'us'
    ? t('agentPanelV4.consent.titleCn')
    : mode === 'opt-in'
      ? t('agentPanelV4.consent.titleAsk')
      : t('agentPanelV4.consent.scopeTitle')

  const collectsText = mode === 'us'
    ? t('agentPanelV4.consent.collectsWithConversations')
    : t('agentPanelV4.consent.collects')

  const showFactsGrid = mode !== 'scope'
  const showConversationCheckbox = mode !== 'us'
  const showFooter = mode !== 'scope'

  return (
    <div
      data-v4-block="consent"
      data-v4-consent-mode={mode}
      className="mt-3 flex flex-col gap-2.5 rounded-nomi border border-nomi-line bg-nomi-paper p-3.5 text-left"
    >
      <p className="text-body-sm font-semibold text-nomi-ink">{title}</p>

      {mode === 'scope' ? (
        <p className="text-caption leading-relaxed text-nomi-ink-80">{t('agentPanelV4.consent.scopeBody')}</p>
      ) : null}

      {showFactsGrid ? (
        <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2.5 gap-y-1.5 text-caption leading-relaxed">
          <span className="font-medium text-nomi-success-ink">{t('agentPanelV4.consent.collectsLabel')}</span>
          <span className="text-nomi-ink-80">{collectsText}</span>
          <span className="font-medium text-nomi-ink-60">{t('agentPanelV4.consent.excludesLabel')}</span>
          <span className="text-nomi-ink-80">{t('agentPanelV4.consent.excludes')}</span>
        </div>
      ) : null}

      {showConversationCheckbox ? (
        <div className="rounded-nomi-sm bg-nomi-ink-05 px-2.5 py-2">
          <DesignCheckbox
            size="xs"
            checked={includeConversations}
            onChange={(event) => setIncludeConversations(event.currentTarget.checked)}
            data-v4-consent-conversation-checkbox=""
            label={(
              <span className="flex flex-col gap-0.5 text-caption leading-snug">
                <span className="text-nomi-ink">{t('agentPanelV4.consent.includeConversations')}</span>
                <span className="text-nomi-ink-60">{t('agentPanelV4.consent.includeConversationsHint')}</span>
              </span>
            )}
          />
        </div>
      ) : null}

      {showFooter ? (
        <p className="text-caption leading-relaxed text-nomi-ink-60">{t('agentPanelV4.consent.footer')}</p>
      ) : null}

      {mode === 'opt-in' ? (
        <div className="grid grid-cols-2 gap-2 pt-0.5">
          <DesignButton
            type="button"
            size="xs"
            variant="default"
            className="w-full"
            data-v4-consent-decline=""
            onClick={() => { void answer(false) }}
          >
            {t('agentPanelV4.consent.decline')}
          </DesignButton>
          <DesignButton
            type="button"
            size="xs"
            variant="default"
            className="w-full"
            data-v4-consent-accept=""
            onClick={() => { void answer(true) }}
          >
            {t('agentPanelV4.consent.accept')}
          </DesignButton>
        </div>
      ) : (
        <div className="flex items-center gap-2 pt-0.5">
          <div className="min-w-0 flex-1">
            <DesignButton
              type="button"
              size="xs"
              variant="subtle"
              data-v4-consent-settings=""
              aria-label={t('agentPanelV4.consent.settingsLinkHint')}
              title={t('agentPanelV4.consent.settingsLinkHint')}
              onClick={openTelemetrySettings}
              className="px-1.5 text-caption text-nomi-accent hover:underline"
            >
              {t('agentPanelV4.consent.settingsLink')}
            </DesignButton>
          </div>
          <DesignButton
            type="button"
            size="xs"
            variant="filled"
            data-v4-consent-accept=""
            onClick={() => { void answer(true) }}
          >
            {t('agentPanelV4.consent.gotIt')}
          </DesignButton>
        </div>
      )}
    </div>
  )
}
