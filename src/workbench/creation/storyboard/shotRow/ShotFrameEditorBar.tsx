import React, { type JSX } from 'react'
import { jumpQueuedNode, useQueuedSendState } from '../../../generationCanvas/runner/queueJump'
import { useTranslation } from 'react-i18next'
import {
  IconArrowLeft,
  IconArrowRight,
  IconDots,
  IconPhoto,
  IconPlayerTrackPrev,
  IconRefresh,
  IconTrash,
  IconWand,
} from '../../../../vendor/tablerIcons'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  WorkbenchButton,
  WorkbenchIconButton,
  WorkbenchMenu,
  type WorkbenchMenuNode,
} from '../../../../design'
import { cn } from '../../../../utils/cn'
import type { ModelOption } from '../../../../config/models'
import type { ShotFrame } from '../../../../../electron/shared/storyboard/shotFrames'
import { frameImagePlanFromSource } from '../../../../../electron/shared/storyboard/shotFrames'
import { findModelOptionByIdentifier } from '../../../../config/modelOptionResolvers'
import { modelDisplayLabel, modelOptionIdentity, modelOptionDisplayLabel, useDedupedModelSelect } from '../../../common/useDedupedModelSelect'
import ModelPicker from '../../../common/ModelPicker'
import { useVendorPreferenceOrder } from '../../../common/useVendorPreference'
import { composerYieldPick } from '../../../generationCanvas/nodes/composerBarYield'
import type { FrameMediaBox } from './shotFrameGeometry'
import { storyboardContentColumnWidth, useStoryboardRowDensity, useStoryboardRowWidth } from './storyboardRowDensity'
import AssetPicker from '../../../assets/AssetPicker'
import AssetPickerPopover from '../../../assets/AssetPickerPopover'
import { useReferenceNotice, useShotReferenceUpload } from './shotReferenceEdits'
import type { AssetRef } from '../../../assets/assetTypes'
import { useStoryboardDefaultModel } from './useStoryboardDefaultModel'
import { storyboardModelPick } from './storyboardComposerModel'
import { effectiveStoryboardModel, effectiveStoryboardModelOption, type EffectiveStoryboardModel } from './shotRowModel'
import { openModelPickerIn } from '../../../observability/failureActionPorts'
import { ModelNotConnectedLine } from './ModelNotConnectedLine'
import { useStoryboardModelAvailability } from './useStoryboardModelAvailability'

/**
 * 选中单张画面编辑时的单行底栏（对照设计图并成一行，去掉多余滑杆图标只留 `⋯`）：
 * - 生成图：图片模型下拉（窄时模型名可缩）|「选已有图」「取上镜尾帧」…… `⋯` +「生成图片 / 重试」；
 * - 已有图 / 上镜尾帧：「选已有图」「取上镜尾帧」「改生图」…… `⋯`；
 * - 帧 `⋯` 菜单提供「向左移动」「向右移动」「删除」（键盘等价快捷键 Alt+←/→）。
 */

export type PreviousShotTailSource = {
  shotId: string
  shotIndex: number
  nodeId: string
  resultId: string
  url: string
  name?: string
}

type Props = {
  frame: ShotFrame
  frameIndex: number
  frameCount: number
  frameBox?: FrameMediaBox
  projectId?: string | null
  imageModelOptions: readonly ModelOption[]
  defaultImageModel?: { modelKey?: string; modelVendor?: string; modeId?: string; variantId?: string }
  effectiveChoice?: EffectiveStoryboardModel
  /** 这张画面没有自己认的型号（没选过、没出过片），此刻用的就是设置里的默认。 */
  followsDefault?: boolean
  previousShotTail?: PreviousShotTailSource | null
  onPatchGeneratedPlan: (patch: {
    modelKey?: string
    modelVendor?: string
    modeId?: string
    variantId?: string
    params?: Record<string, unknown>
  }) => void
  onPickAsset: (asset: Pick<AssetRef, 'renderUrl' | 'name'> & { origin?: AssetRef['origin'] }) => boolean | void
  onUsePreviousTail: (tail: PreviousShotTailSource) => void
  onSwitchToGenerate: () => void
  onMoveLeft: () => void
  onMoveRight: () => void
  onDeleteFrame: () => void
  onGenerateImage?: (() => void) | undefined
  generating?: boolean
  /** 这张画面还在排队：钮上写「排队中」。 */
  queued?: boolean
  /** 排队中的那张画面的卡：钮要能换成「先生成这镜」。 */
  queuedNodeId?: string
  failed?: boolean
}

