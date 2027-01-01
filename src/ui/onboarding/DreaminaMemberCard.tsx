/**
 * 即梦会员（dreamina 官方 CLI）接入卡。
 *
 * 让「有即梦高级会员、没别的 API key」的用户也能用自己的会员积分在 Nomi 跑 Seedance 2.0 视频
 * ——接得多是为了没渠道的用户也用得上（包容性），不与深度冲突。
 *
 * 设备码 OAuth 登录：扫码确认 → 用会员积分生成。诚实标门槛：生成需「高级会员 / maestro vip」这一特定档
 * （非任意即梦会员，光充积分不行）——非会员明示，不让用户点了干等（D4 effect-first / 诚实交付）。
 */
import React, { type JSX } from 'react'
import { dreaminaConnectionUsable, MODEL_ACCESS_ENTRY, type CatalogConnectionStatus, type DreaminaStatus as DreaminaRuntimeStatus } from '../../../electron/shared/contracts/modelAccessCapabilities'
import { useTranslation } from 'react-i18next'
import { IconExternalLink, IconCircleCheck, IconQrcode, IconDownload, IconCopy, IconCheck } from '@tabler/icons-react'
import { VENDOR_LOGOS } from '../../assets/vendor-logos'
import { DesignButton, ICON_TIERS, VendorLogoImage } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'
import { logRendererWarn } from '../../desktop/rendererLog'
import { FoldableModelCard } from './FoldableModelCard'

export type DreaminaStatus = DreaminaRuntimeStatus & { connectionStatus?: CatalogConnectionStatus }
type DeviceFlow = { verificationUri: string; userCode: string; deviceCode: string; expiresAt: string }

type DreaminaMemberCardProps = {
  /** 连接状态由父组件统一 fetch 后下传（单一来源，见 plan §4.1）；null = 不显（加载中/老 preload）。 */
  status: DreaminaStatus | null
  /** 安装/登录/退出后冒泡，父组件重查 + 重新分桶。 */
  onChanged: () => void
  onOpenDetails?: () => void
  detailMode?: boolean
}

