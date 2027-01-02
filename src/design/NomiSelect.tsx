import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { Combobox, useCombobox } from '@mantine/core'
import { useCallbackRef } from '@mantine/hooks'
import { tabbable } from 'tabbable'
import { IconCheck, IconChevronDown } from '@tabler/icons-react'
import { cn } from '../utils/cn'
import { NOMI_OVERLAY_Z_INDEX } from './overlayLayers'
import { fittedOptionsHeight } from './anchoredPopoverPlacement'
import { NomiIdentityIcon, type NomiIdentityIconSource } from './NomiIdentityIcon'
import { ICON_TIERS } from './iconTiers'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from './tooltip'
import { isImeComposing } from './textEntry'

/**
 * NomiSelect —— 设计系统的「选择面板」组件（27 个文件在用，是本仓选择器的主力）。
 *
 * ⚠️ **不是「全仓统一」**（这句话在 2026-09-07 之前写在这里，而全仓仍有 6 处原生 `<select>`）：
 *   · `generationCanvas/nodes/scene3d/scene3dMoveHub.tsx:166`、
 *     `generationCanvas/components/SelectionPromptSaveController.tsx:215`、
 *     `creation/storyboard/shotRow/StoryboardFrameActions.tsx:126` —— 这 4 处是真该迁的
 *     ；
 *   · `generationCanvas/components/CanvasToolbar.tsx:392` 是**有意的例外**：一个 `opacity-0`
 *     的原生 select 铺在图标上当菜单触发器，形态是「图标钮弹菜单」不是「选择面板」。
 *     它真正该等的是菜单原语（D 档刀 1），不是本组件。
 *
 * 为什么不用原生 <select>：原生下拉点开是 OS 框，字体/圆角/阴影/选中态全不受控、长列表大块留白，
 * 跟设计语言割裂。这里基于 Mantine `Combobox`（官方原语，R5：定位/翻向/键盘/点外关闭都由它处理），
 * 只把「选项渲染」换成 token 化的紧凑行：当前值在触发 pill 上，**对勾在选项最右**。
 *
 * 触发形态统一为一个 pill：`[可选小标签] [当前值] [可选徽标] ▾`。所有调用点丢掉自己的
 * label+原生 select，改用本组件 → 视觉一致、以后只改这一个文件。
 */

export type NomiSelectTone = 'accent' | 'muted' | 'danger'

export type NomiSelectOption = {
  value: string
  label: string
  group?: string
  /** Local model-brand or provider-route mark. Never fetches a remote favicon. */
  icon?: NomiIdentityIconSource
  /** 选项右侧附加文字（如价格、模板/通用），在对勾左边。 */
  trailing?: string
  trailingTone?: NomiSelectTone
  /**
   * 行尾供应商 chip：同名模型折成一行后，「这一行能走哪几家」就靠它表达（第一个=当前生效那家）。
   *
   * 与 `trailing` **互斥**：两者都在的话，同一件事（走哪家）会有两个说法，而且窄下拉里
   * 它们会一起把模型名挤没——2026-09-06 真机实测，三行只剩「[图标] 3 家 (APIMart)(Kie)(RunningHub)」，
   * 模型名一个字都不剩。调用方要 chips 就别给 trailing。
   */
  chips?: Array<{ value: string; label: string; active?: boolean }>
  /**
   * 行左的 Tabler 图标（ReactNode，调用方给：设计系统组件不该知道「文生视频」该用哪个图标）。选中项的图标也画在触发器上。
   * 和 `icon`（模型品牌 / 供应商标）是两件事：那个是身份标，这个是动作 / 种类的示意。
   */
  glyph?: React.ReactNode
  /**
   * 只在触发器收成图标（`triggerIconOnly`）时才画的图标：展开态触发器只有字（与没有图标的选项逐像素相同）。
   * 底栏方式格用它——挤的时候才需要图标替字，宽的时候不多占 18px。
   */
  collapsedGlyph?: React.ReactNode
  /** 触发器上写的字和菜单行名不同时给（「默认模型」这一行选中后，触发器写此刻真会用的那个型号）。 */
  triggerLabel?: string
  /** 名字下面一行小字（如方式菜单「1 张图当开头」「已放 3 张，首尾帧最多 2 张」）。置灰的行名字变淡、小字照常清楚——它在说为什么点不了。 */
  description?: string
  disabled?: boolean
  /** 整行减淡（仍可点）——「能选但眼下不建议」，如近期连败的模型沉底后。 */
  dimmed?: boolean
  more?: boolean
  /** 选项下方画一条细分隔线（如模型菜单顶部「自动 · 实际模型名」与下方平铺模型列表之间）。 */
  dividerAfter?: boolean
  /** 拍板图元素锚点（渲染为 `data-board`）。 */
  boardAnchor?: string
  /** Compact inline rows may carry an independent action. It is outside the listbox, not inside the option. */
  leadingAction?: React.ReactNode
  /** The checked-value slot may carry an independent action without widening the row. */
  renderTrailingAction?: (close: () => void) => React.ReactNode
}

