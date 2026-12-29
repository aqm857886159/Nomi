// 随包片子下一步那一条提示：贴着它说的那样东西，带个小箭头。
import React, { type JSX } from 'react'
import { arrow, flip, FloatingArrow, hide, offset, shift, useFloating } from '@floating-ui/react'
import { BodyPortal, WorkbenchButton } from '../../design'
import { trackAnchoredPopover } from '../../design/AnchoredPopover'
import { cn } from '../../utils/cn'

export function FilmHintBubble({ step, anchor, within, side = 'top', children }: {
  step: string
  /** 指着谁。每次画都重新问：打字时是输入框，选中后是选中框。 */
  anchor: () => Element | null
  /** 不伸出这一块，也画在这一块里面；不给就浮在整页上。 */
  within?: React.RefObject<HTMLElement | null>
  side?: 'top' | 'bottom'
  children: React.ReactNode
}): JSX.Element {
  const [tail, setTail] = React.useState<SVGSVGElement | null>(null)
  const { refs, floatingStyles, context, update, middlewareData } = useFloating({
    placement: side,
    strategy: within ? 'absolute' : 'fixed',
    whileElementsMounted: trackAnchoredPopover,
    middleware: [
      offset(11),
      flip(() => ({ boundary: within?.current ?? undefined })),
      shift(() => ({ boundary: within?.current ?? undefined, padding: 12 })),
      arrow({ element: tail, padding: 10 }),
      hide(),
    ],
  })
  // 输入框和选中框是两个元素，字一多框还会长高：每次画完都认一遍，再摆一次。
  React.useLayoutEffect(() => {
    refs.setReference(anchor())
    update()
  })
  const bubble = (
    <div
      ref={refs.setFloating}
      role="status"
      data-film-hint={step}
      // 指着的那样东西被整页盖掉、收起来了，这一条跟着收。
      style={{ ...floatingStyles, visibility: middlewareData.hide?.referenceHidden ? 'hidden' : undefined }}
      className={cn(
        'flex w-max max-w-[calc(100%-24px)] flex-wrap items-center gap-x-2.5 gap-y-1.5 rounded-panel bg-nomi-ink px-3.5 py-2 text-body-sm font-normal leading-5 text-nomi-paper',
        'shadow-nomi-lg ring-1 ring-[color-mix(in_srgb,var(--nomi-paper)_15%,transparent)]',
        within ? 'z-[4]' : 'z-popover',
      )}
      onPointerDown={(event) => event.stopPropagation()}
    >
      {children}
      <FloatingArrow ref={setTail} context={context} width={14} height={7} tipRadius={2} className="fill-nomi-ink" />
    </div>
  )
  return within ? bubble : <BodyPortal>{bubble}</BodyPortal>
}

/** 提示里的一颗按钮。`main`：往前走的那颗，显眼，放在一排最右。 */
export function FilmHintAction({ main = false, className, ...button }: React.ComponentProps<typeof WorkbenchButton> & { main?: boolean }): JSX.Element {
  return (
    <WorkbenchButton
      size="sm"
      className={cn('-my-[3px] h-[26px] min-h-0 border-0 text-body-sm leading-5', main
        ? 'rounded-pill bg-nomi-paper px-[11px] font-semibold text-nomi-ink hover:bg-nomi-paper hover:opacity-90'
        : 'bg-transparent px-1 font-normal text-nomi-paper opacity-85 hover:bg-transparent hover:opacity-100', className)}
      {...button}
    />
  )
}
