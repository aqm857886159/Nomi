import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconMarquee2 } from '@tabler/icons-react'
import { MAX_AREA_CHANGE_CHARACTERS } from '../../../../electron/shared/agentCapabilities/areaEdit'
import { cn } from '../../../utils/cn'
import { ICON_TIERS } from '../../../design'
import { notify } from '../../../ui/notificationPolicy'
import { AutoGrowTextarea } from '../../ai/composer/AutoGrowTextarea'
import { deriveGenerationModelCatalogStatus, findModelOptionByIdentifier, useGenerationModelOptionsState } from '../adapters/modelOptionsAdapter'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { ComposerAnchor } from '../nodes/composerAnchor'
import { defaultPatchForCatalogControl, parameterControlChangePatch } from '../nodes/controls/parameterControlModel'
import { useVendorMappingsReader } from '../nodes/controls/useChannelCreateBody'
import InlineParameterBar from '../nodes/InlineParameterBar'
import type { NodeComposerHost } from '../nodes/NodeGenerationComposer'
import { NODE_SCROLL_REGION_CLASS_NAME } from '../nodes/nodeScrollRegionClassName'
import { NODE_COMPOSER_WIDTH } from '../nodes/nodeSizing'
import { CANVAS_LAYER } from '../reactFlow/canvasLayerOrder'
import { useSendCostLowBalance } from '../spend/useSendCostLowBalance'
import { regionPixels, type PixelSize, type RegionRect } from '../../../../electron/shared/imageRegion'
import { REGION_TEXT_ATTRIBUTE } from './RegionEditLayer'
import { RegionEditNote } from './RegionEditNote'
import { pickRegionEditModel } from './regionEditModels'
import { stopRegionEditFirstDemo, useRegionEditFirstDemoForNode } from './regionEditFirstDemo'
import { regionDraftKey, updateRegionDraft, useRegionSourceSize, type RegionEditSessionView } from './regionEditSession'
import { useRegionEditOffer } from './useRegionEditOffer'

type Props = {
  node: GenerationCanvasNode
  session: RegionEditSessionView
  visualSize: { width: number; height: number }
  host: NodeComposerHost
}

