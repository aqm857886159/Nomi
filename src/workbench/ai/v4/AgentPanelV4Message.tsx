import { hasMentions, parsePromptSegments, mentionUrlsInOrder } from '../../assets/promptMentions'
import AssetInlineReference from '../../assets/AssetInlineReference'
import { V4Row, V4Shimmer } from './AgentPanelV4Row'
// Agent 面板 v4 · 积木 ① 用户气泡 · ② 助手文本（含思考行）
//
// 定稿 Vocabulary 板 ①②：用户气泡右对齐 ink 深底，附件缩成 chip **在气泡内**；
// 助手文本纯文本无框（AI Elements Message assistant 无底色），三态只改行尾：
// 生成中光标 · 完成（**hover 才显**复制/重来）· 已中断（灰字 + 继续）。超长只折叠不换形态。
//
// 思考行是 Process 板时刻 2：shimmer 文字 +「4s · esc 打断」。刻意**不用转圈**——
// 转圈没有时间感，秒数才告诉用户「没死」。它是助手文本的一个状态，不是第九个积木。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { openComposerModelPickerFrom } from '../../observability/failureActionPorts'
import { V4BlindModelNotice } from './AgentPanelV4SandboxNotice'
import { cn } from '../../../utils/cn'
import { useSpokenClipName, useTimelineClipName } from '../../timeline/useTimelineClipName'
import { useWorkbenchStore } from '../../workbenchStore'
import { AttachmentFace } from './AttachmentFace'
import { AgentPanelV4Markdown } from './AgentPanelV4Markdown'
import { ActionIcon, IconBooks, IconBulb, IconCheck, IconChevronRight, IconCopy, IconRefresh } from './AgentPanelV4Icons'
import { Message, MessageActions, MessageResponse } from './vendor/aiElementsPrimitives'
import { SkillMedia } from '../../skillLibrary/SkillMedia'
import type { PointedAsSent } from '../../../../electron/shared/pointedContext'
import { withoutThingUrls } from '../../../../electron/shared/thingLink'
import type { LaneRetry } from '../../../../electron/shared/agentLane/laneContracts'
import { CanvasSelectionChips } from './CanvasSelectionChips'
import type { V4AssistantStatus, V4Chip } from './agentPanelV4Types'

/**
 * 附件 / 技能 / 选中片段三种 chip **同一形态**（定稿 Composer 板批注）。
 *
 * 技能那颗印它自己的封面——和 composer 上那颗是**同一个渲染件**（`SkillMedia`）。
 * 从前这里对三种 kind 一律画一个灰方块，用户问的是「是不是缩略图显示不了」
 * （2026-09-10）：他挂技能时在 composer 上看见的是封面，发出去就变成一个色块，
 * 同一颗 chip 长成两副样子。没封面的技能仍落到 `SkillMedia` 自己的图标占位。
 */
function BubbleChip({ chip }: { chip: V4Chip }): JSX.Element {
  return (
    <span
      className="inline-flex h-6 shrink-0 items-center gap-1.5 rounded-nomi-sm border border-nomi-line px-2 py-0 pl-1 text-micro text-nomi-ink-80"
      data-v4-chip={chip.kind}
    >
      {chip.kind === 'skill' ? (
        chip.cover || chip.preview
          ? <SkillMedia cover={chip.cover} preview={chip.preview} illustration={chip.illustration} iconSize={12} className="size-4 shrink-0 rounded-sm object-cover" />
          : <IconBooks size={13} stroke={1.6} className="shrink-0" aria-hidden="true" />
      ) : chip.kind === 'prompt' ? (
        <IconBulb size={13} stroke={1.6} className="shrink-0" aria-hidden="true" />
      ) : chip.kind === 'clip' ? (
        <span className="h-3 w-4 shrink-0 rounded-sm bg-nomi-track-video" aria-hidden="true" />
      ) : (
        <AttachmentFace chip={chip} />
      )}
      <span className="truncate">{chip.label}</span>
    </span>
  )
}

/** 说这句话时选着的那一段：「镜 09」。片子里已经没有它了就不写。 */
function AboutClip({ id }: { id: string }): JSX.Element | null {
  const clip = useWorkbenchStore((state) => state.timeline.tracks.flatMap((track) => track.clips).find((entry) => entry.id === id))
  const name = useSpokenClipName()(useTimelineClipName(clip), true)
  return clip ? <b className="mr-1.5 font-semibold" data-v4-about-clip="true">{name}</b> : null
}

/** 他说的一句话：指到的东西、@ 到的素材画成标签，别的照字。气泡里和排着队的那行都用它。 */
export function SpokenWords({ text, chips, pointed }: { text: string; chips?: readonly V4Chip[]; pointed?: PointedAsSent }): JSX.Element {
  if (!hasMentions(text)) return <>{text}</>
  return <>{parsePromptSegments(text).map((segment, index) => segment.type === 'text' ? segment.value
    : <AssetInlineReference key={index} {...chips?.find((chip) => chip.reference?.url === segment.url)?.reference} url={segment.url} was={pointed?.[segment.url]} />)}</>
}

