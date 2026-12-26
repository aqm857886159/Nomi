// Selection-overlay grab geometry and canvas scale diagnostic summaries.
// Pure helpers shared between tests/perf/canvas-scale-bench.mjs and its unit tests
// so selection-overlay drag (e.g. I600 thin strips / I200 full-select) stays deterministic
// and never enters React Flow's auto-pan edge band.

export const DEFAULT_DRAG_RADIUS_PX = 90
export const MIN_DRAG_RADIUS_PX = 24
export const SELECTION_OVERLAY_SELECTOR = '.react-flow__nodesselection-rect'

const COARSE_RATIOS = Object.freeze([0.5, 0.3, 0.7, 0.15, 0.85])
const NODE_RATIOS = Object.freeze([
  [0.5, 0.5],
  [0.5, 0.25],
  [0.25, 0.5],
  [0.75, 0.5],
  [0.5, 0.75],
])

const round1 = (value) => (Number.isFinite(value) ? Math.round(value * 10) / 10 : null)

/**
 * Intersect visible free canvas area (`readCanvasFreeArea`) with React Flow's
 * auto-pan safe area (`autoPanSafeArea`). Any pointer coordinate inside the
 * returned box stays visible and outside React Flow's 40px auto-pan strip.
 */
export function computeCalmFreeBox(free, calm) {
  const left = Math.max(free.left, calm.x)
  const right = Math.min(free.right, calm.x + calm.width)
  const top = Math.max(free.top, calm.y)
  const bottom = Math.min(free.bottom, calm.y + calm.height)
  if (!(right > left && bottom > top)) {
    throw new Error(`画布安全交互区为空：空地 ${JSON.stringify(free)}，自动平移安全区 ${JSON.stringify(calm)}`)
  }
  return { left, top, right, bottom }
}

/**
 * Compute grab origin bounds for a fixed arcDrag radius.
 * arcDrag sweeps x in [origin.x - r, origin.x + r] and y in [origin.y, origin.y + r].
 */
export function computeSafeGrabArea(free, calm, radius = DEFAULT_DRAG_RADIUS_PX) {
  const box = computeCalmFreeBox(free, calm)
  const area = {
    minX: box.left + radius,
    maxX: box.right - radius,
    minY: box.top,
    maxY: box.bottom - radius,
    radius,
  }
  if (!(area.maxX > area.minX && area.maxY > area.minY)) {
    throw new Error(`抓手可用区为空：空地 ${JSON.stringify(free)}，自动平移安全区 ${JSON.stringify(calm)}`)
  }
  return area
}

/**
 * Maximum arcDrag radius that keeps the full circular arc strictly inside `calmFree`.
 * Returns 0 when the origin lies outside `calmFree`.
 */
export function computeSafeDragRadius(point, calmFree, maxRadius = DEFAULT_DRAG_RADIUS_PX) {
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return 0
  if (point.y < calmFree.top || point.y > calmFree.bottom) return 0
  if (point.x < calmFree.left || point.x > calmFree.right) return 0
  const maxAllowed = Math.floor(
    Math.min(point.x - calmFree.left, calmFree.right - point.x, calmFree.bottom - point.y),
  )
  return Math.max(0, Math.min(maxRadius, maxAllowed))
}

function appendRectCandidates(candidates, seen, rect, bounds, calmFree, { maxRadius, minRadius, denseStep }) {
  const x0 = Math.max(rect.left, bounds.minX)
  const x1 = Math.min(rect.right, bounds.maxX)
  const y0 = Math.max(rect.top, bounds.minY)
  const y1 = Math.min(rect.bottom, bounds.maxY)
  if (!(x1 > x0 && y1 > y0)) return

  const pushPoint = (rawX, rawY) => {
    const x = Math.round(rawX)
    const y = Math.round(rawY)
    if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return
    if (x < bounds.minX || x > bounds.maxX || y < bounds.minY || y > bounds.maxY) return
    const key = `${x},${y}`
    if (seen.has(key)) return
    const radius = computeSafeDragRadius({ x, y }, calmFree, maxRadius)
    if (radius < minRadius) return
    seen.add(key)
    candidates.push({ x, y, radius })
  }

  for (const ry of COARSE_RATIOS) {
    for (const rx of COARSE_RATIOS) {
      pushPoint(x0 + (x1 - x0) * rx, y0 + (y1 - y0) * ry)
    }
  }

  const width = x1 - x0
  const height = y1 - y0
  const stepX = Math.max(denseStep, Math.ceil(width / 20))
  const stepY = Math.max(Math.min(denseStep, Math.max(4, Math.floor(height / 3))), Math.ceil(height / 20))
  const startY = Math.min(y1, y0 + Math.min(2, height / 2))
  const startX = Math.min(x1, x0 + Math.min(2, width / 2))
  for (let y = startY; y <= y1; y += stepY) {
    for (let x = startX; x <= x1; x += stepX) {
      pushPoint(x, y)
    }
  }
}

