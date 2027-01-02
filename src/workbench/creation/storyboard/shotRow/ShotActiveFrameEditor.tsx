import { useStoryboardDefaultModel } from './useStoryboardDefaultModel'
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import type { Editor } from '@tiptap/react'
import { IconAlertTriangle } from '../../../../vendor/tablerIcons'
import { ICON_TIERS } from '../../../../design'
import type { ModelOption } from '../../../../config/models'
import { useVendorPreferenceOrder } from '../../../common/useVendorPreference'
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
import { framePromptId, effectiveStoryboardModel, effectiveStoryboardModelOption, resolveFrameImagePlanModel, type resolveKeyframeModel } from './shotRowModel'
import { useGenerationCanvasStore } from '../../../generationCanvas/store/generationCanvasStore'
import { referenceChipNamesOf, useKeyframeReferenceHandlers } from './shotReferenceEdits'
import type { ReferenceRow } from './shotReferencePlacement'
import type { ShotReferencePick } from './shotReferenceSlots'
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

/** 已绑图片、上镜尾帧：那张图和它从哪儿来。 */
function BoundFrameSummary({ source, previousShotTail }: {
  source: Exclude<ShotFrame['source'], { kind: 'generate' }>; previousShotTail: PreviousShotTailSource | null | undefined
}): JSX.Element {
  const { t } = useTranslation()
  return (
    <div className="flex min-h-[58px] items-center gap-2.5 px-2.5 py-2" data-shot-frame-source={source.kind}>
      {source.binding.url ? (
        <img
          src={source.binding.url}
          alt={source.binding.name ?? ''}
          className="h-10 w-16 shrink-0 rounded-nomi-sm border border-nomi-line object-cover"
        />
      ) : null}
      <div className="min-w-0 flex-1">
        <div className="truncate text-body-sm font-medium text-nomi-ink">
          {source.binding.name || t('storyboardEditor.frames.sourceAssetLabel')}
        </div>
        <div className="truncate text-micro text-nomi-ink-60">
          {source.kind === 'previous-tail' && previousShotTail?.shotId === source.sourceShotId
            ? t('storyboardEditor.frames.sourcePreviousTailLabel', { index: previousShotTail.shotIndex })
            : t('storyboardEditor.frames.sourceAssetLabel')}
        </div>
      </div>
    </div>
  )
}

function FrameErrorLine({ frameId, message }: { frameId: string; message: string | null | undefined }): JSX.Element | null {
  if (!message) return null
  return (
    <div
      role="alert"
      data-shot-frame-error={frameId}
      className="flex items-center gap-1.5 border-t border-workbench-danger/25 bg-workbench-danger-soft/40 px-2.5 py-1.5 text-micro text-workbench-danger"
    >
      <IconAlertTriangle size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} className="shrink-0" aria-hidden />
      <span className="min-w-0 flex-1 break-words">{message}</span>
    </div>
  )
}

/** 生成图这张画面的上半截：参考条 + 静态画面提示词框。 */
function GeneratedFrameBody({
  shot, shotKey, frame, frameIndex, plan, resolved, canSwitchMode, hasModel, handlers, mention, framePromptSource, onEditorReady, onInsertMention,
}: Pick<Props, 'shot' | 'shotKey' | 'frame' | 'frameIndex' | 'framePromptSource'> & {
  plan: NonNullable<ReturnType<typeof frameImagePlanFromSource>>
  resolved: ReturnType<typeof resolveFrameImagePlanModel>
  canSwitchMode: boolean
  hasModel: boolean
  handlers: ReturnType<typeof useKeyframeReferenceHandlers>
  mention: ReturnType<typeof useShotMentionSource> | undefined
  onEditorReady: (editor: Editor) => void
  onInsertMention: (url: string) => void
}): JSX.Element {
  const { t } = useTranslation()
  const chipNames = React.useMemo(() => referenceChipNamesOf(plan.referenceBindings), [plan.referenceBindings])
  return (
    <>
      <ShotReferenceStrip
        mode={resolved.mode}
        archetype={resolved.archetype}
        bindings={plan.referenceBindings}
        requireAll
        alwaysShowAdd
        disabledAddReason={hasModel ? t('storyboardEditor.frames.refUnsupported') : t('storyboardEditor.frames.refNoModel')}
        onEdit={handlers.onEdit}
        onRemove={handlers.onRemove}
        onInsertMention={onInsertMention}
        thumbnailByUrl={mention?.thumbnailByUrl}
        canSwitchMode={canSwitchMode}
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
          mentionCandidates={mention?.currentReferenceUrls}
          mentionSearch={mention?.mentionSearch}
          refusedMentions={handlers.refusedMentions}
          onMentionSelect={mention?.onMentionSelect}
          mentionUpload={mention?.mentionUpload}
          onReady={onEditorReady}
        />
      </ReferenceNamesContext.Provider>
    </>
  )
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
  const frameId = frameState?.nodeId ?? (frameIndex === 0 ? exec?.keyframeNode?.id : undefined)
  const frameNode = useGenerationCanvasStore(state => state.nodes.find(node => node.id === frameId))
    ?? (frameId === exec?.keyframeNode?.id ? exec?.keyframeNode : undefined)
  const recommended = useStoryboardDefaultModel('image', imageModelOptions, orderedVendorKeys, undefined, plan ?? undefined)
  const frameDefault = defaultImageModel ?? recommended
  const choice = effectiveStoryboardModel(plan ?? {}, frameNode, frameDefault)
  // 不给默认时仍认不出任何型号 = 卡上、出片记录里都没有自己的型号，上面那个就是默认给的。
  const ownChoice = effectiveStoryboardModel(plan ?? {}, frameNode)
  const followsDefault = !ownChoice.modelKey && !ownChoice.requiresModelSelection
  const effectiveModelOption = plan ? effectiveStoryboardModelOption(imageModelOptions, choice, orderedVendorKeys) : null
  const resolved = resolveFrameImagePlanModel(plan ?? undefined, frameDefault, frameNode, effectiveModelOption)
  const row: ReferenceRow = {
    mode: resolved.mode,
    archetype: resolved.archetype,
    canSwitchMode: !hasUsableResult(frameNode ?? exec?.keyframeNode) && frameState?.status !== 'generating',
  }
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
        <GeneratedFrameBody
          shot={shot} shotKey={shotKey} frame={frame} frameIndex={frameIndex} plan={plan}
          resolved={resolved} canSwitchMode={row.canSwitchMode} hasModel={Boolean(effectiveModelOption)}
          handlers={handlers} mention={keyframeMention} framePromptSource={framePromptSource}
          onEditorReady={(editor) => { frameEditorRef.current = editor; carryFrameHistory(editor) }}
          onInsertMention={(url) => frameEditorRef.current?.chain().focus().insertAssetMention(url, (keyframeMention?.currentReferenceUrls.indexOf(url) ?? -1) + 1 || undefined).run()}
        />
        ) : null
      ) : (
        <BoundFrameSummary source={frame.source} previousShotTail={previousShotTail} />
      )}
      <FrameErrorLine frameId={frame.id} message={frameState?.status === 'failed' ? frameState.errorMessage : undefined} />

      <ShotFrameEditorBar
        key={frame.id}
        frame={frame}
        frameIndex={frameIndex}
        frameCount={frameCount}
        frameBox={frameBox}
        projectId={projectId}
        imageModelOptions={imageModelOptions}
        defaultImageModel={frameDefault}
        effectiveChoice={choice}
        followsDefault={followsDefault}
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
