import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import {
  IconArrowLeft,
  IconArrowRight,
  IconDots,
  IconPhoto,
  IconPlayerTrackPrev,
  IconTrash,
  IconWand,
} from '../../../../vendor/tablerIcons'
import { WorkbenchButton, WorkbenchIconButton, WorkbenchMenu, type WorkbenchMenuNode } from '../../../../design'
import type { ModelOption } from '../../../../config/models'
import type { ShotFrame } from '../../../../../electron/shared/storyboard/shotFrames'
import { frameImagePlanFromSource } from '../../../../../electron/shared/storyboard/shotFrames'
import { findModelOptionByIdentifier } from '../../../../config/modelOptionResolvers'
import { useVendorPreferenceOrder } from '../../../common/useVendorPreference'
import AssetPicker from '../../../assets/AssetPicker'
import AssetPickerPopover from '../../../assets/AssetPickerPopover'
import type { AssetRef } from '../../../assets/assetTypes'
import StoryboardComposerParams from './StoryboardComposerParams'
import { buildStoryboardModeChangeParams, storyboardModelPick } from './storyboardComposerModel'

/**
 * 选中单张画面编辑时的底栏：
 * - 生成图：复用画布同款图片模型/参数选择器（模型名窄了可缩，按钮字不缩）+「选已有图」「取上镜尾帧」+ 帧 `⋯` 菜单 +「生成图片」；
 * - 已有图 / 上镜尾帧：来源切换按钮 + 帧 `⋯` 菜单；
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
  aspect: string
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
}

export default function ShotFrameEditorBar({
  frame,
  frameIndex,
  frameCount,
  aspect,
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

  const sourceActions = (
    <div className="flex flex-wrap items-center gap-1.5">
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

      {frame.source.kind !== 'generate' ? (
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
  )

  if (!plan) {
    return (
      <div
        className="mt-auto flex flex-wrap items-center gap-2 border-t border-nomi-line-soft px-2 py-1.5"
        data-shot-frame-editor-bar="asset"
      >
        {sourceActions}
        <div className="flex shrink-0 items-center gap-1.5">
          {frameMoreButton}
        </div>
      </div>
    )
  }

  const target = {
    modelKey: plan.modelKey ?? defaultImageModel?.modelKey,
    modelVendor: plan.modelVendor ?? defaultImageModel?.modelVendor,
    modeId: plan.modeId ?? defaultImageModel?.modeId,
    variantId: plan.variantId ?? defaultImageModel?.variantId,
    params: { ...(plan.params ?? {}), ...(aspect ? { aspect_ratio: aspect } : {}) },
  }

  return (
    <div
      className="mt-auto flex flex-col gap-1 border-t border-nomi-line-soft px-2 py-1.5"
      data-shot-frame-editor-bar="generate"
    >
      <div className="flex flex-wrap items-center gap-1.5">
        {sourceActions}
      </div>
      <StoryboardComposerParams
        target={target}
        kind="image"
        modelOptions={imageModelOptions}
        onModelChange={(picked) => {
          const next = storyboardModelPick(plan, currentOption, picked, 'image')
          onPatchGeneratedPlan({
            modelKey: next.modelKey,
            modelVendor: next.modelVendor,
            modeId: next.modeId,
            variantId: next.variantId,
            params: next.params,
          })
        }}
        onModeChange={(modeId) => {
          onPatchGeneratedPlan({
            modeId,
            params: buildStoryboardModeChangeParams(currentOption, plan.params, { modeId, variantId: target.variantId }, 'image'),
          })
        }}
        onChange={(change) => {
          if (change.kind === 'aspect') {
            onPatchGeneratedPlan({ params: { ...(plan.params ?? {}), aspect_ratio: change.value ?? aspect } })
          } else if (change.kind === 'param') {
            onPatchGeneratedPlan({ params: { ...(plan.params ?? {}), [change.key]: change.value } })
          }
        }}
        footer={{
          attrs: { 'data-shot-frame-composer-bar': 'true' },
          trailing: frameMoreButton,
          send: onGenerateImage ? {
            label: t('storyboardEditor.frames.generateImage'),
            busy: generating,
            onClick: onGenerateImage,
            ariaLabel: t('storyboardEditor.frames.generateImage'),
            attrs: { 'data-shot-frame-generate': frame.id },
          } : undefined,
        }}
      />
    </div>
  )
}