/**
 * Generate ordered grab candidates on `.react-flow__nodesselection-rect`.
 * Phase 1 keeps the full default drag radius (90px) with coarse + dense coverage
 * so thin overlays (e.g. I600 top 2 rows) or partially occluded overlays still hit.
 * Phase 2 falls back to an adaptive safe radius (>= 24px) still strictly inside
 * `calmFree`, ordered by largest safe radius first.
 */
export function buildSelectionOverlayCandidates(
  overlayRect,
  calmFree,
  { maxRadius = DEFAULT_DRAG_RADIUS_PX, minRadius = MIN_DRAG_RADIUS_PX, denseStep = 8 } = {},
) {
  if (!overlayRect || !(overlayRect.right > overlayRect.left && overlayRect.bottom > overlayRect.top)) return []
  const candidates = []
  const seen = new Set()

  const fullBounds = {
    minX: calmFree.left + maxRadius,
    maxX: calmFree.right - maxRadius,
    minY: calmFree.top,
    maxY: calmFree.bottom - maxRadius,
  }
  if (fullBounds.maxX > fullBounds.minX && fullBounds.maxY > fullBounds.minY) {
    appendRectCandidates(candidates, seen, overlayRect, fullBounds, calmFree, {
      maxRadius,
      minRadius: maxRadius,
      denseStep,
    })
  }

  const adaptiveCandidates = []
  const adaptiveBounds = {
    minX: calmFree.left + minRadius,
    maxX: calmFree.right - minRadius,
    minY: calmFree.top,
    maxY: calmFree.bottom - minRadius,
  }
  if (adaptiveBounds.maxX > adaptiveBounds.minX && adaptiveBounds.maxY > adaptiveBounds.minY) {
    appendRectCandidates(adaptiveCandidates, seen, overlayRect, adaptiveBounds, calmFree, {
      maxRadius,
      minRadius,
      denseStep,
    })
  }
  adaptiveCandidates.sort((a, b) => b.radius - a.radius)
  return [...candidates, ...adaptiveCandidates]
}

/**
 * Generate grab candidates on individual selected nodes when no selection overlay is
 * mounted (e.g. Cmd/Ctrl+A without RF nodesSelectionActive). Full radius first,
 * adaptive safe radius second.
 */
export function buildSelectedNodeCandidates(
  nodeRects,
  calmFree,
  { maxRadius = DEFAULT_DRAG_RADIUS_PX, minRadius = MIN_DRAG_RADIUS_PX } = {},
) {
  const full = []
  const adaptive = []
  const seen = new Set()
  for (let nodeIndex = 0; nodeIndex < nodeRects.length; nodeIndex += 1) {
    const rect = nodeRects[nodeIndex]
    if (!rect || !(rect.width > 0 && rect.height > 0)) continue
    for (const [rx, ry] of NODE_RATIOS) {
      const x = Math.round(rect.left + rect.width * rx)
      const y = Math.round(rect.top + rect.height * ry)
      const key = `${x},${y}`
      if (seen.has(key)) continue
      const radius = computeSafeDragRadius({ x, y }, calmFree, maxRadius)
      if (radius < minRadius) continue
      seen.add(key)
      const candidate = { x, y, radius, nodeIndex }
      if (radius >= maxRadius) full.push(candidate)
      else adaptive.push(candidate)
    }
  }
  adaptive.sort((a, b) => b.radius - a.radius)
  return [...full, ...adaptive]
}

