// 顶栏最右那颗 Nomi 侧栏开关（Option 2A 44px 顶栏 · 36×36px 按钮 + D7 开合舞台移交）：
//   无论面板开着还是收着，顶栏最右始终只渲染安静的 36×36px 线性侧栏开关（不画压缩 28px 小人脸或橙色胶囊）：
//   · 打开（open）：按下底色 ink-10，IconLayoutSidebarRightCollapse，活小人（38px）在 AgentPanelV4Panel 头部；
//   · 收起（!open）：纸面底色 + 细边，IconLayoutSidebarRightExpand + 可选状态点，活小人（48px）在 ShellAgentHost 右下角胶囊。
// 长相判断只在 nomiEntryLook 里做一次；useNomiEntry 读 store 算好，NomiEntryButton 只画。
import React, { type JSX } from 'react'
import { IconLayoutSidebarRightCollapse, IconLayoutSidebarRightExpand } from '@tabler/icons-react'
import { cn } from '../../../utils/cn'
import { BAR_TOGGLE_BUTTON } from './barIconButton'
import { DotMark } from './DotMark'
import type { NomiEntryLook } from './nomiEntryLook'
import { useNomiEntryView, type NomiEntryState } from './useNomiEntry'

type NomiEntryButtonProps = {
  look: NomiEntryLook
  pendingCount: number
  /** 兼容保留（设计实验室调用）；顶栏开关不画胶囊。 */
  capsuleText: string
  /** 面板此刻开着（按下底色、aria-pressed）。 */
  open: boolean
  /** 悬停 / 读屏那一句（宿主外面那层 BarTooltip 用同一句）。 */
  label: string
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'aria-label' | 'aria-pressed'>

export const NomiEntryButton = React.forwardRef<HTMLButtonElement, NomiEntryButtonProps>(function NomiEntryButton(
  { look, pendingCount, capsuleText: _capsuleText, open, label, className, ...rest },
  ref,
): JSX.Element {
  return (
    <button
      ref={ref}
      type="button"
      className={cn(
        BAR_TOGGLE_BUTTON,
        open
          ? 'bg-nomi-ink-10 text-nomi-ink hover:bg-nomi-ink-10'
          : 'text-nomi-ink-60 hover:bg-nomi-ink-05 hover:text-nomi-ink',
        className,
      )}
      aria-label={label}
      aria-pressed={open}
      data-shell-nomi-entry
      data-status={look.status}
      data-pending={pendingCount}
      data-shape={look.shape}
      {...rest}
    >
      {open ? (
        <IconLayoutSidebarRightCollapse aria-hidden="true" data-nomi-entry-toggle="" />
      ) : (
        <IconLayoutSidebarRightExpand aria-hidden="true" data-nomi-entry-toggle="" />
      )}
      {look.dot ? (
        <DotMark
          tone={look.dot === 'failed' ? 'danger' : look.dot === 'needs-confirm' ? 'warning' : 'accent'}
          className="right-1.5 top-1.5 ring-nomi-paper"
          data-nomi-entry-dot={look.dot}
        />
      ) : null}
    </button>
  )
})

/** 设计实验室用：按给定原料画一颗入口（不读 store、不接点击）。 */
export function NomiEntryPreview({ className, ...state }: NomiEntryState & { className?: string }): JSX.Element {
  const view = useNomiEntryView(state)
  return <NomiEntryButton look={view.look} pendingCount={state.pendingCount} capsuleText={view.capsuleText} open={state.open} label={view.label} title={view.label} className={className} />
}
