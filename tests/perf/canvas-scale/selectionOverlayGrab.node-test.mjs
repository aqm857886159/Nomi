import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { quantile as crossRoundQuantile, loadScenarios, validateScenarios } from '../../../scripts/perf-scenarios-lib.mjs'
import { CANVAS_PERF_SCALES, buildCanvasPerfEdges, selectStarHubIndex } from '../../ux/fixtures/canvas-performance-fixture.mjs'
import {
  DEFAULT_DRAG_RADIUS_PX,
  MIN_DRAG_RADIUS_PX,
  buildSelectedNodeCandidates,
  buildSelectionOverlayCandidates,
  computeCalmFreeBox,
  computeSafeDragRadius,
  computeSafeGrabArea,
  derivePaintMs,
  pickSelectionOverlayGrabPoint,
  summarizeCanvasDiagnostics,
} from './selectionOverlayGrab.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '../../..')

test('computeCalmFreeBox and computeSafeGrabArea intersect free canvas area with auto-pan safe area', () => {
  const free = { left: 40, top: 60, right: 1200, bottom: 900 }
  const calm = { x: 48, y: 48, width: 1300, height: 820 }
  const box = computeCalmFreeBox(free, calm)
  assert.deepEqual(box, { left: 48, top: 60, right: 1200, bottom: 868 })
  const area = computeSafeGrabArea(free, calm, DEFAULT_DRAG_RADIUS_PX)
  assert.deepEqual(area, { minX: 138, maxX: 1110, minY: 60, maxY: 778, radius: 90 })
})

test('selection overlay grab finds full-radius hit on standard and thin I600-like overlay strips', () => {
  const calmFree = { left: 48, top: 60, right: 1200, bottom: 868 }
  // Thin 22px tall selection overlay strip (typical of I600 top 2 rows at low zoom)
  const thinOverlay = { left: 420, top: 68, right: 780, bottom: 90, width: 360, height: 22 }
  const grab = pickSelectionOverlayGrabPoint({
    overlayRect: thinOverlay,
    calmFree,
    requireOverlay: true,
    hitTest: (x, y) => (x >= thinOverlay.left && x <= thinOverlay.right && y >= thinOverlay.top && y <= thinOverlay.bottom ? 'overlay' : 'pane'),
  })
  assert.equal(grab.via, 'nodesselection-rect')
  assert.equal(grab.radius, DEFAULT_DRAG_RADIUS_PX)
  assert.ok(grab.x >= thinOverlay.left && grab.x <= thinOverlay.right)
  assert.ok(grab.y >= thinOverlay.top && grab.y <= thinOverlay.bottom)
})

test('selection overlay dense scan bypasses center floating-toolbar occlusion', () => {
  const calmFree = { left: 48, top: 60, right: 1200, bottom: 868 }
  const overlay = { left: 300, top: 100, right: 600, bottom: 160, width: 300, height: 60 }
  // Simulate a floating toolbar covering all 5 coarse ratio rows/columns except a small exposed corner inside the overlay
  const exposedBand = (x, y) => x >= 302 && x <= 330 && y >= 102 && y <= 112
  const grab = pickSelectionOverlayGrabPoint({
    overlayRect: overlay,
    calmFree,
    requireOverlay: true,
    hitTest: (x, y) => (exposedBand(x, y) ? 'overlay' : 'floating-toolbar'),
  })
  assert.equal(grab.via, 'nodesselection-rect')
  assert.equal(grab.radius, DEFAULT_DRAG_RADIUS_PX)
  assert.ok(exposedBand(grab.x, grab.y))
})

test('narrow edge-adjacent overlay uses adaptive safe radius strictly inside calmFree without auto-pan', () => {
  const calmFree = { left: 48, top: 60, right: 1200, bottom: 868 }
  // Overlay sits between x=60..120 (within calmFree, but outside full 90px margin left+90=138)
  const edgeOverlay = { left: 60, top: 120, right: 120, bottom: 260, width: 60, height: 140 }
  const candidates = buildSelectionOverlayCandidates(edgeOverlay, calmFree)
  assert.ok(candidates.length > 0, 'adaptive candidates should cover edge-adjacent overlay')
  for (const candidate of candidates) {
    assert.ok(candidate.radius >= MIN_DRAG_RADIUS_PX)
    assert.ok(candidate.radius < DEFAULT_DRAG_RADIUS_PX)
    assert.ok(candidate.x - candidate.radius >= calmFree.left)
    assert.ok(candidate.x + candidate.radius <= calmFree.right)
    assert.ok(candidate.y >= calmFree.top)
    assert.ok(candidate.y + candidate.radius <= calmFree.bottom)
  }
  const grab = pickSelectionOverlayGrabPoint({
    overlayRect: edgeOverlay,
    calmFree,
    requireOverlay: true,
    hitTest: () => 'overlay',
  })
  assert.equal(grab.via, 'nodesselection-rect')
  assert.equal(grab.radius, computeSafeDragRadius(grab, calmFree, DEFAULT_DRAG_RADIUS_PX))
  assert.ok(grab.radius >= MIN_DRAG_RADIUS_PX)
})

