#!/usr/bin/env node
import { makeTempDir, cleanupTestTemp } from '../../scripts/_test-temp.mjs'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { require as tsxRequire } from 'tsx/cjs/api'
import { ACCEPTANCE_WIDE_VIEWPORT, exitIfWalkSkipped, launchNomiApp } from './_launchApp.mjs'
import { DEFAULT_TIMEOUT_MS, clickOrFail, expect } from './_assert.mjs'
import {
  CANVAS_STAGE_SELECTOR,
  findCanvasBlankPoint,
  findElementHitPoint,
  findNodeHitPoint,
  panCanvasUntilInside,
} from './_canvasHit.mjs'
import { assertCurrentFormatCanvasSeed } from './_canvasSeed.mjs'
import { scanFeel } from './_feel.mjs'
import { encryptFixtureKey, startFakeApimartServer } from './_mcpL2Fixture.mjs'
import {
  AGENT_PANEL,
  closeCanvasViewOptions,
  closeSettings,
  collapseAgentPanel,
  ensureAgentPanelOpen,
  openCanvasViewOptions,
  openSettings,
  settingsDialog,
  switchGenerationView,
  switchWorkspace,
} from './_shell.mjs'
import { uiText } from './full-walk/invariants.mjs'
import { LOCALES, SIZE_PRESETS, THEMES } from './uiDriverOptions.mjs'

const require = createRequire(import.meta.url)
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const strictMode = process.argv.includes('--strict')

// 矩阵参数（默认 = 原行为：zh-CN 亮色 ACCEPTANCE_WIDE_VIEWPORT）：
//   UX_SWEEP_LOCALE=zh|zh-CN|en  UX_SWEEP_THEME=light|dark  UX_SWEEP_SIZE=1440x900|…（uiDriverOptions 的预设）
// 取值只认 uiDriverOptions.mjs 的 LOCALES / THEMES / SIZE_PRESETS（不另写第二份）；非法值直接报错，不回落默认。
function readMatrixEnv(name, table, fallback) {
  const raw = process.env[name]
  if (raw === undefined || raw === '') return fallback
  if (!Object.hasOwn(table, raw)) throw new Error(`${name}=${raw} 不认；可选：${Object.keys(table).join(' | ')}`)
  return table[raw]
}
const sweepLocale = readMatrixEnv('UX_SWEEP_LOCALE', LOCALES, 'zh-CN')
const sweepTheme = readMatrixEnv('UX_SWEEP_THEME', Object.fromEntries(THEMES.map((t) => [t, t])), 'light')
const sweepViewport = readMatrixEnv('UX_SWEEP_SIZE', SIZE_PRESETS, ACCEPTANCE_WIDE_VIEWPORT)
const runStamp = new Date().toISOString().replace(/[:.]/g, '-')
const outDir = path.resolve(process.env.UX_SWEEP_OUT || path.join(repoRoot, 'artifacts/ux-sweep', runStamp))
const shotsDir = path.join(outDir, 'shots')
fs.mkdirSync(shotsDir, { recursive: true })

const { buildWorld } = tsxRequire('../world/index.ts', import.meta.url)
const { generationCanvasNodeSchema, generationCanvasSnapshotSchema } = tsxRequire(
  '../../src/workbench/generationCanvas/model/generationCanvasSchema.ts',
  import.meta.url,
)
const { localAssetUrl } = tsxRequire('../../electron/assets/assetPaths.ts', import.meta.url)

const ERGONOMICS_PRIORITY_RULES = new Set([
  'toolbar-density-overload',
  'toolbar-geometry-drift',
  'toolbar-dropdown-role-mismatch',
  'composer-typing-height-jump',
  'detached-orphan-button',
  'empty-state-scale-imbalance',
  'ellipsis-truncation-burst',
  'menu-divider-fragmentation',
  'dialog-scroll-bloat',
  'settings-shell-drift',
  'surface-collision',
  'error-state-contradiction',
  'agent-bar-tier-mismatch',
  'task-panel-whitespace-bloat',
  'runtime-pageerror',
  'runtime-404',
])

const HIGH_SEVERITY_RULES = new Set([
  'text-overlap',
  'out-of-viewport',
  'clipped-content',
  'unreachable-interaction',
  'blocked-interaction',
  'duplicate-nearby-header',
  'duplicate-action-bar',
  'duplicate-persona-stage',
  'toolbar-density-overload',
  'surface-collision',
  'composer-typing-height-jump',
  'settings-shell-drift',
  'error-state-contradiction',
  'runtime-pageerror',
  'runtime-404',
])

function severityOf(rule, detail = {}) {
  if (rule === 'composer-typing-height-jump') {
    return Math.abs(detail.deltaHeight ?? 0) >= 8 || Math.abs(detail.deltaSubmitY ?? 0) >= 8 ? 'high' : 'medium'
  }
  if (HIGH_SEVERITY_RULES.has(rule)) return 'high'
  return 'medium'
}

function summarizeFinding(f) {
  const d = f.detail || {}
  switch (f.rule) {
    case 'toolbar-geometry-drift':
      return `heightSpread=${d.heightSpread}px, iconSpread=${d.iconSizeSpread}px, radii=${(d.radiusBuckets || []).join('/')}`
    case 'toolbar-density-overload':
      return `floating bar has ${d.buttonCount} direct interactive buttons (> 7)`
    case 'ellipsis-truncation-burst':
      return `${d.truncatedCount} labels truncated with ellipsis in overlay`
    case 'menu-divider-fragmentation':
      return `${d.separators} dividers across ${d.items} items (groups: [${(d.groups || []).join(', ')}])`
    case 'dialog-scroll-bloat':
      return `scrollHeight ${d.scrollHeight}px / clientHeight ${d.clientHeight}px = ${d.ratio}x (> 1.6x)`
    case 'surface-collision':
      return d.kind === 'sibling-panel-coverage'
        ? `overlay covers ${Math.round((d.coverage ?? 0) * 100)}% of sibling composer panel`
        : 'floating overlay intersects external editable input'
    case 'composer-typing-height-jump':
      return `composer Δheight=${d.deltaHeight}px (${d.beforeHeight}→${d.afterHeight}px), submit ΔY=${d.deltaSubmitY}px`
    case 'detached-orphan-button':
      return `${d.count} unlabeled SVG-only button(s) detached >= 4px outside node frame (${(d.labels || []).join(', ')})`
    case 'empty-state-scale-imbalance':
      return `empty placeholder occupies ${(d.areaRatio * 100).toFixed(1)}% of ${d.frameWidth}×${d.frameHeight}px node frame`
    case 'error-state-contradiction':
      return d.summary || 'top status pill and error card show duplicate/contradictory failure copy'
    case 'agent-bar-tier-mismatch':
      return `header vs composer bar control height gap=${d.heightGap}px, icon gap=${d.iconGap}px`
    case 'task-panel-whitespace-bloat':
      return `occupied content uses ${(d.occupiedRatio * 100).toFixed(0)}% of ${d.panelHeight}px task popover height`
    case 'toolbar-dropdown-role-mismatch':
      return `mixed dropdown trigger/overlay mechanics in single bar: ${d.summary}`
    case 'settings-shell-drift':
      return `dialog frame shifted across tabs: Δwidth=${d.deltaWidth}px, Δheight=${d.deltaHeight}px`
    default:
      return (f.text || []).filter(Boolean).slice(0, 2).join(' | ') || f.rule
  }
}

function probePngDimensions(pngFile) {
  const ffprobePath = require('@ffprobe-installer/ffprobe').path
  const out = JSON.parse(
    execFileSync(
      ffprobePath,
      ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'json', pngFile],
      { encoding: 'utf8' },
    ),
  )
  const stream = out.streams?.[0]
  if (!(stream?.width > 0 && stream?.height > 0)) {
    throw new Error(`Failed to probe PNG dimensions for ${pngFile}`)
  }
  return { width: stream.width, height: stream.height }
}

