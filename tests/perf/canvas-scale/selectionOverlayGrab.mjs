// Selection-overlay grab geometry and canvas scale diagnostic summaries.
// Pure helpers shared between tests/perf/canvas-scale-bench.mjs and its unit tests
// so selection-overlay drag (e.g. I600 thin strips / I200 full-select) stays deterministic
// and never enters React Flow's auto-pan edge band.

export const DEFAULT_DRAG_RADIUS_PX = 90
export const MIN_DRAG_RADIUS_PX = 24
export const SELECTION_OVERLAY_SELECTOR = '.react-flow__nodesselection-rect'
export const LOW_ZOOM_TOLERANCE = 0.015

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
 * Build ordered grab candidates for single-node drag (`drag-nodes-1`).
 * When `requiredNodeId` is set (e.g. `I200STAR60` central hub), ONLY candidates on that
 * exact node are produced — never silently fall back to an ordinary node.
 */
export function buildTargetNodeCandidates(
  nodes,
  calmFree,
  { requiredNodeId = null, maxRadius = DEFAULT_DRAG_RADIUS_PX, minRadius = MIN_DRAG_RADIUS_PX } = {},
) {
  const list = Array.isArray(nodes) ? nodes : []
  const targetNodes = requiredNodeId
    ? list.filter((node) => node && node.id === requiredNodeId)
    : list
  if (requiredNodeId && !targetNodes.length) {
    return { candidates: [], missingRequired: true }
  }
  const full = []
  const adaptive = []
  const seen = new Set()
  const ratios = requiredNodeId ? NODE_RATIOS : [[0.5, 0.5]]
  for (const node of targetNodes) {
    if (!node || !(node.width > 0 && node.height > 0)) continue
    for (const [rx, ry] of ratios) {
      const x = Math.round(node.left + node.width * rx)
      const y = Math.round(node.top + node.height * ry)
      const key = `${node.id}:${x},${y}`
      if (seen.has(key)) continue
      const radius = computeSafeDragRadius({ x, y }, calmFree, maxRadius)
      if (radius < minRadius) continue
      seen.add(key)
      const candidate = { id: node.id || '', x, y, radius }
      if (radius >= maxRadius) full.push(candidate)
      else adaptive.push(candidate)
    }
  }
  adaptive.sort((a, b) => b.radius - a.radius)
  return { candidates: [...full, ...adaptive], missingRequired: false }
}

/**
 * Pure decision function for single-node / star-hub grab targeting.
 * `hitTest(x, y, candidate)` returns `{ nodeId }` when a `.react-flow__node` is hit
 * or `{ blocker }` describing what occluded that coordinate.
 * Fails closed whenever `requiredNodeId` is missing, outside `calmFree`, or occluded.
 */
export function pickTargetNodeGrabPoint({
  nodes = [],
  calmFree,
  requiredNodeId = null,
  hitTest,
  maxRadius = DEFAULT_DRAG_RADIUS_PX,
  minRadius = MIN_DRAG_RADIUS_PX,
}) {
  const { candidates, missingRequired } = buildTargetNodeCandidates(nodes, calmFree, {
    requiredNodeId,
    maxRadius,
    minRadius,
  })
  if (requiredNodeId && missingRequired) {
    return { blocked: true, via: `missing-required-node:${requiredNodeId}` }
  }
  if (requiredNodeId && !candidates.length) {
    return { blocked: true, via: `required-node-outside-safe-area:${requiredNodeId}` }
  }
  let firstBlocker = null
  for (const candidate of candidates) {
    const hit = hitTest(candidate.x, candidate.y, candidate)
    const hitNodeId = typeof hit === 'string' ? hit : hit?.nodeId
    if (hitNodeId && (!requiredNodeId || hitNodeId === requiredNodeId) && (!candidate.id || hitNodeId === candidate.id)) {
      return { x: candidate.x, y: candidate.y, radius: candidate.radius, nodeId: hitNodeId }
    }
    if (!firstBlocker) {
      if (hitNodeId && requiredNodeId && hitNodeId !== requiredNodeId) firstBlocker = `other-node:${hitNodeId}`
      else if (hit && typeof hit === 'object' && hit.blocker) firstBlocker = String(hit.blocker)
    }
  }
  if (requiredNodeId) {
    return {
      blocked: true,
      via: `blocked-required-node:${requiredNodeId}:${firstBlocker || 'occluded'}`,
    }
  }
  return null
}

