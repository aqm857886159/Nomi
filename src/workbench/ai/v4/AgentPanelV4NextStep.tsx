// 输入框正上方那张「下一步」卡。只管长相：做哪一步、卡上写什么由 useNextStepCard 给。
// 和聊天同一个底色、一道细边；整张卡只有一颗蓝钮，宽度跟着字走，第二个选择是一行灰字。
import type { JSX } from 'react'
import { WorkbenchButton } from '../../../design/actions'
import { cn } from '../../../utils/cn'
import type { CanvasImageSource } from '../../generationCanvas/nodes/canvasImageSource'
import type { NextStep } from './agentPanelV4EmptyState'

export type NextStepThumb = Readonly<{ image: CanvasImageSource | string | null; label?: number }>

export type NextStepCardProps = Readonly<{
  step: NextStep
  head?: string
  thumbs?: readonly NextStepThumb[]
  /** 摆不下的还有几张。 */
  more?: number
  /** 成片：一张封面加时长。 */
  cover?: Readonly<{ image: CanvasImageSource | null; duration: string }>
  primary: Readonly<{ label: string; onClick: () => void }>
  secondary?: Readonly<{ label: string; onClick: () => void }>
  busy?: boolean
}>

const cardClass = 'mb-1 flex shrink-0 gap-3 rounded-nomi-lg border border-solid border-nomi-line p-3 motion-safe:animate-nomi-next-in'
const tileClass = 'aspect-[9/16] min-w-0 flex-[0_1_44px] rounded-nomi-sm'

export function AgentPanelV4NextStep({ step, head, thumbs, more, cover, primary, secondary, busy }: NextStepCardProps): JSX.Element {
  const actions = (
    <>
      <WorkbenchButton
        variant="primary" className="h-[34px] max-w-full self-start truncate rounded-nomi bg-nomi-accent px-3.5 text-body-sm font-semibold hover:enabled:opacity-90 disabled:hover:bg-nomi-accent"
        disabled={busy} onClick={primary.onClick} data-v4-starter={step}
      >
        {primary.label}
      </WorkbenchButton>
      {secondary ? (
        <WorkbenchButton variant="text" className="self-start text-caption" disabled={busy} onClick={secondary.onClick} data-v4-next-secondary="">
          {secondary.label}
        </WorkbenchButton>
      ) : null}
    </>
  )
  const title = head ? <p className="m-0 text-body font-semibold text-nomi-ink">{head}</p> : null
  if (cover) {
    return (
      <div className={cardClass} data-v4-next-step={step}>
        <div className="relative aspect-[9/16] w-16 shrink-0 self-start overflow-hidden rounded-nomi-sm bg-nomi-ink-10">
          {cover.image ? <img src={cover.image} alt="" className="absolute inset-0 size-full object-cover" /> : null}
          <span className="absolute bottom-1 right-1 rounded-nomi-sm bg-nomi-paper/90 px-1 text-micro tabular-nums text-nomi-ink">{cover.duration}</span>
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-2">{title}<div className="mt-auto flex flex-col gap-2">{actions}</div></div>
      </div>
    )
  }
  return (
    <div className={cn(cardClass, 'flex-col gap-2.5')} data-v4-next-step={step}>
      {title}
      {thumbs?.length ? (
        <div className="flex gap-1.5" aria-hidden="true">
          {thumbs.map((thumb, index) => thumb.image
            ? <img key={index} src={thumb.image} alt="" className={cn(tileClass, 'object-cover')} />
            : <span key={index} className={cn(tileClass, 'grid place-items-center bg-nomi-ink-05 text-micro tabular-nums text-nomi-ink-60')}>{thumb.label}</span>)}
          {more ? <span className={cn(tileClass, 'grid place-items-center bg-nomi-ink-05 text-caption font-semibold tabular-nums text-nomi-ink-60')}>+{more}</span> : null}
        </div>
      ) : null}
      {actions}
    </div>
  )
}
