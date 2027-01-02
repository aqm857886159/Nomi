// 规则 duplicate-batch-grid-layout 的测试夹具

declare function layoutImportPositions(
  base: { x: number; y: number },
  cards: readonly unknown[],
): Array<{ x: number; y: number }>

// ruleid: duplicate-batch-grid-layout
export function layoutBrowserAssetDropPositions(base: { x: number; y: number }, count: number) {
  const cols = 4
  // ruleid: duplicate-batch-grid-layout
  return Array.from({ length: count }, (_, index) => ({
    x: Math.round(base.x + (index % cols) * 320),
    y: Math.round(base.y + Math.floor(index / cols) * 260),
  }))
}

export function badShotCutPositions(origin: { x: number; y: number }, count: number, columns: number, cellW: number, cellH: number) {
  // ruleid: duplicate-batch-grid-layout
  return Array.from({ length: count }, (_, index) => ({
    x: Math.round(origin.x + (index % columns) * cellW),
    y: Math.round(origin.y + Math.floor(index / columns) * cellH),
  }))
}

export function goodSharedLayout(base: { x: number; y: number }, cards: readonly unknown[]) {
  // ok: duplicate-batch-grid-layout
  return layoutImportPositions(base, cards)
}
