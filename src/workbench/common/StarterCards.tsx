import { useLayoutEffect, useRef, useState, type ComponentPropsWithoutRef, type CSSProperties, type JSX, type ReactNode } from 'react'
import { WorkbenchButton } from '../../design/actions'
import { usePrefersReducedMotion } from '../../design/motion'
import { trackAnchoredPopover } from '../../design/AnchoredPopover'
import { useShownForm } from '../../ui/app-shell/shell/agentFormStore'
import { AGENT_FLOAT_SELECTOR } from '../generation/workspaceBottomDocks'
import { cn } from '../../utils/cn'

/** Let the examples use the wider side of an open, movable assistant. */
export function StarterStage({ surface, className, children, ...attributes }: ComponentPropsWithoutRef<'div'> & {
  surface: 'creation' | 'generation' | 'preview'
}): JSX.Element {
  const area = useRef<HTMLDivElement>(null)
  const floating = useShownForm(surface) === 'float'
  const [margins, setMargins] = useState<CSSProperties>()
  useLayoutEffect(() => {
    const host = area.current
    if (!host || !floating) return
    const pane = Array.from(host.ownerDocument.querySelectorAll<HTMLElement>(AGENT_FLOAT_SELECTOR))
      .find(candidate => candidate.dataset.agentFloat === surface)
    if (!pane) return
    return trackAnchoredPopover(pane, host, () => {
      const frame = host.getBoundingClientRect()
      const panel = pane.getBoundingClientRect()
      const left = panel.left - frame.left
      const right = frame.right - panel.right
      // An intentionally centred or oversized window may leave no usable column.
      if (Math.max(left, right) < 180 || panel.bottom <= frame.top || panel.top >= frame.bottom) {
        setMargins(undefined)
        return
      }
      const marginLeft = right > left ? Math.max(0, panel.right - frame.left) : 0
      const marginRight = left >= right ? Math.max(0, frame.right - panel.left) : 0
      setMargins(prev => prev?.marginLeft === marginLeft && prev.marginRight === marginRight
        ? prev : { marginLeft, marginRight })
    })
  }, [floating, surface])

  return (
    <div {...attributes} ref={area} className={cn('pointer-events-none absolute inset-0 flex select-none', className)}>
      <div style={floating ? margins : undefined} className="h-full min-w-0 flex-1 [container-type:inline-size]">
        {children}
      </div>
    </div>
  )
}

type Example = {
  id: string
  title: string
  detail: string
  scene: ReactNode
  onChoose: () => void
}

function ExampleButton({ example, reduced, compact }: { example: Example; reduced: boolean; compact: boolean }): JSX.Element {
  const [play, replay] = useState(0)
  return (
    <WorkbenchButton
      variant="text"
      data-example={example.id}
      aria-label={example.title}
      className={cn(
        'group pointer-events-auto grid min-w-0 grid-cols-1 content-start items-start justify-start gap-0 whitespace-normal p-0 text-left',
        '[@container_(max-width:480px)]:content-center',
        compact
          ? '[@container_(max-width:480px)]:grid-cols-[64px_minmax(0,1fr)] [@container_(max-width:480px)]:gap-x-2.5'
          : '[@container_(max-width:480px)]:grid-cols-[clamp(48px,24cqw,72px)_minmax(0,1fr)] [@container_(max-width:480px)]:gap-x-2',
      )}
      onMouseEnter={reduced ? undefined : () => replay(value => value + 1)}
      onClick={example.onChoose}
    >
      <span
        key={play}
        aria-hidden
        className={cn(
          'relative block w-full overflow-hidden rounded-nomi-lg bg-gradient-to-br from-nomi-warning-soft to-nomi-ink-10 transition-shadow duration-nomi-normal group-hover:shadow-nomi-lg [@container_(max-width:480px)]:rounded-nomi',
          compact ? 'aspect-[16/10]' : 'aspect-[9/10] [@container_(max-width:480px)]:row-span-2',
        )}
      >
        {example.scene}
      </span>
      <strong className={cn(
        'font-semibold text-nomi-ink [@container_(max-width:480px)]:mt-0 [@container_(max-width:480px)]:text-body [@container_(max-width:480px)]:leading-5',
        compact
          ? 'mt-2.5 text-title leading-6 [@container_(min-width:481px)_and_(max-width:700px)]:mt-2 [@container_(min-width:481px)_and_(max-width:700px)]:leading-[22px] [@container_(max-width:480px)]:self-center'
          : 'mt-4 text-lead leading-[26px] [@container_(min-width:481px)_and_(max-width:700px)]:mt-3 [@container_(min-width:481px)_and_(max-width:700px)]:text-title [@container_(min-width:481px)_and_(max-width:700px)]:leading-6 [@container_(max-width:480px)]:self-end',
      )}>
        {example.title}
      </strong>
      <span className={cn(
        'font-normal text-nomi-ink-60',
        compact
          ? 'text-body-sm leading-5 [@container_(min-width:481px)_and_(max-width:700px)]:text-caption [@container_(min-width:481px)_and_(max-width:700px)]:leading-[18px] [@container_(max-width:480px)]:hidden'
          : 'mt-1 text-body leading-[22px] [@container_(min-width:481px)_and_(max-width:700px)]:text-body-sm [@container_(min-width:481px)_and_(max-width:700px)]:leading-5 [@container_(max-width:480px)]:mt-0 [@container_(max-width:480px)]:text-caption [@container_(max-width:480px)]:leading-4',
      )}>
        {example.detail}
      </span>
    </WorkbenchButton>
  )
}

/** The host keeps empty space clickable. Only the examples and their actions take focus. */
export function StarterCards({ title, examples, children, variant = 'writing' }: {
  variant?: 'writing' | 'canvas' | 'editing'
  title: string
  examples: readonly Example[]
  children: ReactNode
}): JSX.Element {
  const reduced = usePrefersReducedMotion()
  const compact = variant !== 'writing'
  return (
    <section
      className={cn(
        'mx-auto flex w-[calc(100%-48px)] max-w-[842px] flex-col items-center [@container_(max-width:480px)]:w-[calc(100%-32px)]',
        compact ? 'gap-[26px] [@container_(max-width:700px)]:gap-[18px]' : 'gap-8 [@container_(max-width:700px)]:gap-6',
      )}
      onMouseDown={event => event.stopPropagation()}
      onClick={event => event.stopPropagation()}
    >
      <h1 className="m-0 text-center text-display font-semibold leading-9 tracking-tight text-nomi-ink [@container_(min-width:481px)_and_(max-width:700px)]:text-h1 [@container_(max-width:480px)]:text-h2 [@container_(max-width:480px)]:leading-7">{title}</h1>
      <div className={cn(
        'grid w-full grid-cols-3 [@container_(max-width:480px)]:grid-cols-1',
        compact
          ? 'gap-x-4 gap-y-[22px] [@container_(min-width:481px)_and_(max-width:700px)]:gap-x-3 [@container_(min-width:481px)_and_(max-width:700px)]:gap-y-4 [@container_(max-width:480px)]:gap-2'
          : 'gap-4 [@container_(max-width:700px)]:gap-3',
      )}>
        {examples.map(example => <ExampleButton key={example.id} example={example} reduced={reduced} compact={compact} />)}
      </div>
      {children}
    </section>
  )
}
