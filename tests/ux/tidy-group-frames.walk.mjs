import { makeTempDir } from '../../scripts/_test-temp.mjs'
// 整理画布 × 分组框走查（F5 2026-12-13）：真实 Electron + 持久化画布 + 仓库登记的真实 AI 视频 / 抽帧。
// 框里图片 → 视频，框外两个文本 + 一个空图片，点「整理画布」：框与成员整块走，框外的不进框。
// 不调用供应商、不触发付费生成。
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

import { launchNomiApp } from './_launchApp.mjs'
import { buildWorld } from './_world.mjs'
import { expect, screenshotSettled } from './_assert.mjs'
import { waitForCanvasViewportSettled } from './_canvasHit.mjs'
import { canvasFitViewButton, switchWorkspace } from './_shell.mjs'

const require = createRequire(import.meta.url)
const ffmpeg = require('@ffmpeg-installer/ffmpeg').path
const ffprobe = require('@ffprobe-installer/ffprobe').path
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const sourceVideo = path.join(repoRoot, 'tests/ux/fixtures/canvas-follow-hand-1080p15.mp4')
const outputDir = process.env.NOMI_WALK_OUT_DIR || path.join(repoRoot, 'tests/ux/shots/tidy-group-frames')
if (!fs.existsSync(sourceVideo)) throw new Error(`真实视频缺失：${sourceVideo}`)
fs.rmSync(outputDir, { recursive: true, force: true })
fs.mkdirSync(outputDir, { recursive: true })

const temp = makeTempDir('nomi-tidy-group-frames-')
const projectId = 'tidy-group-frames'
const projectRoot = path.join(temp, 'seed', projectId)
const importedDir = path.join(projectRoot, 'assets', 'imported')
fs.mkdirSync(path.join(projectRoot, '.nomi'), { recursive: true })
fs.mkdirSync(importedDir, { recursive: true })
const videoFile = path.join(importedDir, 'real-ai-shot.mp4')
const imageFile = path.join(importedDir, 'real-ai-shot-frame.png')
fs.copyFileSync(sourceVideo, videoFile)
require('node:child_process').execFileSync(ffmpeg, [
  '-hide_banner',
  '-loglevel',
  'error',
  '-y',
  '-ss',
  '0.5',
  '-i',
  sourceVideo,
  '-frames:v',
  '1',
  imageFile,
])
const mediaGeometry = (file) => {
  const output = require('node:child_process').execFileSync(
    ffprobe,
    ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'json', file],
    { encoding: 'utf8' },
  )
  const stream = JSON.parse(output).streams?.[0]
  if (!Number.isFinite(stream?.width) || !Number.isFinite(stream?.height))
    throw new Error(`真实媒体尺寸探测失败：${file}`)
  return { width: stream.width, height: stream.height, aspectRatio: stream.width / stream.height }
}
const imageGeometry = mediaGeometry(imageFile)
const videoGeometry = mediaGeometry(videoFile)
const localUrl = (relative) =>
  `nomi-local://asset/${encodeURIComponent(projectId)}/${relative.split('/').map(encodeURIComponent).join('/')}`
const videoUrl = localUrl('assets/imported/real-ai-shot.mp4')
const imageUrl = localUrl('assets/imported/real-ai-shot-frame.png')
const size = { width: 300, height: 240 }
const imageMeta = {
  imageWidth: imageGeometry.width,
  imageHeight: imageGeometry.height,
  imageAspectRatio: imageGeometry.aspectRatio,
}
const videoMeta = {
  videoWidth: videoGeometry.width,
  videoHeight: videoGeometry.height,
  videoAspectRatio: videoGeometry.aspectRatio,
}
const nodes = [
  {
    id: 'in-image',
    kind: 'image',
    title: '框内图片',
    categoryId: 'shots',
    shotIndex: 1,
    position: { x: 260, y: 300 },
    size,
    status: 'success',
    groupId: 'g1',
    meta: imageMeta,
    result: { id: 'in-image-r', type: 'image', url: imageUrl, thumbnailUrl: imageUrl, createdAt: 1 },
  },
  {
    id: 'in-video',
    kind: 'video',
    title: '框内视频',
    categoryId: 'shots',
    shotIndex: 2,
    position: { x: 640, y: 300 },
    size,
    status: 'success',
    groupId: 'g1',
    meta: videoMeta,
    result: { id: 'in-video-r', type: 'video', url: videoUrl, thumbnailUrl: imageUrl, createdAt: 1 },
  },
  { id: 'out-text-1', kind: 'text', title: '框外文本一', categoryId: 'shots', position: { x: 1200, y: 120 } },
  { id: 'out-text-2', kind: 'text', title: '框外文本二', categoryId: 'shots', position: { x: 1200, y: 520 } },
  { id: 'out-empty', kind: 'image', title: '框外空图片', categoryId: 'shots', position: { x: 1650, y: 120 }, size },
]
const frameBounds = { x: 236, y: 180, w: 748, h: 420 }
const group = {
  id: 'g1',
  name: '分组',
  categoryId: 'shots',
  nodeIds: ['in-image', 'in-video'],
  frameBounds,
  createdAt: 1,
  updatedAt: 1,
}
const edges = [{ id: 'e1', source: 'in-image', target: 'in-video', mode: 'reference' }]
const payload = {
  workbenchDocument: null,
  timeline: {
    version: 1,
    fps: 30,
    scale: 1,
    playheadFrame: 0,
    tracks: [
      { id: 'imageTrack', type: 'image', label: '图片轨', clips: [] },
      { id: 'videoTrack', type: 'video', label: '视频轨', clips: [] },
    ],
  },
  generationCanvas: { nodes, edges, groups: [group], selectedNodeIds: [], canvasZoom: 1, canvasPan: { x: 0, y: 0 } },
  storyboardPlan: null,
  storyboardPlanCommitted: false,
}
const projectName = '整理画布分组走查'
// 每轮一个全新的世界：第二轮不吃第一轮整理后的存档
const seedWorld = (tag) => {
  const world = buildWorld({ rootDir: path.join(temp, tag), builtinSeeds: false, projects: [] })
  const root = path.join(world.projectsDir, projectId)
  fs.cpSync(projectRoot, root, { recursive: true })
  const project = {
    id: projectId,
    name: projectName,
    version: 2,
    createdAt: 1,
    updatedAt: 1,
    savedAt: 1,
    revision: 1,
    lastKnownRootPath: root,
    payload,
  }
  fs.writeFileSync(path.join(root, '.nomi', 'project.json'), JSON.stringify(project, null, 2))
  return world
}