/**
 * Enforce that `--low-zoom` actually settled within tight tolerance of its target zoom
 * before any benchmark sampling begins.
 */
export function validateLowZoomReached({ targetZoom, actualZoom, tolerance = LOW_ZOOM_TOLERANCE }) {
  if (!Number.isFinite(targetZoom) || targetZoom <= 0) {
    return { ok: false, reason: `无效的目标低缩放：${targetZoom}` }
  }
  if (!Number.isFinite(actualZoom) || actualZoom <= 0) {
    return { ok: false, reason: `无法读取当前视口缩放（期望 --low-zoom ${targetZoom} ± ${tolerance}）` }
  }
  if (Math.abs(actualZoom - targetZoom) > tolerance) {
    return {
      ok: false,
      reason: `低缩放前提未满足：实际 zoom=${actualZoom}，未落入目标 ${targetZoom} ± ${tolerance}`,
    }
  }
  return { ok: true, zoom: actualZoom }
}

/**
 * Verify canvas selection preconditions from authoritative canvas store state
 * (`window.__nomiCanvasStore.getState()`), never letting a 2-node selection pass a 200-node
 * select-all or full-group scenario.
 */
export function validateSelectionPrecondition({
  scenario,
  want,
  nodeTotal,
  canvasState,
  exact = false,
  minSelected = null,
}) {
  if (!canvasState?.hasStore) {
    return { ok: false, reason: `${scenario}：画布 store 桥（__nomiCanvasStore）不可用，无法核验选区前提` }
  }
  if (Number.isFinite(nodeTotal) && Number.isFinite(canvasState.totalNodes) && canvasState.totalNodes !== nodeTotal) {
    return {
      ok: false,
      reason: `${scenario}：画布节点总数不匹配（状态 ${canvasState.totalNodes}，夹具期望 ${nodeTotal}）`,
    }
  }
  const selectedCount = Number.isFinite(canvasState.selectedCount) ? canvasState.selectedCount : 0
  if (exact) {
    const required = Number.isFinite(want) ? want : nodeTotal
    if (selectedCount !== required) {
      return {
        ok: false,
        reason: `${scenario}：全选前提未满足（画布状态选中 ${selectedCount}/${required} 张卡）`,
      }
    }
    return { ok: true, selectedCount }
  }
  const floor = Number.isFinite(minSelected)
    ? minSelected
    : Math.min(
      Number.isFinite(nodeTotal) ? nodeTotal : want,
      Math.max(2, Number.isFinite(want) ? Math.ceil(want * 0.5) : 2),
    )
  if (selectedCount < floor) {
    return {
      ok: false,
      reason: `${scenario}：选区前提未满足（画布状态仅选中 ${selectedCount} 张卡，要求至少 ${floor} 张）`,
    }
  }
  return { ok: true, selectedCount }
}

/**
 * Verify from canvas store state that Cmd/Ctrl+G created a group containing the required
 * member count (`drag-group-frame-200` strictly requires 200 members and rejects scales < 200)
 * and that its group box is rendered in the DOM.
 */
