import path from 'node:path'

/** 可选的指标。登记表的 budget / baseline 对应 metrics[0]（主指标），其余指标只打印、不判。 */
export const METRICS = Object.freeze([
  'response',
  'keyP50Ms',
  'keyMaxMs',
  'frameGapP95',
  'longTasks',
  'scriptMs',
  'openToInteractive',
  'mainRoundTripMax',
  'idleRectReadsPerSec',
  'idleBusyPct',
  'idleLayoutsPerSec',
  'panelFramesOff',
  'mediaRequests',
  'rssMiB',
  'referenceRssMiB',
  'heapUsedMiB',
  'externalMiB',
  'arrayBuffersMiB',
  'transferMs',
  'cancelMs',
  'memoryGrowthRatio',
  'blankCardPct',
  'stallMonitorCpuMsPerSec',
  'stallMonitorWakeupsPerSec',
  'stallMonitorQuietWrites',
  'probeOverheadMs',
  'batchOverheadMs',
  'probeBytesPerLink',
  'projectionMs',
  'convergeMs',
  'pauseMs',
  'turnBoundaryMs',
  'projectionRecomputeMs',
  'rejectedPerTurn',
  'editBatchMs',
  'captionBatchMs',
  'autoCaptionsMs',
  'trimWithCaptionsMs',
  'landingSyncWork',
  'landingDirManifestReads',
  'landingSyncIpcCalls',
  'landingReceiptRereads',
  'landingMainStallMaxMs',
  'scanMs',
  'lookupMs',
  'listFilterMs',
  'referencedFiles',
  'scopePlanMs',
  'scopeNarrowMs',
  'scopeToolbarMs',
  'scopePriceMs',
  'sendDoor200Ms',
  'planRead40Ms',
  'encodedStrings',
  'conflictShotSeconds',
  'perGateCatalogReadMs',
  'gatePassMs',
  'catalogRebuildMs',
  'sendMs',
  'diskGrowthMiB',
])

// ── 量具适配：登记表的 script 只能是这里列出的现有量具（新量具要先在这里写读结果的适配）──────────────────────
// buildArgs(args, { runs, label }) → node 的参数；resultFile(label) → 量具写出的结果文件（相对仓库根）；
// readRuns(payload, scenario) → { <metric>: number[] }（每次采样一个数）。
function firstRow(payload) {
  return (payload.results ?? []).find((row) => !row.skipped && Array.isArray(row.samples) && row.samples.length) ?? null
}

/**
 * Node instruments emit complete numeric arrays, never filtered good subsets.
 * A busy machine only ever makes a number larger. So a noisy round counts when every sample of the budgeted metric is
 * within budget; one sample over and nobody can tell slow from busy, so the round is void.
 */
export function readNodeMetricRuns(payload, selection, expectedRuns = null) {
  if (typeof payload?.noisy !== 'boolean') throw new Error('Node instrument has no explicit noise result')
  if (payload.failure !== undefined) throw new Error('Node instrument reported failure')
  if (!Number.isInteger(payload.runs) || payload.runs < 1 || (expectedRuns !== null && payload.runs !== expectedRuns))
    throw new Error('Node instrument runs count does not match the request')
  if (
    !payload.metrics ||
    typeof payload.metrics !== 'object' ||
    Array.isArray(payload.metrics) ||
    !Object.keys(payload.metrics).length
  )
    throw new Error('Node instrument metrics are missing')
  for (const [metric, values] of Object.entries(payload.metrics)) {
    if (!Array.isArray(values) || values.length !== payload.runs)
      throw new Error(`Node instrument ${metric} sample count differs from runs`)
    if (values.some((value) => !Number.isFinite(value) || value < 0))
      throw new Error(`Node instrument ${metric} requires finite nonnegative numeric samples`)
  }
  const names = Array.isArray(selection) ? selection : selection.metrics
  if (payload.noisy && !Array.isArray(selection)) {
    const over = (payload.metrics[names[0]] ?? []).filter((value) => !(value <= selection.budget))
    if (over.length)
      throw new Error(`machine is noisy and ${over.length} of ${payload.runs} samples exceed the budget: measure again`)
  }
  return Object.fromEntries(
    names.map((metric) => {
      if (!Object.hasOwn(payload.metrics, metric)) throw new Error(`Node instrument is missing metric ${metric}`)
      return [metric, payload.metrics[metric]]
    }),
  )
}