export function V4UserBubble({
  text,
  chips,
  aboutClipId,
  pointed,
  darkMode = false,
}: {
  text: string
  chips?: readonly V4Chip[]
  aboutClipId?: string
  pointed?: PointedAsSent
  darkMode?: boolean
}): JSX.Element {
  const { t } = useTranslation()
  const lines = text.split(/\r?\n/)
  const inlineUrls = new Set(mentionUrlsInOrder(text))
  const visibleChips = chips?.filter(chip=>!chip.reference || !inlineUrls.has(chip.reference.url))
  const about = aboutClipId ? <AboutClip id={aboutClipId} /> : null
  const renderContent = (value: string) => <SpokenWords text={value} chips={chips} pointed={pointed} />
  return (
    <div
      className={cn(
        'self-end max-w-[86%] rounded-nomi px-3 py-2 text-body-sm',
        // 暗色下用 ink-10 底，浅色下用 Claude 风格温和暖灰气泡 ink-05（去高对比黑块）。
        darkMode ? 'bg-nomi-ink-10 text-nomi-ink' : 'bg-nomi-ink-05 text-nomi-ink',
      )}
      data-v4-block="user"
    >
      {visibleChips?.length ? (
        <div className="mb-1.5 flex flex-wrap gap-1.5">
          {visibleChips.filter(chip => chip.kind !== 'node').map((chip) => (
            <BubbleChip key={chip.id ?? chip.label} chip={chip} />
          ))}
          <CanvasSelectionChips nodes={visibleChips.filter(chip => chip.kind === 'node')} />
        </div>
      ) : null}
      {lines.length > 12 ? (
        <details className="group/user-input">
          <summary className="cursor-pointer list-none">
            <span className="block whitespace-pre-wrap group-open/user-input:hidden">{about}{renderContent(lines.slice(0, 12).join('\n'))}</span>
            <span className="text-micro group-open/user-input:hidden">{t('agentPanelV4.expand')}</span>
            <span className="hidden text-micro group-open/user-input:inline">{t('agentPanelV4.collapse')}</span>
          </summary>
          <p className="m-0 whitespace-pre-wrap">{about}{renderContent(text)}</p>
        </details>
      ) : <p className="m-0 whitespace-pre-wrap">{about}{renderContent(text)}</p>}
    </div>
  )
}

