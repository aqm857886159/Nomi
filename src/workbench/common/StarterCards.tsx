import { useState, type JSX, type ReactNode } from 'react'
import { WorkbenchButton } from '../../design/actions'
import { usePrefersReducedMotion } from '../../design/motion'
import { cn } from '../../utils/cn'

type Example = {
  id: string
  title: string
  detail: string
  scene: ReactNode
  onChoose: () => void
}

function ExampleButton({ example, reduced }: { example: Example; reduced: boolean }): JSX.Element {
  const [play, replay] = useState(0)
  return (
    <WorkbenchButton
      variant="text"
      data-example={example.id}
      aria-label={example.title}
      className={cn(
        'group pointer-events-auto grid min-w-0 grid-cols-1 content-start items-start justify-start gap-0 whitespace-normal p-0 text-left',
        '[@container_(max-width:480px)]:grid-cols-[72px_minmax(0,1fr)] [@container_(max-width:480px)]:content-center [@container_(max-width:480px)]:gap-x-3',
      )}
      onMouseEnter={reduced ? undefined : () => replay(value => value + 1)}
      onClick={example.onChoose}
    >
      <span
        key={play}
        aria-hidden
        className="relative block aspect-[9/10] w-full overflow-hidden rounded-nomi-lg bg-gradient-to-br from-nomi-warning-soft to-nomi-ink-10 transition-shadow duration-nomi-normal group-hover:shadow-nomi-lg [@container_(max-width:480px)]:row-span-2 [@container_(max-width:480px)]:rounded-nomi"
      >
        {example.scene}
      </span>
      <strong className="mt-4 text-lead font-semibold leading-[26px] text-nomi-ink [@container_(max-width:700px)]:mt-3 [@container_(max-width:700px)]:text-title [@container_(max-width:700px)]:leading-6 [@container_(max-width:480px)]:mt-0 [@container_(max-width:480px)]:self-end">
        {example.title}
      </strong>
      <span className="mt-1 text-body font-normal leading-[22px] text-nomi-ink-60 [@container_(max-width:700px)]:text-body-sm [@container_(max-width:700px)]:leading-5 [@container_(max-width:480px)]:mt-0">
        {example.detail}
      </span>
    </WorkbenchButton>
  )
}

/** The host keeps empty space clickable. Only the examples and their actions take focus. */
export function StarterCards({ title, examples, children }: {
  title: string
  examples: readonly Example[]
  children: ReactNode
}): JSX.Element {
  const reduced = usePrefersReducedMotion()
  return (
    <section
      className="mx-auto flex w-[calc(100%-48px)] max-w-[842px] flex-col items-center gap-8 [@container_(max-width:700px)]:gap-6"
      onMouseDown={event => event.stopPropagation()}
      onClick={event => event.stopPropagation()}
    >
      <h1 className="m-0 text-center text-display font-semibold leading-9 tracking-tight text-nomi-ink [@container_(max-width:700px)]:text-h1">{title}</h1>
      <div className="grid w-full grid-cols-3 gap-4 [@container_(max-width:700px)]:gap-3 [@container_(max-width:480px)]:grid-cols-1">
        {examples.map(example => <ExampleButton key={example.id} example={example} reduced={reduced} />)}
      </div>
      {children}
    </section>
  )
}