function seedAuditWorld(tempRoot) {
  const userDataDir = path.join(tempRoot, 'user-data')
  fs.mkdirSync(userDataDir, { recursive: true })
  const keyIso = new Date().toISOString()
  const apimartKeyRecord = {
    vendorKey: 'apimart',
    apiKey: encryptFixtureKey(userDataDir),
    enc: 'safeStorage',
    enabled: true,
    createdAt: keyIso,
    updatedAt: keyIso,
  }
  const initialWorld = buildWorld({
    rootDir: tempRoot,
    projects: [],
    encryptedApiKeys: { apimart: apimartKeyRecord },
  })
  const catalog = JSON.parse(fs.readFileSync(path.join(initialWorld.settingsDir, 'model-catalog.json'), 'utf8'))
  const enabledModels = (catalog.models || []).filter((m) => m.enabled && m.vendorKey === 'apimart')
  const imageModel = enabledModels.find((m) => m.kind === 'image' && m.modelKey === 'gpt-image-2')
    || enabledModels.find((m) => m.kind === 'image')
  const videoModel = enabledModels.find((m) => m.kind === 'video' && /seedance-2[-.]5/i.test(m.modelKey))
    || enabledModels.find((m) => m.kind === 'video')
  const audioModel = enabledModels.find((m) => m.kind === 'audio')
  if (!imageModel || !videoModel) {
    throw new Error('Seeded catalog missing apimart image or video model')
  }

  const projectId = 'ux-sweep-seeded'
  const projectName = 'UX Sweep Seeded Project'
  const sourcePng = path.join(repoRoot, 'tests/ux/fixtures/hires-detail-1024x1792.png')
  const dims = probePngDimensions(sourcePng)
  const relAssetPath = 'assets/generated/hero-shot.png'
  const heroUrl = localAssetUrl(projectId, relAssetPath)
  const now = Date.now()

  const heroResult = {
    id: 'res-hero-image-1',
    versionNo: 1,
    type: 'image',
    url: heroUrl,
    previewState: 'source',
    model: imageModel.modelKey,
    taskId: 'task-hero-img-1',
    taskKind: 'image',
    createdAt: now - 60_000,
  }

  const rawModerationError =
    '[vendor-error:{"provider":"apimart","code":"1301","status":400,"message":"内容安全审核拒绝：画面描述含违规敏感元素"}] 内容安全审核拒绝：画面描述含违规敏感元素'

  const nodes = [
    {
      id: 'img-completed',
      kind: 'image',
      categoryId: 'shots',
      title: 'Shot 01 Hero',
      prompt: 'Rainy neon street reflection, cinematic 35mm still',
      renderKind: 'shot-frame',
      shotIndex: 1,
      position: { x: 80, y: 120 },
      size: { width: 240, height: 320 },
      status: 'success',
      result: heroResult,
      history: [heroResult],
      resultVersionMax: 1,
      runs: [
        {
          id: 'run-hero-img-1',
          status: 'success',
          attempt: { vendorKey: imageModel.vendorKey, modelKey: imageModel.modelKey },
          projectId,
          taskId: 'task-hero-img-1',
          taskKind: 'image',
          resultId: heroResult.id,
          startedAt: now - 75_000,
          updatedAt: now - 60_000,
          completedAt: now - 60_000,
          durationSeconds: 15,
        },
      ],
      meta: {
        modelVendor: imageModel.vendorKey,
        modelKey: imageModel.modelKey,
        modeId: 't2i',
        promptSegments: [],
        imageWidth: dims.width,
        imageHeight: dims.height,
        imageAspectRatio: dims.width / dims.height,
      },
    },
    {
      id: 'img-empty',
      kind: 'image',
      categoryId: 'shots',
      title: 'Shot 02 Empty Image',
      prompt: '',
      position: { x: 440, y: 120 },
      status: 'idle',
      meta: {
        modelVendor: imageModel.vendorKey,
        modelKey: imageModel.modelKey,
      },
    },
    {
      id: 'vid-empty',
      kind: 'video',
      categoryId: 'shots',
      title: 'Shot 03 Empty Video',
      prompt: '',
      position: { x: 820, y: 120 },
      status: 'idle',
      meta: {
        modelVendor: videoModel.vendorKey,
        modelKey: videoModel.modelKey,
      },
    },
    {
      id: 'vid-ref',
      kind: 'video',
      categoryId: 'shots',
      title: 'Shot 04 Ref Video',
      prompt: '',
      references: [heroUrl],
      position: { x: 80, y: 560 },
      status: 'idle',
      meta: {
        modelVendor: videoModel.vendorKey,
        modelKey: videoModel.modelKey,
      },
    },
    {
      id: 'aud-empty',
      kind: 'audio',
      categoryId: 'shots',
      title: 'Shot 05 Empty Audio',
      prompt: '',
      position: { x: 440, y: 560 },
      status: 'idle',
      meta: audioModel
        ? { modelVendor: audioModel.vendorKey, modelKey: audioModel.modelKey }
        : {},
    },
    {
      id: 'img-failed',
      kind: 'image',
      categoryId: 'shots',
      title: 'Shot 06 Moderation Failed',
      prompt: 'Restricted prompt trigger sample',
      position: { x: 820, y: 560 },
      size: { width: 320, height: 260 },
      status: 'error',
      error: rawModerationError,
      runs: [
        {
          id: 'run-failed-img-1',
          status: 'error',
          attempt: { vendorKey: imageModel.vendorKey, modelKey: imageModel.modelKey },
          projectId,
          taskId: 'task-failed-img-1',
          taskKind: 'image',
          error: rawModerationError,
          startedAt: now - 30_000,
          updatedAt: now - 20_000,
          completedAt: now - 20_000,
        },
      ],
      meta: {
        modelVendor: imageModel.vendorKey,
        modelKey: imageModel.modelKey,
      },
    },
    ...['B-Roll Alley Wide', 'B-Roll Neon Sign'].map((title, idx) => ({
      id: `img-broll-${idx + 1}`,
      kind: 'image',
      categoryId: 'shots',
      title,
      prompt: `${title}, anamorphic still`,
      renderKind: 'shot-frame',
      shotIndex: idx + 2,
      position: { x: 1220, y: 120 + idx * 440 },
      size: { width: 240, height: 320 },
      status: 'success',
      result: { ...heroResult, id: `res-broll-${idx + 1}`, taskId: `task-broll-${idx + 1}` },
      history: [{ ...heroResult, id: `res-broll-${idx + 1}`, taskId: `task-broll-${idx + 1}` }],
      resultVersionMax: 1,
      runs: [
        {
          id: `run-broll-${idx + 1}`,
          status: 'success',
          attempt: { vendorKey: imageModel.vendorKey, modelKey: imageModel.modelKey },
          projectId,
          taskId: `task-broll-${idx + 1}`,
          taskKind: 'image',
          resultId: `res-broll-${idx + 1}`,
          startedAt: now - (50_000 - idx * 5_000),
          updatedAt: now - (40_000 - idx * 5_000),
          completedAt: now - (40_000 - idx * 5_000),
          durationSeconds: 10,
        },
      ],
      meta: {
        modelVendor: imageModel.vendorKey,
        modelKey: imageModel.modelKey,
        modeId: 't2i',
        promptSegments: [],
        imageWidth: dims.width,
        imageHeight: dims.height,
        imageAspectRatio: dims.width / dims.height,
      },
    })),
  ]

  for (const node of nodes) generationCanvasNodeSchema.parse(node)
  assertCurrentFormatCanvasSeed(nodes, 'ux-sweep seeded project')

  const edges = [
    {
      id: 'edge-hero-to-vid-ref',
      source: 'img-completed',
      target: 'vid-ref',
      mode: 'first_frame',
      order: 0,
    },
  ]

  const world = buildWorld({
    rootDir: tempRoot,
    builtinSeeds: false,
    projects: [
      {
        id: projectId,
        name: projectName,
        payload: {
          workbenchDocuments: [
            {
              id: 'sweep-doc-1',
              version: 1,
              title: 'Episode 01 Script',
              updatedAt: now - 90_000,
              contentJson: {
                type: 'doc',
                content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Scene 1: Rainy alley.' }] }],
              },
            },
          ],
          activeDocumentId: 'sweep-doc-1',
          timeline: null,
          generationCanvas: {
            nodes,
            edges,
            groups: [],
            selectedNodeIds: [],
            canvasZoom: 0.85,
            canvasPan: { x: 40, y: 20 },
          },
        },
      },
    ],
  })
  const createdRecord = world.projects[0]
  const projectRoot = createdRecord?.rootPath
    || fs.readdirSync(world.projectsDir).map((d) => path.join(world.projectsDir, d)).find((p) => fs.existsSync(path.join(p, '.nomi/project.json')))
  if (!projectRoot) throw new Error('Failed to locate created project directory in world.projectsDir')
  generationCanvasSnapshotSchema.parse(
    JSON.parse(fs.readFileSync(path.join(projectRoot, '.nomi/project.json'), 'utf8')).payload.generationCanvas,
  )
  fs.mkdirSync(path.join(projectRoot, 'assets/generated'), { recursive: true })
  fs.copyFileSync(sourcePng, path.join(projectRoot, relAssetPath))
  return { world, projectId: createdRecord?.id || projectId, projectName, projectRoot, videoModelKey: videoModel.modelKey }
}

