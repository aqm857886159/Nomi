import { makeTempDir } from '../../scripts/_test-temp.mjs'
// R13/R16: a creator reviews a rough cut and can tell what was trimmed,
// which authored transitions render, and which ones need revision.
// Zero-spend fixture: persisted timeline metadata only, no generation or media decoding.
// Run: pnpm run build && node tests/ux/timeline-visual-feedback.walk.mjs
import { launchNomiApp } from './_launchApp.mjs'
import { clickOrFail, expect, expectAbsent, proveProbe, screenshotSettled, DEFAULT_TIMEOUT_MS } from './_assert.mjs'
import { uiText } from './full-walk/invariants.mjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const shotsDir = path.join(repoRoot, 'tests/ux/shots/timeline-visual-feedback')
fs.mkdirSync(shotsDir, { recursive: true })

const root = makeTempDir('nomi-timeline-feedback-')
const userDataDir = path.join(root, 'user-data')
const settingsDir = path.join(root, 'settings')
const projectsDir = path.join(root, 'projects')
const capabilityDir = path.join(root, 'capability')
for (const dir of [userDataDir, settingsDir, projectsDir, capabilityDir]) fs.mkdirSync(dir, { recursive: true })

const projectId = 'timeline-feedback-walk'
const projectRoot = path.join(projectsDir, projectId)
const projectManifestDir = path.join(projectRoot, '.nomi')
fs.mkdirSync(projectManifestDir, { recursive: true })

const makeClip = (id, label, startFrame, endFrame, sourceFrames, offsetStartFrame = 0, offsetEndFrame = 0) => ({
  id,
  type: 'video',
  sourceNodeId: `node-${id}`,
  label,
  startFrame,
  endFrame,
  frameCount: sourceFrames,
  offsetStartFrame,
  offsetEndFrame,
})

const timeline = {
  version: 1,
  fps: 30,
  scale: 1.5,
  playheadFrame: 0,
  tracks: [
    { id: 'imageTrack', type: 'image', label: '图片轨', clips: [] },
    {
      id: 'videoTrack',
      type: 'video',
      label: '视频轨',
      clips: [
        makeClip('clip-a', '开场远景', 0, 120, 180, 20, 40),
        makeClip('clip-b', '推门近景', 120, 240, 120),
        makeClip('clip-c', '眼神反应', 240, 360, 150, 15, 15),
        makeClip('clip-d', '走入夜色', 390, 510, 120),
        makeClip('clip-e', '尾声', 510, 522, 30, 5, 5),
      ],
    },
    { id: 'audioTrack', type: 'audio', label: '音频轨', clips: [] },
  ],
  textClips: [],
  transitions: [
    { fromClipId: 'clip-a', toClipId: 'clip-b', type: 'dissolve', durationFrames: 12 },
    { fromClipId: 'clip-a', toClipId: 'clip-b', type: 'fade', durationFrames: 6 },
    { fromClipId: 'clip-b', toClipId: 'clip-c', type: 'match_cut', durationFrames: 8 },
    { fromClipId: 'clip-c', toClipId: 'clip-d', type: 'fade', durationFrames: 10 },
  ],
}

const workbenchDocument = {
  version: 1,
  title: '时间轴视觉反馈验收片',
  updatedAt: 1,
  contentJson: { type: 'doc', content: [] },
}
const generationCanvas = { nodes: [], edges: [], selectedNodeIds: [], groups: [] }
const payload = {
  workbenchDocument,
  timeline,
  generationCanvas,
  storyboardPlan: null,
  storyboardPlanCommitted: false,
}
const project = {
  id: projectId,
  name: '时间轴视觉反馈验收片',
  version: 2,
  createdAt: 1,
  updatedAt: 1,
  savedAt: 1,
  revision: 1,
  lastKnownRootPath: projectRoot,
  workbenchDocument,
  timeline,
  generationCanvas,
  payload,
}
fs.writeFileSync(path.join(projectRoot, 'project.json'), JSON.stringify(project, null, 2))
fs.writeFileSync(path.join(projectManifestDir, 'project.json'), JSON.stringify(project, null, 2))

