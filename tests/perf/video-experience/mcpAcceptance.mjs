import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { require as load } from 'tsx/cjs/api'
import { cleanupTestTemp } from '../../../scripts/_test-temp.mjs'
import { launchNomiApp } from '../../ux/_launchApp.mjs'
import { assertBuilt, parseToolResult, spawnMcpStdioClient } from '../../ux/_mcpJourney.mjs'
import { buildWorld } from '../../ux/_world.mjs'
import { fixture } from './fixtures.mjs'
import { decodeImageBufferToRgb, measureRgbMae, sequentialRgb } from './independentOracle.mjs'

const projectId = 'positive-av-preview'
const clipId = 'positive-clip'

function seedProject(projectsDir) {
  const { createDefaultTimeline, saveTimeline } = load('../../../src/workbench/timeline/kernel/timelineSavedForm.ts', import.meta.url)
  const timeline = saveTimeline(createDefaultTimeline(), null)
  timeline.fps = 24
  const root = path.join(projectsDir, projectId)
  const imported = path.join(root, 'assets', 'imported')
  fs.mkdirSync(imported, { recursive: true })
  fs.mkdirSync(path.join(root, '.nomi'), { recursive: true })
  fs.copyFileSync(fixture, path.join(imported, 'video.mp4'))
  timeline.tracks.find(t => t.type === 'video').clips.push({
    id: clipId, type: 'video', sourceNodeId: 'source', label: 'Video', startFrame: 0, endFrame: 24,
    frameCount: 360, offsetStartFrame: 48, offsetEndFrame: 288, url: `nomi-local://asset/${projectId}/assets/imported/video.mp4`,
  })
  const payload = { timeline, generationCanvas: { nodes: [], edges: [], groups: [], selectedNodeIds: [] },
    workbenchDocument: null, storyboardPlan: null, storyboardPlanCommitted: false }
  const project = { id: projectId, name: projectId, version: 2, createdAt: 1, updatedAt: 1,
    savedAt: 1, revision: 1, ...payload, payload }
  for (const name of ['project.json', '.nomi/project.json']) fs.writeFileSync(path.join(root, name), JSON.stringify(project))
}

async function exercise(ctx, mcp, leaseHandle) {
  const { createTimelineLaneTools } = load('../../../electron/agentLane/laneTimelineTools.ts', import.meta.url)
  const { previewResultSchema, splitPreview } = load('../../../electron/shared/agentCapabilities/timelineRead.ts', import.meta.url)
  const { FILM_IMAGE_MAX_BASE64, filmSheetLayout } = load('../../../electron/shared/agentCapabilities/filmSheet.ts', import.meta.url)
  const { timelineTimecodePrecise } = load('../../../src/workbench/timeline/timelineTimecode.ts', import.meta.url)
  const read = args => mcp.callToolOrThrow('nomi_read', { leaseHandle, ...args })
  const revisionNow = async () => (await read({ target: 'timeline' })).structuredContent.revision
  /** 外部那条：图单独一块，其余和应用内的一字不差。 */
  async function lookOutside(range) {
    ctx.signal.throwIfAborted()
    const response = await read({ target: 'timeline_picture', ...range })
    const images = response.content.filter(block => block.type === 'image')
    assert.equal(images.length, 1)
    const [image] = images
    assert.ok(!JSON.stringify(response.structuredContent).includes(image.data))
    assert.ok(response.content.filter(b => b.type === 'text').every(b => !b.text.includes(image.data)))
    const { picture, ...rest } = response.structuredContent
    return { facts: splitPreview(previewResultSchema.parse({ ...rest, picture: { ...picture, image } })).metadata, image }
  }
  // Use the real Agent tool with a lease-backed port. Each invocation issues its own live read.
  const tool = createTimelineLaneTools({ read: async ({ operation, ...range }) => {
    assert.equal(operation, 'preview_timeline')
    const { facts, image } = await lookOutside(range)
    return previewResultSchema.parse({ ...facts, picture: { ...facts.picture, image } })
  } }).find(t => t.name === 'preview_timeline')
  assert.ok(tool)
  const revision = await revisionNow()
  const samples = []
  /** 问哪几帧，图上就得是素材里对应的那几张。 */
  async function inspect(range, expectedRevision, sourceShift) {
    const direct = await lookOutside(range)
    const lane = await tool.execute(range, { toolCallId: 'look-' + range.startFrame, signal: ctx.signal })
    assert.ok(lane.ok && lane.images?.length === 1 && !lane.text.includes(lane.images[0].data))
    const agent = { facts: JSON.parse(lane.text), image: lane.images[0] }
    assert.deepEqual(agent, direct, 'inside_and_outside_differ')
    const { facts, image } = direct
    assert.deepEqual([facts.projectId, facts.revision, facts.aspectRatio, facts.startFrame, facts.endFrame],
      [projectId, expectedRevision, '16:9', range.startFrame ?? 0, range.endFrame ?? 24])
    // 干净的真素材：一处都不许报坏，也不许没看过。
    const time = [facts.startFrame, facts.endFrame].map(frame => timelineTimecodePrecise(frame, 24)).join('-')
    assert.deepEqual(facts.findings, [{ clipId, startFrame: facts.startFrame, endFrame: facts.endFrame, time, verdict: 'usable' }])
    const { cells, width, height } = facts.picture
    assert.ok(cells.length > 1 || facts.endFrame - facts.startFrame === 1, 'whole_film_needs_more_than_one_cell')
    assert.ok(image.data.length <= FILM_IMAGE_MAX_BASE64)
    const decoded = await decodeImageBufferToRgb(ctx.ffmpeg, Buffer.from(image.data, 'base64'), ctx.signal)
    assert.deepEqual([decoded.width, decoded.height], [width, height])
    const { at, cellWidth, cellHeight } = filmSheetLayout({ width: 1920, height: 1080 }, cells.length)
    const frames = [...new Set(cells.map(cell => cell.frame))]
    const references = await sequentialRgb(ctx, fixture, frames.map(frame => frame + sourceShift), { width: cellWidth, height: cellHeight })
    for (const [index, { frame }] of cells.entries()) {
      const { left, top } = at(index)
      const cell = Buffer.concat(Array.from({ length: cellHeight }, (_, row) => {
        const from = ((top + row) * width + left) * 3
        return decoded.rgb.subarray(from, from + cellWidth * 3)
      }))
      const rgbMae = measureRgbMae(cell, references[frames.indexOf(frame)])
      samples.push({ frame, revision: expectedRevision, rgbMae, jpegBytes: Math.round(image.data.length * 0.75) })
      assert.ok(rgbMae <= 6, 'preview_pixel_mismatch')
    }
    return image.data
  }
  const cached = await inspect({}, revision, 48)
  await inspect({ startFrame: 23, endFrame: 24 }, revision, 48)
  const plan = { planId: 'shift-source', baseRevision: revision, summary: 'Shift the source window by one second',
    operations: [{ kind: 'source-window', clipId, sourceStartFrame: 72, sourceEndFrame: 96 }] }
  for (const operation of ['preview', 'apply']) {
    await mcp.callToolOrThrow('nomi_timeline_edit', { leaseHandle, operation, plan }, { timeoutMs: 60000 })
  }
  const edited = await revisionNow()
  assert.notEqual(edited, revision)
  const refreshed = await inspect({}, edited, 72)
  assert.ok(cached !== refreshed, 'stale_cached_frame')
  return { status: 'passed', samples, projectId, cacheInvalidated: true, agentReadPort: 'MCP lease' }
}

