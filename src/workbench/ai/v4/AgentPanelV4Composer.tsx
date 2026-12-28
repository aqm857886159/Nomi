import { TEXT_ACTION_INTENT_PROPS } from '../../api/textActionIntent'
import { V4Row } from './AgentPanelV4Row'
import { MAX_RESIDENT_CANVAS_SELECTION } from '../resident/residentContextSnapshot'
import { CanvasSelectionChips, FoldedSelectionChips } from './CanvasSelectionChips'
// Agent 面板 v4 · 积木 ⑧ composer（AI Elements PromptInput + MiniMax 底栏）
//
// 底栏**逐件**照定稿 Composer 板：`[+] [模型名 ▾] ｜ [Skill] …… [权限 ▾] [↑/■]`
//   [+]      加号用系统文件选择器，按助手附件的准入规则筛选。
//   模型名   **纯文字、无 icon**（用户点名，参照 ChatCut），并管图片/视频/音频三类默认预设。
//   ｜       竖分隔：左边是「这条消息带什么」，右边是「怎么执行」。
//   Skill    IconPackage + 文字；选中后引用落成**上方那颗 chip**——钮上不再点第二次名
//            （2026-09-10：一件事两处反馈，用户读成「这个点是另一个状态」）。
//   圈       这段对话占了多少；点开看明细、整理（AgentPanelV4Context，拍板图 2026-12-26 用量圈）。
//   权限     文字胶囊（参照 MiniMax「自动 ▾」），三档映射合同 approvalPolicy。
//   ↑        圆形发送；运行中变 ■ 停止，占位文案改「可继续输入，将排队发送」。
//
// **没有语音钮**——我们没有语音输入，AI Elements 的 PromptInputSpeechButton 明确不用。
//
// 接线后这个组件是**受控**的：文本、chip、弹层开关、权限档全部由宿主容器持有。
// 早先它自己 `useState` 一个 value，`submit` 就是 `setValue('')`——长得像能发，
// 按下去只是把框清空。受控之后「有东西可发」和「真的发出去了」是同一条路。
import PromptEditor, { type PromptEditorProps } from '../../assets/PromptEditor'
import type { Editor } from '@tiptap/react'
import type { NomiEditorOwner } from '../../common/useNomiRichTextEditor'
import { PromptSuggestionList } from '../../assets/PromptSuggestionPanel'
import { AgentSuggestionContext, dismissSuggestion, insertSuggestionTrigger, isAnySuggestionOpen, isPromptCompositionKey, selectSlashRow, type PromptSlashRow, type SuggestionKeys } from '../../assets/promptSuggestionMenu'
import AssetReferenceButton, { AssetFileButton } from '../../assets/AssetReferenceButton'
import { ReferenceNamesContext } from '../../assets/referenceNames'
import { referenceNameKey, referenceNamesFromKey } from '../../generationCanvas/nodes/canvasReferenceNames'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { mentionUrlsInOrder } from '../../assets/promptMentions'
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../../utils/cn'
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  WorkbenchButton,
  type NomiIdentityIconSource,
} from '../../../design'
import {
  IconArrowUp,
  IconBolt,
  IconBooks,
  IconBulb,
  IconCheck,
  IconHandStop,
  IconPackage,
  IconPlus,
  IconX,
} from './AgentPanelV4Icons'
import type { LaneThinking } from '../../../../electron/shared/agentLane/laneContracts'
import { V4ModelTrigger } from './AgentPanelV4ModelTrigger'
import { V4ContextRing, type V4TidyControls } from './AgentPanelV4Context'
import { AttachmentFace } from './AttachmentFace'
import { TimelineSelectionChip } from './TimelineSelectionChip'
import { approvalPolicyForTier, maxComposerHeight, rowsFromContentHeight, useComposerHeight, shouldSubmitComposer } from './agentPanelV4Logic'
import type { ComposerMode, ComposerPopover, ContextUsage, PermissionTier, V4ComposerReference } from './agentPanelV4Types'
import { DEFAULT_PERMISSION_TIER, PERMISSION_TIERS } from './agentPanelV4Types'

import { SkillMedia } from '../../skillLibrary/SkillMedia'
import { isConfirmEnter } from '../../generationCanvas/spend/confirmEnter'
export { V4ModelPopover, type V4ModelRow } from './AgentPanelV4ModelPopover'

const COMPOSER_INPUT_ATTRIBUTES = { 'data-v4-control': 'input', role: 'textbox', 'aria-multiline': 'true' }

