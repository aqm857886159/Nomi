// 对话记着实际看过和写成的格子，以及尚未撤回的操作。工具和模型都不用持有版本参数。
// 只在内存里：重开项目就是一条什么都没看过、没改过的对话。
import { createSeenWriteMemory, key, stamp, seenFirstText, type EditReader, type OwnWrites, type Observation, type Scope } from '../shared/agentCapabilities/seenWrite'
import { draftChangeIdOf, writtenDraftFields } from '../shared/agentLane/draftCanvasLanding'
import { isShotWrite } from '../shared/agentCapabilities/isShotWrite'
import { parseChangeId } from '../shared/agentCapabilities/changeId'
import type { RuntimeToolDecision } from '../shared/agentCapabilities/transportContracts'
import { timelineObservation, projectTimelineReadResult, TIMELINE_READ_ALIASES } from '../shared/agentCapabilities/timelineRead'
import { TIMELINE_WRITE_ALIASES, type TimelineWriteInput } from '../shared/agentCapabilities/timelineWrite'
import { LaneDomainFailure, type LaneToolDescriptor } from './laneRuntimePort'

/** 一处还没撤的改动。没有 changeId 的是 undo 撤不了的：记着它，免得越过它去撤更早的。revision = 时间轴这一步做完是哪一版。 */
type Change = Readonly<{ tool: string; changeId?: string; turnId?: string; revision?: string }>

export function createLaneEditMemory(binding?: Pick<Scope, 'immutableProjectUuid' | 'projectGeneration'>) {
  let session: string | undefined
  const create = () => createSeenWriteMemory({ immutableProjectUuid: binding?.immutableProjectUuid ?? 'local',
    projectGeneration: binding?.projectGeneration ?? 0, sessionId: session ?? 'direct' })
  let ledger = create()
  const pending = new Map<string, Observation & { expected: string }>()
  // pi copies its request. Keep only the previous projection's call and text fingerprints.
  type Source = { token: symbol; fingerprint: string | null }
  let sources = new Map<string, Source>()
  const writtenCalls = new Map<string, symbol>()
  let executing: string | undefined
  let changes: Change[] = []
  let seen: string | undefined
  let turnId: string | undefined
  const forget = (changeId: string) => { changes = changes.filter((change) => change.changeId !== changeId) }

  function delivered(observation: Observation, thread = session, source?: symbol) {
    if (thread !== session) return
    ledger.delivered(observation.fields, source)
    if (observation.revision) seen = observation.revision
  }
  function offer(id: string, expected: string, observation: Observation) {
    // Direct consumers receive the returned result itself. A running conversation uses
    // the actual provider projection. Sibling calls have yet to read that reply.
    if (session === undefined) delivered(observation)
    else pending.set(id, { ...observation, expected })
  }
  function written({ origin, writes: fields }: OwnWrites) {
    if (origin !== ledger.origin || !fields.length) return
    const changed = new Set(fields.map(key))
    for (const item of pending.values()) item.fields = item.fields.filter(cell => !changed.has(key(cell)))
    if (session !== undefined && executing) {
      const source = writtenCalls.get(executing) ?? Symbol()
      writtenCalls.set(executing, source)
      ledger.delivered(fields, source)
    } else ledger.delivered(fields)
  }
  function record(tool: string, details: unknown): void {
    const { operation, revision, baseRevision, changeId, previousCut, unchanged } = (details ?? {}) as Partial<Record<string, unknown>>
    const id = typeof changeId === 'string' && unchanged !== true
      ? changeId
      : isShotWrite(tool) ? draftChangeIdOf(details) : undefined
    const kind = id && parseChangeId(id)?.kind
    const version = typeof revision === 'string' ? revision : undefined
    const touchesTimeline = kind !== 'canvas' && kind !== 'storyboard'
    if ((kind && touchesTimeline) || operation === TIMELINE_WRITE_ALIASES.applyPlan) {
      for (const item of pending.values()) delete item.revision
    }
    if (operation === TIMELINE_WRITE_ALIASES.undo) {
      if (id) forget(id)
      if (touchesTimeline) seen = version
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
    modelInput(id: string, messages: readonly { role: string; toolCallId?: string; content?: unknown; timestamp?: number }[]) {
      if (session !== id) {
        session = id
        sources.clear()
        ledger = create()
        pending.clear()
        writtenCalls.clear()
        executing = undefined
        changes = []
        seen = undefined
        turnId = undefined
      }
      const visible = new Map<string, Source>()
      const batch = writtenCalls.size ? messages.filter(message => message.role === 'assistant').at(-1) : undefined
      for (const message of messages) {
        const content = Array.isArray(message.content) ? message.content : []
        if (message.role === 'assistant') {
          for (const part of content) {
            if (part?.type !== 'toolCall') continue
            const id = 'write:' + part.id
            const previous = sources.get(id)
            const receipt = message === batch ? writtenCalls.get(part.id) : undefined
            if (!previous && !receipt) continue
            const fingerprint = stamp([message.timestamp, part.name, part.arguments])
            if (receipt) visible.set(id, { token: receipt, fingerprint })
            else if (previous?.fingerprint === fingerprint) visible.set(id, previous)
          }
        }
        if (message.role !== 'toolResult' || !message.toolCallId) continue
        const id = 'read:' + message.toolCallId
        const previous = sources.get(id)
        const item = pending.get(message.toolCallId)
        if (!item && !previous) continue
        const texts = content.flatMap(part => part?.type === 'text' && typeof part.text === 'string' ? [part.text as string] : [])
        const fingerprint = stamp([message.timestamp, texts])
        if (item && texts.some(text => text.includes(item.expected))) {
          const token = Symbol()
          visible.set(id, { token, fingerprint })
          delivered(item, session, token)
        } else if (!item && previous?.fingerprint === fingerprint) visible.set(id, previous)
      }
      sources = visible
      ledger.retain(new Set(Array.from(visible.values(), source => source.token)))
      pending.clear()
      writtenCalls.clear()
    },
    reader(callId: string): EditReader {
      const history = ledger
      return { origin: history.origin, capture: history.capture,
        show: ({ now, fields }) => { if (history === ledger) offer(callId, now, { fields }) } }
    },
    written,
    delivered,
    forInput({ fields }: Observation, thread: string) {
      if (thread === session) return ledger.forInput(fields)
    },
    /** Agent 看到的是哪一版；这条对话还没看过就没有。 */
    seen: () => seen,
    /** 接下来这一笔时间轴改动属于哪一轮。工具一个接一个跑，不会串。 */
    startTurn(id: string | undefined) { turnId = id },
    show(read: unknown, callId: string): string {
      const now = projectTimelineReadResult(read, TIMELINE_READ_ALIASES.read)
      const text = JSON.stringify(now)
      offer(callId, text, timelineObservation(now))
      return text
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
      const current = ledger
      // The host executes one tool at a time. Its result may arrive after the conversation changes.
      executing = context.toolCallId
      try {
        const outcome = await tool.execute(args, context)
        if (outcome.ok && !context.signal.aborted && current === ledger && !seenFirstText(outcome.details)) {
          if (isShotWrite(tool.name)) written({ origin: current.origin, writes: writtenDraftFields(outcome.details) })
          record(tool.name, outcome.details)
          if (outcome.observed) offer(context.toolCallId, outcome.text, outcome.observed)
        }
        return outcome
      } finally { if (current === ledger) executing = undefined }
    } }),
  }
}
export type LaneEditMemory = ReturnType<typeof createLaneEditMemory>
