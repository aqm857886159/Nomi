#!/usr/bin/env node
import { currentPerfMachine, quantile as crossRoundQuantile } from '../../scripts/perf-scenarios-lib.mjs'
import { cleanupTestTemp, makeTempDir } from '../../scripts/_test-temp.mjs'
/**
 * 画布「东西多了就卡」的规模基准（2026-09-12）。
 *
 * 为什么另起一个 harness 而不是往 canvas-performance-benchmark.e2e.mjs 里加：
 * 那份是**回归门岗**——固定场景、固定 5 次采样、固定预算，改动它会改动 main 的判定口径。
 * 这份是**规模曲线仪**：同一个手势在 60 / 150 / 300 个图片节点上各量一遍，回答的是
 * 「成本随 N 怎么长」，输出是一张表不是一个 pass/fail。两者共用同一套夹具与启动器
 * （tests/ux/fixtures/canvas-performance-fixture.mjs、tests/ux/_launchApp.mjs），
 * 不复制第二份夹具、第二个启动路径。
 *
 * 用法：
 *   node tests/perf/canvas-scale-bench.mjs --scales I60,I150,I300 --runs 3
 *   node tests/perf/canvas-scale-bench.mjs --scales I300 --scenarios drag-group-frame-60 --profile
 *   node tests/perf/canvas-scale-bench.mjs --scales E10,E100,E200 --scenarios select-composer --runs 5
 *   node tests/perf/canvas-scale-bench.mjs --scales D60 --scenarios far-dense-pan --gpu-mem-mb 512 --dpr 1.25 --runs 5
 *
 * 2026-10-31 远看密集（tests/perf/canvas-scale/farDense.mjs）：反馈现场那一屏（60 张真实帧、3 个组、240 条参考线），
 * 在 20% / 35% / 55% 三档平移、滚轮；除了帧间隔还量缺块率（主进程抓真实合成帧逐张比对，带阳性对照）、
 * Chromium 自己报的瓦片超限次数、结构读数（屏上每张卡的 DOM、解码像素、<video> 数、合成层数，结构超预算脚本非 0 退出）。
 * 「Windows 1080p 用户」的替身 = --gpu-mem-mb 512（桌面默认瓦片预算下限）+ --dpr 1.25（窗口按 1920×1040 物理像素折算）。
 *
 * 2026-10-15 卡顿场景表：「点一下到界面到位」「长文打字」「时间轴」「后台在忙时操作画布」这几类工作台场景
 * 也住在这里（tests/perf/canvas-scale/workbenchScenarios.mjs），共用夹具、启动器和帧探针；它们多出一个
 * responseMs（操作 → 界面到位再过两帧）和主进程往返（mainRoundTripMaxMs）。
 * 窗口默认挂在屏幕外、不抢焦点（--onscreen 才放回屏幕上）；隔离资料目录、零花费。
 *
 * 产物：tests/perf/results/canvas-scale-<label>.json（原始数字）+ stdout 表格。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchNomiApp, closeNomiApp, WALK_CLEANUP_UNCONFIRMED } from '../ux/_launchApp.mjs'
import { DRIVER_EVIDENCE_ROOT } from '../ux/_walkEvidence.mjs'
import { pickLiveWin } from '../ux/_liveWindow.mjs'
import { createCanvasPerformanceFixture, CANVAS_PERF_SCALES } from '../ux/fixtures/canvas-performance-fixture.mjs'
import { findCanvasBlankPoint, readCanvasFreeArea } from '../ux/_canvasHit.mjs'
import { autoPanSafeArea } from '../ux/canvas-perf/gestureGeometry.mjs'
import { canvasFitViewButton } from '../ux/_shell.mjs'
import { DOCUMENT_TYPING_SIZES, WORKBENCH_SCENARIOS, prepareWorkbenchLaunch, runWorkbenchScenario } from './canvas-scale/workbenchScenarios.mjs'
import { FIRST_FILM_SCENARIOS } from './canvas-scale/firstFilm.mjs'
import { FAR_DENSE_LAUNCH_ARGS, FAR_DENSE_LAUNCH_ENV, FAR_DENSE_SAMPLE_KEYS, FAR_DENSE_SCALES, FAR_DENSE_SCENARIOS, countLayers, createFarDenseFixture, farDenseStructureViolations, runFarDensePan, tileOomCounter } from './canvas-scale/farDense.mjs'
import { IPC_PROBE_MODULE, startDiagnostics } from './canvas-scale/diagnostics.mjs'
import {
  DEFAULT_DRAG_RADIUS_PX,
  MIN_DRAG_RADIUS_PX,
  SELECTION_OVERLAY_SELECTOR,
  buildSelectedNodeCandidates,
  buildSelectionOverlayCandidates,
  buildTargetNodeCandidates,
  computeCalmFreeBox,
  computeSafeGrabArea,
  deriveMainThreadOtherMs,
  summarizeCanvasDiagnostics,
  validateGroupFramePrecondition,
  validateLowZoomReached,
  validateRoundCompleteness,
  validateRoundSample,
  validateSelectionPrecondition,
} from './canvas-scale/selectionOverlayGrab.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
// 屏幕外窗口会被 Windows 判成「被遮挡」而停掉渲染帧：挂屏幕外时同时关掉遮挡判定，量到的帧才是真的。
const OFFSCREEN_MODULE = path.join(repoRoot, 'tests', 'ux', '_quietWalk.cjs')
const OFFSCREEN_CHROMIUM_ARGS = ['--disable-features=CalculateNativeWinOcclusion']
const FIRST_RUN_SEEN = Object.freeze({
  'nomi:locale:v1': 'zh-CN',
  'nomi:splash:v1': 'seen',
  'nomi:journey-tour:v1': 'seen',
  'nomi:canvas-gesture-hint:v1': 'seen',
  // E2E 画布桥（window.__nomiCanvasStore）：工作台场景数 store 写入次数、清理新建的卡要用。只挂只读桥，不改产品行为。
  __nomiE2E: '1',
})

const args = process.argv.slice(2)
const argValue = (name, fallback) => {
  const index = args.indexOf(name)
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback
}
const hasArg = (name) => args.includes(name)

const SCENARIO_NAMES = [
  // 同机对照组：同一个手势、同一个窗口，只拖 1 张卡。这台机器上常有 20+ 个工作树在跑活
  // （实测 load average 一度到 32），绝对毫秒数会随别人的负载漂；**比值**不会。
  // 所有「随 N 怎么长」的结论都要能在 scenario/control 这个比值上站得住。
  'drag-nodes-1',
  'drag-nodes-20',
  'drag-nodes-60',
  'drag-nodes-all',
  'drag-selection-overlay',
  'drag-group-frame-60',
  'drag-group-frame-200',
  'marquee-select-all',
  'wheel-zoom',
  'pan',
  'zoom-slider-drag',
  ...WORKBENCH_SCENARIOS,
  ...FAR_DENSE_SCENARIOS,
]
// 工作台场景、远看密集场景默认不跑（它们要的规模 / 后台负载各不相同，按场景表点名跑）；不带 --scenarios 时仍是原来那一组手势。
const GESTURE_SCENARIOS = SCENARIO_NAMES.filter((name) => !WORKBENCH_SCENARIOS.includes(name) && !FAR_DENSE_SCENARIOS.includes(name))
/** 远看密集规模（farDense.mjs）和通用夹具规模共用 --scales。 */
const ALL_SCALES = { ...CANVAS_PERF_SCALES, ...FAR_DENSE_SCALES }

if (hasArg('--help') || hasArg('-h')) {
  console.log(`用法：node tests/perf/canvas-scale-bench.mjs [选项]
  --scales     逗号分隔，默认 I60,I150,I300（可选：${Object.keys(ALL_SCALES).join(' / ')}）
  --scenarios  逗号分隔，默认全部手势：${GESTURE_SCENARIOS.join(' / ')}
               工作台场景（点名才跑）：${WORKBENCH_SCENARIOS.join(' / ')}
               远看密集（点名才跑，配 --scales D60）：${FAR_DENSE_SCENARIOS.join(' / ')}
  --gpu-mem-mb 把合成器的 GPU 瓦片预算钉成 N MiB（--force-gpu-mem-available-mb；512 = 桌面默认下限，16 = 压测档）
  --dpr        强制设备像素比，窗口按 1920×1040 物理像素折算（1.25 / 1.5 = Windows 1080p 125% / 150%）。
               不给时页面是设备像素比 1：启动器的 setViewportSize（Playwright）把页面钉在 1，Retina 也一样
  --gesture-zoom  适应视图后先滚轮放大到不低于这个缩放再量（0.41 = 刚过整卡线 0.40，同屏整卡最多）；默认只有 select-composer 放大到工作缩放
  --low-zoom   适应视图后先滚轮缩小到不高于这个缩放再量（例如 0.21 = 远景低缩放全览）；与 --gesture-zoom 互斥
  --runs       每个场景采样次数（默认 3，取中位数）
  --warmup     每个场景先做几次不计的预热（默认 0）
  --strict-cut-oracle  切点预算超限也判红（或 NOMI_ENFORCE_CUT_ORACLE=1）
  --extra-projects  库里另放 N 个小项目（默认 0）
  --diag-out   诊断腿：第一个计数样本抓 CDP trace、渲染 / 主进程 profile、IPC 计时、store 写、合成层（见 canvas-scale/diagnostics.mjs）
  --profile    对每个场景另抓一次 CDP CPU profile（JS 自时间前 25 名）
  --out        指定原始 JSON 文件路径
  --label      产物文件名后缀（默认 run）
  --out        原始采样 JSON 的完整输出路径
  --onscreen   窗口放在屏幕上（默认挂屏幕外、不抢焦点）`)
  process.exit(0)
}


const scales = argValue('--scales', 'I60,I150,I300').split(',').map((s) => s.trim()).filter(Boolean)
const scenarios = argValue('--scenarios', GESTURE_SCENARIOS.join(',')).split(',').map((s) => s.trim()).filter(Boolean)
const onscreen = hasArg('--onscreen')
const strictCutOracle = hasArg('--strict-cut-oracle') || process.env.NOMI_ENFORCE_CUT_ORACLE === '1'
const gestureZoom = Number(argValue('--gesture-zoom', 0)) || null
const lowZoomRaw = argValue('--low-zoom', '')
const lowZoom = lowZoomRaw ? Number(lowZoomRaw) : null
if (lowZoomRaw && (!Number.isFinite(lowZoom) || lowZoom < 0.2 || lowZoom >= 1)) {
  throw new Error(`--low-zoom 要在 [0.2, 1) 之间（例如 0.21），收到「${lowZoomRaw}」`)
}
if (gestureZoom && lowZoom) throw new Error('--gesture-zoom 与 --low-zoom 不能同时使用')
for (const scale of scales) if (!ALL_SCALES[scale]) throw new Error(`未知规模「${scale}」，可选：${Object.keys(ALL_SCALES).join(' / ')}`)
// 弱显卡档：Chromium 合成器的瓦片预算（桌面默认 ≥512MB，按屏幕大小放大）钉成 N MiB，装不下的瓦片不画（缺块）。
const gpuMemMb = argValue('--gpu-mem-mb', '')
if (gpuMemMb && !/^[1-9]\d*$/.test(gpuMemMb)) throw new Error(`--gpu-mem-mb 要正整数（MiB），收到「${gpuMemMb}」`)
// 设备像素比：瓦片内存跟物理像素走，所以窗口按「1920×1040 物理像素」折算 CSS 尺寸（Windows 1080p 去掉任务栏的工作区）。
const forcedDpr = argValue('--dpr', '')
if (forcedDpr && !/^[1-4](\.\d{1,2})?$/.test(forcedDpr)) throw new Error(`--dpr 要 1–4 之间的数（例如 1.25），收到「${forcedDpr}」`)
for (const scenario of scenarios) if (!SCENARIO_NAMES.includes(scenario)) throw new Error(`未知场景「${scenario}」，可选：${SCENARIO_NAMES.join(' / ')}`)
const runs = Math.max(1, Number(argValue('--runs', '3')))
// 预热：同一个 App 里先做几次不计的手势（JIT、图片解码缓存、懒加载块），再采 runs 次。
const warmup = Math.max(0, Number(argValue('--warmup', '0')))
// 库里另放几个小项目（每个 4 张图）：有些开销按「全部项目」算，单项目夹具看不出来。
const extraProjects = Math.max(0, Number(argValue('--extra-projects', '0')))
// 诊断腿：第一个计数样本的窗口里抓 trace / profile / IPC / store 写 / 合成层，落到这个目录（数字不进基线）。
const diagOut = argValue('--diag-out', '')
const withProfile = hasArg('--profile')
const label = argValue('--label', 'run')
const outPath = path.resolve(argValue('--out', path.join(repoRoot, 'tests/perf/results', `canvas-scale-${label}.json`)))

