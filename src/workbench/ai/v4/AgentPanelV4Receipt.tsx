import { describeSurfaceFailure } from '../../observability/classifyError'
import { openComposerModelPickerFrom } from '../../observability/failureActionPorts'
import { narrateErrorActionLabel } from '../../observability/narrate'
import { allowsFallbackRetry, pickFailureButtons } from '../../../../electron/shared/generationFailureCopy'
import { ErrorDetailsDisclosure } from '../../observability/ErrorDetailsDisclosure'
import { WorkbenchButton, WorkbenchIconButton } from '../../../design/actions'
import { openModelSettingsHome } from '../../../ui/onboarding/apimartConnectRoute'
import { openFeedbackFor } from '../../../ui/community/FeedbackButton'
import {
  isDomainWireCode,
  isGenerationIdentity,
  projectDomainProblem,
  type GenerationErrorAction,
  type NomiProblemIdentity,
} from '../../../../electron/shared/observability/errorTaxonomy'
import type { LaneToolPublicFailure } from '../../../../electron/shared/agentLane/laneToolFailureEnvelope'
import { capabilityProjectionSpecFor } from '../../../../electron/shared/agentCapabilities/capabilityErrorProjection'
import { capabilityFailureCopy, laneToolFailureDetail } from '../lane/laneToolFailureText'
// Agent 面板 v4 · 积木 ③ 一行收据（AI Elements Tool）
//
// 定稿 Vocabulary 板 ③：一行 28px = 对象 icon + 动作名 + 摘要 + 右侧状态。
// **只有「还有内容可看」才有 ›**，点开就地展开（`.rcptbody`：输入 / 输出两段 pre）。
// 技能载入、附件读取、布局改动都是它，**内联在发生的位置、不置顶**（用户点名 + 实验室 D1）。
// 失败留在原行变红 + 一句话原因，**不弹窗不 toast**（Process 板时刻 5）——
// 错误发生在哪一行就留在哪一行，用户回看时能对上。
import React, { type JSX } from 'react'
import { projectToolOutput } from './agentPanelV4ToolOutput'
import { AgentPanelV4Markdown } from './AgentPanelV4Markdown'
import { V4Row, V4Shimmer } from './AgentPanelV4Row'
import { useTranslation } from 'react-i18next'
import { cn } from '../../../utils/cn'
import { ActionIcon, IconCheck, IconChevronRight, IconX, ToolStatusIcon } from './AgentPanelV4Icons'
import type { ToolReceipt, V4FlowItem } from './agentPanelV4Types'

// The base :root :focus-visible selector is more specific than a utility class.
// Only these summaries use the requested full accent; keyboard focus stays native.
const SUMMARY_FOCUS = 'outline-none focus-visible:outline-2 focus-visible:!outline-nomi-ink focus-visible:outline-offset-2'

const STATUS_TONE: Record<string, string> = {
  'output-available': 'text-nomi-success',
  'output-error': 'text-nomi-danger',
  'output-denied': 'text-nomi-danger',
}

// 回执行尾的文字钮。`<details>` 的 summary 里点它会连带把展开体折起来（浏览器默认行为）；
// 用户按的是「查看 / 撤销」不是「收起」，所以两件事分开。
function ReceiptAction({ label, onPress, view }: { label: string; onPress: () => void; view?: boolean }): JSX.Element {
  return (
    <WorkbenchButton
      variant="text"
      size="xs"
      className="font-normal text-nomi-accent hover:text-nomi-accent"
      data-v4-receipt-view={view ? 'true' : undefined}
      onClick={(event) => {
        event.preventDefault()
        event.stopPropagation()
        onPress()
      }}
    >
      {label}
    </WorkbenchButton>
  )
}