export function DreaminaMemberCard({ status, onChanged, onOpenDetails, detailMode = false }: DreaminaMemberCardProps): JSX.Element | null {
  const { t } = useTranslation()
  const dreamina = getDesktopBridge()?.dreamina
  const [busy, setBusy] = React.useState(false)
  const [flow, setFlow] = React.useState<DeviceFlow | null>(null)
  const [polling, setPolling] = React.useState(false)
  const [copied, setCopied] = React.useState(false)
  const [error, setError] = React.useState('')
  const cancelPoll = React.useRef(false)

  React.useEffect(() => () => { cancelPoll.current = true }, [])

  // 加载中 / 老 preload（无 dreamina 口）：整卡不显，避免坏入口。
  if (!dreamina || !status) return null

  const handleInstall = async () => {
    setBusy(true); setError('')
    try {
      const r = await dreamina.install()
      if (r.ok) { onChanged() }
      else setError(r.message)
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }

  const syncDreaminaVendorEnabled = async (enabled: boolean) => {
    try {
      await getDesktopBridge()?.modelCatalog?.upsertVendor?.({
        key: 'dreamina',
        name: t('onboardingProviders.dreamina.name'),
        enabled,
      })
    } catch (error) {
      // 目录同步失败不阻塞登录态反馈
      logRendererWarn('dreamina-vendor-sync-failed', undefined, error)
    }
  }

  const runPollLoop = async (deviceCode: string) => {
    cancelPoll.current = false
    setPolling(true)
    try {
      // checklogin 单次最多阻塞 ~60s；循环续查直到成功/出错/用户取消（设备码有效期内）。
      for (let i = 0; i < 8 && !cancelPoll.current; i += 1) {
        const r = await dreamina.loginPoll(deviceCode)
        if (r.status === 'success') { await syncDreaminaVendorEnabled(true); setFlow(null); onChanged(); return }
        if (r.status === 'error') { setError(r.message); return }
        // pending → 继续下一轮
      }
      if (!cancelPoll.current) setError(t('onboardingProviders.dreamina.loginTimeout'))
    } finally { setPolling(false) }
  }

  const handleLogin = async () => {
    setBusy(true); setError('')
    try {
      const f = await dreamina.loginStart()
      setFlow(f)
      void runPollLoop(f.deviceCode)
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      if (/复用.*登录态|已登录|already logged in|already authenticated/i.test(message)) {
        await syncDreaminaVendorEnabled(true)
        onChanged()
      } else {
        setError(message)
      }
    } finally { setBusy(false) }
  }

  const handleLogout = async () => {
    cancelPoll.current = true
    setBusy(true); setError('')
    try { await dreamina.logout(); await syncDreaminaVendorEnabled(false); setFlow(null); onChanged() }
    catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }

  const handleCopyLink = () => {
    if (!flow) return
    void navigator.clipboard.writeText(flow.verificationUri).then(() => {
      setCopied(true); window.setTimeout(() => setCopied(false), 1600)
    })
  }

  const checking = status.connectionStatus === 'checking'
  const unverified = status.connectionStatus === 'unknown' || (!status.connectionStatus && status.loggedIn === null)
  const connected = status.connectionStatus === 'ready' || (!status.connectionStatus && dreaminaConnectionUsable(status) === true)
  const nonMember = status.loggedIn === true && status.notMaestroVip
  const loggedIn = connected || nonMember
  const cardStatus = connected ? 'ok' : 'todo'
  const statusLabel = checking
    ? t('common.checking')
    : unverified
      ? t('onboardingProviders.dreamina.status.unverified')
      : connected
        ? t('onboardingProviders.dreamina.status.loggedIn')
        : !status.installed
          ? t('onboardingProviders.dreamina.status.notInstalled')
          : nonMember
            ? t('onboardingProviders.dreamina.status.notPremium')
            : t('onboardingProviders.dreamina.status.loginRequired')

  return (
    <FoldableModelCard
      dataAccessEntry={MODEL_ACCESS_ENTRY.dreaminaOauth}
      glyph={<VendorLogoImage src={VENDOR_LOGOS.dreamina} className="size-full" />}
      glyphTone="logo"
      name={t('onboardingProviders.dreamina.name')}
      subtitle={t('onboardingProviders.dreamina.subtitle')}
      status={cardStatus}
      statusLabel={statusLabel}
      defaultExpanded={false}
      onOpenDetails={onOpenDetails}
      detailMode={detailMode}
    >
      {(checking || unverified) && !flow ? (
        <DesignButton type="button" size="sm" variant="subtle" onClick={onChanged} disabled={checking} className="w-full">
          {t('common.retry')}
        </DesignButton>
      ) : !status.installed && !connected ? (
        <>
          <div className="text-caption text-nomi-ink-60 leading-4">
            {t('onboardingProviders.dreamina.installDescription')}
          </div>
          <DesignButton
            type="button"
            size="sm"
            variant="filled"
            onClick={handleInstall}
            loading={busy}
            disabled={busy}
            className="w-full"
            leftSection={<IconDownload size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} />}
          >
            {busy ? t('onboardingProviders.dreamina.installing') : t('onboardingProviders.dreamina.install')}
          </DesignButton>
          <div className="text-micro text-nomi-ink-30">{t('onboardingProviders.dreamina.officialSource')}</div>
        </>
      ) : flow ? (
        /* 设备码登录中：显链接 + 验证码 */
        <>
          <div className="flex items-start gap-2 rounded-nomi-sm border border-nomi-line bg-nomi-paper px-3 py-2.5">
            <IconQrcode size={ICON_TIERS.tool.size} stroke={ICON_TIERS.tool.stroke} className="shrink-0 mt-0.5 text-nomi-accent" />
            <div className="min-w-0">
              <div className="text-body-sm font-semibold text-nomi-ink">{t('onboardingProviders.dreamina.authorizeTitle')}</div>
              <div className="text-caption text-nomi-ink-60 mt-0.5">
                {t('onboardingProviders.dreamina.authorizeBeforePremium')}
                <strong>{t('onboardingProviders.dreamina.premiumMembership')}</strong>
                {t('onboardingProviders.dreamina.authorizeAfterPremium')}
              </div>
            </div>
          </div>
          <DesignButton
            type="button"
            size="sm"
            variant="default"
            onClick={() => window.open(flow.verificationUri, '_blank', 'noopener')}
            className="w-full"
            rightSection={<IconExternalLink size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} />}
          >
            {t('onboardingProviders.dreamina.openAuthorizePage')}
          </DesignButton>
          <div className="flex items-center gap-2">
            <div className="flex-1 text-caption text-nomi-ink-60">{t('onboardingProviders.dreamina.verificationCode')} <code className="text-nomi-ink font-mono">{flow.userCode.slice(0, 12)}…</code></div>
            <DesignButton
              type="button"
              size="xs"
              variant="subtle"
              onClick={handleCopyLink}
              leftSection={copied ? <IconCheck size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} /> : <IconCopy size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} />}
            >
              {copied ? t('onboardingProviders.dreamina.copied') : t('onboardingProviders.dreamina.copyLink')}
            </DesignButton>
          </div>
          <div className="text-caption text-nomi-ink-40">{polling ? t('onboardingProviders.dreamina.waitingAuthorize') : t('onboardingProviders.dreamina.authorizePending')}</div>
          <DesignButton
            type="button"
            size="xs"
            variant="subtle"
            onClick={() => { cancelPoll.current = true; setFlow(null) }}
            className="self-start text-nomi-ink-60 hover:text-workbench-danger-ink"
          >
            {t('onboardingProviders.dreamina.cancel')}
          </DesignButton>
        </>
      ) : loggedIn ? (
        /* 已登录。注意：user_credit 成功 ≠ 能生成（「not maestro vip」只在生成时才报），故这里**不承诺**
           能出片，始终诚实标门槛——避免给非会员账号误报「可以出片」（D4）。 */
        <>
          <div className="flex items-start gap-2 rounded-nomi-sm bg-nomi-ink-05 px-3 py-2.5">
            <IconCircleCheck size={ICON_TIERS.tool.size} stroke={ICON_TIERS.tool.stroke} className="shrink-0 mt-0.5 text-workbench-success-ink" />
            <div className="min-w-0">
              <div className="text-body-sm font-semibold text-nomi-ink">
                {t('onboardingProviders.dreamina.loggedInTitle')}
                {status.totalCredit != null ? <span className="text-nomi-ink-60 font-normal"> {t('onboardingProviders.dreamina.credits', { count: status.totalCredit })}</span> : null}
              </div>
              <div className="text-caption text-nomi-ink-60 mt-0.5">
                {t('onboardingProviders.dreamina.loggedInBeforePremium')}
                <strong>{t('onboardingProviders.dreamina.premiumMembership')}</strong>
                {t('onboardingProviders.dreamina.loggedInAfterPremium')}
              </div>
            </div>
          </div>
          <DesignButton
            type="button"
            size="xs"
            variant="subtle"
            onClick={handleLogout}
            disabled={busy}
            className="self-start text-nomi-ink-60 hover:text-workbench-danger-ink"
          >
            {t('onboardingProviders.dreamina.logout')}
          </DesignButton>
        </>
      ) : (
        /* 已装未登录 */
        <>
          <div className="text-caption text-nomi-ink-60 leading-4">
            {t('onboardingProviders.dreamina.loginBeforeRequirement')}
            <strong>{t('onboardingProviders.dreamina.premiumRequirement')}</strong>
            {t('onboardingProviders.dreamina.loginAfterRequirement')}
          </div>
          <DesignButton
            type="button"
            size="sm"
            variant="filled"
            onClick={handleLogin}
            loading={busy}
            disabled={busy}
            className="w-full"
            leftSection={<IconQrcode size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} />}
          >
            {busy ? t('onboardingProviders.dreamina.starting') : t('onboardingProviders.dreamina.login')}
          </DesignButton>
        </>
      )}

      {error ? <div className="text-caption text-workbench-danger-ink">{error}</div> : null}
    </FoldableModelCard>
  )
}
