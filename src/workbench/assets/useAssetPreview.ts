import React from 'react'
import type { AssetRef } from './assetTypes'

/** 关闭原片后回到打开它的卡片。切过面板或焦点已有去处时不抢。 */
export function useAssetPreview() {
  const [asset, setAsset] = React.useState<AssetRef | null>(null)
  const opener = React.useRef<HTMLElement | null>(null)
  const open = React.useCallback((value: AssetRef, from?: HTMLElement) => {
    opener.current = from ?? null
    setAsset(value)
  }, [])
  const close = React.useCallback(() => setAsset(null), [])
  const closeIfCurrent = React.useCallback((id: string) => {
    setAsset((current) => current?.id === id ? null : current)
  }, [])
  React.useLayoutEffect(() => {
    if (asset) return
    const target = opener.current
    opener.current = null
    if (target?.isConnected && document.activeElement === document.body) target.focus({ preventScroll: true })
  }, [asset])
  return { asset, open, close, closeIfCurrent }
}
