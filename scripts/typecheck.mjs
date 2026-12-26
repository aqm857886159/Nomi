#!/usr/bin/env node
// `pnpm run typecheck` 的执行体：把五份类型检查**并发**跑完再汇总（四份 tsc + check:test-types；浏览器测试夹具那份 2026-10-18 加）。
//
// 2026-10-01 用户按门岗账本（docs/audit/2026-10-01-gate-ledger.md）拍板「`check:test-types` 与 `typecheck`
// 合成一次 tsc」。账本数据：这两项是 Contracts 里最贵的两项（55 秒 + 50 秒，各自串行，约占单次 394 秒的 27%），
// 而且两个都在编译同一批 src 文件。
//
// 为什么合不成**一个 TS program**：app（Vite 打包面）、electron（CommonJS 主进程，`noEmit:false` 会产出
// dist-electron）、pi（ESM / NodeNext）、测试（ESM + 顶层 await）四份 tsconfig 的 module / moduleResolution / types
// 互不兼容——强合只会炸出一批纯配置形状错（tsconfig.test.json 抬头里记过 112 个）。
// 所以「合成一次」做在**调度**这一层：只有一个入口、一次汇总，四份检查**并发**跑，墙钟取最慢的那份，
// 而不是四份加起来。判据一份没动：同样的 tsconfig、同样的棘轮基线、同样的失败即红。
//
// check:test-types 仍可单独跑（`pnpm run check:test-types`），它自己也把两份测试工程并发；
// 这里只是把它和三份生产类型检查一起拉起来，所以它不再单列进 gates:contracts。
import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import fs from 'node:fs'

import { TYPECHECK_SIDE_INPUTS, programFiles } from './lib/typecheckCoverage.mjs'
import { TYPECHECK_PROJECTS, TYPECHECK_SHARED_CONFIGS } from './lib/typecheckProjects.mjs'
import { tscCommand } from './lib/tsc-run.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/** 五份检查。顺序只影响输出顺序；少一份就是静默少查一块，scripts/typecheck.node-test.mjs 钉死名单。 */
export const TYPECHECK_JOBS = Object.freeze([
  Object.freeze({ name: 'tsc app', kind: 'tsc', args: ['-p', TYPECHECK_PROJECTS.app], projects: Object.freeze([TYPECHECK_PROJECTS.app]) }),
  Object.freeze({ name: 'tsc electron', kind: 'tsc', args: ['-p', TYPECHECK_PROJECTS.electron], projects: Object.freeze([TYPECHECK_PROJECTS.electron]) }),
  Object.freeze({ name: 'tsc electron-pi', kind: 'tsc', args: ['-p', TYPECHECK_PROJECTS.electronPi, '--noEmit'], projects: Object.freeze([TYPECHECK_PROJECTS.electronPi]) }),
  Object.freeze({ name: 'tsc fixtures', kind: 'tsc', args: ['-p', TYPECHECK_PROJECTS.fixtures], projects: Object.freeze([TYPECHECK_PROJECTS.fixtures]) }),
  Object.freeze({ name: 'check:test-types', kind: 'script', script: 'scripts/check-test-types.mjs', projects: Object.freeze([TYPECHECK_PROJECTS.test, TYPECHECK_PROJECTS.nativeTest]) }),
])

/** 推送前按改动挑份：改动清单经这个环境变量交进来（JSON 数组，相对仓库根）。没有它 = 五份全跑（CI、手动、gates 都是这样）。 */
export const CHANGED_PATHS_ENV = 'NOMI_TYPECHECK_PATHS'

/** 改了它们就是改了「怎么查」本身：编排器、两份测试类型检查、tsc 入口、份数清单。 */
const TYPECHECK_IMPLEMENTATION = Object.freeze(['scripts/typecheck.mjs', 'scripts/check-test-types.mjs', 'scripts/lib/tsc-run.mjs', 'scripts/lib/typecheckProjects.mjs', 'scripts/lib/typecheckCoverage.mjs'])
const TEST_TYPES_TRIGGER_FILES = Object.freeze([
  TYPECHECK_PROJECTS.test,
  TYPECHECK_PROJECTS.nativeTest,
  'scripts/check-test-types.mjs',
  'scripts/test-types-baseline.json',
])
const COMPILED = /\.(?:[cm]?[jt]sx?|json)$/

