import { userFailureText } from '../../../observability/userText'
import React from 'react'
import { hostedAssetUrl, importWorkbenchLocalAssetFile } from '../../../api/assetUploadApi'
import { dropKindFromFile, dropKindFromMime, type AssetDropKind } from '../../../generationCanvas/model/nodeAssetDrop'
import { isProjectExecutionContextCurrent, isProjectImportCancellation, withProjectAction } from '../../../project/projectCanvasReadSurface'
import { useTranslation } from 'react-i18next'
import { translateModelDisplayText } from '../../../../i18n/modelDisplayText'
import { notify } from '../../../../ui/notificationPolicy'
import { clipReferenceName, dedupeChipNames } from '../../../assets/referenceNames'
import { referenceSlotAccept } from '../../../generationCanvas/nodes/controls/archetypeMeta'
import type { Editor } from '@tiptap/react'
import type { MentionSuggestionItem } from '../../../assets/AssetMentionSuggestionList'
import type { NomiEditorSource } from '../../../common/useNomiRichTextEditor'
import { stableShotId, type PlanShot } from '../../../generationCanvas/agent/storyboardPlan'
import {
  frameImagePlanFromSource,
  openingGeneratedFramePlan,
  patchGeneratedFramePlanById,
  patchOpeningGeneratedFrame,
  shotFrameById,
  type FrameImagePlan,
} from '../../../../../electron/shared/storyboard/shotFrames'
import type { ModelOption } from '../../../../config/models'
import { resolveShotArchetypeMode } from './shotRowModel'
import { resolveStoryboardParameterEdit } from './storyboardComposerModel'
import type { PlanShotEdit } from '../../../generationCanvas/agent/storyboardPlanEdits'
import { followMentions, modeTakingReferences, type ReferenceOwner, type ReferenceRow, type RefusedReference } from './shotReferencePlacement'
import { assertKeyframeReferenceBindings, orderedReferenceUrls, removeReferenceWithMention, type ReferenceBindingMap, type ShotReferencePick } from './shotReferenceSlots'

const WRONG_KIND_KEY = {
  image: 'storyboardEditor.row.slotAccepts.image',
  video: 'storyboardEditor.row.slotAccepts.video',
  audio: 'storyboardEditor.row.slotAccepts.audio',
} as const

export type ReferenceNotice = {
  message: string
  show: (message: string) => void
  /** 有格子、但这一格收不了或满了。 */
  showRefused: (refused: Exclude<RefusedReference, { status: 'no-slot' }>) => void
  clear: () => void
}


/** 参考条与单画面选择器共用同一次项目授权，具体落在哪一格由调用方复核。 */
export function useShotReferenceUpload(projectId: string | null | undefined, notice: ReferenceNotice) {
  const { t } = useTranslation()
  const [uploading, setUploading] = React.useState(false)
  const upload = (file: File, place: (asset: { url: string; kind: AssetDropKind; name: string }) => void, imageOnly = false) => {
    if (uploading) return
    const unavailable = () => notice.show(t('storyboardEditor.exec.actionFailed'))
    const kind = dropKindFromFile(file)
    if (imageOnly && kind !== 'image') return notice.show(t('generationCommon.parameters.imageOnly'))
    if (!kind) return unavailable()
    void withProjectAction(async (context) => {
      if (context.binding.projectId !== projectId) return unavailable()
      notice.clear()
      setUploading(true)
      try {
        const asset = await importWorkbenchLocalAssetFile(file, file.name, {
          projectBinding: context.binding, assertCurrent: context.assertCurrent, signal: context.signal,
          ...(kind === 'image' ? { taskKind: 'image_edit' as const } : {}),
        })
        context.assertCurrent()
        const url = hostedAssetUrl(asset)
        if (!url || asset.projectId !== projectId) return unavailable()
        const actual = dropKindFromMime(typeof asset.data.contentType === 'string' ? asset.data.contentType : null)
        if (imageOnly && actual !== 'image') return notice.show(t('generationCommon.parameters.imageOnly'))
        place({ url, kind: actual ?? kind, name: asset.name || file.name })
      } catch (error) {
        if (!isProjectExecutionContextCurrent(context) || isProjectImportCancellation(error)) return
        notice.show(userFailureText('generationCommon.node.assetDrop.uploadFailed', error))
      } finally {
        if (isProjectExecutionContextCurrent(context)) setUploading(false)
      }
    }, async () => unavailable())
  }
  return { uploading, upload }
}

