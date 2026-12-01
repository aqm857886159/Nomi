import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { CANVAS_PERF_GATE_SCENARIOS, canvasPerfGateTimeoutMs } from './canvas-perf/gateScenarios.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
export const DEFAULT_CANVAS_SCENARIO_TIMEOUT_MS = 8 * 60_000
export const MAX_CANVAS_SCENARIO_LOG_BYTES = 32 * 1024 * 1024

export const CRITICAL_CANVAS_SCENARIOS = [
  { id: 'shortcuts', script: 'tests/ux/canvas-shortcuts.walk.mjs' },
  { id: 'composer-first-input', script: 'tests/ux/composer-first-input-geometry.walk.mjs' },
  { id: 'gestures', script: 'tests/ux/canvas-drag-pan-gestures.walk.mjs' },
  { id: 'group-ports', script: 'tests/ux/group-ports.walk.mjs' },
  { id: 'card-stack-persistence', script: 'tests/ux/canvas-card-stack.walk.mjs' },
  { id: 'read-only-reload', script: 'tests/ux/react-flow-read-only.walk.mjs' },
]

export const FULL_CANVAS_SCENARIOS = [
  ...CRITICAL_CANVAS_SCENARIOS,
  { id: 'zoom-media-continuity', script: 'tests/ux/canvas-zoom-media-continuity.walk.mjs' },
  { id: 'frame-reference-mode', script: 'tests/ux/frame-reference-mode.walk.mjs' },
  { id: 'node-context-menu', script: 'tests/ux/canvas-node-context-menu.walk.mjs' },
  { id: 'blank-context-menu', script: 'tests/ux/canvas-context-menu-click.walk.mjs' },
  { id: 'batch-production', script: 'tests/ux/canvas-batch-production.walk.mjs' },
  { id: 'group-baseline', script: 'tests/ux/group-baseline.walk.mjs' },
  { id: 'group-reference-direction', script: 'tests/ux/group-reference-direction.walk.mjs' },
  { id: 'canvas-landing', script: 'tests/ux/p4-s5-canvas-landing.e2e.mjs' },
  { id: 'canvas-reconcile', script: 'tests/ux/p4-s5-canvas-reconcile.e2e.mjs' },
  { id: 'magnetic-handle', script: 'tests/ux/canvas-magnetic-handle.walk.mjs' },
  // 打开时适应一次：冷开 + 从项目库重开两条路（2026-09-26 重开那条曾不摆全貌）。
  { id: 'open-fit', script: 'tests/ux/canvas-open-fit.walk.mjs' },
  // 修饰键松开丢了（截图快捷键 / 输入法 / 拦 keyup 的编辑区）画布不许以为它还按着：点第二张不变多选、卡拖得动（2026-10-10）。
  { id: 'stuck-modifier', script: 'tests/ux/canvas-stuck-modifier.walk.mjs' },
  // 细节线（40%）以下的剪辑流程：素材卡是轻量卡、把手悬停才挂；剪辑卡自己管远看，时间轴照样接素材、拖片段（2026-10-31）。
  // 这条走查以前不在套件里，「低缩放下能不能接着剪」差点被细节准入改动带坏。
  { id: 'far-zoom-clip-drop', script: 'tests/ux/clip-drop-zoom.walk.mjs', env: { CLIP_DROP_ZOOMS: '35', CLIP_DROP_ONLY: 'D1' } },
  // clip-gesture-ownership.walk.mjs（时间轴手势归属）先不放进套件（2026-10-31 摘掉）：它的 P7 ×3 + P8 是既有的红——Linux 上 50% 就红
  // （夜跑存量里早有，docs/plan/2026-10-23-nightly-stock-red-triage.md），合并基线上 35% 同样红；50% 又在细节线之上，测不到细节准入，
  // 放进来只会让这个套件在 Linux 上红。合并后另开一条修，修好再以 35% 放回来（CLIP_GESTURE_ZOOMS=35）。
  // 细节线以下接着剪由上面 far-zoom-clip-drop 的 D1 @35% 守。
]

const VERSION_GRID_PERF_SCENARIOS = Object.freeze(['blank-pan', 'node-drag-image', 'wheel-zoom'])

