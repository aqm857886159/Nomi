#!/usr/bin/env node
// 开线余量：本机还能再开几条写码线（要工作树、会跑测试 / 构建 / 走查的线）。
// 来由：2026-12-20 用户「不 你不是只能跑三条线 而是在保证不会出问题的情况下跑最多的并行 删掉你的所谓的限制」。
// 以前按固定条数（同时最多 3 条）限，条数说不出它防的是哪种损失；真正会出问题的只有三样，这里按它们算：
//   ① 磁盘：工作树检出 + 真装依赖 + 走查证据会吃盘，盘满了 git、构建、走查一起坏；留底 RESERVE_GB 不动。
//   ② 内存：可用内存低于 MEM_FLOOR_PCT 时再起线会换页、走查超时误报（与槽 B 同一个门槛）。
//   ③ 重活互踩：测试、门岗、走查本来就排仓库锁（with-gates-lock.py），所以负载只报不限条数。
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

/** 纯函数：给定本机读数，算还能开几条写码线，并说清是哪一样卡住的。 */
export function capacity({ freeGB, memPct, reserveGB = RESERVE_GB, perLineGB = PER_LINE_GB, memFloorPct = MEM_FLOOR_PCT }) {
  const byDisk = Math.max(0, Math.floor((freeGB - reserveGB) / perLineGB))
  const memOk = memPct >= memFloorPct
  const lines = memOk ? byDisk : 0
  const limitedBy = !memOk ? 'memory' : byDisk === 0 ? 'disk' : null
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
  const freeGB = readFreeGB(process.cwd())
  const memPct = readMemPct()
  const load1 = os.loadavg()[0]
  const cores = os.cpus().length
  const result = { ...capacity({ freeGB, memPct }), freeGB: Number(freeGB.toFixed(1)), memPct, load1: Number(load1.toFixed(1)), cores }
  if (json) console.log(JSON.stringify(result))
  else {
    const why = result.limitedBy === 'memory' ? `可用内存 ${memPct}% 低于 ${MEM_FLOOR_PCT}%` : result.limitedBy === 'disk' ? `磁盘可用 ${result.freeGB}G，扣掉留底 ${RESERVE_GB}G 不够一条（每条按 ${PER_LINE_GB}G）` : `磁盘可用 ${result.freeGB}G（留底 ${RESERVE_GB}G、每条按 ${PER_LINE_GB}G），可用内存 ${memPct}%`
    console.log(`写码线还能开 ${result.lines} 条：${why}。1 分钟负载 ${result.load1}（${cores} 核），重活排仓库锁，不按负载限条数。只读线不建工作树，不受此限。`)
  }
  if (need !== null && result.lines < need) process.exit(1)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main(process.argv.slice(2))
