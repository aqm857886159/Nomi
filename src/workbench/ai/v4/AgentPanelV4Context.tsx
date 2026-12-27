// Agent 面板 v4 · 积木 ⑧ 上下文用量（AI Elements Context）
//
// 定稿 Vocabulary 板 ⑧：头部一个小环 + 百分比，展开出**真实** token 分项与本线程花费。
// 它替换的是现役那句「还能聊 ~40 轮」的估计（用户点名要真实用量）。
// 环用 conic-gradient 画（`.ctx .ring`），不是 SVG 描边——两者在 12px 上的观感差一圈毛边。
//
// 接线后新增的一条纪律：**每个数都可能没有**（`ContextUsage` 全部可选）。
// 没有 `max` 就没有百分比可算——那时环画成整圈 ink-10（灰），钮上显示 `—` 而不是 `0%`。
// `0%` 是一个断言（「你几乎没用上下文」），而我们那一刻其实是「不知道这个模型多大」。
// 分项同理：宿主没给的行整行不渲染，不留 `0` 也不留 `—` 占位——空行是噪音。
import React, { type JSX } from 'react'
import { flip, offset, shift, size, useFloating, type Boundary, type Middleware } from '@floating-ui/react'
import { cn } from '../../../utils/cn'
import { WorkbenchButton } from '../../../design'
import { trackAnchoredPopover } from '../../../design/AnchoredPopover'
import { AgentPanelV4Markdown } from './AgentPanelV4Markdown'
import { V4Row, V4Shimmer } from './AgentPanelV4Row'
import { formatV4Tokens } from './agentPanelV4UsageFormat'
import { IconChevronDown, IconChevronRight } from './AgentPanelV4Icons'
import type { ContextUsage } from './agentPanelV4Types'

function contextPercent(usage: ContextUsage): number | undefined {
  if (usage.used === undefined || usage.max === undefined || usage.max <= 0) return undefined
  return Math.min(100, Math.round((usage.used / usage.max) * 100))
}

type ContextRingProps = {
  usage: ContextUsage
  labels: {
    context: string
    input: string
    output: string
    reasoning: string
    cache: string
    threadCost: string
    /** 「这个数我们没有」的占位。只用在钮上那一处，分项行是整行不渲染。 */
    unknown: string
    /** 没有分母、但有用量时钮上那句话（`{{amount}}` 占位）。 */
    usedOnly: string
  }
  /** 「现在整理」那一栏；没接上动作（样品）就不画。 */
  tidy?: { labels: V4TidyLabels; busy?: boolean; disabled?: boolean; onTidy: (remember: string) => void }
  expanded?: boolean
  /** 输入块里的那一颗：只有环，数字点开看；算不出百分比时只写用了多少。 */
  ringOnly?: boolean
  onToggle?: (open: boolean) => void
}

/** 平时放得下英文的「What to keep (optional)」和旁边那颗钮；钮变成「Summarizing…」时占位字收成省略号。 */
export const CONTEXT_POPOVER_WIDTH = 288
const CONTEXT_POPOVER_GAP = 4

function contextBoundaryElement(reference: unknown): Element | Element[] {
  if (!(reference instanceof Element)) return []
  return reference.closest('[data-v4-panel], [data-agent-panel], .workbench-generation__ai') ?? reference.parentElement?.parentElement ?? []
}

/**
 * 上下文用量气泡的 `@floating-ui/react` 摆位管线（offset → flip bestFit → 水平 shift → size 限宽限高 → 垂直兜底 shift）。
 * 锚点占满边界导致上下空间均为 0 时，退回边界总高并靠末尾 shift 推回边界内，保持正高度与可交互。
 */
// eslint-disable-next-line react-refresh/only-export-components -- 供同层摆位几何测试直接复用生产管线
export function createContextPopoverMiddleware(options?: {
  boundary?: Boundary | ((reference: unknown) => Boundary)
  maxWidth?: number
  gap?: number
  onSize?: (dims: { maxWidth: number; maxHeight: number }) => void
}): Middleware[] {
  const resolveBoundary = (reference: unknown): Boundary => {
    if (typeof options?.boundary === 'function') return options.boundary(reference)
    if (options?.boundary !== undefined) return options.boundary
    return contextBoundaryElement(reference)
  }
  const maxWidth = options?.maxWidth ?? CONTEXT_POPOVER_WIDTH
  const gap = options?.gap ?? CONTEXT_POPOVER_GAP
  return [
    offset(gap),
    flip(({ elements }) => ({ boundary: resolveBoundary(elements.reference), crossAxis: false, fallbackStrategy: 'bestFit' })),
    shift(({ elements }) => ({ boundary: resolveBoundary(elements.reference), mainAxis: true, crossAxis: false })),
    size(({ elements }) => {
      const boundary = resolveBoundary(elements.reference)
      return {
        boundary,
        async apply({ availableWidth, availableHeight, elements: el, platform, strategy }) {
          const width = Math.max(0, Math.min(maxWidth, availableWidth))
          const height = availableHeight > 0
            ? availableHeight
            : Math.max(0, (await platform.getClippingRect({ element: el.floating, boundary, rootBoundary: 'viewport', strategy })).height)
          if (typeof HTMLElement !== 'undefined' && el.floating instanceof HTMLElement) {
            el.floating.style.maxWidth = `${width}px`
            el.floating.style.maxHeight = `${height}px`
          }
          options?.onSize?.({ maxWidth: width, maxHeight: height })
        },
      }
    }),
    shift(({ elements }) => ({ boundary: resolveBoundary(elements.reference), mainAxis: false, crossAxis: true })),
  ]
}

