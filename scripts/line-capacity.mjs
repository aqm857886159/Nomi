#!/usr/bin/env node
// 开线余量：本机还能再开几条写码线（要工作树、会跑测试 / 构建 / 走查的线）。
// 来由：2026-12-20 用户「不 你不是只能跑三条线 而是在保证不会出问题的情况下跑最多的并行 删掉你的所谓的限制」。
// 按本机三项余量估算，不设固定条数。
//   ① 磁盘：工作树检出 + 真装依赖 + 走查证据会吃盘，盘满了 git、构建、走查一起坏；留底 RESERVE_GB 不动。
//   ② 内存：可用内存低于 MEM_FLOOR_PCT 时再起线会换页、走查超时误报（与槽 B 同一个门槛）。
//   ③ CPU：仓库锁管不到所有进程。Mac1 实测 10 核、1 分钟负载 70–90 时，推送检查超时。
// 只读线（调研、验收、核数）不建工作树、不跑重活，不受这里限制。
// 用法：node scripts/line-capacity.mjs [--json] [--need N]；有 --need 时余量不够 N 条就退出 1。
import { execFileSync } from 'node:child_process'
import { statfsSync } from 'node:fs'
import os from 'node:os'
import { fileURLToPath } from 'node:url'

export const RESERVE_GB = 5
// 每条写码线占盘：检出 0.43G（2026-12-20 du 实量两条线）+ 真装依赖增量 + 走查证据，合计按 1.5G 算。
export const PER_LINE_GB = 1.5
export const MEM_FLOOR_PCT = 30

/** 旧调用方未传 CPU 读数时仍按磁盘和内存计算。limitedBy 只在不能开线时给出原因。 */
export function capacity({
  freeGB, memPct, load1 = 0, cores = Infinity,
  reserveGB = RESERVE_GB, perLineGB = PER_LINE_GB, memFloorPct = MEM_FLOOR_PCT,
}) {
  const byDisk = Math.max(0, Math.floor((freeGB - reserveGB) / perLineGB))
  const memOk = memPct >= memFloorPct
  // 每条按 1 核估算。直接相减等价于 cores * (1 - load1 / cores)，避免先算比例再取整时少算一条。
  const byCpu = Math.max(0, Math.floor(cores - load1))
  const lines = memOk ? Math.min(byDisk, byCpu) : 0
  const limitedBy = !memOk ? 'memory' : byDisk === 0 ? 'disk' : byCpu === 0 ? 'cpu' : null
  return { lines, byDisk, memOk, limitedBy }
}

function readMemPct() {
  if (process.platform === 'darwin') {
    try { return Number(execFileSync('sysctl', ['-n', 'kern.memorystatus_level'], { encoding: 'utf8' }).trim()) } catch { /* 读不到就按通用算法 */ }
  }
  return Math.round((os.freemem() / os.totalmem()) * 100)
}

function readFreeGB(dir) {
  const s = statfsSync(dir)
  return (s.bavail * s.bsize) / 1024 ** 3
}

function main(argv) {
  const json = argv.includes('--json')
  const needAt = argv.indexOf('--need')
  const need = needAt >= 0 ? Number(argv[needAt + 1]) : null
  const snapshot = {
    freeGB: readFreeGB(process.cwd()),
    memPct: readMemPct(),
    load1: os.loadavg()[0],
    cores: os.cpus().length,
  }
  const result = {
    ...capacity(snapshot),
    ...snapshot,
    freeGB: Number(snapshot.freeGB.toFixed(1)),
    load1: Number(snapshot.load1.toFixed(1)),
  }
  if (json) console.log(JSON.stringify(result))
  else {
    const { memPct, cores, load1 } = snapshot
    let why = `磁盘可用 ${result.freeGB}G（留底 ${RESERVE_GB}G、每条按 ${PER_LINE_GB}G），可用内存 ${memPct}%`
    if (result.limitedBy === 'memory') why = `可用内存 ${memPct}% 低于 ${MEM_FLOOR_PCT}%`
    if (result.limitedBy === 'disk') why = `磁盘可用 ${result.freeGB}G，扣掉留底 ${RESERVE_GB}G 不够一条（每条按 ${PER_LINE_GB}G）`
    if (result.limitedBy === 'cpu') why += '，CPU 余量不足 1 核'
    const perCore = cores > 0 ? (load1 / cores).toFixed(2) : '未知'
    console.log(`写码线还能开 ${result.lines} 条：${why}。1 分钟负载 ${result.load1}（${cores} 核，每核 ${perCore}），每条按 1 核估算。只读线不建工作树，不受此限。`)
  }
  if (need !== null && result.lines < need) process.exit(1)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main(process.argv.slice(2))