/** 单帧底栏模型触发器最大宽度，与下方 `NomiSelect` 的 `triggerMaxWidth` 同源。 */
const MODEL_TRIGGER_MAX_WIDTH = 160
/** 动作钮收成纯图标时的占位宽（h-6 w-6）。 */
const ACTION_ICON_ONLY_WIDTH = 24
/** 动作钮带文字时除字宽外的外框（px-1.5 = 12 + corner 图标 13 + gap-1.5 = 6）。 */
const ACTION_TEXT_FRAME_WIDTH = 31
const BAR_GAP = 6
const BAR_PAD_X = 16

/** 估算 caption（12px）文案的自然渲染宽度：避免在底栏组件内做 DOM 测宽（遵守 composer-bar-measure 门岗）。 */
function estimateCaptionWidth(text: string): number {
  let width = 0
  for (const ch of text) {
    width += ch.charCodeAt(0) > 0xff ? 12 : 7.2
  }
  return width
}

/**
 * 复用 `storyboardRowDensity` 已量出的整表行宽 + 视频底栏同源让位算法 `composerYieldPick`：
 * 永远保持一行，放不下时「选已有图」「取上镜尾帧」一起收成纯图标，文字进设计系统 Tooltip 与读屏属性。
 */
function shouldCollapseFrameBarActions(input: {
  contentWidth: number | null
  showModelSelect: boolean
  modelLabel: string
  chooseLabel: string
  prevTailLabel: string
  switchLabel: string | null
  generateLabel: string | null
}): boolean {
  const { contentWidth, showModelSelect, modelLabel, chooseLabel, prevTailLabel, switchLabel, generateLabel } = input
  if (contentWidth === null) return false
  const available = contentWidth - BAR_PAD_X
  if (available <= 0) return true
  const modelWidth = showModelSelect
    ? Math.min(MODEL_TRIGGER_MAX_WIDTH, estimateCaptionWidth(modelLabel)) + 44 + 7 + BAR_GAP
    : 0
  const switchWidth = switchLabel ? ACTION_TEXT_FRAME_WIDTH + estimateCaptionWidth(switchLabel) : 0
  const moreWidth = 28
  const generateWidth = generateLabel ? 20 + estimateCaptionWidth(generateLabel) + BAR_GAP : 0
  const rightWidth = moreWidth + generateWidth
  const leftItemCount = (showModelSelect ? 1 : 0) + 2 + (switchLabel ? 1 : 0)
  const fixedWidth = modelWidth + switchWidth + BAR_GAP * Math.max(0, leftItemCount - 1) + BAR_GAP + rightWidth
  const expandedActionsWidth = ACTION_TEXT_FRAME_WIDTH + estimateCaptionWidth(chooseLabel)
    + ACTION_TEXT_FRAME_WIDTH + estimateCaptionWidth(prevTailLabel)
  const iconOnlyActionsWidth = ACTION_ICON_ONLY_WIDTH * 2
  const step = composerYieldPick({
    sendCollapsible: false,
    costCollapsible: false,
    modeCollapsible: true,
    statusCollapsible: false,
    summaryCandidates: 1,
    lines: (candidate) => [fixedWidth + (candidate.modeIconOnly ? iconOnlyActionsWidth : expandedActionsWidth)],
    available,
  })
  return step.modeIconOnly
}

