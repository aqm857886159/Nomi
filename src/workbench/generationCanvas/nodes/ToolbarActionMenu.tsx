import { useNodePromptFocusRequest } from './nodePromptFocus'
import { canvasDocumentInput } from '../../shortcutSurface'
import React, { type JSX } from 'react'
import { IconChevronDown } from '@tabler/icons-react'
import { AnchoredPopover } from '../../../design'
import type { AnchoredPopoverProps } from '../../../design/AnchoredPopover'
import { WorkbenchMenu, type WorkbenchMenuAnchorRect, type WorkbenchMenuNode } from '../../../design/menu'
import { cn } from '../../../utils/cn'
import { useNodeStageHost } from './nodeStageHostContext'
import { toolbarButtonClass } from './toolbarButtonClass'

/**
 * 节点浮条上**每一个带 ▾ 的按钮**的唯一实现：触发钮长什么样、点开的东西放在哪、怎么开合，都只在这里
 * （2026-10-06 收口；结构测试 `ToolbarActionMenu.structure.test.ts` 拦别处再写一份）。
 *
 * 单个触发钮打开一列动作（WorkbenchMenu）。富内容由调用方单独使用 ToolbarActionPanel。
 * 画布浮条优先向上开，列表大详情优先向下开。
 *
 * ## 不变量：点开的东西不压自己的触发钮，也不压它所在的那一排
 *
 * 2026-10-06 用户截图：节点靠画布上沿，「改图 ▾」的菜单翻下来压住了浮条那一排、盖住「宫格」。
 * 直接原因是旧版把菜单贴在「触发钮上沿往上 6px」那个**点**上：头顶放不下时 Radix 翻到下面，
 * 翻的是一个 0×0 的点，菜单上沿于是落在按钮上方，整块压回浮条。
 * 菜单锚点横向覆盖触发钮，纵向覆盖整条浮条（折两行时两行都算）。
 * 设计实验室的弹层几何普查（`tests/ux/design-lab/popupGeometry.mjs`）检查这一条。
 *
 * ## 开合
 *
 *   · 触发钮自己点开 / 点关。Radix 在触发钮按下那一刻会先判「点在菜单外」把它关掉，
 *     紧接着的 click 又会把它打开——所以按下时记一笔「刚才是开着的」，那一下 click 不再翻转。
 *   · 浮条外壳 `onPointerDown` 会 stopPropagation（防画布平移），Radix 挂在 document 上的
 *     「点外面」收不到浮条上别的按钮——捕获阶段自己听一次。
 */

export type ToolbarActionMenuProps = {
  items: readonly WorkbenchMenuNode[]
  /** 走查锚点与互斥用的名字（同一条浮条里唯一），落在触发钮的 `data-toolbar-action-menu` 上。 */
  id: string
  refineNodeId?: string
  icon: React.ReactNode
  label: string
  /** 点开的东西的无障碍名（比触发钮的字长一点，说清这一组是干什么的）。 */
  menuLabel: string
  disabled?: boolean
  /** 隐藏尾部 ▾ 箭头（如「⋯ 更多」自带图标即可识别为菜单触发）。 */
  hideChevron?: boolean
  /** 拍板图锚点（落在触发钮的 `data-board` 上）。 */
  dataBoard?: string
}

/** 菜单与锚点之间的缝。 */
const GAP = 6

/** 不许盖住的那块：横向覆盖触发钮，纵向覆盖它所在的整条浮条。 */
function toolbarMenuAnchorRect(zone: HTMLElement): DOMRect {
  const own = zone.getBoundingClientRect()
  const row = zone.closest('[data-node-floating-toolbar]')?.getBoundingClientRect()
  if (!row) return own
  const top = Math.min(own.top, row.top)
  const bottom = Math.max(own.bottom, row.bottom)
  return new DOMRect(own.left, top, own.width, bottom - top)
}

const toMenuRect = (rect: DOMRect): WorkbenchMenuAnchorRect => ({ left: rect.left, top: rect.top, width: rect.width, height: rect.height })

export function ToolbarActionPanel(props: AnchoredPopoverProps): JSX.Element {
  return <AnchoredPopover {...props} />
}

export function ToolbarActionMenu(props: ToolbarActionMenuProps): JSX.Element {
  const { id, icon, label, menuLabel, disabled, hideChevron = false, dataBoard, items } = props
  const side = useNodeStageHost() === 'list-detail' ? 'bottom' : 'top'
  const [open, setOpen] = React.useState(false)
  const [anchorRect, setAnchorRect] = React.useState<WorkbenchMenuAnchorRect>({ left: 0, top: 0, width: 0, height: 0 })
  const triggerRef = React.useRef<HTMLButtonElement>(null)
  const wasOpenAtPointerDown = React.useRef(false)
  const contentTestId = `toolbar-action-menu-${id}`

  React.useEffect(() => {
    if (!open) return undefined
    const onDown = (event: PointerEvent): void => {
      const target = event.target as Node | null
      if (!target) return
      if (triggerRef.current?.contains(target)) return
      if (document.querySelector(`[data-testid="${contentTestId}"]`)?.contains(target)) return
      setOpen(false)
    }
    canvasDocumentInput.addEventListener('pointerdown', onDown, true)
    return () => canvasDocumentInput.removeEventListener('pointerdown', onDown, true)
  }, [contentTestId, open])

  const toggle = (): void => {
    if (wasOpenAtPointerDown.current) {
      wasOpenAtPointerDown.current = false
      setOpen(false)
      return
    }
    const element = triggerRef.current
    if (element) setAnchorRect(toMenuRect(toolbarMenuAnchorRect(element)))
    setOpen(true)
  }

  useNodePromptFocusRequest(props.refineNodeId ?? '', props.refineNodeId && !disabled && side === 'top' ? () => {
    if (!triggerRef.current) return false
    toggle()
    return true
  } : null, 'refine')

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={cn(
          toolbarButtonClass(false),
          'gap-1 px-2.5',
          open && 'bg-nomi-ink-05 text-nomi-ink',
        )}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        disabled={disabled}
        onClick={toggle}
        onPointerDown={() => { wasOpenAtPointerDown.current = open }}
        data-toolbar-action-menu={id}
        data-board={dataBoard}
      >
        {icon}
        <span>{label}</span>
        {hideChevron ? null : <IconChevronDown size={13} stroke={1.6} aria-hidden />}
      </button>
      <WorkbenchMenu
        open={open}
        onOpenChange={(next) => { if (!next) setOpen(false) }}
        anchorRect={anchorRect}
        gap={GAP}
        side={side}
        items={items}
        ariaLabel={menuLabel}
        onPointerDown={(event) => event.stopPropagation()}
        data-testid={contentTestId}
      />
    </>
  )
}
