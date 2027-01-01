import { NodeGenerationStatus } from '../../../generationCanvas/nodes/NodeGenerationStatus'
import { StoryboardOverrideBadge } from '../../../generationCanvas/nodes/StoryboardOverrideBadge'
import { resolveStoryboardOverride } from '../exec/storyboardOverrideActions'
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import {
  IconAlertTriangle,
  IconArrowRight,
  IconCheck,
  IconCopy,
  IconDots,
  IconFocus2,
  IconGripVertical,
  IconLock,
  IconLockOpen,
  IconPlus,
  IconRefresh,
  IconTrash,
  type Icon,
} from '../../../../vendor/tablerIcons'
import { cn } from '../../../../utils/cn'
import { AnchoredPopover } from '../../../../design'
import type { MentionSuggestionItem, MentionUploadControls } from '../../../assets/AssetMentionSuggestionList'
import { stableShotId, type PlanAnchor, type PlanShot } from '../../../generationCanvas/agent/storyboardPlan'
import { NO_SCENE_VALUE, type PlanShotEdit } from '../../../generationCanvas/agent/storyboardPlanEdits'
import { findModelOptionByIdentifier } from '../../../../config/modelOptionResolvers'
import { useVendorPreferenceOrder } from '../../../common/useVendorPreference'
import type { StoryboardProfile } from '../../../generationCanvas/agent/storyboardPlan'
import type { ModelOption } from '../../../../config/models'
import { modelChoiceOnNode, resolveKeyframeModel, resolveShotArchetypeMode, shotModelChoice, shotModelOption } from './shotRowModel'
import { missingSlotText } from '../shotPresentation'
import { isPortraitBox, visualColumnWidth, type FrameMediaBox } from './shotFrameGeometry'
import { videoVisualExec, type ShotRowExec } from '../exec/storyboardRowStatus'
import { useStoryboardDefaultModel } from './useStoryboardDefaultModel'
import type { Editor } from '@tiptap/react'
import StoryboardRowShell from './StoryboardRowShell'
import { useStoryboardRowDensity } from './storyboardRowDensity'
import StoryboardShotFrame from './StoryboardShotFrame'
import StoryboardFrameActions from './StoryboardFrameActions'
import StoryboardVariantsDrawer from './StoryboardVariantsDrawer'
import ShotReferenceStrip from './ShotReferenceStrip'
import ShotFrameStrip from './ShotFrameStrip'
import ShotActiveFrameEditor from './ShotActiveFrameEditor'
import { ShotHeadingBar, ShotRefChangedLine, ShotRowMenuItem, ShotTransitionEditor } from './ShotTransitionEditor'
import type { PreviousShotTailSource } from './ShotFrameEditorBar'
import { useShotFrameEditing } from './useShotFrameEditing'
import { modeDisplayLabel, referenceCapableSibling } from './shotReferenceCells'
import { orderedReferenceUrls, referenceFromAddress, removeReferenceWithMention, type ShotReferencePick } from './shotReferenceSlots'
import { followMentions, type ReferenceRow } from './shotReferencePlacement'
import { referenceChipNamesOf, useReferenceEdits, useReferenceNotice } from './shotReferenceEdits'
import { ReferenceNamesContext } from '../../../assets/referenceNames'
import type { useShotRowMentions } from './useShotMentionSource'
import ShotComposerBar from './ShotComposerBar'
import ShotSentAspectNote from './ShotSentAspectNote'
import { storyboardSentAspect } from './storyboardComposerModel'
import PromptSkeletonSegments from './PromptSkeletonSegments'
import type { NomiEditorSource } from '../../../common/useNomiRichTextEditor'
import type { ShotVariant } from './shotVariants'
import { usePromptHistoryCarry } from './promptHistoryCarry'
import { isClickOnOwnSurface } from '../../../../design/ownSurfaceClick'
import { hasPrimaryModifier } from '../../../../design/platformShortcut'
import { isShortcutTextTarget } from '../../../shortcutSurface'

/**
 * 分镜表的一行：`[行首 | 视觉列 | 内容列]`（2026-10-06 第二轮，版面由协调会话定；行网格在 `StoryboardRowShell`）。
 *
 *   · 视觉列 = 预览框（全表同一只，整片画幅定）+ 结果动作（有结果才占位）+ 参考缩略图条（36 方块，带 ×、序号对芯片）；
 *   · 内容列 = 提示词（内联 @ 芯片，2–5 行，超出滚动）+ 底栏（画布同款模型按钮 + 参数汇总按钮，右端「生成」）。
 *
 * 用户 10-05：「复用我们目前的交互」；10-06：「优化左侧的显示……我们原来的设计是为了空间，把参考的图片放到了左边」。
 * 行首那枚复选框是**选中**（作用于交给 Agent 与删除）；
 */