export function V4ToolReceipt({
  receipt,
  statusLabel,
  undoLabel,
  onUndo,
  viewLabel,
  onView,
}: {
  receipt: ToolReceipt
  statusLabel: string
  undoLabel?: string
  onUndo?: () => void
  viewLabel?: string
  onView?: () => void
}): JSX.Element {
  const expandable = Boolean(receipt.output)
  const [asked, setAsked] = React.useState(false)
  if (asked && !receipt.undoHint) setAsked(false)
  if (receipt.rereadAfterHandEdit) {
    return (
      <V4Row className="min-h-6 px-0.5 text-caption text-nomi-ink-40" data-v4-block="tool" data-reread-after-hand-edit="true">
        <span className="truncate font-normal">{receipt.label}</span>
      </V4Row>
    )
  }
  const hint = asked && receipt.undoHint
    ? <p className="m-0 px-0.5 text-micro text-nomi-ink-60" role="status" data-v4-receipt-undo-hint>{receipt.undoHint}</p>
    : null
  // 答完的反问不红：协议上它是一次 `output-denied`（lane 只有准 / 不准），但用户没有拒绝
  // 任何东西——他回答了一个问题。红色在这条面板上只说一件事「这里出问题了」，
  // 给一次正常的作答打上它，等于每答一个问题就在历史里留一条假警报。
  const tone = receipt.answered || receipt.undone ? 'text-nomi-ink-40' : STATUS_TONE[receipt.status] ?? 'text-nomi-accent'
  const row = (
    <>
      <span className="shrink-0 text-nomi-ink-40">
        <ActionIcon action={receipt.action} />
      </span>
      <span className="shrink-0 font-normal">{receipt.label}</span>
      {receipt.summary ? (
        <div className="min-w-0 line-clamp-1 text-micro text-nomi-ink-40" title={receipt.summary}>
          <AgentPanelV4Markdown text={receipt.summary} />
        </div>
      ) : null}
      <span className={cn('flex shrink-0 items-center gap-1 text-micro', tone)}>
        {receipt.undone ? null : receipt.answered ? <IconCheck size={12} aria-hidden="true" /> : <ToolStatusIcon status={receipt.status} />}
        {receipt.trailing ?? statusLabel}
        {receipt.jumpable && viewLabel ? <ReceiptAction label={viewLabel} onPress={() => onView?.()} view /> : null}
        {receipt.undoable && undoLabel ? <ReceiptAction label={undoLabel} onPress={() => { setAsked(Boolean(receipt.undoHint)); onUndo?.() }} /> : null}
        {/* › 只在有展开体时出现：没有内容可看的行不该给用户一个空按钮。 */}
        {expandable ? (
          <IconChevronRight
            size={12}
            className="text-nomi-ink-40 transition-transform group-open/receipt:rotate-90"
          />
        ) : null}
      </span>
    </>
  )
  if (!expandable) {
    return (
      <V4Row
        className="min-h-6 px-0.5 text-caption text-nomi-ink-40"
        data-v4-block="tool"
        data-status={receipt.status}
        {...(receipt.answered ? { 'data-answered': 'true' } : {})}
      >
        {row}
      </V4Row>
    )
  }
  return (
    <>
    <details
      open={receipt.expanded}
      className="group/receipt"
      data-v4-block="tool"
      data-status={receipt.status}
    >
      <V4Row as="summary"
        className={cn(
          'min-h-6 cursor-pointer list-none px-0.5 text-caption text-nomi-ink-40 transition-colors hover:text-nomi-ink-60',
          'group-open/receipt:text-nomi-ink-60', SUMMARY_FOCUS,
        )}
      >
        {row}
      </V4Row>
      <div className="ml-1.5 mt-1 border-l border-nomi-line py-0.5 pl-2.5 text-caption text-nomi-ink-60">
        {receipt.output ? <ReceiptBlock labelKey="agentPanelV4.output" value={receipt.output} markdown /> : null}
      </div>
    </details>
    {hint}
    </>
  )
}

