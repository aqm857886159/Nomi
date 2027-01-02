/**
 * [INPUT]: @floating-ui/react、页格可见性、模态输入层与设计系统层级
 * [OUTPUT]: Popover、PopoverItem
 * [POS]: 导演台锚定浮层。Portal 脱离分栏裁切，FloatingTree 让嵌套菜单逐层关闭。
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import { flip, FloatingNode, FloatingPortal, FloatingTree, offset, shift, size, useDismiss, useFloating, useFloatingNodeId, useFloatingParentNodeId, useInteractions } from '@floating-ui/react'
import React, { type JSX } from 'react'
import { trackAnchoredPopover } from '../../../../../design/AnchoredPopover'
import { modalInputLayerCovers, useModalInputLayerCovers } from '../../../../../design/modalInputLayer'
import { NOMI_OVERLAY_Z_INDEX } from '../../../../../design/overlayLayers'
import { cn } from '../../../../../utils/cn'
import { useGenerationPageLayerState } from '../../../../generation/pageLayerContext'
import { historyShortcut } from '../../../../shortcutSurface'
import { isTextEntryTarget } from '../../../../../design/textEntry'

export type PopoverProps = {
  open: boolean
  onClose: () => void
  trigger: React.ReactNode
  children: React.ReactNode
  side?: 'top' | 'bottom' | 'right'
  align?: 'start' | 'center' | 'end'
  className?: string
  panelClassName?: string
  /** 开着时导演台快捷键照常（撤销 / 删除 / 工具键）：给会开很久的工作面用（「▤ ▾」大纲），一次性小菜单不传 */
  passEditorHotkeys?: boolean
}

export function Popover(props: PopoverProps): JSX.Element {
  const panel = <PopoverNode {...props} />
  return useFloatingParentNodeId() === null ? <FloatingTree>{panel}</FloatingTree> : panel
}

function PopoverNode({ open, onClose, trigger, children, side = 'top', align = 'center', className, panelClassName, passEditorHotkeys = false }: PopoverProps): JSX.Element {
  const nodeId = useFloatingNodeId()
  const { host, active: pageLayerActive } = useGenerationPageLayerState()
  const covered = useModalInputLayerCovers(host)
  const { refs, floatingStyles, context } = useFloating({
    nodeId,
    open: open && pageLayerActive,
    onOpenChange(nextOpen, event, reason) {
      if (nextOpen || (refs.domReference.current && modalInputLayerCovers(refs.domReference.current))) return
      // 大纲搜索框用 Esc 清空搜索，重命名框用它取消编辑。
      if (reason === 'escape-key' && event?.target instanceof Node && refs.floating.current?.contains(event.target) && isTextEntryTarget(event.target)) return
      if (reason === 'escape-key') event?.preventDefault()
      onClose()
    },
    placement: align === 'center' ? side : `${side}-${align}`,
    strategy: 'fixed',
    whileElementsMounted: trackAnchoredPopover,
    middleware: [
      offset(8), flip(), shift({ padding: 8 }),
      size({ apply: ({ elements, availableHeight }) => { elements.floating.style.maxHeight = `min(60vh, 420px, ${Math.max(0, availableHeight)}px)` } }),
    ],
  })
  const dismiss = useDismiss(context, {
    enabled: open && pageLayerActive && !covered,
    outsidePress: () => !(refs.domReference.current && modalInputLayerCovers(refs.domReference.current)), outsidePressEvent: 'pointerdown',
    capture: { outsidePress: true }, escapeKey: true, bubbles: { escapeKey: false, outsidePress: false },
  })
  const { getReferenceProps, getFloatingProps } = useInteractions([dismiss])

  return (
    <FloatingNode id={nodeId}>
      <div ref={refs.setReference} className={cn('relative inline-flex', className)} {...getReferenceProps()}>
        {trigger}
      </div>
      {context.open && (
        <FloatingPortal>
          <div
            ref={refs.setFloating}
            role="dialog"
            data-nomi-escape-layer="director-popover"
            data-nomi-hotkeys={passEditorHotkeys ? 'pass' : undefined}
            className={cn(
              'fixed min-w-[180px] overflow-y-auto rounded-nomi-lg border border-nomi-line bg-nomi-paper p-2 text-body-sm text-nomi-ink shadow-nomi-lg',
              panelClassName,
            )}
            style={{ ...floatingStyles, zIndex: NOMI_OVERLAY_Z_INDEX.popover }}
            {...getFloatingProps({
              onPointerDown: (event) => event.stopPropagation(),
              onKeyDown: (event) => { if (!covered && (!passEditorHotkeys || !historyShortcut(event.nativeEvent))) event.stopPropagation() },
              onWheel: (event) => event.stopPropagation(),
            })}
          >
            {children}
          </div>
        </FloatingPortal>
      )}
    </FloatingNode>
  )
}

export function PopoverItem({ children, onClick, disabled, active, title }: { children: React.ReactNode; onClick: () => void; disabled?: boolean; active?: boolean; title?: string }): JSX.Element {
  return (
    <button
      type="button"
      className={cn(
        'flex w-full items-center gap-2 rounded-nomi-sm px-2 py-1.5 text-left text-body-sm text-nomi-ink hover:bg-workbench-hover disabled:cursor-not-allowed disabled:opacity-50',
        active ? 'bg-nomi-accent-soft text-nomi-ink' : '',
      )}
      onClick={onClick}
      disabled={disabled}
      title={title}
    >
      {children}
    </button>
  )
}
