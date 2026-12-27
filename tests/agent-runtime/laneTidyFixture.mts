// 只给测试用：在一条现成的对话上真开一份 pi，照它的规矩整理一次——和创作者点「整理」走的是同一个口。
// 从哪一句切、写进对话文件都是 pi 真做的，`summarizeLaneConversation` 是我们的真代码。假的只有写摘要的那个模型。
import { createModels, InMemoryCredentialStore, type FauxProviderHandle } from '@earendil-works/pi-ai'
import { shouldCompact, type CompactionSettings } from '@earendil-works/pi-coding-agent'
import type { LaneEntry } from '../../electron/shared/agentLane/laneSnapshotTypes.js'
import { summarizeLaneConversation } from '../../electron/agentLane/laneContextBudget.mjs'
import { openLanePiSession } from '../../electron/agentLane/lanePiSession.mjs'
import { createLaneStreamFn } from '../../electron/agentLane/laneProviderGuard.mjs'
import type { OpenLaneOptions } from '../../electron/agentLane/laneRuntimePort.js'
import type { LaneSession } from '../../electron/agentLane/laneSession.mjs'

export type LaneCompactionEntry = Extract<LaneEntry, { type: 'compaction' }>

interface TidyInput {
  session: LaneSession
  faux: FauxProviderHandle
  options: OpenLaneOptions
  settings: CompactionSettings
  /** 创作者说的「要记住什么」。 */
  asked?: string
}

interface Tidied { entry: LaneCompactionEntry; requests: string[] }

/** 创作者点了「整理」。 */
export const tidySession = async (input: TidyInput): Promise<Tidied> => (await tidy(input, false))!

/** 每一步之后都问一句「该整理了吗」：量多大、到没到线都用 pi 自己的数，没到就不动。 */
export const tidySessionWhenFull = (input: TidyInput): Promise<Tidied | undefined> => tidy(input, true)

async function tidy({ session, faux, options, settings, asked }: TidyInput, onlyWhenFull: boolean): Promise<Tidied | undefined> {
  const requests: string[] = []
  const models = createModels()
  models.setProvider({
    ...faux.provider,
    streamSimple: (model, context, streamOptions) => {
      requests.push(JSON.stringify(context.messages))
      return faux.provider.streamSimple(model, context, streamOptions)
    },
  })
  const model = faux.getModel()
  const retry = { enabled: false, maxRetries: 0, baseDelayMs: 0 }
  const streamFn = createLaneStreamFn(models, options, { rewritePayload: false })
  let failure: unknown
  const pi = await openLanePiSession({
    manager: session.manager, provider: faux.provider, credentials: new InMemoryCredentialStore(), model, tools: [],
    thinkingLevel: 'off', systemPrompt: 'sys', compaction: settings, retry, send: streamFn,
    beforeTool: async () => undefined,
    composeRequest: async () => { throw new Error('tidying must not start an answer') },
    summarize: (event) => summarizeLaneConversation({ session, model, streamFn, options, retry, event }),
    onSummaryFailed: (error) => { failure = error },
    onListenerError: ({ event, error }) => { throw new Error(`${event}: ${error}`) },
  })
  try {
    if (onlyWhenFull && !shouldCompact(pi.getContextUsage()?.tokens ?? 0, model.contextWindow, settings as Required<CompactionSettings>)) return undefined
    await pi.compact(asked)
  } catch (error) {
    throw failure ?? error
  } finally {
    pi.dispose()
  }
  return { entry: session.branchEntries().filter((entry): entry is LaneCompactionEntry => entry.type === 'compaction').at(-1)!, requests }
}