/** 宿主确定性给出的那句提示（ToolReceipt.notice），画在流水行外面、不随过程行收起。 */
export function V4ReceiptNotice({ text }: { text: string }): JSX.Element {
  return (
    <p className="m-0 rounded-nomi-sm border border-nomi-line bg-nomi-accent-soft px-2 py-1 text-caption text-nomi-ink-80" data-v4-notice="director-patch">
      {text}
    </p>
  )
}

function ReceiptBlock({ labelKey, value, markdown = false }: { labelKey: string; value: string; markdown?: boolean }): JSX.Element {
  const { t } = useTranslation()
  const content = markdown ? projectToolOutput(value) : { technical: value }
  return (
    <div className="mb-1.5 last:mb-0">
      <div className="mb-0.5 text-micro text-nomi-ink-40">{t(labelKey)}</div>
      {content.markdown !== undefined ? <AgentPanelV4Markdown text={content.markdown} /> : null}
      {content.technical !== undefined ? <pre className="m-0 whitespace-pre-wrap rounded-nomi-sm bg-nomi-ink-05 px-2 py-1.5 font-nomi-mono text-micro text-nomi-ink-80">
        {content.technical}
      </pre> : null}
    </div>
  )
}

/**
 * 同一个工具连着调 N 次时的那一行（积木 ③ 的容器态）。
 *
 * 长相与一行收据同构——icon + 动作名 + 摘要 + 右侧状态 + ›——只多一个 `×N` 计数。
 * 展开体里逐条渲染的就是普通的 `V4ToolReceipt`，所以这里没有第二套收据样式。
 *
 * 行内必须带**原因**（`reason`）：2026-09-06 用户在打包版上连吃六条
 * 「创建或修改镜头卡 · ⚠ <1s」，一个字的原因都没有，只能靠模型自己在正文里猜。
 * 一行收据的意义就是「不展开也知道发生了什么」，没有原因的失败行做不到这件事。
 */
export function V4ToolGroup({
  group,
  statusLabel,
  undoLabel,
  onUndo,
  viewLabel,
  onView,
}: {
  group: Extract<V4FlowItem, { kind: 'tool-group' }>
  statusLabel: string
  undoLabel?: string
  onUndo?: (toolCallId: string) => void
  viewLabel?: string
  onView?: (toolCallId: string) => void
}): JSX.Element {
  const { t } = useTranslation()
  const tone = STATUS_TONE[group.status] ?? 'text-nomi-accent'
  return (
    <details className="group/tool-group" data-v4-block="tool-group" data-status={group.status} data-count={group.count}>
      <V4Row as="summary"
        className={cn(
          'min-h-6 cursor-pointer list-none px-0.5 text-caption text-nomi-ink-40 transition-colors hover:text-nomi-ink-60',
          'group-open/tool-group:text-nomi-ink-60', SUMMARY_FOCUS,
        )}
      >
        <span className="shrink-0 text-nomi-ink-40">
          <ActionIcon action={group.action} />
        </span>
        <span className="shrink-0 font-normal">{group.label}</span>
        <span className="shrink-0 font-nomi-mono text-micro text-nomi-ink-40">
          {t('agentPanelV4.toolGroupCount', { count: group.count })}
        </span>
        {group.reason ? (
          <div className="min-w-0 line-clamp-1 text-micro text-nomi-ink-40" title={group.reason}>
            <AgentPanelV4Markdown text={group.reason} />
          </div>
        ) : null}
        <span className={cn('flex shrink-0 items-center gap-1 text-micro', tone)}>
          <ToolStatusIcon status={group.status} />
          {group.trailing || statusLabel}
          <IconChevronRight size={12} className="text-nomi-ink-40 transition-transform group-open/tool-group:rotate-90" />
        </span>
      </V4Row>
      <div className="ml-1.5 mt-1 flex flex-col gap-0.5 border-l border-nomi-line pl-2.5">
        {group.receipts.map((receipt, index) => (
          <V4ToolReceipt key={`${receipt.label}-${index}`} receipt={receipt} statusLabel={statusLabel}
            undoLabel={undoLabel} onUndo={() => { if (receipt.toolCallId) onUndo?.(receipt.toolCallId) }}
            viewLabel={viewLabel} onView={() => { if (receipt.toolCallId) onView?.(receipt.toolCallId) }} />
        ))}
      </div>
    </details>
  )
}

