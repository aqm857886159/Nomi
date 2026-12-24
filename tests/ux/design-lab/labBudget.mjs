import { LAB_SCREEN_IDS, readLabStates } from './labStates.mjs'

// 设计实验室门岗的时间预算（2026-12-14，docs/engineering/direction-checks/2026-12-14-design-lab-per-state-check-budget.md）。
//
// 为什么要有：CI 的 job 超时会把整个任务取消，日志里只剩一个「cancelled」，看不出是哪一道、慢了多少。
// 预算在脚本自己这一层先到点：到点就点名当时在跑哪一道、各道各用了多少分钟，再以红退出，抢在 CI 超时之前说清楚。
//
// 预算从脚本启动算，不含脚本之前的装依赖与装 Chromium（CI 约 2–4 分钟）；CI 超时 40 分钟，原留 30 分钟。
export const LAB_BUDGET_MS = 36 * 60_000 // 临时，等这一道（末行孤字）挪到 Linux 后改回 30 分钟（#1924#issuecomment-8010052940）

// 短末行逐格量，格子每月都在加。片数按登记的格数现算：写死的话迟早又顶到上限（974 格时一台机器刚好顶到 30 分钟）。
// 350 的来由（2026-12-24，Linux 实测）：981 格分三片，检查本身 4.6 / 5.7 / 8.9 分钟；最慢那片装着导演台 3D 格，约 7 秒一格，普通格约 0.9 秒。
export const STATES_PER_ORPHAN_SHARD = 350

/** 短末行要切成哪几片：[1, 2, …]，CI 矩阵直接用。 */
export function orphanShards(states = LAB_SCREEN_IDS.reduce((sum, id) => sum + readLabStates(id).length, 0)) {
  return Array.from({ length: Math.ceil(states / STATES_PER_ORPHAN_SHARD) }, (_, index) => index + 1)
}

const minutes = (ms) => (ms / 60_000).toFixed(1)

/** 各道耗时一行一行列出来；正常结束与超预算共用。 */
export function formatStageTable(stages) {
  return stages.map((stage) => `  · ${stage.name}：${minutes(stage.ms)} 分${stage.running ? '（还在跑）' : ''}`).join('\n')
}

/** 总耗时是否超预算；超了就点名「到点时在跑的那一道」。 */
export function judgeBudget(stages, budgetMs = LAB_BUDGET_MS) {
  const total = stages.reduce((sum, stage) => sum + stage.ms, 0)
  if (total <= budgetMs) return { ok: true, total, message: `设计实验室各道耗时（共 ${minutes(total)} 分，预算 ${minutes(budgetMs)} 分）：\n${formatStageTable(stages)}` }
  // 累计第一次越过预算的那一道，就是「点名」的那一道。
  let used = 0
  let culprit = stages[stages.length - 1]
  for (const stage of stages) {
    used += stage.ms
    if (used > budgetMs) { culprit = stage; break }
  }
  return {
    ok: false,
    total,
    culprit: culprit.name,
    message:
      `❌ 设计实验室超出时间预算：预算 ${minutes(budgetMs)} 分，已用 ${minutes(total)} 分，超在「${culprit.name}」（这一道 ${minutes(culprit.ms)} 分）。\n` +
      `各道耗时：\n${formatStageTable(stages)}\n` +
      '   新加的逐格检查要么分片到矩阵（quality-gate.yml 的 Design Lab 矩阵），要么减少每格的页面加载，不要抬 timeout-minutes。',
  }
}

/**
 * 分道计时 + 运行中的截止计时：到点不等这一道跑完，立刻调 onExceeded。
 * 时钟与定时器可注入，单测不用真等。
 */
export function createStageClock({ budgetMs = LAB_BUDGET_MS, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout, onExceeded } = {}) {
  const startedAt = now()
  const finished = []
  let current = null
  const snapshot = () => [...finished, ...(current ? [{ name: current.name, ms: now() - current.at, running: true }] : [])]
  const timer = setTimer(() => {
    const verdict = judgeBudget(snapshot(), budgetMs)
    onExceeded?.({ ...verdict, ok: false })
  }, budgetMs)
  timer.unref?.()
  const endCurrent = () => {
    if (current) finished.push({ name: current.name, ms: now() - current.at })
    current = null
  }
  return {
    begin(name) { endCurrent(); current = { name, at: now() } },
    end: endCurrent,
    elapsed: () => now() - startedAt,
    report() { return judgeBudget(snapshot(), budgetMs) },
    dispose() { clearTimer(timer) },
  }
}
