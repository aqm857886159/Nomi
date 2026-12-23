import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { NomiPulseMark } from '../../../design/identity'
import { WorkbenchButton } from '../../../design'
import { cn } from '../../../utils/cn'
import { IconChevronRight } from './AgentPanelV4Icons'
import { formatTailElapsed, type Translate, type V4TailView } from './agentPanelV4TailModel'

/** 每秒跳一下的「现在」。只在在跑时挂定时器；停了、空闲时不挂。 */
function useSecondTick(active: boolean): number {
  const [now, setNow] = React.useState(() => Date.now())
  React.useEffect(() => {
    if (!active) return undefined
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [active])
  return now
}

type Shape = { live: boolean; label: string; tone: 'accent' | 'warning' | 'still'; startedAt?: number; frozenMs?: number; truncate?: boolean }

/** 判别联合穷举：漏一态这里编译不过（设计卡 ★3）。`null` = 这一态不画尾行。 */
function shapeOf(view: V4TailView, t: Translate): Shape | null {
  const activity = view.activity
  switch (activity.kind) {
    case 'idle':
    case 'awaiting-user':
      return null
    case 'thinking':
      return { live: true, tone: 'accent', label: t('agentPanelV4.thinkingLabel'), startedAt: activity.startedAt }
    case 'tool':
      return { live: true, tone: 'accent', truncate: true, startedAt: activity.startedAt,
        label: view.toolLabel?.trim() || t('agentPanelV4.tailStatus.toolFallback') }
    case 'synthesizing':
      return { live: true, tone: 'accent', label: t('agentPanelV4.tailStatus.synthesizing'), startedAt: activity.startedAt }
    case 'streaming':
      return { live: true, tone: 'accent', label: t('agentPanelV4.tailStatus.streaming'), startedAt: activity.startedAt }
    case 'retrying':
      return { live: true, tone: 'warning', startedAt: activity.startedAt,
        label: t('agentPanelV4.retrying', { attempt: activity.attempt, maxAttempts: activity.maxAttempts }) }
    case 'stopped':
      return { live: false, tone: 'still', label: t('agentPanelV4.stoppedNotice'),
        ...(activity.elapsedMs === undefined ? {} : { frozenMs: activity.elapsedMs }) }
    default: {
      const exhaustive: never = activity
      return exhaustive
    }
  }
}

const TONE = { accent: 'text-nomi-accent', warning: 'text-nomi-warning', still: 'text-nomi-ink-40' } as const

/**
 * 回复尾状态行（P0-U1 板 `tail.status-line`）：本轮回复最后一行下面，一行、无框无底。
 * 三柱 14 + 8 + 状态词 + 6 + 本轮用时。只有工具名会截断，三柱与秒数不动。
 * 「已停止」时三柱静止、用时冻结，有半句话可接才给「· 继续 ›」。
 */
export function V4TailStatus({ view, onContinue }: { view: V4TailView; onContinue?: (entryId: string) => void }): JSX.Element | null {
  const { t } = useTranslation()
  const shape = shapeOf(view, t)
  const now = useSecondTick(Boolean(shape?.live && shape.startedAt))
  if (!shape) return null
  // 起点由主进程给（本轮整轮，跨重试不清零）；缺了就不显示秒数，不自己掐表。
  const elapsedMs = shape.frozenMs ?? (shape.startedAt ? now - shape.startedAt : undefined)
  const continuation = view.activity.kind === 'stopped' ? view.activity.continuationEntryId : undefined
  return (
    <div
      role="status"
      className="flex min-h-7 min-w-0 items-center gap-2 whitespace-nowrap text-caption"
      data-board={view.activity.kind === 'stopped' ? 'tail.stopped-continue' : view.activity.kind === 'retrying' ? 'tail.retrying' : 'tail.status-line'}
      data-v4-tail={view.activity.kind}
    >
      <span className="inline-flex shrink-0" data-board="tail.b2-mark"><NomiPulseMark live={shape.live} className={TONE[shape.tone]} /></span>
      <span
        className={cn(shape.truncate ? 'min-w-0 truncate' : 'shrink-0', shape.tone === 'warning' ? 'text-nomi-warning-ink' : 'text-nomi-ink-60')}
        {...(shape.truncate ? { 'data-board': 'tail.tool-truncate', title: shape.label } : {})}
      >
        {shape.label}
      </span>
      {elapsedMs === undefined ? null : (
        <span aria-hidden="true" className="-ml-0.5 shrink-0 font-nomi-mono text-micro tabular-nums text-nomi-ink-40" data-v4-tail-elapsed="">
          {formatTailElapsed(elapsedMs, t)}
        </span>
      )}
      {continuation && onContinue ? (
        <>
          <span aria-hidden="true" className="shrink-0 text-nomi-ink-40">·</span>
          <WorkbenchButton
            variant="text"
            size="sm"
            iconTier="corner"
            onClick={() => onContinue(continuation)}
            className="shrink-0 gap-0.5"
            data-v4-control="continue"
          >
            {t('agentPanelV4.continue')}
            <IconChevronRight />
          </WorkbenchButton>
        </>
      ) : null}
    </div>
  )
}