/**
 * 反复试的过程里，模型说给自己听的那几段（积木 ② 的收起态）。
 *
 * 定稿 ⑦「过程反馈按 Claude Code」：过程默认收起，只有**最终回答**摊开。
 * 平铺的时候它和最终回答一样宽、一样黑，用户得逐段读完才知道哪一段是给他的。
 */
export function V4Process({ label, segments, running, elapsed, failed, retryNote, children }: {
  label: string; segments: readonly string[]; running?: boolean; elapsed?: string; failed?: boolean; retryNote?: string; children?: React.ReactNode
}): JSX.Element {
  const { t } = useTranslation()
  const bodyRef = React.useRef<HTMLDivElement>(null)
  const [long, setLong] = React.useState(false)
  const [expanded, setExpanded] = React.useState(false)
  // 带着未解决失败的那一段**自己展开**：定稿要求「错误留在它那一行」，而收起的过程行会把
  // 那一行连同它下面的红条一起藏掉。展开之后用户照样能手动收起（它仍是可控的 details）。
  const [open, setOpen] = React.useState(Boolean(failed))
  React.useEffect(() => { if (failed) setOpen(true) }, [failed])
  React.useEffect(() => {
    const body = bodyRef.current
    if (!body) return
    const measure = () => {
      if (body.getBoundingClientRect().height === 0) return
      setLong(body.scrollHeight > Number.parseFloat(getComputedStyle(body).lineHeight) * 12 + 1)
    }
    const observer = new ResizeObserver(measure)
    observer.observe(body)
    measure()
    return () => observer.disconnect()
  }, [children, segments])
  return (
    <details key={running ? "running" : "settled"} open={open} onToggle={(event) => setOpen(event.currentTarget.open)} className="group/process text-nomi-ink-40" data-v4-block="process" data-running={Boolean(running)}>
      <V4Row as="summary" className={cn("min-h-6 cursor-pointer list-none px-0.5 text-caption text-nomi-ink-40 transition-colors hover:text-nomi-ink-60 group-open/process:text-nomi-ink-60 [&>svg]:text-nomi-ink-40", SUMMARY_FOCUS)}>
        <ActionIcon action={running ? 'think' : 'document'} />
        <>{running ? <V4Shimmer>{label}</V4Shimmer> : <span className="min-w-0 truncate">{label}</span>}</>
        {elapsed ? <span data-process-elapsed className="shrink-0 font-nomi-mono text-micro text-nomi-ink-40">{elapsed}</span> : null}
        <IconChevronRight size={12} className="shrink-0 text-nomi-ink-40 transition-transform group-open/process:rotate-90" />
      </V4Row>
      <div ref={bodyRef} className={cn(
        "ml-1.5 mt-1 flex flex-col gap-1 border-l border-nomi-line py-0.5 pl-2.5 text-caption leading-relaxed text-nomi-ink-60",
        // Neutral text belongs to the process; status colors, icons and elapsed time do not.
        "[&_:is(.text-nomi-ink,.text-nomi-ink-80,.text-nomi-ink-40):not(svg):not([data-process-elapsed])]:text-nomi-ink-60",
        "[&_.font-medium]:font-normal [&_.font-semibold]:font-normal [&_.font-bold]:font-normal",
        // Markdown emphasis and inline syntax colors cannot outrank their container either.
        "[&_[data-v4-markdown]_*]:!text-nomi-ink-60 [&_[data-v4-markdown]_*]:!font-normal",
        !expanded && "max-h-[12lh] overflow-hidden",
        long && !expanded && "[mask-image:linear-gradient(black_80%,transparent)]",
      )} data-process-folded={long && !expanded}>
        {children ?? segments.map((segment, index) => <AgentPanelV4Markdown key={index} text={segment} />)}
        {/* 「它还在自己修」——一句灰字，展开才看得见（2026-09-21 用户拍板②）。
            摘要那一行已经说了「第 N 次尝试」，这里说的是**为什么**又来一次。 */}
        {retryNote ? <p className="m-0 text-micro text-nomi-ink-40" data-v4-process-retry-note>{retryNote}</p> : null}
      </div>
      {long ? <button type="button" className="mt-1 pl-4 text-micro text-nomi-ink-40 hover:text-nomi-ink-60" onClick={() => setExpanded(value => !value)}>{t(expanded ? 'agentPanelV4.collapse' : 'agentPanelV4.expand')}</button> : null}
    </details>
  )
}