export function validateGroupFramePrecondition({
  scenario = 'drag-group-frame',
  want,
  nodeTotal,
  expectedMembers = null,
  beforeGroupIds = [],
  canvasState,
}) {
  if (!canvasState?.hasStore) {
    return { ok: false, reason: `${scenario}：画布 store 桥（__nomiCanvasStore）不可用，无法核验建组前提` }
  }
  const exactScenarioWant = scenario === 'drag-group-frame-200' ? 200 : null
  const targetWant = exactScenarioWant ?? want
  if (!Number.isFinite(targetWant) || targetWant < 2) {
    return { ok: false, reason: `${scenario}：无效的建组目标张数（${targetWant}）` }
  }
  if (Number.isFinite(nodeTotal) && nodeTotal < targetWant) {
    return {
      ok: false,
      reason: `${scenario}：档位节点总数不足（画布仅 ${nodeTotal} 张卡，要求${exactScenarioWant ? '精确' : '至少'} ${targetWant} 张卡入组，不适用）`,
    }
  }
  if (Number.isFinite(canvasState.totalNodes) && canvasState.totalNodes < targetWant) {
    return {
      ok: false,
      reason: `${scenario}：画布状态节点总数不足（当前 ${canvasState.totalNodes} 张卡，要求${exactScenarioWant ? '精确' : '至少'} ${targetWant} 张卡入组，不适用）`,
    }
  }
  if (Number.isFinite(nodeTotal) && Number.isFinite(canvasState.totalNodes) && canvasState.totalNodes !== nodeTotal) {
    return {
      ok: false,
      reason: `${scenario}：画布节点总数不匹配（状态 ${canvasState.totalNodes}，夹具期望 ${nodeTotal}）`,
    }
  }
  const previous = beforeGroupIds instanceof Set ? beforeGroupIds : new Set(beforeGroupIds || [])
  const groups = Array.isArray(canvasState.groups) ? canvasState.groups : []
  const created = groups.filter((group) => group && group.id && !previous.has(group.id))
  if (!created.length) {
    return { ok: false, reason: `${scenario}：画布状态未新增任何组（按 Cmd/Ctrl+G 后无新建组）` }
  }
  const exactRequired = exactScenarioWant !== null || (Number.isFinite(nodeTotal) && targetWant === nodeTotal)
  const requiredMembers = exactRequired
    ? targetWant
    : Math.max(2, Number.isFinite(expectedMembers) ? expectedMembers : Math.ceil(targetWant * 0.5))
  const domIds = new Set(Array.isArray(canvasState.domGroupIds) ? canvasState.domGroupIds : [])
  const matched = created.find((group) => (
    exactRequired ? group.memberCount === requiredMembers : group.memberCount >= requiredMembers
  ))
  if (!matched) {
    const counts = created.map((group) => `${group.id}:${group.memberCount}`).join(', ')
    return {
      ok: false,
      reason: `${scenario}：组内成员数前提未满足（新建组 ${counts}，要求${exactRequired ? '精确' : '至少'} ${requiredMembers} 张卡）`,
    }
  }
  if (!domIds.has(matched.id)) {
    return { ok: false, reason: `${scenario}：画布状态已建组 ${matched.id}（${matched.memberCount} 张卡），但 DOM 未渲染对应组框` }
  }
  return { ok: true, groupId: matched.id, memberCount: matched.memberCount }
}

/**
 * Verify that a summarized benchmark round captured at least 2 animation frames and a
 * finite frame-gap p95 (`frameP95Ms`). Zero- or one-frame rounds have no frame gaps and
 * must be treated as invalid/failed rounds before incrementing completed runs.
 */
export function validateRoundSample(summary) {
  if (!summary || typeof summary !== 'object') {
    return { ok: false, reason: '没有采到帧' }
  }
  if (!Number.isFinite(summary.frames) || summary.frames < 2) {
    return { ok: false, reason: `有效帧数不足（frames=${summary.frames ?? 0}，至少需要 2 帧）` }
  }
  if (!Number.isFinite(summary.frameP95Ms) || summary.frameP95Ms < 0) {
    return { ok: false, reason: `缺少有效帧间隔 p95（frameP95Ms=${summary.frameP95Ms ?? 'null'}，frames=${summary.frames}）` }
  }
  return { ok: true }
}

/**
 * Reject incomplete round sets across ALL scenarios so failed/skipped/invalid rounds
 * never silently produce valid benchmark stats from a partial subset.
 */
