import { type ComponentProps, type JSX, type MouseEvent, type ReactNode, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'

import { assertNever } from '../../../../electron/shared/contracts/remoteState'
import type { ModelCatalogStatus } from '../../../config/modelCatalogStatus'
import {
  NOMI_OVERLAY_Z_INDEX,
  NomiSelect,
  NomiSkeleton,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  WorkbenchButton,
  type NomiSelectOption,
} from '../../../design'
import { cn } from '../../../utils/cn'
import { openApimartConnect } from '../../../ui/onboarding/apimartConnectRoute'
import type { DynamicModelControl } from './controls/parameterControlModel'
import { ParameterOptionGroup, ParameterPanelGroup, type ParameterNotice } from './controls/ParameterControlBody'
import { NODE_SCROLL_REGION_CLASS_NAME } from './nodeScrollRegionClassName'
import { PANEL_W } from './parameterPanelPlacement'

export function InlineParameterPanelSurface({
  panelRef,
  panelInit,
  summaryBoardAnchor,
  modeChoices,
  modeLabel,
  activeModeId,
  onModeSelect,
  panelControls,
  controlNotices,
  controlWiring,
  hasProvider,
  providerValue,
  providerOptions,
  onProviderPick,
  panelFooter,
}: {
  panelRef: RefObject<HTMLDivElement | null>
  panelInit: { left: number; top: number; maxHeight: number | undefined; side: 'above' | 'below'; measured: boolean } | null
  summaryBoardAnchor?: string
  modeChoices?: readonly { id: string; label: string; limitTip?: string }[]
  modeLabel?: string
  activeModeId?: string
  onModeSelect?: (id: string) => void
  panelControls: readonly DynamicModelControl[]
  controlNotices?: Readonly<Record<string, ParameterNotice>>
  controlWiring: Omit<ComponentProps<typeof ParameterPanelGroup>, 'control' | 'notice'>
  hasProvider: boolean
  providerValue: string
  providerOptions: readonly { value: string; label: string }[]
  onProviderPick: (value: string) => void
  panelFooter?: ReactNode
}): JSX.Element {
  const { t } = useTranslation()
  return (
    <div
      ref={panelRef}
      role="group"
      aria-label={t('generationCommon.parameters.panel')}
      data-agent-parameter-panel="true"
      data-board={summaryBoardAnchor === 'layers.composer-cell' ? 'layers.params-panel' : 'params.panel'}
      className="nokey fixed rounded-nomi-lg border border-nomi-line bg-nomi-paper"
      style={{
        zIndex: NOMI_OVERLAY_Z_INDEX.popover,
        left: panelInit?.left,
        ...(panelInit?.measured ? {} : { visibility: 'hidden' as const }),
        ...(panelInit?.side === 'above' && panelInit.measured ? { bottom: panelInit.top } : { top: panelInit?.top }),
        width: PANEL_W,
        maxWidth: 'calc(100vw - 16px)',
        boxShadow: 'var(--workbench-shadow-pop)',
      }}
    >
      <div
        className={cn(NODE_SCROLL_REGION_CLASS_NAME, 'flex flex-col gap-3 overflow-y-auto overscroll-contain rounded-nomi-lg p-3')}
        style={{ maxHeight: panelInit?.maxHeight }}
      >
        {modeChoices?.length && onModeSelect ? (
          <div className="flex flex-col gap-1.5" data-agent-generation-mode="true">
            <div className="text-micro font-semibold leading-none text-nomi-ink-40">{modeLabel || t('generationCommon.parameters.generationMode')}</div>
            <ParameterOptionGroup
              ariaLabel={modeLabel || t('generationCommon.parameters.generationMode')}
              value={activeModeId ?? ''}
              rawOptions={modeChoices.map((choice) => ({ value: choice.id, text: choice.label, ...(choice.limitTip ? { hint: choice.limitTip } : {}) }))}
              onChange={onModeSelect}
            />
          </div>
        ) : null}
        {panelControls.map((control) => (
          <ParameterPanelGroup key={control.key} control={control} notice={controlNotices?.[control.key]} {...controlWiring} />
        ))}
        {hasProvider ? (
          <div className="flex flex-col gap-1.5">
            <div className="text-micro font-semibold leading-none text-nomi-ink-40">{t('generationCommon.parameters.provider')}</div>
            <ParameterOptionGroup
              ariaLabel={t('generationCommon.parameters.provider')}
              value={providerValue}
              rawOptions={providerOptions.map((o) => ({ value: o.value, text: o.label }))}
              onChange={onProviderPick}
              requestedPurpose="provider"
            />
          </div>
        ) : null}
        {panelFooter ? <div className="border-t border-nomi-line-soft pt-2 text-micro text-nomi-ink-40" data-parameter-panel-footer="true">{panelFooter}</div> : null}
      </div>
    </div>
  )
}

function handleComposerApimartConnect(event: MouseEvent<HTMLButtonElement>, onConnectModel = openApimartConnect): void {
  event.preventDefault()
  event.stopPropagation()
  onConnectModel()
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

export function ComposerFooterConnectButton({ connectTooltip, onConnectModel }: { connectTooltip?: string; onConnectModel?: () => void }): JSX.Element {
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
            onClick={event => handleComposerApimartConnect(event, onConnectModel)}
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
  onConnectModel,
  status,
  hideModel,
  wrap,
  options,
  onModelPick,
  modelTitle,
  modelHighlight = false,
}: {
  onConnectModel?: () => void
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
        <NomiSkeleton
          aria-hidden="true"
          data-model-chip-loading="true"
          radius="xl"
          className="inline-flex h-7 w-28 rounded-full border border-nomi-line"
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
          onChange={onConnectModel ?? onModelPick}
        />
      ) : (
        <WorkbenchButton
          size="sm"
          variant="primary"
          className="shrink-0 rounded-pill px-3 font-semibold"
          data-board="entry.composer-connect"
          data-composer-connect="true"
          onClick={event => handleComposerApimartConnect(event, onConnectModel)}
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
