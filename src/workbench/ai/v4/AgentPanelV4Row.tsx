import { reducedMotionQuery } from '../../../design/motion'
import React, { type JSX } from 'react'
import { IconX } from '@tabler/icons-react'
import { WorkbenchIconButton } from '../../../design'
import type { AgentPanelHeaderSlot } from '../../../ui/app-shell/shell/agentPanelHeaderSlot'
import { cn } from '../../../utils/cn'
import type { V4DockStatus } from './agentPanelV4DockStatus'
import type { useV4Labels } from './agentPanelV4Labels'

/** Content, metadata and disclosure share one flow; only explicit primary/danger actions may grow a spacer. */
export function V4Row({ as: Tag = 'div', className, ...props }: React.ButtonHTMLAttributes<HTMLElement> & {
  as?: 'div' | 'summary' | 'span' | 'header' | 'footer' | 'button'
}): JSX.Element {
  return <Tag {...props} className={cn('flex min-w-0 items-center gap-1.5', className)} data-v4-row="true" />
}

/** Moving text highlight shared by live process and thinking rows. */
export function V4Shimmer({ children }: { children: React.ReactNode }): JSX.Element {
  const ref = React.useRef<HTMLSpanElement>(null)
  React.useEffect(() => {
    const motion = reducedMotionQuery()
    if (!motion) return
    let animation: Animation | undefined
    const update = () => {
      animation?.cancel()
      if (!motion.matches) animation = ref.current?.animate(
        [{ backgroundPosition: '200% 0' }, { backgroundPosition: '-200% 0' }],
        { duration: 2400, iterations: Infinity, easing: 'linear' },
      )
    }
    update()
    motion.addEventListener('change', update)
    return () => { animation?.cancel(); motion.removeEventListener('change', update) }
  }, [])
  return <span ref={ref} style={{ backgroundSize: '200% 100%' }} className="min-w-0 truncate bg-gradient-to-r from-nomi-ink-40 via-nomi-ink to-nomi-ink-40 bg-clip-text text-transparent">{children}</span>
}

/** 头上那一小段状态字：等你确认 / 正在做 / 做完了 / 没做成；没有事时写 `detail`（剪辑页是片子多长）。 */
export function V4HeaderStatus({ status, pending, labels, detail }: {
  status?: V4DockStatus
  pending: number
  labels: ReturnType<typeof useV4Labels>['headerStatus']
  detail?: string
}): JSX.Element | null {
  if (status === 'needs-confirm' && pending > 0) return (
    <span
      className="inline-flex h-[22px] shrink-0 items-center whitespace-nowrap rounded-pill bg-nomi-warning-soft px-2 text-caption font-medium tabular-nums leading-none text-nomi-warning-ink ring-1 ring-inset ring-nomi-warning-edge"
      data-v4-header-status="needs-confirm"
      data-v4-header-pending={pending}
    >
      {labels.needsConfirm(pending)}
    </span>
  )
  if (status === 'running') return <span className="truncate text-caption font-normal text-nomi-accent" data-v4-header-status="running">{labels.running}</span>
  if (status === 'done') return <span className="whitespace-nowrap text-caption font-normal text-nomi-ink-60" data-v4-header-status="done">{labels.done}</span>
  if (status === 'failed') return <span className="whitespace-nowrap text-caption font-medium text-nomi-danger" data-v4-header-status="failed">{labels.failed}</span>
  return detail ? <span className="truncate font-normal tabular-nums text-nomi-ink-60">{detail}</span> : null
}

/** 停靠时有人去拖头部：告诉他怎么换成小窗（ShellAgentHost 只给一次）。 */
export function V4DockDragHint({ hint }: { hint: NonNullable<AgentPanelHeaderSlot['dockDragHint']> }): JSX.Element {
  return (
    <V4Row
      as="div"
      role="status"
      aria-live="polite"
      data-agent-dock-drag-hint="true"
      className="shrink-0 gap-2 border-b border-nomi-line-soft bg-nomi-info-soft px-3 py-1.5 text-caption leading-snug text-nomi-info-ink"
    >
      <span className="min-w-0 flex-1">{hint.text}</span>
      <WorkbenchIconButton
        size="sm"
        iconTier="corner"
        icon={<IconX />}
        label={hint.dismissLabel}
        onClick={hint.onDismiss}
        data-agent-dock-drag-hint-dismiss="true"
        className="size-5 shrink-0 text-nomi-info-ink opacity-80 hover:bg-nomi-ink-05 hover:text-nomi-info-ink hover:opacity-100"
      />
    </V4Row>
  )
}