function problemIdentityForToolFailure(failure: LaneToolPublicFailure): NomiProblemIdentity {
  if (isDomainWireCode('laneTool', failure.code)) return projectDomainProblem('laneTool', failure.code)
  if (isDomainWireCode('trajectory', failure.code)) return projectDomainProblem('trajectory', failure.code)
  if (isDomainWireCode('mcp', failure.code)) return projectDomainProblem('mcp', failure.code)
  return projectDomainProblem('laneTool', 'tool_execution_failed')
}

type AgentFailure =
  | {
      readonly kind: 'tool'
      readonly reason: string
      readonly raw: string
      readonly localizedReason?: string
      readonly failure: LaneToolPublicFailure
      readonly identity?: NomiProblemIdentity
    }
  | {
      readonly kind: 'provider'
      readonly reason: string
      readonly raw: string
      readonly transient?: boolean
      readonly localizedReason?: string
      readonly identity?: NomiProblemIdentity
    }

type FailureView = {
  readonly summary: string
  readonly hint: string
  readonly detail: string
  readonly problem: NomiProblemIdentity
  readonly primary: 'open-settings' | 'retry' | 'feedback' | 'switch-model' | 'new-thread'
  readonly actionLabel: string
  /** 动作表给的次动作（只有生成类失败才有），紧跟主钮、文字钮。 */
  readonly secondary?: { readonly action: 'retry' | 'switch-model' | 'open-settings'; readonly label: string }
}

/**
 * 生成类失败（问题身份是 generation.*）在 Agent 条上照动作表摆主次，和节点卡同一份；接不上的动作照同一处规则退让。
 * 重试 = 这一轮的 onAction（今天「重来」接的那个）；换个模型 = 输入框旁的模型选择器；去模型接入 = 设置 › 模型。
 * lane.* 这类面板级失败（起不来、连不上）不在表里，按钮维持今天的样子。
 */
const AGENT_TABLE_ACTION: Partial<Record<GenerationErrorAction, 'retry' | 'switch-model' | 'open-settings'>> = {
  retry: 'retry',
  'switch-model': 'switch-model',
  'open-model-access': 'open-settings',
}

type FailureTranslate = (key: string, options?: Record<string, unknown>) => string

function toAgentFailure(input: {
  readonly reason: string
  readonly raw: string
  readonly transient?: boolean
  readonly localizedReason?: string
  readonly failure?: LaneToolPublicFailure
  readonly identity?: NomiProblemIdentity
}): AgentFailure {
  if (input.failure) {
    return {
      kind: 'tool',
      reason: input.reason,
      raw: input.raw,
      localizedReason: input.localizedReason,
      failure: input.failure,
      identity: input.identity,
    }
  }
  return {
    kind: 'provider',
    reason: input.reason,
    raw: input.raw,
    transient: input.transient,
    localizedReason: input.localizedReason,
    identity: input.identity,
  }
}

