import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { makeTempDir } from '../../../scripts/_test-temp.mjs'
import { quantile as crossRoundQuantile, loadScenarios, validateScenarios } from '../../../scripts/perf-scenarios-lib.mjs'
import { CANVAS_PERF_SCALES, buildCanvasPerfEdges, selectStarHubIndex } from '../../ux/fixtures/canvas-performance-fixture.mjs'
import {
  DEFAULT_DRAG_RADIUS_PX,
  LOW_ZOOM_TOLERANCE,
  MIN_DRAG_RADIUS_PX,
  buildSelectedNodeCandidates,
  buildSelectionOverlayCandidates,
  buildTargetNodeCandidates,
  computeCalmFreeBox,
  computeSafeDragRadius,
  computeSafeGrabArea,
  deriveMainThreadOtherMs,
  mergeScaleResultPayloads,
  pickSelectionOverlayGrabPoint,
  pickTargetNodeGrabPoint,
  scaleResultDedupKey,
  scaleResultVariant,
  summarizeCanvasDiagnostics,
  validateGroupFramePrecondition,
  validateLowZoomReached,
  validateRoundCompleteness,
  validateRoundSample,
  validateSelectionPrecondition,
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

test('deriveMainThreadOtherMs and summarizeCanvasDiagnostics report exact per-round frameGapP95, cross-round median/p95, and honest mainThreadOtherMs', () => {
  assert.equal(deriveMainThreadOtherMs({ taskMs: 120.4, scriptMs: 70.1, styleMs: 15.2, layoutMs: 10.1 }), 25)
  assert.equal(deriveMainThreadOtherMs({ taskMs: 50, scriptMs: 40, styleMs: 10, layoutMs: 5 }), 0)
  assert.equal(deriveMainThreadOtherMs(null), null)

  const samples = [
    { frameP95Ms: 12.4, mountedNodes: 200, visibleEdges: 98, mountedEdges: 100, edgeRerenders: 320, distinctTouchedEdges: 40, measurementCount: 14, jsMs: 42.1, mainThreadOtherMs: 8.5 },
    { frameP95Ms: 18.2, mountedNodes: 200, visibleEdges: 100, mountedEdges: 100, edgeRerenders: 340, distinctTouchedEdges: 40, measurementCount: 16, jsMs: 48.0, mainThreadOtherMs: 10.2 },
    { frameP95Ms: 15.0, mountedNodes: 200, visibleEdges: 99, mountedEdges: 100, edgeRerenders: 330, distinctTouchedEdges: 40, measurementCount: 15, jsMs: 45.5, mainThreadOtherMs: 9.1 },
    { frameP95Ms: 24.6, mountedNodes: 200, visibleEdges: 100, mountedEdges: 100, edgeRerenders: 360, distinctTouchedEdges: 40, measurementCount: 18, jsMs: 55.2, mainThreadOtherMs: 12.0 },
    { frameP95Ms: 16.8, mountedNodes: 200, visibleEdges: 100, mountedEdges: 100, edgeRerenders: 335, distinctTouchedEdges: 40, measurementCount: 15, jsMs: 46.2, mainThreadOtherMs: 9.4 },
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
  assert.equal(diag.mainThreadOtherMs, 9.4)
  assert.equal('paintMs' in diag, false)
})

test('star hub strict targeting never falls back to an ordinary node when requiredNodeId is missing, outside safe area, or occluded', () => {
  const calmFree = { left: 48, top: 60, right: 1200, bottom: 868 }
  const ordinaryNode = { id: 'canvas-perf-image-0', left: 300, top: 200, right: 460, bottom: 290, width: 160, height: 90 }
  const hubNode = { id: 'canvas-perf-image-102', left: 520, top: 260, right: 680, bottom: 350, width: 160, height: 90 }
  const offscreenHub = { id: 'canvas-perf-image-102', left: 10, top: 10, right: 30, bottom: 30, width: 20, height: 20 }

  // 1. Missing required hub fails closed even when ordinary node is grabbable
  const missing = pickTargetNodeGrabPoint({
    nodes: [ordinaryNode],
    calmFree,
    requiredNodeId: 'canvas-perf-image-102',
    hitTest: () => ({ nodeId: 'canvas-perf-image-0' }),
  })
  assert.equal(missing.blocked, true)
  assert.equal(missing.via, 'missing-required-node:canvas-perf-image-102')

  // 2. Required hub outside calmFree fails closed without falling back to ordinaryNode
  const outside = pickTargetNodeGrabPoint({
    nodes: [ordinaryNode, offscreenHub],
    calmFree,
    requiredNodeId: 'canvas-perf-image-102',
    hitTest: () => ({ nodeId: 'canvas-perf-image-0' }),
  })
  assert.equal(outside.blocked, true)
  assert.equal(outside.via, 'required-node-outside-safe-area:canvas-perf-image-102')

  // 3. Occluded required hub (e.g. another node or floating toolbar on top) fails closed
  const occluded = pickTargetNodeGrabPoint({
    nodes: [ordinaryNode, hubNode],
    calmFree,
    requiredNodeId: 'canvas-perf-image-102',
    hitTest: () => ({ nodeId: 'canvas-perf-image-0' }),
  })
  assert.equal(occluded.blocked, true)
  assert.equal(occluded.via, 'blocked-required-node:canvas-perf-image-102:other-node:canvas-perf-image-0')

  // 4. Candidate builder emits ONLY the required node when requiredNodeId is set
  const built = buildTargetNodeCandidates([ordinaryNode, hubNode], calmFree, { requiredNodeId: 'canvas-perf-image-102' })
  assert.equal(built.missingRequired, false)
  assert.ok(built.candidates.length > 0)
  assert.ok(built.candidates.every((candidate) => candidate.id === 'canvas-perf-image-102'))

  // 5. Positive case: grabbable hub succeeds and hits the exact hub id
  const hitHub = pickTargetNodeGrabPoint({
    nodes: [ordinaryNode, hubNode],
    calmFree,
    requiredNodeId: 'canvas-perf-image-102',
    hitTest: (_x, _y, candidate) => ({ nodeId: candidate.id }),
  })
  assert.equal(hitHub.blocked, undefined)
  assert.equal(hitHub.nodeId, 'canvas-perf-image-102')
  assert.equal(hitHub.radius, DEFAULT_DRAG_RADIUS_PX)

  // 6. Control group (requiredNodeId: null) still grabs an ordinary node
  const control = pickTargetNodeGrabPoint({
    nodes: [ordinaryNode],
    calmFree,
    requiredNodeId: null,
    hitTest: (_x, _y, candidate) => ({ nodeId: candidate.id }),
  })
  assert.equal(control.nodeId, 'canvas-perf-image-0')
})

test('scenario preconditions enforce exact 200-node select-all, exact 200-node group membership, and tight low-zoom target', () => {
  // Select-all rejects partial selection (e.g. 2/200 or 199/200) and missing store bridge
  const noStore = validateSelectionPrecondition({
    scenario: 'drag-nodes-all',
    want: 200,
    nodeTotal: 200,
    canvasState: { hasStore: false, selectedCount: null, totalNodes: null },
    exact: true,
  })
  assert.equal(noStore.ok, false)

  const onlyTwo = validateSelectionPrecondition({
    scenario: 'drag-nodes-all',
    want: 200,
    nodeTotal: 200,
    canvasState: { hasStore: true, totalNodes: 200, selectedCount: 2 },
    exact: true,
  })
  assert.equal(onlyTwo.ok, false)

  const exactAll = validateSelectionPrecondition({
    scenario: 'drag-nodes-all',
    want: 200,
    nodeTotal: 200,
    canvasState: { hasStore: true, totalNodes: 200, selectedCount: 200 },
    exact: true,
  })
  assert.equal(exactAll.ok, true)
  assert.equal(exactAll.selectedCount, 200)

  // Group-frame-200 rejects a group with fewer than 200 members or missing DOM box
  const shortGroup = validateGroupFramePrecondition({
    scenario: 'drag-group-frame-200',
    want: 200,
    nodeTotal: 200,
    expectedMembers: 200,
    beforeGroupIds: new Set(),
    canvasState: {
      hasStore: true,
      groups: [{ id: 'g-1', memberCount: 180 }],
      domGroupIds: ['g-1'],
    },
  })
  assert.equal(shortGroup.ok, false)

  const missingDomGroup = validateGroupFramePrecondition({
    scenario: 'drag-group-frame-200',
    want: 200,
    nodeTotal: 200,
    expectedMembers: 200,
    beforeGroupIds: new Set(),
    canvasState: {
      hasStore: true,
      groups: [{ id: 'g-1', memberCount: 200 }],
      domGroupIds: [],
    },
  })
  assert.equal(missingDomGroup.ok, false)

  const validGroup200 = validateGroupFramePrecondition({
    scenario: 'drag-group-frame-200',
    want: 200,
    nodeTotal: 200,
    expectedMembers: 200,
    beforeGroupIds: new Set(['g-old']),
    canvasState: {
      hasStore: true,
      totalNodes: 200,
      groups: [{ id: 'g-old', memberCount: 5 }, { id: 'g-200', memberCount: 200 }],
      domGroupIds: ['g-old', 'g-200'],
    },
  })
  assert.equal(validGroup200.ok, true)
  assert.equal(validGroup200.groupId, 'g-200')
  assert.equal(validGroup200.memberCount, 200)

  // drag-group-frame-200 MUST reject scales < 200 (I60, I150) rather than accepting 60/60 or 150/150
  const i60Selection = validateSelectionPrecondition({
    scenario: 'drag-group-frame-200',
    want: 200,
    nodeTotal: 60,
    canvasState: { hasStore: true, totalNodes: 60, selectedCount: 60 },
    exact: true,
  })
  assert.equal(i60Selection.ok, false)

  const i60Group = validateGroupFramePrecondition({
    scenario: 'drag-group-frame-200',
    want: 200,
    nodeTotal: 60,
    expectedMembers: 60,
    beforeGroupIds: new Set(),
    canvasState: {
      hasStore: true,
      totalNodes: 60,
      groups: [{ id: 'g-60', memberCount: 60 }],
      domGroupIds: ['g-60'],
    },
  })
  assert.equal(i60Group.ok, false)
  assert.match(i60Group.reason, /60.*200|200/)

  const i150Selection = validateSelectionPrecondition({
    scenario: 'drag-group-frame-200',
    want: 200,
    nodeTotal: 150,
    canvasState: { hasStore: true, totalNodes: 150, selectedCount: 150 },
    exact: true,
  })
  assert.equal(i150Selection.ok, false)

  const i150Group = validateGroupFramePrecondition({
    scenario: 'drag-group-frame-200',
    want: 200,
    nodeTotal: 150,
    expectedMembers: 150,
    beforeGroupIds: new Set(),
    canvasState: {
      hasStore: true,
      totalNodes: 150,
      groups: [{ id: 'g-150', memberCount: 150 }],
      domGroupIds: ['g-150'],
    },
  })
  assert.equal(i150Group.ok, false)
  assert.match(i150Group.reason, /150.*200|200/)

  // drag-group-frame-200 on a larger scale (e.g. I300) still requires exact 200 members
  const i300ShortGroup = validateGroupFramePrecondition({
    scenario: 'drag-group-frame-200',
    want: 200,
    nodeTotal: 300,
    expectedMembers: 150,
    beforeGroupIds: new Set(),
    canvasState: {
      hasStore: true,
      totalNodes: 300,
      groups: [{ id: 'g-150', memberCount: 150 }],
      domGroupIds: ['g-150'],
    },
  })
  assert.equal(i300ShortGroup.ok, false)

  // drag-group-frame-60 on I150 remains valid for >= expectedMembers
  const validGroup60 = validateGroupFramePrecondition({
    scenario: 'drag-group-frame-60',
    want: 60,
    nodeTotal: 150,
    expectedMembers: 58,
    beforeGroupIds: new Set(),
    canvasState: {
      hasStore: true,
      totalNodes: 150,
      groups: [{ id: 'g-60', memberCount: 58 }],
      domGroupIds: ['g-60'],
    },
  })
  assert.equal(validGroup60.ok, true)
  assert.equal(validGroup60.memberCount, 58)

  // Low-zoom enforces tight tolerance around target zoom
  assert.equal(validateLowZoomReached({ targetZoom: 0.21, actualZoom: 0.21 }).ok, true)
  assert.equal(validateLowZoomReached({ targetZoom: 0.21, actualZoom: 0.2 }).ok, true)
  assert.equal(validateLowZoomReached({ targetZoom: 0.21, actualZoom: 0.21 + LOW_ZOOM_TOLERANCE + 0.01 }).ok, false)
  assert.equal(validateLowZoomReached({ targetZoom: 0.21, actualZoom: 0.35 }).ok, false)
  assert.equal(validateLowZoomReached({ targetZoom: 0.21, actualZoom: null }).ok, false)
})

test('validateRoundCompleteness rejects incomplete rounds across all scenarios (fail closed on < requestedRuns)', () => {
  // 1 of 5 valid rounds MUST fail closed
  const partial = validateRoundCompleteness({
    scale: 'I200',
    scenario: 'drag-selection-overlay',
    requestedRuns: 5,
    completedRuns: 1,
    roundFailures: [
      { runIndex: 1, reason: '选区罩子抓手被挡' },
      { runIndex: 2, reason: '没有采到帧' },
      { runIndex: 3, reason: '选区罩子抓手被挡' },
      { runIndex: 4, reason: '选区罩子抓手被挡' },
    ],
  })
  assert.equal(partial.ok, false)
  assert.match(partial.reason, /1\/5/)

  // 0 of 5 rounds MUST fail closed
  const empty = validateRoundCompleteness({
    scale: 'I200STAR60',
    scenario: 'drag-nodes-1',
    requestedRuns: 5,
    completedRuns: 0,
    roundFailures: [{ runIndex: 0, reason: 'missing-required-node:canvas-perf-image-102' }],
  })
  assert.equal(empty.ok, false)

  // Launch error MUST fail closed even if samples reached count
  const errored = validateRoundCompleteness({
    scale: 'I200',
    scenario: 'drag-nodes-all',
    requestedRuns: 5,
    completedRuns: 5,
    launchError: '低缩放前提未满足',
  })
  assert.equal(errored.ok, false)

  // Positive case: exact requestedRuns with no launch error passes
  const complete = validateRoundCompleteness({
    scale: 'I200',
    scenario: 'drag-selection-overlay',
    requestedRuns: 5,
    completedRuns: 5,
  })
  assert.equal(complete.ok, true)
})

test('zero/one-frame rounds without valid frame gaps are rejected before counting as completed runs (1 valid + 4 invalid fails closed)', () => {
  assert.equal(validateRoundSample(null).ok, false)
  assert.equal(validateRoundSample({ frames: 0, frameP95Ms: null }).ok, false)
  assert.equal(validateRoundSample({ frames: 1, frameP95Ms: null }).ok, false)
  assert.equal(validateRoundSample({ frames: 1, frameP95Ms: 16.6 }).ok, false)
  assert.equal(validateRoundSample({ frames: 12, frameP95Ms: null }).ok, false)
  assert.equal(validateRoundSample({ frames: 12, frameP95Ms: Number.NaN }).ok, false)
  assert.equal(validateRoundSample({ frames: 2, frameP95Ms: 16.6 }).ok, true)

  const roundSummaries = [
    { frames: 120, frameP95Ms: 18.2 },
    { frames: 0, frameP95Ms: null },
    { frames: 1, frameP95Ms: null },
    { frames: 0, frameP95Ms: Number.NaN },
    { frames: 1, frameP95Ms: 16.6 },
  ]

  // Pre-filtered loop path (same as canvas-scale-bench.mjs): invalid rounds never increment samples
  const accepted = []
  const roundFailures = []
  roundSummaries.forEach((summary, runIndex) => {
    const check = validateRoundSample(summary)
    if (check.ok) accepted.push(summary)
    else roundFailures.push({ runIndex, reason: check.reason })
  })
  assert.equal(accepted.length, 1)
  assert.equal(roundFailures.length, 4)

  const loopCompleteness = validateRoundCompleteness({
    scale: 'I200',
    scenario: 'drag-selection-overlay',
    requestedRuns: 5,
    completedRuns: accepted.length,
    samples: accepted,
    roundFailures,
  })
  assert.equal(loopCompleteness.ok, false)
  assert.equal(loopCompleteness.validRuns, 1)
  assert.match(loopCompleteness.reason, /1\/5/)

  // Defense-in-depth: even if unfiltered rounds are passed directly to validateRoundCompleteness, it fails closed
  const directCompleteness = validateRoundCompleteness({
    scale: 'I200',
    scenario: 'drag-selection-overlay',
    requestedRuns: 5,
    completedRuns: roundSummaries.length,
    samples: roundSummaries,
  })
  assert.equal(directCompleteness.ok, false)
  assert.equal(directCompleteness.validRuns, 1)
  assert.match(directCompleteness.reason, /1\/5/)

  // Positive control: 5 valid rounds with >= 2 frames and finite frameP95Ms pass
  const validFive = Array.from({ length: 5 }, (_, idx) => ({ frames: 100 + idx, frameP95Ms: 17.5 + idx * 0.2 }))
  const okFive = validateRoundCompleteness({
    scale: 'I200',
    scenario: 'drag-selection-overlay',
    requestedRuns: 5,
    completedRuns: validFive.length,
    samples: validFive,
  })
  assert.equal(okFive.ok, true)
  assert.equal(okFive.validRuns, 5)
})

test('summarize-scale-results deduplication preserves both regular I200 and low-zoom I200 rows without key collision', () => {
  const sample = {
    elapsedMs: 2000,
    frames: 120,
    frameP50Ms: 16.6,
    frameP95Ms: 18.0,
    cdpTaskMs: 300,
    cdpScriptMs: 180,
    cdpStyleMs: 30,
    cdpLayoutMs: 20,
    cdpLayoutCount: 10,
    domFlushes: 120,
    nodeStyleWrites: 2400,
    medianTouchedPerFlush: 20,
    subtreeMutations: 2400,
    jsHeapMb: 90,
  }
  const regularPayload = {
    label: 'perf-scenarios-canvas-drag-200-edges-100',
    machineDetails: { cpuModel: 'TestCPU', cpus: 8, memoryGb: 32, platform: 'darwin', build: 'dist' },
    results: [{
      scale: 'I200',
      scenario: 'drag-selection-overlay',
      nodes: 200,
      selected: 20,
      viewport: { zoom: 0.42, mountedNodes: 200 },
      runs: 5,
      fps: 60,
      frameP50Ms: 16.6,
      frameP95Ms: 18.0,
      crossRoundMedianFrameGapP95: 18.0,
      perRoundFrameGapP95: [17.8, 18.0, 18.2, 17.9, 18.1],
      frameMaxMs: 21.0,
      jsMs: 180,
      mainThreadOtherMs: 70,
      longTasks: 0,
      longTaskMaxMs: 0,
      loadAvg1: 1.2,
      samples: [sample],
    }],
  }
  const lowZoomPayload = {
    label: 'perf-scenarios-canvas-drag-200-low-zoom',
    lowZoom: 0.21,
    machineDetails: regularPayload.machineDetails,
    results: [{
      scale: 'I200',
      scenario: 'drag-selection-overlay',
      lowZoom: 0.21,
      nodes: 200,
      selected: 20,
      viewport: { zoom: 0.21, mountedNodes: 200 },
      runs: 5,
      fps: 58,
      frameP50Ms: 17.2,
      frameP95Ms: 22.4,
      crossRoundMedianFrameGapP95: 22.4,
      perRoundFrameGapP95: [22.0, 22.4, 22.6, 22.1, 22.5],
      frameMaxMs: 27.0,
      jsMs: 210,
      mainThreadOtherMs: 85,
      longTasks: 0,
      longTaskMaxMs: 0,
      loadAvg1: 1.3,
      samples: [sample],
    }],
  }
  const lowZoomFewerRunsPayload = {
    ...lowZoomPayload,
    results: [{ ...lowZoomPayload.results[0], runs: 3, frameP95Ms: 99.9 }],
  }

  assert.equal(scaleResultVariant(regularPayload.results[0], regularPayload), 'default')
  assert.equal(scaleResultVariant(lowZoomPayload.results[0], lowZoomPayload), 'low-zoom:0.21')
  assert.notEqual(
    scaleResultDedupKey(regularPayload.results[0], regularPayload),
    scaleResultDedupKey(lowZoomPayload.results[0], lowZoomPayload),
  )

  const merged = mergeScaleResultPayloads([regularPayload, lowZoomFewerRunsPayload, lowZoomPayload])
  assert.equal(merged.rows.length, 2)
  const regularRow = merged.rows.find((row) => row.variant === 'default')
  const lowZoomRow = merged.rows.find((row) => row.variant === 'low-zoom:0.21')
  assert.ok(regularRow)
  assert.ok(lowZoomRow)
  assert.equal(regularRow.frameP95Ms, 18.0)
  assert.equal(lowZoomRow.runs, 5)
  assert.equal(lowZoomRow.frameP95Ms, 22.4)

  // End-to-end CLI verification on tests/perf/summarize-scale-results.mjs
  const tempDir = makeTempDir('nomi-summarize-scale-test-')
  try {
    const fileA = path.join(tempDir, 'a.json')
    const fileB = path.join(tempDir, 'b.json')
    fs.writeFileSync(fileA, JSON.stringify(regularPayload))
    fs.writeFileSync(fileB, JSON.stringify(lowZoomPayload))
    const stdout = execFileSync(process.execPath, [path.join(repoRoot, 'tests/perf/summarize-scale-results.mjs'), fileA, fileB], {
      encoding: 'utf8',
    })
    assert.match(stdout, /\| `drag-selection-overlay` \| I200 \|/)
    assert.match(stdout, /\| `drag-selection-overlay` \| I200 \(low-zoom:0\.21\) \|/)
    assert.match(stdout, /JS\/其它忙 ms/)
    assert.doesNotMatch(stdout, /JS\/绘制 ms/)
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true })
  }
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
