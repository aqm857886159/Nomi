// 这条对话替 Agent 记着的两件事：它看到的时间轴是哪一版、它动过哪几处还没撤。模型因此不用抄版本号，也不用抄撤销编号。
// 只在内存里：重开项目就是一条什么都没看过、没改过的对话。
import { isShotWrite } from '../shared/agentCapabilities/isShotWrite'
import { parseChangeId } from '../shared/agentCapabilities/changeId'
import type { RuntimeToolDecision } from '../shared/agentCapabilities/transportContracts'
import { projectTimelineReadResult, TIMELINE_READ_ALIASES } from '../shared/agentCapabilities/timelineRead'
import { TIMELINE_WRITE_ALIASES, type TimelineWriteInput } from '../shared/agentCapabilities/timelineWrite'
import { LaneDomainFailure, type LaneToolDescriptor } from './laneRuntimePort'

/** 一处还没撤的改动。没有 changeId 的是 undo 撤不了的：记着它，免得越过它去撤更早的。revision = 时间轴这一步做完是哪一版。 */
type Change = Readonly<{ tool: string; changeId?: string; turnId?: string; revision?: string }>

export function createLaneEditMemory() {
  let changes: Change[] = []
  let seen: string | undefined
  let turnId: string | undefined
  const forget = (changeId: string) => { changes = changes.filter((change) => change.changeId !== changeId) }

  function record(tool: string, details: unknown): void {
    const { operation, revision, baseRevision, changeId, previousCut, unchanged } = (details ?? {}) as Partial<Record<string, unknown>>
    const id = typeof changeId === 'string' && unchanged !== true ? changeId : undefined
    const kind = id && parseChangeId(id)?.kind
    const version = typeof revision === 'string' ? revision : undefined
    if (operation === TIMELINE_READ_ALIASES.read || operation === TIMELINE_READ_ALIASES.inspectRange) seen = version
    else if (operation === TIMELINE_WRITE_ALIASES.undo) {
      if (id) forget(id)
      if (kind !== 'canvas') seen = version
      // 回到留过的一版：换掉的那一版就是最近那处，不点名再撤一次就回到退之前。
      if (typeof previousCut === 'string') changes.push({ tool, changeId: previousCut })
    } else if (operation === TIMELINE_WRITE_ALIASES.applyPlan) {
      seen = version
      // 同一轮里接着改的，历史里并成一步：后来的编号顶掉前面的，留着前面的下一次撤就报编号无效。
      if (id) changes = [...changes.filter((change) => change.changeId !== id && !(turnId && change.turnId === turnId && change.revision === baseRevision)), { tool, changeId: id, turnId, revision: version }]
    } else if (id && kind) { forget(id); changes.push({ tool, changeId: id }) }
    else if (tool === 'write_script' || isShotWrite(tool)) changes.push({ tool })
  }

  return {
    /** Agent 看到的是哪一版；这条对话还没看过就没有。 */
    seen: () => seen,
    /** 接下来这一笔时间轴改动属于哪一轮。工具一个接一个跑，不会串。 */
    startTurn(id: string | undefined) { turnId = id },
    /** 把刚读到的时间轴写成给它看的那一段，同时记成看过。只在这里一起做：不给内容，就没有办法算看过。 */
    show(read: unknown): string {
      const now = projectTimelineReadResult(read, TIMELINE_READ_ALIASES.read)
      record(TIMELINE_READ_ALIASES.read, now)
      return JSON.stringify(now)
    },
    /** 那一步早就没了，别再指着它。 */
    refused({ code }: Extract<RuntimeToolDecision, { ok: false }>, write: TimelineWriteInput) {
      if (code === 'undo_token_invalid' && write.operation === TIMELINE_WRITE_ALIASES.undo) forget(write.changeId)
    },
    /** 没点名时撤哪一处。最近那处撤不了就照实说，不越过它去撤更早的。 */
    lastChange(): string {
      const last = changes.at(-1)
      if (last?.changeId) return last.changeId
      const earlier = changes.filter(({ changeId }) => changeId).at(-1)
      throw new LaneDomainFailure({ code: 'undo_token_invalid', ...(last
        ? { message: `Nothing was changed. Your last change was ${last.tool}, and undo does not take that back.`,
          nextAction: `Tell the user so.${earlier ? ` Only if they mean the ${earlier.tool} change before it, call undo with changeId ${earlier.changeId}.` : ''}` }
        : { message: 'There is no change of yours left to undo in this conversation.',
          nextAction: 'Do not call undo again. Tell the user that Cmd+Z / Ctrl+Z takes back earlier steps.' }) })
    },
    /** 画布和时间轴的结果都从这里过一次，记在这一处。 */
    watch: (tool: LaneToolDescriptor): LaneToolDescriptor => ({ ...tool, async execute(args, context) {
      const outcome = await tool.execute(args, context)
      if (outcome.ok) record(tool.name, outcome.details)
      return outcome
    } }),
  }
}
export type LaneEditMemory = ReturnType<typeof createLaneEditMemory>
