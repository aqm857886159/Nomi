import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import type { Editor } from '@tiptap/react'
import { IconAlertTriangle } from '../../../../vendor/tablerIcons'
import { ICON_TIERS } from '../../../../design'
import type { ModelOption } from '../../../../config/models'
import { findModelOptionByIdentifier } from '../../../../config/modelOptionResolvers'
import { useVendorPreferenceOrder } from '../../../common/useVendorPreference'
import { resolveModelArchetype } from '../../../../../electron/shared/modelArchetypes'
import { modeForInputs, type ModeInput } from '../../../../../electron/shared/modelArchetypes/modeForInputs'
import { SLOT_ACCEPTS } from '../../../../../electron/shared/modelArchetypes/anchorPolicy'
import type { ArchetypeReferenceSlotKind } from '../../../../../electron/shared/modelArchetypes/types'
import type { PlanShot } from '../../../generationCanvas/agent/storyboardPlan'
import type { PlanShotEdit } from '../../../generationCanvas/agent/storyboardPlanEdits'
import type { ShotFrameExecState, ShotRowExec } from '../exec/storyboardRowStatus'
import type { NomiEditorSource } from '../../../common/useNomiRichTextEditor'
import { useShotMentionSource, type useShotRowMentions } from './useShotMentionSource'
import {
  frameImagePlanFromSource,
  patchGeneratedFramePlanById,
  setShotFrameSourceById,
  shotFrameById,
  type ShotFrame,
} from '../../../../../electron/shared/storyboard/shotFrames'
import { ReferenceNamesContext } from '../../../assets/referenceNames'
import PromptEditor from '../../../assets/PromptEditor'
import { hasUsableResult } from '../../../generationCanvas/runner/generationScopeFacts'
import ShotReferenceStrip from './ShotReferenceStrip'
import type { FrameMediaBox } from './shotFrameGeometry'
import ShotFrameEditorBar, { type PreviousShotTailSource } from './ShotFrameEditorBar'
import { framePromptId, type resolveKeyframeModel } from './shotRowModel'
import { referenceChipNamesOf, useKeyframeReferenceHandlers } from './shotReferenceEdits'
import type { ReferenceRow } from './shotReferencePlacement'
import { bindingsOf, type ShotReferencePick } from './shotReferenceSlots'
import { usePromptHistoryCarry } from './promptHistoryCarry'

/**
 * 单镜内选中某张画面后的原地编辑器（住在同一只提示词框里，替换视频提示词区）：
 * - 生成图：#2300 角色参考条 + 静态画面提示词框 + 图片模型/来源/移动/删除底栏；
 * - 选已有图 / 上镜尾帧：已绑图片摘要 + 来源切换与帧菜单底栏。
 */

type Props = {
  shot: PlanShot
  shotKey: string
  frame: ShotFrame
  frameIndex: number
  frameCount: number
  frameBox?: FrameMediaBox
  aspect: string
  projectId?: string | null
  exec?: ShotRowExec | undefined
  frameState?: ShotFrameExecState | undefined
  imageModelOptions: readonly ModelOption[]
  defaultImageModel?: Parameters<typeof resolveKeyframeModel>[1]
  frameMentionInput?: ReturnType<typeof useShotRowMentions>['frameMentionInput']
  referenceByUrl: (url: string) => ShotReferencePick
  framePromptSource?: NomiEditorSource<string>
  previousShotTail?: PreviousShotTailSource | null
  onUpdate: (edit: PlanShotEdit) => PlanShot | null
  onMoveLeft: () => void
  onMoveRight: () => void
  onDeleteFrame: () => void
  onGenerateImage?: (() => void) | undefined
  generating?: boolean
}