export const PERFORMANCE_CANVAS_SCENARIOS = [
  {
    id: 'medium-canvas-performance',
    script: 'tests/ux/canvas-performance-benchmark.e2e.mjs',
    args: ['validation-gate', '--scale', 'M', '--runs', '1'],
    // 上限由门岗场景条数派生（见 canvas-perf/gateScenarios.mjs）：加一条场景自动多一格，
    // 不会像 #763 那样撞上写死的 20 分钟被砍在半路。
    timeoutMs: canvasPerfGateTimeoutMs(CANVAS_PERF_GATE_SCENARIOS),
  },
  // 同一个 M 档夹具、前 3 张图各 4 版且宫格铺开着（版本卡片，V-1054）：铺开的宫格压在画布上时，平移 / 拖节点 / 缩放
  // 还在不在同一套预算里。预算、校准一字不动——只是多量一种画布上的样子。多选拖动不放进来：宫格按设计盖住邻居，
  // 那条脚本会找不到能点的节点（量的是点不到，不是卡）。
  {
    id: 'medium-canvas-version-grids-performance',
    script: 'tests/ux/canvas-performance-benchmark.e2e.mjs',
    args: ['validation-gate-version-grids', '--scale', 'M', '--runs', '1', '--scenario', VERSION_GRID_PERF_SCENARIOS.join(',')],
    env: { NOMI_CANVAS_PERF_VERSION_STACKS: '3' },
    timeoutMs: canvasPerfGateTimeoutMs(VERSION_GRID_PERF_SCENARIOS),
  },
]

// CI 把 full 档拆成两个并行 runner 跑（quality-gate.yml 的 canvas-acceptance matrix）。
// 分桶按 2026-09-02 run 33609025386 实测耗时做 LPT 装箱：shard1≈162.5s、shard2≈162.9s。
// 桶是显式清单而不是 index 取模：新场景加进 FULL_CANVAS_SCENARIOS 却没分桶时，
// 每个 shard 启动即 fail-closed 抛错（见 assertFullCanvasShardPartition），场景不可能被静默漏跑。
export const FULL_CANVAS_SHARDS = Object.freeze([
  Object.freeze(['composer-first-input', 'zoom-media-continuity', 'gestures', 'read-only-reload', 'blank-context-menu', 'group-baseline', 'group-reference-direction', 'canvas-reconcile', 'magnetic-handle', 'open-fit']),
  Object.freeze(['group-ports', 'frame-reference-mode', 'card-stack-persistence', 'shortcuts', 'node-context-menu', 'batch-production', 'canvas-landing', 'stuck-modifier', 'far-zoom-clip-drop']),
])

// 画布性能同样按场景分两片并行（quality-gate.yml 的 canvas-performance matrix）。两个场景彼此独立：
// 各自起一个 benchmark 进程（各自起 Electron、各自建夹具）、各自按自己的 label 写 tests/ux/perf-results/canvas-<label>.json、
// 预算与判定在 benchmark 内部，不读对方的产物。一个字都没改它们的预算和判定，只是不再串在同一台机器上。
// 和 full 一样用显式清单：新场景加进 PERFORMANCE_CANVAS_SCENARIOS 却没分片，每片启动即 fail-closed 抛错。
export const PERFORMANCE_CANVAS_SHARDS = Object.freeze([
  Object.freeze(['medium-canvas-performance']),
  Object.freeze(['medium-canvas-version-grids-performance']),
])

const CANVAS_SHARD_TABLES = Object.freeze({
  full: { name: 'FULL_CANVAS_SHARDS', shards: FULL_CANVAS_SHARDS },
  performance: { name: 'PERFORMANCE_CANVAS_SHARDS', shards: PERFORMANCE_CANVAS_SHARDS },
})

export function assertCanvasShardPartition(scenarios, shards, label = 'full') {
  const assigned = shards.flat()
  const assignedSet = new Set(assigned)
  const scenarioIds = scenarios.map((scenario) => scenario.id)
  const scenarioIdSet = new Set(scenarioIds)
  const duplicated = assigned.filter((id, index) => assigned.indexOf(id) !== index)
  const unknown = assigned.filter((id) => !scenarioIdSet.has(id))
  const missing = scenarioIds.filter((id) => !assignedSet.has(id))
  if (duplicated.length || unknown.length || missing.length) {
    throw new Error(
      `${label} canvas shard partition is broken: `
        + `missing=[${missing.join(', ')}] unknown=[${unknown.join(', ')}] duplicated=[${duplicated.join(', ')}]. `
        + `Every ${label} scenario id must appear in exactly one shard bucket.`,
    )
  }
}

