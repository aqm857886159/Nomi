import React from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'

const DEFAULT_GRID_COLS = 3
const ESTIMATED_ROW_HEIGHT = 121
const COMPACT_ESTIMATED_ROW_HEIGHT = 113

/** 素材库按行虚拟化。文件夹与素材共用列数，滚动容器挂载后再测量可见范围。 */
export function useAssetLibraryGrid(assetCount: number, compact: boolean) {
  // 面板刚打开时 flex 容器可能仍为零高。把稳定的 setter 作为 ref，挂载后触发重算。
  const [scrollEl, setScrollEl] = React.useState<HTMLDivElement | null>(null)
  const gridCols = compact ? 2 : DEFAULT_GRID_COLS
  const estimatedRowHeight = compact ? COMPACT_ESTIMATED_ROW_HEIGHT : ESTIMATED_ROW_HEIGHT
  const rowCount = Math.ceil(assetCount / gridCols)
  const rowVirtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => scrollEl,
    estimateSize: () => estimatedRowHeight,
    overscan: 3,
  })
  return { gridCols, setScrollEl, rowVirtualizer }
}
