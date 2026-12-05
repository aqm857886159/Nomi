// 快检车道（test-focused）的「余量」量具：每条 Vitest 用例用了自己超时的几成。
//
// 为什么要它（2026-12-06）：#1805 的 PR 上，快检车道单独跑 scripts/check-file-sizes.test.mjs，整份 49.8 秒、
// 整仓那条离 60 秒上限很近，绿着合了；合入后主线 full lane 的 Unit (2) 是 850 个文件分片并行，同一份跑了
// 148 秒，整仓那条超时（run 47548298062）。选测是对的，缺的是：PR 上量到的条件比合入后宽松，
// 「快到上限」这件事在 PR 上看得见、却没人拦。这里把它变成红灯：单跑就用掉一半以上的，满载分片里必然更慢。
//
// 只做量和判：这个文件是 Vitest 的 reporter（官方 Reporter API：onInit / onTestCaseResult / onTestRunEnd），
// 把每条用例的耗时与超时写进 NOMI_VITEST_HEADROOM_OUT 指的 JSON；判红在 test-focused.mjs 里读完再做。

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

export default class HeadroomReporter {
  constructor() {
    this.cases = []
    this.defaultTimeout = undefined
    this.root = process.cwd()
  }

  onInit(vitest) {
    this.defaultTimeout = vitest?.config?.testTimeout
    this.root = vitest?.config?.root ?? this.root
  }

  onTestCaseResult(testCase) {
    const diagnostic = testCase.diagnostic?.()
    if (!diagnostic || testCase.options?.mode === 'skip' || testCase.options?.mode === 'todo') return
    const timeoutMs = testCase.options?.timeout ?? this.defaultTimeout
    const file = path.relative(this.root, testCase.module.moduleId).replaceAll('\\', '/')
    this.cases.push({ file, name: testCase.fullName, durationMs: diagnostic.duration, timeoutMs })
  }

  onTestRunEnd() {
    const out = process.env[HEADROOM_OUT_ENV]
    if (!out) return
    fs.mkdirSync(path.dirname(out), { recursive: true })
    fs.writeFileSync(out, JSON.stringify({ cases: this.cases }, null, 2))
  }
}
