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
import { assertNever } from '../../../../electron/shared/contracts/remoteState'
import type { TelemetrySettingsView } from '../../../../electron/shared/contracts/telemetry'
import { DesignButton, DesignCheckbox } from '../../../design'
import { logRendererWarn } from '../../../desktop/rendererLog'
import { cn } from '../../../utils/cn'
import {
  hasReachedFirstConsentMilestone,
  ONBOARDING_STATE_SYNC_EVENT,
  resolveConsentCardMode,
  type ConsentMode,
  type ForceConsentMode,
} from '../../onboarding/onboardingState'
import {
  applyTelemetryChoice,
  markTelemetryDisclosedInStore,
  useTelemetryStore,
} from '../../settings/telemetryStore'

function openTelemetrySettings(): void {
  window.dispatchEvent(new CustomEvent('nomi-open-settings', { detail: { tab: 'general', section: 'telemetry' } }))
}

export function V4ConsentCard({
  /** 实验室用：跳过主进程判断，强制渲染指定形态。生产路径不传。 */
  force,
  /** 输入框上方有下一步卡、对话区被压矮时才要求露全；开场页什么都没放时照旧。 */
  wholeOnly = false,
}: {
  force?: ForceConsentMode
  wholeOnly?: boolean
}): JSX.Element {
  const { t } = useTranslation()
  const { viewState } = useTelemetryStore({ enabled: !force })
  const [milestoneReached, setMilestoneReached] = React.useState<boolean>(() => hasReachedFirstConsentMilestone())
  const [includeConversations, setIncludeConversations] = React.useState(false)
  const [dismissed, setDismissed] = React.useState(false)
  const disclosedRef = React.useRef(false)
  // 「显示」和「记已告知」分开判：
  //   · 显示（只在下面放着下一步卡时挑）：整张露出来，否则整块不露。卡比对话区还高时占到九成就露，否则永远看不到。
  //   · 记已告知：按上面那个尺度露着时上边和下边都进过屏幕（不必同时），并且连着露满 1 秒。
  const [card, setCard] = React.useState<HTMLDivElement | null>(null)
  const [seenWhole, setWhole] = React.useState(() => typeof IntersectionObserver === 'undefined')
  const [read, setRead] = React.useState(() => typeof IntersectionObserver === 'undefined')
  const shown = !wholeOnly || Boolean(force) || seenWhole
  React.useEffect(() => {
    if (!card || force || typeof IntersectionObserver === 'undefined') return undefined
    const edges = { top: false, bottom: false }
    let dwell: ReturnType<typeof setTimeout> | undefined
    const leave = (): void => {
      clearTimeout(dwell)
      dwell = undefined
    }
    const watcher = new IntersectionObserver(
      (entries) => {
        const seen = entries.at(-1)
        if (!seen) return
        const { boundingClientRect: whole, intersectionRect: part } = seen
        const tall = whole.height
        // 每次现找：面板节点会在各页之间挪，挂上观察时它可能还没进文档，量不到样式。
        let area: HTMLElement | null = card.parentElement
        while (area && !/auto|scroll/.test(getComputedStyle(area).overflowY)) area = area.parentElement
        const room = area?.clientHeight ?? seen.rootBounds?.height ?? tall
        // 放不下的那一种留一成余量：滚到最底时下方有内边距，卡占不满整个对话区。
        const fits = tall <= room
        const show = tall > 0 && part.height >= (fits ? tall * 0.98 : room * 0.9)
        setWhole(show)
        if (!show) return leave()
        edges.top ||= fits || part.top <= whole.top + 1
        edges.bottom ||= fits || part.bottom >= whole.bottom - 1
        if (edges.top && edges.bottom) dwell ??= setTimeout(() => setRead(true), 1000)
      },
      { threshold: Array.from({ length: 101 }, (_, step) => step / 100) },
    )
    watcher.observe(card)
    return () => {
      leave()
      watcher.disconnect()
    }
  }, [card, force])

  React.useEffect(() => {
    if (force) return undefined
    const syncMilestone = (): void => {
      setMilestoneReached(hasReachedFirstConsentMilestone())
    }
    syncMilestone()
    window.addEventListener(ONBOARDING_STATE_SYNC_EVENT, syncMilestone)
    window.addEventListener('storage', syncMilestone)
    return () => {
      window.removeEventListener(ONBOARDING_STATE_SYNC_EVENT, syncMilestone)
      window.removeEventListener('storage', syncMilestone)
    }
  }, [force])

  const settings: TelemetrySettingsView | null = (() => {
    switch (viewState.status) {
      case 'loading':
      case 'unavailable':
        return null
      case 'ready':
        return viewState.settings
      default:
        return assertNever(viewState)
    }
  })()

  const resolvedForce: ConsentMode | null = force ? (force === 'first' ? 'cn' : force) : null
  const mode: ConsentMode | null = resolvedForce ?? (dismissed ? null : resolveConsentCardMode(settings, milestoneReached))

  // 告知卡真正渲出来给用户看之后，才解锁本机排队的上报门（仅对默认开启地区会放行；opt-in 仍保持 enabled=false）。
  React.useEffect(() => {
    if (force || !read || !mode || !settings || settings.disclosedAt || disclosedRef.current) return undefined
    disclosedRef.current = true
    void markTelemetryDisclosedInStore().catch((error: unknown) => {
      void error
      disclosedRef.current = false
    })
    return undefined
  }, [force, mode, settings, read])

  const answer = async (accepted: boolean): Promise<void> => {
    const activeMode = mode
    if (!activeMode) return
    setDismissed(true)

    if (force) return
    try {
      if (!settings?.disclosedAt && !disclosedRef.current) {
        disclosedRef.current = true
        await markTelemetryDisclosedInStore().catch((error: unknown) => {
          void error
          disclosedRef.current = false
        })
      }
      await applyTelemetryChoice(
        accepted
          ? { enabled: true, contentEnabled: activeMode === 'us' ? true : includeConversations }
          : { enabled: false },
      )
    } catch (error: unknown) {
      logRendererWarn('telemetry-consent-update-failed', undefined, error)
      // Main-process write failed: do not silently discard the user's choice.
      setDismissed(false)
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
      ref={setCard}
      data-v4-block="consent"
      data-v4-consent-mode={mode}
      className={cn('mt-3 flex flex-col gap-2.5 rounded-nomi border border-nomi-line bg-nomi-paper p-3.5 text-left', !shown && 'invisible')}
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
