import { type ComponentProps, type ContextType, type JSX, type MouseEvent, type ReactNode, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'

import { assertNever } from '../../../../electron/shared/contracts/remoteState'
import type { ModelCatalogStatus } from '../../../config/modelCatalogStatus'
import {
  NOMI_OVERLAY_Z_INDEX,
  NomiSelect,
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
import { SubtitleChoices, VideoOutputSwitch } from './controls/VoiceOutputs'
import { isVoiceVideoOutput, subtitleChoices, type ParameterEdits } from './controls/voiceOutputModel'
import { numberPresentation, panelOrder } from './controls/parameterPresentation'
import { ParameterOptionGroup, ParameterPanelGroup, type ParameterNotice } from './controls/ParameterControlBody'
import { NODE_SCROLL_REGION_CLASS_NAME } from './nodeScrollRegionClassName'
import { PANEL_MAX_WIDTH, type ParameterPanelPlacement } from './parameterPanelPlacement'

import { ComposerSendButton } from './ComposerSendButton'
import { ComposerBarYieldContext } from './composerBarYield'
import { AdvancedSettingsIconButton } from './controls/AdvancedSettings'
import { NodePromptToolCluster } from './NodePromptToolCluster'
import type { ComposerFooterSlots } from './InlineParameterBar'

/** 同组紧排，组间才留空。字幕的两个文档格式独立勾选，每次只写当前格式。 */
type PanelWiring = Omit<ComponentProps<typeof ParameterPanelGroup>, 'control' | 'notice'> & {
  onParameterControlsChange?: (edits: ParameterEdits) => void
}

function panelGroups(controls: readonly DynamicModelControl[], wiring: PanelWiring, notices?: Readonly<Record<string, ParameterNotice>>) {
  const { onParameterControlsChange, ...single } = wiring
  const hasSource = controls.some(item => item.key.startsWith('include_source_'))
  const groups: { kind: 'numbers' | 'outputs' | 'choice'; key: string; children: JSX.Element[] }[] = []
  const append = (kind: typeof groups[number]['kind'], key: string, row: JSX.Element) => {
    const previous = groups.at(-1)
    if (kind !== 'choice' && previous?.kind === kind) previous.children.push(row)
    else groups.push({ kind, key, children: [row] })
  }
  for (const control of [...controls].sort((a, b) => panelOrder(a) - panelOrder(b))) {
    const key = control.key
    if (isVoiceVideoOutput(control)) {
      append('outputs', key, <VideoOutputSwitch key={key} control={control} {...single} />)
      continue
    }
    const formats = subtitleChoices(control, controls)
    if (formats && onParameterControlsChange) {
      if (formats[0] === control) append('outputs', key, <SubtitleChoices key={key} formats={formats}
        hasSource={hasSource} meta={single.meta} onParameterControlsChange={onParameterControlsChange} />)
      continue
    }
    append(numberPresentation(control)?.kind === 'range' ? 'numbers' : 'choice', key,
      <ParameterPanelGroup key={key} control={control} notice={notices?.[key]} {...single} />)
  }
  return groups.map(group => group.kind === 'choice' ? group.children[0] : (
    <div key={group.key} className="flex min-w-0 flex-col" data-parameter-stack={group.kind}>{group.children}</div>
  ))
}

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
  panelInit: ParameterPanelPlacement | null
  summaryBoardAnchor?: string
  modeChoices?: readonly { id: string; label: string; limitTip?: string }[]
  modeLabel?: string
  activeModeId?: string
  onModeSelect?: (id: string) => void
  panelControls: readonly DynamicModelControl[]
  controlNotices?: Readonly<Record<string, ParameterNotice>>
  controlWiring: PanelWiring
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
        width: panelInit?.width,
        maxWidth: `min(${PANEL_MAX_WIDTH}px, calc(100vw - 16px))`,
        overflowWrap: 'anywhere',
        boxShadow: 'var(--workbench-shadow-pop)',
      }}
    >
      <div
        className={cn(NODE_SCROLL_REGION_CLASS_NAME, 'flex flex-col gap-2 overflow-y-auto overscroll-contain rounded-nomi-lg p-3')}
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
        {panelGroups(panelControls, controlWiring, controlNotices)}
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

function stripSendDisabledTarget(
  send: NonNullable<ComposerFooterSlots['send']>,
): ComponentProps<typeof ComposerSendButton> {
  const { disabledTarget, queue, ...rest } = send
  void disabledTarget
  void queue
  return rest
}

/** 底栏后半组的工具、状态和发送动作，宽度让位由 InlineParameterBar 的统一尺子决定。 */
export function ComposerFooterActions({ footer, yieldContext, advanced, showConnect, pausedSentence, sendDisabled, modelTarget }: {
  footer: ComposerFooterSlots
  yieldContext: ContextType<typeof ComposerBarYieldContext>
  advanced?: { open: boolean; changed: boolean; onToggle: () => void }
  showConnect: boolean
  pausedSentence?: string
  sendDisabled: boolean
  modelTarget?: { onHover: (hovered: boolean) => void; onClick: () => void }
}): JSX.Element {
  const { t } = useTranslation()
  const sendConfig = footer.send
  return (
    <>
      {footer.tools || advanced ? (
        <NodePromptToolCluster compact={footer.singleLine} ariaLabel={footer.toolsLabel ?? t('generationCommon.composerBarV1.promptTools')}>
          {footer.tools}
          {advanced ? <AdvancedSettingsIconButton {...advanced} /> : null}
        </NodePromptToolCluster>
      ) : null}
      <ComposerBarYieldContext.Provider value={yieldContext}>{footer.trailing}</ComposerBarYieldContext.Provider>
      <span data-yield-action className="contents">
        {showConnect ? (
          <ComposerFooterConnectButton connectTooltip={footer.connectTooltip} onConnectModel={footer.onConnectModel} />
        ) : (
          <ComposerBarYieldContext.Provider value={yieldContext}>
            {sendConfig ? (
              <ComposerSendButton
                {...stripSendDisabledTarget(sendConfig)}
                {...(pausedSentence ? { title: pausedSentence } : {})}
                disabled={sendDisabled}
                onDisabledHoverChange={modelTarget ? modelTarget.onHover : sendConfig.onDisabledHoverChange}
                onDisabledClick={modelTarget ? modelTarget.onClick : sendConfig.onDisabledClick}
              />
            ) : null}
          </ComposerBarYieldContext.Provider>
        )}
      </span>
    </>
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