export async function positiveLoop(ctx) {
  assertBuilt()
  const world = buildWorld({ projects: [] })
  const capabilityDir = path.join(world.rootDir, 'capability')
  fs.mkdirSync(capabilityDir, { recursive: true })
  const dirs = {
    tempRoot: world.rootDir,
    userDataDir: world.userDataDir,
    settingsDir: world.settingsDir,
    projectsDir: world.projectsDir,
    capabilityDir,
  }
  let gui, mcp, closing
  const close = async () => {
    try { await mcp?.terminate() }
    finally { await gui?.close() }
  }
  const abort = () => { closing = close().catch(error => { console.error('MCP cleanup', error.name) }) }
  try {
    seedProject(world.projectsDir)
    gui = await launchNomiApp({ name: 'video-experience', world, capabilityDir })
    ctx.signal.throwIfAborted()
    ctx.signal.addEventListener('abort', abort, { once: true })
    const { win } = gui
    await win.evaluate(id => { window.location.hash = '#/studio?projectId=' + id }, projectId)
    await win.locator('.generation-canvas-v2__stage').waitFor({ timeout: 30000 })
    const token = fs.readFileSync(path.join(capabilityDir, 'token'), 'utf8').trim()
    const proof = createHmac('sha256', token).update('nomi-mcp-client:v1:claude').digest('base64url')
    mcp = spawnMcpStdioClient({ ...dirs, clientInfo: { name: 'Claude Code video acceptance', version: 'e2e' },
      env: { NOMI_MCP_CLIENT: 'claude', NOMI_MCP_CLIENT_PROOF: proof } })
    assert.ok((await mcp.initialize())?.result)
    const result = await mcp.callToolOrThrow('nomi_read', { target: 'projects' })
    const row = result.structuredContent.nomiOutcome.projects.find(item => item.id === projectId)
    assert.ok(row?.projectSelectionHandle)
    const opened = await mcp.callToolOrThrow('nomi_session_open', { projectSelectionHandle: row.projectSelectionHandle })
    const { leaseHandle } = parseToolResult(opened).json
    assert.ok(leaseHandle)
    return await exercise(ctx, mcp, leaseHandle)
  } finally {
    ctx.signal.removeEventListener('abort', abort)
    try { await (closing ?? close()) }
    finally { cleanupTestTemp(dirs.tempRoot) }
  }
}