test('requireOverlay fails closed when selection overlay is missing or fully occluded, while non-strict falls back to selected node', () => {
  const calmFree = { left: 48, top: 60, right: 1200, bottom: 868 }
  const selectedNodes = [{ left: 300, top: 200, right: 460, bottom: 290, width: 160, height: 90 }]

  const missingStrict = pickSelectionOverlayGrabPoint({
    overlayRect: null,
    selectedNodeRects: selectedNodes,
    calmFree,
    requireOverlay: true,
    hitTest: () => 'node',
  })
  assert.equal(missingStrict.blocked, true)
  assert.equal(missingStrict.via, 'missing-nodesselection-rect')

  const fallbackNonStrict = pickSelectionOverlayGrabPoint({
    overlayRect: null,
    selectedNodeRects: selectedNodes,
    calmFree,
    requireOverlay: false,
    hitTest: () => 'node',
  })
  assert.equal(fallbackNonStrict.via, 'node')
  assert.equal(fallbackNonStrict.radius, DEFAULT_DRAG_RADIUS_PX)

  const occludedStrict = pickSelectionOverlayGrabPoint({
    overlayRect: { left: 300, top: 200, right: 460, bottom: 290, width: 160, height: 90 },
    selectedNodeRects: selectedNodes,
    calmFree,
    requireOverlay: true,
    hitTest: () => 'modal-backdrop',
  })
  assert.equal(occludedStrict.blocked, true)
  assert.equal(occludedStrict.via, 'blocked-overlay:modal-backdrop')

  assert.ok(buildSelectedNodeCandidates(selectedNodes, calmFree).length > 0)
})

test('I200, I200E400, and I200STAR60 edge topologies have exact counts, no duplicates, and 60-edge central hub', () => {
  assert.deepEqual(CANVAS_PERF_SCALES.I200, { imageCount: 200, videoCount: 0, edgeCount: 100, clipCount: 0 })
  assert.deepEqual(CANVAS_PERF_SCALES.I200E400, { imageCount: 200, videoCount: 0, edgeCount: 400, clipCount: 0 })
  assert.deepEqual(CANVAS_PERF_SCALES.I200STAR60, { imageCount: 200, videoCount: 0, edgeCount: 100, starOutDegree: 60, clipCount: 0 })

  const nodes = Array.from({ length: 200 }, (_, index) => ({ id: `canvas-perf-image-${index}`, kind: 'image' }))

  const assertValidGraph = (edges, expectedCount) => {
    assert.equal(edges.length, expectedCount)
    const pairs = new Set()
    for (const edge of edges) {
      assert.notEqual(edge.source, edge.target)
      const key = `${edge.source}->${edge.target}`
      assert.equal(pairs.has(key), false, `duplicate edge ${key}`)
      pairs.add(key)
    }
  }

  const e100 = buildCanvasPerfEdges(nodes, CANVAS_PERF_SCALES.I200.edgeCount)
  assertValidGraph(e100.edges, 100)
  assert.equal(e100.starHubNodeId, null)
  assert.equal(e100.starOutDegree, 0)

  const e400 = buildCanvasPerfEdges(nodes, CANVAS_PERF_SCALES.I200E400.edgeCount)
  assertValidGraph(e400.edges, 400)
  assert.equal(e400.starHubNodeId, null)

  const star = buildCanvasPerfEdges(nodes, CANVAS_PERF_SCALES.I200STAR60.edgeCount, {
    starOutDegree: CANVAS_PERF_SCALES.I200STAR60.starOutDegree,
  })
  assertValidGraph(star.edges, 100)
  const expectedHubIndex = selectStarHubIndex(200)
  assert.equal(expectedHubIndex, 102)
  assert.equal(star.starHubNodeId, 'canvas-perf-image-102')
  assert.equal(star.starOutDegree, 60)
  assert.equal(star.edges.filter((edge) => edge.source === star.starHubNodeId).length, 60)
})