export function V4AssistantMessage({
  text,
  status,
  skill,
  labels,
  onCopy,
  onRetry,
  onContinue,
  picturesUnseen,
}: {
  text: string
  status: V4AssistantStatus
  /** 这一轮有图它没看到。 */
  picturesUnseen?: 'refused' | 'unsupported'
  /**
   * 这一轮挂着的技能名。有它就在气泡头上印一行凭据——**选了技能之后对话里看不到它**，
   * 用户只能猜到底用上没有（2026-09-10 反馈 #6）。缺席 = 这一轮没挂技能，那一行整行不渲染。
   */
  skill?: string
  labels: { copy: string; retry: string; continue: string; stopped: string }
  /**
   * 三个动作都可缺，**缺了就不画那颗钮**。
   *
   * 从前缺了照画（「设计实验室单件取景时没有宿主可调，钮仍在，只是按下去没有去处」）——
   * 而没有 handler 的钮和有 handler 的钮在界面上长得一模一样。2026-09-14 用户报「重试点了
   * 没反应」的机器成因就是这个：`ProjectAgentResidentShell` 的 `flowHandlers` 从头到尾没有
   * `onRetry` 这一项，钮照画、点了什么都不发生，TypeScript 也不会说话（它是可选的）。
   * 「钮在」从此等价于「这件事这里做得了」——宿主漏接一个动作，界面上立刻看得出少了一颗钮。
   */
  onCopy?: (text: string) => void | Promise<void>
  onRetry?: () => void
  /** 「继续」= 给这个还活着的回合追加一句指令（`turn.steer`），不是重发。 */
  onContinue?: () => void
}): JSX.Element {
  const { t } = useTranslation()
  // 「已复制」不是装饰。复制本身 3ms 就完成了，而它**没有任何可见结果**——剪贴板在系统里，
  // 不在屏幕上。用户点完看不到任何变化，唯一能得到的结论就是「这颗钮坏了」
  //（2026-09-14 用户原话：复制点了没反应；真机探针证明剪贴板确实拿到了正文）。
  //
  // ✓ **只在真的写进去之后才打**：写剪贴板会失败（非安全上下文、权限被拒、文档没聚焦），
  // 而一颗「失败了也照样打勾」的钮比不打勾更糟——它把一次失败说成了成功。
  const [copied, setCopied] = React.useState(false)
  React.useEffect(() => {
    if (!copied) return undefined
    const timer = window.setTimeout(() => setCopied(false), 1_600)
    return () => window.clearTimeout(timer)
  }, [copied])
  return (
    <div className="group" data-v4-block="assistant" data-status={status}>
      <Message role="assistant">
        {skill ? (
          <p className="m-0 mb-1 truncate text-micro text-nomi-ink-60" data-v4-skill-used={skill}>
            {t('agentPanelV4.skillUsed', { name: skill })}
          </p>
        ) : null}
        <MessageResponse>
          <AgentPanelV4Markdown answer text={text} status={status} />
        </MessageResponse>
        {picturesUnseen ? <V4BlindModelNotice reason={picturesUnseen} onSwitch={openComposerModelPickerFrom} /> : null}
        {/* 完成态才有动作，且 **hover 才显**——定稿 ②「hover 出复制/重来两个图标」。 */}
        {status === 'complete' && (onCopy || onRetry) ? (
          <MessageActions className="opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
            {onCopy ? (
              <button
                type="button"
                aria-label={labels.copy}
                data-v4-copied={copied ? 'true' : undefined}
                onClick={() => { void Promise.resolve(onCopy(withoutThingUrls(text))).then(() => setCopied(true), () => setCopied(false)) }}
                className="grid size-[22px] place-items-center rounded-nomi-sm hover:bg-nomi-ink-05"
              >
                {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
              </button>
            ) : null}
            {onRetry ? (
              <button
                type="button"
                aria-label={labels.retry}
                onClick={onRetry}
                className="grid size-[22px] place-items-center rounded-nomi-sm hover:bg-nomi-ink-05"
              >
                <IconRefresh size={14} />
              </button>
            ) : null}
          </MessageActions>
        ) : null}
        {/* 被叫停的那一轮：停了这件事和接下来能点什么在同一行。有半句话就接着说，一个字都没说就重来。 */}
        {status === 'interrupted' ? (
          <p className="m-0 mt-1 flex items-center gap-2 text-caption text-nomi-ink-60" data-v4-stopped="true">
            {labels.stopped}
            {onContinue ?? onRetry ? (
              <button type="button" onClick={onContinue ?? onRetry} className="inline-flex items-center gap-0.5 text-nomi-ink hover:underline" data-v4-control="resume">
                {onContinue ? labels.continue : labels.retry}
                <IconChevronRight size={12} aria-hidden="true" />
              </button>
            ) : null}
          </p>
        ) : null}
      </Message>
    </div>
  )
}

/**
 * 思考行（Process 板时刻 2）。`brain` icon **只在这一行出现**，秒数与 esc 提示在同一行右端。
 * shimmer 走背景渐变裁字，不是骨架屏。
 */
export function V4Thinking({ label, meta, text, streaming, retry }: {
  label: string
  meta: string
  text?: string
  streaming?: boolean
  /** 这一轮刚失败、正等着重发：这一行改说「几秒后再试」，不装成在思考。 */
  retry?: LaneRetry
}): JSX.Element {
  const { t } = useTranslation()
  // Only measure the live interval we actually observed. Restored history has no duration.
  const [seconds, setSeconds] = React.useState<number>()
  React.useEffect(() => {
    if (!streaming) return undefined
    const started = performance.now()
    setSeconds(0)
    const timer = window.setInterval(() => setSeconds(Math.floor((performance.now() - started) / 1000)), 1000)
    return () => window.clearInterval(timer)
  }, [streaming])
  // 秒表每秒重画一次，倒计时跟着它走；到点以后这一行说「正在重试」。
  const activeRetry = streaming === false ? undefined : retry
  const wait = activeRetry ? Math.ceil((activeRetry.nextAttemptAt - Date.now()) / 1000) : 0
  const trailing = activeRetry ? null : seconds === undefined ? meta : t('agentPanelV4.thinkingSeconds', { count: seconds })
  const row = (
    <>
      <span className="shrink-0">{activeRetry ? <IconRefresh size={14} aria-hidden="true" /> : <ActionIcon action="think" />}</span>
      {streaming === false ? <span className="min-w-0 truncate">{t('agentPanelV4.thinkingDone')}</span>
        : activeRetry ? <span className="min-w-0 tabular-nums">{wait > 0 ? t('agentPanelV4.retryingIn', { ...activeRetry, seconds: wait }) : t('agentPanelV4.retrying', { ...activeRetry })}</span>
          : <V4Shimmer>{label}</V4Shimmer>}
      {trailing ? (
        <span className="shrink-0 whitespace-nowrap font-nomi-mono text-micro text-nomi-ink-40">
          {trailing}
        </span>
      ) : null}
      {text ? <IconChevronRight size={12} className="shrink-0 transition-transform group-open:rotate-90" /> : null}
    </>
  )
  return (
    <div className="min-w-0 text-caption text-nomi-ink-60" data-v4-block="thinking" data-streaming={streaming} data-retrying={activeRetry ? 'true' : undefined}>
      {text ? (
        <details className="group">
          <V4Row as="summary" className="min-h-7 cursor-pointer list-none [&::-webkit-details-marker]:hidden">{row}</V4Row>
          <div className="whitespace-pre-wrap break-words py-2 text-body-sm [overflow-wrap:anywhere]" data-v4-thinking-body="true">{text}</div>
        </details>
      ) : <V4Row className="min-h-7">{row}</V4Row>}
    </div>
  )
}