function pickLiveWin(app, fallback) {
  const live = app.windows().filter((w) => !w.isClosed())
  if (!live.length) return fallback
  const studio = live.find((w) => {
    try { return /projectId=/.test(w.url()) } catch { return false }
  })
  return studio || live[live.length - 1]
}

async function applyViewport(app, page) {
  try {
    const bw = await app.browserWindow(page)
    await bw.evaluate((win, size) => win.setContentSize(size.width, size.height), sweepViewport)
  } catch { /* ignore transient window swap */ }
  await page.setViewportSize(sweepViewport)
}

async function selectCanvasNode(page, nodeId) {
  const selector = `[data-node-id="${nodeId}"]`
  const locator = page.locator(selector).first()
  await expect(locator, `canvas node ${nodeId} should be attached`).toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
  await panCanvasUntilInside(page, locator, { margin: { left: 96, right: 96, top: 96, bottom: 260 } })
  const pt = (await findNodeHitPoint(page, { nodeSelector: selector }))
    ?? (await findElementHitPoint(page, { selector, allowInteractive: true }))
  if (!pt) {
    const box = await locator.boundingBox()
    if (!box) throw new Error(`Cannot resolve bounding box for node ${nodeId}`)
    await page.mouse.click(box.x + box.width / 2, box.y + 16)
  } else {
    await page.mouse.click(pt.x, pt.y)
  }
  await expect(locator, `node ${nodeId} should become selected`).toHaveAttribute('data-selected', 'true')
}

async function probeDetachedOrphanButtons(page, nodeId) {
  return page.evaluate((id) => {
    const node = document.querySelector(`[data-node-id="${id}"]`)
    if (!node) return null
    const stageSurface = node.querySelector('[data-node-stage-surface]') || node
    const frameRect = stageSurface.getBoundingClientRect()
    const toolbar = node.querySelector('[data-node-floating-toolbar="true"]')
    if (!toolbar) return null
    const cs = getComputedStyle(toolbar)
    if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return null
    const buttons = [...toolbar.querySelectorAll('button, [role="button"]')].filter((btn) => {
      const bcs = getComputedStyle(btn)
      if (bcs.display === 'none' || bcs.visibility === 'hidden' || Number(bcs.opacity) === 0) return false
      const r = btn.getBoundingClientRect()
      if (r.width <= 2 || r.height <= 2) return false
      const hasText = (btn.textContent || '').trim().length > 0
      const hasSvg = Boolean(btn.querySelector('svg'))
      if (hasText || !hasSvg) return false
      const detachedOutside =
        r.bottom <= frameRect.top - 4
        || r.top >= frameRect.bottom + 4
        || r.right <= frameRect.left - 4
        || r.left >= frameRect.right + 4
      return detachedOutside
    })
    const allButtons = [...toolbar.querySelectorAll('button, [role="button"]')].filter((b) => {
      const r = b.getBoundingClientRect()
      return r.width > 2 && r.height > 2
    })
    // Report when the entire floating bar above an ungenerated/selected node consists solely of unlabeled icon buttons (<= 3 buttons, 0 text labels).
    if (!buttons.length || allButtons.some((b) => (b.textContent || '').trim().length > 0)) return null
    return {
      count: buttons.length,
      labels: buttons.map((b) => b.getAttribute('aria-label') || b.getAttribute('title') || 'unlabeled'),
      rects: [toolbar.getBoundingClientRect().toJSON(), frameRect.toJSON()],
    }
  }, nodeId)
}

async function probeEmptyNodeScale(page, nodeId) {
  return page.evaluate((id) => {
    const node = document.querySelector(`[data-node-id="${id}"]`)
    if (!node || node.getAttribute('data-status') !== 'idle') return null
    const frameCandidates = [...node.querySelectorAll('div, section')].filter((el) => {
      if (el.closest('[data-node-composer-prompt], [data-node-floating-toolbar]')) return false
      const r = el.getBoundingClientRect()
      return r.width >= 200 && r.height >= 140
    })
    const frame = frameCandidates[0] || node
    const fRect = frame.getBoundingClientRect()
    if (fRect.width < 180 || fRect.height < 140) return null
    const innerRects = []
    const walker = document.createTreeWalker(frame, NodeFilter.SHOW_ELEMENT)
    for (let el = walker.nextNode(); el; el = walker.nextNode()) {
      if (el.closest('[data-node-floating-toolbar], [data-node-composer-prompt], [data-node-inline-status]')) continue
      if (el.tagName === 'SVG') {
        const r = el.getBoundingClientRect()
        if (r.width > 0 && r.height > 0 && r.width <= 80) innerRects.push(r)
      }
      const ownText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())
      if (ownText) {
        const range = document.createRange()
        range.selectNodeContents(el)
        for (const r of range.getClientRects()) {
          if (r.width > 0 && r.height > 0) innerRects.push(r)
        }
      }
    }
    if (!innerRects.length) return null
    const union = innerRects.reduce(
      (acc, r) => ({
        left: Math.min(acc.left, r.left),
        top: Math.min(acc.top, r.top),
        right: Math.max(acc.right, r.right),
        bottom: Math.max(acc.bottom, r.bottom),
      }),
      { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity },
    )
    const contentArea = Math.max(0, union.right - union.left) * Math.max(0, union.bottom - union.top)
    const frameArea = fRect.width * fRect.height
    const areaRatio = contentArea / frameArea
    if (areaRatio >= 0.06) return null
    return {
      areaRatio: Number(areaRatio.toFixed(4)),
      frameWidth: Math.round(fRect.width),
      frameHeight: Math.round(fRect.height),
      rects: [fRect.toJSON(), union],
    }
  }, nodeId)
}

async function measureComposerGeometry(page) {
  return page.evaluate(() => {
    const prompt = document.querySelector('[data-node-composer-prompt]')
    const footer = document.querySelector('[data-node-composer-footer]')
    if (!prompt) return null
    const card =
      prompt.closest('.generation-canvas-v2-node__composer-card')
      || (footer && footer.closest('.generation-canvas-v2-node__composer-card'))
      || prompt.parentElement
    const cardRect = (card || prompt).getBoundingClientRect()
    const footerButtons = footer ? [...footer.querySelectorAll('button')] : []
    const sendBtn = footerButtons.at(-1) || null
    const sendRect = sendBtn ? sendBtn.getBoundingClientRect() : null
    return {
      cardRect: cardRect.toJSON(),
      height: Math.round(cardRect.height * 10) / 10,
      submitY: sendRect ? Math.round(sendRect.top * 10) / 10 : null,
      effectChipCount: document.querySelectorAll('[data-effect-chip]').length,
    }
  })
}