const launched = await launchNomiApp({
  name: 'timeline-visual-feedback',
  userDataDir,
  settingsDir,
  projectsDir,
  capabilityDir,
  timeout: 300_000,
})
const { app } = launched
let win = launched.win
win.on('console', (message) => {
  if (message.type() === 'error') console.log(`[renderer:error] ${message.text()}`)
})
win.on('pageerror', (error) => console.log(`[renderer:pageerror] ${error.message}`))

async function resize(width, height) {
  const browserWindow = await app.browserWindow(win)
  await browserWindow.evaluate(
    (windowRef, bounds) => {
      windowRef.setBounds({ x: 0, y: 0, ...bounds })
      windowRef.center()
    },
    { width, height },
  )
  await win.waitForTimeout(300)
}

async function assertNoMetadataOverlap(label) {
  const collisions = await win.locator('.workbench-preview [data-track-type="video"]').evaluate((track) => {
    const rectangles = (selector) =>
      Array.from(track.querySelectorAll(selector)).map((element) => {
        const rect = element.getBoundingClientRect()
        return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom }
      })
    const intersects = (left, right) =>
      left.left < right.right && left.right > right.left && left.top < right.bottom && left.bottom > right.top
    const markers = rectangles('[data-timeline-transition]')
    const labels = rectangles('[data-clip-layer="head"]')
    return {
      markerMarker: markers.flatMap((marker, markerIndex) =>
        markers
          .slice(markerIndex + 1)
          .map((otherMarker, offset) =>
            intersects(marker, otherMarker) ? [markerIndex, markerIndex + offset + 1] : null,
          )
          .filter(Boolean),
      ),
      markerLabel: markers.flatMap((marker, markerIndex) =>
        labels
          .map((clipLabel, labelIndex) => (intersects(marker, clipLabel) ? [markerIndex, labelIndex] : null))
          .filter(Boolean),
      ),
    }
  })
  expect(collisions.markerMarker, `${label}: transition markers overlap each other`).toEqual([])
  expect(collisions.markerLabel, `${label}: transition markers cover clip labels`).toEqual([])
}

