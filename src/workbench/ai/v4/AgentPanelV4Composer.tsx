import { TEXT_ACTION_INTENT_PROPS } from '../../api/textActionIntent'
import { LibraryPicker, type LibraryPickerHandle, type LibraryPickerKeyEvent, type LibraryPickerRow } from '../../library/LibraryPicker'
import { V4Row } from './AgentPanelV4Row'
// Agent 面板 v4 · 积木 ⑧ composer（AI Elements PromptInput + MiniMax 底栏）
//
// 底栏**逐件**照定稿 Composer 板：`[+] [模型名 ▾] ｜ [Skill] …… [权限 ▾] [↑/■]`
//   [+]      一个加号（IconPlus）= 系统文件选择器，收**任意**文件。不是回形针——
//            回形针在用户心智里是「附件」，而这个口还收技能、收选中的片段。
//   模型名   **纯文字、无 icon**（用户点名，参照 ChatCut），并管图片/视频/音频三类默认预设。
//   ｜       竖分隔：左边是「这条消息带什么」，右边是「怎么执行」。
//   Skill    IconPackage + 文字；选中后引用落成**上方那颗 chip**——钮上不再点第二次名
//            （2026-09-10：一件事两处反馈，用户读成「这个点是另一个状态」）。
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
import { SuggestionPluginKey } from '@tiptap/suggestion'
import AssetReferenceButton from '../../assets/AssetReferenceButton'
import { ReferenceNamesContext } from '../../assets/referenceNames'
import { referenceNameKey, referenceNamesFromKey } from '../../generationCanvas/nodes/canvasReferenceNames'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { mentionUrlsInOrder } from '../../assets/promptMentions'
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../../utils/cn'
import { HoverCard, HoverCardContent, HoverCardTrigger, Tooltip, TooltipTrigger, TooltipContent, TooltipProvider, NomiSelect, PhraseText, type NomiSelectOption } from '../../../design'
import {
  IconArrowUp,
  IconBooks,
  IconBulb,
  IconChevronDown,
  IconChevronRight,
  IconPackage,
  IconPlus,
  IconX,
} from './AgentPanelV4Icons'
import type { LaneThinking } from '../../../../electron/shared/agentLane/laneContracts'
import { V4ModelTrigger } from './AgentPanelV4ModelTrigger'
import { compactModelLabel } from './agentPanelV4ModelLabel'
import { approvalPolicyForTier, maxComposerHeight, rowsFromContentHeight, useComposerHeight, shouldSubmitComposer } from './agentPanelV4Logic'
import type { ComposerMode, ComposerPopover, PermissionTier, V4ComposerReference } from './agentPanelV4Types'
import { DEFAULT_PERMISSION_TIER, PERMISSION_TIERS } from './agentPanelV4Types'

import { SkillMedia } from '../../skillLibrary/SkillMedia'

const COMPOSER_INPUT_ATTRIBUTES = { 'data-v4-control': 'input', role: 'textbox', 'aria-multiline': 'true' }
/** 模型菜单每行下拉上的名字最宽多少（触发器自己的上限在 AgentPanelV4ModelTrigger）。 */
const MODEL_SELECT_WIDTH = 164

