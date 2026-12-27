// `check_job` 带 `untilDone` 时的那一等：Agent 拍完一批镜头接着要剪，得先等它们出完。
//
// 等在预检期（`toolLifecycle.approved`），和等人点付费卡同一个地方：出一批片子要几分钟，工具执行有时限，预检期没有。
// 等的人什么都不拥有：
//   · 他按停（signal）= 不等了，已经发出去的照出照落，这里一个任务都不取消；
//   · 他打了字 = 马上放手，让 Agent 先答他；
//   · 有一条没出来不卡住别的：只看「还有没有在跑的」，哪条好了、哪条没好在读到的结果里。
// 自己不设时限：供应商一直不回，是任务自己的账本改判「没出来」，不是等的人猜。
import { setTimeout as delay } from 'node:timers/promises'
import { desktopT } from '../desktopStrings'
import type { RuntimeToolDecision } from '../shared/agentCapabilities/transportContracts'
import { isExportJobTerminalStatus, type ExportJobStatus } from '../shared/contracts/exportTypes'
import type { HandedOverBatchProgress } from '../shared/productionGenerationPresentation'

const LOOK_EVERY_MS = 2_000

type JobRead = Readonly<{ batchProgress?: HandedOverBatchProgress; status?: ExportJobStatus }>

export function jobStillRunning(result: unknown): boolean {
  if (!result || typeof result !== 'object') return false
  const read = result as JobRead
  if (read.batchProgress) return read.batchProgress.inFlightShots.length > 0
  return read.status !== undefined && !isExportJobTerminalStatus(read.status)
}

/** 「在等 8 个出完，好了 3 个」：只数开始等的那一刻还在跑的，早就出好的不算进来。导出只有一条，没有几个可数。 */
function waitingNote(first: unknown, now: unknown): string | undefined {
  const [waitedFor, ready] = [(first as JobRead).batchProgress?.inFlightShots, (now as JobRead).batchProgress?.completedShots]
  if (!waitedFor || !ready) return undefined
  const readyIds = new Set(ready.map(({ shotId }) => shotId))
  return desktopT('agent.waitingForShots', { total: waitedFor.length, ready: waitedFor.filter(({ shotId }) => readyIds.has(shotId)).length })
}

/** 隔一会儿看一眼，直到没有在跑的，或者他打了字。交回去的就是最后看到的那一次读。 */
export async function waitForJob(input: Readonly<{
  look(): Promise<RuntimeToolDecision>
  userWrote(): boolean
  onProgress(note: string): void
  signal: AbortSignal
  lookEveryMs?: number
}>): Promise<RuntimeToolDecision> {
  const first = await input.look()
  let seen = first
  while (first.ok && seen.ok && jobStillRunning(seen.result)) {
    const note = waitingNote(first.result, seen.result)
    if (note) input.onProgress(note)
    if (input.userWrote()) return { ...seen, result: { ...(seen.result as Record<string, unknown>), waitEnded: 'user_wrote' } }
    await delay(input.lookEveryMs ?? LOOK_EVERY_MS, undefined, { signal: input.signal })
    seen = await input.look()
  }
  return seen
}
