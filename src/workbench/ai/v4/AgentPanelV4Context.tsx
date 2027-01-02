// Agent 面板 v4 · 这段对话装了多少、怎么整理（拍板图：2026-12-26 用量圈，14 张）。
//
// 圈在输入框的工具行里、「批准」左边，平时灰色不写数；悬停看占了多少，点开看明细、改什么时候自动整理、现在就整理。
// 数从主进程 `laneContextMeter` 量好、`laneViewModel` 换成百分比，这里不再算。
// 没有的数不拿 0 顶：模型没写能装多少，圈画成虚线，用了多少点开再看；本片也没聊过就什么都不放。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../../utils/cn'
import {
  AnchoredPopover, DesignProgress, NomiSegmented, Tooltip, TooltipContent, TooltipProvider, TooltipTrigger, WorkbenchButton, WorkbenchIconButton,
} from '../../../design'
import { LANE_TIDY_AT, laneTidyAtOf, type LaneTidyAt } from '../../../../electron/shared/agentLane/laneContracts'
import { withoutThingUrls } from '../../../../electron/shared/thingLink'
import { AutoGrowTextarea } from '../composer/AutoGrowTextarea'
import { AgentPanelV4Markdown } from './AgentPanelV4Markdown'
import { V4Row, V4Shimmer } from './AgentPanelV4Row'
import { IconChevronRight, IconPencil, IconX } from './AgentPanelV4Icons'
import { sendCostUnknownPill } from '../../generationCanvas/spend/sendCostFormat'
import type { ContextUsage } from './agentPanelV4Types'
import { isImeComposing } from '../../../design/textEntry'

export type V4TidyControls = Readonly<{
  /** 正在整理。 */
  busy?: boolean
  /** 助手还在回话，或他正在改要点：先不能整理。 */
  disabled?: boolean
  /** 这个功能暂时停用：钮还在、灰着，底下那行说为什么。 */
  paused?: boolean
  /** 上一次没整理成：钮上写「重试」。 */
  failed?: boolean
  onTidy: (remember: string) => void
  onTidyAt: (at: LaneTidyAt) => void
}>

const amountOf = ({ percent, estimated }: ContextUsage) => `${estimated ? '≈' : ''}${percent}%`

export function V4ContextRing({ usage, tidy, open = false, held = false, coversComposer = false, onToggle }: {
  usage: ContextUsage
  tidy: V4TidyControls
  open?: boolean
  /** 框里有话，但装满了发不出去：弹窗里说清为什么没发。 */
  held?: boolean
  /** 浮窗拖到最小时输入框上面放不下整张弹窗：盖住输入框，不缩成一条要滚的缝（拍板图 10）。 */
  coversComposer?: boolean
  onToggle?: (open: boolean) => void
}): JSX.Element | null {
  const { t } = useTranslation()
  const anchorRef = React.useRef<HTMLButtonElement>(null)
  const { percent, used, full } = usage
  if (used === undefined && usage.projectCost === undefined) return null
  const known = percent !== undefined
  const hint = used === undefined ? t('agentPanelV4.contextSpent')
    : known ? t('agentPanelV4.contextHint', { amount: amountOf(usage) }) : t('agentPanelV4.contextNoSize')
  return (
    <>
      <TooltipProvider delayDuration={250} disableHoverableContent>
        <Tooltip>
          <TooltipTrigger asChild>
            <WorkbenchIconButton
              ref={anchorRef}
              size="sm"
              label={hint}
              // 悬停出字用同一排按钮那种提示，不再叠一层浏览器自带的。
              title=""
              aria-haspopup="dialog"
              aria-expanded={open}
              onClick={() => onToggle?.(!open)}
              data-v4-control="context"
              data-context-percent={percent}
              data-context-full={full ? 'true' : undefined}
              className={cn(
                'shrink-0 rounded-nomi-sm hover:bg-nomi-ink-05',
                '[@container_(max-width:293px)]:w-6',
                open && 'bg-nomi-ink-05',
                full ? 'text-nomi-warning-ink hover:text-nomi-warning-ink' : 'text-nomi-ink-60 hover:text-nomi-ink-60',
              )}
              icon={(
                <svg viewBox="0 0 16 16" width="16" height="16" fill="none" strokeWidth="2" aria-hidden="true">
                  {known ? <circle cx="8" cy="8" r="6" className="stroke-nomi-ink-20" />
                    : <circle cx="8" cy="8" r="6" className="stroke-nomi-ink-40" pathLength={100} strokeDasharray="7.5 5" />}
                  {percent ? (
                    <circle cx="8" cy="8" r="6" stroke="currentColor" strokeLinecap="round" transform="rotate(-90 8 8)" pathLength={100} strokeDasharray={`${percent} 100`} />
                  ) : null}
                </svg>
              )}
            />
          </TooltipTrigger>
          <TooltipContent side="top" data-v4-context-hint>{hint}</TooltipContent>
        </Tooltip>
      </TooltipProvider>
      {open ? (
        <AnchoredPopover
          anchorRef={anchorRef}
          anchorContainerSelector={coversComposer ? undefined : '[data-v4-block="composer"]'}
          boundaryRect={() => anchorRef.current?.closest('[data-v4-panel]')?.getBoundingClientRect() ?? document.body.getBoundingClientRect()}
          side="top"
          align="end"
          gap={6}
          onClose={() => onToggle?.(false)}
        >
          <V4ContextDetails usage={usage} tidy={tidy} held={held} onClose={() => onToggle?.(false)} />
        </AnchoredPopover>
      ) : null}
    </>
  )
}