function ComposerChip({ chip, removeLabel }: { chip: V4ComposerReference; removeLabel: string }): JSX.Element {
  const isLibraryChip = chip.kind === 'skill' || chip.kind === 'prompt'
  const content = (
    <span
      className={cn(
        'inline-flex h-6 shrink-0 items-center gap-1.5 rounded-nomi-sm text-caption',
        isLibraryChip
          ? 'bg-nomi-ink-05 pl-2 pr-1.5 text-nomi-ink'
          : 'border border-nomi-line pl-1 pr-2 text-micro text-nomi-ink-80',
      )}
      data-v4-chip={chip.kind}
      data-v4-chip-id={chip.id}
    >
      {chip.kind === 'skill' ? (
        <IconBooks size={14} stroke={1.6} className="shrink-0 text-nomi-ink-80" aria-hidden="true" data-v4-chip-icon="skill" />
      ) : chip.kind === 'prompt' ? (
        <IconBulb size={14} stroke={1.6} className="shrink-0 text-nomi-ink-80" aria-hidden="true" data-v4-chip-icon="prompt" />
      ) : (
        <span
          className={cn('h-3.5 w-[18px] shrink-0 rounded-sm', chip.kind === 'clip' ? 'bg-nomi-track-video' : 'bg-nomi-ink-20')}
          aria-hidden="true"
        />
      )}
      <span className="max-w-[150px] truncate">{chip.label}</span>
      <button
        type="button"
        aria-label={`${removeLabel} ${chip.label}`}
        className="grid size-[18px] shrink-0 place-items-center rounded-sm text-nomi-ink-40 hover:text-nomi-ink"
        onClick={chip.onRemove}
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
  onAddFile?: () => void
  onAddReference?: () => void
  /** 模型钮上显示的文字。没选模型时由调用方给「去选模型」一类的实话，不写死型号。 */
  modelLabel?: string
  /** 当前对话的推理档位与模型支持列表（由 pi `getSupportedThinkingLevels` 单源导出）；只读，钮上带「· 档」用。 */
  thinking?: LaneThinking
  /** 当前打开的弹层；一次只开一个（定稿）。 */
  openPopover?: ComposerPopover | null
  onTogglePopover?: (popover: ComposerPopover) => void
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
  /** 编辑器就绪。容器拿着它才能把光标交给输入框（residentComposerFocus），不在页面里找输入框。 */
  onEditorReady?: (editor: Editor) => void
  mentionReferences?: PromptEditorProps['mentionReferences']
  mentionSearch?: PromptEditorProps['mentionSearch']
  onMentionSelect?: PromptEditorProps['onMentionSelect']
  /** 打开「/」技能弹层且 `@` 补全未激活时，将方向键 / Enter / Esc 转交给弹层导航。 */
  onPopoverKeyDown?: (event: LibraryPickerKeyEvent) => boolean
}

/** 没交草稿 owner：空框、只读（只从类型上引用入口模块，几份测试只替换了入口那一个导出）。 */
const EMPTY_DRAFT: NomiEditorOwner<string> = { subscribe: () => () => undefined, getSnapshot: () => '', write: () => undefined }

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
  onAddReference,
  modelLabel,
  thinking,
  openPopover = null,
  onTogglePopover,
  popover,
  dock = false,
  skillSelected = false,
  focused = false,
  awaitingAnswer = false,
  onEditorReady, mentionReferences, mentionSearch, onMentionSelect, onPopoverKeyDown,
}: AgentPanelV4ComposerProps): JSX.Element {
  const { t } = useTranslation()
  const value = React.useSyncExternalStore(draft.subscribe, draft.getSnapshot, draft.getSnapshot)
  const mentionUrls = React.useMemo(() => mentionUrlsInOrder(value), [value])
  const referenceNameSignature = useGenerationCanvasStore((state) => referenceNameKey(mentionUrls, state.nodes))
  const referenceNames = React.useMemo(() => referenceNamesFromKey(referenceNameSignature), [referenceNameSignature])
  const hardRows = Math.max(1, value.split('\n').length)
  const editorRef = React.useRef<Editor | null>(null)
  const [editorElement, setEditorElement] = React.useState<HTMLElement | null>(null)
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
  const chipRows = chips?.length || focusTag ? 1 : 0
  const height = useComposerHeight(panelHeight, dock ? 'dock' : mode, rows, chipRows)
  // 高度是**下限 + 上限**，不是写死值：`height` 是规则算出来的自然高（一行 86px、逐行长），
  // 上限由面板高 derive。中间交给内容——附件 chip 换行时框跟着长，不会把文字压没
  // （首版把 height 当固定值，三个 chip 一换行就把 textarea 挤掉了半行）。
  const cap = maxComposerHeight(panelHeight, dock ? 'dock' : mode)
  const policy = approvalPolicyForTier(permission)
  const running = mode === 'running'
  // 「有东西可发」是**一个**判据，发送钮的长相、它的 disabled、以及 Enter 那条路都从这里取，
  // 免得三处各判一次、以后有人只改了其中一处（长相灰着但 Enter 还能发＝还是在假装能发）。
  const text = value.trim()
  const canSend = !admitting && text !== '/' && Boolean(chips?.length || text)
  /** 这颗圆钮此刻是「停止」：在跑，而且框里没有要发的东西。 */
  const stopping = running && !canSend
  return (
    <form
      className={cn(
        'relative flex shrink-0 flex-col overflow-visible rounded-nomi border border-nomi-line bg-nomi-paper',
        // 降一档只改**注意力**，不改能力：边框与文字淡下去，聚焦（用户真的点进来了）就复原。
        awaitingAnswer && !focused && 'border-nomi-line-soft opacity-60',
        focused && 'border-nomi-ink-40',
        dock && 'shadow-nomi-lg',
      )}
      style={{ minHeight: height, maxHeight: cap }}
      onSubmit={(event) => {
        event.preventDefault()
        if (canSend) onSubmit?.()
      }}
      data-v4-block="composer"
      {...TEXT_ACTION_INTENT_PROPS}
      data-mode={mode}
      data-height={height}
      data-permission={permission}
      data-awaiting-answer={awaitingAnswer ? 'true' : undefined}
      data-approval-mode={policy.mode}
    >
      {/* 弹层挂在 composer 上沿：它必须能盖出框外，所以这一层不能 `overflow-hidden`。
          内部滚动由 textarea 自己的 `overflow-y-auto` 管，两者不冲突。 */}
      {popover ? (
        <div className="absolute bottom-full left-0 z-30 mb-1.5" data-v4-popover-anchor="true">
          {popover}
        </div>
      ) : null}
      {chips?.length || focusTag ? (
        <div className="flex shrink-0 flex-wrap gap-1.5 px-2.5 pt-2">
          {focusTag}
          {(chips ?? []).map((chip) => (
            <ComposerChip
              key={`${chip.kind}:${chip.id}`}
              chip={chip}
              removeLabel={t('agentPanelV4.removeChip')}
            />
          ))}
        </div>
      ) : null}
      <ReferenceNamesContext.Provider value={referenceNames}>
      <PromptEditor
        owner={draft} editable={!draftReadOnly && draft !== EMPTY_DRAFT}
        onReady={handleEditorReady}
        inputAttributes={COMPOSER_INPUT_ATTRIBUTES}
        mentionReferences={mentionReferences} mentionSearch={mentionSearch} onMentionSelect={onMentionSelect}
        onKeyDownCapture={event => {
          if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
          if (event.defaultPrevented || (editorRef.current && SuggestionPluginKey.getState(editorRef.current.state)?.active)) return
          if (onPopoverKeyDown?.(event)) return
          if (shouldSubmitComposer({ key:event.key, shiftKey:event.shiftKey, isComposing:event.nativeEvent.isComposing })) {
            event.preventDefault()
            event.stopPropagation()
            if (canSend) {
              onSubmit?.(event.altKey ? 'secondary' : 'primary')
            } else if (!admitting && !openPopover && !chips?.length && draft.getSnapshot() === ''
              && !event.repeat && !event.altKey && !event.metaKey && !event.ctrlKey) {
              onEmptyEnter?.()
            }
          }
        }}
        placeholder={awaitingAnswer ? t('agentPanelV4.placeholderAwaitingAnswer') : running ? t('agentPanelV4.placeholderRunning') : t('agentPanelV4.placeholder')}
        ariaLabel={t('agentPanelV4.message')}
        className="min-h-0 w-full flex-1 overflow-y-auto overscroll-contain bg-transparent px-3 pb-1.5 pt-2.5 [&_.ProseMirror]:min-h-[38px]"
      />
      </ReferenceNamesContext.Provider>
      {/* 底栏是 composer 唯一**宽度随内容变**的一行：模型钮印的是真实模型名，
          从「选择模型」到 `moonshot-v1-128k-vision-preview` 差了三倍。原来这一行
          每个控件都是 `shrink-0` + `whitespace-nowrap`，唯一能伸缩的是一个宽度本来就是 0
          的 spacer——于是名字一长这行必然超宽，把发送钮顶出面板；面板的 `overflow-hidden`
          又允许浏览器把 scrollLeft 推到 17px 且用户拖不回来，助手正文、工具收据、
          头部头像左边全被**永久**裁掉。让模型钮成为那个会缩的（`min-w-0` + 名字 truncate），
          这一行就再也宽不过面板。 */}
      {/* 外层是尺寸容器，里面那一排按它的内容宽收紧（容器查询管不到容器自己，所以分两层）：
          · 行内容宽 286–319（面板约 320–350）：控件间距 6 → 4。面板 340（1100 宽停靠）时带字的一排比行宽多 3 左右，
            发送钮压在输入框边上；
          · 行内容宽 ≤ 285（面板 < 320）：「Skill」只留图标（悬停出字），模型钮上的档位去掉「·」，间距再收到 2；
          · 模型钮保底 56 宽、名字家族名先让、版本和型号最后让（WindowNarrow 板 composer.tight；AgentModelThinking 板 agent.composer.model-level）。
          2026-12-05 推理档位并进模型钮（单独的推理钮 + 分隔线删掉），这一排在 1100 / 1060 都不再挤。
          走查在 1060 / 1100 量发送钮在输入框内、这一排不溢出、名字末尾和档位露全。按内容量，不看窗口宽。 */}
      <div className="h-10 min-w-0 shrink-0 px-1 pb-2 pt-1 [container-type:inline-size]">
      <V4Row as="div" className="h-full [@container_(max-width:379px)]:gap-0.5" data-board="agent.composer.single-tier">
        {onAddReference ? <AssetReferenceButton onClick={onAddReference} iconOnly /> : null}

        <button
          type="button"
          aria-label={t('agentPanelV4.addAnyFile')}
          onClick={onAddFile}
          data-v4-control="add-file"
          data-reference-add="true"
          className="grid size-7 shrink-0 place-items-center rounded-nomi-sm text-nomi-ink-80 hover:bg-nomi-ink-05"
        >
          <IconPlus size={16} />
        </button>

        <V4ModelTrigger modelLabel={modelLabel} thinking={thinking} open={openPopover === 'model'} onToggle={() => onTogglePopover?.('model')} />
        {/* 面板窄到只剩图标时悬停出字：和顶栏「导出 MP4」只留图标时同一个设计系统提示（不用原生 title）。 */}
        <TooltipProvider delayDuration={250} disableHoverableContent>
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="inline-flex shrink-0">
                <V4Row as="button"
                  type="button"
                  onClick={() => onTogglePopover?.('skill')}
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
                  <span className="[@container_(max-width:285px)]:hidden">{t('agentPanelV4.skill')}</span>
                </V4Row>
              </span>
            </TooltipTrigger>
            <TooltipContent side="top" data-v4-skill-hint>{t('agentPanelV4.skill')}</TooltipContent>
          </Tooltip>
        </TooltipProvider>

        {/* 2026-09-10 走查反馈：权限+发送两钮会跟着模型名长度左右漂——定稿本就画了
            「Skill …… 权限」之间的推开的空档，这里把空档落成 flex-1 spacer，
            右簇（权限/发送）永远右锚定，左簇宽度再怎么变也只向左生长。
            模型钮按 data-v4-composer-spare 找它，量家族名能分到多宽（familyRoom）。 */}
        <span className="-mx-0.5 min-w-0 flex-1" aria-hidden="true" data-v4-composer-spare="" />
        <TooltipProvider delayDuration={250} disableHoverableContent>
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="inline-flex shrink-0">
                <V4Row as="button"
                  type="button"
                  onClick={() => onTogglePopover?.('permission')}
                  aria-expanded={openPopover === 'permission'}
                  aria-label={t(`agentPanelV4.permission.${permission}`)}
                  className="h-7 shrink-0 gap-0.5 whitespace-nowrap rounded-nomi-sm px-0.5 text-caption text-nomi-ink-80 hover:bg-nomi-ink-05"
                  data-v4-control="permission"
                >
                  {t(`agentPanelV4.permissionShort.${permission}`)}
                  <IconChevronDown size={14} />
                </V4Row>
              </span>
            </TooltipTrigger>
            <TooltipContent side="top" data-v4-permission-hint>{t(`agentPanelV4.permission.${permission}`)}</TooltipContent>
          </Tooltip>
        </TooltipProvider>
        {/* 有东西可发才点亮（文本或已挂 chip）。画布自己两种画法都出现过——
            高度① 那格（专门讲空框）画的是灰钮，Flow 三板画的是深钮。
            取「空框不该假装能发」这一条：它是那格的**论点**，另两处只是背景。
            2026-09-06 用户拍板补齐：灰只是长相，钮还是能按（Enter 也照样触发 submit），
            那就还是在假装能发。空态直接 `disabled`——点不动、键盘跳过、读屏念「已停用」，
            长相和行为这才是同一件事。

            running 态：**框里有字就是「发送」，空着才是「停止」**（2026-09-22）。此前 running 态这颗钮
            恒为「停止」——于是有卡在等他、他打了一句话再点这颗钮时，那句话留在框里没发出去，
            回合反而被停掉（真机走查 `agent-spend-waiting-owner` 当场抓到；提问卡那条也是同一个现象）。
            回车一直是「发送」（`laneComposerIntent` 的 primary = steer），同一个框上的钮却是相反的意思，
            就是一功能两个家。想停的人框里本来就是空的；打了字的人要的是把这句话送到。 */}
        <button
          type={stopping ? 'button' : 'submit'}
          disabled={!running && !canSend}
          aria-busy={admitting || undefined}
          onClick={stopping ? onStop : undefined}
          aria-label={stopping ? t('agentPanelV4.stop') : t('agentPanelV4.send')}
          className={cn(
            'grid size-7 shrink-0 place-items-center rounded-pill',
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
      </V4Row>
      </div>
    </form>
  )
}

export type V4ModelRow = Readonly<{
  /** 行首那个小标签：「对话」「推理」「图片默认」…… */
  slot: string
  /**
   * 这一行管谁：`agent` = Agent 自己怎么想（对话模型、推理档位）；`generation` = 它生成图片 / 视频时默认用谁
   * （和设置 › AI 策略同一份）。两组之间一条细线（AgentModelThinking 板 agent.model-menu.reasoning-row）。
   */
  group: 'agent' | 'generation'
  /** 下拉最上面那一句共用提示（推理行：「越高想得越久，难题更稳」），不是选项。 */
  heading?: string
  /** 这一行实现的拍板元素（走查按它认行，不按有没有 heading 猜）。 */
  board?: 'agent.model-menu.reasoning-row'
  /** 当前生效的模型名（没设默认时是「自动选」这类实话）。 */
  name: string
  /** 预计单价。目录没写价就没有——不印 `≈¥0.00`。 */
  cost?: string
  /**
   * 行尾的下拉：这一类可以换成谁（供应商已去重）。
   *
   * 定稿每行**一个**下拉，因为这一行就是一个决定。此前生产版把整个文本模型目录摊成 N 行、
   * 一个下拉都没有——那既不是这个形状，也把「选型」这件事整个推回给了用户。
   */
  options?: readonly NomiSelectOption[]
  selectedValue?: string
  onChange?: (value: string) => void
  /** 这一类目录里一个可用模型都没有时的实话。有它就不画一个按不动的空下拉。 */
  empty?: string
}>

/**
 * 模型弹层：四行一个层，替换现役「去选文本模型 / 去模型库添加」两级冗余。每行带**预计单价**。
 *
 * 行数由**数据**决定，不由这里写死：一类没有可用模型就不出这一行（`rows` 里本来就没有它）。
 * 定稿画的是四行；今天仓库里能真正落到某处的默认只有对话 / 图片 / 视频三类——
 * 音频没有任何一个「默认模型」的家（`GENERATION_DEFAULT_TASK_KINDS` 只有图/视频四个 taskKind），
 * 画一个存不下去的下拉比少画一行更糟。
 */
export function V4ModelPopover({
  rows,
  onOpenLibrary,
  onOpenAssisted,
}: {
  rows: readonly V4ModelRow[]
  onOpenLibrary?: () => void
  onOpenAssisted?: () => void
}): JSX.Element {
  const { t } = useTranslation()
  // 一张三列的格子（标签 | 下拉 | 单价），每行用 subgrid 共用列宽：标签列取最宽那个标签，四行的下拉左缘对齐。
  // 底部那行动作放在格子外面：它跨满三列时，Chrome 会把它的宽度算进最后一列（中间列下限是 0），整层白宽出 60px。
  return (
    <aside
      className="w-max max-w-full overflow-hidden rounded-nomi border border-nomi-line bg-nomi-paper shadow-nomi-md"
      data-v4-popover="model"
      data-board="agent.model-menu.grid"
    >
      <div className="grid grid-cols-[max-content_minmax(0,auto)_max-content]">
      {rows.map((row, index) => (
        <React.Fragment key={row.slot}>
          {index > 0 && rows[index - 1]?.group !== row.group ? <div className="col-span-full mx-2.5 my-1 h-px bg-nomi-line-soft" aria-hidden="true" data-v4-model-divider="true" /> : null}
          <V4Row as="div"
            className="col-span-full grid min-h-9 grid-cols-subgrid gap-x-2.5 px-2.5 text-left text-caption text-nomi-ink"
            data-v4-model-row={row.slot}
            data-v4-model-group={row.group}
            data-board={row.board}
          >
            <span className="text-micro text-nomi-ink-60">{row.slot}</span>
            <span className="min-w-0">
              {row.options?.length ? (
                <NomiSelect
                  size="xs"
                  value={row.selectedValue ?? ''}
                  options={row.options.map(option => ({ ...option, label: compactModelLabel(option.label) }))}
                  onChange={(value) => row.onChange?.(value)}
                  ariaLabel={row.slot}
                  title={row.name}
                  heading={row.heading}
                  triggerMaxWidth={MODEL_SELECT_WIDTH}
                />
              ) : <span className="text-micro text-nomi-ink-40">{row.empty || row.name}</span>}
            </span>
            {row.cost ? <span className="text-micro text-nomi-ink-40">{row.cost}</span> : null}
          </V4Row>
        </React.Fragment>
      ))}
      </div>
      <div className="flex items-center gap-3 border-t border-nomi-line-soft px-2.5 py-2 text-caption">
        <button
          type="button"
          onClick={onOpenLibrary}
          data-v4-model-connect="true"
          className="inline-flex min-w-0 flex-1 cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-left font-medium text-nomi-ink-80 hover:text-nomi-ink"
        >
          <span>{t('agentPanelV4.modelLibrary')}</span>
          <IconChevronRight size={12} />
        </button>
        <button
          type="button"
          onClick={onOpenAssisted ?? onOpenLibrary}
          data-v4-model-assisted="true"
          title={t('onboardingProviders.assistedOnboarding.title')}
          className="shrink-0 cursor-pointer border-0 bg-transparent p-0 text-nomi-ink-60 hover:text-nomi-ink"
        >
          {t('agentPanelV4.modelAssisted')}
        </button>
      </div>
    </aside>
  )
}

export type V4CommandRow = LibraryPickerRow

/**
 * `/` 命令弹层：搜索 + 分类 chip + 列表（名称 + /命令 + 一句描述）。
 *
 * **提示词库并进了这里**（拍板 ⑤）。理由是同一个问题：现役底栏有「Skill」和「提示词」
 * 两个钮，而用户那一刻想的是同一件事——「给这次对话装一套说法」。两个入口意味着
 * 用户得先学会我们对「技能」和「提示词」的区分，才能开始干活。合成一个菜单、两段有名字，
 * 分不清的人照样能用搜索找到，分得清的人一眼看到分段。
 */
export function V4SkillPopover({
  rows,
  categories,
  activeCategory,
  query,
  loading = false,
  autoFocus = false,
  onQueryChange,
  onSelectCategory,
  onSelect,
  onClose,
  onManage,
  pickerRef,
}: {
  rows: readonly V4CommandRow[]
  categories: readonly string[]
  activeCategory?: string
  query?: string
  loading?: boolean
  autoFocus?: boolean
  onQueryChange?: (value: string) => void
  onSelectCategory?: (category: string) => void
  onSelect?: (row: V4CommandRow) => void
  onClose?: () => void
  onManage?: () => void
  pickerRef?: React.Ref<LibraryPickerHandle>
}): JSX.Element {
  const { t } = useTranslation()
  return (
    <div data-v4-popover="skill">
      <LibraryPicker
        rows={rows}
        categories={categories}
        activeCategory={activeCategory}
        query={query}
        autoFocus={autoFocus}
        onQueryChange={onQueryChange}
        onSelectCategory={onSelectCategory}
        onSelect={onSelect}
        onClose={onClose}
        pickerRef={pickerRef}
        panelLabel={t('agentPanelV4.skillMenuAria')}
        searchLabel={t('agentPanelV4.skillSearch')}
        status={loading ? <p role="status" className="px-2.5 py-2 text-caption text-nomi-ink-60">{t('common.loading')}</p> : null}
        empty={!loading ? <p role="status" data-v4-skill-empty="true" className="px-2.5 py-3 text-caption text-nomi-ink-60">{t('agentPanelV4.skillNoMatch')}</p> : null}
        rowAttributes={(row) => ({ 'data-v4-command': row.id })}
        previewAttributes={(row) => ({ 'data-skill-hover': row.id })}
        footer={
          <button
            type="button"
            onClick={onManage}
            data-v4-skill-footer="true"
            className="flex w-full items-center border-t border-nomi-line-soft px-2.5 py-2 text-left text-caption text-nomi-ink-60 hover:bg-nomi-ink-05"
          >
            {t('agentPanelV4.goToSkillLibrary')}
          </button>
        }
      />
    </div>
  )
}

/**
 * 权限弹层：两档竖排，每档标题下各一行灰字说明会发生什么（2026-10-12 用户拍板：「每个挡位下面写个灰字描述」）。
 *
 * 底部一行「系统提示词」（2026-09-14 从设置 → AI 策略搬来，审计 §⑥ 8）：它管的是 Agent 怎么说话，
 * 和「让它做到什么程度」是同一个弹层的两半；设置页那一屏不再有它。
 */
export function V4PermissionPopover({
  permission,
  onSelect,
  onEditSystemPrompt,
}: {
  permission: PermissionTier
  onSelect?: (tier: PermissionTier) => void
  onEditSystemPrompt?: () => void
}): JSX.Element {
  const { t } = useTranslation()
  return (
    <aside
      className="w-[300px] overflow-hidden rounded-nomi border border-nomi-line bg-nomi-paper p-2.5 shadow-nomi-md"
      data-v4-popover="permission"
    >
      <div role="radiogroup" className="flex flex-col gap-0.5" aria-label={t('agentPanelV4.permissionGroup')}>
        {PERMISSION_TIERS.map((tier) => (
          <V4Row as="button"
            type="button"
            role="radio"
            aria-checked={tier === permission}
            key={tier}
            data-tier={tier}
            data-active={tier === permission ? 'true' : undefined}
            onClick={() => onSelect?.(tier)}
            className={cn(
              'flex w-full flex-col items-start gap-0.5 rounded-nomi-sm px-2.5 py-2 text-left',
              tier === permission ? 'bg-nomi-ink-05' : 'hover:bg-nomi-ink-05',
            )}
          >
            <span className={cn('text-caption text-nomi-ink', tier === permission ? 'font-semibold' : undefined)}>
              {t(`agentPanelV4.permission.${tier}`)}
            </span>
            <span data-v4-permission-why={tier} className="text-micro leading-relaxed text-nomi-ink-60">
              <PhraseText>{t(`agentPanelV4.permissionWhy.${tier}`)}</PhraseText>
            </span>
          </V4Row>
        ))}
      </div>
      {onEditSystemPrompt ? (
        <V4Row as="button"
          type="button"
          onClick={onEditSystemPrompt}
          data-v4-control="system-prompt"
          className="-mx-2.5 -mb-2.5 mt-2.5 w-[calc(100%+20px)] border-t border-nomi-line-soft px-2.5 py-2 text-left text-caption text-nomi-ink-60 hover:bg-nomi-ink-05"
        >
          <span>{t('agentPanelV4.systemPrompt')}</span>

          <IconChevronRight size={12} />
        </V4Row>
      ) : null}
    </aside>
  )
}