/** 照 NomiSelect `triggerIconOnly` 同一做法：收成纯图标或自带悬停说明时走设计系统 Tooltip，不留原生 title。 */
function FrameActionTooltip({
  text,
  wrapDisabled = false,
  children,
}: {
  text: string | null
  wrapDisabled?: boolean
  children: React.ReactElement
}): JSX.Element {
  if (!text) return children
  return (
    <TooltipProvider delayDuration={120}>
      <Tooltip delayDuration={120}>
        <TooltipTrigger asChild>
          {wrapDisabled ? <span className="inline-flex shrink-0">{children}</span> : children}
        </TooltipTrigger>
        <TooltipContent side="top">{text}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}

type FrameBarActionProps = {
  label: string
  /** 悬停说明；没有就不出。 */
  hint: string | null
  iconOnly: boolean
  icon: React.ReactNode
  disabled?: boolean
  onClick: () => void
} & { [data in `data-${string}`]?: string }

/** 「选已有图」「取上镜尾帧」：放不下时一起收成纯图标，文字进悬停说明。 */
const FrameBarAction = React.forwardRef<HTMLButtonElement, FrameBarActionProps>(function FrameBarAction(
  { label, hint, iconOnly, icon, disabled = false, ...rest }, ref,
) {
  return (
    <FrameActionTooltip text={hint} wrapDisabled={disabled}>
      <WorkbenchButton
        ref={ref}
        size="xs"
        iconTier="corner"
        variant="text"
        disabled={disabled}
        aria-label={label}
        aria-description={hint ?? undefined}
        data-icon-only={iconOnly ? '' : undefined}
        className={cn('h-6 shrink-0 text-caption', iconOnly ? 'w-6 px-0 hover:bg-workbench-hover' : 'px-1.5')}
        {...rest}
      >
        {icon}
        {iconOnly ? null : label}
      </WorkbenchButton>
    </FrameActionTooltip>
  )
})

/** 生成钮此刻说什么：排着队的能换成「先生成这镜」。 */
function useFrameGenerateState({ queued, queuedNodeId, failed, canGenerate }: {
  queued: boolean; queuedNodeId: string | undefined; failed: boolean; canGenerate: boolean
}): { sending: boolean; jump: boolean; label: string | null } {
  const { t } = useTranslation()
  const state = useQueuedSendState(queuedNodeId)
  const label = (): string | null => {
    if (state === 'jump') return t('generationCommon.queueJump.shot')
    if (queued && state !== 'send') return t('generationCommon.observability.progress.queued')
    if (!canGenerate) return null
    return failed ? t('storyboardEditor.frames.retry') : t('storyboardEditor.frames.generateImage')
  }
  return { sending: state === 'send', jump: state === 'jump', label: label() }
}

function resolveDefaultImageOption(
  resolvedDefault: ModelOption | null,
  imageModelOptions: readonly ModelOption[],
  defaultImageModel: Props['defaultImageModel'],
  orderedVendorKeys: readonly string[],
): ModelOption | null {
  if (defaultImageModel?.modelKey) {
    const matched = findModelOptionByIdentifier(
      imageModelOptions,
      defaultImageModel.modelKey,
      defaultImageModel.modelVendor,
      orderedVendorKeys,
    )
    if (matched) return matched
  }
  return resolvedDefault
}

function resolveFrameModelTriggerLabel(input: {
  unavailableLabel?: string
  modelOptions: readonly { value: string; label: string }[]
  modelValue: string
  leadingLabel?: string
  fallbackLabel: string
}): string {
  if (input.unavailableLabel) return modelDisplayLabel({ label: input.unavailableLabel })
  return input.modelOptions.find((option) => option.value === input.modelValue)?.label
    ?? input.leadingLabel
    ?? input.fallbackLabel
}

export default function ShotFrameEditorBar({
  frame,
  frameIndex,
  frameCount,
  frameBox,
  projectId = null,
  imageModelOptions,
  defaultImageModel,
  effectiveChoice,
  followsDefault,
  previousShotTail,
  onPatchGeneratedPlan,
  onPickAsset,
  onUsePreviousTail,
  onSwitchToGenerate,
  onMoveLeft,
  onMoveRight,
  onDeleteFrame,
  onGenerateImage,
  generating = false,
  queued = false,
  queuedNodeId,
  failed = false,
}: Props): JSX.Element {
  const { t } = useTranslation()
  const orderedVendorKeys = useVendorPreferenceOrder()
  const density = useStoryboardRowDensity()
  const rowWidth = useStoryboardRowWidth()
  const [pickerOpen, setPickerOpen] = React.useState(false)
  const notice = useReferenceNotice()
  const pick = (asset: Parameters<Props['onPickAsset']>[0]): void => {
    if (onPickAsset(asset) === false) {
      notice.show(t('storyboardEditor.exec.actionFailed'))
      return
    }
    notice.clear()
    setPickerOpen(false)
  }
  const { uploading, upload } = useShotReferenceUpload(projectId, notice)
  const pickerAnchorRef = React.useRef<HTMLButtonElement | null>(null)

  const plan = frame.source.kind === 'generate' ? frameImagePlanFromSource(frame.source) : null
  const recommended = useStoryboardDefaultModel('image', imageModelOptions, orderedVendorKeys, undefined, plan ?? undefined)
  const resolvedDefaultModel = effectiveStoryboardModelOption(imageModelOptions, recommended, orderedVendorKeys)
  const defaultModel = resolveDefaultImageOption(resolvedDefaultModel, imageModelOptions, defaultImageModel, orderedVendorKeys)
  const defaultChoice = defaultImageModel ?? recommended
  const choice = effectiveChoice ?? effectiveStoryboardModel(plan ?? {}, undefined, defaultChoice)
  const currentOption = plan ? effectiveStoryboardModelOption(imageModelOptions, choice, orderedVendorKeys) : null
  const { unavailableModel, pausedSentence, notConnected, blockedReason, blocked } = useStoryboardModelAvailability(choice, imageModelOptions, orderedVendorKeys)
  const barRef = React.useRef<HTMLDivElement | null>(null)
  const defaultIdentity = defaultModel ? modelOptionIdentity(imageModelOptions, defaultModel) : null
  const followingDefault = Boolean(plan && !plan.modelKey && !choice.requiresModelSelection) && (followsDefault ?? true)
  const leadingModelOption = React.useMemo(() => (defaultIdentity ? {
    label: modelOptionDisplayLabel(imageModelOptions, defaultModel, defaultChoice.variantId),
    description: t('storyboardEditor.defaultModelNow', { name: modelOptionDisplayLabel(imageModelOptions, defaultModel, defaultChoice.variantId) }),
    icon: defaultIdentity.icon,
    dividerAfter: true,
  } : null), [defaultIdentity, defaultChoice.variantId, defaultModel, imageModelOptions, t])

  const modelSelect = useDedupedModelSelect(
    imageModelOptions,
    choice.requiresModelSelection ? '' : choice.modelKey ?? '',
    (modelKey, modelVendor) => {
      if (!plan) return
      const next = storyboardModelPick(plan, currentOption, { modelKey, modelVendor }, 'image')
      onPatchGeneratedPlan({
        modelKey: next.modelKey,
        modelVendor: next.modelVendor,
        modeId: next.modeId,
        variantId: next.variantId,
        params: next.params,
      })
    },
    choice.modelVendor,
  )

  const frameMenuItems: readonly WorkbenchMenuNode[] = [
    {
      id: 'move-left',
      label: t('storyboardEditor.frames.moveLeft'),
      icon: IconArrowLeft,
      disabled: frameIndex <= 0,
      onSelect: onMoveLeft,
    },
    {
      id: 'move-right',
      label: t('storyboardEditor.frames.moveRight'),
      icon: IconArrowRight,
      disabled: frameIndex >= frameCount - 1,
      onSelect: onMoveRight,
    },
    { kind: 'separator', id: 'sep-delete' },
    {
      id: 'delete-frame',
      label: t('storyboardEditor.frames.deleteFrame'),
      icon: IconTrash,
      danger: true,
      onSelect: onDeleteFrame,
    },
  ]

  const frameMoreButton = (
    <WorkbenchMenu
      align="end"
      trigger={(
        <WorkbenchIconButton
          size="sm"
          iconTier="corner"
          icon={<IconDots aria-hidden />}
          label={t('storyboardEditor.frames.frameMenuAria')}
          data-shot-frame-menu-trigger={frame.id}
          className="size-7 shrink-0 text-nomi-ink-60 hover:text-nomi-ink"
        />
      )}
      items={frameMenuItems}
    />
  )

  const chooseImageLabel = t('storyboardEditor.frames.chooseImage')
  const prevTailLabel = t('storyboardEditor.frames.usePreviousTail')
  const prevTailTooltip = previousShotTail
    ? t('storyboardEditor.frames.usePreviousTailTooltip')
    : `${t('storyboardEditor.frames.usePreviousTailTooltip')}\n${t('storyboardEditor.frames.previousTailEmpty')}`
  const showModelSelect = Boolean(plan && (modelSelect.modelOptions.length > 0 || unavailableModel))
  const selectedModelLabel = resolveFrameModelTriggerLabel({
    unavailableLabel: unavailableModel?.label,
    modelOptions: modelSelect.modelOptions,
    modelValue: modelSelect.modelValue,
    leadingLabel: leadingModelOption?.label,
    fallbackLabel: t('generationCommon.parameters.selectModel'),
  })
  const { sending, jump, label: generateLabel } = useFrameGenerateState({ queued, queuedNodeId, failed, canGenerate: Boolean(plan && onGenerateImage) })
  const switchLabel = !plan ? t('storyboardEditor.frames.switchToGenerate') : null
  const contentWidth = storyboardContentColumnWidth(rowWidth, density, frameBox)
  const actionsIconOnly = shouldCollapseFrameBarActions({
    contentWidth,
    showModelSelect,
    modelLabel: selectedModelLabel,
    chooseLabel: chooseImageLabel,
    prevTailLabel,
    switchLabel,
    generateLabel,
  })

  const bar = (
    <div
      ref={barRef}
      className={cn('flex flex-nowrap items-center gap-1.5', notConnected ? '' : 'mt-auto border-t border-nomi-line-soft px-2 py-1.5')}
      data-shot-frame-editor-bar={plan ? 'generate' : 'asset'}
      data-shot-frame-composer-bar="true"
      data-shot-frame-actions-icon-only={actionsIconOnly ? 'true' : undefined}
    >
      <div className="flex min-w-0 flex-1 flex-nowrap items-center gap-1.5">
        {showModelSelect ? (
          <div data-shot-frame-model-slot="true" className="flex min-w-0 shrink items-center gap-1.5">
            <ModelPicker
              size="xs"
              modelSelect={modelSelect}
              leadingOption={choice.requiresModelSelection ? null : leadingModelOption}
              onLeadingSelect={() => onPatchGeneratedPlan({ modelKey: undefined, modelVendor: undefined, modeId: undefined, variantId: undefined })}
              unavailableModel={unavailableModel}
              title={pausedSentence ?? (followingDefault && leadingModelOption ? leadingModelOption.description : undefined)}
              ariaLabel={t('storyboardEditor.frames.modelAria')}
              triggerMaxWidth={MODEL_TRIGGER_MAX_WIDTH}
            />
            <span className="h-3.5 w-px shrink-0 bg-nomi-line-soft" aria-hidden />
          </div>
        ) : null}

        <div className="relative shrink-0">
          <FrameBarAction
            ref={pickerAnchorRef}
            label={chooseImageLabel}
            hint={actionsIconOnly ? chooseImageLabel : null}
            iconOnly={actionsIconOnly}
            icon={<IconPhoto aria-hidden />}
            data-shot-frame-choose-image="true"
            onClick={() => setPickerOpen((open) => !open)}
          />
          {pickerOpen ? (
            <AssetPickerPopover onClose={() => setPickerOpen(false)}>
              <AssetPicker
                projectId={projectId}
                accept={['image']}
                onPick={pick}
                uploading={uploading}
                onUpload={file => upload(file, ({ url, name }) => pick({ renderUrl: url, name }), true)}
              />
              {notice.message ? <span className="block max-w-[300px] break-words text-micro text-workbench-danger" role="alert">{notice.message}</span> : null}
            </AssetPickerPopover>
          ) : null}
        </div>

        <FrameBarAction
          label={prevTailLabel}
          hint={prevTailTooltip}
          iconOnly={actionsIconOnly}
          icon={<IconPlayerTrackPrev aria-hidden />}
          disabled={!previousShotTail}
          data-shot-frame-prev-tail="true"
          onClick={() => { if (previousShotTail) onUsePreviousTail(previousShotTail) }}
        />

        {!plan ? (
          <WorkbenchButton
            size="xs"
            iconTier="corner"
            variant="text"
            data-shot-frame-switch-generate="true"
            onClick={onSwitchToGenerate}
            className="h-6 shrink-0 px-1.5 text-caption"
          >
            <IconWand aria-hidden />
            {switchLabel}
          </WorkbenchButton>
        ) : null}
      </div>

      <div data-shot-frame-bar-right="true" className="flex shrink-0 items-center gap-1.5">
        {frameMoreButton}
        {plan && onGenerateImage ? (
          <WorkbenchButton
            size="xs"
            iconTier="corner"
            variant="primary"
            loading={generating && !jump && !sending}
            disabled={blocked && !jump}
            title={jump ? t('generationCommon.queueJump.hint') : blockedReason}
            onClick={jump ? () => jumpQueuedNode(queuedNodeId!) : onGenerateImage}
            data-shot-frame-generate={frame.id}
            className="h-7 shrink-0 px-2.5 text-caption"
          >
            {failed ? <IconRefresh aria-hidden /> : null}
            {generateLabel}
          </WorkbenchButton>
        ) : null}
      </div>
    </div>
  )
  return notConnected ? (
    <div className="mt-auto flex flex-col gap-1 border-t border-nomi-line-soft px-2 py-1.5">
      <ModelNotConnectedLine text={notConnected} onSwitch={imageModelOptions.length > 0 ? () => { openModelPickerIn(barRef.current, t('storyboardEditor.frames.modelAria')) } : undefined} />
      {bar}
    </div>
  ) : bar
}