function ComposerChip({ chip, removeLabel, onRemove = chip.onRemove }: {
  chip: V4ComposerReference
  removeLabel: string
  onRemove?: () => void
}): JSX.Element {
  const isLibraryChip = chip.kind === 'skill' || chip.kind === 'prompt'
  const content = (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1.5 rounded-nomi-sm text-caption',
        chip.kind === 'clip' ? 'min-h-6 max-w-full self-center py-0.5' : 'h-6',
        isLibraryChip
          ? 'bg-nomi-ink-05 pl-2 pr-1.5 text-nomi-ink'
          : 'border border-nomi-line pl-1 pr-2 text-micro text-nomi-ink-80',
      )}
      data-v4-chip={chip.kind}
      data-v4-chip-id={chip.id}
    >
      {chip.kind === 'clip' ? (
        <TimelineSelectionChip clip={chip.timelineClip} title={chip.label} />
      ) : chip.kind === 'skill' ? (
        <IconBooks size={14} stroke={1.6} className="shrink-0 text-nomi-ink-80" aria-hidden="true" data-v4-chip-icon="skill" />
      ) : chip.kind === 'prompt' ? (
        <IconBulb size={14} stroke={1.6} className="shrink-0 text-nomi-ink-80" aria-hidden="true" data-v4-chip-icon="prompt" />
      ) : (
        <AttachmentFace chip={chip} />
      )}
      {chip.kind !== 'clip' && <span className="max-w-[150px] truncate">{chip.label}</span>}
      <button
        type="button"
        aria-label={`${removeLabel} ${chip.label}`}
        className="grid size-[18px] shrink-0 place-items-center rounded-sm text-nomi-ink-40 hover:text-nomi-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-nomi-ink"
        onClick={onRemove}
      >
        <IconX size={12} />
      </button>
    </span>
  )
  if (!isLibraryChip) return content
  return <HoverCard><HoverCardTrigger asChild>{content}</HoverCardTrigger>
    <HoverCardContent side="top">
      <SkillMedia cover={chip.cover} preview={chip.preview} illustration={chip.illustration} play className="mb-2 max-h-60 w-full object-contain" />
      <strong>{chip.label}</strong><p className="mt-2 max-h-48 overflow-y-auto whitespace-pre-wrap text-caption leading-relaxed">{chip.description}</p>
    </HoverCardContent>
  </HoverCard>
}

export type AgentPanelV4ComposerProps = {
  panelHeight?: number
  mode?: ComposerMode
  admitting?: boolean
  permission?: PermissionTier
  chips?: readonly V4ComposerReference[]
  /** 3D-BOX「正在改：镜头 N」标签（AgentPanelV4FocusTag）：排在 chip 行最前，不随发送清掉。 */
  focusTag?: React.ReactNode
  /**
   * 草稿的 owner（项目助手草稿 store 的 subscribe / getSnapshot + 写口）。框每次建出来都按它此刻的值，不收渲染时的值。
   * 没给 = 空框。`draftReadOnly` 时框是只读的展示件（设计实验室取景用，交 `fixedEditorOwner(文字)`）。
   */
  draft?: NomiEditorOwner<string>
  draftReadOnly?: boolean
  onSubmit?: (choice?: 'primary' | 'secondary') => void
  /** Delegate plain Enter in an empty editor to this panel's waiting spend button. */
  onEmptyEnter?: () => void
  onStop?: () => void
  onAddFile?: (files: File[]) => void
  /** 贴进来的是文件时由容器收走（它才知道附件住哪）。 */
  onPasteCapture?: React.ClipboardEventHandler<HTMLElement>
  /** 有文件正拖在助手面板上：松手会放进这个框。 */
  dropping?: boolean
  onAddReference?: () => void
  /** 模型钮上显示的文字。没选模型时由调用方给「去选模型」一类的实话，不写死型号。 */
  modelLabel?: string
  /** 当前对话模型的单色品牌标（16px，来自 modelFamilyIcons.ts 单一真源）。 */
  modelIcon?: NomiIdentityIconSource
  /** 当前对话的推理档位与模型支持列表（由 pi `getSupportedThinkingLevels` 单源导出）；只读，钮上带「· 档」用。 */
  thinking?: LaneThinking
  /** 这段对话占了多少，和整理它的动作。不给就不放圈（设计实验室里只看输入框的格子）。 */
  context?: Readonly<{ usage: ContextUsage; tidy: V4TidyControls }>
  /** 当前打开的弹层；一次只开一个（定稿）。 */
  openPopover?: ComposerPopover | null
  onTogglePopover?: (popover: ComposerPopover, open?: boolean) => void
  /** 弹层本体。由容器渲染（它才知道模型/技能清单），composer 只负责定位。 */
  popover?: React.ReactNode
  /** 收起坞（结果全屏）：同一个 composer 落到画面下沿，上限 6 行。 */
  dock?: boolean
  skillSelected?: boolean
  focused?: boolean
  /**
   * 上面那张反问卡正在等答案（2026-09-21 用户拍板：「有问题待答时下方 composer 降一档」）。
   *
   * **降一档不是禁用**：框变淡、占位改成「先回答上面的问题，或继续说别的」，但它照常能用
   * ——用户本来就可以不理那个问题、先说别的。禁用会把「这一刻该答上面那张卡」变成
   * 「你现在什么都不能说」，而那不是真的。
   */
  awaitingAnswer?: boolean
  /** 这段对话还没开始：问一句，不说「继续」。 */
  fresh?: boolean
  /** 编辑器就绪。容器拿着它才能把光标交给输入框（residentComposerFocus），不在页面里找输入框。 */
  onEditorReady?: (editor: Editor) => void
  mentionReferences?: PromptEditorProps['mentionReferences']
  mentionSearch?: PromptEditorProps['mentionSearch']
  onMentionSelect?: PromptEditorProps['onMentionSelect']
  onPopoverKeyDown?: SuggestionKeys['onKeyDown']
  /**
   * 剪辑页右边那张卡里的排法：第一行是形象、输入、发送；模型、技能、用量、权限在第二行。
   * `brief` = 选着一段时平时只有第一行，光标进来或者写了东西，第二行才出来。不给 = 另外三页的排法。
   */
  card?: Readonly<{ placeholder: string; face?: React.ReactNode; brief?: boolean }>
}