function V4ContextDetails({ usage, tidy, held, onClose }: { usage: ContextUsage; tidy: V4TidyControls; held: boolean; onClose: () => void }): JSX.Element {
  const { t } = useTranslation()
  const { percent, used, full, parts, turnCost, cost, projectCost, tidyAt, tidyCost } = usage
  const title = React.useId()
  const scoped = turnCost !== undefined || projectCost !== undefined
  // 三处都是同一条说明时只写一次。旧投影只有会话一项，仍和下方的整理说明去重。
  const sharedNote = typeof turnCost === 'string' && turnCost === cost && cost === projectCost ? turnCost : undefined
  const session = cost === 'unknown' && tidyCost === 'unknown' ? undefined : cost
  const chatRows: readonly (readonly [string, ContextUsage['cost']])[] = scoped && !sharedNote ? [
    [t('agentPanelV4.contextTurn'), turnCost],
    [t('agentPanelV4.contextTitle'), cost],
    [t('agentPanelV4.contextProject'), projectCost],
  ] : [
    [t('agentPanelV4.contextSpent'), sharedNote ?? session],
  ]
  const rows: readonly (readonly [string, string])[] = [
    ...(parts ? ([
      [t('agentPanelV4.contextFilm'), parts.film],
      [t('agentPanelV4.contextTalk'), parts.talk],
      [t('agentPanelV4.contextOther'), parts.other],
    ] as const).filter(([, share]) => share > 0).map(([name, share]) => [name, `${share}%`] as const) : []),
    ...chatRows.flatMap(([label, estimate]) => {
      if (!estimate) return []
      const value = estimate === 'unknown' ? sendCostUnknownPill(t)
        : estimate === 'local' ? t('agentPanelV4.contextLocal')
          : scoped ? '≈' + estimate.amount : estimate.amount
      return [[label, value] as const]
    }),
  ]
  return (
    <section
      role="dialog"
      aria-labelledby={title}
      data-v4-block="context"
      className="w-[288px] max-w-[calc(100vw-16px)] rounded-nomi border border-nomi-line bg-nomi-paper text-caption leading-[18px] text-nomi-ink-60 shadow-nomi-md"
    >
      <V4Row className="gap-2 pb-0.5 pl-3.5 pr-1.5 pt-1.5">
        <strong id={title} className={cn('text-body-sm font-semibold text-nomi-ink', used === undefined && 'flex-1')}>
          {used === undefined ? t('agentPanelV4.contextSpent') : t('agentPanelV4.contextTitle')}
        </strong>
        {used === undefined ? null : (
          <span className="min-w-0 flex-1" data-v4-context-amount="">
            {percent === undefined ? t('agentPanelV4.contextUsed', { amount: used }) : t('agentPanelV4.contextShare', { amount: amountOf(usage) })}
          </span>
        )}
        <WorkbenchIconButton size="sm" icon={<IconX />} label={t('agentPanelV4.contextClose')} onClick={onClose} />
      </V4Row>
      <div className="px-3.5 pb-2.5">
        {held ? <p className="m-0 mb-1 text-nomi-warning-ink" data-v4-context-held="">{t('agentPanelV4.contextFull')}</p> : null}
        {percent === undefined ? null : (
          <DesignProgress
            aria-hidden="true"
            value={percent}
            size={4}
            radius="xl"
            color={full ? 'var(--nomi-warning-ink)' : 'var(--nomi-ink-60)'}
            className="mb-2 mt-0.5 bg-nomi-ink-10"
          />
        )}
        <dl className="m-0 grid gap-[3px]" data-v4-context-rows="">
          {rows.map(([name, value]) => (
            <div key={name} className="flex gap-2.5">
              <dt className="flex-1">{name}</dt>
              <dd className="m-0 font-medium tabular-nums text-nomi-ink">{value}</dd>
            </div>
          ))}
        </dl>
      </div>
      {percent === undefined ? null : (
        <div className="flex items-center gap-2.5 border-t border-nomi-line-soft px-3.5 py-2">
          <span className="flex-1 whitespace-nowrap font-medium text-nomi-ink">{t('agentPanelV4.tidyAt')}</span>
          <NomiSegmented
            density="compact"
            fit="content"
            itemClassName="whitespace-nowrap px-1"
            ariaLabel={t('agentPanelV4.tidyAt')}
            value={String(tidyAt)}
            options={LANE_TIDY_AT.map((at) => ({ value: String(at), label: at === 'off' ? t('agentPanelV4.tidyNever') : `${at}%` }))}
            onChange={(value) => tidy.onTidyAt(laneTidyAtOf(value === 'off' ? value : Number(value)))}
          />
        </div>
      )}
      {used === undefined ? null : <V4TidyForm tidy={tidy} cost={tidyCost} autoFocus={full} onDone={onClose} />}
    </section>
  )
}