type Props = {
  actionBusy?: boolean
  shot: PlanShot
  /** 这一镜提示词的 owner 读口（store 里此刻的值）：提示词框出生时按它读。设计实验室交 `fixedEditorOwner(提示词)`。 */
  promptSource: NomiEditorSource<string>
  keyframePromptSource?: NomiEditorSource<string>
  framePromptSourceOf?: (frameId: string) => NomiEditorSource<string>
  transitionPromptSourceOf?: (fromFrameId: string, toFrameId: string) => NomiEditorSource<string>
  keyframeDefaultModel?: Parameters<typeof resolveKeyframeModel>[1]
  frameMentionInput?: ReturnType<typeof useShotRowMentions>['frameMentionInput']
  projectId?: string | null
  imageModelOptions?: ModelOption[]
  frameImageUrls?: Readonly<Record<string, string>>
  previousShotTail?: PreviousShotTailSource | null
  anchors: PlanAnchor[]
  modelOptions?: ModelOption[]
  exec?: ShotRowExec | undefined
  /** 这一行生效的画幅（storyboardShotScope.effectiveShotAspect）。 */
  aspect: string
  /** 整张表共用的媒体盒（`tableFrameMediaBox`）——行不自己按画幅算，算了混排就又不齐（§2.4 修订）。 */
  frameBox: FrameMediaBox
  /** 改这一行的画幅覆盖；传 null = 收回覆盖，跟随整片默认。 */
  onChangeAspect: (aspect: string | null) => void
  /** 行首复选框：把这一行加入 / 移出选中集合（与按住 Ctrl / ⌘ 点行同一件事）。 */
  onToggleSelect?: (() => void) | undefined
  /** 这一镜的历史变体（§2.9）；重生成往里追加，画面格不动。 */
  variants?: readonly ShotVariant[]
  adoptedVariantId?: string | undefined
  onAdoptVariant?: ((variant: ShotVariant) => void) | undefined
  onDeleteVariant?: ((variant: ShotVariant) => void) | undefined
  /** 这次产出的 `@tag`（§2.10）——下一镜靠它 @ 得出来。 */
  outputTag?: string | undefined
  mentionSearch?: (query: string) => MentionSuggestionItem[]
  onMentionSelect?: (item: MentionSuggestionItem) => number
  currentRefUrls?: string[]
  mentionUpload?: MentionUploadControls
  /** 提示词里多出来的一张图是谁（参考卡 / 画布结果 / 项目文件）。没给就只按地址认。 */
  referenceByUrl?: (url: string) => ShotReferencePick
  /** 参考行小方块按原图地址查小图预览地址。 */
  thumbnailByUrl?: (url: string) => string | undefined
  storyboardProfile?: StoryboardProfile
  onRevealAnchor?: ((anchorId: string) => void) | undefined
  onGenerate?: (() => void) | undefined
  onGenerateFrame?: ((frameId: string) => void) | undefined
  onOpenPreview?: (() => void) | undefined
  onRegenerate?: (() => void) | undefined
  /** 可找回态的**免费**续查（`recoverNodeResult`）；与 onGenerate/onRegenerate 那两条付费路径分开。 */
  onRecover?: (() => void) | undefined
  onToggleFrozen?: (() => void) | undefined
  /** 设计返工 §2.7：剧本来源只展示设计，不在本轮接真实文稿读写链。 */
  sourceSegment?: { id: string; edited: boolean; onClick?: (() => void) | undefined }
  onInsertBelow?: (() => void) | undefined
  selected?: boolean
  onSelect?: ((event: React.MouseEvent) => void) | undefined
  scenes?: readonly { id: string; title: string }[]
  onCopy?: (() => void) | undefined
  onMoveToScene?: ((sceneId: string) => void) | undefined
  onLocateInCanvas?: (() => void) | undefined
  onKeyboardMove?: ((direction: -1 | 1) => void) | undefined
  onKeyboardFocus?: ((direction: -1 | 1) => void) | undefined
  onRerunFreshRefs?: (() => void) | undefined
  /** 改这一镜：最新的这一镜进、补丁出；返回落下之后的这一镜（null = 没写进去）。`shot` 是画面用的，不拿它算补丁。 */
  onUpdate: (edit: PlanShotEdit) => PlanShot | null
  onRemove: () => void
  promptInvalid?: boolean
  /**
   * 执行计划的行内警示（返工 7 / D1）：这一镜按所选模型的真实档案「超上限 / 低于下限」。
   * 句子由编辑器用 `strategyText` 渲染好传进来——行不认识引擎，也不重复一份判据。
   */
  durationWarning?: { kind: 'overflow' | 'underflow'; text: string; detail: string } | undefined
  draggable?: boolean
  isDragOver?: boolean
  onDragStart?: () => void
  onDragOver?: (event: React.DragEvent) => void
  onDrop?: () => void
  onDragEnd?: () => void
}

/**
 * 行级 Enter 快捷键（「回车 = 去改提示词」）**不许抢走已经聚焦的控件的那一下**。
 *
 * 2026-09-17 实测到的坑：原来的名单只列了文本录入类（`input, textarea, select, contenteditable`），
 * 于是**行内每一颗按钮**——「生成」、行尾 ⋯、画面格那排动作钮——用键盘 Tab 过去之后按 Enter，
 * 都会被这一行 `preventDefault()` 吃掉，焦点直接跳去提示词框。鼠标用户完全看不到这个问题，
 * 键盘用户则是「这颗钮按不动」。
 *
 * 判据改成「这一下 Enter 本来就属于某个控件吗」，而不是「是不是在打字」——
 * 按钮、链接、combobox 的 Enter 都是它们自己的。行自己是个 `div`，不在这张名单里，
 * 所以焦点真落在行上时快捷键照旧。
 */