try {
  await win.evaluate(() => {
    localStorage.setItem('nomi-color-scheme', 'light')
    for (const key of ['nomi:splash:v1', 'nomi:journey-tour:v1', 'nomi:canvas-gesture-hint:v1']) {
      localStorage.setItem(key, 'seen')
    }
  })
  await win.reload()
  await resize(1440, 920)

  const projectCard = win.locator('[data-project-card="true"]').filter({ hasText: '时间轴视觉反馈验收片' }).first()
  await expect(projectCard, 'Fixture project card did not appear').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
  await projectCard.hover()
  await clickOrFail(projectCard.getByRole('button', { name: /继续创作/ }).first(), '打开时间轴视觉反馈验收片')
  await expect
    .poll(() => app.windows().some((candidate) => /[?&]projectId=/.test(candidate.url())), {
      message: 'Project window did not open',
      timeout: DEFAULT_TIMEOUT_MS,
    })
    .toBe(true)
  win = app.windows().find((candidate) => /[?&]projectId=/.test(candidate.url())) ?? win
  await win.waitForLoadState('domcontentloaded')
  await resize(1440, 920)
  const previewTab = win.locator('nav.nomi-stepper [data-mode="preview"]').first()
  await clickOrFail(previewTab, '进入预览')

  const timelinePanel = win.locator('.workbench-preview .workbench-timeline').first()
  await expect(timelinePanel, 'Preview timeline did not become visible').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })

  // 「用的是素材的哪一截」不再常驻在片段上：选中裁过的片段，属性栏写出来；没裁过的不写。
  const inspectorPanel = win.getByTestId('editing-surface-inspector')
  const usedPart = inspectorPanel.locator('[data-inspector-source-window]')
  const assertUsedPart = async () => {
    const expand = inspectorPanel.getByRole('button', { name: uiText('zh-CN', 'timelinePreview.previewInspector.expand'), exact: true })
    if (await expand.isVisible()) await expand.click()
    const pick = (id) => timelinePanel.locator(`[data-clip-id="${id}"] [data-clip-layer="head"]`).click()
    for (const [id, text] of [['clip-a', '0:00.67 – 0:04.67'], ['clip-c', '0:00.50 – 0:04.50']]) {
      await pick(id)
      await expect(usedPart, `${id}: used part is not derived from clip metadata`).toHaveText(text, { timeout: DEFAULT_TIMEOUT_MS })
    }
    const provenBy = await proveProbe(usedPart, '选中裁过的片段，属性栏写出用的是哪一截')
    await pick('clip-b')
    await expectAbsent(usedPart, { provenBy, message: 'clip-b: an untrimmed clip should not state a used part' })
  }
  await assertUsedPart()

  const transitions = timelinePanel.locator('[data-timeline-transition]')
  await expect(transitions, 'Authored transition markers were not rendered').toHaveCount(4, {
    timeout: DEFAULT_TIMEOUT_MS,
  })
  const dissolve = timelinePanel.locator('[data-timeline-transition][data-transition-type="dissolve"]').first()
  const matchCut = timelinePanel.locator('[data-timeline-transition][data-transition-type="match_cut"]').first()
  const gappedFade = timelinePanel.locator(
    '[data-timeline-transition][data-transition-type="fade"][data-connected="false"]',
  )
  await expect(dissolve, 'Dissolve marker should be connected').toHaveAttribute('data-connected', 'true')
  await expect(dissolve, 'Dissolve should reflect export support').toHaveAttribute('data-export-supported', 'true')
  await expect(dissolve, 'Dissolve should reflect live-preview support').toHaveAttribute(
    'data-preview-supported',
    'true',
  )
  await expect(dissolve, 'Dissolve accessibility copy should explain preview/export parity').toHaveAttribute(
    'aria-label',
    /预览与导出一致/,
  )
  await expect(matchCut, 'Match cut should remain visibly unsupported').toHaveAttribute(
    'data-export-supported',
    'false',
  )
  await expect(matchCut, 'Match cut copy should not imply renderer support').toHaveAttribute(
    'aria-label',
    /预览与导出暂不支持/,
  )
  const duplicateFade = timelinePanel.locator(
    '[data-timeline-transition][data-transition-type="fade"][data-connected="true"]',
  )
  await expect(duplicateFade, 'Duplicate transitions should remain visible for correction').toHaveAttribute(
    'data-export-supported',
    'false',
  )
  await expect(gappedFade, 'A transition across a timeline gap must not appear connected').toHaveAttribute(
    'data-connected',
    'false',
  )
  await expect(gappedFade, 'A disconnected fade must not claim renderer support').toHaveAttribute(
    'data-supported',
    'false',
  )

  await screenshotSettled(win, { path: path.join(shotsDir, '01-desktop.png') })
  await assertNoMetadataOverlap('desktop')

  await resize(900, 760)
  await expect(timelinePanel, 'Timeline disappeared at narrow desktop width').toBeVisible({
    timeout: DEFAULT_TIMEOUT_MS,
  })
  await assertUsedPart()
  await expect(transitions, 'Transition feedback disappeared at narrow width').toHaveCount(4)
  await screenshotSettled(win, { path: path.join(shotsDir, '02-narrow.png') })
  await assertNoMetadataOverlap('narrow')

  console.log(`timeline visual feedback walkthrough passed; screenshots: ${shotsDir}`)
} finally {
  await app.close().catch(() => undefined)
}