/** 「现在整理」那一栏。`onTidy` 收到的是他特意要记住的话，可以是空串。 */
function V4TidyForm({ tidy, cost, autoFocus, onDone }: {
  tidy: V4TidyControls
  cost: ContextUsage['tidyCost']
  /** 装满了还按发送，弹窗自己打开的：光标直接停在「现在整理」上。 */
  autoFocus?: boolean
  onDone: () => void
}): JSX.Element {
  const { t } = useTranslation()
  const [remember, setRemember] = React.useState('')
  const locked = tidy.busy || tidy.disabled || tidy.paused || cost === 'nothing'
  const note = tidy.paused ? t('common.featurePaused')
    : cost === 'nothing' ? t('agentPanelV4.tidyNothing')
      : cost === 'unknown' ? sendCostUnknownPill(t)
        : cost === 'free' ? t('agentPanelV4.tidyKeepsWords')
          : t('agentPanelV4.tidyCost', { cost: cost.amount })
  return (
    <form
      className="grid gap-1.5 border-t border-nomi-line-soft px-3.5 pb-3 pt-2.5"
      data-v4-block="tidy-form"
      onSubmit={(event) => {
        event.preventDefault()
        if (locked) return
        onDone()
        tidy.onTidy(remember.trim())
      }}
    >
      <div className="flex min-w-0 items-center gap-1.5">
        <input
          type="text"
          value={remember}
          maxLength={500}
          disabled={locked}
          onChange={(event) => setRemember(event.target.value)}
          placeholder={t('agentPanelV4.tidyRemember')}
          aria-label={t('agentPanelV4.tidyRememberLabel')}
          data-v4-control="tidy-remember"
          className="h-7 min-w-0 flex-1 text-ellipsis rounded-nomi-sm border border-nomi-line bg-nomi-paper px-2 text-caption text-nomi-ink placeholder:text-nomi-ink-60 disabled:cursor-not-allowed disabled:opacity-40"
        />
        <WorkbenchButton type="submit" variant="primary" size="sm" className="shrink-0" disabled={locked} autoFocus={autoFocus && !locked} data-v4-control="tidy-now">
          {tidy.busy ? t('agentPanelV4.tidyBusy') : tidy.failed ? t('agentPanelV4.tidyRetry') : t('agentPanelV4.tidyNow')}
        </WorkbenchButton>
      </div>
      <p className="m-0" data-v4-tidy-cost="">{note}</p>
    </form>
  )
}

export type V4ContextNoticeProps = { tone: 'tidying' | 'full' | 'failed'; text: string }

