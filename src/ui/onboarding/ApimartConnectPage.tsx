import React, { type JSX } from 'react'
import { IconChevronUp, IconClipboard, IconExternalLink } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { useApimartVerification } from './useApimartVerification'
import { assertNever } from '../../../electron/shared/contracts/remoteState'
import { FirstShotOffer } from '../../workbench/ai/firstFilm/FirstShotOffer'
import { useShotAwaitingModel } from '../../workbench/ai/firstFilm/shotAwaitingModel'
import type { CanvasConnectShot } from './apimartCanvasConnectShot'
import { usePendingContentDeepLink } from '../../workbench/library/libraryContentDeepLink'
import { lazyWithChunkBoundary } from '../chunkBoundary'
import { ApimartCheckCard } from './ApimartCheckCard'
import {
  ICON_TIERS,
  ICON_TIER_CLASSES,
  IconActionButton,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  WorkbenchButton,
} from '../../design'
import { modalInputLayerCovers } from '../../design/modalInputLayer'
import { isMacPlatform, platformModifier } from '../../design/platformShortcut'
import { cn } from '../../utils/cn'
import { ShellFrame } from '../app-shell/shell/ShellFrame'
import { ShellTopBar } from '../app-shell/shell/ShellTopBar'
import {
  APIMART_MIRROR_DOMAINS,
  APIMART_REGISTER_URL,
  buildApimartMirrorUrl,
  buildApimartUrl,
  openExternalUrlWithDebounce,
  openModelSettingsHome,
  persistApimartOpenedAt,
  readApimartOpenedAt,
} from './apimartConnectRoute'
import {
  useOnboardingModelAvailability,
} from './onboardingModelAvailability'

import { ApimartWaitingBanner } from './ApimartWaitingBanner'
import { ApimartStatusNotice } from './ApimartStatusNotice'
import { textEntryKey } from '../../design/textEntry'

// 片子要用整套预览画法：单独一块，页面先出字，画面随后到。
const FilmLastFrame = lazyWithChunkBoundary('i18n:studio.firstFilm', () => import('../../workbench/onboarding/FilmLastFrame'))

const LINK = 'inline-flex cursor-pointer items-center gap-1 border-0 bg-transparent p-0 font-inherit font-normal text-nomi-accent hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-nomi-ink'