const sleep = (page, ms) => page.waitForTimeout(ms)

/** 圆弧拖动的半径（arcDrag：左右各扫这么远，只往下走这么远）。 */
const DRAG_RADIUS_PX = DEFAULT_DRAG_RADIUS_PX

async function calmFreeArea(page) {
  const free = await readCanvasFreeArea(page)
  const calm = autoPanSafeArea(await stageBox(page))
  return computeCalmFreeBox(free, calm)
}

async function grabSafeArea(page) {
  const free = await readCanvasFreeArea(page)
  const calm = autoPanSafeArea(await stageBox(page))
  return computeSafeGrabArea(free, calm, DRAG_RADIUS_PX)
}

/**
 * 采样窗口必须和「手势那一段」严格重合。
 *
 * 第一版把 CDP 指标读在 runScenario 前后，于是框选、建组、适应视图那几百毫秒
 * 也被算进了「拖动的 script 时间」——读数虚高且不可比。现在把两次读数绑在
 * **探针 start/stop 的同一行**：页内 rAF 计时器与主控侧的累计计数器量的是同一段。
 */
let activeCdp = null
let windowMetrics = { before: null, after: null }

// 诊断腿（--diag-out）：只在第一个计数样本的被测窗口里起停，抓 trace / 两个进程的 profile / IPC / store 写 / 合成层。
let diagPending = null
let diagStop = null

async function startWindow(page) {
  if (diagPending) {
    diagStop = await startDiagnostics({ ...diagPending, page, cdp: activeCdp })
    diagPending = null
  }
  windowMetrics = { before: activeCdp ? await readCdpMetrics(activeCdp) : null, after: null }
  await page.evaluate(() => window.__nomiScaleProbe.start())
}

async function stopWindow(page) {
  const raw = await page.evaluate(() => window.__nomiScaleProbe.stop())
  windowMetrics.after = activeCdp ? await readCdpMetrics(activeCdp) : null
  if (diagStop) {
    const stop = diagStop
    diagStop = null
    const summary = await stop()
    console.log(`    [diag] ${summary.label}：IPC ${summary.ipc?.length ?? '-'} 个频道，store 写 ${summary.storeWrites?.length ?? '-'} 次，合成层 ${summary.layersAfter?.layers ?? '-'}`)
  }
  return raw
}

const quantile = (values, q) => {
  const sorted = values.filter(Number.isFinite).slice().sort((a, b) => a - b)
  if (!sorted.length) return null
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))
  return Math.round(sorted[index] * 10) / 10
}
const median = (values) => quantile(values, 0.5)

/**
 * 页内采样器。刻意比 canvas-performance-benchmark 的探针**轻**：那份每帧都
 * querySelectorAll('img[src]') 数一遍加载中的图，在 300 节点档上这条自检本身就要
 * 几毫秒，会把被测对象的帧时抬上去（仪器噪声进读数）。这份每帧只记时间戳；
 * 「哪些节点被重写」交给 MutationObserver 异步累计，不进 rAF 回调。
 */
const PROBE_SOURCE = `(() => {
  window.__nomiScaleProbe = {
    start() {
      const viewport = document.querySelector('.react-flow__viewport')
      const rec = {
        t0: performance.now(),
        lastFrame: performance.now(),
        frames: 0,
        gaps: [],
        longTasks: [],
        // 每帧被写 style 的「节点包装器」数量：React Flow 给每个节点包一层
        // .react-flow__node，位移就写在它的 transform 上。一次手势里这个数的
        // 峰值 = 「这一帧有多少个节点实例的 DOM 被动过」。
        nodeStyleWrites: 0,
        touchedNodes: new Set(),
        perFlushTouched: [],
        subtreeMutations: 0,
        edgeRerenders: 0,
        touchedEdges: new Set(),
        measurementCount: 0,
        origGetBoundingClientRect: null,
      }
      if (!window.__nomiScaleOrigRect) window.__nomiScaleOrigRect = Element.prototype.getBoundingClientRect
      rec.origGetBoundingClientRect = window.__nomiScaleOrigRect
      Element.prototype.getBoundingClientRect = function nomiScaleRectProbe() {
        rec.measurementCount += 1
        return rec.origGetBoundingClientRect.call(this)
      }
      const frame = () => {
        const now = performance.now()
        if (rec.frames > 0) rec.gaps.push(now - rec.lastFrame)
        rec.lastFrame = now
        rec.frames += 1
        rec.raf = requestAnimationFrame(frame)
      }
      rec.raf = requestAnimationFrame(frame)
      if (viewport) {
        rec.mo = new MutationObserver((records) => {
          const touchedThisFlush = new Set()
          const touchedEdgesThisFlush = new Set()
          for (const record of records) {
            rec.subtreeMutations += 1
            const target = record.target instanceof Element ? record.target : record.target.parentElement
            if (!target) continue
            const edge = target.closest('.react-flow__edge')
            if (edge) {
              const edgeKey = edge.getAttribute('data-id') || edge.getAttribute('aria-label') || edge
              if ((record.type === 'attributes' && record.attributeName === 'd') || record.type === 'childList') {
                touchedEdgesThisFlush.add(edgeKey)
                rec.touchedEdges.add(edgeKey)
              }
              continue
            }
            const node = target.closest('.react-flow__node')
            if (!node) continue
            const id = node.getAttribute('data-id') || ''
            rec.touchedNodes.add(id)
            touchedThisFlush.add(id)
            if (record.type === 'attributes' && record.attributeName === 'style' && target === node) {
              rec.nodeStyleWrites += 1
            }
          }
          if (touchedThisFlush.size) rec.perFlushTouched.push(touchedThisFlush.size)
          if (touchedEdgesThisFlush.size) rec.edgeRerenders += touchedEdgesThisFlush.size
        })
        rec.mo.observe(viewport, { attributes: true, childList: true, subtree: true, characterData: true })
      }
      try {
        rec.po = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) rec.longTasks.push(entry.duration)
        })
        rec.po.observe({ entryTypes: ['longtask'] })
      } catch { /* longtask 不可用时其余指标仍有效 */ }
      this._record = rec
      return 'started'
    },
    stop() {
      const rec = this._record
      if (!rec) return null
      cancelAnimationFrame(rec.raf)
      rec.mo?.disconnect()
      rec.po?.disconnect()
      if (rec.origGetBoundingClientRect) {
        Element.prototype.getBoundingClientRect = rec.origGetBoundingClientRect
      }
      this._record = null
      const elapsedMs = performance.now() - rec.t0
      const stageRect = document.querySelector('.generation-canvas-v2__stage')?.getBoundingClientRect() ?? null
      const edgeNodes = Array.from(document.querySelectorAll('.react-flow__edge'))
      let visibleEdges = 0
      for (const edge of edgeNodes) {
        const pathEl = edge.querySelector('.react-flow__edge-path, .generation-canvas-v2__edge-path, path[d]')
        const d = pathEl?.getAttribute('d')
        if (!d || !d.trim()) continue
        const rect = (pathEl || edge).getBoundingClientRect()
        if (!(rect.width > 0 || rect.height > 0)) continue
        if (stageRect && (rect.right < stageRect.left || rect.left > stageRect.right || rect.bottom < stageRect.top || rect.top > stageRect.bottom)) continue
        visibleEdges += 1
      }
      return {
        elapsedMs,
        frames: rec.frames,
        gaps: rec.gaps,
        longTasks: rec.longTasks,
        nodeStyleWrites: rec.nodeStyleWrites,
        distinctTouchedNodes: rec.touchedNodes.size,
        maxTouchedPerFlush: rec.perFlushTouched.length ? Math.max(...rec.perFlushTouched) : 0,
        medianTouchedPerFlush: rec.perFlushTouched.length
          ? rec.perFlushTouched.slice().sort((a, b) => a - b)[Math.floor(rec.perFlushTouched.length / 2)]
          : 0,
        flushes: rec.perFlushTouched.length,
        subtreeMutations: rec.subtreeMutations,
        mountedNodes: document.querySelectorAll('.react-flow__node').length,
        mountedEdges: edgeNodes.length,
        visibleEdges,
        edgeRerenders: rec.edgeRerenders,
        distinctTouchedEdges: rec.touchedEdges.size,
        measurementCount: rec.measurementCount,
      }
    },
  }
  return 'installed'
})()`

function summarize(raw) {
  if (!raw) return null
  const gaps = Array.isArray(raw.gaps) ? raw.gaps.filter((gap) => Number.isFinite(gap) && gap >= 0) : []
  const frameP50Ms = quantile(gaps, 0.5)
  const frameP95Ms = quantile(gaps, 0.95)
  const summary = {
    elapsedMs: Math.round(raw.elapsedMs),
    frames: raw.frames,
    fps: Math.round((raw.frames / Math.max(1, raw.elapsedMs)) * 10000) / 10,
    frameP50Ms,
    frameP95Ms,
    frameMaxMs: gaps.length ? Math.round(Math.max(...gaps) * 10) / 10 : null,
    longTasks: raw.longTasks.length,
    longTaskMs: Math.round(raw.longTasks.reduce((sum, value) => sum + value, 0)),
    longTaskMaxMs: raw.longTasks.length ? Math.round(Math.max(...raw.longTasks)) : 0,
    nodeStyleWrites: raw.nodeStyleWrites,
    distinctTouchedNodes: raw.distinctTouchedNodes,
    maxTouchedPerFlush: raw.maxTouchedPerFlush,
    medianTouchedPerFlush: raw.medianTouchedPerFlush,
    domFlushes: raw.flushes,
    subtreeMutations: raw.subtreeMutations,
    mountedNodes: raw.mountedNodes,
    mountedEdges: raw.mountedEdges ?? null,
    visibleEdges: raw.visibleEdges ?? null,
    edgeRerenders: raw.edgeRerenders ?? 0,
    distinctTouchedEdges: raw.distinctTouchedEdges ?? 0,
    measurementCount: raw.measurementCount ?? 0,
  }
  return validateRoundSample(summary).ok ? summary : null
}

