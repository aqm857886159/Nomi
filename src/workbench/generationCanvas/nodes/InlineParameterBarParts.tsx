import { type JSX } from 'react'
import { useTranslation } from 'react-i18next'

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
import { openApimartConnect, openModelSettingsHome } from '../../../ui/onboarding/apimartConnectRoute'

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
            onClick={(event) => {
              event.preventDefault()
              event.stopPropagation()
              openApimartConnect()
            }}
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
}: {
  status?: ModelCatalogStatus
  hideModel: boolean
  wrap: boolean
  options: NomiSelectOption[]
  onModelPick: (id: string) => void
}): JSX.Element {
  const { t } = useTranslation()
  if (status === 'loading') {
    return (
      <span
        aria-hidden="true"
        data-model-chip-loading="true"
        className="inline-flex h-7 w-28 items-center rounded-full border border-nomi-line bg-nomi-ink-05 animate-pulse"
      />
    )
  }
  return !hideModel ? (
    <NomiSelect
      ariaLabel={t('generationCommon.parameters.model')}
      placeholder={t('onboardingProviders.entries.modelChipEmpty')}
      triggerMaxWidth={wrap ? 260 : 200}
      className="shrink-0 text-nomi-ink-60"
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
      onClick={(event) => {
        event.preventDefault()
        event.stopPropagation()
        openModelSettingsHome()
      }}
    >
      {t('onboardingProviders.entries.connectModel')}
    </WorkbenchButton>
  )
}