/**
 * 这次改动要跑哪几份（2026-12-05，复盘 docs/engineering/direction-checks/2026-12-05-pre-push-timeout-soft-pass.md）。
 * 一份被选中 = 改动里有文件在它的 program 里（programFiles：根文件 + import 拉进来的，和 tsc 同一个解析器）。
 * 下面几种一律全跑，宁可多跑：算不出改动（null）；改了依赖 / 基线 / 任何 tsconfig / 查法本身；删了会被编译的文件
 * （删掉的文件已不在任何 program 里，可它的 import 方会编不过——从现在的树上看不出来）。
 * localPush = true（pre-push --local-push）：113s 整库 check:test-types 留给 Cloud CI Contracts，本地仅在改到测试类型配置/基线/脚本时才跑。
 * 返回 { jobs, skipped, reason }：skipped 里每份都写明为什么没跑。programFilesOf 可注入（测试）。
 */
export function typecheckJobsFor(changedFiles, { root = repoRoot, localPush = false, programFilesOf = (config) => programFiles(config, root), exists = (file) => fs.existsSync(path.join(root, file)) } = {}) {
  const touchesTestTypesHarness = Array.isArray(changedFiles) && changedFiles.some((file) => TEST_TYPES_TRIGGER_FILES.includes(file))
  const deferTestTypes = localPush && Array.isArray(changedFiles) && !touchesTestTypesHarness
  const all = (reason) => (deferTestTypes
    ? {
      jobs: TYPECHECK_JOBS.filter((job) => job.name !== 'check:test-types'),
      skipped: [{ name: 'check:test-types', why: '推送前跳过 113s 整库测试类型，由 Cloud CI Contracts 完整运行' }],
      reason,
    }
    : { jobs: [...TYPECHECK_JOBS], skipped: [], reason })
  if (!Array.isArray(changedFiles)) return all('算不出改动，五份全跑')
  const wholesale = changedFiles.find((file) => TYPECHECK_SIDE_INPUTS.includes(file) || TYPECHECK_SHARED_CONFIGS.includes(file)
    || /(?:^|\/)tsconfig[^/]*\.json$/.test(file) || TYPECHECK_IMPLEMENTATION.includes(file))
  if (wholesale) return all(`改了 ${wholesale}（依赖 / 编译选项 / 查法本身），全量生产类型检查`)
  const deleted = changedFiles.find((file) => COMPILED.test(file) && !exists(file))
  if (deleted) return all(`删了 ${deleted}（它的 import 方从现在的树上看不出来），全量生产类型检查`)
  const jobs = []
  const skipped = []
  for (const job of TYPECHECK_JOBS) {
    if (deferTestTypes && job.name === 'check:test-types') {
      skipped.push({ name: job.name, why: '推送前跳过 113s 整库测试类型，由 Cloud CI Contracts 完整运行' })
      continue
    }
    const covered = job.projects.map((config) => programFilesOf(config))
    const hit = changedFiles.find((file) => covered.some((files) => files.has(file)))
    if (hit) jobs.push(job)
    else skipped.push({ name: job.name, why: '这次改动的文件都不在它的编译范围里' })
  }
  return { jobs, skipped, reason: `按改动挑：${jobs.length} / ${TYPECHECK_JOBS.length} 份` }
}

/** 手动重跑这几份的命令（推送前超时或红了，输出里照着它重跑那一份）。 */
export const rerunJobsCommand = (jobs) => `node scripts/typecheck.mjs --incremental --jobs ${JSON.stringify(jobs.map((job) => job.name).join(','))}`

/**
 * 增量模式（推送前钩子用：`node scripts/typecheck.mjs --incremental`）：每份 tsc 加 --incremental，缓存放 node_modules/.cache/nomi-typecheck；
 * 三份生产 tsc 另加 --noEmit（electron 那份平时会产出 dist-electron，推送前不该写产物）。判据（tsconfig、棘轮基线、失败即红）一字未动。
 */
export const INCREMENTAL_DIR = path.join(repoRoot, 'node_modules', '.cache', 'nomi-typecheck')

function commandOf(job, incremental = false) {
  if (job.kind === 'tsc') {
    const extra = incremental ? ['--noEmit', '--incremental', '--tsBuildInfoFile', path.join(INCREMENTAL_DIR, `${job.name.replace(/[^A-Za-z0-9]+/g, '-')}.tsbuildinfo`)] : []
    return tscCommand([...job.args, ...extra])
  }
  return [process.execPath, [path.join(repoRoot, job.script)]]
}

