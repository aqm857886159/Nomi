#!/usr/bin/env node
// `pnpm run typecheck` 的执行体：把五份类型检查**并发**跑完再汇总（四份 tsc + check:test-types；浏览器测试夹具那份 2026-10-18 加）。
//
// 2026-10-01 用户按门岗账本（docs/audit/2026-10-01-gate-ledger.md）拍板「`check:test-types` 与 `typecheck`
// 合成一次 tsc」。账本数据：这两项是 Contracts 里最贵的两项（55 秒 + 50 秒，各自串行，约占单次 394 秒的 27%），
// 而且两个都在编译同一批 src 文件。
//
// app、CommonJS 主进程、NodeNext 岛、浏览器夹具和两类测试对 module / moduleResolution / types 的要求不同。
// 一个入口调度五份检查，check:test-types 并发检查两类测试工程，任一工程报错即失败，也能单独用 pnpm run check:test-types 重跑。
// 六个工程都只查类型。dist-electron 仍由 build-electron.mjs 使用兼容版编译器生成。
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { TEST_TYPES_JOB, TYPECHECK_PROJECTS, TYPECHECK_STARTED } from './lib/typecheckProjects.mjs'
import { tscCommand } from './lib/tsc-run.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const APP_JOB = Object.freeze({ name: 'tsc app', kind: 'tsc', args: ['-p', TYPECHECK_PROJECTS.app], projects: Object.freeze([TYPECHECK_PROJECTS.app]) })

/** 五份检查。顺序只影响输出顺序；少一份就是静默少查一块，scripts/typecheck.node-test.mjs 钉死名单。 */
export const TYPECHECK_JOBS = Object.freeze([
  APP_JOB,
  Object.freeze({ name: 'tsc electron', kind: 'tsc', args: ['-p', TYPECHECK_PROJECTS.electron], projects: Object.freeze([TYPECHECK_PROJECTS.electron]) }),
  Object.freeze({ name: 'tsc electron-pi', kind: 'tsc', args: ['-p', TYPECHECK_PROJECTS.electronPi, '--noEmit'], projects: Object.freeze([TYPECHECK_PROJECTS.electronPi]) }),
  Object.freeze({ name: 'tsc fixtures', kind: 'tsc', args: ['-p', TYPECHECK_PROJECTS.fixtures], projects: Object.freeze([TYPECHECK_PROJECTS.fixtures]) }),
  TEST_TYPES_JOB,
])

/**
 * 推送前仅复用这一版编译器的工程缓存。普通检查和增量检查都不写构建产物。
 */
export const INCREMENTAL_DIR = path.join(repoRoot, 'node_modules', '.cache', 'nomi-typecheck', 'ts7')

function commandOf(job, incremental = false) {
  if (job.kind === 'tsc') {
    const extra = incremental ? ['--incremental', '--tsBuildInfoFile', path.join(INCREMENTAL_DIR, `${job.name.replace(/[^A-Za-z0-9]+/g, '-')}.tsbuildinfo`)] : []
    return tscCommand([...job.args, ...extra], 'check')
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
    child.stdout.setEncoding('utf8').on('data', (chunk) => { output += chunk })
    child.stderr.setEncoding('utf8').on('data', (chunk) => { output += chunk })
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

// 同一账号的工作树共用一个 SQLite 写锁，不依赖仓库盘符、临时目录或 PID 文件。
// 仅在独立的 typecheck 进程里等待，钩子仍可调度其他任务。进程异常退出时系统归还文件锁。
export async function withTypecheckSlot(run, { dir = path.join(os.homedir(), '.cache', 'nomi'), timeout = 600_000 } = {}) {
  fs.mkdirSync(dir, { recursive: true })
  const lock = new DatabaseSync(path.join(dir, 'typecheck.sqlite'), { timeout })
  try {
    lock.exec('BEGIN IMMEDIATE')
    return await run()
  } finally {
    lock.close()
  }
}

// 只有钩子通过 IPC 调用的草稿快检可缩小范围。手动和 CI 的 typecheck 始终保留五份。
export function typecheckJobs(argv, hasIpc) {
  if (!hasIpc) return TYPECHECK_JOBS
  const jobs = []
  if (argv.includes('--draft-app')) jobs.push(APP_JOB)
  if (argv.includes('--draft-tests')) jobs.push(TEST_TYPES_JOB)
  return jobs.length ? jobs : TYPECHECK_JOBS
}

async function main() {
  const { results, failed, wallMs, sumMs } = await withTypecheckSlot(() => {
    process.send?.(TYPECHECK_STARTED)
    return runTypecheckJobs(typecheckJobs(process.argv, Boolean(process.send)))
  })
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