export type NomiSelectProps = {
  value: string
  options: NomiSelectOption[]
  onChange: (value: string) => void
  /** Optional click handler for row-end chips; chip clicks do not select the row itself. */
  onChipChange?: (optionValue: string, chipValue: string) => void
  ariaLabel: string
  /** pill 内左侧小灰标签：比例 / 模式 / 画幅… */
  leadingLabel?: string
  /** 无选中值时触发上的占位（如「选择模型」「自动选模型」）。 */
  placeholder?: string
  /** 触发 pill 上、值右侧的小徽标（如模型芯片的「模板 / 通用」）。 */
  triggerBadge?: { text: string; tone?: NomiSelectTone }
  /** sm = 28px 高（默认，画布参数）；xs = 24px（时间轴/紧凑工具条）。 */
  size?: 'sm' | 'xs'
  /** 长值（模型名）截断上限 px。 */
  triggerMaxWidth?: number
  /**
   * 触发 pill 的**宽度下限**（CSS 长度，如 `calc(8ch + 56px)`）。
   *
   * 为什么需要它：`flex-shrink` 只说了「谁先让位」，没说「让到哪儿为止」。给了优先级不给下限，
   * 最先让位的那枚就会被一路压到 0——2026-09-17 分镜底栏的模型胶囊被压成一颗图标、型号名一个字
   * 不剩，就是这条缺口（§1.5.4「模型是一等决策，不许埋」）。传了它，值区照旧 `truncate`，
   * 但整枚不会再缩到没字。
   */
  triggerMinWidth?: string | number
  disabled?: boolean
  title?: string
  className?: string
  /** Long/model-file enums use a searchable, wrapping list; short selectors keep their compact layout. */
  searchable?: boolean
  /** 搜索框自定义占位文案（如模型下拉「搜模型」）。缺省用 `common.searchOptions`。 */
  searchPlaceholder?: string
  /** 触发器按钮上的拍板图锚点（渲染为 `data-board`）。 */
  boardAnchor?: string
  /** Nested floating panels own their portal so outside-click handling and scrolling stay correct. */
  portalTarget?: React.RefObject<HTMLElement | null>
  /**
   * 下拉朝哪边长。默认 `start`（左对齐触发器，向右长）。
   *
   * `end` 用在**窄列里靠右的触发器**上（2026-09-17，W-05）：下拉宽度是内容驱动的
   * （`width="max-content"`，最宽可到 280/380px），而分镜行所在的列在 1280 视口下只有 ~570px。
   * 左对齐 + 向右长 = 浮层画到右侧 Agent 面板上，盖住那里的卡。floating-ui 的 `shift`
   * 钳的是**视口**边界，不是这一列的边界，所以它不会帮忙。右对齐让它朝列内长。
   */
  dropdownAlign?: 'start' | 'end'
  /** 附带检索或编辑区的菜单，给几部分内容共用的宽度。 */
  dropdownWidth?: number
  /** Compact value menus use adjacent names and descriptions, with content width capped at 320px. */
  inlineRows?: boolean
  /** An independent action next to the search box, outside the scrolling options. */
  renderSearchAction?: (close: () => void) => React.ReactNode
  onDropdownClose?: () => void
  onSearchChange?: () => void
  /** 扫名单时同时标出当前整行，和键盘悬停分开。 */
  highlightSelected?: boolean
  /** 可交互的尾部与选项分开，列表滚动时仍可编辑，关闭后不留下未提交的草稿。 */
  renderFooter?: (close: () => void) => React.ReactNode
  /** 固定在滚动区外的导航入口，点击关闭下拉，不提交选项。 */
  footerAction?: { label: string; trailingIcon?: React.ReactNode; boardAnchor?: string; onSelect: () => void }
  /** 下拉最上面的小标题（如「生成方式」）：不是选项，键盘导航不进它。 */
  heading?: string
  /**
   * 触发器只画选中项的图标、不画字（生成底栏挤的时候方式格让成图标，见 composerBarYield.ts）。
   * 选中项没有图标就照旧画字（不出空触发器）。收起时全名在悬停提示（设计系统 Tooltip）和读屏说明里。
   */
  triggerIconOnly?: boolean
  /**
   * 触发器的字放不下时折行、不截（生成底栏的模型名：名字单独比整条底栏还宽时在格内折行，见 composerBarYield.ts）。
   * 高度改成「至少」28（xs 至少 24），一行时与默认逐像素相同。
   */
  triggerWrap?: boolean
}