/** 参考条底下那一行话：图没放进去是因为什么。「+」、@、粘贴说的是同一句。 */
export function useReferenceNotice(): ReferenceNotice {
  const { t } = useTranslation()
  const [message, setMessage] = React.useState('')
  const identity = React.useId()
  return React.useMemo(() => {
    const show = (text: string): void => {
      notify({ identity: `storyboard-reference:${identity}`, reason: 'reference-input', level: 'inline', type: 'error', message: text, present: setMessage })
    }
    return {
      message,
      show,
      showRefused: (refused) => {
        const label = translateModelDisplayText(refused.slot.label)
        show(refused.status === 'full'
          ? t('storyboardEditor.row.slotFull', { label, max: refused.max })
          : t(WRONG_KIND_KEY[referenceSlotAccept(refused.slot.kind)], { label }))
      },
      clear: () => setMessage(''),
    }
  }, [identity, message, t])
}

/**
 * 改这一镜的参考都从这里写。为了放图换过去的方式，图全拿走了就换回原来那个（撤销一次，字、图、方式一起回去）；
 * 他自己选的方式不动，出过结果、正在出的也不动。
 */
export function useReferenceEdits(
  onUpdate: (edit: (latest: PlanShot) => ReferenceOwner & Partial<Pick<PlanShot, 'prompt' | 'promptSegments'>>) => PlanShot | null,
  canSwitchMode: boolean,
  option: ModelOption | null,
  variantId: string | undefined,
) {
  const switched = React.useRef<{ from: string | undefined; to: string } | null>(null)
  return (edit: Parameters<typeof onUpdate>[0]) => {
    let changes: ReturnType<typeof resolveStoryboardParameterEdit>['changes'] = []
    const shot = onUpdate((latest) => {
      let patch = edit(latest)
      if (!('referenceBindings' in patch || 'modeId' in patch)) return patch
      if (patch.modeId) {
        if (patch.modeId !== latest.modeId) switched.current = { from: latest.modeId, to: patch.modeId }
      } else {
        const back = switched.current
        const emptied = patch.referenceBindings && orderedReferenceUrls(patch.referenceBindings).length === 0
        if (back && emptied && canSwitchMode && latest.modeId === back.to) {
          switched.current = null
          patch = { ...patch, modeId: back.from }
        }
      }
      // 放图与数量/秒数只算一次编辑。不能在打开老分镜或重绘时改写。
      const changed = { ...latest, ...patch, variantId }
      const mode = resolveShotArchetypeMode(option, changed)?.mode
      if (!mode) return patch
      const adjusted = resolveStoryboardParameterEdit({ ...changed, modeId: mode.id }, option, changed.params)
      changes = adjusted.changes
      return { ...patch, ...adjusted.patch }
    })
    // 回传本次实际变更，不能把解释字段一并写进分镜。
    return shot ? { shot, changes } : null
  }
}

/** 提示词里的引用块写「小图 + 名字」：名字就是参考框里这张图绑定时的名字（重名加「·2」）。 */
export function referenceChipNamesOf(bindings: ReferenceBindingMap | undefined): Record<string, string> {
  const entries = Object.values(bindings ?? {}).flat().filter(binding => binding?.url && binding.name?.trim())
  const names = dedupeChipNames(entries.map(binding => clipReferenceName(binding.name!)))
  return Object.fromEntries(entries.map((binding, index) => [binding.url, names[index]!]))
}

/** 只去掉这一镜上指向该参考的绑定和 @，参考卡本身留着。 */
export function removeAnchorReferencePatch(latest: PlanShot, anchorId: string): ReferenceOwner & Partial<Pick<PlanShot, 'prompt'>> {
  for (const [slotKey, list] of Object.entries(latest.referenceBindings ?? {})) {
    const binding = list.find(candidate => (candidate.anchorId ?? candidate.url) === anchorId)
    const next = binding && removeReferenceWithMention(latest.prompt, latest.referenceBindings, slotKey, binding.url)
    if (next) return { referenceBindings: next.bindings, ...(next.prompt !== latest.prompt ? { prompt: next.prompt } : {}) }
  }
  return {}
}

/** 无档案时加号只记住原插入点：切镜、编辑器重挂、选区或原稿变动后，旧列表不能改新稿。 */
export function startUnmodeledShotMention(input: {
  editorRef: React.RefObject<Editor | null>
  promptSource: NomiEditorSource<string>
  shot: PlanShot
  onUpdate: (edit: PlanShotEdit) => PlanShot | null
  referenceNotice: ReferenceNotice
  unusedReferenceText: (names: string) => string
  unnamedLabel: string
}) {
  const editor = input.editorRef.current
  if (!editor || editor.isDestroyed || !editor.isEditable || editor.view.composing) return null
  const { doc, selection } = editor.state
  const prompt = input.promptSource.getSnapshot()
  const at = selection.to <= 1 && !editor.view.hasFocus() ? doc.content.size - 1 : selection.to
  return (item: MentionSuggestionItem) => {
    if (input.editorRef.current !== editor || editor.isDestroyed || !editor.isEditable || editor.view.composing
      || doc !== editor.state.doc || !selection.eq(editor.state.selection) || input.promptSource.getSnapshot() !== prompt) return
    const latest = input.onUpdate(() => ({}))
    if (!latest || stableShotId(latest) !== stableShotId(input.shot) || latest.prompt !== prompt) return
    const position = orderedReferenceUrls(latest.referenceBindings).indexOf(item.url)
    if (position < 0) {
      input.referenceNotice.show(input.unusedReferenceText(item.label || input.unnamedLabel))
      return
    }
    editor.chain().setTextSelection(at).insertAssetMention(item.url, position + 1, item.kind).run()
  }
}