/** 没交草稿 owner：空框、只读（只从类型上引用入口模块，几份测试只替换了入口那一个导出）。 */
const EMPTY_DRAFT: NomiEditorOwner<string> = { id: 'empty', subscribe: () => () => undefined, getSnapshot: () => '', write: () => undefined }

export function AgentPanelV4Composer({
  panelHeight = 620,
  mode = 'idle',
  admitting = false,
  permission = DEFAULT_PERMISSION_TIER,
  chips,
  focusTag,
  draft = EMPTY_DRAFT,
  draftReadOnly = false,
  onSubmit,
  onEmptyEnter,
  onStop,
  onAddFile,
  onPasteCapture,
  dropping = false,
  onAddReference,
  modelLabel,
  modelIcon,
  thinking,
  context,
  openPopover = null,
  onTogglePopover,
  popover,
  dock = false,
  skillSelected = false,
  focused = false,
  awaitingAnswer = false,
  fresh = false,
  onEditorReady, mentionReferences, mentionSearch, onMentionSelect, onPopoverKeyDown, card,
}: AgentPanelV4ComposerProps): JSX.Element {
  const { t } = useTranslation()
  const value = React.useSyncExternalStore(draft.subscribe, draft.getSnapshot, draft.getSnapshot)
  const mentionUrls = React.useMemo(() => mentionUrlsInOrder(value), [value])
  const referenceNameSignature = useGenerationCanvasStore((state) => referenceNameKey(mentionUrls, state.nodes))
  const referenceNames = React.useMemo(() => referenceNamesFromKey(referenceNameSignature), [referenceNameSignature])
  const hardRows = Math.max(1, value.split('\n').length)
  const slashMenu: PromptEditorProps['slashMenu'] = onPopoverKeyDown && onTogglePopover ? {
    host: 'agent',
    content: openPopover === 'skill' ? popover : null,
    onOpenChange: open => onTogglePopover('skill', open),
    onKeyDown: onPopoverKeyDown,
  } : undefined
  const editorRef = React.useRef<Editor | null>(null)
  const [editorElement, setEditorElement] = React.useState<HTMLElement | null>(null)
  const editable = !draftReadOnly && draft !== EMPTY_DRAFT
  const skillDisabledReason = !slashMenu || !editable ? t('agentPanelV4.skillUnavailable') : !editorElement ? t('common.loading') : undefined
  const [measuredRows, setMeasuredRows] = React.useState(hardRows)
  const handleEditorReady = React.useCallback((editor: Editor) => {
    editorRef.current = editor
    setEditorElement(editor.view.dom)
    onEditorReady?.(editor)
  }, [onEditorReady])
  React.useLayoutEffect(() => {
    if (!editorElement) return
    const measure = (): void => setMeasuredRows(rowsFromContentHeight(editorElement.scrollHeight))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(editorElement)
    return () => observer.disconnect()
  }, [value, editorElement])
  const rows = Math.max(hardRows, measuredRows)
  const nodes = chips?.filter(chip => chip.kind === 'node') ?? []
  const clips = chips?.filter(chip => chip.kind === 'clip') ?? []
  const hasSelection = nodes.length > 0 || clips.length > 0
  // 剪辑卡最矮时两排缩略图共用 84px，输入行 56px。两行提示要完整显示，单行仍与纸人和发送钮居中。
  const editingClips = Boolean(card && clips.length)
  const removeSelection = (chip: V4ComposerReference) => {
    chip.onRemove()
    editorRef.current?.view.focus()
  }
  const limit = MAX_RESIDENT_CANVAS_SELECTION
  const overLimit = nodes.length > limit
  const blockedReason = overLimit
    ? t('agentPanelV4.canvasLimit', { count: nodes.length, limit })
    : nodes.some(node => node.deleted) ? t('agentPanelV4.canvasDeleted') : undefined
  const reasonId = React.useId()
  const chipRows = overLimit ? 2 : chips?.length || focusTag ? 1 : 0
  const height = useComposerHeight(panelHeight, dock ? 'dock' : mode, rows, chipRows)
  // 高度是**下限 + 上限**，不是写死值：`height` 是规则算出来的自然高（一行 86px、逐行长），
  // 上限由面板高 derive。中间交给内容——附件 chip 换行时框跟着长，不会把文字压没
  // （首版把 height 当固定值，三个 chip 一换行就把 textarea 挤掉了半行）。
  const baseHeight = useComposerHeight(panelHeight, dock ? 'dock' : mode, 1)
  const cap = maxComposerHeight(panelHeight, dock ? 'dock' : mode)
  const policy = approvalPolicyForTier(permission)
  const running = mode === 'running'
  // 「有东西可发」是**一个**判据，发送钮的长相、它的 disabled、以及 Enter 那条路都从这里取，
  // 免得三处各判一次、以后有人只改了其中一处（长相灰着但 Enter 还能发＝还是在假装能发）。
  const text = value.trim()
  // 自动带入的画布引用本身不是指令。草稿被拦时不能把发送变成停止。
  const written = text !== '/' && Boolean(text || chips?.some(chip => chip.kind !== 'node'))
  /** 装满了、「先整理」的弹窗正开着：这句发不出去，钮和回车都停用。关着时照样能按，按了就打开它。 */
  const held = written && !running && openPopover === 'context' && context?.usage.full === true
  // 附件已经占着草稿，不能把回车交给付费卡或把发送变成停止。发消息还需要正文。
  const fileNeedsText = !text && chips?.some(chip => chip.kind === 'file')
  const canSend = !admitting && written && !fileNeedsText && !blockedReason && !held
  /** 这颗圆钮此刻是「停止」：在跑，而且框里没有要发的东西。 */
  const stopping = running && (admitting || !written)
  // 有东西可发才点亮。画布自己两种画法都出现过——
  // 高度① 那格（专门讲空框）画的是灰钮，Flow 三板画的是深钮。
  // 取「空框不该假装能发」这一条：它是那格的**论点**，另两处只是背景。
  // 2026-09-06 用户拍板补齐：灰只是长相，钮还是能按（Enter 也照样触发 submit），
  // 那就还是在假装能发。空态直接 `disabled`——点不动、键盘跳过、读屏念「已停用」，
  // 长相和行为这才是同一件事。
  //
  // running 态：**框里有字就是「发送」，空着才是「停止」**（2026-09-22）。此前 running 态这颗钮
  // 恒为「停止」——于是有卡在等他、他打了一句话再点这颗钮时，那句话留在框里没发出去，
  // 回合反而被停掉（真机走查 `agent-spend-waiting-owner` 当场抓到；提问卡那条也是同一个现象）。
  // 回车一直是「发送」（`laneComposerIntent` 的 primary = steer），同一个框上的钮却是相反的意思，
  // 就是一功能两个家。想停的人框里本来就是空的；打了字的人要的是把这句话送到。
  const sendButton = (
    <button
      type="button"
      disabled={!stopping && !canSend}
      title={stopping ? undefined : blockedReason}
      aria-describedby={!stopping && blockedReason ? reasonId : undefined}
      aria-busy={admitting || undefined}
      onClick={stopping ? onStop : () => { if (canSend) onSubmit?.() }}
      aria-label={stopping ? t('agentPanelV4.stop') : t('agentPanelV4.send')}
      className={cn(
        'grid shrink-0 place-items-center rounded-pill', card ? 'size-8' : 'size-7',
        stopping
          ? 'border-[1.5px] border-nomi-ink bg-nomi-paper text-nomi-ink'
          : canSend
            ? 'bg-nomi-ink text-nomi-paper'
            : 'bg-nomi-ink-10 text-nomi-ink-40',
      )}
      data-v4-control="send"
      data-v4-send-intent={stopping ? 'stop' : 'send'}
    >
      {stopping ? (
        <span className="size-2.5 rounded-sm bg-nomi-ink" aria-hidden="true" />
      ) : (
        <IconArrowUp size={16} />
      )}
    </button>
  )
  return (
    <div
      className={cn(
        'group/ask relative flex shrink-0 flex-col overflow-visible rounded-nomi border border-nomi-line bg-nomi-paper',
        // 降一档只改**注意力**，不改能力：边框与文字淡下去，聚焦（用户真的点进来了）就复原。
        awaitingAnswer && !focused && 'border-nomi-line-soft opacity-60',
        focused && 'border-nomi-ink-40',
        dock && 'shadow-nomi-lg',
        card && 'rounded-nomi-lg border-0 bg-nomi-ink-05',
        dropping && 'ring-2 ring-nomi-ink-30',
      )}
      style={card ? { maxHeight: cap } : { minHeight: height, maxHeight: cap }}
      data-v4-block="composer"
      data-board="slash.agent.enter-guard"
      {...TEXT_ACTION_INTENT_PROPS}
      onPasteCapture={onPasteCapture}
      data-dropping={dropping ? 'true' : undefined}
      data-mode={mode}
      data-height={height}
      data-permission={permission}
      data-awaiting-answer={awaitingAnswer ? 'true' : undefined}
      data-approval-mode={policy.mode}
    >
      {/* 弹层挂在 composer 上沿：它必须能盖出框外，所以这一层不能 `overflow-hidden`。
          内部滚动由 textarea 自己的 `overflow-y-auto` 管，两者不冲突。 */}
      {popover && openPopover !== 'skill' ? (
        // 权限菜单盖在打字的地方上：底边贴着工具行，不往上盖住正在问的花钱条。
        <div className={cn('absolute z-30', openPopover === 'permission' ? '-inset-x-px bottom-10' : 'bottom-full left-0 mb-1.5 max-w-full')} data-v4-popover-anchor="true">
          {popover}
        </div>
      ) : null}
      {chips?.length || focusTag ? (
        <div
          className="flex min-h-0 shrink-0 flex-col gap-1.5 px-2.5 pt-2"
          style={hasSelection ? { maxHeight: cap - baseHeight } : undefined}
        >
          <div className={cn('flex flex-wrap gap-1.5', hasSelection && 'min-h-0 overflow-y-auto overscroll-contain', editingClips && 'gap-y-1')}>
            {focusTag}
            {chips?.filter(chip => chip.kind !== 'node' && chip.kind !== 'clip').map(chip => (
              <ComposerChip
                key={`${chip.kind}:${chip.id}`}
                chip={chip}
                removeLabel={t('agentPanelV4.removeChip')}
              />
            ))}
            {clips.length > 0 && (
              <FoldedSelectionChips
                key={`clips:${clips[0]?.id}`}
                items={clips}
                summary={t('timelinePreview.rightCard.many', { count: clips.length })}
                renderChip={(clip, index) => (
                  <ComposerChip
                    key={clip.id}
                    chip={clip}
                    removeLabel={t('agentPanelV4.deselectClip', { n: index + 1 })}
                    onRemove={() => removeSelection(clip)}
                  />
                )}
              />
            )}
            {nodes.length > 0 && (
              <CanvasSelectionChips
                key={nodes[0]?.id}
                nodes={nodes}
                onRemove={removeSelection}
              />
            )}
          </div>
          {overLimit ? (
            <V4Row
              data-board="agent.selection-chip.over-limit"
              className="min-h-7 shrink-0 flex-wrap gap-y-0 rounded-nomi-sm bg-nomi-warning-soft pl-2 pr-1 text-caption text-nomi-warning-ink"
            >
              <span id={reasonId} role="status">{blockedReason}</span>
              <WorkbenchButton
                variant="text"
                size="sm"
                className="h-6 shrink-0 rounded-pill px-2 font-semibold text-nomi-warning-ink hover:bg-nomi-warning-edge hover:text-nomi-warning-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-nomi-ink"
                onClick={() => {
                  nodes.slice(limit).forEach(node => node.onRemove())
                  editorRef.current?.view.focus()
                }}
              >
                {t('agentPanelV4.canvasKeep', { limit })}
              </WorkbenchButton>
            </V4Row>
          ) : blockedReason ? <span className="sr-only" role="status" id={reasonId}>{blockedReason}</span> : null}
        </div>
      ) : null}
      <ReferenceNamesContext.Provider value={referenceNames}>
      {/* 两种排法里输入框都在同一个位置：换排法不重建它，正写着的字和光标都还在。 */}
      <div className={card ? cn('flex min-h-14 flex-1 items-center gap-2 pr-2.5', card.face ? 'pl-2' : 'pl-4') : 'contents'}>
      {card?.face}
      <PromptEditor
        owner={draft} editable={editable}
        onReady={handleEditorReady} slashMenu={slashMenu}
        inputAttributes={COMPOSER_INPUT_ATTRIBUTES}
        mentionReferences={mentionReferences} mentionSearch={mentionSearch} onMentionSelect={onMentionSelect}
        onKeyDownCapture={event => {
          if (isPromptCompositionKey(event.nativeEvent)) return
          if (event.defaultPrevented || (editorRef.current && isAnySuggestionOpen(editorRef.current.state))) return
          if (shouldSubmitComposer({ key:event.key, shiftKey:event.shiftKey, isComposing:event.nativeEvent.isComposing })) {
            event.preventDefault()
            event.stopPropagation()
            if (event.repeat) return
            if (canSend) {
              onSubmit?.(event.altKey ? 'secondary' : 'primary')
            } else if (!admitting && !openPopover && !chips?.length && draft.getSnapshot() === '' && isConfirmEnter(event)) {
              onEmptyEnter?.()
            }
          }
        }}
        placeholder={awaitingAnswer ? t('agentPanelV4.placeholderAwaitingAnswer') : card?.placeholder ?? (running ? t('agentPanelV4.placeholderRunning') : t(fresh ? 'agentPanelV4.placeholderFresh' : 'agentPanelV4.placeholder'))}
        ariaLabel={t('agentPanelV4.message')}
        className={cn('min-h-0 w-full flex-1 overflow-y-auto overscroll-contain bg-transparent px-3 pb-1.5 pt-2.5 [&_.ProseMirror]:min-h-[38px]',
          card && 'min-w-0 self-stretch px-0 py-4 text-body leading-6 [&_.ProseMirror]:min-h-6 [&_.is-editor-empty]:before:text-nomi-ink-60',
          editingClips && 'flex flex-col py-1 [&_.ProseMirror]:my-auto [&_.ProseMirror]:shrink-0')}
      />
      {card ? sendButton : null}
      </div>
      </ReferenceNamesContext.Provider>
      {/* 底栏是 composer 唯一**宽度随内容变**的一行：模型钮印的是真实模型名，
          从「选择模型」到 `moonshot-v1-128k-vision-preview` 差了三倍。原来这一行
          每个控件都是 `shrink-0` + `whitespace-nowrap`，唯一能伸缩的是一个宽度本来就是 0
          的 spacer——于是名字一长这行必然超宽，把发送钮顶出面板；面板的 `overflow-hidden`
          又允许浏览器把 scrollLeft 推到 17px 且用户拖不回来，助手正文、工具收据、
          头部头像左边全被**永久**裁掉。让模型钮成为那个会缩的（`min-w-0` + 名字 truncate），
          这一行就再也宽不过面板。 */}
      {/* 外层是尺寸容器，里面那一排按它的内容宽收紧（容器查询管不到容器自己，所以分两层）：
          · 行内容宽 ≤ 403（面板 < 430）：「Skill」只留图标（悬停出字），不写窗口大小的模型那格只留数字；
          · 行内容宽 ≤ 379：控件间距 6 → 2；
          · 行内容宽 ≤ 303（面板 < 330）：模型图标和档位前的「·」不画；≤ 293（面板 < 320）：圈的点按区 28 → 24；
          · 模型钮保底 56 宽、名字家族名先让、版本和型号最后让（WindowNarrow 板 composer.tight；AgentModelThinking 板 agent.composer.model-level）。
          2026-12-05 推理档位并进模型钮，2026-12-27 用量圈搬进这一排：先收字最多、悬停就能看全的「Skill」。
          走查在 1060 / 1100 量发送钮在输入框内、这一排不溢出、名字末尾和档位露全。按内容量，不看窗口宽。 */}
      <div
        className={cn('h-10 min-w-0 shrink-0 px-1 pb-2 pt-1 [container-type:inline-size]', card && '-mt-1 h-[34px] px-2 pb-1 pt-0',
          card?.brief && !value && !chips?.length && !openPopover && 'hidden group-focus-within/ask:block')}
      >
      <V4Row as="div" className="h-full [@container_(max-width:379px)]:gap-0.5" data-board="agent.composer.single-tier">
        {onAddReference ? <AssetReferenceButton onClick={onAddReference} iconOnly /> : null}

        <AssetFileButton attachment onFiles={onAddFile}>{(open) => (
          <button
            type="button"
            aria-label={t('agentPanelV4.addAnyFile')}
            onClick={open}
            data-v4-control="add-file"
            data-reference-add="true"
            className="grid size-7 shrink-0 place-items-center rounded-nomi-sm text-nomi-ink-80 hover:bg-nomi-ink-05"
          >
            <IconPlus size={16} />
          </button>
        )}</AssetFileButton>

        <V4ModelTrigger modelLabel={modelLabel} modelIcon={modelIcon} thinking={thinking} open={openPopover === 'model'} onToggle={() => onTogglePopover?.('model')} />
        {/* 面板窄到只剩图标时悬停出字：和顶栏「导出 MP4」只留图标时同一个设计系统提示（不用原生 title）。 */}
        <TooltipProvider delayDuration={250} disableHoverableContent>
          <Tooltip>
            <TooltipTrigger asChild>
              <span title={skillDisabledReason} className="inline-flex shrink-0" style={skillDisabledReason ? { display: 'contents' } : undefined}>
                <V4Row as="button"
                  disabled={Boolean(skillDisabledReason)}
                  type="button"
                  onMouseDown={event => event.preventDefault()}
                  onClick={() => { if (editorRef.current && slashMenu) insertSuggestionTrigger(editorRef.current, '/') }}
                  aria-haspopup="listbox"
                  aria-expanded={openPopover === 'skill'}
                  className={cn(
                    'h-7 shrink-0 gap-0.5 whitespace-nowrap rounded-nomi-sm px-0.5 text-caption text-nomi-ink-80 hover:bg-nomi-ink-05',
                    skillSelected && 'bg-nomi-ink-05',
                  )}
                  data-v4-control="skill"
                  aria-pressed={skillSelected}
                  aria-label={t('agentPanelV4.skill')}
                >
                  <IconPackage size={16} />
                  {card ? null : <span className="[@container_(max-width:403px)]:hidden">{t('agentPanelV4.skill')}</span>}
                </V4Row>
              </span>
            </TooltipTrigger>
            <TooltipContent side="top" data-v4-skill-hint>{skillDisabledReason ?? t('agentPanelV4.skill')}</TooltipContent>
          </Tooltip>
        </TooltipProvider>

        {/* 2026-09-10 走查反馈：权限+发送两钮会跟着模型名长度左右漂——定稿本就画了
            「Skill …… 权限」之间的推开的空档，这里把空档落成 flex-1 spacer，
            右簇（权限/发送）永远右锚定，左簇宽度再怎么变也只向左生长。
            模型钮按 data-v4-composer-spare 找它，量家族名能分到多宽（familyRoom）。 */}
        <span className="-mx-0.5 min-w-0 flex-1" aria-hidden="true" data-v4-composer-spare="" />
        {context ? (
          <V4ContextRing
            {...context}
            open={openPopover === 'context'}
            held={held}
            coversComposer={panelHeight < 560}
            onToggle={(open) => onTogglePopover?.('context', open)}
          />
        ) : null}
        <TooltipProvider delayDuration={250} disableHoverableContent>
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="inline-flex shrink-0">
                <V4Row as="button"
                  type="button"
                  onClick={() => onTogglePopover?.('permission')}
                  aria-expanded={openPopover === 'permission'}
                  aria-label={t(`agentPanelV4.permission.${permission}`)}
                  className={cn(
                    'h-7 min-w-7 shrink-0 justify-center gap-1 whitespace-nowrap rounded-nomi-sm px-1 text-caption text-nomi-ink-80 hover:bg-nomi-ink-05',
                    openPopover === 'permission' && 'bg-nomi-ink-05',
                  )}
                  data-v4-control="permission"
                  data-board="permission.trigger"
                >
                  <PermissionIcon tier={permission} />
                  {permission === 'direct' ? t('agentPanelV4.permission.direct') : null}
                </V4Row>
              </span>
            </TooltipTrigger>
            <TooltipContent side="top" data-v4-permission-hint>{t(`agentPanelV4.permission.${permission}`)}</TooltipContent>
          </Tooltip>
        </TooltipProvider>
        {card ? null : sendButton}
      </V4Row>
      </div>
    </div>
  )
}