export function assertFullCanvasShardPartition(scenarios = FULL_CANVAS_SCENARIOS, shards = FULL_CANVAS_SHARDS) {
  assertCanvasShardPartition(scenarios, shards, 'full')
}

export function assertPerformanceCanvasShardPartition(scenarios = PERFORMANCE_CANVAS_SCENARIOS, shards = PERFORMANCE_CANVAS_SHARDS) {
  assertCanvasShardPartition(scenarios, shards, 'performance')
}

export function parseCanvasShard(spec, profile = 'full') {
  const match = /^([0-9]+)\/([0-9]+)$/.exec(String(spec ?? ''))
  if (!match) throw new Error(`invalid canvas shard spec: ${JSON.stringify(spec)} (expected <index>/<total>, e.g. 1/2)`)
  const index = Number(match[1])
  const total = Number(match[2])
  const table = CANVAS_SHARD_TABLES[profile]
  if (!table) throw new Error(`canvas shard is only supported for the full and performance profiles, not: ${profile}`)
  if (total !== table.shards.length) {
    throw new Error(`canvas shard total ${total} does not match ${table.name} (${table.shards.length})`)
  }
  if (index < 1 || index > total) throw new Error(`canvas shard index ${index} out of range 1..${total}`)
  return { index, total }
}

export function scenariosForProfile(profile, { shard } = {}) {
  if (shard && profile !== 'full' && profile !== 'performance') {
    throw new Error(`canvas shard is only supported for the full and performance profiles, not: ${profile}`)
  }
  if (profile === 'critical') return CRITICAL_CANVAS_SCENARIOS
  if (profile === 'full') {
    if (!shard) return FULL_CANVAS_SCENARIOS
    assertFullCanvasShardPartition()
    const bucket = new Set(FULL_CANVAS_SHARDS[shard.index - 1])
    return FULL_CANVAS_SCENARIOS.filter((scenario) => bucket.has(scenario.id))
  }
  if (profile === 'performance') {
    if (!shard) return PERFORMANCE_CANVAS_SCENARIOS
    assertPerformanceCanvasShardPartition()
    const bucket = new Set(PERFORMANCE_CANVAS_SHARDS[shard.index - 1])
    return PERFORMANCE_CANVAS_SCENARIOS.filter((scenario) => bucket.has(scenario.id))
  }
  throw new Error(`unknown canvas suite profile: ${profile}`)
}

function text(value) {
  if (value === undefined || value === null) return ''
  return Buffer.isBuffer(value) ? value.toString('utf8') : String(value)
}

function stripAnsi(value) {
  return value.replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '')
}

export function summarizeCanvasScenarioFailure({ error, stdout, stderr }) {
  return stripAnsi([text(error), text(stderr), text(stdout)].filter(Boolean).join('\n')).trimEnd()
    || 'scenario exited without an error message'
}

function scenarioLogPath(outputDir, scenarioId) {
  if (!outputDir) return null
  const safeId = scenarioId.replace(/[^a-zA-Z0-9._-]+/g, '-')
  return path.join(outputDir, `${safeId}.log`)
}

