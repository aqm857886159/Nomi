import React from 'react'

/**
 * 光标在这一块里就开着，离开就收。要是点了别处才离开的，等这一下点完再收：
 * 按下的一瞬间就收，上面的按钮会跟着往下挪，松手时点到的已经不是刚才那颗，等于没点。
 */
export function useOpenWhileFocused(box: React.RefObject<HTMLElement | null>, enabled: boolean): boolean {
  const [open, setOpen] = React.useState(false)
  React.useEffect(() => {
    const node = box.current
    if (!node || !enabled) return
    let pressing = false
    // 都等到这一轮事件走完再看：换焦点时先离开、后进来，点一下也是松手以后才算点到。
    const settle = (): void => { window.setTimeout(() => { if (!pressing) setOpen(node.contains(document.activeElement)) }) }
    const press = (): void => { pressing = true }
    const release = (): void => { pressing = false; settle() }
    settle()
    node.addEventListener('focusin', settle)
    node.addEventListener('focusout', settle)
    window.addEventListener('pointerdown', press, true)
    window.addEventListener('pointerup', release, true)
    window.addEventListener('pointercancel', release, true)
    return () => {
      node.removeEventListener('focusin', settle)
      node.removeEventListener('focusout', settle)
      window.removeEventListener('pointerdown', press, true)
      window.removeEventListener('pointerup', release, true)
      window.removeEventListener('pointercancel', release, true)
    }
  }, [box, enabled])
  return open
}