export type V4CommandRow = PromptSlashRow

/** The resident slot supplies data and chip actions. The editor owns positioning, query and selection. */
export function V4SkillPopover({ rows, loading, pickerRef, onSelect, onManage }: {
  rows: (query: string) => readonly V4CommandRow[]
  loading: boolean
  pickerRef: React.Ref<SuggestionKeys>
  onSelect(row: V4CommandRow): void
  onManage(): void
  onClose(): void
  categories?: never
  query?: never
  onQueryChange?: never
  autoFocus: boolean
}) {
  const active = React.useContext(AgentSuggestionContext)
  if (!active) return null
  const { editor, match } = active
  return <PromptSuggestionList key={match.query} host="agent" editor={editor} rows={rows(match.query)} loading={loading}
    ref={pickerRef} onManage={() => { dismissSuggestion(editor); onManage() }}
    onSelect={row => selectSlashRow(editor, match, { host: 'agent', onSelect }, row, [])} />
}

/** 默认档是一只手，只放图标；切到「直接生成」才带上字，一直看得见——这就是它开着的记号，没有别的提醒条。 */
function PermissionIcon({ tier }: { tier: PermissionTier }): JSX.Element {
  const Glyph = tier === 'direct' ? IconBolt : IconHandStop
  return <Glyph size={16} className="shrink-0" aria-hidden="true" />
}