export function runCanvasScenario(scenario, {
  cwd = repoRoot,
  env = process.env,
  spawnProcess = spawnSync,
  timeoutMs,
  outputDir,
  stdoutWriter = process.stdout,
  stderrWriter = process.stderr,
} = {}) {
  const resolvedTimeoutMs = timeoutMs ?? scenario.timeoutMs ?? DEFAULT_CANVAS_SCENARIO_TIMEOUT_MS
  const startedAt = Date.now()
  const child = spawnProcess(process.execPath, [scenario.script, ...(scenario.args || [])], {
    cwd,
    // 场景自带的环境变量（例：夹具开关）只加不改调用方的。
    env: scenario.env ? { ...env, ...scenario.env } : env,
    encoding: 'utf8',
    stdio: 'pipe',
    maxBuffer: MAX_CANVAS_SCENARIO_LOG_BYTES,
    timeout: resolvedTimeoutMs,
    killSignal: 'SIGKILL',
  })
  const stdout = text(child.stdout)
  const stderr = text(child.stderr)
  if (stdout) stdoutWriter.write(stdout)
  if (stderr) stderrWriter.write(stderr)
  const timedOut = child.error?.code === 'ETIMEDOUT'
  if (timedOut) console.error(`[canvas] ${scenario.id} exceeded ${resolvedTimeoutMs}ms and was terminated`)
  const exitCode = child.status ?? 1
  const error = child.error ? String(child.error.message || child.error) : null
  const absoluteLogPath = scenarioLogPath(outputDir, scenario.id)
  if (absoluteLogPath) {
    fs.mkdirSync(path.dirname(absoluteLogPath), { recursive: true })
    const command = [process.execPath, scenario.script, ...(scenario.args || [])].map((arg) => JSON.stringify(arg)).join(' ')
    fs.writeFileSync(absoluteLogPath, [
      `$ ${command}`,
      stdout ? `\n[stdout]\n${stdout.trimEnd()}` : '',
      stderr ? `\n[stderr]\n${stderr.trimEnd()}` : '',
      error ? `\n[spawn error]\n${error}` : '',
      '',
    ].filter((chunk) => chunk !== '').join('\n'))
  }
  return {
    id: scenario.id,
    script: scenario.script,
    args: scenario.args || [],
    exitCode,
    signal: child.signal,
    timedOut,
    timeoutMs: resolvedTimeoutMs,
    error,
    logPath: absoluteLogPath ? path.relative(cwd, absoluteLogPath).split(path.sep).join('/') : null,
    failureSummary: exitCode === 0 ? null : summarizeCanvasScenarioFailure({ error, stdout, stderr }),
    durationMs: Date.now() - startedAt,
  }
}

export function runCanvasSuite(profile, { cwd = repoRoot, env = process.env, shard = null } = {}) {
  const suiteLabel = shard ? `${profile} ${shard.index}/${shard.total}` : profile
  const outputName = shard ? `${profile}-${shard.index}of${shard.total}` : profile
  const outputDir = path.join(cwd, 'outputs', 'canvas-acceptance', outputName)
  fs.rmSync(outputDir, { recursive: true, force: true })
  fs.mkdirSync(outputDir, { recursive: true })
  const results = []

  for (const scenario of scenariosForProfile(profile, { shard })) {
    console.log(`\n[canvas:${suiteLabel}] ${scenario.id}`)
    results.push(runCanvasScenario(scenario, { cwd, env: { ...env, NOMI_CANVAS_PREVIOUS_SCENARIO: results.at(-1)?.id ?? '' }, outputDir }))
  }

  const summary = {
    profile,
    shard: shard ? `${shard.index}/${shard.total}` : null,
    passed: results.filter((result) => result.exitCode === 0).length,
    failed: results.filter((result) => result.exitCode !== 0).length,
    results,
  }
  fs.writeFileSync(path.join(outputDir, 'summary.json'), JSON.stringify(summary, null, 2))
  return { ...summary, suiteLabel }
}

export function parseCanvasSuiteArgv(argv) {
  const [profile = 'critical', ...rest] = argv
  let shard = null
  for (let index = 0; index < rest.length; index += 1) {
    // npm 吃掉 `--` 分隔符，pnpm 会原样转发（CI 实测：`pnpm run … -- --shard 1/2`
    // 到达脚本时是 `full -- --shard 1/2`）。按 CLI 惯例把独立的 `--` 当作
    // 选项结束符跳过；其余未知参数照旧 fail-closed。
    if (rest[index] === '--') continue
    if (rest[index] === '--shard') {
      shard = parseCanvasShard(rest[index + 1], profile)
      index += 1
      continue
    }
    throw new Error(`unknown canvas suite argument: ${rest[index]}`)
  }
  return { profile, shard }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const { profile, shard } = parseCanvasSuiteArgv(process.argv.slice(2))
    const summary = runCanvasSuite(profile, { shard })
    console.log(`\ncanvas-${summary.suiteLabel}: ${summary.failed === 0 ? 'PASS' : 'FAIL'} (${summary.passed}/${summary.results.length})`)
    process.exit(summary.failed === 0 ? 0 : 1)
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  }
}
