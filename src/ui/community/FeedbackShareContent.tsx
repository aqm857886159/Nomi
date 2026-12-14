import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconArrowLeft, IconCheck, IconChevronRight, IconCopy, IconExternalLink } from '@tabler/icons-react'
import { DesignButton, ICON_TIERS } from '../../design'
import { logRendererWarn } from '../../desktop/rendererLog'
import { buildShareMessage, NOMI_COMMUNITY_LINKS } from './communityLinks'
import { FeedbackReportCard } from './FeedbackReportCard'
import { type FeedbackOpenRequest } from './feedbackTypes'

type Page = 'home' | 'feedback' | 'share'

function ActionRow({
  title,
  hint,
  external = false,
  onClick,
}: {
  title: string
  hint: string
  external?: boolean
  onClick: () => void
}): JSX.Element {
  return (
    <DesignButton
      type="button"
      size="xs"
      variant="subtle"
      onClick={onClick}
      className="!block !h-auto w-full !rounded-none !border-0 !px-3 !py-3 text-left text-nomi-ink hover:bg-nomi-ink-05 [&_.mantine-Button-inner]:!block [&_.mantine-Button-inner]:!h-auto [&_.mantine-Button-inner]:!w-full [&_.mantine-Button-label]:!block [&_.mantine-Button-label]:!h-auto [&_.mantine-Button-label]:!w-full [&_.mantine-Button-label]:!overflow-visible [&_.mantine-Button-label]:!whitespace-normal"
    >
      <span className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-3 text-left">
        <span className="min-w-0 space-y-1 [overflow-wrap:anywhere]">
          <span className="block text-body-sm font-medium leading-5 text-nomi-ink">{title}</span>
          <span className="block text-caption font-normal leading-4 text-nomi-ink-60">{hint}</span>
        </span>
        {external ? (
          <IconExternalLink size={ICON_TIERS.tool.size} stroke={ICON_TIERS.tool.stroke} className="shrink-0 text-nomi-ink-60" aria-hidden="true" />
        ) : (
          <IconChevronRight size={ICON_TIERS.tool.size} stroke={ICON_TIERS.tool.stroke} className="shrink-0 text-nomi-ink-60" aria-hidden="true" />
        )}
      </span>
    </DesignButton>
  )
}

function openExternal(url: string): void {
  window.open(url, '_blank', 'noopener,noreferrer')
}

function hasRequestContext(request: FeedbackOpenRequest | null): boolean {
  return Boolean(request?.intent || request?.stage || request?.surface)
}

function initialPageForRequest(request: FeedbackOpenRequest | null): Page {
  return hasRequestContext(request) ? 'feedback' : 'home'
}

