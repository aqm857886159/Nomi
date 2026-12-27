import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconInfoCircle, IconMarquee2 } from '@tabler/icons-react'
import { cn } from '../../../utils/cn'
import { ICON_TIERS } from '../../../design'
import { notify } from '../../../ui/notificationPolicy'
import { AutoGrowTextarea } from '../../ai/composer/AutoGrowTextarea'
import { deriveGenerationModelCatalogStatus, findModelOptionByIdentifier, useGenerationModelOptionsState } from '../adapters/modelOptionsAdapter'
import { isGenerationNodeBusy } from '../components/canvasProductionScope'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { ComposerAnchor } from '../nodes/composerAnchor'
import { defaultPatchForCatalogControl, parameterControlChangePatch } from '../nodes/controls/parameterControlModel'
import { useVendorMappingsReader } from '../nodes/controls/useChannelCreateBody'
import InlineParameterBar from '../nodes/InlineParameterBar'
import type { NodeComposerHost } from '../nodes/NodeGenerationComposer'
import { NODE_SCROLL_REGION_CLASS_NAME } from '../nodes/nodeScrollRegionClassName'
import { NODE_COMPOSER_WIDTH } from '../nodes/nodeSizing'
import { CANVAS_LAYER } from '../reactFlow/canvasLayerOrder'
import { confirmAndRunNode } from '../runner/generationRunController'
import { useRegionEditCost } from '../spend/useSendCost'
import { useSendCostLowBalance } from '../spend/useSendCostLowBalance'
import { freezeRegionEdit, regionPixels, type PixelSize, type RegionRect } from './regionEdit'
import { REGION_TEXT_ATTRIBUTE } from './RegionEditLayer'
import { chooseRegionEdit, pickRegionEditModel, regionEditControls, regionEditModelToAdd } from './regionEditModels'
import { peekRegionBefore, updateRegionDraft, useRegionSourceSize, type RegionEditSessionView } from './regionEditSession'

const MAX_TEXT = 2000
const WHOLE: RegionRect = { x: 0, y: 0, width: 1, height: 1 }
/** 只问价、不发送：圈图的内容不影响价，用一个不存在的地址占位，不为问价去画一张。 */
const PRICED_PAINT = (): string => 'nomi-local://asset/region-paint-price-placeholder.png'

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
  const size = useRegionSourceSize(node)
  const choice = React.useMemo(
    () => chooseRegionEdit({ node, meta: draft.meta, options, readMappings, size }),
    [draft.meta, node, options, readMappings, size],
  )
  const pick = choice.kind === 'pick' ? choice.pick : null
  const models = React.useMemo(() => (choice.kind === 'pick' ? choice.models.map((model) => model.option) : []), [choice])
  const controls = React.useMemo(() => (pick ? regionEditControls(pick) : []), [pick])

  const busy = isGenerationNodeBusy(node)
  const text = draft.text.trim()
  const priced = React.useMemo(() => {
    if (!pick) return null
    const request = freezeRegionEdit({ node, size, rect: WHOLE, text: '', meta: pick.meta, spec: pick.spec }, PRICED_PAINT)
    return typeof request === 'string' ? null : request
  }, [node, pick, size])
  const cost = useRegionEditCost(node, priced, { idle: !busy })
  const lowBalance = useSendCostLowBalance(cost.vendorKey, cost.quote, { idle: !busy })

  const blocked = choice.kind === 'none' ? t('generationCommon.regionEdit.addModel', { model: regionEditModelToAdd() })
    : choice.kind === 'size' ? t(choice.block === 'too-large' ? 'generationCommon.regionEdit.tooLarge' : 'generationCommon.regionEdit.tooSmall')
    : undefined
  const missing = blocked
    ?? (busy ? t('generationCommon.composer.generating')
      : !draft.rect || !session.size ? t('generationCommon.regionEdit.needBox')
      : !text ? t('generationCommon.regionEdit.needText')
      : undefined)

  const send = async (): Promise<void> => {
    if (missing || !pick || !draft.rect) return
    setFeedback(null)
    peekRegionBefore(null)
    try {
      // 发出去的圈图按量过的原图画（卡上记的大小只够判断收不收）。
      const request = freezeRegionEdit({ node, size: session.size, rect: draft.rect, text, meta: pick.meta, spec: pick.spec })
      if (typeof request === 'string') { report(t('generationCommon.regionEdit.failed')); return }
      await confirmAndRunNode(node.id, { initiator: 'user', regionEdit: request })
    } catch (error) {
      report(error instanceof Error && error.message ? error.message : t('generationCommon.regionEdit.failed'))
    }
  }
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
          <RegionCrop url={node.result?.url ?? ''} rect={draft.rect} size={session.size} />
          <AutoGrowTextarea
            // 图上画完框，光标就落到这里（`RegionEditLayer` 按这个记号找）。
            {...{ [REGION_TEXT_ATTRIBUTE]: node.id }}
            aria-label={t('generationCommon.regionEdit.placeholder')}
            placeholder={t(!draft.rect && view.kind === 'edited' ? 'generationCommon.regionEdit.placeholderAgain' : 'generationCommon.regionEdit.placeholder')}
            value={draft.text}
            maxLength={MAX_TEXT}
            maxHeight={114}
            readOnly={busy}
            onChange={(event) => updateRegionDraft(node, { text: event.target.value })}
            className={cn(NODE_SCROLL_REGION_CLASS_NAME, 'min-h-14 min-w-0 flex-1 p-0 text-body-sm leading-[1.6] text-nomi-ink placeholder:text-nomi-ink-40')}
          />
        </div>
        <p className="m-0 flex min-w-0 items-start gap-1 text-micro leading-snug text-nomi-ink-60" data-region-note={blocked ? 'blocked' : 'may-shift'}>
          <IconInfoCircle size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} className="mt-px shrink-0" aria-hidden />
          <span className="min-w-0">{blocked ?? t('generationCommon.regionEdit.outsideMayShift')}</span>
        </p>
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
            const model = choice.kind === 'pick' ? choice.models.find((candidate) => candidate.option === option) : undefined
            if (model) updateRegionDraft(node, { meta: pickRegionEditModel(node, model, options, size).meta })
          }}
          onCatalogControlChange={(control, value) => setMeta(defaultPatchForCatalogControl({ ...control, defaultValue: value }))}
          onParameterControlChange={(control, value) => setMeta(parameterControlChangePatch(control, value))}
          footer={{
            className: 'mt-auto pt-1',
            send: {
              title: missing ?? t('generationCommon.regionEdit.send'),
              busy,
              ariaLabel: t('generationCommon.regionEdit.send'),
              cost: cost.description ? {
                credits: cost.credits,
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
              onClick: (event) => { event.stopPropagation(); void send() },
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
export function RegionCrop({ url, rect, size }: { url: string; rect: RegionRect | null; size: PixelSize | null }): JSX.Element {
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
    <span className="relative shrink-0 overflow-hidden rounded-nomi-sm bg-nomi-ink-05" style={{ width: box.width * scale, height: box.height * scale }} data-region-crop="filled">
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