async function probeAgentBarsComparison(page, panelSelector) {
  return page.evaluate((sel) => {
    const panel = document.querySelector(sel)
    if (!panel) return null
    const header = panel.querySelector('header')
    const editor = panel.querySelector('[contenteditable="true"], textarea')
    if (!header || !editor) return null
    let composerRoot = editor.parentElement
    while (composerRoot && composerRoot !== panel && composerRoot.querySelectorAll('button').length < 3) {
      composerRoot = composerRoot.parentElement
    }
    if (!composerRoot) return null
    const btnMetrics = (root, excludeEditor) =>
      [...root.querySelectorAll('button, [role="button"], [role="radio"]')]
        .filter((b) => {
          if (excludeEditor && editor.contains(b)) return false
          const r = b.getBoundingClientRect()
          return r.width >= 14 && r.height >= 14
        })
        .map((b) => {
          const r = b.getBoundingClientRect()
          const svg = b.querySelector('svg')
          const sr = svg ? svg.getBoundingClientRect() : null
          return {
            height: r.height,
            icon: sr ? Math.max(sr.width, sr.height) : null,
          }
        })
    const hBtns = btnMetrics(header, false)
    const cBtns = btnMetrics(composerRoot, true)
    if (!hBtns.length || !cBtns.length) return null
    const avg = (arr) => arr.reduce((s, v) => s + v, 0) / arr.length
    const hAvg = avg(hBtns.map((b) => b.height))
    const cAvg = avg(cBtns.map((b) => b.height))
    const hIcons = hBtns.map((b) => b.icon).filter(Boolean)
    const cIcons = cBtns.map((b) => b.icon).filter(Boolean)
    const heightGap = Math.round(Math.abs(hAvg - cAvg) * 10) / 10
    const iconGap = hIcons.length && cIcons.length
      ? Math.round((Math.max(...hIcons, ...cIcons) - Math.min(...hIcons, ...cIcons)) * 10) / 10
      : 0
    if (heightGap <= 3 && iconGap <= 3) return null
    return {
      heightGap,
      iconGap,
      rects: [header.getBoundingClientRect().toJSON(), composerRoot.getBoundingClientRect().toJSON()],
    }
  }, panelSelector)
}