// ——— 手势 ———————————————————————————————————————————————

async function stageBox(page) {
  const box = await page.locator('.generation-canvas-v2__stage').boundingBox()
  if (!box) throw new Error('找不到画布舞台')
  return box
}

/**
 * 用真实的「适应视图」按钮把全部节点收进视口（用户看一大批图时就是这么干的）。
 *
 * 必须**验结果**不能只点一下：负载高时按钮可能在 React 还没接上 onClick 时就被点到，
 * 点击静默丢失，视口停在 zoom≈1 —— 于是后面「视口里只挂了 9 个节点」，
 * 看着像画布 bug，其实是前置条件没成立。这类假前提比测出错数字更坏。
 */
async function fitView(page, { expectZoomBelow = 0.9 } = {}) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    await canvasFitViewButton(page).click({ timeout: 15_000 })
    await sleep(page, 800)
    const viewport = await readViewport(page)
    if (viewport.zoom !== null && viewport.zoom < expectZoomBelow) return viewport
  }
  return readViewport(page)
}

/** 不在画布上量的工作台场景：每次采样前不做「适应视图」（那颗钮在创作 / 预览页上不存在）。 */
const OFF_CANVAS_SCENARIOS = new Set([...Object.keys(DOCUMENT_TYPING_SIZES), 'creation-toolbar-resize', 'creation-ai-rewrite-result', 'timeline-play', 'preview-select-clip', 'preview-play-switch-card', 'preview-version-look', 'timeline-scrub', 'timeline-trim-history', 'timeline-long-scrub', 'timeline-long-zoom', 'library-skill-open', 'library-prompt-open', 'library-prompt-scroll', 'library-prompt-search', 'chat-send-visible', 'chat-send-visible-10', 'chat-send-visible-50-tools', 'chat-send-visible-1000', 'chat-scroll-500', 'chat-scroll-500-cpu4x', 'window-narrow-drag', 'topbar-yield-resize', 'onboarding-connect-open', ...FIRST_FILM_SCENARIOS])
/**
 * 在「工作缩放」（约 100%）下量的场景：点卡出生成框是在正常干活的缩放下发生的，不是缩到全图。
 * 适应视图之后在舞台中间滚轮放大到 ≥0.95：10 / 100 / 200 三档的视口里都是同样大小的卡，差别只剩画布上一共有多少个节点。
 */
const WORKING_ZOOM_SCENARIOS = new Set(['select-composer'])
/** 工作台场景带进样本的数（主数 responseMs / mainRoundTripMaxMs，其余只看）。 */
const WORKBENCH_SAMPLE_KEYS = ['idleDraws', 'idleSaveIPC30', 'idleSnapshotWrites', 'idleQueries', 'supplierQueries', 'idleSeconds', 'waiting', 'spinners', 'animations', 'responseMs', 'firstFeedbackMs', 'coldResponseMs', 'storeWrites', 'mainRoundTripMaxMs', 'mainRoundTripP95Ms', 'keyP50Ms', 'keyMaxMs', 'fromNothing', 'fromClip', 'toCreation', 'toPreview', 'toGeneration', 'toList', 'toCanvas', 'generating', 'streamedCharsDuringPan', 'keys', 'paragraphs', 'created', 'playheadTravelPx', 'trimEndFrame', 'clipCount', 'panMovedPx', 'openMs', 'lookMs', 'drawMs', 'selectedChars', 'mediaRequests', 'remoteMediaRequests', 'mountedMedia', 'mountedCards', 'visibleCards', 'matchedCards', 'queueSettled', 'listCards', 'scrolledPx', 'expandResponseMs', 'hoverResponseMs', 'clickResponseMs', 'focusSettledMs', 'yieldFlips']
/** 预览播放 / 拖动场景的视频呈现与隐藏视频寻道硬约束：零呈现帧或隐藏 <video> 产生寻道必须判红。 */
const VIDEO_ORACLE_SCENARIOS = new Set(['timeline-play', 'timeline-scrub'])
const VIDEO_ORACLE_SAMPLE_KEYS = [
  'videoPresentedFrames',
  'videoTotalFramesDelta',
  'videoDroppedFrames',
  'videoFrameMaxGapMs',
  'videoFrameP95GapMs',
  'videoFirstFrameMs',
  'videoDistinctMediaFrames',
  'hiddenVideoCurrentTimeWrites',
  'hiddenVideoSeekingEvents',
  'hiddenMountedVideos',
  'hiddenMiniPreviewVideos',
  'standbyMountedVideos',
  'visibleElementSwitches',
  'hiddenElementFrameLeakCount',
  'displayHz',
  'refreshTickMs',
  'normalMaxFrameIntervalMs',
  'cutGapP50',
  'cutGapP95',
  'cutGapMax',
  'cutWindow500msP95Gap',
  'cutWindow500msMaxGap',
  'incomingFirstToSecondP50',
  'incomingFirstToSecondP95',
  'incomingFirstToSecondMax',
  'cutWindowPerCutMaxP95',
  'cutWindowPerCutMaxMax',
  'transitionExitElementSwaps',
  'firstFrameInPointErrorMs',
  'firstFrameInPointErrorFrames',
  'bgmDriftAfter30CutsMs',
  'bgmDriftFrames',
  'previewAudioContextCount',
  'previewAudioActiveSourceNodes',
  'playheadMonotonic',
  'fallbackCount',
  'fallbackRatio',
  'fallbackMaxGapMs',
  'sameSourceSplitCount',
  'sameSourceSplitMaxGapMs',
  'sameSourceSplitElementSwaps',
  'cutOraclePassed',
  'cutOracleViolations',
]
/** 场景结果里带进样本的数：工作台场景的 + 远看密集的缺块率（farDense.mjs）+ 视频呈现与隐藏寻道量具。 */
const SCENARIO_SAMPLE_KEYS = [...WORKBENCH_SAMPLE_KEYS, ...FAR_DENSE_SAMPLE_KEYS, ...VIDEO_ORACLE_SAMPLE_KEYS]

function videoPresentationViolations(sample, options = {}) {
  const failures = []
  if (typeof sample?.videoPresentedFrames !== 'number' || !Number.isFinite(sample.videoPresentedFrames) || sample.videoPresentedFrames <= 0) {
    failures.push(`rVFC 实际呈现视频帧数=${sample?.videoPresentedFrames ?? '缺失'}（零视频帧判红）`)
  }
  if ((sample?.hiddenVideoCurrentTimeWrites ?? 0) > 0) {
    failures.push(`隐藏 <video> 写入 currentTime ${sample.hiddenVideoCurrentTimeWrites} 次`)
  }
  if ((sample?.hiddenVideoSeekingEvents ?? 0) > 0) {
    failures.push(`隐藏 <video> 触发 seeking ${sample.hiddenVideoSeekingEvents} 次`)
  }
  if (sample?.hiddenElementFrameLeakCount > 0) {
    failures.push(`可见帧序列混入 ${sample.hiddenElementFrameLeakCount} 帧预热或隐藏视频`)
  }
  if (options.strictCutOracle && sample?.cutOraclePassed !== true) {
    failures.push(`切点验收失败（${sample?.cutOracleViolations?.join(', ') || '缺失'}）`)
  }
  return failures
}

function printCutOracle(sample) {
  const format = (value) => Number.isFinite(value) ? value.toFixed(1) : '-'
  const gap = [sample.cutGapP50, sample.cutGapP95, sample.cutGapMax].map(format).join('/')
  const windowGap = [sample.cutWindow500msP95Gap, sample.cutWindow500msMaxGap].map(format).join('/')
  const verdict = sample.cutOraclePassed ? 'PASS' : `FAIL (${sample.cutOracleViolations?.join(', ') || 'missing'})`
  const fallbackPercent = Number.isFinite(sample.fallbackRatio) ? sample.fallbackRatio * 100 : null
  console.log(`    · 切点 ${verdict}  p50/p95/max=${gap}ms  ±500ms p95/max=${windowGap}ms`
    + `  刷新率=${sample.displayHz ?? '-'}Hz  每拍=${format(sample.refreshTickMs)}ms  正常最大帧间隔=${format(sample.normalMaxFrameIntervalMs)}ms`)
  console.log(`      音频上下文=${sample.previewAudioContextCount ?? '-'}  活跃音源节点=${sample.previewAudioActiveSourceNodes ?? '-'}`
    + `  入点误差=${format(sample.firstFrameInPointErrorMs)}ms（${format(sample.firstFrameInPointErrorFrames)}帧）`
    + `  BGM漂移=${format(sample.bgmDriftAfter30CutsMs)}ms（${format(sample.bgmDriftFrames)}帧）  播放头单调=${sample.playheadMonotonic}`)
  console.log(`      预热=${sample.standbyMountedVideos}  交接=${sample.visibleElementSwitches}  混入=${sample.hiddenElementFrameLeakCount}`
    + `  回退=${sample.fallbackCount}（${format(fallbackPercent)}%，最大 ${format(sample.fallbackMaxGapMs)}ms）`
    + `  同源分割=${sample.sameSourceSplitCount}（换元素 ${sample.sameSourceSplitElementSwaps} 次，最大 ${format(sample.sameSourceSplitMaxGapMs)}ms）`)
}

async function zoomToWorkingScale(page, target = 0.95) {
  const stage = await stageBox(page)
  await page.mouse.move(stage.x + stage.width * 0.45, stage.y + stage.height * 0.4)
  for (let tick = 0; tick < 40; tick += 1) {
    const { zoom } = await readViewport(page)
    if (zoom !== null && zoom >= target) break
    await page.mouse.wheel(0, -120)
    await sleep(page, 60)
  }
  await sleep(page, 500)
  // 适应视图是点缩放簇那颗钮做的，焦点还停在钮上：接下来的空格（平移手势）松开时会按一下它、又适应视图一次，
  // 量完读回的缩放就成了适应视图那档（实测 0.543 量完读回 0.2）。滚轮不挪焦点，所以放大完让焦点离开那颗钮。
  await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur() })
  return readViewport(page)
}

async function zoomToLowScale(page, target = 0.21) {
  const stage = await stageBox(page)
  await page.mouse.move(stage.x + stage.width * 0.45, stage.y + stage.height * 0.4)
  let previousZoom = null
  let stagnant = 0
  for (let tick = 0; tick < 60; tick += 1) {
    const { zoom } = await readViewport(page)
    if (zoom !== null && zoom <= target) break
    if (previousZoom !== null && zoom !== null && Math.abs(zoom - previousZoom) < 0.001) {
      stagnant += 1
      if (stagnant >= 3) break
    } else {
      stagnant = 0
    }
    previousZoom = zoom
    const deltaY = zoom !== null && zoom <= target * 1.15 ? 25 : 120
    await page.mouse.wheel(0, deltaY)
    await sleep(page, 60)
  }
  await sleep(page, 500)
  await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur() })
  return readViewport(page)
}

/**
 * 真实框选：在**空白 pane** 上按住 Shift 按下、拖一个矩形、松手。
 * Shift 是必须的——React Flow 的 selectionOnDrag 只在 Shift 下起框（不按 Shift 是平移画布），
 * 第一次写这个 harness 时漏了它，结果「选中 0 个」看着像 bug 其实是手势不对。
 */
