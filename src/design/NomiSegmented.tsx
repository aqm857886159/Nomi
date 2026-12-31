import React, { type JSX } from 'react'
import { cn } from '../utils/cn'

/**
 * NomiSegmented —— 分段选择器（segmented control，设计系统通用件）。
 *
 * 视觉语言复用面板 tablist（OnboardingDrawer 素材来源切换）：容器 ink-05 圆角槽 + 选中项 paper
 * 浮起带轻影。用于「参数面板」这类少量离散档位的即点即改场景（2026-07-17 用户拍板的
 * 节点参数交互，样张 docs/design/mockups/node-param-panel.html）。
 * 选项超宽自动换行（flex-wrap，用户已接受）；禁用档置灰不可点。
 */

export type NomiSegmentedOption = {
  value: string
  /** 文本或自定义内容（如比例小图形 + 文字的竖排组合）。 */
  label: React.ReactNode
  /** 悬停提示（如价签全文）。 */
  title?: string
  /** 可访问标签（需要与可见文本不同的明确动作语义时，如「切换到深色模式」）。 */
  ariaLabel?: string
  disabled?: boolean
  /** 供设置页/测试定位的 data-* 属性。 */
  dataAttrs?: Record<string, string | undefined>
}

export type NomiSegmentedProps = {
  value: string
  options: NomiSegmentedOption[]
  onChange: (value: string) => void
  /** 自动推算的当前项也可被明确选定。 */
  allowReselect?: boolean
  ariaLabel: string
  className?: string
  /** 每个分段项的附加类（如比例组统一双行高，保证图形/文字跨项对齐）。 */
  itemClassName?: string
  /** compact = 28px item height for dense canvas controls; default = 32px; row = 整个控件 28px（项 24 + 外圈 2），和 28 高的按钮排一行时用。 */
  density?: 'row' | 'compact' | 'default'
  /**
   * fill（默认）= 撑满父容器宽、超宽换行——参数面板用；
   * content = 按内容收缩成一行、各项仍等宽——放在 flex 工具条 / 绝对定位的浮层里用。
   * column = **一项一行**、文字左对齐——标签本身就长（文件名、长枚举）时用：
   *   挤在等宽格子里只会各自 truncate 成一排读不出的省略号，那时「摊开」等于没摊开
   *   （2026-09-11 参数面板去下拉：≤8 项一律摊平，短标签一排、长标签一列）。
   * pairs = 一行两项——标签比等宽小格长、又远不到一整行（音色名）：两列都读得全，也不用滚。
   * 为什么要分：auto-fit 列数靠「父容器的确定宽度」算，父级是 flex 项或 shrink-to-fit 容器时宽度不定，
   * 浏览器按 min-content 只排出一列 → 四个工具竖着叠成一根柱子（2026-09-02 导演台顶栏栽过）。
   */
  fit?: 'fill' | 'content' | 'column' | 'pairs'
  /** 设置页切换控件沿用 aria-pressed；默认 radio 使用 aria-checked。 */
  selectionRole?: 'radio' | 'toggle'
}

const FILL_STYLE: React.CSSProperties = { gridTemplateColumns: 'repeat(auto-fit, minmax(56px, 1fr))' }
const CONTENT_STYLE: React.CSSProperties = { gridAutoFlow: 'column', gridAutoColumns: '1fr', width: 'max-content' }
const COLUMN_STYLE: React.CSSProperties = { gridTemplateColumns: 'minmax(0, 1fr)' }
const PAIRS_STYLE: React.CSSProperties = { gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }

export function NomiSegmented({
  value,
  options,
  onChange,
  allowReselect = false,
  ariaLabel,
  className,
  itemClassName,
  density = 'default',
  fit = 'fill',
  selectionRole = 'radio',
}: NomiSegmentedProps): JSX.Element {
  const isToggle = selectionRole === 'toggle'
  return (
    // grid 等宽列（2026-07-17 用户反馈：flex-1 下换行的孤项被拉伸，「多出来的选项要和其他一样大」）：
    // fill: auto-fit+minmax——所有项严格等宽；选项少于一行时空轨道塌陷、项拉伸**填满父容器**（1K/2K 两项
    // 各占一半，不缩在左边）；选项多于一行时与 auto-fill 无差（换行项与上行同宽）。
    // content: 单行 auto-flow column + auto-columns 1fr——宽度由最宽一项决定、各列等宽，不依赖父容器宽度。
    // 尺寸走 inline style 不用任意值类：dev 的 tailwind 生成缓存可能缺新类 → 布局静默塌（栽过两次）。
    <div
      className={cn('grid rounded-nomi bg-nomi-ink-05', density === 'row' ? 'p-0.5 gap-0.5' : 'p-1 gap-1', className)}
      style={fit === 'content' ? CONTENT_STYLE : fit === 'column' ? COLUMN_STYLE : fit === 'pairs' ? PAIRS_STYLE : FILL_STYLE}
      role={isToggle ? 'group' : 'radiogroup'}
      aria-label={ariaLabel}
    >
      {options.map((option) => {
        const on = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            {...(isToggle ? { 'aria-pressed': on } : { role: 'radio', 'aria-checked': on })}
            {...option.dataAttrs}
            aria-label={option.ariaLabel}
            title={option.title}
            disabled={option.disabled}
            onClick={() => { if (!on || allowReselect) onChange(option.value) }}
            // 换行点走 inline style 不用任意值类（与上面尺寸同理：dev 的 tailwind 缓存可能缺新类）。
            // 长模型文件名没有空格可断，不给 anywhere 就会横着溢出格子。
            style={{ minHeight: density === 'row' ? 24 : density === 'compact' ? 28 : 32, ...(fit === 'column' ? { overflowWrap: 'anywhere' } : {}) }}
            className={cn(
              density === 'row' ? 'px-2 py-0.5' : 'px-2 py-1',
              'rounded-nomi-sm border-0 text-caption cursor-pointer min-w-0',
              'inline-flex flex-col items-center justify-center gap-1 font-[inherit]',
              // 一列时每项是一整行：文字左对齐、读不完就换行（居中的长文件名是另一种乱）。
              fit === 'column' && 'flex-row items-center justify-start gap-2 text-left',
              'transition-colors duration-nomi-fast ease-nomi-fast',
              on
                ? 'bg-nomi-paper text-nomi-ink font-semibold shadow-nomi-sm'
                : 'bg-transparent text-nomi-ink-60 hover:text-nomi-ink-80',
              option.disabled && 'text-nomi-ink-30 hover:text-nomi-ink-30 cursor-not-allowed',
              itemClassName,
            )}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}