function resolveActiveFrameModel(
  plan: ReturnType<typeof frameImagePlanFromSource> | null,
  defaultImageModel: Props['defaultImageModel'],
  imageModelOptions: readonly ModelOption[],
  orderedVendorKeys: readonly string[],
) {
  // 档案单一入口（docs/plan/2026-11-15-archetype-single-entry.md）：经 resolveModelArchetype(model, { variant }) + modeForInputs
  const effectiveModelOption = plan
    ? findModelOptionByIdentifier(
      imageModelOptions,
      plan.modelKey ?? defaultImageModel?.modelKey,
      plan.modelVendor ?? defaultImageModel?.modelVendor,
      orderedVendorKeys,
    )
    : null
  const effectiveVariantId = plan?.modelKey ? plan.variantId : defaultImageModel?.variantId
  const effectiveModeId = plan?.modeId ?? defaultImageModel?.modeId
  const archetype = effectiveModelOption
    ? resolveModelArchetype({
      modelKey: effectiveModelOption.modelKey || effectiveModelOption.value,
      modelAlias: effectiveModelOption.modelAlias,
      vendorKey: effectiveModelOption.vendor,
      meta: effectiveModelOption.meta,
    }, { variant: { variantId: effectiveVariantId, modelId: effectiveModelOption.modelKey || effectiveModelOption.value } })
    : null
  let resolvedMode = null
  if (archetype) {
    const inputs: ModeInput[] = Object.keys(plan?.referenceBindings ?? {}).flatMap((key) => {
      const kind = key as ArchetypeReferenceSlotKind
      const asset = SLOT_ACCEPTS[kind]?.[0]
      return asset ? bindingsOf(plan?.referenceBindings, key).map(() => ({ slots: [kind], asset })) : []
    })
    resolvedMode = modeForInputs(archetype, inputs, effectiveModeId ? { modeId: effectiveModeId, chosenBy: 'unknown' } : null).mode
  }
  return {
    effectiveModelOption,
    resolved: {
      modelKey: effectiveModelOption?.modelKey ?? effectiveModelOption?.value ?? plan?.modelKey ?? defaultImageModel?.modelKey,
      modelVendor: effectiveModelOption?.vendor ?? plan?.modelVendor ?? defaultImageModel?.modelVendor,
      modeId: resolvedMode?.id ?? effectiveModeId,
      variantId: effectiveVariantId,
      archetype,
      mode: resolvedMode,
    },
  }
}

