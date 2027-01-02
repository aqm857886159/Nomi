// `take_apart_video` 的执行那一半：叫渲染端起一次拆解，陪着等，到点把「读到第几镜」交回去。
//
// 分两段等，因为两段等的不是一回事：
//   · 找切点 + 看报价（`preparing`）在准备期等，没有时限——报价卡等的是人，和付费卡同一个道理；
//   · 读画面（`reading`）在执行期等，一次最多陪 `READING_SLICE_MS`，到点回「读到 12/40 镜」让它再叫一次。
//     一条 60 镜的片子要读几分钟，一口气等到底，他中途说的话就递不进来。
import { laneNextAction } from '../shared/agentLane/laneToolNextAction'
import { requestRenderer } from '../capabilityCore/rendererBridge'
import { desktopT } from '../desktopStrings'
import { specsForCapability } from '../shared/agentCapabilities/modelFacingToolRegistry'
import {
  TAKE_APART_VIDEO_CAPABILITY, TAKE_APART_VIDEO_OP, takeApartVideoInputSchema, takeApartVideoStateSchema,
  type TakeApartAction, type TakeApartVideoState,
} from '../shared/agentCapabilities/takeApartVideo'
import { LaneDomainFailure, bindLaneTool, type LaneToolDescriptor } from './laneRuntimePort'

const READING_SLICE_MS = 45_000
const LOOK_EVERY_MS = 1_000

export type LaneTakeApart = Readonly<{
  tools: LaneToolDescriptor[]
  /** 起拆，等到切点找好、报价点过头（或不用报价）为止。 */
  prepare(toolCallId: string, args: unknown, signal: AbortSignal): Promise<void>
  settled(toolCallId: string): void
}>

export function createTakeApartLaneTools(projectId: string, options: Readonly<{
  request?: typeof requestRenderer
  readingSliceMs?: number
  lookEveryMs?: number
}> = {}): LaneTakeApart {
  const request = options.request ?? requestRenderer
  const readingSliceMs = options.readingSliceMs ?? READING_SLICE_MS
  const lookEveryMs = options.lookEveryMs ?? LOOK_EVERY_MS
  const started = new Set<string>()

  const ask = async (action: TakeApartAction, nodeId: string): Promise<TakeApartVideoState> =>
    takeApartVideoStateSchema.parse(await request(TAKE_APART_VIDEO_OP, { projectId, nodeId, action }, 30_000))

  /** 隔一会儿看一眼，直到 `done`，或到点。他按了停就把拆解一起停掉：读过的镜都存着，下次接着读。 */
  async function follow(nodeId: string, first: TakeApartVideoState, signal: AbortSignal, done: (state: TakeApartVideoState) => boolean, seen?: (state: TakeApartVideoState) => void): Promise<TakeApartVideoState> {
    let state = first
    while (!done(state)) {
      seen?.(state)
      if (signal.aborted) {
        void ask('stop', nodeId).catch(() => undefined)
        throw signal.reason
      }
      await new Promise(resolve => setTimeout(resolve, lookEveryMs))
      state = await ask('look', nodeId)
    }
    return state
  }

  const over = (state: TakeApartVideoState) => state.status !== 'running'
  /** 切点找完、报价他也点过头（或者不用问）了。 */
  const readingShots = (state: TakeApartVideoState) => over(state) || Boolean(state.phase)

  return {
    prepare: async (toolCallId, args, signal) => {
      const { nodeId } = takeApartVideoInputSchema.parse(args)
      started.add(toolCallId)
      await follow(nodeId, await ask('start', nodeId), signal, readingShots)
    },
    settled: (toolCallId) => { started.delete(toolCallId) },
    tools: specsForCapability(TAKE_APART_VIDEO_CAPABILITY.id).map(spec => bindLaneTool(spec, async (args, context) => {
      const { nodeId } = takeApartVideoInputSchema.parse(args)
      const until = Date.now() + readingSliceMs
      const state = await follow(nodeId, await ask(started.has(context.toolCallId) ? 'look' : 'start', nodeId), context.signal,
        (now) => over(now) || Date.now() >= until,
        (now) => {
          context.ifStopped?.(stoppedSentence(now))
          if (now.detail) context.onProgress?.(now.detail)
        })
      return outcomeOf(state)
    })),
  }
}

/** 他在这会儿叫停或关了软件，那一步留给他看的话：读到哪、怎么接着来。 */
function stoppedSentence({ nextShot }: TakeApartVideoState): string {
  return nextShot ? desktopT('agent.takeApartStoppedAt', { shot: nextShot }) : desktopT('agent.takeApartStopped')
}

function outcomeOf(state: TakeApartVideoState) {
  const table = `shot table node ${state.tableNodeId}`
  switch (state.status) {
    case 'ready':
      return { ok: true as const, details: state,
        nextAction: laneNextAction({ outcome: 'done', undo: { by: 'none' }, userSees: 'The shot table on the canvas is filled in.' }),
        text: `The film is taken apart: ${state.shots} shots in ${table}.${state.unreadShots ? ` ${state.unreadShots} of them could not be read; their rows say why.` : ''} Read the table with look_at_canvas before you write anything from it. The film is only for study: never put it or its frames in a shot's references.` }
    case 'running':
      return { ok: true as const, details: state,
        nextAction: laneNextAction({ kind: 'job_running', outcome: 'started', userSees: 'The shot table on the canvas is filling in as shots are read.' }),
        text: `Still reading the film into ${table}${state.detail ? ` (${state.detail})` : ''}. Nothing went wrong. Call take_apart_video again with the same nodeId to keep waiting; do not write shots from it yet.` }
    case 'idle':
    case 'cancelled':
    case 'interrupted':
      throw new LaneDomainFailure({ code: 'tool_execution_failed',
        message: `Taking the film apart was stopped before it finished (${table}). The shots already read are kept.`,
        nextAction: 'Do not start it again on your own. Tell the user it stopped, and carry on when he asks: only the shots not read yet are read and charged then.' })
    case 'failed':
      throw new LaneDomainFailure({ code: 'tool_execution_failed',
        message: `The film could not be taken apart: ${state.detail || 'Nomi gave no reason'}`,
        nextAction: 'Tell the user this reason in one plain sentence. Try again only after what it names has changed.' })
  }
}
