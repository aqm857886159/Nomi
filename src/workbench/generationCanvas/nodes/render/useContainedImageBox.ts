import React from 'react'
import type { PixelSize } from '../../../../../electron/shared/imageRegion'
import { containedImageBox, type DisplayBox } from './cropGridGeometry'

/** 图在这个容器里真正占的那一块（去掉两边留白），容器变大小跟着量。裁剪、改一块、指一处的框都按它摆。 */
export function useContainedImageBox(ref: React.RefObject<HTMLElement | null>, natural: PixelSize | null): DisplayBox | null {
  const [stage, setStage] = React.useState<DisplayBox | null>(null)
  const width = natural?.width
  const height = natural?.height
  React.useLayoutEffect(() => {
    const outer = ref.current
    if (!outer) return
    const measure = () => setStage(containedImageBox(
      { width: outer.clientWidth, height: outer.clientHeight },
      width && height ? { width, height } : null,
    ))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(outer)
    return () => observer.disconnect()
  }, [ref, width, height])
  return stage
}
