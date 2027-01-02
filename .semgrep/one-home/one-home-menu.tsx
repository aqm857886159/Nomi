// one-home-menu 规则测试夹具
import React from 'react'
// ruleid: one-home-raw-floating-ui
import { useFloating } from '@floating-ui/react'

declare function getGenerationNodeFootprintSize(kind: string): { width: number; height: number }
declare function MyMenu(props: { anchorRect?: DOMRect; align?: string }): React.JSX.Element

export function BadMenuCases({ rect, node }: { rect: DOMRect; node: { size?: { width?: number } } }) {
  // ruleid: one-home-window-size-placement
  const maxW = window.innerWidth - 20
  // ok: one-home-window-size-placement
  const ratio = window.innerWidth / window.innerHeight
  const handlePointerDown = () => {}
  // ruleid: one-home-own-outside-dismiss
  document.addEventListener('pointerdown', handlePointerDown)
  // ok: one-home-own-outside-dismiss
  document.addEventListener('pointerdown', () => {})
  // ruleid: one-home-card-size-guess
  const w = node.size?.width ?? 320
  // ok: one-home-card-size-guess
  const small = node.size?.width ?? 20
  // ruleid: one-home-card-size-old-ruler
  const fp = getGenerationNodeFootprintSize('image')
  // ruleid: one-home-own-dropdown
  const dropCls = 'absolute top-[calc(100%+6px)] z-[40] rounded-nomi border'
  // ruleid: one-home-own-menu
  const badMenu = <div role="menu" />
  // ok: one-home-own-menu
  const okDialog = <div role="dialog" />
  // ruleid: one-home-fixed-float
  const badFloat = <div className="fixed z-[50] bg-black" />
  // ok: one-home-fixed-float
  const okFloat = <div className="relative z-[50]" />
  // ruleid: one-home-menu-anchor-rect
  const badAnchor = <MyMenu anchorRect={rect} />
  // ok: one-home-menu-anchor-rect
  const okAnchor = <MyMenu anchorRect={rect} align="start" />
  return (
    <div>
      {badMenu}{okDialog}{badFloat}{okFloat}{badAnchor}{okAnchor}
      {maxW + ratio + w + small + fp.width + dropCls.length + Number(Boolean(useFloating)) + layoutColumns(1) + otherHelper(1)}
    </div>
  )
}

// ruleid: one-home-own-card-layout
function layoutColumns(n: number) { return n }
// ok: one-home-own-card-layout
function otherHelper(n: number) { return n }