const measure = (win) =>
  win.evaluate(() => {
    const rect = (el) => {
      const r = el.getBoundingClientRect()
      return { l: r.left, t: r.top, r: r.right, b: r.bottom }
    }
    const box = document.querySelector('[data-group-id="g1"]')
    return {
      frame: box ? rect(box) : null,
      nodes: Object.fromEntries(
        [...document.querySelectorAll('[data-node-id]')].map((n) => [n.getAttribute('data-node-id'), rect(n)]),
      ),
    }
  })
const inside = (a, f) => a.l >= f.l - 1 && a.r <= f.r + 1 && a.t >= f.t - 1 && a.b <= f.b + 1
const overlaps = (a, f) => a.l < f.r && f.l < a.r && a.t < f.b && f.t < a.b

for (const { locale, theme, tag } of [
  { locale: 'zh-CN', theme: 'light', tag: 'zh-light' },
  { locale: 'en', theme: 'dark', tag: 'en-dark' },
]) {
  const world = seedWorld(tag)
  const { app, win } = await launchNomiApp({
    name: `tidy-group-frames-${tag}`,
    world,
    settleMs: 0,
    initialLocalStorage: {
      'nomi:locale:v1': locale,
      'nomi-color-scheme': theme,
      'nomi:splash:v1': 'seen',
      'nomi:journey-tour:v1': 'seen',
    },
  })
  try {
    await win.locator('[data-project-card]', { hasText: projectName }).first().dblclick()
    await win.locator('[data-shell-content]').waitFor({ state: 'visible' })
    await switchWorkspace(win, 'generation')
    await canvasFitViewButton(win).click()
    await waitForCanvasViewportSettled(win)
    await expect(win.locator('[data-node-id]')).toHaveCount(5)
    await expect.poll(() => win.locator('[data-node-id] img').count()).toBeGreaterThanOrEqual(2)
    const before = await measure(win)
    await screenshotSettled(win, { path: path.join(outputDir, `${tag}-01-before-tidy.png`) })
    await win.locator('[data-view-option="tidy"]').click()
    await waitForCanvasViewportSettled(win)
    await canvasFitViewButton(win).click()
    await waitForCanvasViewportSettled(win)
    await win.mouse.move(8, 8)
    const after = await measure(win)
    await screenshotSettled(win, { path: path.join(outputDir, `${tag}-02-after-tidy.png`) })
    const members = ['in-image', 'in-video']
    const outsiders = ['out-text-1', 'out-text-2', 'out-empty']
    const facts = {
      tag,
      membersInsideFrameBefore: members.every((id) => inside(before.nodes[id], before.frame)),
      membersInsideFrameAfter: members.every((id) => inside(after.nodes[id], after.frame)),
      outsidersOverlapFrameAfter: outsiders.filter((id) => overlaps(after.nodes[id], after.frame)),
      frameMoved: Math.abs(after.frame.l - before.frame.l) + Math.abs(after.frame.t - before.frame.t) > 1,
      memberGapBefore:
        (before.nodes['in-video'].l - before.nodes['in-image'].l) /
        (before.nodes['in-image'].r - before.nodes['in-image'].l),
      memberGapAfter:
        (after.nodes['in-video'].l - after.nodes['in-image'].l) /
        (after.nodes['in-image'].r - after.nodes['in-image'].l),
    }
    fs.writeFileSync(path.join(outputDir, `${tag}-facts.json`), JSON.stringify({ facts, before, after }, null, 2))
    console.log(JSON.stringify(facts))
    if (!facts.membersInsideFrameBefore) throw new Error('种子不对：成员一开始就不在框里')
    if (!facts.membersInsideFrameAfter) throw new Error('整理后成员被拆出了分组框')
    if (facts.outsidersOverlapFrameAfter.length)
      throw new Error(`整理后框外节点被排进了框里：${facts.outsidersOverlapFrameAfter}`)
    if (Math.abs(facts.memberGapAfter - facts.memberGapBefore) > 0.05)
      throw new Error('整理后框内成员相对位置变了（被拆开）')
  } finally {
    await app.close()
  }
}
fs.rmSync(temp, { recursive: true, force: true })
console.log('✅ 整理画布 × 分组框走查完成 →', outputDir)