export default function ShotActiveFrameEditor({
  shot,
  shotKey,
  frame,
  frameIndex,
  frameCount,
  frameBox,
  projectId = null,
  exec,
  frameState,
  imageModelOptions,
  defaultImageModel,
  frameMentionInput,
  referenceByUrl,
  framePromptSource,
  previousShotTail,
  onUpdate,
  onMoveLeft,
  onMoveRight,
  onDeleteFrame,
  onGenerateImage,
  generating = false,
}: Props): JSX.Element {
  const { t } = useTranslation()
  const orderedVendorKeys = useVendorPreferenceOrder()
  const frameEditorRef = React.useRef<Editor | null>(null)
  const carryFrameHistory = usePromptHistoryCarry(`${shotKey}:frame:${frame.id}`)
  const plan = frame.source.kind === 'generate' ? frameImagePlanFromSource(frame.source) : null
  const mentions = useShotMentionSource(
    { ...shot, frames: undefined, referenceBindings: plan?.referenceBindings },
    frameMentionInput?.anchorCards ?? [],
    frameMentionInput?.pool ?? { canvasAssets: [], projectAssets: [] },
  )
  const keyframeMention = frameMentionInput ? mentions : undefined
  const { effectiveModelOption, resolved } = React.useMemo(
    () => resolveActiveFrameModel(plan, defaultImageModel, imageModelOptions, orderedVendorKeys),
    [plan, defaultImageModel, imageModelOptions, orderedVendorKeys],
  )
  const row: ReferenceRow = {
    mode: resolved.mode,
    archetype: resolved.archetype,
    canSwitchMode: !hasUsableResult(exec?.keyframeNode) && frameState?.status !== 'generating',
  }
  const disabledAddReason = !effectiveModelOption
    ? t('storyboardEditor.frames.refNoModel')
    : t('storyboardEditor.frames.refUnsupported')
  const characterNameByUrl = keyframeMention?.characterNameByUrl
  const chipNames = React.useMemo(() => referenceChipNamesOf(plan?.referenceBindings, characterNameByUrl), [plan?.referenceBindings, characterNameByUrl])
  const handlers = useKeyframeReferenceHandlers({
    frameId: frame.id,
    row,
    resolvedModel: resolved,
    referenceByUrl: keyframeMention?.referenceByUrl ?? referenceByUrl,
    onUpdate,
  })

  return (
    <>
      {frame.source.kind === 'generate' ? (
        plan ? (
        <>
          <ShotReferenceStrip
            mode={resolved.mode}
            archetype={resolved.archetype}
            bindings={plan.referenceBindings}
            requireAll
            alwaysShowAdd
            disabledAddReason={disabledAddReason}
            onEdit={handlers.onEdit}
            onRemove={handlers.onRemove}
            onInsertMention={(url) => frameEditorRef.current?.chain().focus().insertAssetMention(url, (keyframeMention?.currentReferenceUrls.indexOf(url) ?? -1) + 1 || undefined).run()}
            thumbnailByUrl={keyframeMention?.thumbnailByUrl}
            characterNameByUrl={characterNameByUrl}
            canSwitchMode={row.canSwitchMode}
            notice={handlers.notice}
            layout={{ placement: 'above' }}
          />
          <ReferenceNamesContext.Provider value={chipNames}>
            <PromptEditor
              key={frame.id}
              owner={{
                ...(framePromptSource ?? {
                  id: framePromptId(shotKey, frame.id),
                  subscribe: () => () => {},
                  getSnapshot: () => plan.prompt ?? '',
                }),
                write: handlers.writePrompt,
              }}
              ariaLabel={t('storyboardEditor.frames.framePromptAria', { index: shot.index, position: frameIndex + 1 })}
              placeholder={t('storyboardEditor.frames.framePromptPlaceholder')}
              className="flex-1 px-2.5 py-2 text-body-sm leading-normal [&_.ProseMirror]:min-h-[42px] [&_.ProseMirror]:max-h-[105px] [&_.ProseMirror]:overflow-y-auto"
              mentionCandidates={keyframeMention?.currentReferenceUrls}
              mentionSearch={keyframeMention?.mentionSearch}
              refusedMentions={handlers.refusedMentions}
              onMentionSelect={keyframeMention?.onMentionSelect}
              mentionUpload={keyframeMention?.mentionUpload}
              onReady={(editor) => { frameEditorRef.current = editor; carryFrameHistory(editor) }}
            />
          </ReferenceNamesContext.Provider>
        </>
        ) : null
      ) : (
        <div className="flex min-h-[58px] items-center gap-2.5 px-2.5 py-2" data-shot-frame-source={frame.source.kind}>
          {frame.source.binding.url ? (
            <img
              src={frame.source.binding.url}
              alt={frame.source.binding.name ?? ''}
              className="h-10 w-16 shrink-0 rounded-nomi-sm border border-nomi-line object-cover"
            />
          ) : null}
          <div className="min-w-0 flex-1">
            <div className="truncate text-body-sm font-medium text-nomi-ink">
              {frame.source.binding.name || t('storyboardEditor.frames.sourceAssetLabel')}
            </div>
            <div className="truncate text-micro text-nomi-ink-60">
              {frame.source.kind === 'previous-tail' && previousShotTail?.shotId === frame.source.sourceShotId
                ? t('storyboardEditor.frames.sourcePreviousTailLabel', { index: previousShotTail.shotIndex })
                : t('storyboardEditor.frames.sourceAssetLabel')}
            </div>
          </div>
        </div>
      )}
      {frameState?.status === 'failed' && frameState.errorMessage ? (
        <div
          role="alert"
          data-shot-frame-error={frame.id}
          className="flex items-center gap-1.5 border-t border-workbench-danger/25 bg-workbench-danger-soft/40 px-2.5 py-1.5 text-micro text-workbench-danger"
        >
          <IconAlertTriangle size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} className="shrink-0" aria-hidden />
          <span className="min-w-0 flex-1 break-words">{frameState.errorMessage}</span>
        </div>
      ) : null}

      <ShotFrameEditorBar
        key={frame.id}
        frame={frame}
        frameIndex={frameIndex}
        frameCount={frameCount}
        frameBox={frameBox}
        projectId={projectId}
        imageModelOptions={imageModelOptions}
        defaultImageModel={defaultImageModel}
        previousShotTail={previousShotTail}
        onPatchGeneratedPlan={(patch) => {
          onUpdate((latest) => patchGeneratedFramePlanById(latest, frame.id, patch))
        }}
        onPickAsset={(asset) => {
          const updated = onUpdate((latest) => {
            // 等待文件时，原格可能已删除、改写或切成了图片镜。迟到的结果不能盖掉新稿。
            if (latest.shotKind === 'image' || shotFrameById(latest, frame.id)?.source !== frame.source) return {}
            return setShotFrameSourceById(latest, frame.id, {
              kind: 'asset',
              binding: {
                url: asset.renderUrl,
                ...(asset.name ? { name: asset.name } : {}),
                ...(asset.origin?.source === 'canvas' ? { sourceNodeId: asset.origin.nodeId } : {}),
              },
            })
          })
          const source = updated && shotFrameById(updated, frame.id)?.source
          return source?.kind === 'asset' && source.binding.url === asset.renderUrl
        }}
        onUsePreviousTail={(tail) => {
          onUpdate((latest) => setShotFrameSourceById(latest, frame.id, {
            kind: 'previous-tail',
            sourceShotId: tail.shotId,
            sourceNodeId: tail.nodeId,
            sourceResultId: tail.resultId,
            binding: {
              url: tail.url,
              ...(tail.name ? { name: tail.name } : {}),
              sourceNodeId: tail.nodeId,
            },
          }))
        }}
        onSwitchToGenerate={() => {
          onUpdate((latest) => setShotFrameSourceById(latest, frame.id, {
            kind: 'generate',
            prompt: '',
          }))
        }}
        onMoveLeft={onMoveLeft}
        onMoveRight={onMoveRight}
        onDeleteFrame={onDeleteFrame}
        onGenerateImage={onGenerateImage}
        generating={generating || frameState?.status === 'generating'}
        queued={Boolean(frameState?.queued)}
        queuedNodeId={frameState?.queued ? frameState.nodeId ?? undefined : undefined}
        failed={frameState?.status === 'failed'}
      />
    </>
  )
}