export function FeedbackShareContent({
  request = null,
  onBackToAbout,
  page: controlledPage,
  onPageChange,
  hideHeader = false,
}: {
  request?: FeedbackOpenRequest | null
  /** 内嵌态下，从 home 页顶部「‹ 关于」返回设置「关于」区块首页。浮层态传空。 */
  onBackToAbout?: () => void
  page?: Page
  onPageChange?: (page: Page) => void
  hideHeader?: boolean
}): JSX.Element {
  const { t } = useTranslation()
  const [uncontrolledPage, setUncontrolledPage] = React.useState<Page>(() => initialPageForRequest(request))
  const [shareCopied, setShareCopied] = React.useState(false)
  const isControlled = controlledPage !== undefined
  const isControlledRef = React.useRef(isControlled)
  isControlledRef.current = isControlled
  const onPageChangeRef = React.useRef(onPageChange)
  onPageChangeRef.current = onPageChange

  const page = controlledPage ?? uncontrolledPage
  const setPage = React.useCallback((next: Page) => {
    if (!isControlledRef.current) setUncontrolledPage(next)
    onPageChangeRef.current?.(next)
  }, [])

  // 请求变化时重置到对应起点（失败面带上下文 → 直达反馈卡；否则落 home）。
  // 不依赖 controlledPage / onPageChange 的引用，避免受控切换 page 后 effect 重跑把页面弹回 home。
  const prevRequestRef = React.useRef(request)
  React.useEffect(() => {
    const requestChanged = prevRequestRef.current !== request
    prevRequestRef.current = request
    if (!requestChanged && isControlledRef.current && !hasRequestContext(request)) return
    setPage(initialPageForRequest(request))
    setShareCopied(false)
  }, [request, setPage])

  const shareMessage = React.useMemo(() => buildShareMessage(t('community.shareMessage')), [t])
  const handleShareCopy = React.useCallback(async () => {
    try {
      await navigator.clipboard.writeText(shareMessage)
      setShareCopied(true)
      window.setTimeout(() => setShareCopied(false), 1600)
    } catch (error) {
      // Clipboard permissions are optional; the message stays visible for manual copy.
      logRendererWarn('feedback-share-clipboard-copy-failed', undefined, error)
    }
  }, [shareMessage])

  return (
    <div data-feedback-share-content data-feedback-page={page}>
      {page === 'home' && !hideHeader ? (
        <div className="mb-3">
          {onBackToAbout ? (
            <DesignButton
              type="button"
              size="xs"
              variant="subtle"
              onClick={onBackToAbout}
              data-feedback-back="about"
              className="mb-2 text-nomi-ink-60 hover:text-nomi-ink"
              leftSection={<IconArrowLeft size={ICON_TIERS.tool.size} stroke={ICON_TIERS.tool.stroke} aria-hidden="true" />}
            >
              {t('about.feedbackShare')}
            </DesignButton>
          ) : null}
          <h2 className="m-0 text-body font-medium text-nomi-ink">{t('community.title')}</h2>
        </div>
      ) : null}

      {page === 'home' ? (
        <div className="space-y-4">
          <p className="m-0 text-body-sm leading-5 text-nomi-ink-60">{t('community.homeHint')}</p>
          <div className="min-w-0 overflow-hidden rounded-nomi-lg border border-nomi-line-soft bg-nomi-ink-05/40 divide-y divide-nomi-line-soft">
            <ActionRow
              title={t('community.reportProblem')}
              hint={t('community.reportProblemHint')}
              onClick={() => setPage('feedback')}
            />
            <ActionRow
              title={t('community.shareNomi')}
              hint={t('community.shareNomiHint')}
              onClick={() => setPage('share')}
            />
          </div>
          <p className="m-0 text-micro leading-4 text-nomi-ink-40">{t('community.trustLine')}</p>
        </div>
      ) : null}

      {page === 'share' ? (
        <div className="space-y-4">
          {!hideHeader ? (
            <>
              <DesignButton
                type="button"
                size="xs"
                variant="subtle"
                onClick={() => setPage('home')}
                className="text-nomi-ink-60 hover:text-nomi-ink"
                leftSection={<IconArrowLeft size={ICON_TIERS.tool.size} stroke={ICON_TIERS.tool.stroke} aria-hidden="true" />}
              >
                {t('community.back')}
              </DesignButton>
              <h2 className="m-0 text-body font-medium text-nomi-ink">{t('community.shareTitle')}</h2>
            </>
          ) : null}
          <p className="m-0 text-body-sm leading-5 text-nomi-ink-60">{t('community.shareHint')}</p>

          <div data-share-message className="rounded-nomi-lg border border-nomi-line-soft bg-nomi-ink-05/40 p-3">
            <p className="m-0 whitespace-pre-wrap break-words text-body-sm leading-5 text-nomi-ink-80">{shareMessage}</p>
            <div className="mt-3 flex justify-end">
              <DesignButton
                size="xs"
                variant={shareCopied ? 'light' : 'filled'}
                leftSection={shareCopied ? <IconCheck size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden="true" /> : <IconCopy size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden="true" />}
                onClick={() => void handleShareCopy()}
                data-share-copy
              >
                {shareCopied ? t('community.shareMessageCopied') : t('community.shareMessageCopy')}
              </DesignButton>
            </div>
          </div>

          <div className="min-w-0 overflow-hidden rounded-nomi-lg border border-nomi-line-soft bg-nomi-ink-05/40 divide-y divide-nomi-line-soft">
            <ActionRow external title={t('community.website')} hint={NOMI_COMMUNITY_LINKS.website} onClick={() => openExternal(NOMI_COMMUNITY_LINKS.website)} />
            <ActionRow external title={t('community.github')} hint={NOMI_COMMUNITY_LINKS.github} onClick={() => openExternal(NOMI_COMMUNITY_LINKS.github)} />
          </div>
        </div>
      ) : null}

      {page === 'feedback' ? (
        <div className="space-y-4">
          {!hideHeader ? (
            <DesignButton
              type="button"
              size="xs"
              variant="subtle"
              onClick={() => setPage('home')}
              className="text-nomi-ink-60 hover:text-nomi-ink"
              leftSection={<IconArrowLeft size={ICON_TIERS.tool.size} stroke={ICON_TIERS.tool.stroke} aria-hidden="true" />}
            >
              {t('community.back')}
            </DesignButton>
          ) : null}
          <FeedbackReportCard request={request} />
        </div>
      ) : null}
    </div>
  )
}