function projectFailureView(
  input: AgentFailure,
  options: { readonly action?: string; readonly hasOnAction: boolean; readonly newThread?: boolean },
  t: FailureTranslate,
): FailureView {
  if (input.kind === 'tool') {
    const { failure } = input
    const spec = capabilityProjectionSpecFor(failure.code)
    const copy = capabilityFailureCopy(t, failure.code)
    const summary = input.localizedReason || input.reason || copy?.summary || t('agentToolFailure.unknown')
    const hint = failure.creatorSentence ? '' : copy?.hint ?? t('agentPanelV4.errorCheckStatus')
    const detail = failure.issues?.length || failure.problem || failure.creatorSentence
      ? laneToolFailureDetail(t, failure)
      : `${failure.code}: ${summary}`
    const recoveryAction = failure.recoveryAction ?? spec?.recoveryAction
    const primary: FailureView['primary'] = recoveryAction === 'open-settings'
      ? 'open-settings'
      : options.hasOnAction
        ? 'retry'
        : 'feedback'
    const actionLabel = primary === 'open-settings'
      ? t('agentPanelV4.errorOpenSettings')
      : primary === 'retry'
        ? (options.action || t('agentPanelV4.retry'))
        : t('generationCommon.error.feedback')
    return {
      summary,
      hint,
      detail,
      problem: input.identity ?? problemIdentityForToolFailure(failure),
      primary,
      actionLabel,
    }
  }
  const report = describeSurfaceFailure(input.raw, input.transient)
  const problem = input.identity ?? report.identity
  // 对话太长：再发一次还是装不下，能接着做的只有开新对话，或换一个装得下的模型。报文归类出来的提示说的是同一件事，不再重复。
  if (options.newThread) {
    return {
      summary: input.localizedReason ?? '',
      hint: '',
      detail: report.raw,
      problem,
      primary: 'new-thread',
      actionLabel: t('agentResident.newThread'),
      secondary: { action: 'switch-model', label: narrateErrorActionLabel('switch-model', 'secondary') },
    }
  }
  // 上一环已经认出原因（对话命令的码、超时事实）时，标题那句就是全部；报文归类出来的提示讲的是另一个原因，不显示。
  const alreadyNamed = input.identity !== undefined && input.identity.class !== 'unknown' && !isGenerationIdentity(input.identity)
  // 投影事实给出的超时身份（`trace.model-timeout:*`）只换反馈码：按钮照原样。
  const timedOut = input.identity?.code.startsWith('trace.model-timeout:') === true
  const buttonsFor = timedOut ? report.identity : problem
  const table = isGenerationIdentity(buttonsFor)
    ? pickFailureButtons(
        { primary: report.primary, secondary: report.secondary },
        (action) => AGENT_TABLE_ACTION[action] !== undefined && (action !== 'retry' || options.hasOnAction),
        null,
      )
    : { primary: null, secondary: null }
  const primary: FailureView['primary'] = (table.primary && AGENT_TABLE_ACTION[table.primary])
    || (options.hasOnAction && allowsFallbackRetry(report) ? 'retry' : 'feedback')
  const actionLabel = primary === 'retry'
    ? (options.action || t('agentPanelV4.retry'))
    : primary === 'feedback'
      ? t('generationCommon.error.feedback')
      : narrateErrorActionLabel(table.primary ?? 'switch-model', 'primary')
  const secondaryAction = table.secondary ? AGENT_TABLE_ACTION[table.secondary] : undefined
  return {
    summary: input.localizedReason || t('agentPanelV4.errorTurnFailed', { reason: report.reason }),
    hint: alreadyNamed ? '' : report.hint,
    detail: report.raw,
    problem,
    primary,
    actionLabel,
    ...(table.secondary && secondaryAction ? { secondary: { action: secondaryAction, label: narrateErrorActionLabel(table.secondary, 'secondary') } } : {}),
  }
}

