// 快检车道（test-focused）的「余量」量具：每条 Vitest 用例用了自己超时的几成。
//
// 为什么要它（2026-12-06）：#1805 的 PR 上，快检车道单独跑 scripts/check-file-sizes.test.mjs，整份 49.8 秒、
// 整仓那条离 60 秒上限很近，绿着合了；合入后主线 full lane 的 Unit (2) 是 850 个文件分片并行，同一份跑了
// 148 秒，整仓那条超时（run 47548298062）。选测是对的，缺的是：PR 上量到的条件比合入后宽松，
// 「快到上限」这件事在 PR 上看得见、却没人拦。这里把它变成红灯：单跑就用掉一半以上的，满载分片里必然更慢。
//
// 只量、只报：这个文件是 Vitest 的 reporter（官方 Reporter API：onInit / onTestCaseResult / onTestRunEnd），在 vitest.config.ts 里
// 每次都挂。结尾打印最慢几条与越线条数（full lane 里也打，给阈值留 CI 实测数）；设了 NOMI_VITEST_HEADROOM_OUT 就把
// 每条用例的耗时与超时写进那个 JSON。判红只在快检车道（test-focused.mjs 读完再判），这里从不改退出码。

import fs from 'node:fs'
import path from 'node:path'

/** 单跑用掉超时的这么多就判红。写死，不开配置项（协调 12-06 定）。 */
export const HEADROOM_RATIO = 0.5

export const HEADROOM_OUT_ENV = 'NOMI_VITEST_HEADROOM_OUT'

/** 超过余量线的用例（按占比从高到低）。cases: [{ file, name, durationMs, timeoutMs }] */
export function headroomViolations(cases, ratio = HEADROOM_RATIO) {
  return cases
    .filter((item) => Number.isFinite(item.timeoutMs) && item.timeoutMs > 0 && item.durationMs > item.timeoutMs * ratio)
    .sort((left, right) => right.durationMs / right.timeoutMs - left.durationMs / left.timeoutMs)
}

/** 最慢的 n 条（证据用：正例里贴出来证明不误伤）。 */
export function slowestCases(cases, count = 5) {
  return [...cases].sort((left, right) => right.durationMs - left.durationMs).slice(0, count)
}

const seconds = (ms) => (ms / 1000).toFixed(1)

export function formatHeadroomFailure(violations, ratio = HEADROOM_RATIO) {
  const lines = violations.map((item) => `  ✖ ${item.file} > ${item.name}：实测 ${seconds(item.durationMs)} 秒 / 超时 ${seconds(item.timeoutMs)} 秒（${Math.round((item.durationMs / item.timeoutMs) * 100)}%）`)
  return [
    `快检车道余量不够：${violations.length} 条用例单跑就用掉了自己超时的一半以上（线 ${Math.round(ratio * 100)}%）。`,
    ...lines,
    '合入后在满载分片（full lane 按 3 片并行跑全部单测）会更慢，到那时就是超时红。',
    '改法：把这条用例里的整仓 / 重活挪出单测（它若在重跑一道 Contracts 里已有的门，直接删掉），或拆小；不许抬超时。',
  ].join('\n')
}

/** 分片跑全量时，把每个文件真花的秒数（装载 + 用例）打进日志，scripts/refresh-unit-durations.mjs 从这里读。慢的逐份打，其余只打合计。 */
const LISTED_FILE_SECONDS = 3
export const UNIT_FILE_LINE = /\[unit-file\] (\d+(?:\.\d+)?)s (\S+)(?: (\d+))?$/u

export function formatUnitFileLines(rows) {
  const listed = rows.filter((row) => row.seconds >= LISTED_FILE_SECONDS)
  const others = rows.filter((row) => row.seconds < LISTED_FILE_SECONDS)
  return [
    ...listed.sort((a, b) => b.seconds - a.seconds).map((row) => `[unit-file] ${row.seconds.toFixed(1)}s ${row.file}`),
    `[unit-file] ${others.reduce((sum, row) => sum + row.seconds, 0).toFixed(1)}s 其余 ${others.length}`,
  ]
}

export default class HeadroomReporter {
  constructor() {
    this.cases = []
    this.defaultTimeout = undefined
    this.sharded = false
    this.root = process.cwd()
  }

  onInit(vitest) {
    this.defaultTimeout = vitest?.config?.testTimeout
    this.root = vitest?.config?.root ?? this.root
    this.sharded = Boolean(vitest?.config?.shard)
  }

  #file(testModule) {
    return path.relative(this.root, testModule.moduleId).replaceAll('\\', '/')
  }

  onTestCaseResult(testCase) {
    const diagnostic = testCase.diagnostic?.()
    if (!diagnostic || testCase.options?.mode === 'skip' || testCase.options?.mode === 'todo') return
    const timeoutMs = testCase.options?.timeout ?? this.defaultTimeout
    this.cases.push({ file: this.#file(testCase.module), name: testCase.fullName, durationMs: diagnostic.duration, timeoutMs })
  }

  onTestRunEnd(testModules = []) {
    if (this.sharded) {
      const rows = testModules.map((testModule) => {
        const { environmentSetupDuration, prepareDuration, collectDuration, setupDuration, duration } = testModule.diagnostic()
        return { file: this.#file(testModule), seconds: (environmentSetupDuration + prepareDuration + collectDuration + setupDuration + duration) / 1000 }
      })
      console.log(`\n${formatUnitFileLines(rows).join('\n')}`)
    }
    if (this.cases.length > 0) {
      const over = headroomViolations(this.cases)
      const top = slowestCases(this.cases).map((item) => `${item.file} > ${item.name} ${seconds(item.durationMs)}s / ${seconds(item.timeoutMs)}s（${Math.round((item.durationMs / item.timeoutMs) * 100)}%）`)
      console.log(`\n[headroom] ${this.cases.length} 条用例；用掉超时 ${Math.round(HEADROOM_RATIO * 100)}% 以上的 ${over.length} 条；最慢 ${top.length} 条：\n  ${top.join('\n  ')}`)
      for (const item of over.slice(0, 20)) console.log(`  [headroom 越线] ${item.file} > ${item.name} ${seconds(item.durationMs)}s / ${seconds(item.timeoutMs)}s`)
    }
    const out = process.env[HEADROOM_OUT_ENV]
    if (!out) return
    fs.mkdirSync(path.dirname(out), { recursive: true })
    fs.writeFileSync(out, JSON.stringify({ cases: this.cases }, null, 2))
  }
}