const SURFACE_SHADOW = 'var(--workbench-shadow-pop)'
/**
 * 行尾最多摆几个 chip。超出的收成「+N」——不是为了好看，是为了**模型名优先**：
 * chip 是 `shrink-0`，摆多少个就从名字那里扣多少宽，第 4 个之后扣掉的比它带来的信息多。
 * 真要看全哪几家，选中该模型后第二段「供应商」下拉里一家不少。
 */
const MAX_ROW_CHIPS = 3
/** 有 chip 的行更宽：默认 280 是给「名字 + 一个附注」算的，塞下 3 个 chip 后名字会被挤没。 */
const DROPDOWN_MAX_WIDTH = 280
const DROPDOWN_MAX_WIDTH_WITH_CHIPS = 380
/** 带一句说明的行（方式菜单）：说明最长约 30 个汉字 / 60 个字母，340 宽里最多两行、不截断（边界样张 K5）。 */
const DROPDOWN_MAX_WIDTH_WITH_DESCRIPTION = 340
/** 带品牌图的行（模型菜单）：图方块 28 + 一行说明，340 放不下「文生/图生/首尾帧/参考 · 最高 1080p · 最长 30 秒」。 */
const DROPDOWN_MAX_WIDTH_WITH_RICH_ROWS = 400
/**
 * 组件自己的一条规则（不是调用方的开关，2026-11-14 方向检查）：选项不超过这么多行的菜单整个露出、不滚；
 * 超过时仍在菜单内滚动。带图标和说明的操作按实高露整行，模型和普通长列表仍封顶 380 / 240。
 */
export const NOMI_SELECT_WHOLE_ROWS = 8

function toneClass(tone: NomiSelectTone | undefined, kind: 'badge' | 'trailing'): string {
  if (tone === 'accent') return 'bg-nomi-accent-soft text-nomi-accent'
  if (tone === 'danger') return 'text-workbench-danger'
  if (kind === 'badge') return 'bg-nomi-ink-10 text-nomi-ink-60'
  return 'text-nomi-ink-40'
}

/** 触发钮右端下拉小箭头的边长；底栏让位量「方式格收成图标」省多宽时按它算（InlineParameterBar）。 */
export const NOMI_SELECT_CHEVRON_SIZE = 12

// eslint-disable-next-line react-refresh/only-export-components -- 量宽必须复用绘制组件的定义，校准测试防止两者漂移。
export function nomiSelectTriggerText(selected: NomiSelectOption | undefined, value: string, fallback: string): string {
  return selected?.triggerLabel ?? selected?.label ?? (value || fallback)
}

