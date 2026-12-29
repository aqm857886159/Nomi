import React, { type JSX } from 'react'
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
import { NomiSelect, WorkbenchButton, WorkbenchIconButton, WorkbenchMenu, type WorkbenchMenuNode } from '../../../../design'
import type { ModelOption } from '../../../../config/models'
import type { ShotFrame } from '../../../../../electron/shared/storyboard/shotFrames'
import { frameImagePlanFromSource } from '../../../../../electron/shared/storyboard/shotFrames'
import { findModelOptionByIdentifier } from '../../../../config/modelOptionResolvers'
import { modelOptionIdentity, useDedupedModelSelect } from '../../../common/useDedupedModelSelect'
import { useVendorPreferenceOrder } from '../../../common/useVendorPreference'
import AssetPicker from '../../../assets/AssetPicker'
import AssetPickerPopover from '../../../assets/AssetPickerPopover'
import type { AssetRef } from '../../../assets/assetTypes'
import { useStoryboardDefaultModel } from './useStoryboardDefaultModel'
import { storyboardModelPick } from './storyboardComposerModel'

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
  projectId?: string | null
  imageModelOptions: readonly ModelOption[]
  defaultImageModel?: { modelKey?: string; modelVendor?: string; modeId?: string; variantId?: string }
  previousShotTail?: PreviousShotTailSource | null
  onPatchGeneratedPlan: (patch: {
    modelKey?: string
    modelVendor?: string
    modeId?: string
    variantId?: string
    params?: Record<string, unknown>
  }) => void
  onPickAsset: (asset: AssetRef) => void
  onUploadAsset?: (file: File) => void
  onUsePreviousTail: (tail: PreviousShotTailSource) => void
  onSwitchToGenerate: () => void
  onMoveLeft: () => void
  onMoveRight: () => void
  onDeleteFrame: () => void
  onGenerateImage?: (() => void) | undefined
  generating?: boolean
  failed?: boolean
}