async function marqueeRect(page, { toY = null, record = false } = {}) {
  const stage = await stageBox(page)
  const start = await findCanvasBlankPoint(page, { preference: 'top-left', inset: 24 })
  if (!start) throw new Error('找不到画布空白起手点')
  const end = {
    x: stage.x + stage.width - 250,
    y: Math.min(toY ?? (stage.y + stage.height - 190), stage.y + stage.height - 190),
  }
  await page.mouse.move(start.x, start.y)
  await page.keyboard.down('Shift')
  await page.mouse.down()
  if (record) await startWindow(page)
  const steps = 24
  for (let index = 1; index <= steps; index += 1) {
    await page.mouse.move(
      start.x + ((end.x - start.x) * index) / steps,
      start.y + ((end.y - start.y) * index) / steps,
      { steps: 1 },
    )
    await sleep(page, 12)
  }
  const raw = record ? await stopWindow(page) : null
  await page.mouse.up()
  await page.keyboard.up('Shift')
  await sleep(page, 300)
  return raw
}

async function marqueeSelectAll(page, options = {}) {
  return marqueeRect(page, options)
}

async function readCanvasStateCounts(page) {
  return page.evaluate(() => {
    const store = window.__nomiCanvasStore?.getState?.()
    const domSelected = document.querySelectorAll('.react-flow__node.selected').length
    const domGroupIds = Array.from(document.querySelectorAll('.generation-canvas-v2__group-box[data-group-id]'))
      .map((el) => el.getAttribute('data-group-id'))
      .filter(Boolean)
    if (!store) {
      return {
        hasStore: false,
        totalNodes: null,
        selectedCount: null,
        selectedNodeIds: [],
        domSelected,
        groups: [],
        domGroupIds,
      }
    }
    const nodes = Array.isArray(store.nodes) ? store.nodes : []
    const selectedNodeIds = Array.isArray(store.selectedNodeIds) ? [...new Set(store.selectedNodeIds)] : []
    const groups = Array.isArray(store.groups)
      ? store.groups.map((group) => ({
        id: group.id,
        memberCount: Array.isArray(group.nodeIds) ? new Set(group.nodeIds).size : 0,
      }))
      : []
    return {
      hasStore: true,
      totalNodes: nodes.length,
      selectedCount: selectedNodeIds.length,
      selectedNodeIds,
      domSelected,
      groups,
      domGroupIds,
    }
  })
}

async function selectedCount(page) {
  const state = await readCanvasStateCounts(page)
  return state.hasStore ? state.selectedCount : state.domSelected
}

/**
 * 选中大约 count 个节点：按住 Shift 逐个点太慢（N=300 要点 300 下，而且屏外的点不到），
 * 所以框一个「刚好盖住前 count 个」的矩形——按 y 再按 x 排序取第 count 个的下沿当矩形底边。
 * 返回实际选中数（Partial 选择模式下会略多于 count，表里如实记录）。
 */
async function marqueeSelectCount(page, count) {
  const boxes = await page.evaluate(() => Array.from(document.querySelectorAll('.react-flow__node'))
    .map((element) => {
      const rect = element.getBoundingClientRect()
      return { x: rect.x, y: rect.y, w: rect.width, h: rect.height }
    })
    .sort((a, b) => (a.y - b.y) || (a.x - b.x)))
  if (boxes.length < count) return { ok: false, reason: `视口内只挂了 ${boxes.length} 个节点，凑不出 ${count}` }
  const target = boxes[count - 1]
  await marqueeRect(page, { toY: target.y + target.h * 0.55 })
  return { ok: true, selected: await selectedCount(page) }
}

/**
 * 找拖动抓手。多选之后 React Flow 会在选中集上面盖一层 `.react-flow__nodesselection-rect`
 * ——**用户真正抓到的就是它**（鼠标落在卡片上，命中的却是这层）。先按完整半径（90px）在罩子交集里粗扫 + 密扫，
 * 窄带或靠边罩子（如 I600 前两行）自动收紧安全圆弧半径（>= 24px、仍严格留在安全区内）确保不撞自动平移带；
 * `requireOverlay: true` 用于「抓选区罩子拖」正式场景，罩子缺失或全被挡时 fail-closed 不静默退回单卡。
 */
async function selectedNodeGrabPoint(page, { requireOverlay = false } = {}) {
  const calmFree = await calmFreeArea(page)
  const geometry = await page.evaluate((overlaySelector) => {
    const toBox = (el) => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }
    }
    const overlay = document.querySelector(overlaySelector)
    const selectedNodes = Array.from(document.querySelectorAll('.react-flow__node.selected')).map(toBox).filter(Boolean)
    return { overlayRect: toBox(overlay), selectedNodeRects: selectedNodes }
  }, SELECTION_OVERLAY_SELECTOR)

  const overlayCandidates = geometry.overlayRect
    ? buildSelectionOverlayCandidates(geometry.overlayRect, calmFree, {
      maxRadius: DRAG_RADIUS_PX,
      minRadius: MIN_DRAG_RADIUS_PX,
    })
    : []
  const nodeCandidates = requireOverlay
    ? []
    : buildSelectedNodeCandidates(geometry.selectedNodeRects, calmFree, {
      maxRadius: DRAG_RADIUS_PX,
      minRadius: MIN_DRAG_RADIUS_PX,
    })

  return page.evaluate(({ overlaySelector, overlayCandidates: oCands, nodeCandidates: nCands, requireOverlay: mustHitOverlay }) => {
    const overlay = document.querySelector(overlaySelector)
    let firstBlocker = null
    if (overlay) {
      for (const candidate of oCands) {
        const hit = document.elementFromPoint(candidate.x, candidate.y)
        if (hit && (hit === overlay || overlay.contains(hit) || Boolean(hit.closest?.(overlaySelector)))) {
          return { x: candidate.x, y: candidate.y, radius: candidate.radius, via: 'nodesselection-rect' }
        }
        if (!firstBlocker && hit) firstBlocker = String(hit.className || hit.tagName)
      }
      if (mustHitOverlay) {
        return {
          blocked: true,
          via: oCands.length ? `blocked-overlay:${firstBlocker || 'occluded'}` : 'overlay-outside-safe-area',
        }
      }
    } else if (mustHitOverlay) {
      return { blocked: true, via: 'missing-nodesselection-rect' }
    }

    const selectedNodes = Array.from(document.querySelectorAll('.react-flow__node.selected'))
    for (const candidate of nCands) {
      const node = selectedNodes[candidate.nodeIndex]
      if (!node) continue
      const hit = document.elementFromPoint(candidate.x, candidate.y)
      if (hit && node.contains(hit)) return { x: candidate.x, y: candidate.y, radius: candidate.radius, via: 'node' }
      if (!firstBlocker && hit) firstBlocker = String(hit.className || hit.tagName)
    }

    const first = selectedNodes[0]
    if (!first) return null
    const rect = first.getBoundingClientRect()
    const x = Math.round(rect.left + rect.width * 0.5)
    const y = Math.round(rect.top + rect.height * 0.5)
    const hit = document.elementFromPoint(x, y)
    return { x, y, via: `blocked-by:${firstBlocker || (hit ? hit.className || hit.tagName : 'nothing')}`, blocked: true }
  }, { overlaySelector: SELECTION_OVERLAY_SELECTOR, overlayCandidates, nodeCandidates, requireOverlay })
}

/**
 * 单卡拖动抓手：如果指定了 `requiredNodeId`（如星形高出度夹具 `I200STAR60` 的中心枢纽），
 * 强制只命中该节点，绝不静默回退到普通节点；未指定时在安全区内找任意一张可点到的卡。
 */
async function anyNodeGrabPoint(page, requiredNodeId = null) {
  const calmFree = await calmFreeArea(page)
  const nodes = await page.evaluate(() => Array.from(document.querySelectorAll('.react-flow__node')).map((el) => {
    const r = el.getBoundingClientRect()
    return { id: el.getAttribute('data-id') || '', left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }
  }))

  const { candidates, missingRequired } = buildTargetNodeCandidates(nodes, calmFree, {
    requiredNodeId,
    maxRadius: DRAG_RADIUS_PX,
    minRadius: MIN_DRAG_RADIUS_PX,
  })
  if (requiredNodeId && missingRequired) {
    return { blocked: true, via: `missing-required-node:${requiredNodeId}` }
  }
  if (requiredNodeId && !candidates.length) {
    return { blocked: true, via: `required-node-outside-safe-area:${requiredNodeId}` }
  }

  return page.evaluate(({ list, targetId }) => {
    let firstBlocker = null
    for (const candidate of list) {
      const hit = document.elementFromPoint(candidate.x, candidate.y)
      const node = hit?.closest?.('.react-flow__node')
      const hitNodeId = node?.getAttribute('data-id') || ''
      if (node && (!targetId || hitNodeId === targetId) && (!candidate.id || hitNodeId === candidate.id)) {
        return { x: candidate.x, y: candidate.y, radius: candidate.radius, nodeId: hitNodeId }
      }
      if (!firstBlocker) {
        if (hitNodeId && targetId && hitNodeId !== targetId) firstBlocker = `other-node:${hitNodeId}`
        else if (hit) firstBlocker = String(hit.className || hit.tagName)
      }
    }
    if (targetId) {
      return { blocked: true, via: `blocked-required-node:${targetId}:${firstBlocker || 'occluded'}` }
    }
    return null
  }, { list: candidates, targetId: requiredNodeId })
}

/** 2 秒匀速圆弧拖动：真手不会走直线，圆弧还能保证不撞舞台边（撞边会触发自动平移，另一族现象）。 */
async function arcDrag(page, origin, { radius = DRAG_RADIUS_PX, durationMs = 2000, stepMs = 8 }) {
  await page.mouse.move(origin.x, origin.y)
  await page.mouse.down()
  await sleep(page, 60)
  await startWindow(page)
  const steps = Math.round(durationMs / stepMs)
  for (let index = 1; index <= steps; index += 1) {
    const angle = (index / steps) * Math.PI * 2
    await page.mouse.move(
      origin.x + Math.sin(angle) * radius,
      origin.y + (1 - Math.cos(angle)) * radius * 0.5,
      { steps: 1 },
    )
    await sleep(page, stepMs)
  }
  const raw = await stopWindow(page)
  await page.mouse.up()
  await sleep(page, 400)
  return raw
}

async function groupSelected(page) {
  // 快捷键是 **Cmd/Ctrl+G**（useCanvasShortcuts.ts:147 在 `if (!mod) return` 之后才判 g）。
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+g' : 'Control+g')
  await sleep(page, 600)
  return page.evaluate(() => document.querySelectorAll('.generation-canvas-v2__group-box[data-group-id]').length)
}

/**
 * 找组框本体上能按下去的一点。组框画在卡片**下面**，只有三种地方露出来：
 * 顶部标签条那一条、四周 24px 的内边距环、以及卡片之间的空隙（栅格间距 70×120，
 * 比卡片本身还好找）。所以这里不按比例粗扫，而是按屏幕像素密扫一遍整个框，
 * 第一个 elementFromPoint 命中框本体的点就用它。扫不到要说清楚命中的是谁。
 */