/**
 * Pure decision function for selecting a grab point on the selection overlay (or
 * falling back to a selected node when `requireOverlay` is false).
 * `hitTest(x, y, candidate)` returns `'overlay'`, `'node'`, or a blocker description string.
 */
export function pickSelectionOverlayGrabPoint({
  overlayRect,
  selectedNodeRects = [],
  calmFree,
  hitTest,
  requireOverlay = false,
  maxRadius = DEFAULT_DRAG_RADIUS_PX,
  minRadius = MIN_DRAG_RADIUS_PX,
  denseStep = 8,
}) {
  let firstBlocker = null
  if (overlayRect) {
    const overlayCandidates = buildSelectionOverlayCandidates(overlayRect, calmFree, {
      maxRadius,
      minRadius,
      denseStep,
    })
    for (const candidate of overlayCandidates) {
      const hit = hitTest(candidate.x, candidate.y, candidate)
      if (hit === 'overlay') {
        return { x: candidate.x, y: candidate.y, radius: candidate.radius, via: 'nodesselection-rect' }
      }
      if (!firstBlocker && typeof hit === 'string' && hit) firstBlocker = hit
    }
    if (requireOverlay) {
      return {
        blocked: true,
        via: overlayCandidates.length
          ? `blocked-overlay:${firstBlocker || 'occluded'}`
          : 'overlay-outside-safe-area',
      }
    }
  } else if (requireOverlay) {
    return { blocked: true, via: 'missing-nodesselection-rect' }
  }

  const nodeCandidates = buildSelectedNodeCandidates(selectedNodeRects, calmFree, {
    maxRadius,
    minRadius,
  })
  for (const candidate of nodeCandidates) {
    const hit = hitTest(candidate.x, candidate.y, candidate)
    if (hit === 'node') {
      return { x: candidate.x, y: candidate.y, radius: candidate.radius, via: 'node' }
    }
    if (!firstBlocker && typeof hit === 'string' && hit) firstBlocker = hit
  }

  if (!selectedNodeRects.length) return null
  return {
    blocked: true,
    via: `blocked-by:${firstBlocker || 'outside-safe-area'}`,
  }
}

/**
 * Main-thread paint/composite/non-JS remainder derived from CDP Performance.getMetrics delta:
 * `max(0, TaskDuration - ScriptDuration - RecalcStyleDuration - LayoutDuration)`.
 */
export function derivePaintMs(cdpDelta) {
  if (!cdpDelta) return null
  const { taskMs, scriptMs, styleMs, layoutMs } = cdpDelta
  if (![taskMs, scriptMs, styleMs, layoutMs].every(Number.isFinite)) return null
  return Math.max(0, round1(taskMs - scriptMs - styleMs - layoutMs))
}

/**
 * Aggregate per-round and cross-round diagnostic metrics for a benchmark row.
 * Uses the caller-provided `crossRoundQuantile` (from scripts/perf-scenarios-lib.mjs)
 * so cross-round median and p95 match the scenario runner identically.
 */
export function summarizeCanvasDiagnostics(samples, { crossRoundQuantile }) {
  const list = Array.isArray(samples) ? samples : []
  const pick = (key) => crossRoundQuantile(list.map((sample) => sample[key]), 0.5)
  const perRoundFrameGapP95 = list.map((sample) => sample.frameP95Ms).filter(Number.isFinite)
  const crossRoundMedianFrameGapP95 = crossRoundQuantile(perRoundFrameGapP95, 0.5)
  const crossRoundP95FrameGapP95 = crossRoundQuantile(perRoundFrameGapP95, 0.95)
  return {
    mountedNodes: pick('mountedNodes'),
    visibleEdges: pick('visibleEdges'),
    mountedEdges: pick('mountedEdges'),
    edgeRerenders: pick('edgeRerenders'),
    distinctTouchedEdges: pick('distinctTouchedEdges'),
    measurementCount: pick('measurementCount'),
    jsMs: pick('jsMs'),
    paintMs: pick('paintMs'),
    perRoundFrameGapP95,
    crossRoundMedianFrameGapP95,
    crossRoundP95FrameGapP95,
  }
}