export default function ShotFrameEditorBar({
  frame,
  frameIndex,
  frameCount,
  projectId = null,
  imageModelOptions,
  defaultImageModel,
  previousShotTail,
  onPatchGeneratedPlan,
  onPickAsset,
  onUploadAsset,
  onUsePreviousTail,
  onSwitchToGenerate,
  onMoveLeft,
  onMoveRight,
  onDeleteFrame,
  onGenerateImage,
  generating = false,
  failed = false,
}: Props): JSX.Element {
  const { t } = useTranslation()
  const orderedVendorKeys = useVendorPreferenceOrder()
  const [pickerOpen, setPickerOpen] = React.useState(false)
  const pickerAnchorRef = React.useRef<HTMLButtonElement | null>(null)

  const plan = frame.source.kind === 'generate' ? frameImagePlanFromSource(frame.source) : null
  const currentOption = React.useMemo(
    () => (plan
      ? findModelOptionByIdentifier(
        imageModelOptions,
        plan.modelKey ?? defaultImageModel?.modelKey,
        plan.modelVendor ?? defaultImageModel?.modelVendor,
        orderedVendorKeys,
      )
      : null),
    [imageModelOptions, orderedVendorKeys, plan, defaultImageModel?.modelKey, defaultImageModel?.modelVendor],
  )
  const resolvedDefaultModel = useStoryboardDefaultModel('image', imageModelOptions, orderedVendorKeys)
  const defaultModel = resolvedDefaultModel
    ?? (defaultImageModel?.modelKey
      ? findModelOptionByIdentifier(imageModelOptions, defaultImageModel.modelKey, defaultImageModel.modelVendor, orderedVendorKeys)
      : null)
    ?? imageModelOptions[0]
    ?? null
  const defaultIdentity = defaultModel ? modelOptionIdentity(imageModelOptions, defaultModel) : null
  const followingDefault = Boolean(plan && !plan.modelKey)
  const leadingModelOption = React.useMemo(() => (defaultIdentity ? {
    label: defaultIdentity.label,
    description: t('storyboardEditor.defaultModelNow', { name: defaultIdentity.label }),
    icon: defaultIdentity.icon,
  } : null), [defaultIdentity, t])

  const modelSelect = useDedupedModelSelect(
    imageModelOptions,
    plan?.modelKey ?? '',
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
    plan?.modelVendor,
  )
  const mergedModelOptions = React.useMemo(
    () => (leadingModelOption
      ? [
        { value: '', label: leadingModelOption.label, description: leadingModelOption.description, icon: leadingModelOption.icon, dividerAfter: true },
        ...modelSelect.modelOptions,
      ]
      : modelSelect.modelOptions),
    [leadingModelOption, modelSelect.modelOptions],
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

  return (
    <div
      className="mt-auto flex flex-wrap items-center gap-1.5 border-t border-nomi-line-soft px-2 py-1.5"
      data-shot-frame-editor-bar={plan ? 'generate' : 'asset'}
      data-shot-frame-composer-bar="true"
    >
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
        {plan && modelSelect.modelOptions.length > 0 ? (
          <>
            <NomiSelect
              size="xs"
              value={modelSelect.modelValue}
              options={mergedModelOptions}
              placeholder={t('generationCommon.parameters.selectModel')}
              title={followingDefault && leadingModelOption ? leadingModelOption.description : undefined}
              onChange={(id) => {
                if (id) modelSelect.onModelPick(id)
                else onPatchGeneratedPlan({ modelKey: undefined, modelVendor: undefined, modeId: undefined, variantId: undefined })
              }}
              onChipChange={modelSelect.onModelProviderPick}
              footerAction={modelSelect.visibilityFooter}
              ariaLabel={t('storyboardEditor.frames.modelAria')}
              triggerMaxWidth={160}
            />
            <span className="h-3.5 w-px shrink-0 bg-nomi-line-soft" aria-hidden />
          </>
        ) : null}

        <div className="relative">
          <WorkbenchButton
            ref={pickerAnchorRef}
            size="xs"
            iconTier="corner"
            variant="text"
            data-shot-frame-choose-image="true"
            onClick={() => setPickerOpen((open) => !open)}
            className="h-6 shrink-0 px-1.5 text-caption"
          >
            <IconPhoto aria-hidden />
            {t('storyboardEditor.frames.chooseImage')}
          </WorkbenchButton>
          {pickerOpen ? (
            <AssetPickerPopover onClose={() => setPickerOpen(false)}>
              <AssetPicker
                projectId={projectId}
                accept={['image']}
                onPick={(asset) => {
                  onPickAsset(asset)
                  setPickerOpen(false)
                }}
                onUpload={(file) => {
                  onUploadAsset?.(file)
                  setPickerOpen(false)
                }}
              />
            </AssetPickerPopover>
          ) : null}
        </div>

        <WorkbenchButton
          size="xs"
          iconTier="corner"
          variant="text"
          disabled={!previousShotTail}
          title={!previousShotTail ? t('storyboardEditor.frames.previousTailEmpty') : undefined}
          data-shot-frame-prev-tail="true"
          onClick={() => { if (previousShotTail) onUsePreviousTail(previousShotTail) }}
          className="h-6 shrink-0 px-1.5 text-caption"
        >
          <IconPlayerTrackPrev aria-hidden />
          {t('storyboardEditor.frames.usePreviousTail')}
        </WorkbenchButton>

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
            {t('storyboardEditor.frames.switchToGenerate')}
          </WorkbenchButton>
        ) : null}
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {frameMoreButton}
        {plan && onGenerateImage ? (
          <WorkbenchButton
            size="xs"
            iconTier="corner"
            variant="primary"
            loading={generating}
            onClick={onGenerateImage}
            data-shot-frame-generate={frame.id}
            className="h-7 shrink-0 px-2.5 text-caption"
          >
            {failed ? <IconRefresh aria-hidden /> : null}
            {failed ? t('storyboardEditor.frames.retry') : t('storyboardEditor.frames.generateImage')}
          </WorkbenchButton>
        ) : null}
      </div>
    </div>
  )
}
