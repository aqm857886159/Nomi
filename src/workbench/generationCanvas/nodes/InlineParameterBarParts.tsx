import { type JSX, type MouseEvent, type ReactNode, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { IconChevronDown } from '@tabler/icons-react'

import { assertNever } from '../../../../electron/shared/contracts/remoteState'
import type { ModelCatalogStatus } from '../../../config/modelCatalogStatus'
import {
  NomiSelect,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  WorkbenchButton,
  type NomiSelectOption,
} from '../../../design'
import { cn } from '../../../utils/cn'
import { shouldReduceMotion } from '../../../design/motion'
import { openApimartConnect } from '../../../ui/onboarding/apimartConnectRoute'

export function revealInScrollParent(el: HTMLElement): void {
  let scroller: HTMLElement | null = el.parentElement
  while (scroller) {
    const overflowY = getComputedStyle(scroller).overflowY
    if ((overflowY === 'auto' || overflowY === 'scroll') && scroller.scrollHeight > scroller.clientHeight + 1) break
    scroller = scroller.parentElement
  }
  if (!scroller) return
  const box = el.getBoundingClientRect()
  const view = scroller.getBoundingClientRect()
  const viewTop = view.top + scroller.clientTop
  const viewBottom = viewTop + scroller.clientHeight
  if (box.bottom <= viewBottom + 0.5 && box.top >= viewTop - 0.5) return
  const delta = box.height > scroller.clientHeight ? box.top - viewTop : box.bottom > viewBottom ? box.bottom - viewBottom : box.top - viewTop
  scroller.scrollBy({ top: delta, behavior: shouldReduceMotion() ? 'auto' : 'smooth' })
}

export function InlineParameterSummaryTrigger({
  text,
  fullSummaryText,
  emptySummaryText,
  summaryIconNode,
  summaryBoardAnchor,
  staticSummary,
  hasPanel,
  panelOpen,
  onTogglePanel,
  triggerRef,
  summaryTextRef,
  fitCandidates,
  wrap,
  yielding,
}: {
  text: string
  fullSummaryText: string
  emptySummaryText: string
  summaryIconNode: ReactNode
  summaryBoardAnchor?: string
  staticSummary: boolean
  hasPanel: boolean
  panelOpen: boolean
  onTogglePanel: () => void
  triggerRef: RefObject<HTMLButtonElement | null>
  summaryTextRef: RefObject<HTMLSpanElement | null>
  fitCandidates: boolean
  wrap: boolean
  yielding: boolean
}): JSX.Element | null {
  const { t } = useTranslation()
  if (staticSummary) {
    return (
      <span
        data-parameter-summary={text}
        data-parameter-summary-static="true"
        data-board={summaryBoardAnchor ?? 'bar.params'}
        data-yield-item=""
        title={fullSummaryText}
        aria-label={fullSummaryText}
        className="inline-flex h-7 shrink-0 items-center gap-1 rounded-pill border border-nomi-line bg-nomi-ink-05 pl-2.5 pr-2.5 text-caption text-nomi-ink-80 min-w-0"
      >
        {summaryIconNode}
        <span ref={summaryTextRef} className="min-w-0 truncate">{text}</span>
      </span>
    )
  }
  if (!hasPanel) return null
  return (
    <WorkbenchButton
      ref={triggerRef}
      variant="text"
      size="sm"
      iconTier="corner"
      data-parameter-summary={text}
      data-board={summaryBoardAnchor ?? 'bar.params'}
      data-yield-item=""
      aria-label={t('generationCommon.parameters.generationParameters')}
      aria-expanded={panelOpen}
      title={(fitCandidates ? fullSummaryText : text) || t('generationCommon.parameters.generationParameters')}
      onClick={onTogglePanel}
      className={cn(
        'inline-flex items-center gap-1 h-7 pl-2.5 pr-2 rounded-pill border border-nomi-line bg-nomi-ink-05',
        fitCandidates || wrap || yielding ? 'shrink-0' : 'shrink',
        'justify-between text-caption text-nomi-ink-80 cursor-pointer min-w-0 font-normal',
        'hover:border-nomi-ink-20 focus:outline-none focus-visible:border-nomi-ink-40',
      )}
      style={fitCandidates || wrap || yielding ? undefined : { maxWidth: 240 }}
    >
      {summaryIconNode}
      <span ref={summaryTextRef} className="min-w-0 truncate" style={{ maxWidth: wrap || fitCandidates || yielding ? 'none' : 240 }}>
        {text || emptySummaryText}
      </span>
      <IconChevronDown
        className={cn(
          'shrink-0 text-nomi-ink-40 pointer-events-none transition-transform',
          panelOpen && 'rotate-180',
        )}
        aria-hidden
      />
    </WorkbenchButton>
  )
}

function handleComposerApimartConnect(event: MouseEvent<HTMLButtonElement>): void {
  event.preventDefault()
  event.stopPropagation()
  openApimartConnect()
}

export function CatalogStatusNote({
  content,
  modelCatalogStatus,
}: {
  content: JSX.Element
  modelCatalogStatus: { status: ModelCatalogStatus; message: string }
}): JSX.Element {
  switch (modelCatalogStatus.status) {
    case 'stale_kept':
      return (
        <div className="flex min-w-0 flex-col gap-1">
          {content}
          <span role="status" data-model-catalog-stale="true" title={modelCatalogStatus.message} className="min-w-0 break-words text-micro text-nomi-warning">
            {modelCatalogStatus.message}
          </span>
        </div>
      )
    case 'api_unreachable':
    case 'incomplete':
      if (!modelCatalogStatus.message) return content
      return (
        <div className="flex min-w-0 flex-col gap-1">
          {content}
          <span role="status" data-model-catalog-error="true" title={modelCatalogStatus.message} className="min-w-0 break-words text-micro text-nomi-danger-ink">
            {modelCatalogStatus.message}
          </span>
        </div>
      )
    case 'loading':
    case 'catalog_empty':
    case 'kind_empty':
    case 'ready':
      return content
    default:
      return assertNever(modelCatalogStatus.status)
  }
}

export function ComposerFooterConnectButton({ connectTooltip }: { connectTooltip?: string }): JSX.Element {
  const { t } = useTranslation()
  return (
    <TooltipProvider delayDuration={150}>
      <Tooltip>
        <TooltipTrigger asChild>
          <WorkbenchButton
            variant="primary"
            className="shrink-0 rounded-pill px-3.5 font-semibold"
            data-bar-segment="generate"
            data-board="entry.composer-connect"
            data-composer-connect="true"
            onClick={handleComposerApimartConnect}
          >
            {t('onboardingProviders.entries.connectModel')}
          </WorkbenchButton>
        </TooltipTrigger>
        <TooltipContent side="top" align="end" data-composer-connect-tooltip="true">
          {connectTooltip ?? t('onboardingProviders.entries.composerTooltipGeneric')}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}

export function EmptyModelCatalogControl({
  status,
  hideModel,
  wrap,
  options,
  onModelPick,
  modelTitle,
  modelHighlight = false,
}: {
  status: ModelCatalogStatus
  hideModel: boolean
  wrap: boolean
  options: NomiSelectOption[]
  onModelPick: (id: string) => void
  modelTitle?: string
  modelHighlight?: boolean
}): JSX.Element {
  const { t } = useTranslation()
  const selectClass = cn('shrink-0 text-nomi-ink-60', modelHighlight && 'border-nomi-warning ring-2 ring-nomi-warning/35')
  switch (status) {
    case 'loading':
      return (
        <span
          aria-hidden="true"
          data-model-chip-loading="true"
          className="inline-flex h-7 w-28 items-center rounded-full border border-nomi-line bg-nomi-ink-05 animate-pulse"
        />
      )
    case 'catalog_empty':
    case 'kind_empty':
      return !hideModel ? (
        <NomiSelect
          ariaLabel={t('generationCommon.parameters.model')}
          placeholder={t('onboardingProviders.entries.modelChipEmpty')}
          title={modelTitle}
          triggerMaxWidth={wrap ? 260 : 200}
          className={selectClass}
          value=""
          options={options}
          onChange={onModelPick}
        />
      ) : (
        <WorkbenchButton
          size="sm"
          variant="primary"
          className="shrink-0 rounded-pill px-3 font-semibold"
          data-board="entry.composer-connect"
          data-composer-connect="true"
          onClick={handleComposerApimartConnect}
        >
          {t('onboardingProviders.entries.connectModel')}
        </WorkbenchButton>
      )
    case 'api_unreachable':
    case 'incomplete':
    case 'stale_kept':
    case 'ready':
      return !hideModel ? (
        <NomiSelect
          ariaLabel={t('generationCommon.parameters.model')}
          placeholder={t('onboardingProviders.entries.modelChipEmpty')}
          title={modelTitle}
          triggerMaxWidth={wrap ? 260 : 200}
          className={selectClass}
          value=""
          options={options}
          onChange={onModelPick}
        />
      ) : <></>
    default:
      return assertNever(status)
  }
}
