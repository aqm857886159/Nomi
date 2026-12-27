#!/usr/bin/env node
// 「去剪映接着改」的耗时与磁盘量具：30 段 / 20 个文件 / 每个约 10MB。
// 用例本体在 electron/export/jianying/jianyingSend.test.ts（真 ffprobe / capcut-cli，写进临时的假草稿文件夹，零花费）；
// 这里只负责跑 N 次、把它打印的数收成 node-json-bench 约定的结果：--runs N --out 文件。
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { currentPerfMachine } from '../../scripts/perf-scenarios-lib.mjs'

const { values } = parseArgs({ options: { runs: { type: 'string' }, out: { type: 'string' } } })
const runs = Number(values.runs)
if (!values.out || !Number.isInteger(runs) || runs < 1) throw new Error('Use --out <result.json> and a positive --runs')

const metrics = { sendMs: [], diskGrowthMiB: [] }
const load = () => os.loadavg()[0]
const loads = []
let failure
for (let run = 0; run < runs && !failure; run += 1) {
  loads.push(load())
  const child = spawnSync(
    process.execPath,
    ['node_modules/vitest/vitest.mjs', 'run', 'electron/export/jianying/jianyingSend.test.ts', '-t', 'performance', '--maxWorkers=1'],
    { env: { ...process.env, NOMI_PERF: '1' }, encoding: 'utf8', timeout: 10 * 60 * 1000 },
  )
  const line = /\[jianying-perf\] elapsed=([\d.]+)s diskGrowth=(-?\d+)MB load=([\d.]+)/.exec(child.stdout ?? '')
  if (child.status !== 0 || !line) { failure = `run ${run + 1} failed with exit ${child.status}`; break }
  metrics.sendMs.push(Math.round(Number(line[1]) * 1000))
  // 别的进程删文件时读数会是负的：这条量的是「多占了多少」，负数记 0。
  metrics.diskGrowthMiB.push(Math.max(0, Number(line[2])))
  loads.push(Number(line[3]))
}

// 负载 ≥ 10 记有噪声，这一轮作废。
const report = {
  scope: '30 segments over 20 files, about 10 MB each; real ffprobe and capcut-cli, temporary drafts folder',
  date: new Date().toISOString(),
  machine: currentPerfMachine(),
  node: process.version,
  noisy: loads.some((value) => value >= 10),
  loads,
  runs,
  metrics,
  ...(failure ? { failure } : {}),
}
fs.mkdirSync(path.dirname(path.resolve(values.out)), { recursive: true })
fs.writeFileSync(values.out, JSON.stringify(report, null, 2))
console.log(JSON.stringify({ ...metrics, noisy: report.noisy, loads }))
if (failure) process.exit(1)