function useFailureActions({
  view,
  onAction,
  onNewThread,
  onFeedback,
  anchorRef,
}: {
  view: FailureView
  onAction?: () => void
  onNewThread?: () => void
  onFeedback?: (problem: NomiProblemIdentity, summary: string) => void
  /** 错误条自己的根：「换个模型」从这里找所在面板的模型选择器。 */
  anchorRef?: React.RefObject<HTMLElement | null>
}): {
  hasSeparateRecover: boolean
  runPrimary: () => void
  runSecondary: () => void
  runFeedback: () => void
} {
  const runFeedback = React.useCallback(() => {
    if (onFeedback) onFeedback(view.problem, view.summary)
    else {
      const request = { surface: 'agent' as const, stage: 'generation' as const, summary: view.summary, errorKind: view.problem.code, problem: view.problem }
      openFeedbackFor(request)
    }
  }, [onFeedback, view.problem, view.summary])

  const run = React.useCallback((action: FailureView['primary']) => {
    if (action === 'open-settings') {
      openModelSettingsHome()
      return
    }
    if (action === 'switch-model') {
      openComposerModelPickerFrom(anchorRef?.current)
      return
    }
    if (action === 'retry' && onAction) {
      onAction()
      return
    }
    if (action === 'new-thread' && onNewThread) {
      onNewThread()
      return
    }
    runFeedback()
  }, [anchorRef, onAction, onNewThread, runFeedback])
  const runPrimary = React.useCallback(() => run(view.primary), [run, view.primary])
  const secondaryAction = view.secondary?.action
  const runSecondary = React.useCallback(() => { if (secondaryAction) run(secondaryAction) }, [run, secondaryAction])

  return {
    hasSeparateRecover: view.primary !== 'feedback',
    runPrimary,
    runSecondary,
    runFeedback,
  }
}

/**
 * 过程明细里的工具级失败紧凑行：红标 + 单行摘要 + 可折叠技术详情 + 单动作。
 * 不占 `data-v4-block="errorbar"`（后者留给整轮终止/服务商/任务级错误条）。
 */
export function V4ToolFailureRow({ reason, raw = reason, localizedReason, failure, identity, action, onAction, onFeedback }: {
  reason: string
  raw?: string
  localizedReason?: string
  failure?: LaneToolPublicFailure
  identity?: NomiProblemIdentity
  action?: string
  onAction?: () => void
  onFeedback?: (problem: NomiProblemIdentity, summary: string) => void
}): JSX.Element {
  const { t } = useTranslation()
  const [expanded, setExpanded] = React.useState(false)
  const effectiveFailure: LaneToolPublicFailure = failure ?? { code: 'tool_execution_failed', recoveryAction: 'feedback' }
  const view = projectFailureView(
    toAgentFailure({ reason, raw, localizedReason, failure: effectiveFailure, identity }),
    { action, hasOnAction: Boolean(onAction) },
    t,
  )
  const { runPrimary } = useFailureActions({ view, onAction, onFeedback })
  return (
    <div className="min-w-0 rounded-nomi-sm border border-nomi-danger-edge bg-nomi-danger-soft px-2.5 py-1.5 text-caption" data-v4-block="tool-error">
      <div className="flex items-center gap-2 min-w-0">
        <span className="shrink-0 text-nomi-danger"><ToolStatusIcon status="output-error" size={13} /></span>
        <span className="min-w-0 flex-1 truncate font-medium text-nomi-danger-ink" title={view.summary}>{view.summary}</span>
        <button
          type="button"
          className="shrink-0 text-micro text-nomi-ink-60 hover:text-nomi-ink"
          aria-expanded={expanded}
          onClick={() => setExpanded((prev) => !prev)}
        >
          {t(expanded ? 'agentPanelV4.collapse' : 'agentPanelV4.expand')}
        </button>
        <WorkbenchButton size="sm" variant="default" className="shrink-0" onClick={runPrimary}>
          {view.actionLabel}
        </WorkbenchButton>
      </div>
      {expanded && (
        <div className="mt-1.5 space-y-1 border-t border-nomi-danger-edge/60 pt-1 text-micro text-nomi-ink-60">
          {view.hint ? <p className="m-0">{view.hint}</p> : null}
          <pre className="m-0 whitespace-pre-wrap font-mono [overflow-wrap:anywhere]">{view.detail}</pre>
        </div>
      )}
    </div>
  )
}