/** 输入框上面那一行：正在整理（输入框还在，话照样能打）；或要他动手——装满了还没整理，刚才没整理成。 */
export function V4ContextNotice({ tone, text }: V4ContextNoticeProps): JSX.Element {
  if (tone === 'tidying') {
    return (
      <V4Row role="status" className="h-5 shrink-0 px-0.5 text-caption text-nomi-ink-60" data-v4-block="tidying">
        <V4Shimmer>{text}</V4Shimmer>
      </V4Row>
    )
  }
  return (
    <p
      role={tone === 'failed' ? 'alert' : 'status'}
      className={cn('m-0 shrink-0 px-0.5 text-caption leading-[18px]', tone === 'failed' ? 'text-nomi-danger-ink' : 'text-nomi-warning-ink')}
      data-v4-block={`context-${tone}`}
    >
      {text}
    </p>
  )
}

export type V4TidiedProps = {
  /** 显示的那份（密钥遮掉了）。 */
  text: string
  /** 要改的那份原文。缺 = 这一份改不了：更早的已经并进最近一次里，或助手正在说话。 */
  source?: string
  /** 存成了才返回 true：没存成就留在框里，他写的不丢。 */
  onSave?: (text: string) => Promise<boolean>
  onEditing?: (editing: boolean) => void
}

/** 整理完：一条细线，下面一行收着的要点，点开能看能改。原话照旧在线的上面。 */
export function V4Tidied({ text, source, onSave, onEditing }: V4TidiedProps): JSX.Element {
  const { t } = useTranslation()
  const [draft, setDraft] = React.useState<string>()
  const [saving, setSaving] = React.useState(false)
  const pencil = React.useRef<HTMLButtonElement>(null)
  const wasEditing = React.useRef(false)
  const editing = draft !== undefined
  const report = React.useRef(onEditing)
  React.useEffect(() => { report.current = onEditing })
  React.useEffect(() => {
    if (!editing) {
      if (wasEditing.current) pencil.current?.focus()
      return undefined
    }
    wasEditing.current = true
    report.current?.(true)
    return () => report.current?.(false)
  }, [editing])
  const savable = editing && Boolean(draft.trim()) && source !== undefined && !saving
  const save = async (): Promise<void> => {
    if (!savable || !onSave) return
    setSaving(true)
    try {
      if (await onSave(draft.trim())) setDraft(undefined)
    } finally {
      setSaving(false)
    }
  }
  return (
    <div className="min-w-0 border-t border-nomi-line-soft pt-1.5" data-v4-block="tidied">
      <details className="group">
        <V4Row as="summary" className="min-h-7 cursor-pointer list-none text-caption text-nomi-ink-60 [&::-webkit-details-marker]:hidden">
          <IconChevronRight size={12} className="shrink-0 transition-transform group-open:rotate-90" />
          <span className="min-w-0 truncate">{t('agentPanelV4.tidyDone')}</span>
        </V4Row>
        {editing ? (
          <form className="grid gap-2 pt-1.5" onSubmit={(event) => { event.preventDefault(); void save() }}>
            <AutoGrowTextarea
              autoFocus
              maxHeight={320}
              value={draft}
              aria-label={t('agentPanelV4.tidyNotes')}
              data-v4-control="notes-input"
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Escape' || isImeComposing(event)) return
                event.stopPropagation()
                setDraft(undefined)
              }}
              className="min-h-[94px] rounded-nomi-sm border border-nomi-line bg-nomi-paper px-2.5 py-1.5 text-body-sm text-nomi-ink"
            />
            <div className="flex justify-end gap-2">
              <WorkbenchButton size="sm" variant="text" onClick={() => setDraft(undefined)}>{t('agentPanelV4.cancel')}</WorkbenchButton>
              <WorkbenchButton type="submit" size="sm" variant="primary" disabled={!savable} data-v4-control="notes-save">{t('agentPanelV4.tidySave')}</WorkbenchButton>
            </div>
          </form>
        ) : (
          <div className="flex items-start gap-1.5 pt-1.5">
            {/* 一行一句：他怎么分行就怎么显示，不并成一段。 */}
            <div className="min-w-0 flex-1 break-words text-body-sm [overflow-wrap:anywhere] [&_p]:whitespace-pre-line"><AgentPanelV4Markdown text={text} /></div>
            {source === undefined || !onSave ? null : (
              <WorkbenchIconButton ref={pencil} size="sm" icon={<IconPencil />} label={t('agentPanelV4.tidyEdit')} onClick={() => setDraft(withoutThingUrls(source))} data-v4-control="notes-edit" />
            )}
          </div>
        )}
      </details>
    </div>
  )
}