const perfResultFile = (name) =>
  path.relative(process.cwd(), path.resolve(process.env.NOMI_PERF_OUTPUT_DIR || 'tests/perf/results', name))
const nodeResultFile = (label) => perfResultFile(`node-json-${label}.json`)
const documentSwitchResultFile = (label) => perfResultFile(`document-switch-${label}.json`)

export const DRIVERS = Object.freeze({
  // Any non-UI Node instrument: --runs N --out file -> { runs, noisy, metrics: { name: number[] } }.
  'tests/perf/node-json-bench.mjs': {
    supports: METRICS,
    buildArgs: (script, args, { runs, label }) => [
      script,
      '--runs',
      String(runs),
      '--out',
      nodeResultFile(label),
      ...args,
    ],
    resultFile: nodeResultFile,
    readRuns: readNodeMetricRuns,
    isNoisy: (payload) => payload.noisy === true,
  },
  // 帧间隔 + 长任务：画布规模基准（tests/perf/canvas-scale-bench.mjs，自带 CDP 指标与 rAF 探针）；
  // 工作台场景（tests/perf/canvas-scale/workbenchScenarios.mjs）另有 responseMs（操作 → 界面到位）与主进程往返峰值；
  // 库场景（library-*）另有 mediaRequests：打开那一下浏览器发出的图片 / 视频请求数（设计卡 2026-10-23-skill-prompt-library-layout ★7）。
  // scriptMs：手势那一段里渲染线程花在脚本上的总毫秒（CDP ScriptDuration 的差）。帧率在快机器上看不出来的浪费，它看得出。
  // 远看密集（far-dense-pan）另有 blankCardPct：真实合成帧里已解码却没画出来的卡占比（%，带阳性对照；设计卡 2026-10-31-canvas-detail-admission ★7）。
  'tests/perf/canvas-scale-bench.mjs': {
    supports: [
      'frameGapP95',
      'longTasks',
      'scriptMs',
      'response',
      'keyP50Ms',
      'keyMaxMs',
      'mainRoundTripMax',
      'mediaRequests',
      'blankCardPct',
    ],
    buildArgs: (script, args, { runs, label }) => [script, ...args, '--runs', String(runs), '--label', label],
    resultFile: (label) => `tests/perf/results/canvas-scale-${label}.json`,
    readRuns(payload) {
      const row = firstRow(payload)
      if (!row) return {}
      const pick = (key) => row.samples.map((sample) => sample[key]).filter(Number.isFinite)
      return {
        frameGapP95: pick('frameP95Ms'),
        longTasks: pick('longTasks'),
        scriptMs: pick('cdpScriptMs'),
        response: pick('responseMs'),
        keyP50Ms: pick('keyP50Ms'),
        keyMaxMs: pick('keyMaxMs'),
        mainRoundTripMax: pick('mainRoundTripMaxMs'),
        mediaRequests: pick('mediaRequests'),
        blankCardPct: pick('blankCardPct'),
      }
    },
  },
  // 生成框 B3 的最坏规模操作（tests/perf/composer-refs-bench.mjs：实验室里真组件 + 30 张参考，无头 Chromium 真鼠标，
  // 共用 response 计时器；--op 选操作）。
  'tests/perf/composer-refs-bench.mjs': {
    supports: ['response', 'longTasks'],
    buildArgs: (script, args, { runs, label }) => [script, ...args, '--runs', String(runs), '--label', label],
    resultFile: (label) => `tests/perf/results/composer-refs-${label}.json`,
    readRuns(payload) {
      const samples = payload.samples ?? []
      return {
        response: samples.map((sample) => sample.responseMs).filter(Number.isFinite),
        longTasks: samples.map((sample) => sample.longTasks).filter(Number.isFinite),
      }
    },
  },
  // Inline board: the existing real-media production journey, one fresh project per repetition.
  'tests/ux/whiteboard-refactor.walk.mjs': {
    supports: ['frameGapP95', 'longTasks'],
    buildArgs: (script, args, { runs, label }) => [
      script,
      ...args,
      '--performance',
      '--runs',
      String(runs),
      '--label',
      label,
    ],
    resultFile: (label) => `tests/ux/shots/whiteboard-refactor/${label}/report.json`,
    readRuns(payload) {
      const complete = (payload.samples ?? []).filter(
        (sample) =>
          !sample.error &&
          Array.isArray(sample.rendererErrors) &&
          sample.rendererErrors.length === 0 &&
          sample.performance?.frames >= 30 &&
          sample.checks?.includes('no renderer exceptions') &&
          Number.isFinite(sample.performance.frameP95Ms) &&
          Array.isArray(sample.performance.longTasks),
      )
      return {
        frameGapP95: complete.map((sample) => sample.performance.frameP95Ms),
        longTasks: complete.map((sample) => sample.performance.longTasks.length),
      }
    },
  },
  // 内联画板的四个场景（tests/ux/whiteboard-perf.probe.mjs，--scene 选；CDP Performance.getMetrics + 页内 rAF / PerformanceObserver + 共用 response 计时器）：
  //   idle-panel：面板开着不动时每秒读矩形次数 / 布局+样式重算次数 / 主线程忙碌占比；open-type：点「画板」到能操作 + 打字响应；
  //   many-images：画布上 24 张可见图片时在画板里拖图的帧间隔与长任务；moving-panel：画布滚轮缩放时面板偏离锚点的帧数；
  //   done-export：最坏画板（4096² + 12 张图 + 24 笔）点「完成」到节点上看见导出的图（response）；
  //   split-board-open：图层分离上限的板（底图 + 99 层）点「画板」到能操作（openToInteractive）+ 点「图层」到 100 行列全（response）。
  'tests/ux/whiteboard-perf.probe.mjs': {
    supports: [
      'openToInteractive',
      'response',
      'frameGapP95',
      'longTasks',
      'idleRectReadsPerSec',
      'idleBusyPct',
      'idleLayoutsPerSec',
      'panelFramesOff',
    ],
    buildArgs: (script, args, { runs, label }) => [script, ...args, '--runs', String(runs), '--label', label],
    resultFile: (label) => `tests/ux/shots/whiteboard-perf/${label}/report.json`,
    readRuns(payload) {
      const complete = (payload.samples ?? []).filter(
        (sample) => !sample.error && Array.isArray(sample.rendererErrors) && sample.rendererErrors.length === 0,
      )
      const pick = (key) => complete.map((sample) => sample[key]).filter(Number.isFinite)
      return {
        openToInteractive: pick('openToInteractiveMs'),
        response: complete
          .map((sample) => sample.doneToVisibleMs ?? sample.typeResponseP95Ms ?? sample.layersPanelMs)
          .filter(Number.isFinite),
        frameGapP95: pick('frameP95Ms'),
        longTasks: complete.map((sample) => sample.longTasks ?? sample.openLongTasks).filter(Number.isFinite),
        idleRectReadsPerSec: pick('idleRectReadsPerSec'),
        idleBusyPct: pick('idleBusyPct'),
        idleLayoutsPerSec: pick('idleLayoutsPerSec'),
        panelFramesOff: pick('panelFramesOff'),
      }
    },
  },
  // 打开项目到能操作（分阶段计时，用户每天早上那一下 = cold）；带 --library-projects 时另量「回项目库 → 卡片全到位」（response）。
  'tests/ux/project-open-stages.e2e.mjs': {
    supports: ['openToInteractive', 'longTasks', 'response'],
    buildArgs: (script, args, { runs, label }) => [script, label, ...args, '--runs', String(runs)],
    resultFile: (label) => `tests/ux/perf-results/project-open-${label}.json`,
    readRuns(payload) {
      const cold = (payload.samples ?? []).filter((sample) => sample.kind === 'cold')
      return {
        openToInteractive: cold.map((sample) => sample.clickToMediaMs),
        longTasks: cold.map((sample) => sample.longTaskCount),
        response: cold.map((sample) => sample.backToLibraryMs).filter(Number.isFinite),
      }
    },
  },
  // 主进程卡顿监视器的空闲开销（tests/perf/canvas-scale/stallOverheadBench.mjs：真 Electron 里同一进程监视器关 / 开各 60 秒取差；
  // 末尾注入一次停顿证明写盘计数器活着——计数器没活的那一轮作废）。设计卡 docs/plan/2026-10-31-diagnostics-jank-timeline.md ★7。
  'tests/perf/canvas-scale/stallOverheadBench.mjs': {
    supports: ['stallMonitorCpuMsPerSec', 'stallMonitorWakeupsPerSec', 'stallMonitorQuietWrites'],
    buildArgs: (script, args, { runs, label }) => [script, ...args, '--runs', String(runs), '--label', label],
    resultFile: (label) => `tests/perf/results/stall-overhead-${label}.json`,
    readRuns(payload) {
      const alive = (payload.samples ?? []).filter((sample) => sample.counterAlive === true)
      const pick = (key) => alive.map((sample) => sample[key]).filter(Number.isFinite)
      return {
        stallMonitorCpuMsPerSec: pick('cpuDeltaMsPerSec'),
        stallMonitorWakeupsPerSec: pick('wakeupsDelta'),
        stallMonitorQuietWrites: pick('quietWrites'),
      }
    },
  },
  // 大文稿项目切文稿 / 打开分镜方案的响应（tests/perf/document-switch-bench.mjs：点击到目标界面到位再过两帧）
  'tests/perf/document-switch-bench.mjs': {
    supports: ['response', 'longTasks'],
    buildArgs: (script, args, { runs, label }) => [
      script,
      ...args,
      '--runs',
      String(runs),
      '--label',
      label,
      '--out',
      documentSwitchResultFile(label),
    ],
    resultFile: documentSwitchResultFile,
    readRuns(payload) {
      const samples = payload.samples ?? []
      return {
        response: samples.map((sample) => sample.responseMs),
        longTasks: samples.map((sample) => sample.longTasks),
      }
    },
  },
  // 生成结果落地时主进程上的同步活（tests/perf/gen-landing-bench.mjs：真 Electron、回环假上游、8 张 4K 同时落地）。
  // 三个确定性计数（找目录读项目文件、同步 IPC、回执整读产物）与负载无关，所以不按 noisy 作废；毫秒只作参考。
  // 设计卡 docs/plan/2026-11-12-gen-landing-stall-cut1.md ★7。
  'tests/perf/gen-landing-bench.mjs': {
    supports: [
      'landingSyncWork',
      'landingDirManifestReads',
      'landingSyncIpcCalls',
      'landingReceiptRereads',
      'landingMainStallMaxMs',
    ],
    buildArgs: (script, args, { runs, label }) => [
      script,
      ...args,
      '--runs',
      String(runs),
      '--out',
      `tests/perf/results/gen-landing-${label}.json`,
    ],
    resultFile: (label) => `tests/perf/results/gen-landing-${label}.json`,
    readRuns(payload) {
      const metrics = payload?.metrics ?? {}
      const pick = (key) => (Array.isArray(metrics[key]) ? metrics[key].filter(Number.isFinite) : [])
      return Object.fromEntries(
        [
          'landingSyncWork',
          'landingDirManifestReads',
          'landingSyncIpcCalls',
          'landingReceiptRereads',
          'landingMainStallMaxMs',
        ].map((key) => [key, pick(key)]),
      )
    },
  },
  // 文本任务「接到请求 → 第一段字」的主进程时延（tests/perf/text-first-delta-bench.mjs：本机立刻回话的假上游，量编译产物；
  // --mode cold = 全新进程第一次、warm = 同进程第 2 次起）。设计卡 docs/plan/2026-10-21-text-tasks-to-pi-ai.md ★7。
  'tests/perf/text-first-delta-bench.mjs': {
    supports: ['response'],
    buildArgs: (script, args, { runs, label }) => [script, ...args, '--runs', String(runs), '--label', label],
    resultFile: (label) => `tests/perf/results/text-first-delta-${label}.json`,
    readRuns(payload) {
      const row = firstRow(payload)
      return row ? { response: row.samples.map((sample) => sample.responseMs).filter(Number.isFinite) } : {}
    },
  },
})