export function validateRoundCompleteness({
  scale,
  scenario,
  requestedRuns,
  completedRuns,
  samples = null,
  roundFailures = [],
  launchError = null,
}) {
  if (!Number.isInteger(requestedRuns) || requestedRuns < 1) {
    return { ok: false, validRuns: 0, reason: `${scale} ${scenario}：无效的采样轮数 ${requestedRuns}` }
  }
  const effectiveFailures = [...roundFailures]
  let validRuns = Number.isInteger(completedRuns) ? completedRuns : 0
  if (Array.isArray(samples)) {
    validRuns = 0
    samples.forEach((sample, index) => {
      const check = validateRoundSample(sample)
      if (check.ok) {
        validRuns += 1
      } else {
        effectiveFailures.push({ runIndex: index, reason: check.reason })
      }
    })
  }
  if (launchError) {
    return {
      ok: false,
      validRuns,
      reason: `${scale} ${scenario}：采样中断（已完成 ${validRuns}/${requestedRuns} 轮）：${launchError}`,
    }
  }
  if (validRuns !== requestedRuns) {
    const detail = effectiveFailures.length
      ? `（${effectiveFailures.map((entry) => `run${entry.runIndex}:${entry.reason}`).join('；')}）`
      : ''
    return {
      ok: false,
      validRuns,
      reason: `${scale} ${scenario} 只完成 ${validRuns}/${requestedRuns} 轮，拒绝用不完整样本判预算${detail}`,
    }
  }
  return { ok: true, validRuns }
}

/**
 * Normalize the zoom/scenario variant of a scale benchmark row so regular `I200` and
 * `--low-zoom` / `--gesture-zoom` runs never collide during result summarization.
 */
export function scaleResultVariant(row, payload = null) {
  const lowZoom = Number.isFinite(row?.lowZoom)
    ? row.lowZoom
    : (Number.isFinite(payload?.lowZoom) ? payload.lowZoom : null)
  if (lowZoom !== null) return `low-zoom:${lowZoom}`
  const gestureZoom = Number.isFinite(row?.gestureZoom)
    ? row.gestureZoom
    : (Number.isFinite(payload?.gestureZoom) ? payload.gestureZoom : null)
  if (gestureZoom !== null) return `gesture-zoom:${gestureZoom}`
  if (typeof row?.variant === 'string' && row.variant.trim()) return row.variant.trim()
  if (typeof payload?.label === 'string' && /low[-_]?zoom/i.test(payload.label)) {
    const zoom = Number.isFinite(row?.viewport?.zoom) ? row.viewport.zoom : 'label'
    return `low-zoom:${zoom}`
  }
  return 'default'
}

export function scaleResultDedupKey(row, payload = null) {
  return `${row?.scenario ?? ''}::${row?.scale ?? ''}::${scaleResultVariant(row, payload)}`
}

/**
 * Merge multiple `canvas-scale-bench` JSON payloads, deduplicating by
 * `(scenario, scale, zoomVariant)` and keeping the entry with the highest `runs`.
 */
export function mergeScaleResultPayloads(payloads) {
  const rowsByKey = new Map()
  const profiles = []
  let machine = null
  for (const payload of payloads) {
    if (!payload || !Array.isArray(payload.results)) continue
    machine = machine || payload.machineDetails || payload.machine || null
    for (const rawRow of payload.results) {
      if (!rawRow || rawRow.skipped) continue
      const variant = scaleResultVariant(rawRow, payload)
      const row = {
        ...rawRow,
        ...(rawRow.lowZoom === undefined && Number.isFinite(payload.lowZoom) ? { lowZoom: payload.lowZoom } : {}),
        ...(rawRow.gestureZoom === undefined && Number.isFinite(payload.gestureZoom) ? { gestureZoom: payload.gestureZoom } : {}),
        variant,
      }
      if (Array.isArray(row.profileTop) && row.profileTop.length) {
        profiles.push(row)
      }
      const key = scaleResultDedupKey(row, payload)
      const existing = rowsByKey.get(key)
      if (!existing || (row.runs || 0) > (existing.runs || 0)) {
        rowsByKey.set(key, row)
      }
    }
  }
  return { machine, rows: [...rowsByKey.values()], profiles }
}

/**
 * Residual main-thread busy time derived from CDP Performance.getMetrics delta:
 * `max(0, TaskDuration - ScriptDuration - RecalcStyleDuration - LayoutDuration)`.
 * Includes paint, composite, event dispatch, image decode dispatch, and other browser
 * work not broken out separately by CDP Performance.getMetrics (NOT pure paint time).
 */
export function deriveMainThreadOtherMs(cdpDelta) {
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
    mainThreadOtherMs: pick('mainThreadOtherMs'),
    perRoundFrameGapP95,
    crossRoundMedianFrameGapP95,
    crossRoundP95FrameGapP95,
  }
}
