// 顶栏图标钮一族的外观（Option 2A 44px 顶栏 · 右簇 36px 框组 + 36×36 侧栏开关）：
// 图标档位由这一族自己定（条档 18 / 1.8），里面的图标不传 size / stroke。
import { ICON_TIER_CLASSES } from '../../../design'
import { cn } from '../../../utils/cn'

export const BAR_ICON_BUTTON = cn(
  'app-no-drag relative grid size-8 shrink-0 place-items-center rounded-nomi-sm border-0 bg-transparent p-0',
  'text-nomi-ink-60 transition-[background,color] duration-nomi-fast ease-nomi-fast',
  'hover:bg-nomi-ink-05 hover:text-nomi-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-nomi-ink',
  'disabled:cursor-not-allowed disabled:opacity-50',
  ICON_TIER_CLASSES.bar,
)

/** 顶栏右簇全局动作（任务 / 浏览器 / 设置）的 36px 框组容器（--nomi-radius = 10px）。 */
export const BAR_ACTIONS_GROUP = cn(
  'app-no-drag inline-flex h-9 shrink-0 items-center gap-0.5 rounded-nomi border border-nomi-line bg-nomi-paper px-0.5 shadow-nomi-sm',
)

/** 顶栏右端独立的 36×36px 侧栏开关钮（ShellNomiEntry）。 */
export const BAR_TOGGLE_BUTTON = cn(
  BAR_ICON_BUTTON,
  'size-9 rounded-nomi border border-nomi-line bg-nomi-paper shadow-nomi-sm',
)