/**
 * 权限菜单：一行一档，点一下就切，不再弹第二张卡（2026-12-26）。每行右边一句说会发生什么；完整的规矩（连着失败会停、
 * 撤销不了的照旧问、按文稿的分镜方案出图每批问一次）停上去看得到。
 *
 * `directAt`：没定过默认视频模型的新装的人，「直接生成」那一行说清以后按哪一档、一条多少钱；别的人写一句通用的。
 */
export function V4PermissionPopover({
  permission,
  onSelect,
  directAt,
}: {
  permission: PermissionTier
  onSelect?: (tier: PermissionTier) => void
  directAt?: string
}): JSX.Element {
  const { t } = useTranslation()
  return (
    <aside
      className="overflow-hidden rounded-nomi border border-nomi-line bg-nomi-paper p-0.5 shadow-nomi-md [container-type:inline-size]"
      data-v4-popover="permission"
      data-board="permission.menu"
    >
      <TooltipProvider delayDuration={500} disableHoverableContent>
      <div role="radiogroup" className="flex flex-col" aria-label={t('agentPanelV4.permissionGroup')}>
        {PERMISSION_TIERS.map((tier) => {
          const active = tier === permission
          return (
            <Tooltip key={tier}>
              <TooltipTrigger asChild>
                <V4Row as="button"
                  type="button"
                  role="radio"
                  aria-checked={active}
                  data-tier={tier}
                  data-active={active ? 'true' : undefined}
                  onClick={() => onSelect?.(tier)}
                  className="h-7 w-full cursor-pointer gap-2 whitespace-nowrap rounded-nomi-sm border-0 bg-transparent px-2 text-left text-caption text-nomi-ink hover:bg-nomi-ink-05 [@container_(max-width:329px)]:gap-1.5 [@container_(max-width:329px)]:px-1.5"
                >
                  {/* 窄的时候放不下行尾那个勾，就让它顶替左边的图标。 */}
                  <span className={cn('inline-flex shrink-0', active && '[@container_(max-width:329px)]:hidden')}><PermissionIcon tier={tier} /></span>
                  {active ? <IconCheck size={16} stroke={2} className="hidden shrink-0 [@container_(max-width:329px)]:block" aria-hidden="true" /> : null}
                  <span className={active ? 'font-semibold' : 'font-medium'}>{t(`agentPanelV4.permission.${tier}`)}</span>
                  <span data-v4-permission-why={tier} className="min-w-0 flex-1 truncate tabular-nums text-nomi-ink-60">
                    {tier === 'direct' && directAt ? (
                      <><span className="[@container_(max-width:329px)]:hidden">{t('agentPanelV4.permissionLine.directLead')}</span>{directAt}</>
                    ) : t(`agentPanelV4.permissionLine.${tier}`)}
                  </span>
                  {active ? <IconCheck size={16} stroke={2} className="shrink-0 [@container_(max-width:329px)]:hidden" aria-hidden="true" /> : null}
                </V4Row>
              </TooltipTrigger>
              <TooltipContent side="top" data-v4-permission-rules={tier}>
                {[t(`agentPanelV4.permissionWhy.${tier}`), ...(tier === 'direct' ? [t('agentPanelV4.permissionStillAsks')] : [])].join('\n')}
              </TooltipContent>
            </Tooltip>
          )
        })}
      </div>
      </TooltipProvider>
    </aside>
  )
}
