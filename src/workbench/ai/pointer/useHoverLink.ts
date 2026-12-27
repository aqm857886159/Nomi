import React from 'react'
import { useNodeExternalHighlightStore } from '../../generationCanvas/store/nodeExternalHighlightStore'

/** 悬停 / 聚焦时把画布上那个节点点亮；离开、失焦、卸载只清自己点亮的那一下（同一节点被两个指向元素指着时不互相清）。 */
export function useHoverLink(nodeId: string, enabled: boolean): { hot: boolean; on: () => void; off: () => void } {
  const owner = React.useId()
  const [hot, setHot] = React.useState(false)
  const on = React.useCallback(() => {
    setHot(true)
    if (enabled) useNodeExternalHighlightStore.getState().claimHover(nodeId, owner)
  }, [enabled, nodeId, owner])
  const off = React.useCallback(() => {
    setHot(false)
    useNodeExternalHighlightStore.getState().releaseHover(owner)
  }, [owner])
  React.useEffect(() => () => useNodeExternalHighlightStore.getState().releaseHover(owner), [owner])
  return { hot, on, off }
}