/** 生成帧参考条与提示词的共用写回与校验（支持按帧 ID 写入，沿用同一条 `followMentions` + `requireAll` 路径）。 */
export function useKeyframeReferenceHandlers(input: {
  frameId?: string | undefined
  row: ReferenceRow
  resolvedModel: { modelKey?: string; modelVendor?: string }
  referenceByUrl: (url: string) => ShotReferencePick
  onUpdate: (edit: PlanShotEdit) => PlanShot | null
}) {
  const notice = useReferenceNotice()
  const currentPlanOf = (shot: PlanShot): FrameImagePlan => {
    if (input.frameId) {
      const frame = shotFrameById(shot, input.frameId)
      if (frame?.source.kind === 'generate') return frameImagePlanFromSource(frame.source)
      return { prompt: '' }
    }
    return openingGeneratedFramePlan(shot) ?? { prompt: '' }
  }
  const editKeyframe = (edit: (latestKeyframe: FrameImagePlan) => Partial<FrameImagePlan>) =>
    input.onUpdate((latest) => {
      const current = currentPlanOf(latest)
      const patch = edit(current)
      if (!Object.keys(patch).length) return {}
      return input.frameId
        ? patchGeneratedFramePlanById(latest, input.frameId, patch)
        : patchOpeningGeneratedFrame(latest, patch)
    })
  const withModel = (latestKeyframe: FrameImagePlan, patch: Partial<FrameImagePlan>) =>
    Object.keys(patch).length && input.resolvedModel.modelKey && !latestKeyframe.modelKey
      ? { ...patch, modelKey: input.resolvedModel.modelKey, modelVendor: input.resolvedModel.modelVendor }
      : patch
  const evaluateMentions = (latestKeyframe: FrameImagePlan, nextPrompt: string) => {
    const outcome = followMentions(
      input.row,
      { prompt: latestKeyframe.prompt ?? '', referenceBindings: latestKeyframe.referenceBindings, modeId: latestKeyframe.modeId },
      nextPrompt,
      input.referenceByUrl,
    )
    const targetMode = outcome.patch.modeId ? modeTakingReferences(input.row) ?? input.row.mode : input.row.mode
    if (targetMode && outcome.patch.referenceBindings) {
      try { assertKeyframeReferenceBindings(targetMode, outcome.patch.referenceBindings) }
      catch (cause) {
        const existing = new Set(orderedReferenceUrls(latestKeyframe.referenceBindings))
        const errorUrls = orderedReferenceUrls(outcome.patch.referenceBindings).filter(url => !existing.has(url))
        return { patch: {}, refused: outcome.refused, errorUrls, errorMessage: userFailureText('generationCommon.parameters.referenceFailed', cause) }
      }
    }
    return { ...outcome, errorUrls: [] as string[], errorMessage: '' }
  }
  return {
    notice,
    onEdit: (edit: (latest: ReferenceOwner) => ReferenceOwner) =>
      editKeyframe(latestKeyframe => withModel(latestKeyframe, edit(latestKeyframe))),
    onRemove: (slotKey: string, url: string) => {
      notice.clear()
      editKeyframe((latestKeyframe) => {
        const next = removeReferenceWithMention(latestKeyframe.prompt ?? '', latestKeyframe.referenceBindings, slotKey, url)
        return next ? { referenceBindings: next.bindings, ...(next.prompt !== (latestKeyframe.prompt ?? '') ? { prompt: next.prompt } : {}) } : {}
      })
    },
    writePrompt: (nextPrompt: string) => {
      notice.clear()
      editKeyframe((latestKeyframe) => {
        const outcome = evaluateMentions(latestKeyframe, nextPrompt)
        return { prompt: nextPrompt, ...withModel(latestKeyframe, outcome.patch) }
      })
    },
    refusedMentions: (nextPrompt: string) => {
      const latest = input.onUpdate(() => ({}))
      if (!latest) return []
      const outcome = evaluateMentions(currentPlanOf(latest), nextPrompt)
      if (outcome.errorMessage) {
        queueMicrotask(() => notice.show(outcome.errorMessage))
        return outcome.errorUrls
      }
      const [first] = outcome.refused
      if (first && first.status !== 'no-slot') queueMicrotask(() => notice.showRefused(first))
      return outcome.refused.map(reference => reference.url)
    },
  }
}
