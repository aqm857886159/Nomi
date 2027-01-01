import React from 'react'
import { lightThing, unlightThing } from './pointedThings'
import type { Thing } from '../../../../electron/shared/thingLink'

/** 反过来也亮：鼠标停在那张卡、那一段上，句子里指着它的那枚标签跟着亮。记号挂在谁身上就听谁的。 */
export function useLitFromHost(ref: React.RefObject<HTMLElement | null>, thing: Thing | null): void {
  const current = React.useRef(thing)
  React.useEffect(() => { current.current = thing })
  const listening = thing !== null
  React.useEffect(() => {
    const host = ref.current?.parentElement
    if (!host || !listening) return
    const enter = (): void => { if (current.current) lightThing(current.current) }
    const leave = (): void => { if (current.current) unlightThing(current.current) }
    host.addEventListener('pointerenter', enter)
    host.addEventListener('pointerleave', leave)
    return () => { host.removeEventListener('pointerenter', enter); host.removeEventListener('pointerleave', leave); leave() }
  }, [ref, listening])
}