function spawnJob(job) {
  const incremental = process.argv.includes('--incremental') || process.env.NOMI_TYPECHECK_INCREMENTAL === '1'
  return new Promise((resolve) => {
    const startedAt = Date.now()
    const [command, args] = commandOf(job, incremental)
    const env = incremental ? { ...process.env, NOMI_TSC_BUILDINFO_DIR: INCREMENTAL_DIR } : process.env
    const child = spawn(command, args, { cwd: repoRoot, env })
    let output = ''
    child.stdout.on('data', (chunk) => { output += chunk })
    child.stderr.on('data', (chunk) => { output += chunk })
    child.on('error', (error) => resolve({ name: job.name, code: 1, output: `${output}\n${error.message}`, ms: Date.now() - startedAt }))
    child.on('close', (code) => resolve({ name: job.name, code: code ?? 1, output, ms: Date.now() - startedAt }))
  })
}

/**
 * 并发跑完所有 job（不早退）。`run(job)` 可注入（测试）。返回 { results, failed, wallMs, sumMs }。
 * 任何一份失败、或根本没跑起来 = failed：失败方向只有一个——红。
 */
export async function runTypecheckJobs(jobs, { run = spawnJob, now = Date.now } = {}) {
  const startedAt = now()
  const results = await Promise.all(jobs.map((job) => run(job)))
  return {
    results,
    failed: results.filter((result) => result.code !== 0),
    wallMs: now() - startedAt,
    sumMs: results.reduce((total, result) => total + (result.ms ?? 0), 0),
  }
}

/** 命令行 / 环境 → 这次跑哪几份。`--jobs a,b`（手动重跑）优先；否则读 CHANGED_PATHS_ENV（推送前）；都没有 = 五份。 */
export function selectFromInvocation(argv = process.argv.slice(2), env = process.env) {
  const flag = argv.indexOf('--jobs')
  if (flag !== -1) {
    const names = String(argv[flag + 1] ?? '').split(',').map((name) => name.trim()).filter(Boolean)
    const unknown = names.filter((name) => !TYPECHECK_JOBS.some((job) => job.name === name))
    if (names.length === 0 || unknown.length > 0) throw new Error(`--jobs 只认 ${TYPECHECK_JOBS.map((job) => job.name).join('、')}；收到 ${JSON.stringify(argv[flag + 1] ?? '')}`)
    return { jobs: TYPECHECK_JOBS.filter((job) => names.includes(job.name)), skipped: [], reason: `--jobs 点名 ${names.length} 份` }
  }
  if (env[CHANGED_PATHS_ENV] === undefined) return { jobs: [...TYPECHECK_JOBS], skipped: [], reason: '五份全跑' }
  let changed
  try { changed = JSON.parse(env[CHANGED_PATHS_ENV]) } catch { changed = null }
  const localPush = argv.includes('--local-push') || (argv.includes('--incremental') && env[CHANGED_PATHS_ENV] !== undefined)
  return typecheckJobsFor(Array.isArray(changed) ? changed : null, { localPush })
}

async function main() {
  let selection
  try { selection = selectFromInvocation() } catch (error) { console.error(`✖ ${error.message}`); process.exit(2) }
  const { jobs, skipped, reason } = selection
  // 先打这两行：推送前钩子超时时，输出末尾留下的就是「这次跑了哪几份、怎么单独重跑」。
  console.log(`typecheck：${reason}${skipped.length ? `；没跑：${skipped.map((item) => `${item.name}（${item.why}）`).join('、')}` : ''}`)
  if (jobs.length > 0 && jobs.length < TYPECHECK_JOBS.length) console.log(`单独重跑这几份：${rerunJobsCommand(jobs)}`)
  if (jobs.length === 0) {
    console.log('typecheck：这次改动不在任何一份的编译范围里，没有要查的')
    return
  }
  const { results, failed, wallMs, sumMs } = await runTypecheckJobs(jobs)
  for (const result of results) {
    const mark = result.code === 0 ? '✅' : '✖'
    console.log(`${mark} ${result.name}（${(result.ms / 1000).toFixed(1)}s）`)
    if (result.code !== 0 || result.name === 'check:test-types') {
      const text = result.output.trim()
      if (text) console.log(text.split('\n').map((line) => `    ${line}`).join('\n'))
    }
  }
  console.log(`\ntypecheck：${results.length} 份并发，墙钟 ${(wallMs / 1000).toFixed(1)}s（串行相加 ${(sumMs / 1000).toFixed(1)}s）`)
  if (failed.length > 0) {
    console.error(`✖ ${failed.length} 份类型检查未通过：${failed.map((result) => result.name).join('、')}`)
    process.exit(1)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) await main()