export function NomiSelect({
  value,
  options,
  onChange,
  onChipChange,
  ariaLabel,
  leadingLabel,
  placeholder,
  triggerBadge,
  size = 'sm',
  triggerMaxWidth,
  triggerMinWidth,
  disabled,
  title,
  className,
  searchable = false,
  searchPlaceholder,
  boardAnchor,
  portalTarget,
  dropdownAlign = 'start',
  dropdownWidth,
  inlineRows = false,
  renderSearchAction,
  onDropdownClose,
  onSearchChange,
  highlightSelected,
  renderFooter,
  footerAction,
  heading,
  triggerIconOnly = false,
  triggerWrap = false,
}: NomiSelectProps): JSX.Element {
  const { t } = useTranslation()
  const [more, setMore] = React.useState(false)
  const [chipsOpenRow, setChipsOpenRow] = React.useState<string | null>(null)
  const [search, setSearch] = React.useState('')
  const combobox = useCombobox({
    onDropdownClose: () => {
      combobox.resetSelectedOption()
      setSearch('')
      setMore(false)
      setChipsOpenRow(null)
      onDropdownClose?.()
      if (optionsRef.current) {
        optionsRef.current.scrollTop = 0
        optionsRef.current.style.height = ''
        if (inlineRows) optionsRef.current.style.width = ''
        optionsRef.current.style.maxHeight = ''
      }
    },
  })
  const isOpenRef = React.useRef(false)
  React.useLayoutEffect(() => {
    if (!combobox.dropdownOpened && optionsRef.current) {
      optionsRef.current.style.maxHeight = ''
    }
    // Closing removes the focused search input. Restore only orphaned focus; a clicked field owns its focus.
    // No deferred focusTarget timer: that would steal focus after the user's next click.
    if ((searchable || renderFooter || inlineRows) && isOpenRef.current && !combobox.dropdownOpened && document.activeElement === document.body) {
      combobox.targetRef.current?.focus()
    }
    isOpenRef.current = combobox.dropdownOpened
  }, [combobox.dropdownOpened, combobox.targetRef, searchable, renderFooter, inlineRows])
  const selected = React.useMemo(() => options.find((option) => option.value === value), [options, value])
  const triggerText = nomiSelectTriggerText(selected, value, placeholder || t('common.select'))
  const hasRichRows = React.useMemo(() => options.some((option) => option.icon && option.description), [options])
  const heightClass = triggerWrap ? size === 'xs' ? 'min-h-6 py-1' : 'min-h-7 py-1' : size === 'xs' ? 'h-6' : 'h-7'
  const query = search.trim().toLocaleLowerCase()
  const visibleOptions = React.useMemo(
    () =>
      searchable && query
        ? options.filter((option) => option.label.toLocaleLowerCase().includes(query))
        : options.filter((option) => more || !option.more || option.value === value),
    [options, searchable, query, more, value],
  )
  // 已选行即使标为 more 也一直可见，搜索过滤掉的行也不算折叠。
  const collapsedCount = query ? 0 : options.length - visibleOptions.length
  const hasChips = React.useMemo(() => options.some((option) => (option.chips?.length ?? 0) > 0), [options])
  const optionsRef = React.useRef<HTMLDivElement | null>(null)
  const dropdownRef = React.useRef<HTMLDivElement | null>(null)
  const inlineRowHeight = 38
  // 长操作列表保持每项可选，首屏按整行量。其余长列表仍按原来的 380 / 240 上限滚动，
  // 且无论行数多少都用 size 中间件夹在可视区内，避免 720px 窄窗下下拉顶出视口。
  // keepMounted 在收起态会保持 display:none（scrollHeight === 0），若此时写入 maxHeight=0px 会骗过下次打开时的 flip 测量；
  // 仅在真正打开且选项区已测量到高度时写 maxHeight，关闭时立即清空。
  const showWhole = visibleOptions.length <= NOMI_SELECT_WHOLE_ROWS
  const maxDropdownOptionsHeight = showWhole ? undefined : hasRichRows ? 380 : 240
  const fitActionRows = !showWhole && !hasRichRows && !hasChips && !searchable
    && visibleOptions.some(option => option.glyph)
    && visibleOptions.every(option => option.description && !option.group && !option.dividerAfter && !option.more)
  const rowFit = {
    padding: 8,
    // Floating UI 会沿用首次注册的 size 中间件，切模型后要按当前菜单量整行。
    apply: useCallbackRef(({ availableHeight }: { availableHeight: number }) => {
      const list = optionsRef.current
      if (!list || !isOpenRef.current || list.scrollHeight === 0) return
      const fitted = fittedOptionsHeight(list, availableHeight, fitActionRows ? NOMI_SELECT_WHOLE_ROWS : undefined)
      const height = fitActionRows || maxDropdownOptionsHeight === undefined ? fitted : Math.min(maxDropdownOptionsHeight, fitted)
      list.style.maxHeight = `${height}px`
    }),
  }

  // keepMounted 模式下点开菜单只改 dropdownOpened，选项数据未变时不重跑 200+ 行 JSX 构造与对比。
  const renderedOptionElements = React.useMemo(
    () =>
      visibleOptions.map((option, index) => {
        const isSel = option.value === value
        return (
          <React.Fragment key={option.value}>
            {option.group && option.group !== visibleOptions[index - 1]?.group ? <Combobox.Header>{option.group}</Combobox.Header> : null}
            <Combobox.Option
              value={option.value}
              disabled={option.disabled}
              active={isSel}
              className={isSel && highlightSelected ? 'bg-nomi-ink-05' : undefined}
              data-board={option.boardAnchor}
              aria-selected={inlineRows ? isSel : undefined}
              style={inlineRows && option.leadingAction
                ? { paddingLeft: 38, ...(option.disabled && option.description ? { opacity: 1 } : {}) }
                : option.disabled && option.description ? { opacity: 1 } : undefined}
              title={option.description ? `${option.label} · ${option.description}` : option.label}
            >
              <span className={cn('flex min-w-0 items-center gap-2 w-full', option.dimmed ? 'opacity-45' : '', option.description && !inlineRows ? 'py-1.5' : '')}>
                {option.icon ? <NomiIdentityIcon icon={option.icon} size={option.description ? 'lg' : 'md'} /> : null}
                {option.glyph ? <span className={cn('grid shrink-0 place-items-center self-start pt-px', option.disabled ? 'text-nomi-ink-30' : 'text-nomi-ink-60')} aria-hidden>{option.glyph}</span> : null}
                {inlineRows ? (
                  <span className="flex min-w-0 flex-1 items-center gap-2">
                    <span data-nomi-select-option-label
                      className={cn('min-w-0 truncate text-caption', option.description && 'max-w-[65%] shrink-0', isSel ? 'text-nomi-ink font-semibold' : 'text-nomi-ink-80')}>
                      {option.label}
                    </span>
                    {option.description && <span data-nomi-select-option-description className="min-w-0 truncate text-micro text-nomi-ink-60">{option.description}</span>}
                  </span>
                ) : option.description ? (
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span
                      data-nomi-select-option-label
                      className={cn('min-w-0 truncate text-caption', option.disabled ? 'text-nomi-ink-30' : isSel ? 'text-nomi-ink font-semibold' : 'text-nomi-ink-80')}
                    >
                      {option.label}
                    </span>
                    <span data-nomi-select-option-description className={cn('min-w-0 text-micro leading-tight text-nomi-ink-60', (option.icon || hasRichRows) ? 'truncate' : 'whitespace-normal')}>{option.description}</span>
                  </span>
                ) : (
                  <span
                    data-nomi-select-option-label
                    className={cn('min-w-0 flex-1 text-caption', searchable ? 'whitespace-normal break-all py-1' : 'truncate', isSel ? 'text-nomi-ink font-semibold' : 'text-nomi-ink-80')}
                  >
                    {option.label}
                  </span>
                )}
                {option.trailing ? (
                  <span
                    title={option.trailing}
                    className={cn('shrink-0 max-w-[96px] truncate text-micro leading-none px-1.5 py-[1px] rounded-pill', toneClass(option.trailingTone, 'trailing'))}
                  >
                    {option.trailing}
                  </span>
                ) : null}
                {option.chips?.length ? (
                  <span className={cn('flex shrink-0 items-center gap-1', chipsOpenRow === option.value && 'max-w-[180px] flex-wrap justify-end')}>
                    {option.chips.slice(0, chipsOpenRow === option.value ? undefined : MAX_ROW_CHIPS).map((chip) => (
                      <button
                        key={chip.value}
                        type="button"
                        title={chip.label}
                        aria-label={chip.label}
                        aria-pressed={chip.active}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={(event) => {
                          event.preventDefault()
                          event.stopPropagation()
                          onChipChange?.(option.value, chip.value)
                        }}
                        className={cn(
                          'max-w-[76px] truncate rounded-pill border px-1.5 py-[1px] text-micro leading-none transition-colors',
                          chip.active ? 'border-transparent bg-nomi-accent-soft text-nomi-ink' : 'border-nomi-line text-nomi-ink-40 hover:border-nomi-ink-30 hover:text-nomi-accent',
                          'cursor-pointer',
                        )}
                      >
                        {chip.label}
                      </button>
                    ))}
                    {option.chips.length > MAX_ROW_CHIPS && chipsOpenRow !== option.value ? (
                      <button
                        type="button"
                        title={option.chips.slice(MAX_ROW_CHIPS).map((chip) => chip.label).join(' · ')}
                        className="cursor-pointer rounded-pill px-1 py-[1px] text-micro leading-none text-nomi-ink-40 hover:text-nomi-accent"
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={(event) => {
                          event.preventDefault()
                          event.stopPropagation()
                          setChipsOpenRow(option.value)
                        }}
                      >
                        {t('common.plusMore', { count: option.chips.length - MAX_ROW_CHIPS })}
                      </button>
                    ) : null}
                  </span>
                ) : null}
                <span className={cn('shrink-0 w-3.5 grid place-items-center', isSel && !(inlineRows && option.renderTrailingAction) ? '' : 'invisible')} aria-hidden>
                  <IconCheck size={14} stroke={1.6} className="text-nomi-accent" aria-hidden />
                </span>
              </span>
            </Combobox.Option>
            {option.dividerAfter && index < visibleOptions.length - 1 ? <div className="mx-2 my-1 h-px bg-nomi-line-soft" aria-hidden="true" /> : null}
          </React.Fragment>
        )
      }),
    [visibleOptions, value, hasRichRows, highlightSelected, searchable, onChipChange, t, chipsOpenRow, inlineRows],
  )

  // 只画图标：选中项真有图标才收（没有就照旧画字，不出空触发器）。只剩图标时连下拉小箭头一起收（和提示词工具那排纯图标钮同一个样子，
  // 全名在悬停 / 读屏里），这是底栏让位时模型名要的最后一点地方（composerBarYield ②）。
  const iconOnly = triggerIconOnly && Boolean(selected?.icon || selected?.glyph || selected?.collapsedGlyph)
  const triggerButton = (
    <button
      type="button"
      aria-label={ariaLabel}
      data-board={boardAnchor}
      title={iconOnly ? undefined : title ?? selected?.label ?? (value || undefined)}
      {...(iconOnly ? { 'aria-description': selected?.label } : {})}
      disabled={disabled}
      onClick={() => combobox.toggleDropdown()}
      onKeyDown={(event) => {
        // Combobox closes the menu on Escape. Do not also dismiss its parent.
        if (event.key === 'Escape' && combobox.dropdownOpened) event.stopPropagation()
        // Portal actions are outside the trigger's DOM order. Tab reaches the first one directly.
        if (inlineRows && !searchable && event.key === 'Tab' && !event.shiftKey && combobox.dropdownOpened) {
          const next = dropdownRef.current ? tabbable(dropdownRef.current)[0] : undefined
          if (next) {
            event.preventDefault()
            next.focus()
          }
        }
      }}
      className={cn(
        'inline-flex min-w-0 items-center gap-1 pl-2.5 pr-2 rounded-pill border border-nomi-line bg-nomi-paper',
        'cursor-pointer disabled:cursor-not-allowed disabled:opacity-50',
        'focus:outline-none focus-visible:border-nomi-ink-40 hover:border-nomi-ink-20',
        heightClass,
        className,
      )}
      style={triggerMinWidth === undefined ? undefined : { minWidth: triggerMinWidth }}
    >
      {leadingLabel ? (
        <span className="shrink-0 text-micro leading-none text-nomi-ink-40">{leadingLabel}</span>
      ) : null}
      {selected?.icon ? <NomiIdentityIcon icon={selected.icon} /> : null}
      {selected?.glyph || (iconOnly && selected?.collapsedGlyph) ? <span className="grid shrink-0 place-items-center text-nomi-ink-60" aria-hidden>{selected.glyph ?? selected.collapsedGlyph}</span> : null}
      {iconOnly ? null : (
        <span
          data-nomi-select-text=""
          className={cn('min-w-0 text-caption', selected?.disabled ? 'text-nomi-ink-30' : 'text-nomi-ink-80', triggerWrap ? 'whitespace-normal text-left [overflow-wrap:anywhere]' : 'truncate')}
          style={triggerMaxWidth ? { maxWidth: triggerMaxWidth } : undefined}
        >
          {triggerText}
        </span>
      )}
      {triggerBadge ? (
        <span className={cn('shrink-0 text-micro leading-none px-1.5 py-[1px] rounded-pill', toneClass(triggerBadge.tone, 'badge'))}>
          {triggerBadge.text}
        </span>
      ) : null}
      {iconOnly ? null : <IconChevronDown size={NOMI_SELECT_CHEVRON_SIZE} stroke={1.6} className="shrink-0 text-nomi-ink-40 pointer-events-none" aria-hidden />}
    </button>
  )

  const searchInput = (
    <Combobox.Search
      // Focus after the visible search input mounts, including nested-portal reparenting.
      autoFocus
      onKeyDown={(event) => { if (event.key === 'Escape') event.stopPropagation() }}
      value={search}
      onChange={(event) => {
        // 筛到最后一人时若名单缩短，浮层会立刻翻到按钮另一侧，搜索框跟着跳走。
        // 只保留原先确实可滚动的高度。可视区变小时仍由 size 中间件限制 maxHeight。
        const list = optionsRef.current
        const next = event.currentTarget.value
        if (list && !next.trim()) {
          list.style.height = ''
          if (inlineRows) list.style.width = ''
        } else if (list && !query) {
          if (list.scrollHeight > list.clientHeight) list.style.height = `${list.clientHeight}px`
          if (inlineRows) list.style.width = `${list.getBoundingClientRect().width}px`
        }
        onSearchChange?.()
        setSearch(next)
        combobox.updateSelectedOptionIndex()
      }}
      aria-label={searchPlaceholder || t('common.searchOptions')}
      placeholder={searchPlaceholder || t('common.searchOptions')}
      className={inlineRows ? 'min-w-0 flex-1' : undefined}
      classNames={{ input: 'text-caption bg-nomi-paper text-nomi-ink border-nomi-line' }}
    />
  )

  const listClass = cn('nowheel nodrag overflow-auto', showWhole ? undefined : hasRichRows ? 'max-h-[380px]' : 'max-h-[240px]')
  const optionContent = (
    <>
    {visibleOptions.length === 0 && (options.length > 0 || !renderFooter) ? <Combobox.Empty>{t('common.noMatchingOptions')}</Combobox.Empty> : null}
    {renderedOptionElements}
    {collapsedCount > 0 ? (
      <button
        type="button"
        data-nomi-select-expand
        onClick={() => { setMore(true); combobox.resetSelectedOption() }}
        className="mt-0.5 flex w-full items-center gap-1.5 border-t border-nomi-line-soft px-2 py-1.5 text-left text-caption text-nomi-ink-60 hover:bg-nomi-ink-05 hover:text-nomi-ink"
      >
        <IconChevronDown size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden />
        {t('generationCommon.parameters.expandMoreModels', { count: collapsedCount })}
      </button>
    ) : null}
    </>
  )

  const combo = (
    <Combobox
      store={combobox}
      // Mantine 在捕获阶段收起、不认组字，里面的输入框还没见到这个 Esc 就被挪走焦点交了值。
      // 行内控件的下拉由下面冒泡阶段那一处收：输入框先处理（作罢 / 留给输入法）。
      // Combobox 把它原样交给 Popover，但 ComboboxProps 的类型没声明这一项，用展开传。
      {...{ closeOnEscape: !inlineRows }}
      withinPortal
      keepMounted={!searchable}
      portalProps={{ target: portalTarget?.current ?? undefined }}
      // 宽度内容驱动：默认 Mantine 把下拉宽锁成触发 pill 的宽（如「比例」pill 仅 ~67px），
      // 选项标签（auto/1:1/16:9…）被 truncate 成空 → 看着「点开是空白」。改 max-content 后
      // 下拉跟着最长选项自然撑开；超长模型名由 maxWidth + 选项内 truncate 兜底，不会撑成怪物。
      width={dropdownWidth ?? 'max-content'}
      position={dropdownAlign === 'end' ? 'bottom-end' : 'bottom-start'}
      offset={6}
      zIndex={NOMI_OVERLAY_Z_INDEX.popover}
      middlewares={{ flip: true, shift: true, size: rowFit }}
      onOptionSubmit={(val) => {
        onChange(val)
        combobox.closeDropdown()
      }}
      styles={{
        dropdown: {
          padding: 4,
          maxWidth: inlineRows ? 'min(320px, calc(100vw - 16px))' : hasRichRows ? DROPDOWN_MAX_WIDTH_WITH_RICH_ROWS : hasChips ? DROPDOWN_MAX_WIDTH_WITH_CHIPS : options.some((option) => option.description) ? DROPDOWN_MAX_WIDTH_WITH_DESCRIPTION : DROPDOWN_MAX_WIDTH,
          border: '1px solid var(--nomi-line)',
          borderRadius: 'var(--nomi-radius-lg)',
          background: 'var(--nomi-paper)',
          boxShadow: SURFACE_SHADOW,
        },
        option: {
          padding: '0 8px 0 9px',
          minHeight: inlineRows ? inlineRowHeight : 30,
          height: inlineRows ? inlineRowHeight : undefined,
          borderRadius: 'var(--nomi-radius-sm)',
          // Mantine Option 是普通块级：minHeight 30 下内容顶在上沿（label/附注/对勾不垂直居中）。
          // 自己 flex 居中；水平布局仍由内层 span 管。
          display: 'flex',
          alignItems: 'center',
        },
      }}
    >
      <Combobox.Target withExpandedAttribute>
        {iconOnly ? <TooltipTrigger asChild>{triggerButton}</TooltipTrigger> : triggerButton}
      </Combobox.Target>

      <Combobox.Dropdown ref={dropdownRef} data-nomi-select-dropdown className="nokey" onKeyDown={inlineRows ? event => {
        if (event.key === 'Escape' && !isImeComposing(event)) {
          event.stopPropagation()
          combobox.closeDropdown()
          combobox.focusTarget()
        }
      } : undefined}>
        {heading ? <div data-nomi-select-heading className="px-2 pb-1 pt-1.5 text-micro leading-none text-nomi-ink-40">{heading}</div> : null}
        {searchable && (inlineRows ? <div className="flex min-w-0 items-center gap-1">{searchInput}{renderSearchAction?.(() => combobox.closeDropdown())}</div> : searchInput)}
        {/* nowheel/nodrag：React Flow 的默认 no-wheel/no-drag class 名（v12 未改名就是它俩）。
            通用组件不知道自己会不会被挂进画布节点内部（如生成画布的行内参数面板把
            portalTarget 指回节点自身 DOM，而不是 document.body）——挂了就必须挡住滚轮被画布
            当缩放吃掉；没挂进画布时这两个 class 谁也不认，纯粹无操作。 */}
        {/* 带图 + 说明的行（模型菜单）每行 46px：240 只放得下 5 行，翻一屏才见管理入口——放到 8 行高；尾行钉在滚动区外、永远看得见。 */}
        {inlineRows ? (
          <div ref={optionsRef} data-nomi-select-whole={showWhole ? '' : undefined} data-nomi-select-inline-rows
            className={cn('relative max-w-full', listClass)}>
            <Combobox.Options>{optionContent}</Combobox.Options>
            {/* Keep independent controls outside the listbox. Fixed compact row height also keeps each action aligned when searching. */}
            {visibleOptions.map((option, index) => (
              <React.Fragment key={option.value}>
                {option.leadingAction && <div className="absolute left-1 grid place-items-center"
                  style={{ top: index * inlineRowHeight, height: inlineRowHeight }}>
                  {option.leadingAction}
                </div>}
                {option.renderTrailingAction && <div className="absolute right-0 grid place-items-center"
                  style={{ top: index * inlineRowHeight, height: inlineRowHeight }}>
                  {option.renderTrailingAction(() => combobox.closeDropdown())}
                </div>}
              </React.Fragment>
            ))}
          </div>
        ) : (
          <Combobox.Options ref={optionsRef} data-nomi-select-whole={showWhole ? '' : undefined} className={listClass}>
            {optionContent}
          </Combobox.Options>
        )}
        {footerAction ? (
          <button
            type="button"
            data-board={footerAction.boardAnchor}
            onClick={() => { combobox.closeDropdown(); footerAction.onSelect() }}
            className="mt-0.5 flex w-full items-center gap-1.5 border-t border-nomi-line px-2 py-1.5 text-left text-caption font-medium text-nomi-ink-80 hover:bg-nomi-ink-05 hover:text-nomi-ink"
          >
            <span className="flex-1">{footerAction.label}</span>
            {footerAction.trailingIcon}
          </button>
        ) : null}
        {combobox.dropdownOpened && renderFooter?.(() => combobox.closeDropdown())}
      </Combobox.Dropdown>
    </Combobox>
  )
  // 收成图标时外面包设计系统的提示（自带 Provider：底栏外面不一定有全局那层，缺了 Radix 直接抛错）。不收时就是 combo 本身。
  // 提示内容放在 Combobox 外面：Combobox 的孩子不多一格，不收时连自动生成的 id 都和以前一样。
  return iconOnly ? (
    <TooltipProvider delayDuration={120}>
      <Tooltip delayDuration={120}>
        {combo}
        <TooltipContent side="top">{selected?.label ?? ''}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  ) : combo
}