/**
 * 紧凑内联错误卡（UI-3）：柔和圆角浅红卡片，单行收拢重试 / 复制 / 反馈 / 技术详情与可选关闭钮。
 * 专用于面板级输入/连接报错、整轮终止 / 服务商 / 任务卡级错误。
 */
export function V4ErrorBar({ reason, raw = reason, transient, localizedReason, failure, identity, action, onAction, onNewThread, onFeedback, onDismiss }: {
  reason: string
  raw?: string
  transient?: boolean
  localizedReason?: string
  failure?: LaneToolPublicFailure
  identity?: NomiProblemIdentity
  action?: string
  onAction?: () => void
  /** 对话太长才给：开一段新对话接着聊。给了它，主钮就是它。 */
  onNewThread?: () => void
  onFeedback?: (problem: NomiProblemIdentity, summary: string) => void
  onDismiss?: () => void
}): JSX.Element {
  const { t } = useTranslation()
  const view = projectFailureView(
    toAgentFailure({
      reason,
      raw,
      transient,
      localizedReason,
      failure,
      identity,
    }),
    { action, hasOnAction: Boolean(onAction), newThread: Boolean(onNewThread) },
    t,
  )
  const rootRef = React.useRef<HTMLDivElement | null>(null)
  const { hasSeparateRecover, runPrimary, runSecondary, runFeedback } = useFailureActions({ view, onAction, onNewThread, onFeedback, anchorRef: rootRef })
  return (
    <div
      ref={rootRef}
      className="min-w-0 space-y-1.5 rounded-nomi border border-nomi-danger-edge bg-nomi-danger-soft px-3 py-2 text-caption [overflow-wrap:anywhere]"
      data-v4-block="errorbar"
    >
      <div className="flex items-start gap-2">
        <span className="mt-0.5 shrink-0 text-nomi-danger" aria-hidden="true">
          <ToolStatusIcon status="output-error" size={13} />
        </span>
        <div className="min-w-0 flex-1 space-y-0.5">
          <p className="m-0 font-medium leading-snug text-nomi-danger-ink">{view.summary}</p>
          {view.hint ? <p className="m-0 text-micro leading-relaxed text-nomi-ink-80">{view.hint}</p> : null}
        </div>
        {onDismiss ? (
          <WorkbenchIconButton
            size="sm"
            iconTier="corner"
            icon={<IconX />}
            label={t('agentPanelV4.dismissError')}
            onClick={onDismiss}
            data-v4-error-dismiss="true"
            className="-mr-1 -mt-0.5 size-6 shrink-0 text-nomi-ink-40 hover:bg-nomi-ink-05 hover:text-nomi-ink"
          />
        ) : null}
      </div>
      <ErrorDetailsDisclosure
        raw={view.detail}
        primary={
          <>
            <WorkbenchButton size="sm" variant="danger" onClick={runPrimary} data-v4-failure-primary={view.primary}>
              {view.actionLabel}
            </WorkbenchButton>
            {view.secondary ? (
              <WorkbenchButton size="sm" variant="text" className="text-caption" onClick={runSecondary} data-v4-failure-secondary={view.secondary.action}>
                {view.secondary.label}
              </WorkbenchButton>
            ) : null}
          </>
        }
      >
        {hasSeparateRecover && (
          <WorkbenchButton size="sm" variant="text" className="text-caption" data-v4-feedback onClick={runFeedback}>
            {t('generationCommon.error.feedback')}
          </WorkbenchButton>
        )}
      </ErrorDetailsDisclosure>
    </div>
  )
}
