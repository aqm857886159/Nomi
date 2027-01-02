// 上两次没等到画面就结束了、这一次关了硬件加速打开时，项目库顶上那一条。
// 发不发日志由他点：走现成的反馈卡，卡里看得到清单、再点发送才发。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconX } from '@tabler/icons-react'
import { ICON_TIERS, WorkbenchButton, WorkbenchIconButton } from '../../design'
import { cn } from '../../utils/cn'
import { getDesktopBridge } from '../../desktop/bridge'
import { openFeedbackFor } from '../community/FeedbackButton'
import { LIBRARY_STRIP_SURFACE } from './HotfixBanner'

export function StartupRescueBanner(): JSX.Element | null {
  const { t } = useTranslation()
  const [rescue, setRescue] = React.useState<{ offerLogs: boolean } | null>(null)
  const [blocked, setBlocked] = React.useState(false)
  const bridge = getDesktopBridge()?.startupRescue

  React.useEffect(() => {
    let live = true
    void bridge?.get().then((next) => { if (live) setRescue(next) })
    return () => { live = false }
  }, [bridge])

  if (!rescue || !bridge) return null
  const message = t('appShell.startupRescue.message')
  const sendLogs = (): void => {
    void bridge.logsAsked()
    setRescue({ offerLogs: false })
    openFeedbackFor({ intent: 'problem', stage: 'other', errorKind: 'startup-rescue', summary: message })
  }
  const reopen = (): void => {
    void bridge.reopenNormally().then((result) => setBlocked(!result.ok))
  }
  return (
    <section
      className={cn('shrink-0 flex flex-wrap items-center gap-3 px-4 py-2.5', LIBRARY_STRIP_SURFACE)}
      aria-label={message}
      data-startup-rescue-banner
    >
      <span className="min-w-0 flex-1 basis-64 text-body-sm font-semibold text-nomi-ink">{blocked ? t('appShell.startupRescue.busy') : message}</span>
      {rescue.offerLogs ? <WorkbenchButton variant="text" size="sm" className="shrink-0" onClick={sendLogs}>{t('appShell.startupRescue.sendLogs')}</WorkbenchButton> : null}
      <WorkbenchButton size="sm" className="shrink-0" onClick={reopen}>{t('appShell.startupRescue.reopen')}</WorkbenchButton>
      <WorkbenchIconButton size="sm" label={t('common.close')} icon={<IconX {...ICON_TIERS.corner} />} onClick={() => { void bridge.dismiss(); setRescue(null) }} className="shrink-0 border-0 bg-transparent" />
    </section>
  )
}