const ENTER_BELONGS_TO_CONTROL =
  'input, textarea, select, button, a[href], [contenteditable="true"], [role="button"], [role="combobox"], [role="option"], [role="switch"]'

const NO_MODEL_OPTIONS: readonly ModelOption[] = []

export default function StoryboardShotRow(props: Props): JSX.Element {
  const { t } = useTranslation()
  const {
    shot, promptSource, modelOptions, exec, aspect, frameBox, onChangeAspect,
    variants = [], adoptedVariantId, onAdoptVariant, onDeleteVariant, outputTag,
    onGenerate, onOpenPreview, onRegenerate, onRecover, onToggleFrozen,
    onInsertBelow,
    onRerunFreshRefs, onUpdate, onRemove, promptInvalid, durationWarning,
    mentionSearch, onMentionSelect, referenceByUrl = referenceFromAddress, thumbnailByUrl, currentRefUrls, mentionUpload, storyboardProfile, sourceSegment,
  } = props
  const orderedVendorKeys = useVendorPreferenceOrder()
  const referenceChipNames = React.useMemo(() => referenceChipNamesOf(shot.referenceBindings), [shot.referenceBindings])
  const [actionsOpen, setActionsOpen] = React.useState(false)
  const actionsTriggerRef = React.useRef<HTMLButtonElement | null>(null)
  const [variantsOpen, setVariantsOpen] = React.useState(false)
  const editorRef = React.useRef<Editor | null>(null)
  const shotKey = stableShotId(shot)
  const isImageShot = shot.shotKind === 'image'

  // 窗口化后这一行会随滚动卸载 / 重挂：编辑器的撤销历史按目标存在表里，重挂或切目标时接回（promptHistoryCarry）。
  const carryPromptHistory = usePromptHistoryCarry(shotKey)
  // 点参考缩略图 = 在提示词光标处插一枚指向它的 @（画布节点同一手势、同一条 editor 命令）。
  const insertMention = React.useCallback((url: string) => {
    const editor = editorRef.current
    if (!editor || editor.isDestroyed) return
    const position = (currentRefUrls ?? []).indexOf(url)
    editor.chain().focus().insertAssetMention(url, position >= 0 ? position + 1 : undefined).run()
  }, [currentRefUrls])

  const closeMenus = (): void => { setActionsOpen(false) }
  // 视觉列宽：这一行在行网格之外渲染，读不到网格量出的档位，所以参考条与降级框的宽度由 ShotReferenceStrip /
  // 画面格在网格里面各自按档位缩（同一个 context）。这里给的是宽档值。
  const visualWidth = frameBox.width
  const visualHeight = frameBox.height
  // 整片竖版：参考在框右边、提示词不撑满行高（用户选 A）；横版与方图：参考在框下面。
  const portrait = isPortraitBox(frameBox)
  const compactRow = useStoryboardRowDensity() === 'compact'

  // 档案按 (modelKey, modelVendor) 取，模式与画面参与集合走单一主人 resolveShotArchetypeMode（modeForInputs）。
  const modelOption = findModelOptionByIdentifier(modelOptions ?? [], shot.modelKey, shot.modelVendor, orderedVendorKeys)
  const { variantId } = modelChoiceOnNode(shot, exec?.node)
  const resolved = resolveShotArchetypeMode(modelOption, { ...shot, variantId })
  const resolvedMode = resolved?.mode ?? null
  // 没选模型的镜头，画面写「发 / 这次不发」、参考写「用不上」，照它真会用的那个模型（与行状态同一个判定口）。
  const defaultOption = useStoryboardDefaultModel(isImageShot ? 'image' : 'video', modelOptions ?? NO_MODEL_OPTIONS, orderedVendorKeys)
  const sendingOption = shotModelOption(modelOptions ?? NO_MODEL_OPTIONS, shot, exec?.node, defaultOption)
  const sending = resolved ?? (shot.modelKey ? null
    : resolveShotArchetypeMode(sendingOption, { ...shot, ...shotModelChoice(shot, exec?.node) }))
  const resolvedImageModels = React.useMemo(
    () => props.imageModelOptions ?? (modelOptions ?? []).filter((option) => option.kind === 'image'),
    [props.imageModelOptions, modelOptions],
  )
  const defaultImageOption = useStoryboardDefaultModel('image', resolvedImageModels, orderedVendorKeys)
    ?? resolvedImageModels[0]
    ?? null
  const effectiveImageDefault = props.keyframeDefaultModel?.modelKey
    ? props.keyframeDefaultModel
    : defaultImageOption
      ? { modelKey: defaultImageOption.modelKey ?? defaultImageOption.value, modelVendor: defaultImageOption.vendor }
      : props.keyframeDefaultModel
  const visualExec = exec ? videoVisualExec(shot, exec) : undefined
  const frameEditing = useShotFrameEditing({
    shot,
    isImageShot,
    archetype: resolved?.archetype ?? null,
    mode: resolvedMode,
    frameDisplay: sending?.frameDisplay,
    modelOption,
    frameImageUrls: props.frameImageUrls,
    frameStates: exec?.frameStates,
    reservedFrameIds: exec?.reservedFrameIds,
    keyframeResultUrl: exec?.keyframeNode?.result?.thumbnailUrl || exec?.keyframeNode?.result?.url,
    onUpdate,
  })
  const { activeFrame, activeFrameIndex, frameDisplay, activeTransition, pickingPair } = frameEditing
  const sentAspect = storyboardSentAspect(aspect, { ...shot, variantId }, modelOption, resolvedMode)
  // 当前模式用不上的参考图：一句话点名（模式名与下拉同一个出口；换哪个模式才带得上也说出来）。
  // 行上摆着的、想从提示词里放进来的，说的是同一句；模型认不出方式时说模型。
  const ignoredSwitch = sending ? referenceCapableSibling(sending.mode, sending.archetype) : undefined
  const unusedReferenceText = (names: string): string => {
    const mode = sending ? modeDisplayLabel(sending.mode) : modelOption?.label
    if (!mode) return t('storyboardEditor.anchorPolicy.catalogMissing', { index: shot.index })
    return ignoredSwitch
      ? t('storyboardEditor.anchorPolicy.rowIgnored', { names, mode, other: ignoredSwitch.modeLabel })
      : t('storyboardEditor.anchorPolicy.rowIgnoredNoAlt', { names, mode })
  }
  const ignoredNames = (exec?.ignoredAnchors ?? []).map((anchor) => anchor.name).join(t('storyboardEditor.anchorPolicy.nameSeparator'))
  const referenceRow: ReferenceRow = { mode: resolvedMode, archetype: resolved?.archetype ?? null, canSwitchMode: !exec?.displayUrl && exec?.status !== 'generating' }
  const referenceNotice = useReferenceNotice()
  const editReferences = useReferenceEdits(onUpdate, referenceRow.canSwitchMode, sendingOption, variantId)

  // 加号只记住原插入点。切镜、编辑器重挂、选区或原稿变动后，旧列表不能改新稿。
  const startMention = () => {
    const editor = editorRef.current
    if (!editor || editor.isDestroyed || !editor.isEditable || editor.view.composing) return null
    const { doc, selection } = editor.state
    const prompt = promptSource.getSnapshot()
    const at = selection.to <= 1 && !editor.view.hasFocus() ? doc.content.size - 1 : selection.to
    return (item: MentionSuggestionItem) => {
      if (editorRef.current !== editor || editor.isDestroyed || !editor.isEditable || editor.view.composing
        || doc !== editor.state.doc || !selection.eq(editor.state.selection) || promptSource.getSnapshot() !== prompt) return
      const latest = onUpdate(() => ({}))
      if (!latest || stableShotId(latest) !== stableShotId(shot) || latest.prompt !== prompt) return
      const position = orderedReferenceUrls(latest.referenceBindings).indexOf(item.url)
      // 此入口只在无档案时显示。不能替新图编造槽位或编号。
      if (position < 0) {
        referenceNotice.show(unusedReferenceText(item.label || t('storyboardEditor.unnamed')))
        return
      }
      editor.chain().setTextSelection(at).insertAssetMention(item.url, position + 1, item.kind).run()
    }
  }


  /**
   * 已生成/已锁定的行：底栏用一枚状态标签替换「生成」按钮位置，不额外加行（§2.3）。
   * 可找回的行也走这里：它已经付过费了，底栏那枚「生成」是一条会重新扣费的路
   * ——这一行的正解是画面格下方那枚**免费**的「重新拉取结果」，所以这里只留标签、不留付费按钮。
   */
  const statusTag: { icon: Icon; label: string } | null = visualExec?.status === 'locked'
    ? { icon: IconLock, label: t('storyboardEditor.composerBar.frozenTag') }
    : visualExec?.status === 'done'
      ? { icon: IconCheck, label: t('storyboardEditor.composerBar.doneTag') }
      : visualExec?.status === 'recoverable'
        ? { icon: IconRefresh, label: t('storyboardEditor.frame.recoverable') }
        : null
  const missingRequired = visualExec?.status === 'missing-required'
  const generating = props.actionBusy || exec?.status === 'generating'
  // 「这一行现在能不能开生成」只在这里算：按钮和快捷键都读它，按钮没有 / 灰着时快捷键也开不出来。
  const offeredGenerate = statusTag ? undefined : onGenerate
  const keyboardGenerate = missingRequired || generating ? undefined : offeredGenerate
  const grip = (
    <div className="flex flex-col items-center gap-1">
      {/* 拖动把手。它和下面那颗「⋯」曾经**共用同一个 aria-label**（都叫「镜头操作」），
          于是任何按名字找的点击——走查、读屏器、无障碍工具——都落在这一颗上；而它没有 onClick，
          点了什么也不会发生（2026-09-17，W-04：逐镜换画幅的入口因此整条不可达）。
          一个名字只能有一个含义。 */}
      <button
        type="button"
        draggable={props.draggable}
        onDragStart={props.onDragStart}
        onDragEnd={props.onDragEnd}
        className="relative cursor-grab active:cursor-grabbing after:absolute after:-inset-1.5 after:content-['']"
        aria-label={t('storyboardEditor.rowActions.drag')}
        data-storyboard-row-drag={shot.index}
      >
        <IconGripVertical size={15} stroke={1.6} aria-hidden />
      </button>
      {props.onToggleSelect ? (
        <input
          type="checkbox"
          checked={Boolean(props.selected)}
          onChange={props.onToggleSelect}
          aria-label={t('storyboardEditor.selection.rowAria', { index: shot.index })}
          data-storyboard-select={shot.index}
          className="size-3 accent-[var(--nomi-accent)]"
        />
      ) : null}
      <button
        ref={actionsTriggerRef}
        type="button"
        onClick={() => setActionsOpen((value) => !value)}
        aria-label={t('storyboardEditor.rowActions.open')}
        data-storyboard-row-menu-trigger={shot.index}
        // 视觉尺寸受 14px 的行首栏宽约束（改栏宽是布局改动），但**命中区**不必受它约束：
        // ::after 把可点范围撑到约 28px，仍然只有这一颗，不与相邻控件抢（W-04 附带的「命中区偏小」）。
        className="relative grid size-4 place-items-center rounded-nomi-sm text-nomi-ink-40 after:absolute after:-inset-1.5 after:content-[''] hover:bg-nomi-ink-10 hover:text-nomi-ink-80"
      >
        <IconDots size={13} stroke={1.8} />
      </button>
      {/* 行菜单贴着「⋯」开，点外面 / Esc 关：开合交给 AnchoredPopover（同一行底栏 ⋯ 弹层用的就是它），这里不另写监听。
          以前是原地 absolute、只有再点一次「⋯」才收：点别处它一直开着，盖住本镜和下一镜的画面格，
          用户以为在点缩略图，实际点进了「复制镜头」（铁律 ⑫ 走查 LAW12-sb-row-more）。
          点外面那一下是 pointerdown 捕获阶段关菜单（listenOutsidePress）、不吞事件，所以同一下照样落到被点的东西上。 */}
      {actionsOpen ? (
        // Portal 贴锚点：行在表格的 overflow-hidden 里，原地 absolute 的菜单在最后一行会被裁成一条边。
        <AnchoredPopover anchorRef={actionsTriggerRef} align="start" gap={4} onClose={closeMenus}>
        <div
          className="flex min-w-40 flex-col gap-0.5 rounded-nomi-sm border border-nomi-line bg-nomi-paper p-1 shadow-nomi-md"
          data-storyboard-row-menu={shot.index}
          onPointerDown={(event) => event.stopPropagation()}
        >
          {onInsertBelow ? <ShotRowMenuItem icon={<IconPlus />} label={t('storyboardEditor.rowMenu.insertBelow')} onClick={() => { onInsertBelow(); closeMenus() }} /> : null}
          {props.onCopy ? <ShotRowMenuItem icon={<IconCopy />} label={t('storyboardEditor.row.copy')} onClick={() => { props.onCopy?.(); closeMenus() }} /> : null}
          {props.scenes && props.scenes.length > 0 ? (
            <>
              <span className="px-2 pt-1 text-micro text-nomi-ink-40">{t('storyboardEditor.rowMenu.moveToScene')}</span>
              {props.scenes.map((scene) => (
                <ShotRowMenuItem key={scene.id} icon={<IconArrowRight />} label={scene.title} onClick={() => { props.onMoveToScene?.(scene.id); closeMenus() }} />
              ))}
              <ShotRowMenuItem icon={<IconArrowRight />} label={t('storyboardEditor.selection.allScenes')} onClick={() => { props.onMoveToScene?.(NO_SCENE_VALUE); closeMenus() }} />
            </>
          ) : null}
          {props.onLocateInCanvas ? <ShotRowMenuItem icon={<IconFocus2 />} label={t('storyboardEditor.rowMenu.locateInCanvas')} onClick={() => { props.onLocateInCanvas?.(); closeMenus() }} /> : null}
          {/* 画幅不再住这里：参数面板里「比例」那一组就是它的家；首帧总开关已移到分镜表表头。 */}
          {onToggleFrozen && exec?.displayUrl ? (
            <ShotRowMenuItem
              icon={exec.locked ? <IconLockOpen /> : <IconLock />}
              label={exec.locked ? t('storyboardEditor.frame.undoFinalize') : t('storyboardEditor.frame.freeze')}
              onClick={() => { onToggleFrozen(); closeMenus() }}
            />
          ) : null}
          <span className="my-0.5 h-px bg-nomi-line-soft" aria-hidden />
          <ShotRowMenuItem icon={<IconTrash />} label={t('storyboardEditor.rowMenu.deleteUndoable')} danger onClick={() => { onRemove(); closeMenus() }} />
        </div>
        </AnchoredPopover>
      ) : null}
    </div>
  )

  // 视觉列：预览框 → 结果动作（有结果才占位）。列宽 = 框宽（窄档由行网格和画面格按同一档位缩）；参考在提示词框上面一行（B3 / E1a）。
  const visual = (
    <div className="flex flex-col" data-storyboard-visual={shot.index}>
      <div className={compactRow ? 'flex flex-row flex-wrap items-start gap-x-3 gap-y-1' : 'flex flex-col'}>
      {visualExec ? (
        <>
          <StoryboardShotFrame
            shot={shot}
            exec={visualExec}
            aspect={sentAspect ?? aspect}
            box={frameBox}
            onRevealAnchor={props.onRevealAnchor}
            onRecover={onRecover}
            onOpenPreview={onOpenPreview}
            selected={props.selected}
            onSelect={props.onSelect}
          />
          <NodeGenerationStatus node={visualExec.node} keyframeNode={isImageShot ? visualExec.keyframeNode : null} summaryInCard errorInCard={!compactRow && visualExec.status === 'failed'} />
          <StoryboardFrameActions
            exec={visualExec}
            actionBusy={props.actionBusy}
            variants={variants}
            outputTag={outputTag}
            onRegenerate={onRegenerate}
            onRecover={onRecover}
            onOpenVariants={() => setVariantsOpen((open) => !open)}
            onGenerate={offeredGenerate}
          />
        </>
      ) : (
        /* exec 缺省（测试/降级）：纯占位框，仍按表级框出，不让行错位。 */
        <div
          className="relative rounded-nomi border border-dashed border-nomi-ink-20 bg-nomi-ink-05"
          style={{ width: visualWidth, height: visualHeight }}
          data-storyboard-frame-media={sentAspect || aspect || 'default'}
          data-storyboard-visual-box="true"
        >
          <span className="absolute left-1 top-1 rounded-nomi-sm bg-nomi-ink-10 px-1 text-micro tabular-nums text-nomi-ink-60">
            {String(shot.index).padStart(2, '0')}
          </span>
        </div>
      )}
      </div>
    </div>
  )

  const prompt = (
    <div className="flex min-h-full min-w-0 flex-1 flex-col gap-1.5" data-storyboard-prompt-block="true">
      {exec?.node ? <StoryboardOverrideBadge node={exec.node} shot={shot} modelOptions={modelOptions} onResolve={(field, action) => resolveStoryboardOverride(exec.node!.id, field, action)} /> : null}
      {exec?.ignoredAnchors?.length ? (
        <span className="text-micro text-nomi-ink-40" data-storyboard-anchor-ignored={shot.index} title={exec.ignoredAnchors.map(anchor => `${anchor.name}: ${anchor.reason}`).join('\n')}>
          {sending && ignoredNames ? unusedReferenceText(ignoredNames) : null}
        </span>
      ) : null}
      <ShotSentAspectNote said={aspect} sent={sentAspect} />

      {/* 时长警示（返工 7）：这一镜原样生成会被截断 / 生成不出来——摩擦发生在行上，提示就在行上，
          不必点开上方的执行计划面板才知道是哪一镜。完整机器理由挂 title（和面板「为什么」同一句）。 */}
      {durationWarning ? (
        <span
          className="self-start inline-flex items-center gap-1 rounded-pill bg-nomi-warning/15 px-2 py-0.5 text-micro font-medium text-nomi-warning"
          title={durationWarning.detail}
          data-storyboard-row-duration-warning={durationWarning.kind}
          aria-label={t('storyboardEditor.strategy.rowWarningAria', { index: shot.index, reason: durationWarning.detail })}
        >
          <IconAlertTriangle size={11} stroke={2} aria-hidden />
          {durationWarning.text}
        </span>
      ) : null}

      {!isImageShot ? <ShotHeadingBar shot={shot} display={frameDisplay} /> : null}

      {/* 单行画面条：点哪张改哪张，点「视频」回动作与运镜；张数多时只滚缩略图区，行尾两颗按钮常驻可见。 */}
      {!isImageShot ? (
        <ShotFrameStrip
          shotIndex={shot.index}
          display={frameDisplay}
          frameBox={frameBox}
          activeFrameId={activeFrame?.id ?? null}
          frameImageUrls={frameEditing.mergedFrameImageUrls}
          frameStates={exec?.frameStates}
          hasInactiveDraft={Boolean(shot.inactiveFirstFrameDraft)}
          pickingPair={pickingPair}
          onSelectVideo={frameEditing.selectVideo}
          onSelectFrame={frameEditing.selectFrame}
          onTogglePairPick={frameEditing.togglePairPick}
          onAddFrame={frameEditing.addFrame}
          onRestoreDraft={frameEditing.restoreDraft}
          onMoveFrame={frameEditing.moveFrame}
        />
      ) : null}

      {/* 单一提示词框：全镜永远只有这一个框，视频态改运镜/过渡、点缩略图原地切为改那张画面。 */}
      <div
        data-storyboard-single-editor={activeFrame ? `frame:${activeFrame.id}` : 'video'}
        className={cn('flex min-h-0 flex-1 flex-col rounded-nomi-sm border', promptInvalid && !activeFrame ? 'border-workbench-danger bg-nomi-paper' : 'border-nomi-line-soft bg-nomi-ink-05/35 focus-within:border-nomi-line focus-within:bg-nomi-paper')}
      >
        {activeFrame ? (
          <ShotActiveFrameEditor
            shot={shot}
            shotKey={shotKey}
            frame={activeFrame}
            frameIndex={activeFrameIndex}
            frameCount={frameDisplay.totalCount}
            frameBox={frameBox}
            aspect={aspect}
            projectId={props.projectId ?? null}
            exec={exec}
            frameState={exec?.frameStates?.[activeFrame.id]}
            imageModelOptions={resolvedImageModels}
            defaultImageModel={effectiveImageDefault}
            frameMentionInput={props.frameMentionInput}
            referenceByUrl={referenceByUrl}
            framePromptSource={
              props.framePromptSourceOf
                ? props.framePromptSourceOf(activeFrame.id)
                : activeFrameIndex === 0
                  ? props.keyframePromptSource
                  : undefined
            }
            previousShotTail={props.previousShotTail}
            onUpdate={onUpdate}
            onMoveLeft={() => frameEditing.moveFrame(activeFrame.id, activeFrameIndex - 1)}
            onMoveRight={() => frameEditing.moveFrame(activeFrame.id, activeFrameIndex + 1)}
            onDeleteFrame={() => frameEditing.deleteFrame(activeFrame.id)}
            onGenerateImage={
              props.onGenerateFrame
                ? () => props.onGenerateFrame?.(activeFrame.id)
                : activeFrameIndex === 0
                  ? offeredGenerate
                  : undefined
            }
            generating={props.actionBusy || exec?.frameStates?.[activeFrame.id]?.status === 'generating'}
          />
        ) : (
          <>
            {sourceSegment ? (
              <div className="flex items-center gap-1.5 border-b border-nomi-line-soft px-2.5 py-1.5" data-storyboard-source-segment={sourceSegment.id} data-storyboard-prompt-origin={sourceSegment.edited ? 'script-edited' : 'script-derived'}>
                {sourceSegment.onClick ? (
                  <button type="button" onClick={sourceSegment.onClick} className="rounded-pill bg-nomi-ink-10 px-1.5 py-0.5 text-micro text-nomi-ink hover:underline">
                    {sourceSegment.id}
                  </button>
                ) : (
                  <span className="rounded-pill bg-nomi-ink-10 px-1.5 py-0.5 text-micro text-nomi-ink">{sourceSegment.id}</span>
                )}
                <span className="text-micro text-nomi-ink-40">
                  {sourceSegment.edited ? t('storyboardEditor.scriptProvenance.edited') : t('storyboardEditor.scriptProvenance.original')}
                </span>
              </div>
            ) : null}

            {!isImageShot && frameDisplay.supportsTransitions && activeTransition ? (
              <ShotTransitionEditor
                shot={shot}
                shotKey={shotKey}
                pairs={frameDisplay.transitionPairs}
                active={activeTransition}
                onSelectPair={frameEditing.setSelectedTransitionKey}
                sourceOf={props.transitionPromptSourceOf}
                onUpdate={onUpdate}
              />
            ) : (
              <>
                <ShotReferenceStrip
                  mode={referenceRow.mode}
                  archetype={referenceRow.archetype}
                  bindings={shot.referenceBindings}
                  onEdit={editReferences}
                  onRemove={(slotKey, url) => {
                    referenceNotice.clear()
                    editReferences((latest) => {
                      const next = removeReferenceWithMention(latest.prompt, latest.referenceBindings, slotKey, url)
                      return next ? { referenceBindings: next.bindings, ...(next.prompt !== latest.prompt ? { prompt: next.prompt } : {}) } : {}
                    })
                  }}
                  onInsertMention={mentionSearch ? insertMention : undefined}
                  thumbnailByUrl={thumbnailByUrl}
                  mention={mentionSearch ? { search: mentionSearch, upload: mentionUpload, start: startMention } : undefined}
                  canSwitchMode={referenceRow.canSwitchMode}
                  notice={referenceNotice}
                  layout={{ placement: 'above' }}
                />
                <ReferenceNamesContext.Provider value={referenceChipNames}>
                <PromptSkeletonSegments
                  promptSource={promptSource}
                  profile={storyboardProfile}
                  ranges={shot.promptSegments}
                  onChange={(edit) => {
                    referenceNotice.clear()
                    editReferences((latest) => {
                      const { prompt: nextPrompt, ranges } = edit(latest)
                      return { prompt: nextPrompt, promptSegments: ranges, ...followMentions(referenceRow, latest, nextPrompt, referenceByUrl).patch }
                    })
                  }}
                  editorProps={{
                    ariaLabel: t('storyboardEditor.promptAria', { index: shot.index }),
                    placeholder: isImageShot ? t('storyboardEditor.imagePromptPlaceholder') : t('storyboardEditor.videoPromptPlaceholder'),
                    // 至少两行、最多约五行，超出在框里滚动——行高由视觉列定，提示词不把行撑高。
                    className: 'flex-1 px-2.5 py-2 text-body-sm leading-normal [&_.ProseMirror]:min-h-[42px] [&_.ProseMirror]:max-h-[105px] [&_.ProseMirror]:overflow-y-auto',
                    mentionCandidates: currentRefUrls,
                    mentionSearch,
                    refusedMentions: (nextPrompt) => {
                      const latest = onUpdate(() => ({}))
                      const refused = latest ? followMentions(referenceRow, latest, nextPrompt, referenceByUrl).refused : []
                      const [first] = refused
                      // 去掉图的这一笔马上也会走到 onChange，那里先清掉上一句；说话排在它后面。
                      if (first) queueMicrotask(() => {
                        if (first.status === 'no-slot') referenceNotice.show(unusedReferenceText(first.name || t('storyboardEditor.unnamed')))
                        else referenceNotice.showRefused(first)
                      })
                      return refused.map((reference) => reference.url)
                    },
                    onMentionSelect,
                    mentionUpload,
                    onReady: (editor) => { editorRef.current = editor; carryPromptHistory(editor) },
                  }}
                />
                </ReferenceNamesContext.Provider>
              </>
            )}
            <ShotComposerBar
              shot={shot}
              variantId={variantId}
              effectiveModeId={sending?.mode.id}
              effectiveOption={sendingOption}
              modelOptions={modelOptions}
              aspect={aspect}
              onChangeAspect={onChangeAspect}
              onUpdate={onUpdate}
              onGenerate={offeredGenerate}
              generating={generating}
              queued={Boolean(exec?.queued)}
              queuedNodeId={exec?.queuedNodeId}
              generateDisabled={missingRequired}
              generateDisabledReason={missingRequired ? missingSlotText(visualExec.missingSlots[0]?.label) : undefined}
              statusTag={statusTag}
              changePair={frameDisplay.canChangePair ? {
                picking: pickingPair !== null,
                pickedCount: pickingPair?.length ?? 0,
                onStart: frameEditing.startPairPick,
                onCancel: frameEditing.cancelPairPick,
                onConfirm: frameEditing.confirmPairPick,
              } : null}
            />
          </>
        )}
      </div>

      {exec ? (
        <ShotRefChangedLine
          shotIndex={shot.index}
          changedRefs={exec.changedRefs}
          onRerunFreshRefs={onRerunFreshRefs}
          actionBusy={props.actionBusy}
        />
      ) : null}

    </div>
  )

  const footer = (
    variantsOpen && variants.length > 0 ? (
        <StoryboardVariantsDrawer
          shotIndex={shot.index}
          variants={variants}
          adoptedVariantId={adoptedVariantId}
          onAdopt={(variant) => onAdoptVariant?.(variant)}
          onDelete={onDeleteVariant ? (variant) => onDeleteVariant(variant) : undefined}
          onOpenPreview={onOpenPreview ? () => onOpenPreview() : undefined}
          onClose={() => setVariantsOpen(false)}
        />
      ) : null
  )

  return (
    <StoryboardRowShell
      tabIndex={-1}
      onDragOver={props.onDragOver}
      onDrop={props.onDrop}
      onClick={(event) => {
        if (!isClickOnOwnSurface(event)) return
        props.onSelect?.(event)
      }}
      // ⌘/Ctrl+回车归行：在捕获阶段先认下，提示词编辑器就不会同时插一个换行。
      onKeyDownCapture={(event) => {
        if (!hasPrimaryModifier(event) || event.key !== 'Enter' || event.nativeEvent.isComposing) return
        if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return
        event.preventDefault()
        event.stopPropagation()
        keyboardGenerate?.()
      }}
      onKeyDown={(event) => {
        // 弹出菜单经 portal 冒上来的键不是行的；组字中的键归输入法。
        if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target) || event.nativeEvent.isComposing) return
        const arrow = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0
        if (arrow !== 0) {
          // 在框里打字时上下键（含 Alt）归文字；控件自己用掉的（下拉触发钮）也不再挪行。
          if (event.defaultPrevented || isShortcutTextTarget(event.target)) return
          if (event.altKey) {
            event.preventDefault()
            props.onKeyboardMove?.(arrow)
          } else props.onKeyboardFocus?.(arrow)
        } else if (event.key === 'Enter' && !(event.target instanceof HTMLElement && event.target.closest(ENTER_BELONGS_TO_CONTROL))) {
          event.preventDefault()
          const box = event.currentTarget.querySelector<HTMLElement>('[data-prompt-box="true"] [contenteditable="true"]')
          box?.focus()
        }
      }}
      className={cn(props.selected && 'bg-nomi-accent-soft')}
      dataAttributes={{
        'data-storyboard-row': shot.index,
        ...(props.selected ? { 'data-selected': 'true' } : {}),
      }}
      dropIndicator={props.isDragOver}
      grip={grip}
      visual={visual}
      visualWidth={visualColumnWidth(frameBox, false)}
      contentStretch={!portrait}
      prompt={prompt}
      footer={variantsOpen ? footer : undefined}
    />
  )
}