async function groupFrameGrabPoint(page, groupId = null) {
  const calmFree = await calmFreeArea(page)
  const area = await grabSafeArea(page)
  return page.evaluate(({ area, calmFree, maxRadius, minRadius, targetGroupId }) => {
    const frame = targetGroupId
      ? Array.from(document.querySelectorAll('.generation-canvas-v2__group-box[data-group-id]'))
        .find((el) => el.getAttribute('data-group-id') === targetGroupId) || null
      : document.querySelector('.generation-canvas-v2__group-box[data-group-id]')
    if (!frame) return null
    const rect = frame.getBoundingClientRect()
    const inSafeArea = (x, y) => (
      x >= area.minX && x <= area.maxX && y >= area.minY && y <= area.maxY
    )
    const blockers = new Map()
    const step = 8
    let fallbackHit = null
    for (let y = rect.top + 3; y <= rect.bottom - 3; y += step) {
      for (let x = rect.left + 3; x <= rect.right - 3; x += step) {
        const px = Math.round(x)
        const py = Math.round(y)
        if (px < calmFree.left + minRadius || px > calmFree.right - minRadius || py < calmFree.top || py > calmFree.bottom - minRadius) continue
        const hit = document.elementFromPoint(px, py)
        if (hit === frame) {
          if (inSafeArea(px, py)) return { x: px, y: py, radius: maxRadius, via: 'group-box' }
          const safeRadius = Math.min(maxRadius, Math.floor(Math.min(px - calmFree.left, calmFree.right - px, calmFree.bottom - py)))
          if (safeRadius >= minRadius && (!fallbackHit || safeRadius > fallbackHit.radius)) {
            fallbackHit = { x: px, y: py, radius: safeRadius, via: 'group-box' }
          }
          continue
        }
        const key = hit ? `${hit.tagName}.${String(hit.className).slice(0, 40)}` : 'nothing'
        blockers.set(key, (blockers.get(key) || 0) + 1)
      }
    }
    if (fallbackHit) return fallbackHit
    const top = [...blockers.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([key, n]) => `${key}×${n}`)
    return { blocked: true, via: `组框全被挡：${top.join(' | ') || '框不在安全区内'}` }
  }, { area, calmFree, maxRadius: DRAG_RADIUS_PX, minRadius: MIN_DRAG_RADIUS_PX, targetGroupId: groupId })
}

async function wheelZoom(page) {
  const stage = await stageBox(page)
  const center = { x: stage.x + stage.width * 0.4, y: stage.y + stage.height * 0.4 }
  await page.mouse.move(center.x, center.y)
  await startWindow(page)
  for (let index = 0; index < 40; index += 1) {
    await page.mouse.wheel(0, index < 20 ? -60 : 60)
    await sleep(page, 45)
  }
  return stopWindow(page)
}

async function panCanvas(page) {
  const area = await grabSafeArea(page)
  const origin = { x: (area.minX + area.maxX) / 2, y: (area.minY + area.maxY) / 2 }
  await page.mouse.move(origin.x, origin.y)
  await page.keyboard.down('Space')
  await page.mouse.down()
  await startWindow(page)
  const steps = 120
  for (let index = 1; index <= steps; index += 1) {
    const angle = (index / steps) * Math.PI * 2
    await page.mouse.move(origin.x + Math.sin(angle) * 80, origin.y + (1 - Math.cos(angle)) * 40, { steps: 1 })
    await sleep(page, 14)
  }
  const raw = await stopWindow(page)
  await page.mouse.up()
  await page.keyboard.up('Space')
  await sleep(page, 250)
  return raw
}

async function zoomSliderDrag(page) {
  const slider = page.locator('.generation-canvas-v2__stage input[type="range"]').first()
  if (!(await slider.count())) return null
  const box = await slider.boundingBox()
  if (!box) return null
  const y = box.y + box.height / 2
  await page.mouse.move(box.x + box.width * 0.5, y)
  await page.mouse.down()
  await startWindow(page)
  const steps = 90
  for (let index = 1; index <= steps; index += 1) {
    const ratio = 0.5 + Math.sin((index / steps) * Math.PI * 2) * 0.42
    await page.mouse.move(box.x + box.width * ratio, y, { steps: 1 })
    await sleep(page, 18)
  }
  const raw = await stopWindow(page)
  await page.mouse.up()
  await sleep(page, 400)
  return raw
}

// ——— 场景编排 ———————————————————————————————————————————

async function readViewport(page) {
  return page.evaluate(() => {
    const viewport = document.querySelector('.react-flow__viewport')
    const matrix = viewport ? new DOMMatrixReadOnly(getComputedStyle(viewport).transform) : null
    const stageRect = document.querySelector('.generation-canvas-v2__stage')?.getBoundingClientRect() ?? null
    const edgeNodes = Array.from(document.querySelectorAll('.react-flow__edge'))
    let visibleEdges = 0
    for (const edge of edgeNodes) {
      const pathEl = edge.querySelector('.react-flow__edge-path, .generation-canvas-v2__edge-path, path[d]')
      const d = pathEl?.getAttribute('d')
      if (!d || !d.trim()) continue
      const rect = (pathEl || edge).getBoundingClientRect()
      if (!(rect.width > 0 || rect.height > 0)) continue
      if (stageRect && (rect.right < stageRect.left || rect.left > stageRect.right || rect.bottom < stageRect.top || rect.top > stageRect.bottom)) continue
      visibleEdges += 1
    }
    return {
      zoom: matrix ? Math.round(matrix.a * 1000) / 1000 : null,
      mountedNodes: document.querySelectorAll('.react-flow__node').length,
      mountedEdges: edgeNodes.length,
      visibleEdges,
      // 轻量档（canvasNodeLevelOfDetail.ts）会换掉卡片内部渲染，所以每一行都得记下来，否则两档之间比的不是同一个东西。
      // 轻量卡的标记是 data-render-mode="lightweight"（LightweightGenerationNode）；以前这里数的两个选择器早没人写了，恒为 0。
      lightweightNodes: document.querySelectorAll('[data-render-mode="lightweight"]').length,
    }
  })
}

/**
 * 手势前后各读一次 CDP Performance 指标，差值就是这段手势里的
 * 「JS 跑了多久 / 样式重算多久 / 布局多久」。这条比 CPU profile 便宜得多（两次同步调用），
 * 所以每次采样都开着——帧时间只告诉你「卡了」，这三个数才告诉你「卡在哪一层」。
 * 注意它是**累计计数器**，只有差值有意义；绘制、合成、事件派发、图片解码派发与其它浏览器内部工作
 * 没有单独计数器，所以「TaskDuration − Script − Style − Layout」记为 `mainThreadOtherMs`（主线程其它忙），
 * 不能解读为纯绘制耗时。
 */
async function readCdpMetrics(cdp) {
  const response = await cdp.send('Performance.getMetrics').catch(() => null)
  const map = new Map((response?.metrics || []).map((metric) => [metric.name, metric.value]))
  return {
    scriptMs: (map.get('ScriptDuration') || 0) * 1000,
    layoutMs: (map.get('LayoutDuration') || 0) * 1000,
    styleMs: (map.get('RecalcStyleDuration') || 0) * 1000,
    taskMs: (map.get('TaskDuration') || 0) * 1000,
    layoutCount: map.get('LayoutCount') || 0,
    styleCount: map.get('RecalcStyleCount') || 0,
    nodes: map.get('Nodes') || 0,
    jsHeapMb: Math.round(((map.get('JSHeapUsedSize') || 0) / 1024 / 1024) * 10) / 10,
  }
}

function diffCdpMetrics(before, after) {
  if (!before || !after) return null
  const round = (value) => Math.round(value * 10) / 10
  return {
    scriptMs: round(after.scriptMs - before.scriptMs),
    styleMs: round(after.styleMs - before.styleMs),
    layoutMs: round(after.layoutMs - before.layoutMs),
    taskMs: round(after.taskMs - before.taskMs),
    layoutCount: after.layoutCount - before.layoutCount,
    styleCount: after.styleCount - before.styleCount,
    jsHeapMb: after.jsHeapMb,
  }
}