export function ApimartConnectPage({
  originLabel,
  canvasShot,
  focusNonce = 0,
  onBack,
  onSaved,
  onOpenSettings,
}: {
  originLabel: string
  canvasShot?: CanvasConnectShot
  focusNonce?: number
  onBack: () => void
  onSaved: () => void
  onOpenSettings?: () => void
}): JSX.Element {
  const { t } = useTranslation()
  const pendingDeepLink = usePendingContentDeepLink()
  React.useEffect(() => {
    if (pendingDeepLink) onBack()
  }, [pendingDeepLink, onBack])
  const { apimartCounts } = useOnboardingModelAvailability()
  const pageRef = React.useRef<HTMLElement | null>(null)
  const shotAwaiting = useShotAwaitingModel()
  const [cantOpenExpanded, setCantOpenExpanded] = React.useState(false)
  const [openedAt, setOpenedAt] = React.useState(readApimartOpenedAt)
  const verification = useApimartVerification(onSaved)
  const { stage, check: saveKey } = verification
  const lockingInput = stage === 'checking'
  const checking = verification.suffix !== '' && stage !== 'idle'
  const [showSteps, setShowSteps] = React.useState(false)
  const [error, setError] = React.useState('')
  const inputRef = React.useRef<HTMLInputElement | null>(null)
  const lastOpenedSiteAtRef = React.useRef(0)

  const openSite = (url: string): void => {
    if (openExternalUrlWithDebounce(url, lastOpenedSiteAtRef)) {
      setOpenedAt(lastOpenedSiteAtRef.current)
      persistApimartOpenedAt(lastOpenedSiteAtRef.current)
    }
  }
  const errorId = React.useId()

  function stageFeedback(): { notice: JSX.Element | null; retryOnEnter?: () => void; invalid?: boolean } {
    const { received, retry } = verification
    const checks = { account: received?.accountBalance, token: received?.keyQuota ?? null, counts: apimartCounts }
    switch (stage) {
      case 'idle':
        return { notice: null }
      case 'checking':
      case 'passed':
        return { notice: <ApimartCheckCard {...checks} stage={stage} /> }
      case 'topup':
      case 'keyQuota':
        return { notice: <ApimartCheckCard {...checks} stage={stage} recheck={retry} />, retryOnEnter: retry }
      case 'offline':
      case 'keychain':
        return { notice: <ApimartStatusNotice id={errorId} kind={stage} onAction={retry} />, retryOnEnter: retry, invalid: stage === 'keychain' }
      case 'format':
      case 'invalid':
        return {
          notice: <ApimartStatusNotice id={errorId} kind={stage} onAction={() => openExternalUrlWithDebounce(buildApimartUrl('/keys'), lastOpenedSiteAtRef)} />,
          invalid: true,
        }
      case 'unavailable':
        return { notice: <p role="alert" className="text-caption text-workbench-danger-ink">{t('onboardingProviders.apimartConnect.keyInput.unavailable')}</p> }
      default:
        return assertNever(stage)
    }
  }
  const { notice, retryOnEnter, invalid } = stageFeedback()

  React.useEffect(() => {
    if (focusNonce > 0) {
      inputRef.current?.focus()
    }
  }, [focusNonce])

  React.useEffect(() => {
    if (typeof window === 'undefined') return undefined
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      if (pageRef.current && modalInputLayerCovers(pageRef.current)) return
      event.preventDefault()
      onBack()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onBack])

  const platform = typeof navigator !== 'undefined' ? navigator.platform : ''
  const mod = platformModifier(platform)
  const pasteShortcut = isMacPlatform(platform) ? `${mod}V` : `${mod}+V`
  const pasteTooltip = t('onboardingProviders.apimartConnect.keyInput.pasteTooltip', {
    shortcut: pasteShortcut,
  })

  const handlePasteButtonClick = React.useCallback(async (): Promise<void> => {
    if (lockingInput) return
    try {
      const clipboardText =
        typeof navigator !== 'undefined' && navigator.clipboard?.readText
          ? await navigator.clipboard.readText()
          : ''
      const trimmed = clipboardText.trim()
      if (!trimmed) {
        setError(t('onboardingProviders.apimartConnect.keyInput.pasteEmpty', { shortcut: pasteShortcut }))
        inputRef.current?.focus()
        return
      }
      setError('')
      if (inputRef.current) inputRef.current.value = ''
      await saveKey(trimmed)
    } catch {
      setError(t('onboardingProviders.apimartConnect.keyInput.pasteEmpty', { shortcut: pasteShortcut }))
      inputRef.current?.focus()
    }
  }, [lockingInput, pasteShortcut, saveKey, t])

  const steps = [
    { id: 'signup', label: t('onboardingProviders.apimartConnect.steps.signup.label'), note: t('onboardingProviders.apimartConnect.steps.signup.note') },
    {
      id: 'topup',
      label: t('onboardingProviders.apimartConnect.steps.topup.label'),
      note: <>{t('onboardingProviders.apimartConnect.steps.topup.note')}<span className="inline-block">{t('onboardingProviders.apimartConnect.steps.topup.refund')}</span></>,
    },
    { id: 'createKey', label: t('onboardingProviders.apimartConnect.steps.createKey.label'), note: t('onboardingProviders.apimartConnect.steps.createKey.note') },
  ]
  const rightColumn = (
    <div className="flex min-w-0 flex-col font-normal" data-apimart-right>
      <h1 className="m-0 whitespace-pre-line text-display font-semibold leading-[40px] text-nomi-ink" data-apimart-claim>
        {t('onboardingProviders.apimartConnect.title')}
      </h1>

      {checking && <button type="button" aria-expanded={showSteps} className="mt-4 self-start text-caption text-nomi-ink-60"
        onClick={() => setShowSteps((open) => !open)}>
        {showSteps ? '⌄ ' : '› '}{t(showSteps ? 'modelSetup.apimartVerification.expanded' : 'modelSetup.apimartVerification.collapsed')}
      </button>}
      {(!checking || showSteps) && <ol className={cn('m-0 flex list-none flex-col gap-[18px] p-0 [@container_(max-width:1220px)]:gap-3.5', checking ? 'mt-3' : 'mt-7 [@container_(max-width:1220px)]:mt-[22px]')} data-apimart-steps>
        {steps.map(({ id, label, note }, index) => (
          <li key={id} className="flex gap-4" data-apimart-step={id}>
            <span aria-hidden="true" className="inline-flex size-6 shrink-0 items-center justify-center rounded-pill bg-nomi-ink-10 text-body-sm font-semibold tabular-nums text-nomi-ink">{index + 1}</span>
            <div className="min-w-0">
              <span className="block text-title font-semibold leading-6 text-nomi-ink">{label}</span>
              <span className="block text-body leading-[22px] text-nomi-ink-60">{note}</span>
            </div>
          </li>
        ))}
      </ol>}

      {!checking && <div className="mt-7 flex flex-col gap-3 [@container_(max-width:1220px)]:mt-[22px]">
        {openedAt > 0 ? (
          <ApimartWaitingBanner at={openedAt} reopen={() => openSite(APIMART_REGISTER_URL)}
            toggle={() => setCantOpenExpanded((value) => !value)} expanded={cantOpenExpanded} />
        ) : (
          <div className="flex flex-wrap items-center gap-3.5" data-apimart-cta-row>
            <WorkbenchButton
              variant="primary"
              className="h-11 rounded-pill px-[22px] text-body font-semibold"
              onClick={() => openSite(APIMART_REGISTER_URL)}
              data-apimart-open-site
            >
              {t('onboardingProviders.apimartConnect.openSite')}
              <IconExternalLink aria-hidden="true" />
            </WorkbenchButton>
            <button
              type="button"
              aria-expanded={cantOpenExpanded}
              onClick={() => setCantOpenExpanded((prev) => !prev)}
              data-apimart-cant-open-toggle
              className={cn(LINK, 'text-body-sm', ICON_TIER_CLASSES.corner)}
            >
              {t('onboardingProviders.apimartConnect.cantOpenTrigger')}
              {cantOpenExpanded ? <IconChevronUp aria-hidden="true" /> : null}
            </button>
          </div>
        )}

        {cantOpenExpanded ? (
          <div
            className="flex flex-col gap-1.5 rounded-nomi-sm bg-nomi-ink-05 px-3 py-2.5"
            data-apimart-cant-open-panel
          >
            <span className="text-body-sm font-semibold text-nomi-ink">
              {t('onboardingProviders.apimartConnect.cantOpen.heading')}
            </span>
            <span className="text-caption font-normal text-nomi-ink-60">
              {t('onboardingProviders.apimartConnect.cantOpen.lead')}
            </span>
            {APIMART_MIRROR_DOMAINS.map((domain) => (
              <div key={domain} className="flex items-center gap-2 text-body-sm">
                <span className="font-nomi-mono font-normal text-nomi-ink">{domain}</span>
                <button
                  type="button"
                  onClick={() => openSite(buildApimartMirrorUrl(domain))}
                  data-apimart-mirror={domain}
                  className={cn(LINK, 'text-caption', ICON_TIER_CLASSES.corner)}
                >
                  {t('onboardingProviders.apimartConnect.cantOpen.openMirror')}
                  <IconExternalLink aria-hidden="true" />
                </button>
              </div>
            ))}
            <p className="m-0 text-caption font-normal leading-relaxed text-nomi-ink-60">
              {t('onboardingProviders.apimartConnect.cantOpen.deviceNote')}{' '}
              <button
                type="button"
                onClick={() => openModelSettingsHome({ scrollToNetwork: true })}
                data-apimart-proxy-settings
                className={cn(LINK, 'whitespace-nowrap text-caption')}
              >
                {t('onboardingProviders.apimartConnect.cantOpen.proxyAction')}
              </button>
            </p>
          </div>
        ) : null}

        <p className="m-0 text-body-sm leading-5 text-nomi-ink-60" data-apimart-invite>
          {t('onboardingProviders.apimartConnect.inviteNote')}
        </p>
      </div>}

      <div className={cn('flex flex-col gap-2', checking ? 'mt-3' : 'mt-7 [@container_(max-width:1220px)]:mt-5')} data-apimart-key-section>
        <label hidden={checking} htmlFor="apimart-connect-key-input" className="text-body leading-[22px] text-nomi-ink">
          {t('onboardingProviders.apimartConnect.keyInput.label')}
        </label>
        <div className="flex items-center gap-2">
          <input
            ref={inputRef}
            id="apimart-connect-key-input"
            type="password"
            defaultValue=""
            autoComplete="off"
            disabled={lockingInput}
            aria-invalid={error || invalid ? true : undefined}
            aria-describedby={error || invalid ? errorId : undefined}
            placeholder={checking ? t('modelSetup.apimartVerification.maskedKey', { suffix: verification.suffix }) : t('onboardingProviders.apimartConnect.keyInput.placeholder')}
            onChange={() => {
              if (stage !== 'idle') verification.reset()
              if (error) setError('')
            }}
            onPaste={(event) => {
              const pasted = event.clipboardData.getData('text')
              if (pasted.trim()) {
                event.preventDefault()
                event.currentTarget.value = ''
                setError('')
                void saveKey(pasted)
              }
            }}
            onKeyDown={(event) => {
              if (textEntryKey(event) === 'submit') {
                event.preventDefault()
                if (!event.currentTarget.value && (checking || retryOnEnter)) {
                  retryOnEnter?.()
                  return
                }
                const value = event.currentTarget.value
                event.currentTarget.value = ''
                setError('')
                void saveKey(value)
              }
            }}
            className={cn(
              'h-10 min-w-0 flex-1 rounded-field border bg-nomi-paper px-3.5 font-nomi-sans text-body font-normal text-nomi-ink disabled:cursor-wait',
              checking ? 'placeholder:text-nomi-ink' : 'placeholder:text-nomi-ink-40',
              error || invalid ? 'border-workbench-danger' : 'border-nomi-ink-40',
            )}
          />
          <TooltipProvider delayDuration={200} disableHoverableContent>
            <Tooltip>
              <TooltipTrigger asChild>
                <IconActionButton
                  size={40}
                  icon={<IconClipboard size={ICON_TIERS.tool.size} stroke={ICON_TIERS.tool.stroke} aria-hidden="true" />}
                  aria-label={pasteTooltip}
                  disabled={lockingInput}
                  onClick={() => {
                    void handlePasteButtonClick()
                  }}
                  data-apimart-paste-button
                  className="!size-10 shrink-0 rounded-field bg-nomi-ink-05 text-nomi-ink hover:bg-nomi-ink-10"
                />
              </TooltipTrigger>
              <TooltipContent side="top">{pasteTooltip}</TooltipContent>
            </Tooltip>
          </TooltipProvider>
        </div>
        {notice}
        {error ? (
          <p id={errorId} role="alert" className="m-0 text-caption font-normal text-workbench-danger-ink" data-apimart-key-error>
            {error}
          </p>
        ) : null}
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <p data-apimart-return-line className="m-0 break-words text-body-sm leading-5 text-nomi-ink-60">
            {shotAwaiting
              ? t('onboardingProviders.apimartConnect.returnToSentence')
              : t('modelSetup.apimartVerification.returnLine', { origin: originLabel })}
          </p>
          {!lockingInput && (
            <WorkbenchButton
              size="sm"
              variant="text"
              className="text-body-sm font-normal leading-5 text-nomi-accent hover:underline"
              data-apimart-other-provider
              onClick={() => {
                onBack()
                openModelSettingsHome()
              }}
            >
              {t('onboardingProviders.apimartConnect.otherProvider')}
            </WorkbenchButton>
          )}
        </div>
      </div>
    </div>
  )

  return (
    <div className="h-screen w-full min-h-0 bg-nomi-chrome">
      <ShellFrame
        topBar={
          <ShellTopBar
            workspaceMode={null}
            peerBreadcrumb={{
              originLabel,
              currentLabel: t('onboardingProviders.apimartConnect.pageTitle'),
              onBack,
            }}
            onOpenSettings={onOpenSettings}
          />
        }
      >
        <main
          ref={pageRef}
          className="nomi-apimart-connect-page flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto [container-type:inline-size] rounded-panel bg-nomi-paper font-nomi-sans text-body-sm leading-normal text-nomi-ink antialiased ring-1 ring-nomi-line-soft"
          data-apimart-connect-page
        >
          <div className="mx-auto my-auto grid w-full max-w-[1520px] shrink-0 grid-cols-[minmax(0,1fr)_minmax(0,520px)] items-center gap-x-[88px] px-12 py-8 [@container_(max-width:1220px)]:grid-cols-[minmax(0,1fr)_minmax(0,440px)] [@container_(max-width:1220px)]:gap-x-12 [@container_(max-width:1220px)]:px-8 [@container_(max-width:1220px)]:py-7 [@container_(max-width:850px)]:grid-cols-1 [@container_(max-width:850px)]:gap-y-6">
            <div className="flex min-w-0 items-center gap-9">
              {!canvasShot && (
                <React.Suspense fallback={<div className="w-[300px] shrink-0 [@container_(max-width:1220px)]:hidden" />}>
                  <FilmLastFrame width={300} className="shrink-0 [@container_(max-width:1220px)]:hidden" />
                </React.Suspense>
              )}
              <div className="min-w-0" data-apimart-cost>
                <FirstShotOffer asked={shotAwaiting} canvasShot={canvasShot} size="page" />
              </div>
            </div>
            {rightColumn}
          </div>
        </main>
      </ShellFrame>
    </div>
  )
}