/** 「改一块」的写字框：占生成框的位置，只有那一块的小图、一句话、模型和价钱。 */
export function RegionEditComposer({ node, session, visualSize, host }: Props): JSX.Element {
  const { t } = useTranslation()
  const { draft, view } = session
  const inFlow = host !== 'canvas'
  const anchorRef = React.useRef<HTMLDivElement>(null)
  const [feedback, setFeedback] = React.useState<string | null>(null)
  const report = React.useCallback((message: string) => {
    notify({ identity: `RegionEditComposer:${node.id}`, reason: 'interaction', message, level: 'inline', present: setFeedback })
  }, [node.id])

  const modelOptionsState = useGenerationModelOptionsState('image', 'image_edit')
  const readMappings = useVendorMappingsReader()
  const { options } = modelOptionsState
  const { choice, pick, controls, cost, busy, blocked, missing, send } = useRegionEditOffer({ node, draft, options, readMappings })
  const size = useRegionSourceSize(node)
  const demo = useRegionEditFirstDemoForNode(node.id, regionDraftKey(node), view.kind === 'draw' && !draft.rect && !draft.text)
  const demoPrompt: string = t('generationCommon.regionEdit.firstDemoPrompt')
  const demoShownText = demo ? demoPrompt.slice(0, demo.typedChars) : ''
  const models = React.useMemo(() => (choice?.kind === 'pick' ? choice.models.map((model) => model.option) : []), [choice])
  const lowBalance = useSendCostLowBalance(cost.vendorKey, cost.quote, { idle: !busy })
  const setMeta = (patch: Record<string, unknown>): void => {
    if (pick) updateRegionDraft(node, { meta: { ...pick.meta, ...patch } })
  }

  return (
    <ComposerAnchor
      inFlow={inFlow}
      anchorRef={anchorRef}
      visualSize={visualSize}
      className={cn('generation-canvas-v2-node__composer nokey', inFlow ? 'w-full' : 'absolute', !inFlow && 'group-data-[dragging=true]/canvas:invisible')}
      data-composer-host={host}
      style={{ cursor: 'default', userSelect: 'auto', touchAction: 'auto', ...(inFlow ? null : { zIndex: CANVAS_LAYER.nodeComposer }) }}
    >
      {feedback ? <p role="status" className="m-0 px-2 py-1 text-caption text-nomi-ink-60">{feedback}</p> : null}
      <div
        data-region-composer=""
        className={cn(
          'generation-canvas-v2-node__composer-card',
          NODE_SCROLL_REGION_CLASS_NAME,
          'relative flex min-w-0 flex-col gap-1.5 overflow-hidden rounded-nomi border border-nomi-line bg-nomi-paper p-3 shadow-nomi-md',
          inFlow && 'mx-auto',
        )}
        style={{ width: NODE_COMPOSER_WIDTH, ...(inFlow ? { maxWidth: '100%' } : {}) }}
      >
        <div className="flex min-w-0 items-start gap-3">
          <RegionCrop
            url={node.result?.url ?? ''}
            rect={draft.rect ?? demo?.rect ?? null}
            size={session.size}
            isDemo={!draft.rect && Boolean(demo)}
          />
          <div className="relative flex min-w-0 flex-1">
            <AutoGrowTextarea
              // 图上画完框，光标就落到这里（`RegionEditLayer` 按这个记号找）。
              {...{ [REGION_TEXT_ATTRIBUTE]: node.id }}
              aria-label={t('generationCommon.regionEdit.placeholder')}
              placeholder={demo ? '' : t(!draft.rect && view.kind === 'edited' ? 'generationCommon.regionEdit.placeholderAgain' : 'generationCommon.regionEdit.placeholder')}
              value={draft.text}
              maxLength={MAX_AREA_CHANGE_CHARACTERS}
              maxHeight={114}
              readOnly={busy}
              onKeyDown={() => stopRegionEditFirstDemo()}
              onChange={(event) => updateRegionDraft(node, { text: event.target.value })}
              className={cn(NODE_SCROLL_REGION_CLASS_NAME, 'min-h-14 w-full p-0 text-body-sm leading-[1.6] text-nomi-ink placeholder:text-nomi-ink-40')}
            />
            {demo && !draft.text ? (
              <span
                aria-hidden="true"
                data-region-demo-text=""
                data-board="region-edit-demo.ghost-prompt"
                className="pointer-events-none absolute inset-0 select-none text-body-sm leading-[1.6] text-nomi-ink-40"
              >
                {demoShownText}
                {demoShownText ? <span className="ml-px inline-block h-[1em] w-[1.5px] translate-y-[2px] bg-nomi-ink-40 align-baseline" /> : null}
              </span>
            ) : null}
          </div>
        </div>
        <RegionEditNote blocked={blocked} />
        <InlineParameterBar
          modelOptions={models}
          modelCatalogStatus={deriveGenerationModelCatalogStatus('image', modelOptionsState)}
          renderedControls={controls}
          selectedModelOption={pick?.option ?? null}
          archetype={null}
          meta={pick?.meta ?? {}}
          modelMenuHeading={t('generationCommon.regionEdit.onlyThese')}
          onModelChange={(value, vendor) => {
            const option = findModelOptionByIdentifier(models, value, vendor)
            const model = choice?.kind === 'pick' ? choice.models.find((candidate) => candidate.option === option) : undefined
            if (model) updateRegionDraft(node, { meta: pickRegionEditModel(node, model, options, size).meta })
          }}
          onCatalogControlChange={(control, value) => setMeta(defaultPatchForCatalogControl({ ...control, defaultValue: value }))}
          onParameterControlChange={(control, value) => setMeta(parameterControlChangePatch(control, value))}
          footer={{
            className: 'mt-auto pt-1',
            singleLine: true,
            trailing: demo ? (
              <span
                data-region-demo-hint=""
                data-board="region-edit-demo.stop-hint"
                className="mr-1.5 select-none whitespace-nowrap text-caption text-nomi-ink-40"
              >
                {t('generationCommon.regionEdit.firstDemoHint')}
              </span>
            ) : undefined,
            send: {
              title: missing ?? t('generationCommon.regionEdit.send'),
              busy,
              ariaLabel: t('generationCommon.regionEdit.send'),
              cost: cost.description ? {
                credits: cost.hudEstimate ?? cost.credits,
                description: cost.description,
                unit: cost.unit,
                unitOptions: cost.unitOptions,
                unitMenuHeading: cost.unitMenuHeading,
                unitMenuAriaLabel: cost.unitMenuAriaLabel,
                unitSwitchAriaLabel: cost.unitSwitchAriaLabel,
                onUnitChange: cost.onUnitChange,
              } : undefined,
              lowBalance,
              attrs: cost.source ? { 'data-price-source': cost.source } : undefined,
              disabled: missing !== undefined,
              onClick: (event) => {
                event.stopPropagation()
                setFeedback(null)
                void send().catch((error: unknown) => report(error instanceof Error && error.message ? error.message : t('generationCommon.regionEdit.failed')))
              },
            },
            connectTooltip: t('onboardingProviders.entries.composerTooltipImage'),
          }}
        />
      </div>
    </ComposerAnchor>
  )
}

const CROP_WIDTH = 200
const CROP_HEIGHT = 56

/** 框住的那一块，按原图比例放进 200 × 56 里：看得清是哪只手、哪一行字。 */
export function RegionCrop({ url, rect, size, isDemo = false }: {
  url: string
  rect: RegionRect | null
  size: PixelSize | null
  isDemo?: boolean
}): JSX.Element {
  const { t } = useTranslation()
  if (!rect || !size || !url) {
    return (
      <span className="grid size-14 shrink-0 place-items-center rounded-nomi-sm border border-dashed border-nomi-ink-40 text-nomi-ink-40" aria-hidden data-region-crop="empty">
        <IconMarquee2 size={ICON_TIERS.tool.size} stroke={ICON_TIERS.tool.stroke} />
      </span>
    )
  }
  const box = regionPixels(rect, size)
  const scale = Math.min(CROP_WIDTH / box.width, CROP_HEIGHT / box.height)
  return (
    <span className="relative shrink-0 overflow-hidden rounded-nomi-sm bg-nomi-ink-05" style={{ width: box.width * scale, height: box.height * scale }} data-region-crop={isDemo ? 'demo' : 'filled'}>
      <img
        src={url}
        alt={t('generationCommon.regionEdit.crop')}
        draggable={false}
        className="absolute max-w-none select-none"
        style={{ width: size.width * scale, height: size.height * scale, left: -box.x * scale, top: -box.y * scale }}
      />
    </span>
  )
}