async function runScenario(page, scenario, fixture, workbench = null) {
  if (WORKBENCH_SCENARIOS.includes(scenario)) return runWorkbenchScenario(page, scenario, { ...workbench, fixture, startWindow, stopWindow, stageBox })
  if (FAR_DENSE_SCENARIOS.includes(scenario)) return runFarDensePan(page, { expectedDpr: forcedDpr || null, app: workbench?.app, fixture, startWindow, stopWindow, stageBox, readViewport, tileLog: true })
  const nodeTotal = fixture.summary.nodes
  if (scenario === 'drag-nodes-1') {
    await page.keyboard.press('Escape')
    await sleep(page, 200)
    const requiredNodeId = fixture.summary.starHubNodeId ?? null
    const grab = await anyNodeGrabPoint(page, requiredNodeId)
    if (!grab) return { skipped: '找不到可抓取的节点' }
    if (grab.blocked) return { skipped: `指定星形枢纽节点不可抓取：${grab.via}` }
    if (requiredNodeId && grab.nodeId !== requiredNodeId) {
      return { skipped: `星形枢纽节点不匹配：期望 ${requiredNodeId}，实际 ${grab.nodeId}` }
    }
    await page.mouse.click(grab.x, grab.y)
    await sleep(page, 300)
    if (requiredNodeId) {
      const state = await readCanvasStateCounts(page)
      if (!state.hasStore || !state.selectedNodeIds.includes(requiredNodeId)) {
        return { skipped: `点击后未选中指定星形枢纽节点 ${requiredNodeId}（当前选中 ${state.selectedNodeIds.join(',') || '无'}）` }
      }
    }
    const viewport = await readViewport(page)
    const raw = await arcDrag(page, grab, { radius: grab.radius ?? DRAG_RADIUS_PX })
    return {
      selected: await selectedCount(page),
      raw,
      viewport,
      path: requiredNodeId
        ? `react-flow-kernel (star-hub:${grab.nodeId})`
        : 'react-flow-kernel (single node · 对照组)',
    }
  }
  if (scenario === 'drag-selection-overlay') {
    await page.keyboard.press('Escape')
    await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur() })
    const want = Math.min(20, nodeTotal)
    const selection = await marqueeSelectCount(page, want)
    if (!selection.ok) return { skipped: selection.reason }
    const canvasState = await readCanvasStateCounts(page)
    const selCheck = validateSelectionPrecondition({ scenario, want, nodeTotal, canvasState, exact: false })
    if (!selCheck.ok) return { skipped: selCheck.reason }
    const selected = selCheck.selectedCount
    const grab = await selectedNodeGrabPoint(page, { requireOverlay: true })
    if (!grab) return { skipped: '一个选中的节点都没有' }
    if (grab.blocked) return { skipped: `选区罩子抓手被挡：${grab.via}` }
    const viewport = await readViewport(page)
    const raw = await arcDrag(page, grab, { radius: grab.radius ?? DRAG_RADIUS_PX })
    return { selected, raw, viewport, path: `react-flow-selection-overlay (${grab.via} · r=${grab.radius ?? DRAG_RADIUS_PX})` }
  }
  if (scenario.startsWith('drag-nodes-')) {
    const suffix = scenario.slice('drag-nodes-'.length)
    const want = suffix === 'all' ? nodeTotal : Number(suffix)
    const exactAll = suffix === 'all' || want >= nodeTotal
    await page.keyboard.press('Escape')
    await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur() })
    // 全选走 Cmd+A（产品里真有这条路，useCanvasShortcuts.ts），框选够不到屏外的卡。
    let selection
    if (exactAll) {
      await page.keyboard.press(process.platform === 'darwin' ? 'Meta+a' : 'Control+a')
      await sleep(page, 500)
      selection = { ok: true }
    } else {
      selection = await marqueeSelectCount(page, want)
    }
    if (!selection.ok) return { skipped: selection.reason }
    const canvasState = await readCanvasStateCounts(page)
    const selCheck = validateSelectionPrecondition({ scenario, want, nodeTotal, canvasState, exact: exactAll })
    if (!selCheck.ok) return { skipped: selCheck.reason }
    const selected = selCheck.selectedCount
    const grab = await selectedNodeGrabPoint(page)
    if (!grab) return { skipped: '一个选中的节点都没有' }
    if (grab.blocked) return { skipped: `抓手被挡：${grab.via}` }
    const viewport = await readViewport(page)
    const raw = await arcDrag(page, grab, { radius: grab.radius ?? DRAG_RADIUS_PX })
    return { selected, raw, viewport, path: `react-flow-kernel (${grab.via} · r=${grab.radius ?? DRAG_RADIUS_PX})` }
  }
  if (scenario.startsWith('drag-group-frame-')) {
    const want = Number(scenario.slice('drag-group-frame-'.length))
    const requireExactCount = scenario === 'drag-group-frame-200'
    if (!Number.isFinite(want) || want < 2 || nodeTotal < want) {
      return {
        skipped: `${scenario}：当前档位只有 ${nodeTotal} 张卡，要求${requireExactCount ? '精确' : '至少'} ${want} 张卡入组（不适用）`,
      }
    }
    const exactAll = want === nodeTotal
    await page.keyboard.press('Escape')
    await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur() })
    let selection
    if (exactAll) {
      await page.keyboard.press(process.platform === 'darwin' ? 'Meta+a' : 'Control+a')
      await sleep(page, 500)
      selection = { ok: true }
    } else {
      selection = await marqueeSelectCount(page, want)
    }
    if (!selection.ok) return { skipped: selection.reason }
    const beforeGroupState = await readCanvasStateCounts(page)
    const selCheck = validateSelectionPrecondition({
      scenario,
      want,
      nodeTotal,
      canvasState: beforeGroupState,
      exact: exactAll || requireExactCount,
    })
    if (!selCheck.ok) return { skipped: selCheck.reason }
    const beforeGroupIds = new Set(beforeGroupState.groups.map((group) => group.id))
    const frames = await groupSelected(page)
    if (!frames) return { skipped: '按 Cmd+G 没有建出组框' }
    const afterGroupState = await readCanvasStateCounts(page)
    const groupCheck = validateGroupFramePrecondition({
      scenario,
      want,
      nodeTotal,
      expectedMembers: requireExactCount ? want : selCheck.selectedCount,
      beforeGroupIds,
      canvasState: afterGroupState,
    })
    if (!groupCheck.ok) return { skipped: groupCheck.reason }
    // 建完组先点空白清掉选中：否则 React Flow 的选区罩子（.react-flow__nodesselection-rect）
    // 整个盖在组框上面，抓到的是罩子不是框，量的就成了另一条路。用户先建组、再点别处、
    // 然后去搬这个框，也正是这个顺序。
    const blank = await findCanvasBlankPoint(page, { preference: 'top-left', inset: 24 })
    if (blank) await page.mouse.click(blank.x, blank.y)
    await sleep(page, 400)
    const grab = await groupFrameGrabPoint(page, groupCheck.groupId)
    if (!grab) return { skipped: `画布上找不到组框元素 ${groupCheck.groupId}` }
    if (grab.blocked) return { skipped: grab.via }
    const viewport = await readViewport(page)
    const raw = await arcDrag(page, grab, { radius: grab.radius ?? DRAG_RADIUS_PX })
    return { selected: groupCheck.memberCount, raw, viewport, path: `useCanvasSelectionDrag（组框拖动预览 · r=${grab.radius ?? DRAG_RADIUS_PX}）` }
  }
  if (scenario === 'marquee-select-all') {
    await page.keyboard.press('Escape')
    const viewport = await readViewport(page)
    const raw = await marqueeSelectAll(page, { record: true })
    return { selected: await selectedCount(page), raw, viewport, path: 'react-flow-selection' }
  }
  if (scenario === 'wheel-zoom') {
    await page.keyboard.press('Escape')
    return { raw: await wheelZoom(page), viewport: await readViewport(page), path: 'react-flow-viewport' }
  }
  if (scenario === 'pan') {
    await page.keyboard.press('Escape')
    return { raw: await panCanvas(page), viewport: await readViewport(page), path: 'react-flow-viewport' }
  }
  if (scenario === 'zoom-slider-drag') {
    await page.keyboard.press('Escape')
    return { raw: await zoomSliderDrag(page), viewport: await readViewport(page), path: 'zoomTo(duration:120)' }
  }
  throw new Error(`未知场景 ${scenario}`)
}

async function openFixtureProject(app, page, fixture) {
  const card = page.locator('[data-project-card]', { hasText: fixture.record.name }).first()
  await card.waitFor({ timeout: 30_000 })
  await card.click()
  await sleep(page, 1200)
  const continueButton = page.locator('[data-project-card]', { hasText: fixture.record.name }).getByText('继续创作').first()
  if (await continueButton.count().catch(() => 0)) await continueButton.click().catch(() => {})
  await page.locator('.generation-canvas-v2__stage').waitFor({ timeout: 60_000 })
  await page.waitForFunction(() => document.querySelectorAll('.react-flow__node').length > 0, undefined, { timeout: 60_000 })
  // 等图片解码落定：连续 3 次读数不变才算稳（不是等固定秒数——300 档比 60 档慢得多）。
  let stable = 0
  let previous = ''
  for (let attempt = 0; attempt < 40 && stable < 3; attempt += 1) {
    await sleep(page, 300)
    const key = await page.evaluate(() => {
      const images = Array.from(document.querySelectorAll('img[src]'))
      return `${document.querySelectorAll('.react-flow__node').length}:${images.length}:${images.filter((image) => image.complete).length}`
    })
    stable = key === previous ? stable + 1 : 0
    previous = key
  }
}

async function collectProfile(cdp, fn) {
  await cdp.send('Profiler.enable').catch(() => {})
  await cdp.send('Profiler.setSamplingInterval', { interval: 200 }).catch(() => {})
  await cdp.send('Profiler.start').catch(() => {})
  const result = await fn()
  const profile = await cdp.send('Profiler.stop').catch(() => null)
  if (!profile?.profile) return { result, top: [] }
  const byKey = new Map()
  let totalHits = 0
  for (const node of profile.profile.nodes) {
    const hits = node.hitCount || 0
    if (!hits) continue
    totalHits += hits
    const frame = node.callFrame || {}
    const url = String(frame.url || '').split('/').pop() || '(anonymous)'
    const key = `${frame.functionName || '(anonymous)'} @ ${url}`
    byKey.set(key, (byKey.get(key) || 0) + hits)
  }
  const top = [...byKey.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 25)
    .map(([key, hits]) => ({ frame: key, hits, share: Math.round((hits / Math.max(1, totalHits)) * 1000) / 10 }))
  return { result, top, totalHits, sampleIntervalUs: 200 }
}

