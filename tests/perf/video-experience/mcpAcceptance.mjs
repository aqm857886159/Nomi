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
import { sequentialRgb } from './frameM2.mjs'
import { decodeImageBufferToRgb, measureRgbMae } from './independentOracle.mjs'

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
  const { previewResultSchema } = load('../../../electron/shared/agentCapabilities/timelineRead.ts', import.meta.url)
  const read = args => mcp.callToolOrThrow('nomi_read', { target: 'timeline', leaseHandle, ...args })
  async function readFrame(frame) {
    ctx.signal.throwIfAborted()
    const response = await read({ frame })
    const images = response.content.filter(block => block.type === 'image')
    assert.equal(images.length, 1)
    const [image] = images
    assert.ok(!JSON.stringify(response.structuredContent).includes(image.data))
    assert.ok(response.content.filter(b => b.type === 'text').every(b => !b.text.includes(image.data)))
    return previewResultSchema.parse({ ...response.structuredContent, image })
  }
  // Use the real Agent tool with a lease-backed port. Each invocation issues its own live read.
  const tool = createTimelineLaneTools({ read: async input => {
    assert.equal(input.operation, 'preview_timeline')
    return readFrame(input.frame)
  } }).find(t => t.name === 'preview_timeline')
  assert.ok(tool)
  const revision = (await read({})).structuredContent.revision
  const refs = await sequentialRgb(ctx, fixture, [48, 60, 71, 95])
  const samples = []
  async function inspect(frame, expectedRevision, reference) {
    const direct = await readFrame(frame)
    const lane = await tool.execute({ frame }, { toolCallId: 'preview-' + frame, signal: ctx.signal })
    assert.ok(lane.ok && lane.images?.length === 1 && !lane.text.includes(lane.images[0].data))
    const agent = previewResultSchema.parse({ ...JSON.parse(lane.text), image: lane.images[0] })
    for (const [entry, value] of [['nomi_read', direct], ['preview_timeline', agent]]) {
      assert.deepEqual([value.frame, value.projectId, value.revision, value.width, value.height, value.aspectRatio],
        [frame, projectId, expectedRevision, 768, 432, '16:9'])
      const bytes = Buffer.from(value.image.data, 'base64')
      assert.ok(bytes.length <= 393216)
      const decoded = await decodeImageBufferToRgb(ctx.ffmpeg, bytes, ctx.signal)
      assert.deepEqual([decoded.width, decoded.height], [value.width, value.height])
      const rgbMae = measureRgbMae(decoded.rgb, reference)
      samples.push({ entry, frame, revision: expectedRevision, rgbMae, jpegBytes: bytes.length })
      assert.ok(rgbMae <= 6, 'preview_pixel_mismatch')
    }
    return direct.image.data
  }
  await inspect(0, revision, refs[0])
  await inspect(12, revision, refs[1])
  const cached = await inspect(23, revision, refs[2])
  const plan = { planId: 'shift-source', baseRevision: revision, summary: 'Shift the source window by one second',
    operations: [{ kind: 'source-window', clipId, sourceStartFrame: 72, sourceEndFrame: 96 }] }
  for (const operation of ['preview', 'apply']) {
    await mcp.callToolOrThrow('nomi_timeline_edit', { leaseHandle, operation, plan }, { timeoutMs: 60000 })
  }
  const edited = (await read({})).structuredContent.revision
  assert.notEqual(edited, revision)
  const refreshed = await inspect(23, edited, refs[3])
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
