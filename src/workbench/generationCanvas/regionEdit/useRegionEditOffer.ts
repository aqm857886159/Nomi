import React from 'react'
import { useTranslation } from 'react-i18next'
import type { ModelOption } from '../../../config/models'
import { isGenerationNodeBusy } from '../components/canvasProductionScope'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import type { DynamicModelControl } from '../nodes/controls/parameterControlModel'
import type { VendorMappingsReader } from '../nodes/controls/useChannelCreateBody'
import { useRegionEditCost, type SendCost } from '../spend/useSendCost'
import { freezeRegionEdit, paintToPng, regionEditSizeBlock, regionEditSourceOf, type RegionRect } from './regionEdit'
import { sendRegionEdit } from './regionEditAsk'
import { chooseRegionEdit, regionEditControls, regionEditModelToAdd, type RegionEditChoice, type RegionEditPick } from './regionEditModels'
import { peekRegionBefore, useMeasuredRegionSource, useRegionSourceSize, type RegionEditDraft } from './regionEditSession'

const WHOLE: RegionRect = { x: 0, y: 0, width: 1, height: 1 }
/** 只问价、不发送：圈图的内容不影响价，用一个不存在的地址占位，不为问价去画一张。 */
const PRICED_PAINT = (): string => 'nomi-local://asset/region-paint-price-placeholder.png'
const NO_CONTROLS: DynamicModelControl[] = []

export type RegionEditOffer = Readonly<{
  choice: RegionEditChoice | null
  pick: RegionEditPick | null
  controls: DynamicModelControl[]
  cost: SendCost
  busy: boolean
  /** 这张图、这些连着的模型此刻做不了（说为什么）。 */
  blocked: string | undefined
  /** 发送键为什么按不了（含上面那种，和还没框、还没写、正在改）；没有 = 能按。 */
  missing: string | undefined
  /** 照此刻的框、那句话、模型和参数冻一份发出去。 */
  send: () => Promise<void>
}>

/** 这一次要发的是什么、多少钱、现在能不能按：图上的写字框和对话栏那一格读同一份，按下去是同一件事。 */
export function useRegionEditOffer({ node, draft, options, readMappings }: {
  node: GenerationCanvasNode | null
  draft: RegionEditDraft
  options: readonly ModelOption[]
  readMappings: VendorMappingsReader
}): RegionEditOffer {
  const { t } = useTranslation()
  const measured = useMeasuredRegionSource(node)
  const size = useRegionSourceSize(node)
  const choice = React.useMemo(
    () => (node ? chooseRegionEdit({ node, meta: draft.meta, options, readMappings, size }) : null),
    [draft.meta, node, options, readMappings, size],
  )
  const pick = choice?.kind === 'pick' ? choice.pick : null
  const controls = React.useMemo(() => (pick ? regionEditControls(pick) : NO_CONTROLS), [pick])
  const busy = node ? isGenerationNodeBusy(node) : false
  const text = draft.text.trim()
  const priced = React.useMemo(() => {
    if (!node || !pick) return null
    const request = freezeRegionEdit({ node, size, rect: WHOLE, text: '', meta: pick.meta, spec: pick.spec }, PRICED_PAINT)
    return typeof request === 'string' ? null : request
  }, [node, pick, size])
  const cost = useRegionEditCost(node, priced, { idle: !busy })

  const blocked = choice?.kind === 'none' ? t('generationCommon.regionEdit.addModel', { model: regionEditModelToAdd() })
    : choice?.kind === 'size' ? t(choice.block === 'too-large' ? 'generationCommon.regionEdit.tooLarge' : 'generationCommon.regionEdit.tooSmall')
    : undefined
  const missing = blocked
    ?? (busy ? t('generationCommon.composer.generating')
      : !draft.rect || !measured ? t('generationCommon.regionEdit.needBox')
      : !text ? t('generationCommon.regionEdit.needText')
      : undefined)

  const send = async (): Promise<void> => {
    if (missing || !node || !pick || !draft.rect || !measured) return
    peekRegionBefore(null)
    // 发出去的圈图按量过的原图异步画（卡上记的大小只够判断收不收）。
    if (!regionEditSourceOf(node) || regionEditSizeBlock(pick.spec, measured)) {
      throw new Error(t('generationCommon.regionEdit.failed'))
    }
    const pngUrl = await paintToPng(pick.spec.paint, draft.rect, measured)
    const request = freezeRegionEdit({ node, size: measured, rect: draft.rect, text, meta: pick.meta, spec: pick.spec }, () => pngUrl)
    if (typeof request === 'string') throw new Error(t('generationCommon.regionEdit.failed'))
    await sendRegionEdit(node.id, request)
  }
  return { choice, pick, controls, cost, busy, blocked, missing, send }
}