async function main() {
  fs.mkdirSync(path.dirname(outPath), { recursive: true })
  const machine = currentPerfMachine()
  const machineDetails = {
    platform: process.platform,
    arch: process.arch,
    cpus: os.cpus().length,
    cpuModel: os.cpus()[0]?.model || 'unknown',
    memoryGb: Math.round(os.totalmem() / 1024 ** 3),
    node: process.version,
    build: 'dist (pnpm build) + dev Electron binary',
    viewport: forcedDpr ? { width: Math.round(1920 / Number(forcedDpr)), height: Math.round(1040 / Number(forcedDpr)) } : { width: 1600, height: 1000 },
    gpuMemMb: gpuMemMb ? Number(gpuMemMb) : null,
    dpr: forcedDpr ? Number(forcedDpr) : null,
  }
  const results = []
  const videoOracleFailures = []
  const incompleteFailures = []
  const zoomMeta = {
    ...(lowZoom !== null ? { lowZoom } : {}),
    ...(gestureZoom !== null ? { gestureZoom } : {}),
  }
  for (const scale of scales) {
    const fixtureRoot = makeTempDir(`nomi-canvas-scale-${scale}-`)
    const projectsDir = path.join(fixtureRoot, 'projects')
    fs.mkdirSync(projectsDir, { recursive: true })
    // 带项目身份：没有身份的夹具项目启动后会被后台补身份、改写清单，和用户的真项目不是一个状态。
    // 陪衬项目（--extra-projects N）：用户的库里不止一个项目，有些开销按「全部项目」算（例如生成框的素材候选要扫所有项目的素材）。
    const extraFixtures = Array.from({ length: extraProjects }, (_, index) => createCanvasPerformanceFixture({
      projectsDir, scale: 'REALIMG', projectId: `project-extra-${index + 1}`, projectName: `ZZ 陪衬项目 ${index + 1}`, projectDirName: `ZZ-extra-${index + 1}`, withProjectIdentity: true,
    }))
    const fixture = FAR_DENSE_SCALES[scale]
      ? createFarDenseFixture({ projectsDir, scale })
      : createCanvasPerformanceFixture({ projectsDir, scale, withProjectIdentity: true })
    if (extraFixtures.length) {
      const now = Date.now()
      fs.writeFileSync(path.join(projectsDir, 'recent-workspaces.json'), JSON.stringify([fixture, ...extraFixtures].map((project, index) => ({
        id: project.record.id, name: project.record.name, rootPath: path.resolve(project.projectRoot), lastOpenedAt: now - index * 1000, missing: false,
      })), null, 2))
    }
    console.log(`\n=== 规模 ${scale}：${fixture.summary.nodes} 个节点 / ${fixture.summary.edges} 条边${extraFixtures.length ? ` / 库里另有 ${extraFixtures.length} 个项目` : ''} ===`)
    for (const scenario of scenarios) {
      // 一个（规模 × 场景）起一次 app，里面跑 runs 次采样：每次手势都从「无选中 + 适应视图」
      // 重置，圆弧拖动走满一圈回到原点，所以样本之间的初始条件是同一个。
      // 组框场景会**改变项目状态**（建出一个组），所以它靠这一层的独立实例隔离，
      // 不会污染后面的场景。
      const samples = []
      const roundFailures = []
      let meta = null
      let profileTop = null
      let launchError = null
      let cleanupFailed = false
      let app = null
      const scenarioRoot = makeTempDir(`nomi-canvas-scale-${scale}-${scenario}-`)
      const extras = WORKBENCH_SCENARIOS.includes(scenario)
        ? await prepareWorkbenchLaunch(scenario, { fixture, root: scenarioRoot, repoRoot })
        : { launch: {}, close: async () => {} }
      // 同一个 App 实例里跨采样保留的东西（例如生成框懒加载块拉没拉过、后台任务起没起）。
      const workbenchState = {}
      try {
        const extra = extras.launch
        const launched = await launchNomiApp({
          name: `canvas-scale-${scale}`,
          projectsDir,
          timeout: 120_000,
          viewportSize: machineDetails.viewport,
          settleMs: 1200,
          ...(extra.settingsDir ? { settingsDir: extra.settingsDir } : {}),
          // 夹具要按这一份 userData 加密供应商钥匙（safeStorage）时，App 必须用同一份（付费卡那两条）。
          ...(extra.userDataDir ? { userDataDir: extra.userDataDir } : {}),
          args: [
            '--no-proxy-server', ...(onscreen ? [] : OFFSCREEN_CHROMIUM_ARGS),
            ...(gpuMemMb ? [`--force-gpu-mem-available-mb=${gpuMemMb}`] : []),
            ...(forcedDpr ? [`--force-device-scale-factor=${forcedDpr}`] : []),
            // 远看密集要数 Chromium 自己的瓦片超限日志：只给这一类场景开日志，别的场景不多一路 stderr。
            ...(FAR_DENSE_SCENARIOS.includes(scenario) || gestureZoom ? FAR_DENSE_LAUNCH_ARGS : []),
          ],
          mainRequire: [...(extra.mainRequire ?? []), ...(onscreen ? [] : [OFFSCREEN_MODULE]), ...(diagOut ? [IPC_PROBE_MODULE] : [])],
          initialLocalStorage: { ...FIRST_RUN_SEEN, ...(extra.initialLocalStorage ?? {}) },
          env: { NOMI_DISABLE_AUTO_UPDATE: '1', ...(FAR_DENSE_SCENARIOS.includes(scenario) || gestureZoom ? FAR_DENSE_LAUNCH_ENV : {}), ...(extra.env ?? {}) },
          foreground: onscreen ? '画布性能量具需要在屏幕上显示窗口' : undefined,
        })
        app = launched.app
        // 给了 --gesture-zoom（量「刚过整卡线」的最坏一档）时一并数 Chromium 的瓦片超限日志和合成层数：这一档的主要风险就是整卡太多、瓦片装不下。
        const tileCounter = gestureZoom ? tileOomCounter(app) : null
        const page = launched.win
        page.on('pageerror', (error) => console.log(`    [pageerror] ${String(error?.message || error).slice(0, 160)}`))
        let dprSession = null
        const ensureDpr = async () => {
          if (!forcedDpr) return
          if (Math.abs((await page.evaluate(() => devicePixelRatio)) - Number(forcedDpr)) <= 0.01) return
          // 启动器的 setViewportSize（Playwright 的设备尺寸覆盖）把页面钉在设备像素比 1，--force-device-scale-factor 进不了页面；
          // 用一路自己的 CDP 会话把要的倍率盖回去，整个 App 生命周期不断开（会话一断覆盖就没了），再读回来核对。
          dprSession ??= await app.context().newCDPSession(page)
          // 走查仪表在 waitForFunction 后截一张图，Page.captureScreenshot 收尾时把 Playwright 那路的覆盖（比例 1）又盖回来；
          // 同一路再发一遍同样的参数 Chromium 当没变，所以先清再盖。
          await dprSession.send('Emulation.clearDeviceMetricsOverride')
          await dprSession.send('Emulation.setDeviceMetricsOverride', { width: machineDetails.viewport.width, height: machineDetails.viewport.height, deviceScaleFactor: Number(forcedDpr), mobile: false })
          await sleep(page, 300)
          const applied = await page.evaluate(() => devicePixelRatio)
          if (Math.abs(applied - Number(forcedDpr)) > 0.01) throw new Error(`--dpr ${forcedDpr} 没进页面：devicePixelRatio=${applied}`)
          console.log(`    · 设备像素比盖成 ${applied}`)
        }
        await ensureDpr()
        await openFixtureProject(app, page, fixture)
        // 开完项目再核对一次，每个样本前也核对（场景里每档缩放还要核对，不对就停）。
        await ensureDpr()
        for (let runIndex = 0; runIndex < warmup + runs; runIndex += 1) {
          await ensureDpr()
          await page.keyboard.press('Escape').catch(() => {})
          if (!OFF_CANVAS_SCENARIOS.has(scenario)) {
            const fitted = await fitView(page)
            console.log(`    · 前置：zoom=${fitted.zoom} mounted=${fitted.mountedNodes} url=${String(page.url()).slice(-60)}`)
            if (!fitted.zoom || fitted.zoom > 0.9) console.log(`    ⚠️ 适应视图没生效——这一次采样的前置条件不成立`)
            if (WORKING_ZOOM_SCENARIOS.has(scenario) || gestureZoom) {
              const working = await zoomToWorkingScale(page, gestureZoom ?? undefined)
              console.log(`    · 工作缩放：zoom=${working.zoom} mounted=${working.mountedNodes} edges=${working.visibleEdges}`)
            } else if (lowZoom) {
              const zoomedOut = await zoomToLowScale(page, lowZoom)
              console.log(`    · 低缩放：zoom=${zoomedOut.zoom} mounted=${zoomedOut.mountedNodes} edges=${zoomedOut.visibleEdges}`)
              const zoomCheck = validateLowZoomReached({ targetZoom: lowZoom, actualZoom: zoomedOut.zoom })
              if (!zoomCheck.ok) throw new Error(zoomCheck.reason)
            }
          }
          // 带样片的档（V200S50）：量之前节点下方那一行真画出来了（只有整卡画这一行，远看的轻量卡没有，所以在放大之后查），
          // 免得夹具形状变了、或缩放没到整卡线，量的其实是普通视频画布（防空断言）。至少 5 行：样片挤在一处、视口里只画出一两行也不算。
          if (ALL_SCALES[scale]?.sampleCount) {
            await page.waitForFunction(() => document.querySelectorAll('[data-sample-row]').length >= 5, undefined, { timeout: 15_000 })
              .catch(async () => { throw new Error(`${scale}：画布上只画出 ${await page.evaluate(() => document.querySelectorAll('[data-sample-row]').length)} 行「样片 · 剩 N 天」（要 ≥ 5）——夹具的样片来历没被认出来、样片没撒开、或缩放没到整卡线（要带 --gesture-zoom），量的不是样片画布`) })
            console.log(`    · 样片行 ${await page.evaluate(() => document.querySelectorAll('[data-sample-row]').length)} 行在 DOM 里`)
          }
          await page.evaluate(PROBE_SOURCE)
          const wantProfile = withProfile && runIndex === warmup
          const cdp = await app.context().newCDPSession(page)
          await cdp.send('Performance.enable').catch(() => {})
          activeCdp = cdp
          const workbench = { app, runIndex, state: workbenchState, extras }
          if (diagOut && runIndex === warmup) diagPending = { app, outDir: path.resolve(diagOut), label: `${scale}-${scenario}` }
          const tileBefore = tileCounter ? tileCounter.at.length : 0
          const outcome = wantProfile
            ? await collectProfile(cdp, () => runScenario(page, scenario, fixture, workbench))
            : { result: await runScenario(page, scenario, fixture, workbench), top: null }
          const cdpDelta = diffCdpMetrics(windowMetrics.before, windowMetrics.after)
          activeCdp = null
          await cdp.detach().catch(() => {})
          const scenarioResult = outcome.result
          const counted = runIndex >= warmup
          // Score video evidence before a skipped gesture or missing page rAF data can discard it.
          if (counted && VIDEO_ORACLE_SCENARIOS.has(scenario)) {
            const over = videoPresentationViolations(scenarioResult, { strictCutOracle })
            if (over.length) videoOracleFailures.push({ scale, scenario, index: runIndex - warmup, over })
          }
          if (scenarioResult.skipped) {
            console.log(`  [${scenario}] run${runIndex} 跳过：${scenarioResult.skipped}`)
            if (counted) roundFailures.push({ runIndex, reason: scenarioResult.skipped })
            continue
          }
          const summary = summarize(scenarioResult.raw)
          const sampleCheck = validateRoundSample(summary)
          if (!sampleCheck.ok) {
            const rawGaps = Array.isArray(scenarioResult.raw?.gaps)
              ? scenarioResult.raw.gaps.filter((gap) => Number.isFinite(gap) && gap >= 0)
              : []
            const reason = scenarioResult.raw
              ? validateRoundSample({
                frames: scenarioResult.raw.frames,
                frameP95Ms: quantile(rawGaps, 0.95),
              }).reason
              : sampleCheck.reason
            console.log(`  [${scenario}] run${runIndex} 无效样本：${reason}`)
            if (counted) roundFailures.push({ runIndex, reason })
            continue
          }
          if (tileCounter) Object.assign(summary, { tileOomLines: tileCounter.at.length - tileBefore, layers: await countLayers(page).catch(() => null) })
          // profile 腿自己会抬高 script 时间（采样器开销），所以它的 CDP 差值不进中位数样本。
          Object.assign(summary, { machine, loadAvg1: Math.round(os.loadavg()[0] * 10) / 10 })
          if (!wantProfile) {
            const mainThreadOtherMs = deriveMainThreadOtherMs(cdpDelta)
            Object.assign(summary, {
              cdpScriptMs: cdpDelta?.scriptMs ?? null,
              cdpStyleMs: cdpDelta?.styleMs ?? null,
              cdpLayoutMs: cdpDelta?.layoutMs ?? null,
              cdpTaskMs: cdpDelta?.taskMs ?? null,
              cdpLayoutCount: cdpDelta?.layoutCount ?? null,
              cdpStyleCount: cdpDelta?.styleCount ?? null,
              jsMs: cdpDelta?.scriptMs ?? null,
              mainThreadOtherMs,
              jsHeapMb: cdpDelta?.jsHeapMb ?? null,
            })
          }
          // 工作台场景多出来的数：响应（操作 → 界面到位）与主进程往返；只看的诊断数原样带进样本。
          for (const key of SCENARIO_SAMPLE_KEYS) if (scenarioResult[key] !== undefined) summary[key] = scenarioResult[key]
          if (counted) samples.push(summary)
          if (counted) meta = { selected: scenarioResult.selected ?? null, path: scenarioResult.path, viewport: scenarioResult.viewport ?? null }
          if (counted && outcome.top) profileTop = outcome.top
          console.log(
            `  [${scenario}] run${runIndex}${counted ? "" : "（预热，不计）"} sel=${scenarioResult.selected ?? '-'} zoom=${scenarioResult.viewport?.zoom ?? '-'} mounted=${summary.mountedNodes ?? scenarioResult.viewport?.mountedNodes ?? '-'} edges=${summary.visibleEdges ?? '-'}/${summary.mountedEdges ?? '-'} edgeRerender=${summary.edgeRerenders ?? '-'} measure=${summary.measurementCount ?? '-'} fps=${summary.fps} p50=${summary.frameP50Ms} p95=${summary.frameP95Ms} max=${summary.frameMaxMs} load=${summary.loadAvg1} js/other=${summary.jsMs ?? '-'}/${summary.mainThreadOtherMs ?? '-'}ms script/style/layout=${cdpDelta?.scriptMs}/${cdpDelta?.styleMs}/${cdpDelta?.layoutMs}ms layouts=${cdpDelta?.layoutCount} 触碰/刷=${summary.medianTouchedPerFlush}/${summary.maxTouchedPerFlush} 长任务=${summary.longTasks}/${summary.longTaskMaxMs}ms${summary.responseMs !== undefined ? ` 响应=${summary.responseMs}ms` : ''}${summary.hoverResponseMs !== undefined ? `（悬停=${summary.hoverResponseMs}ms 点=${summary.clickResponseMs}ms 滑完=${summary.focusSettledMs ?? '-'}ms）` : ''}${summary.mainRoundTripMaxMs !== undefined ? ` 主进程往返峰值=${summary.mainRoundTripMaxMs}ms` : ''}${summary.videoPresentedFrames !== undefined ? ` rVFC帧=${summary.videoPresentedFrames}(totalΔ=${summary.videoTotalFramesDelta ?? '-'} dropped=${summary.videoDroppedFrames ?? '-'} maxGap=${summary.videoFrameMaxGapMs ?? '-'}ms distinct=${summary.videoDistinctMediaFrames ?? '-'}) 隐藏寻道(ct写=${summary.hiddenVideoCurrentTimeWrites ?? 0} seeking=${summary.hiddenVideoSeekingEvents ?? 0} miniVideo=${summary.hiddenMiniPreviewVideos ?? 0})` : ''}${scenarioResult.oracleControl !== undefined ? ` 缺块=${summary.blankCardPct ?? '量具没过阳性对照'}%（移动中 ${summary.blankCardPctMoving ?? '-'}%，组底缺 ${summary.groupMissingPct ?? '-'}%，判了 ${summary.scoredCards} 张，轻量 ${summary.lightweightCards}；20/35/55% = ${summary.blankPct20 ?? '-'}/${summary.blankPct35 ?? '-'}/${summary.blankPct55 ?? '-'}%）瓦片超限=${summary.tileOomLines ?? '-'} 每卡DOM 远/55%=${summary.farCardDom ?? '-'}/${summary.cardDom55 ?? '-'} 解码÷屏=${summary.decodedOverScreen ?? '-'} video=${summary.canvasVideos ?? '-'} 层 远/55%=${summary.layers ?? '-'}/${summary.layers55 ?? '-'} 帧p95 20/35/55%=${summary.frameP95At20 ?? '-'}/${summary.frameP95At35 ?? '-'}/${summary.frameP95At55 ?? '-'}${scenarioResult.blankNodeIds?.length ? ` 空卡=${scenarioResult.blankNodeIds.slice(0, 6).join(',')}` : ''}` : ''}`,
          )
          if (VIDEO_ORACLE_SCENARIOS.has(scenario)) printCutOracle(summary)
          // 组框场景建了组：撤销掉，下一次采样回到同一起点。
          if (scenario.startsWith('drag-group-frame-')) {
            const undo = process.platform === 'darwin' ? 'Meta+z' : 'Control+z'
            await page.keyboard.press(undo).catch(() => {})
            await page.keyboard.press(undo).catch(() => {})
            await page.waitForTimeout(500)
          }
        }
      } catch (error) {
        cleanupFailed = error?.code === WALK_CLEANUP_UNCONFIRMED
        launchError = String(error?.message || error)
        console.log(`  [${scenario}] 整组失败：${launchError}`)
        // 任何一组红了都留一张失败那一刻的图（2026-12-17）：落在系统临时区驱动证据目录，夜跑 perf-smoke 红了按它归档上传。
        try {
          const evidence = path.join(os.tmpdir(), DRIVER_EVIDENCE_ROOT, 'perf-failure')
          fs.mkdirSync(evidence, { recursive: true })
          const failedPage = app ? pickLiveWin(app.windows()) : null
          if (failedPage) { const shot = path.join(evidence, `${scenario}-${scale ?? 'run'}.png`); await failedPage.screenshot({ path: shot }); console.log(`  [${scenario}] 失败截图 ${shot}`) }
          else console.log(`  [${scenario}] 没有可截图的窗口（应用没起来）`)
        } catch (shotError) { console.log(`  [${scenario}] 失败截图没截成：${shotError?.message || shotError}`) }
      } finally {
        try { await closeNomiApp(app) } catch (error) {
          cleanupFailed = true
          launchError = [launchError, `收尾失败：${error.message}`].filter(Boolean).join('\n')
        }
        await extras.close().catch((error) => console.log(`  [${scenario}] 假供应商收尾失败：${error?.message || error}`))
        if (!cleanupFailed) {
          try { cleanupTestTemp(scenarioRoot) } catch (error) { console.log(`  [${scenario}] 临时目录没删干净（不影响这一组的数）：${error?.message || error}`) }
        }
      }
      const completeness = validateRoundCompleteness({
        scale,
        scenario,
        requestedRuns: runs,
        completedRuns: samples.length,
        samples,
        roundFailures,
        launchError,
      })
      if (completeness.ok) {
        const pick = (key) => median(samples.map((sample) => sample[key]))
        const diagnostics = summarizeCanvasDiagnostics(samples, { crossRoundQuantile })
        results.push({
          machine, scale, scenario,
          ...zoomMeta,
          nodes: fixture.summary.nodes,
          edges: fixture.summary.edges,
          ...meta,
          runs: samples.length,
          fps: pick('fps'),
          frameP50Ms: pick('frameP50Ms'),
          frameP95Ms: diagnostics.crossRoundMedianFrameGapP95 ?? pick('frameP95Ms'),
          frameMaxMs: pick('frameMaxMs'),
          perRoundFrameGapP95: diagnostics.perRoundFrameGapP95,
          crossRoundMedianFrameGapP95: diagnostics.crossRoundMedianFrameGapP95,
          crossRoundP95FrameGapP95: diagnostics.crossRoundP95FrameGapP95,
          longTasks: pick('longTasks'),
          longTaskMs: pick('longTaskMs'),
          longTaskMaxMs: pick('longTaskMaxMs'),
          nodeStyleWrites: pick('nodeStyleWrites'),
          distinctTouchedNodes: pick('distinctTouchedNodes'),
          medianTouchedPerFlush: pick('medianTouchedPerFlush'),
          maxTouchedPerFlush: pick('maxTouchedPerFlush'),
          domFlushes: pick('domFlushes'),
          subtreeMutations: pick('subtreeMutations'),
          mountedNodes: diagnostics.mountedNodes ?? pick('mountedNodes'),
          mountedEdges: diagnostics.mountedEdges,
          visibleEdges: diagnostics.visibleEdges,
          edgeRerenders: diagnostics.edgeRerenders,
          distinctTouchedEdges: diagnostics.distinctTouchedEdges,
          measurementCount: diagnostics.measurementCount,
          jsMs: diagnostics.jsMs,
          mainThreadOtherMs: diagnostics.mainThreadOtherMs,
          cdpScriptMs: pick('cdpScriptMs'),
          cdpStyleMs: pick('cdpStyleMs'),
          cdpLayoutMs: pick('cdpLayoutMs'),
          cdpTaskMs: pick('cdpTaskMs'),
          cdpLayoutCount: pick('cdpLayoutCount'),
          cdpStyleCount: pick('cdpStyleCount'),
          jsHeapMb: pick('jsHeapMb'),
          loadAvg1: pick('loadAvg1'),
          frameP50MsMin: Math.min(...samples.map((sample) => sample.frameP50Ms)),
          frameP95MsMin: Math.min(...samples.map((sample) => sample.frameP95Ms)),
          diagnostics,
          ...Object.fromEntries(SCENARIO_SAMPLE_KEYS.filter((key) => samples.some((sample) => typeof sample[key] === 'number')).map((key) => [key, pick(key)])),
          samples,
          profileTop,
        })
      } else {
        incompleteFailures.push({ scale, scenario, reason: completeness.reason })
        results.push({
          machine,
          scale,
          scenario,
          ...zoomMeta,
          nodes: fixture.summary.nodes,
          edges: fixture.summary.edges,
          runs: 0,
          requestedRuns: runs,
          completedRuns: completeness.validRuns ?? samples.length,
          skipped: true,
          incomplete: true,
          error: completeness.reason,
        })
      }
      fs.writeFileSync(outPath, JSON.stringify({ label, machine, machineDetails, ...zoomMeta, generatedAt: new Date().toISOString(), scales, scenarios, runs, results }, null, 2))
      if (cleanupFailed) {
        process.exitCode = 1
        return
      }
    }
  }
  console.log(`\n结果写入 ${outPath}`)
  console.log('\n| scale | nodes | edges | scenario | selected | zoom | mounted | visibleEdges | edgeRerenders | measure | fps | p50 | crossMedian(p95) | crossP95(p95) | perRound p95 | max | js/other ms | script/style/layout ms | layouts | 长任务(次/最长ms) | 每帧触碰节点(中位/峰值) | 响应 ms | 主进程往返峰值 ms |')
  console.log('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|')
  for (const row of results) {
    if (row.skipped) { console.log(`| ${row.scale} | ${row.nodes} | ${row.edges} | ${row.scenario} | - | - | - | - | - | - | 跳过 | | | | | | | | | | | | |`); continue }
    const perRound = Array.isArray(row.perRoundFrameGapP95) ? row.perRoundFrameGapP95.join('/') : '-'
    console.log(`| ${row.scale} | ${row.nodes} | ${row.edges} | ${row.scenario} | ${row.selected ?? '-'} | ${row.viewport?.zoom ?? '-'} | ${row.mountedNodes ?? row.viewport?.mountedNodes ?? '-'} | ${row.visibleEdges ?? '-'} | ${row.edgeRerenders ?? '-'} | ${row.measurementCount ?? '-'} | ${row.fps} | ${row.frameP50Ms} | ${row.crossRoundMedianFrameGapP95 ?? row.frameP95Ms} | ${row.crossRoundP95FrameGapP95 ?? '-'} | ${perRound} | ${row.frameMaxMs} | ${row.jsMs ?? '-'}/${row.mainThreadOtherMs ?? '-'} | ${row.cdpScriptMs}/${row.cdpStyleMs}/${row.cdpLayoutMs} | ${row.cdpLayoutCount} | ${row.longTasks}/${row.longTaskMaxMs} | ${row.medianTouchedPerFlush}/${row.maxTouchedPerFlush} | ${row.responseMs ?? '-'} | ${row.mainRoundTripMaxMs ?? '-'} |`)
  }
  if (incompleteFailures.length) {
    console.error('\n✖ 场景采样不完整（拒绝用缺轮或跳过样本判预算）：')
    for (const { scale, scenario, reason } of incompleteFailures) {
      console.error(`  - ${scale} ${scenario}：${reason}`)
    }
    process.exitCode = 1
  }
  // 远看密集的结构预算是硬断言（不看显卡也判得稳）：任一计数样本超了就非 0 退出，统一跑法判 no-data（红），不交「看起来还行」的帧数。
  const structureFailures = results
    .filter((row) => FAR_DENSE_SCENARIOS.includes(row.scenario) && !row.skipped)
    .flatMap((row) => row.samples.map((sample, index) => ({ row, index, over: farDenseStructureViolations(sample) })))
    .filter((entry) => entry.over.length)
  if (structureFailures.length) {
    console.error('\n✖ 远看密集结构预算没过（farDense.mjs FAR_DENSE_STRUCTURE_BUDGETS）：')
    for (const { row, index, over } of structureFailures) console.error(`  - ${row.scale} ${row.scenario} 样本 ${index + 1}：${over.join('；')}`)
    process.exitCode = 1
  }
  for (const { scale, scenario, skipped, error } of results) {
    if (skipped && VIDEO_ORACLE_SCENARIOS.has(scenario)) {
      videoOracleFailures.push({ scale, scenario, index: 0, over: [`场景被跳过（${error || '无有效样本'}）`] })
    }
  }
  if (videoOracleFailures.length) {
    console.error('\n✖ 视频真实呈现与隐藏视频零寻道验收没过：')
    for (const { scale, scenario, index, over } of videoOracleFailures) {
      console.error(`  - ${scale} ${scenario} 样本 ${index + 1}：${over.join('；')}`)
    }
    process.exitCode = 1
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