test('derivePaintMs and summarizeCanvasDiagnostics report exact per-round frameGapP95, cross-round median/p95, and diagnostics', () => {
  assert.equal(derivePaintMs({ taskMs: 120.4, scriptMs: 70.1, styleMs: 15.2, layoutMs: 10.1 }), 25)
  assert.equal(derivePaintMs({ taskMs: 50, scriptMs: 40, styleMs: 10, layoutMs: 5 }), 0)
  assert.equal(derivePaintMs(null), null)

  const samples = [
    { frameP95Ms: 12.4, mountedNodes: 200, visibleEdges: 98, mountedEdges: 100, edgeRerenders: 320, distinctTouchedEdges: 40, measurementCount: 14, jsMs: 42.1, paintMs: 8.5 },
    { frameP95Ms: 18.2, mountedNodes: 200, visibleEdges: 100, mountedEdges: 100, edgeRerenders: 340, distinctTouchedEdges: 40, measurementCount: 16, jsMs: 48.0, paintMs: 10.2 },
    { frameP95Ms: 15.0, mountedNodes: 200, visibleEdges: 99, mountedEdges: 100, edgeRerenders: 330, distinctTouchedEdges: 40, measurementCount: 15, jsMs: 45.5, paintMs: 9.1 },
    { frameP95Ms: 24.6, mountedNodes: 200, visibleEdges: 100, mountedEdges: 100, edgeRerenders: 360, distinctTouchedEdges: 40, measurementCount: 18, jsMs: 55.2, paintMs: 12.0 },
    { frameP95Ms: 16.8, mountedNodes: 200, visibleEdges: 100, mountedEdges: 100, edgeRerenders: 335, distinctTouchedEdges: 40, measurementCount: 15, jsMs: 46.2, paintMs: 9.4 },
  ]
  const diag = summarizeCanvasDiagnostics(samples, { crossRoundQuantile })
  assert.deepEqual(diag.perRoundFrameGapP95, [12.4, 18.2, 15.0, 24.6, 16.8])
  assert.equal(diag.crossRoundMedianFrameGapP95, crossRoundQuantile([12.4, 18.2, 15.0, 24.6, 16.8], 0.5))
  assert.equal(diag.crossRoundP95FrameGapP95, crossRoundQuantile([12.4, 18.2, 15.0, 24.6, 16.8], 0.95))
  assert.equal(diag.mountedNodes, 200)
  assert.equal(diag.visibleEdges, 100)
  assert.equal(diag.mountedEdges, 100)
  assert.equal(diag.edgeRerenders, 335)
  assert.equal(diag.distinctTouchedEdges, 40)
  assert.equal(diag.measurementCount, 15)
  assert.equal(diag.jsMs, 46.2)
  assert.equal(diag.paintMs, 9.4)
})

test('I200 matrix and selection-overlay scenario registrations pass validateScenarios and use valid scales/scenarios', () => {
  const matrixIds = [
    'canvas-drag-20-nodes-600',
    'canvas-drag-200-edges-100',
    'canvas-drag-200-edges-400',
    'canvas-drag-200-star-60',
    'canvas-drag-200-select-all',
    'canvas-drag-200-low-zoom',
    'canvas-drag-group-frame-200',
  ]
  const entries = loadScenarios(repoRoot)
  assert.deepEqual(validateScenarios(entries, { exists: (rel) => fs.existsSync(path.join(repoRoot, rel)) }), [])
  const benchSource = fs.readFileSync(path.join(repoRoot, 'tests/perf/canvas-scale-bench.mjs'), 'utf8')
  for (const id of matrixIds) {
    const entry = entries.find((candidate) => candidate.data?.id === id)
    assert.ok(entry, `missing registered scenario ${id}`)
    assert.equal(entry.data.budgetStatistic, 'p95', `${id} must enforce p95 budgetStatistic`)
    assert.equal(entry.data.budget, 33, `${id} budget must be 33ms`)
    const scaleIdx = entry.data.args.indexOf('--scales')
    assert.ok(scaleIdx >= 0, `${id} must declare --scales`)
    const scale = entry.data.args[scaleIdx + 1]
    assert.ok(CANVAS_PERF_SCALES[scale], `${id} scale ${scale} must exist in CANVAS_PERF_SCALES`)
    const scenarioIdx = entry.data.args.indexOf('--scenarios')
    assert.ok(scenarioIdx >= 0, `${id} must declare --scenarios`)
    const scenario = entry.data.args[scenarioIdx + 1]
    assert.match(benchSource, new RegExp(`'${scenario}'`), `${id} scenario ${scenario} must be registered in canvas-scale-bench.mjs`)
  }
})
