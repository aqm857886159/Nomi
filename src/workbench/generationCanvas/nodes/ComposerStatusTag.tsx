import React from 'react'
import { IconCheck, IconLock, IconRefresh } from '@tabler/icons-react'
import { ComposerBarYieldContext } from './composerBarYield'

/** 分镜行底栏「生成」钮位置上的状态小标：已生成 / 已定稿 / 可找回。 */
export type ComposerStatusKind = 'done' | 'locked' | 'recoverable'

/** 收成图标时的图标宽（Tabler size）；让位量具按它算省下的宽。 */
export const STATUS_GLYPH_SIZE = 12

const GLYPHS = { done: IconCheck, locked: IconLock, recoverable: IconRefresh } as const

/**
 * 状态小标。宽的时候就是一枚字标（和从前逐像素相同）；底栏挤、模型名放不下时（composerBarYield ⑤）只剩图标，
 * 全文在悬停（title）和读屏名里。展开宽在收起态读不到 DOM，所以用小标自己的字体量一次字宽存在 `data-yield-text-width`
 * （画布文字测量，和 DOM 排版同一份字体），量具加上小标的左右内边距即得展开宽；图标宽是常量。
 */
export function ComposerStatusTag({ kind, label }: { kind: ComposerStatusKind; label: string }): React.JSX.Element {
  const { statusIconOnly } = React.useContext(ComposerBarYieldContext)
  const Glyph = GLYPHS[kind]
  const ref = React.useRef<HTMLSpanElement | null>(null)
  React.useLayoutEffect(() => {
    const el = ref.current
    const context = el ? document.createElement('canvas').getContext('2d') : null
    if (!el || !context) return
    context.font = getComputedStyle(el).font
    el.dataset.yieldTextWidth = String(context.measureText(label).width)
  }, [label])
  return (
    <span
      ref={ref}
      data-yield-status-tag
      aria-label={label}
      {...(statusIconOnly ? { title: label } : {})}
      className="inline-flex shrink-0 items-center rounded-pill bg-nomi-ink-05 px-2 py-0.5 text-micro text-nomi-ink-60"
    >
      {statusIconOnly ? <Glyph size={STATUS_GLYPH_SIZE} stroke={1.8} aria-hidden /> : label}
    </span>
  )
}