const CONTEXT_POPOVER_MIDDLEWARE = createContextPopoverMiddleware()

export function V4ContextRing(props: ContextRingProps): JSX.Element | null {
  const { usage, labels, expanded } = props
  const rows = ([
    [labels.input, usage.input],
    [labels.output, usage.output],
    [labels.reasoning, usage.reasoning],
    [labels.cache, usage.cache],
  ] as const).filter((row): row is readonly [string, string] => Boolean(row[1]))
  // The live lane formats its empty cumulative counters as zero and unknown metrics with the localized placeholder.
  const hasBreakdown = rows.some(([, value]) => value !== formatV4Tokens(0) && value !== labels.unknown)
  const hasCost = Boolean(usage.cost && usage.cost !== labels.unknown)
  if (!expanded && !usage.used && !hasBreakdown && !hasCost) return null
  return <ContextDetails {...props} rows={rows} />
}

function ContextDetails({ usage, labels, tidy, expanded = false, ringOnly = false, onToggle, rows }: ContextRingProps & {
  rows: readonly (readonly [string, string])[]
}): JSX.Element {
  const percent = contextPercent(usage)
  // 画布写的是「62.4K / 200K」不是「62,400 / 200,000」——这么窄的卡里，
  // 千分位把这一行挤成两截，而用户要的是一眼看出比例。
  const anchorRef = React.useRef<HTMLDetailsElement>(null)
  const [open, setOpen] = React.useState(expanded)
  const { refs, floatingStyles, update } = useFloating({
    open,
    placement: 'bottom',
    strategy: 'absolute',
    transform: false,
    whileElementsMounted: open ? trackAnchoredPopover : undefined,
    middleware: CONTEXT_POPOVER_MIDDLEWARE,
  })
  React.useLayoutEffect(() => {
    const anchor = anchorRef.current
    if (!open || !anchor) return undefined
    update()
    const panel = contextBoundaryElement(anchor)
    if (!(panel instanceof Element) || typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(() => { void update() })
    observer.observe(panel)
    return () => observer.disconnect()
  }, [open, update])
  const setAnchor = React.useCallback((node: HTMLDetailsElement | null) => {
    anchorRef.current = node
    refs.setReference(node)
  }, [refs])
  return (
    <details
      ref={setAnchor}
      className="relative"
      open={expanded}
      data-v4-block="context"
      data-context-known={percent === undefined ? undefined : 'true'}
      onToggle={(event) => { setOpen(event.currentTarget.open); onToggle?.(event.currentTarget.open) }}
    >
      <V4Row as="summary"
        className={cn(
          'h-5 cursor-pointer list-none rounded-nomi-sm px-1.5 text-micro font-normal tabular-nums text-nomi-ink-40 transition-colors hover:bg-nomi-ink-05 hover:text-nomi-ink-60',
          ringOnly && 'h-7 px-1',
        )}
        aria-label={labels.context}
      >
        {/* 没有分母就**不画环**。一个恒定的灰圈是个假仪表：它长得和「用量为 0」一模一样，
            而我们那一刻其实是「不知道这个模型多大」。这时候钮上改说一句我们真的知道的话——
            「已用 12.3k」。连用量都没有（一个回合都还没结算）才退回「—」。
            2026-09-06 打包版实测：真实目录里的对话模型全都没写 contextWindow，
            于是用户看到的是一整排空圈 + 「—」，一个能读的数都没有。 */}
        {percent === undefined ? null : (
          <span
            className={cn('relative size-3 shrink-0 rounded-pill', ringOnly
              ? 'size-4 [mask-image:radial-gradient(farthest-side,transparent_64%,#000_66%)]'
              : "after:absolute after:inset-[2.5px] after:rounded-pill after:bg-nomi-paper after:content-['']")}
            style={{ background: `conic-gradient(var(--nomi-accent) ${percent}%, var(--nomi-ink-10) 0)` }}
            aria-hidden="true"
          />
        )}
        {percent !== undefined
          ? ringOnly ? null : `${percent}%`
          : usage.used !== undefined
            ? ringOnly ? formatV4Tokens(usage.used) : labels.usedOnly.replace('{{amount}}', formatV4Tokens(usage.used))
            : labels.unknown}
        {ringOnly ? null : <IconChevronDown size={11} />}
      </V4Row>
      <div ref={refs.setFloating} style={{ width: CONTEXT_POPOVER_WIDTH, ...floatingStyles }} className="absolute left-0 top-full z-40 overflow-auto rounded-nomi border border-nomi-line bg-nomi-paper text-caption shadow-nomi-md">
        <div className="p-2.5 pb-0">
          <V4Row as="div" className="">
            <strong>{percent === undefined ? labels.unknown : `${percent}%`}</strong>
            {usage.used !== undefined ? (
              <span className="text-nomi-ink-60">
                {formatV4Tokens(usage.used)}
                {usage.max !== undefined ? ` / ${formatV4Tokens(usage.max)}` : ''}
              </span>
            ) : null}
          </V4Row>
          {/* 进度条和环读同一个 `percent`。没有百分比时不画一根 0 宽的条——
              那看起来像「用量是 0」，而不是「不知道」。 */}
          {percent === undefined ? null : (
            <div className="my-2 h-1 overflow-hidden rounded-sm bg-nomi-ink-10">
              <div className="h-full rounded-sm bg-nomi-accent" style={{ width: `${percent}%` }} />
            </div>
          )}
          {rows.length ? (
            <dl className="m-0 grid gap-0.5 pb-2.5">
              {rows.map(([term, value]) => (
                <div key={term} className="flex gap-1.5 py-0.5 text-nomi-ink-60">
                  <dt>{term}</dt>
                  <dd className="m-0 font-medium text-nomi-ink">{value}</dd>
                </div>
              ))}
            </dl>
          ) : null}
        </div>
        {usage.cost ? (
          <footer className="flex gap-1.5 bg-nomi-ink-05 px-2.5 py-2 font-medium">
            <span>{labels.threadCost}</span>
            <span>{usage.cost}</span>
          </footer>
        ) : null}
        {tidy ? (
          <V4TidyForm
            {...tidy}
            onTidy={(remember) => {
              if (anchorRef.current) anchorRef.current.open = false
              tidy.onTidy(remember)
            }}
          />
        ) : null}
      </div>
    </details>
  )
}

// ── 把前面的对话整理成要点：圈里点一下的那一栏、正在整理时输入框上沿的一行、整理完留在对话里的那一行。
// 拍板图：2026-12-26 用量圈 02 / 05 / 08。

type V4TidyLabels = { remember: string; now: string; busy: string; keepsWords: string }

/** 「现在整理」那一栏。`onTidy` 收到的是他特意要记住的话，可以是空串。 */
function V4TidyForm({ labels, busy, disabled, onTidy }: {
  labels: V4TidyLabels
  busy?: boolean
  /** 助手还在回话：先停下来才能整理。 */
  disabled?: boolean
  onTidy: (remember: string) => void
}): JSX.Element {
  const [remember, setRemember] = React.useState('')
  const locked = busy || disabled
  return (
    <form
      className="grid grid-cols-1 gap-1.5 border-t border-nomi-line p-2.5"
      data-v4-block="tidy-form"
      onSubmit={(event) => {
        event.preventDefault()
        if (locked) return
        onTidy(remember.trim())
        setRemember('')
      }}
    >
      <div className="flex items-center gap-1.5">
        <input
          type="text"
          value={remember}
          maxLength={500}
          disabled={locked}
          onChange={(event) => setRemember(event.target.value)}
          placeholder={labels.remember}
          aria-label={labels.remember}
          data-v4-control="tidy-remember"
          className="h-7 min-w-0 flex-1 text-ellipsis rounded-nomi-sm border border-nomi-line bg-nomi-paper px-2 text-caption text-nomi-ink placeholder:text-nomi-ink-40"
        />
        <WorkbenchButton type="submit" variant="primary" size="sm" className="shrink-0" disabled={locked} data-v4-control="tidy-now">
          {busy ? labels.busy : labels.now}
        </WorkbenchButton>
      </div>
      <p className="m-0 text-nomi-ink-60">{labels.keepsWords}</p>
    </form>
  )
}

/** 正在整理：输入框还在，话照样能打。 */
export function V4TidyingNotice({ text }: { text: string }): JSX.Element {
  return (
    <V4Row role="status" className="h-5 shrink-0 px-0.5 text-caption text-nomi-ink-60" data-v4-block="tidying">
      <V4Shimmer>{text}</V4Shimmer>
    </V4Row>
  )
}

/** 整理完：一条细线，下面一行收着的要点。原话照旧在线的上面。 */
export function V4Tidied({ label, text }: { label: string; text: string }): JSX.Element {
  return (
    <div className="min-w-0 border-t border-nomi-line pt-1.5 text-caption text-nomi-ink-60" data-v4-block="tidied">
      <details className="group">
        <V4Row as="summary" className="min-h-7 cursor-pointer list-none [&::-webkit-details-marker]:hidden">
          <IconChevronRight size={12} className="shrink-0 transition-transform group-open:rotate-90" />
          <span className="min-w-0 truncate">{label}</span>
        </V4Row>
        <div className="break-words py-2 [overflow-wrap:anywhere]"><AgentPanelV4Markdown text={text} /></div>
      </details>
    </div>
  )
}