async function renderContactSheetPng(htmlPath, pngPath) {
  const browser = await chromium.launch({ headless: true })
  try {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 })
    await page.goto(pathToFileURL(htmlPath).href, { waitUntil: 'load' })
    await page.screenshot({ path: pngPath, fullPage: true })
  } finally {
    await browser.close()
  }
}

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function buildContactSheetHtml({ meta, states, runtimeIssues }) {
  const viewportArea = meta.viewport.width * meta.viewport.height
  const cards = states
    .map((state) => {
      const highCount = state.findings.filter((f) => f.severity === 'high').length
      const medCount = state.findings.filter((f) => f.severity !== 'high').length
      const borderColor = highCount > 0 ? '#ef4444' : medCount > 0 ? '#f59e0b' : '#22c55e'

      const sortedForDisplay = [...state.findings].sort((a, b) => {
        const aPrio = ERGONOMICS_PRIORITY_RULES.has(a.rule) ? 0 : 1
        const bPrio = ERGONOMICS_PRIORITY_RULES.has(b.rule) ? 0 : 1
        if (aPrio !== bPrio) return aPrio - bPrio
        if (a.severity !== b.severity) return a.severity === 'high' ? -1 : 1
        return 0
      })

      const groupedRules = new Map()
      for (const f of sortedForDisplay) {
        const existing = groupedRules.get(f.rule)
        if (existing) {
          existing.count += 1
          if (f.severity === 'high') existing.severity = 'high'
        } else {
          groupedRules.set(f.rule, {
            rule: f.rule,
            severity: f.severity,
            summary: f.summary,
            count: 1,
          })
        }
      }

      const overlays = sortedForDisplay
        .filter((f) => f.rule !== 'blocked-interaction' && f.rule !== 'font-size')
        .flatMap((f) =>
          (f.rects || []).slice(0, 2).map((r) => ({
            rect: r,
            color: f.severity === 'high' ? '#ef4444' : '#f59e0b',
          })),
        )
        .filter(({ rect }) => {
          if (!rect || rect.width <= 2 || rect.height <= 2) return false
          return rect.width * rect.height <= viewportArea * 0.52
        })
        .slice(0, 10)
        .map(({ rect, color }) => {
          const left = ((rect.x ?? rect.left ?? 0) / meta.viewport.width) * 100
          const top = ((rect.y ?? rect.top ?? 0) / meta.viewport.height) * 100
          const width = (rect.width / meta.viewport.width) * 100
          const height = (rect.height / meta.viewport.height) * 100
          return `<div style="position:absolute;left:${left.toFixed(2)}%;top:${top.toFixed(2)}%;width:${width.toFixed(2)}%;height:${height.toFixed(2)}%;border:2px solid ${color};background:${color}18;pointer-events:none;box-sizing:border-box"></div>`
        })
        .join('')

      const distinctGroups = [...groupedRules.values()]
      const bullets = distinctGroups.length
        ? distinctGroups
          .slice(0, 8)
          .map((g) => {
            const badgeBg = g.severity === 'high' ? '#7f1d1d' : '#78350f'
            const badgeFg = g.severity === 'high' ? '#fecaca' : '#fde68a'
            const label = g.count > 1 ? `${g.rule} ×${g.count}` : g.rule
            return `<div style="display:flex;gap:6px;align-items:baseline;font-size:11px;line-height:1.35;margin-top:4px">
              <span style="background:${badgeBg};color:${badgeFg};padding:1px 5px;border-radius:4px;font-weight:600;white-space:nowrap">${escapeHtml(label)}</span>
              <span style="color:#d4d4d8;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(g.summary)}</span>
            </div>`
          })
          .join('')
        : '<div style="font-size:11px;color:#86efac;margin-top:4px">0 defects detected on this surface</div>'

      return `<article style="background:#1c1e24;border:2px solid ${borderColor};border-radius:10px;overflow:hidden;display:flex;flex-direction:column">
        <div style="display:flex;align-items:center;justify-content:space-between;padding:8px 10px;background:#242730;border-bottom:1px solid #323642">
          <strong style="font-size:12px;color:#f4f4f5">${escapeHtml(state.id)} · ${escapeHtml(state.title)}</strong>
          <div style="display:flex;gap:6px">
            ${highCount > 0 ? `<span style="background:#dc2626;color:#fff;font-size:11px;font-weight:700;padding:2px 7px;border-radius:999px">${highCount} HIGH</span>` : ''}
            ${medCount > 0 ? `<span style="background:#d97706;color:#fff;font-size:11px;font-weight:700;padding:2px 7px;border-radius:999px">${medCount} MED</span>` : ''}
            ${highCount === 0 && medCount === 0 ? '<span style="background:#15803d;color:#fff;font-size:11px;font-weight:700;padding:2px 7px;border-radius:999px">PASS</span>' : ''}
          </div>
        </div>
        <div style="position:relative;width:100%;aspect-ratio:${meta.viewport.width}/${meta.viewport.height};background:#09090b;overflow:hidden">
          <img src="shots/${escapeHtml(state.screenshot)}" style="width:100%;height:100%;object-fit:contain;display:block" />
          ${overlays}
        </div>
        <div style="padding:8px 10px;flex:1">${bullets}</div>
      </article>`
    })
    .join('\n')

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Proactive UX Ergonomics Sweep Contact Sheet</title>
</head>
<body style="margin:0;padding:20px;background:#111318;color:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif">
  <header style="display:flex;align-items:center;justify-content:space-between;margin-bottom:18px;padding:14px 18px;background:#1c1e24;border:1px solid #2e323d;border-radius:10px">
    <div>
      <h1 style="margin:0;font-size:20px">Proactive UX Ergonomics &amp; Click-Sweep Contact Sheet</h1>
      <div style="margin-top:4px;font-size:12px;color:#a1a1aa">
        Git SHA: <code>${escapeHtml(meta.gitSha)}</code> · Viewport: ${meta.viewport.width}×${meta.viewport.height} (${escapeHtml(meta.locale)}) · Mode: ${escapeHtml(meta.mode)} · States: ${states.length}
      </div>
    </div>
    <div style="display:flex;gap:10px;align-items:center">
      <span style="background:#dc2626;color:#fff;padding:5px 12px;border-radius:999px;font-size:13px;font-weight:700">${meta.totals.high} High Severity</span>
      <span style="background:#d97706;color:#fff;padding:5px 12px;border-radius:999px;font-size:13px;font-weight:700">${meta.totals.medium} Medium Severity</span>
      <span style="background:#3f3f46;color:#e4e4e7;padding:5px 12px;border-radius:999px;font-size:13px;font-weight:600">${runtimeIssues.length} Runtime/404</span>
    </div>
  </header>
  <section style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px">
    ${cards}
  </section>
</body>
</html>`
}

function buildMarkdownReport({ meta, failedStates, states, settingsMetrics, typingMetrics, runtimeIssues }) {
  const allFindings = states.flatMap((s) =>
    s.findings.map((f) => ({ stateId: s.id, stateTitle: s.title, ...f })),
  )
  const byRule = new Map()
  for (const f of allFindings) {
    const cur = byRule.get(f.rule) || { rule: f.rule, severity: f.severity, count: 0, surfaces: new Set(), sample: f.summary }
    cur.count += 1
    if (f.severity === 'high') cur.severity = 'high'
    cur.surfaces.add(f.stateId)
    byRule.set(f.rule, cur)
  }
  const ranked = [...byRule.values()].sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === 'high' ? -1 : 1
    return b.count - a.count
  })

  const lines = [
    '# Proactive UX Ergonomics & Click-Sweep Report',
    '',
    `- **Git SHA**: \`${meta.gitSha}\``,
    `- **Generated At**: \`${meta.generatedAt}\``,
    `- **Viewport & Locale & Theme**: \`${meta.viewport.width}×${meta.viewport.height}\` · \`${meta.locale}\` · \`${meta.theme}\``,
    `- **Execution Mode**: \`${meta.mode}\` (\`--strict\` exits 1 on high-severity findings; default exits 0 for telemetry/audit)`,
    `- **States Captured**: ${states.length}`,
    `- **Failed States**: ${failedStates.length ? failedStates.map((f) => `\`${f.id}\` (${f.error})`).join('; ') : 'none'}`,
    `- **Total Findings**: **${meta.totals.total}** (**${meta.totals.high}** High · **${meta.totals.medium}** Medium)`,
    `- **Runtime Console / PageError / 404 Count**: ${runtimeIssues.length}`,
    `- **Contact Sheet**: \`${meta.contactSheetPng}\``,
    '',
    '## 1. Ranked UX Defect Summary by Rule',
    '',
    '| Severity | Rule | Hits | Affected States | Representative Measurement |',
    '|---|---|---:|---|---|',
    ...ranked.map(
      (r) =>
        `| **${r.severity.toUpperCase()}** | \`${r.rule}\` | ${r.count} | ${[...r.surfaces].join(', ')} | ${r.sample.replaceAll('|', '\\|')} |`,
    ),
    '',
    '## 2. Interactive Composer Typing Δ-Height Measurements',
    '',
    '| Node | Kind | Before Height | After 1st Char Height | ΔHeight | Submit ΔY | Verdict |',
    '|---|---|---:|---:|---:|---:|---|',
    ...typingMetrics.map(
      (m) =>
        `| \`${m.nodeId}\` | ${m.kind} | ${m.beforeHeight}px | ${m.afterHeight}px | **${m.deltaHeight > 0 ? `+${m.deltaHeight}` : m.deltaHeight}px** | ${m.deltaSubmitY}px | ${Math.abs(m.deltaHeight) > 2 ? 'FAIL (Layout Jump)' : 'PASS'} |`,
    ),
    '',
    '## 3. Settings 6-Tab Shell & Scroll Ratios',
    '',
    '| Tab | Outer Dialog Size | Outer Δ (vs General) | Scroller `scrollHeight / clientHeight` | Ratio | Verdict |',
    '|---|---|---|---|---:|---|',
    ...settingsMetrics.map(
      (s) =>
        `| \`${s.tab}\` | ${s.dialogWidth}×${s.dialogHeight}px | Δw=${s.deltaWidth}px, Δh=${s.deltaHeight}px | ${s.scrollHeight}px / ${s.clientHeight}px | **${s.ratio}x** | ${s.ratio > 1.6 || s.deltaHeight !== 0 ? 'WARN / BLOAT' : 'PASS'} |`,
    ),
    '',
    '## 4. Per-Surface Findings Ledger',
    '',
    ...states.flatMap((s) => [
      `### ${s.id} — ${s.title} (\`shots/${s.screenshot}\`)`,
      ...(s.findings.length
        ? s.findings.map((f) => `- **[${f.severity.toUpperCase()}]** \`${f.rule}\`: ${f.summary}`)
        : ['- PASS (0 findings)']),
      '',
    ]),
    '## 5. Console Errors, PageErrors & Failed/404 Requests',
    '',
    ...(runtimeIssues.length
      ? runtimeIssues.map((issue) => `- **[${issue.kind}]** ${issue.message}${issue.url ? ` (\`${issue.url}\`)` : ''}`)
      : ['- None recorded during sweep.']),
    '',
  ]
  return lines.join('\n')
}

const tempRoot = makeTempDir('nomi-ux-audit-sweep-')
const capabilityDir = path.join(tempRoot, 'capability')
const hostConfigDir = path.join(tempRoot, 'host-config')
for (const dir of [capabilityDir, hostConfigDir]) {
  fs.mkdirSync(dir, { recursive: true })
}

const runtimeIssues = []
const states = []
const settingsMetrics = []
const typingMetrics = []
const failedStates = []

let fakeVendor = null
let launched = null

try {
  fakeVendor = await startFakeApimartServer()
  const seeded = seedAuditWorld(tempRoot)
  expect(fs.existsSync(path.join(seeded.projectRoot, '.nomi/project.json')), 'seeded project.json exists').toBe(true)

  launched = await launchNomiApp({
    name: 'ux-audit-sweep',
    world: seeded.world,
    capabilityDir,
    hostConfigDir,
    syntheticCredentialStorage: true,
    settleMs: 0,
    initialLocalStorage: {
      'nomi:locale:v1': sweepLocale,
      'nomi-color-scheme': sweepTheme,
      'nomi:splash:v1': 'seen',
      'nomi:journey-tour:v1': 'seen',
      'nomi:canvas-gesture-hint:v1': 'seen',
    },
    mainRequire: [path.join(repoRoot, 'scripts/walkthrough-network-guard.cjs')],
    env: {
      NOMI_TEST_NETWORK_GUARD: '1',
      NOMI_WALK_ALLOW_ORIGINS: '',
      NOMI_TEST_NETWORK_FIXTURE_ORIGINS: '',
      NOMI_WALK_NET_LOG: path.join(outDir, 'network.jsonl'),
      NOMI_DISABLE_AUTO_UPDATE: '1',
      NOMI_TEST_NETWORK_REDIRECTS: JSON.stringify([{ from: 'https://api.apimart.ai', to: fakeVendor.origin }]),
      NOMI_LAB_TRUSTED_PRIVATE_ORIGINS: fakeVendor.origin,
    },
  }).catch(exitIfWalkSkipped)

  const { app } = launched
  const wiredWindows = new WeakSet()
  const wireWindowTelemetry = (w) => {
    if (wiredWindows.has(w)) return
    wiredWindows.add(w)
    w.on('pageerror', (err) => {
      runtimeIssues.push({ kind: 'pageerror', message: err?.stack || String(err), url: w.url() })
    })
    w.on('console', (msg) => {
      if (msg.type() === 'error') {
        runtimeIssues.push({ kind: 'console.error', message: msg.text(), url: w.url() })
      }
    })
    w.on('response', (res) => {
      if (res.status() === 404) {
        runtimeIssues.push({ kind: 'http-404', message: `HTTP 404 (${res.request().resourceType()})`, url: res.url() })
      }
    })
    w.on('requestfailed', (req) => {
      const errText = req.failure()?.errorText || 'failed'
      if (!/ERR_ABORTED/i.test(errText)) {
        runtimeIssues.push({ kind: 'requestfailed', message: errText, url: req.url() })
      }
    })
  }

  wireWindowTelemetry(launched.win)
  app.on('window', (w) => {
    wireWindowTelemetry(w)
    void applyViewport(app, w)
  })

  let win = launched.win
  await win.waitForLoadState('domcontentloaded')
  await applyViewport(app, win)

  // 生效断言：点名的语言 / 主题 / 窗口尺寸必须真的落到页面上，否则暗色跑出亮色图也会绿。
  const applied = await win.evaluate(() => ({
    lang: document.documentElement.lang,
    dark: document.documentElement.dataset.theme === 'dark',
    width: innerWidth,
    height: innerHeight,
  }))
  const wantLang = sweepLocale === 'en' ? /^en/i : /^zh/i
  if (!wantLang.test(applied.lang) || applied.dark !== (sweepTheme === 'dark')
    || applied.width !== sweepViewport.width || applied.height !== sweepViewport.height) {
    throw new Error(`sweep 参数没生效：要 ${sweepLocale}/${sweepTheme}/${sweepViewport.width}x${sweepViewport.height}，页面是 lang=${applied.lang} dark=${applied.dark} ${applied.width}x${applied.height}`)
  }

  let stepSeq = 0
  async function settleVisualTransitions(page) {
    await page.evaluate(async () => {
      const anims = document.getAnimations?.() ?? []
      await Promise.all(
        anims
          .filter((a) => {
            const d = a.effect?.getComputedTiming?.()?.duration
            return typeof d === 'number' && d > 0 && d <= 1000
          })
          .map((a) => a.finished.catch(() => {})),
      )
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    })
  }

  async function captureState(slug, title, extraFindings = []) {
    win = pickLiveWin(app, win)
    await applyViewport(app, win)
    await settleVisualTransitions(win)
    const id = `${String(++stepSeq).padStart(2, '0')}-${slug}`
    const screenshot = `${id}.png`
    const feel = await scanFeel(win, { label: id })
    await win.screenshot({ path: path.join(shotsDir, screenshot) })
    const merged = [...feel.findings, ...extraFindings].map((f) => {
      const severity = f.severity || severityOf(f.rule, f.detail)
      return {
        ...f,
        severity,
        summary: f.summary || summarizeFinding(f),
      }
    })
    states.push({ id, title, screenshot, findings: merged })
    return merged
  }

  // 每个状态一个 step：失败 = 记账（id + 报错 + 失败截图）后继续下一个，收尾统一报错、非零退出；
  // 绝不静默跳过（D-1122：sweep 漏状态必须报错）。窗口整个没了（12-05 的 "Application exited"）后面的 step 全记为失败，不假装通过。
  let appGone = false
  const liveWindowCount = () => app.windows().filter((w) => !w.isClosed()).length
  async function step(name, fn) {
    if (appGone) {
      failedStates.push({ id: name, error: 'not run: Electron app already exited' })
      return
    }
    try {
      await fn()
    } catch (error) {
      const message = String(error?.message || error).split('\n').slice(0, 3).join(' | ').slice(0, 600)
      failedStates.push({ id: name, error: message })
      console.error(`UX_SWEEP_STATE_FAILED ${name}: ${message}`)
      if (liveWindowCount() === 0) {
        appGone = true
        return
      }
      try {
        win = pickLiveWin(app, win)
        await win.screenshot({ path: path.join(shotsDir, `FAILED-${name}.png`) })
        await win.keyboard.press('Escape')
        await win.keyboard.press('Escape')
      } catch { /* window may be mid-swap; next step re-resolves it */ }
    }
  }

  // 01. Library Home
  const openProjectCard = () => win.getByRole('button', { name: new RegExp(seeded.projectName) }).first()
  await step('library-home', async () => {
    const projectCard = win.getByRole('button', { name: new RegExp(seeded.projectName) }).first()
    await expect(projectCard, 'seeded project card visible in library').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    await captureState('library-home', 'Project Library Home')
  })

  // Open seeded project -> explicitly enter Creation Workspace + Docked Agent Panel
  await step('creation-agent-dock', async () => {
    await clickOrFail(openProjectCard(), 'open seeded project from library')
    await expect
      .poll(async () => {
        win = pickLiveWin(app, win)
        return win.url()
      })
      .toMatch(/projectId=/)
    win = pickLiveWin(app, win)
    await applyViewport(app, win)
    await switchWorkspace(win, 'creation', 'switch to creation workspace for first-open audit')
    await ensureAgentPanelOpen(win, 'ensure Agent panel open on creation workspace', { form: 'dock' })
    const creationAgentExtra = []
    const agentBarsDiff = await probeAgentBarsComparison(win, AGENT_PANEL)
    if (agentBarsDiff) {
      creationAgentExtra.push({
        rule: 'agent-bar-tier-mismatch',
        rects: agentBarsDiff.rects,
        detail: agentBarsDiff,
      })
    }
    await captureState('creation-agent-dock', 'Creation First Open + Topbar + Agent Dock', creationAgentExtra)
  })

  let taskPanel = null
  // 03. Topbar Task Center open while Agent Panel is open on right
  await step('topbar-task-center', async () => {
    await clickOrFail(win.locator('[data-task-center-trigger="true"]'), 'open Topbar Task Center')
    taskPanel = win.locator('[data-nomi-right-panel="tasks"]')
    await expect(taskPanel, 'Task Center popover visible').toBeVisible()
    const taskExtra = []
    const taskWhitespace = await taskPanel.evaluate((panel) => {
      const pRect = panel.getBoundingClientRect()
      const rowEls = [...panel.querySelectorAll('[data-task-id], [data-production-task-card], [data-task-ledger-footer]')]
      const contentHeight = rowEls.reduce((sum, el) => sum + el.getBoundingClientRect().height, 0) + 52
      const occupiedRatio = pRect.height > 0 ? contentHeight / pRect.height : 1
      return {
        panelHeight: Math.round(pRect.height),
        occupiedRatio: Number(occupiedRatio.toFixed(2)),
        rect: pRect.toJSON(),
      }
    })
    if (taskWhitespace.panelHeight >= 220 && taskWhitespace.occupiedRatio < 0.55) {
      taskExtra.push({
        rule: 'task-panel-whitespace-bloat',
        rects: [taskWhitespace.rect],
        detail: taskWhitespace,
      })
    }
    await captureState('topbar-task-center', 'Topbar Task Center Popover Over Right Agent Dock', taskExtra)
    await win.keyboard.press('Escape')
    await expect(taskPanel, 'Task Center closed via Escape').toBeHidden()
  })

  // 04–09. Settings 6-Tab Shell & Scroll Bloat Check
  const settingsTabs = ['general', 'models', 'ai', 'automation', 'file', 'about']
  let baselineDialogRect = null
  for (const tab of settingsTabs) {
  await step(`settings-${tab}`, async () => {
      await openSettings(win, { tab, label: `open settings ${tab}` })
      const dialog = settingsDialog(win)
      await settleVisualTransitions(win)
      const metrics = await dialog.evaluate((dlg) => {
        const root = dlg.closest('[role="dialog"]') || dlg
        const dRect = root.getBoundingClientRect()
        const minPaneWidth = Math.min(240, dRect.width * 0.45)
        const scrollers = [...root.querySelectorAll('*')]
          .filter((el) => {
            const cs = getComputedStyle(el)
            return /auto|scroll/.test(cs.overflowY) && el.clientHeight >= 200 && el.clientWidth >= minPaneWidth
          })
          .sort((a, b) => {
            const ratioDiff = b.scrollHeight / b.clientHeight - a.scrollHeight / a.clientHeight
            if (Math.abs(ratioDiff) > 0.01) return ratioDiff
            return a.clientWidth * a.clientHeight - b.clientWidth * b.clientHeight
          })
        const primary = scrollers[0] || root
        return {
          dialogWidth: Math.round(dRect.width),
          dialogHeight: Math.round(dRect.height),
          clientHeight: primary.clientHeight,
          scrollHeight: primary.scrollHeight,
          ratio: Number((primary.scrollHeight / Math.max(1, primary.clientHeight)).toFixed(2)),
          rect: dRect.toJSON(),
        }
      })
      baselineDialogRect ??= metrics
      const deltaWidth = metrics.dialogWidth - baselineDialogRect.dialogWidth
      const deltaHeight = metrics.dialogHeight - baselineDialogRect.dialogHeight
      settingsMetrics.push({ tab, ...metrics, deltaWidth, deltaHeight })
      const tabExtra = []
      if (Math.abs(deltaWidth) > 2 || Math.abs(deltaHeight) > 2) {
        tabExtra.push({
          rule: 'settings-shell-drift',
          rects: [metrics.rect],
          detail: { tab, deltaWidth, deltaHeight },
        })
      }
      await captureState(`settings-${tab}`, `Settings Dialog · ${tab}`, tabExtra)
  })
  }
  await step('settings-close', async () => {
    await closeSettings(win, 'close settings after 6-tab sweep')
  })

  // 10. Switch to Generation Canvas + Open Floating Agent Panel + Task Popover Collision Check
  await step('canvas-agent-and-tasks', async () => {
    await switchWorkspace(win, 'generation', 'switch to generation canvas')
    await expect(win.locator(CANVAS_STAGE_SELECTOR).first(), 'canvas stage visible').toBeVisible()
    await ensureAgentPanelOpen(win, 'open floating Agent panel on generation canvas', { form: 'float' })
    const floatTaskExtra = []
    await clickOrFail(win.locator('[data-task-center-trigger="true"]'), 'open Task Center over floating Generation Agent panel')
    await expect(taskPanel, 'Task Center visible on generation canvas').toBeVisible()
    await captureState('canvas-agent-and-tasks', 'Generation Canvas + Floating Agent Panel + Task Popover', floatTaskExtra)
    await win.keyboard.press('Escape')
    await expect(taskPanel).toBeHidden()
    await collapseAgentPanel(win, 'collapse Agent panel for unobstructed node sweep')
  })

  // 11. Completed Generated Image Node + Populated Floating Toolbar
  await step('image-completed-toolbar', async () => {
    await selectCanvasNode(win, 'img-completed')
    const imgToolbar = win.locator('[data-node-id="img-completed"] [data-node-floating-toolbar="true"]').first()
    await expect(imgToolbar, 'populated image floating toolbar visible').toBeVisible()
    await expect(win.locator('[data-node-composer-prompt]').first(), 'image composer visible').toBeVisible()
    const completedExtra = []
    const dropdownConsistency = await imgToolbar.evaluate((bar) => {
      const triggers = [...bar.querySelectorAll('[data-toolbar-action-menu]')]
      if (triggers.length < 2) return null
      const popupKinds = new Set(triggers.map((t) => t.getAttribute('aria-haspopup') || 'none'))
      const splitStates = new Set(triggers.map((t) => Boolean(t.closest('[data-toolbar-split="true"]'))))
      if (popupKinds.size > 1 || splitStates.size > 1) {
        return {
          summary: `triggers=${triggers.length}, aria-haspopup=[${[...popupKinds].join(', ')}], splitTrigger=[${[...splitStates].join(', ')}]`,
          rect: bar.getBoundingClientRect().toJSON(),
        }
      }
      return null
    })
    if (dropdownConsistency) {
      completedExtra.push({
        rule: 'toolbar-dropdown-role-mismatch',
        rects: [dropdownConsistency.rect],
        detail: dropdownConsistency,
      })
    }
    await captureState('image-completed-toolbar', 'Selected Completed Image Node + Floating Toolbar', completedExtra)
  })

  // 12. Open Floating Image Toolbar Dropdowns（更多效果菜单；切宫格已并入这个菜单的「切宫格」项，不再是浮条上的独立触发钮）
  const completedToolbar = () => win.locator('[data-node-id="img-completed"] [data-node-floating-toolbar="true"]').first()
  await step('image-toolbar-more-effects', async () => {
    await clickOrFail(completedToolbar().locator('[data-toolbar-action-menu="more-effects"]'), 'open image toolbar more-effects menu')
    await expect(win.locator('[role="menu"]').first(), 'more-effects menu visible').toBeVisible()
    await captureState('image-toolbar-more-effects', 'Image Floating Toolbar · Multi-Angle Dropdown')
  })
  await step('image-toolbar-grid-picker', async () => {
    const gridEntry = win.locator('[data-toolbar-grid-entry="true"]').first()
    if (!(await gridEntry.isVisible().catch(() => false))) {
      await clickOrFail(completedToolbar().locator('[data-toolbar-action-menu="more-effects"]'), 'reopen image toolbar more-effects menu')
    }
    await clickOrFail(gridEntry, 'open grid split picker from more-effects menu')
    await expect(win.locator('[data-grid-split-picker]').first(), 'grid split picker visible').toBeVisible()
    await captureState('image-toolbar-grid-picker', 'Image Floating Toolbar · Grid Split Popover')
    await win.keyboard.press('Escape')
    await win.keyboard.press('Escape')
  })

  // 13. Generation List Overview + Detail '...' More Menu (NodeDetailMoreMenu)
  const listHeroRow = () => win.getByRole('button', { name: /Shot 01 Hero/ }).first()
  await step('generation-list-overview', async () => {
    await switchGenerationView(win, 'list', 'switch generation workspace to list view')
    await expect(listHeroRow(), 'Shot 01 Hero visible in generation list').toBeVisible()
    const rawErrorLeak = await win.evaluate(() => {
      const leaked = [...document.querySelectorAll('main button')].filter((b) => {
        const r = b.getBoundingClientRect()
        return r.width > 0 && r.height > 0 && /\[vendor-error:\{/i.test(b.textContent || '')
      })
      if (!leaked.length) return null
      return {
        summary: 'generation list row leaks raw "[vendor-error:{...}]" serialization instead of human-readable reason',
        rects: leaked.map((el) => el.getBoundingClientRect().toJSON()),
      }
    })
    await captureState(
      'generation-list-overview',
      'Generation List View Overview',
      rawErrorLeak ? [{ rule: 'error-state-contradiction', rects: rawErrorLeak.rects, detail: rawErrorLeak }] : [],
    )
  })
  await step('list-detail-more-menu', async () => {
    await clickOrFail(listHeroRow(), 'open Shot 01 Hero in list detail')
    const detailMoreBtn = win.locator('[data-board="detail.more"]').first()
    await expect(detailMoreBtn, 'list detail ... more button visible').toBeVisible()
    await clickOrFail(detailMoreBtn, 'open list detail ... more menu')
    await expect(win.locator('[role="menu"]').first(), 'detail more menu open').toBeVisible()
    await captureState('list-detail-more-menu', 'Image Detail Topbar · More (...) Menu')
    await win.keyboard.press('Escape')
  })
  await step('back-to-canvas', async () => {
    await switchGenerationView(win, 'canvas', 'switch generation workspace back to canvas view')
    await expect(win.locator(CANVAS_STAGE_SELECTOR).first()).toBeVisible()
  })

  // Helper: Interactive Composer Δ-Height + Detached Orphan + Scale Probe
  async function auditEmptyNodeTyping(nodeId, kindLabel, sampleChar) {
    const blank = await findCanvasBlankPoint(win, { inset: 80 })
    if (blank) await win.mouse.click(blank.x, blank.y)
    await selectCanvasNode(win, nodeId)
    const promptBox = win.locator('[data-node-composer-prompt] [contenteditable="true"]').first()
    await expect(promptBox, `${nodeId} prompt editor visible`).toBeVisible()
    if (nodeId === 'img-empty') {
      await win.locator('[data-effect-chip]').first().waitFor({ state: 'visible', timeout: 3000 }).catch(() => {})
    }
    await settleVisualTransitions(win)

    const beforeExtra = []
    const orphan = await probeDetachedOrphanButtons(win, nodeId)
    if (orphan) {
      beforeExtra.push({ rule: 'detached-orphan-button', rects: orphan.rects, detail: orphan })
    }
    const scale = await probeEmptyNodeScale(win, nodeId)
    if (scale) {
      beforeExtra.push({ rule: 'empty-state-scale-imbalance', rects: scale.rects, detail: scale })
    }
    const beforeGeom = await measureComposerGeometry(win)
    await captureState(`${nodeId}-selected`, `Selected Empty ${kindLabel} Node (Before Typing)`, beforeExtra)

    await clickOrFail(promptBox, `focus ${nodeId} prompt editor`)
    await win.keyboard.type(sampleChar)
    await expect
      .poll(async () => (await promptBox.textContent())?.trim() || '')
      .toContain(sampleChar)
    await settleVisualTransitions(win)
    await settleVisualTransitions(win)
    const afterGeom = await measureComposerGeometry(win)
    const afterExtra = []
    if (beforeGeom && afterGeom) {
      const deltaHeight = Math.round((afterGeom.height - beforeGeom.height) * 10) / 10
      const deltaSubmitY =
        beforeGeom.submitY !== null && afterGeom.submitY !== null
          ? Math.round((afterGeom.submitY - beforeGeom.submitY) * 10) / 10
          : 0
      typingMetrics.push({
        nodeId,
        kind: kindLabel,
        beforeHeight: beforeGeom.height,
        afterHeight: afterGeom.height,
        deltaHeight,
        deltaSubmitY,
      })
      if (Math.abs(deltaHeight) > 2 || Math.abs(deltaSubmitY) > 2) {
        afterExtra.push({
          rule: 'composer-typing-height-jump',
          rects: [afterGeom.cardRect],
          detail: {
            nodeId,
            beforeHeight: beforeGeom.height,
            afterHeight: afterGeom.height,
            deltaHeight,
            deltaSubmitY,
          },
        })
      }
    }
    await captureState(`${nodeId}-typed`, `Selected Empty ${kindLabel} Node (After First Char)`, afterExtra)
  }

  // 14–15. Empty Image Node (Orphan Button + 30px Typing Jump)
  await step('img-empty', async () => {
    await auditEmptyNodeTyping('img-empty', 'Image', '雨')
  })

  // 16. Prompt Preset Menu on Composer
  await step('composer-prompt-presets', async () => {
    await clickOrFail(win.locator('[data-effect-more]').first(), 'open prompt preset picker')
    await expect(win.locator('[data-node-composer-prompt]').first()).toBeVisible()
    await captureState('composer-prompt-presets', 'Node Composer · Prompt Presets Popover')
    await win.keyboard.press('Escape')
  })

  // 17–18. Empty Video Node (Orphan Button + Empty-State Scale + Typing Jump)
  await step('vid-empty', async () => {
    await auditEmptyNodeTyping('vid-empty', 'Video', '镜')
  })

  // 19. Video Node Linked to Reference Image + @ Mention Trigger
  await step('video-with-references', async () => {
    await selectCanvasNode(win, 'vid-ref')
    const vidRefPrompt = win.locator('[data-node-composer-prompt] [contenteditable="true"]').first()
    await expect(vidRefPrompt, 'reference video composer visible').toBeVisible()
    await clickOrFail(vidRefPrompt, 'focus reference video prompt')
    await win.keyboard.type('@')
    await captureState('video-with-references', 'Video Node Linked to Reference Image (@ Mention)')
    await win.keyboard.press('Escape')
  })

  // 20–21. Empty Audio Node Typing Δ-Height
  await step('aud-empty', async () => {
    await auditEmptyNodeTyping('aud-empty', 'Audio', '风')
  })

  // 22. Failed Generation Image Node (Top Pill vs Error Card Contradiction)
  await step('failed-image-error-card', async () => {
    await selectCanvasNode(win, 'img-failed')
    const genericUnknownPrefix = uiText(sweepLocale, 'generationCommon.observability.error.unknown.hint').slice(0, 14)
    const errorMismatch = await win.evaluate(
      ({ id, hintPrefix }) => {
        const node = document.querySelector(`[data-node-id="${id}"]`)
        if (!node) return null
        const topPill = node.querySelector('[data-node-inline-status] [data-generation-message]')
        const topText = (topPill?.textContent || '').trim()
        const cardParagraphs = [...node.querySelectorAll('p, div, span')]
          .filter((el) => !el.closest('[data-node-inline-status], [data-node-composer-prompt]'))
          .map((el) => (el.textContent || '').trim())
          .filter(Boolean)
        const joined = cardParagraphs.join(' ')
        const hasGenericUnknown = Boolean(hintPrefix && joined.includes(hintPrefix))
        const hasDuplicateTopPill = Boolean(topText && joined.includes(topText))
        if (!hasGenericUnknown && !hasDuplicateTopPill) return null
        return {
          topText,
          hasGenericUnknown,
          hasDuplicateTopPill,
          summary: hasGenericUnknown
            ? `top pill states "${topText.slice(0, 36)}" while error card falls back to generic unknown/retry hint`
            : `top pill duplicates inline error card message "${topText.slice(0, 36)}"`,
          rects: [
            ...(topPill ? [topPill.getBoundingClientRect().toJSON()] : []),
            node.getBoundingClientRect().toJSON(),
          ],
        }
      },
      { id: 'img-failed', hintPrefix: genericUnknownPrefix },
    )
    const failedExtra = errorMismatch
      ? [{ rule: 'error-state-contradiction', rects: errorMismatch.rects, detail: errorMismatch }]
      : []
    await captureState('failed-image-error-card', 'Failed Image Node · Top Pill & Inline Error Card', failedExtra)
  })

  // 23. Bottom-Left Canvas Zoom Bar '...' View Options Menu
  await step('canvas-zoom-more-menu', async () => {
    const blankPt = await findCanvasBlankPoint(win, { inset: 80 })
    if (blankPt) await win.mouse.click(blankPt.x, blankPt.y)
    await openCanvasViewOptions(win, 'open canvas bottom-left ... view options popover')
    await captureState('canvas-zoom-more-menu', 'Canvas Bottom-Left Zoom Bar · More (...) Popover')
    await closeCanvasViewOptions(win)
  })

  // Fold runtime issues (pageerror / 404) into final telemetry state if any occurred
  if (runtimeIssues.length > 0 && states.length > 0) {
    const lastState = states[states.length - 1]
    for (const issue of runtimeIssues) {
      const rule = issue.kind === 'pageerror' ? 'runtime-pageerror' : issue.kind === 'http-404' ? 'runtime-404' : 'runtime-console-error'
      lastState.findings.push({
        rule,
        severity: severityOf(rule),
        rects: [],
        detail: issue,
        summary: `${issue.message}${issue.url ? ` (${issue.url})` : ''}`,
      })
    }
  }
} finally {
  try { await launched?.close?.() } catch { /* ignore */ }
  try { await launched?.app?.close?.() } catch { /* ignore */ }
  try { await fakeVendor?.close?.() } catch { /* ignore */ }
  cleanupTestTemp(tempRoot)
}

const gitSha = execFileSync('git', ['rev-parse', '--short=9', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' }).trim()
const allFindings = states.flatMap((s) => s.findings)
const highTotal = allFindings.filter((f) => f.severity === 'high').length
const mediumTotal = allFindings.filter((f) => f.severity !== 'high').length

const contactSheetHtmlPath = path.join(outDir, 'contact-sheet.html')
const contactSheetPngPath = path.join(outDir, 'contact-sheet.png')
const reportJsonPath = path.join(outDir, 'report.json')
const reportMdPath = path.join(outDir, 'report.md')

const meta = {
  gitSha,
  generatedAt: new Date().toISOString(),
  locale: sweepLocale,
  theme: sweepTheme,
  viewport: sweepViewport,
  mode: strictMode ? 'strict' : 'report',
  outDir,
  contactSheetPng: contactSheetPngPath,
  totals: {
    total: allFindings.length,
    high: highTotal,
    medium: mediumTotal,
    runtimeIssues: runtimeIssues.length,
    failedStates: failedStates.length,
  },
  failedStates,
}

fs.writeFileSync(
  reportJsonPath,
  `${JSON.stringify({ meta, failedStates, settingsMetrics, typingMetrics, runtimeIssues, states }, null, 2)}\n`,
)
fs.writeFileSync(contactSheetHtmlPath, buildContactSheetHtml({ meta, states, runtimeIssues }))
await renderContactSheetPng(contactSheetHtmlPath, contactSheetPngPath)
fs.writeFileSync(
  reportMdPath,
  buildMarkdownReport({ meta, failedStates, states, settingsMetrics, typingMetrics, runtimeIssues }),
)

console.log(
  `UX_SWEEP_DONE states=${states.length} findings=${allFindings.length} (high=${highTotal}, medium=${mediumTotal}, runtime=${runtimeIssues.length}) failed=${failedStates.length}${failedStates.length ? ` [${failedStates.map((f) => f.id).join(', ')}]` : ''} locale=${sweepLocale} theme=${sweepTheme} viewport=${sweepViewport.width}x${sweepViewport.height}`,
)
console.log(`UX_SWEEP_REPORT_MD ${reportMdPath}`)
console.log(`UX_SWEEP_REPORT_JSON ${reportJsonPath}`)
console.log(`UX_SWEEP_CONTACT_SHEET ${contactSheetPngPath}`)

if (failedStates.length > 0) {
  console.error(`UX sweep: ${failedStates.length} state(s) failed — ${failedStates.map((f) => `${f.id}: ${f.error}`).join(' || ')}`)
  process.exitCode = 1
}
if (strictMode && highTotal > 0) {
  console.error(`UX sweep --strict failed: ${highTotal} high-severity UX defect(s) detected.`)
  process.exitCode = 1
}
