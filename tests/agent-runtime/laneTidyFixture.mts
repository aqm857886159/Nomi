// 只给测试用：在一条现成的对话上真开一份 pi，照它的规矩整理——和创作者点「现在整理」、和聊到线自动整理走的是同一个口。
// 从哪一句切、写进对话文件都是 pi 真做的，量法、时机、要点怎么写都是我们的真代码。假的只有写要点的那个模型。
import type { StreamFn } from '@earendil-works/pi-agent-core'
import { createModels, InMemoryCredentialStore, type FauxProviderHandle } from '@earendil-works/pi-ai'
import type { AgentSession, CompactionResult, SessionBeforeCompactEvent, SettingsManager } from '@earendil-works/pi-coding-agent'
import type { LaneEntry } from '../../electron/shared/agentLane/laneSnapshotTypes.js'
import { summarizeLaneConversation } from '../../electron/agentLane/laneContextBudget.mjs'
import { createLaneContextMeter } from '../../electron/agentLane/laneContextMeter.mjs'
import { openLanePiSession } from '../../electron/agentLane/lanePiSession.mjs'
import { createLaneStreamFn } from '../../electron/agentLane/laneProviderGuard.mjs'
import type { OpenLaneOptions } from '../../electron/agentLane/laneRuntimePort.js'
import type { LaneSession } from '../../electron/agentLane/laneSession.mjs'
import { createLaneTidying } from '../../electron/agentLane/laneTidying.mjs'

export type LaneCompactionEntry = Extract<LaneEntry, { type: 'compaction' }>

interface TidyInput {
  session: LaneSession
  faux: FauxProviderHandle
  options: OpenLaneOptions
}

type TidySettings = ReturnType<SettingsManager['getCompactionSettings']>

const retry = { enabled: false, maxRetries: 0, baseDelayMs: 0 }

async function openTidyPi(
  { session, faux, options }: TidyInput,
  tidy: (streamFn: StreamFn) => { settings: () => TidySettings; summarize: (event: SessionBeforeCompactEvent) => Promise<CompactionResult> },
) {
  const requests: string[] = []
  const models = createModels()
  models.setProvider({
    ...faux.provider,
    streamSimple: (model, context, streamOptions) => {
      requests.push(JSON.stringify(context.messages))
      return faux.provider.streamSimple(model, context, streamOptions)
    },
  })
  const streamFn = createLaneStreamFn(models, options, { rewritePayload: false })
  const { settings, summarize } = tidy(streamFn)
  let failure: unknown
  const pi: AgentSession = await openLanePiSession({
    manager: session.manager, provider: faux.provider, credentials: new InMemoryCredentialStore(), model: faux.getModel(), tools: [],
    thinkingLevel: 'off', systemPrompt: 'sys', compaction: settings, retry, send: streamFn,
    beforeTool: async () => undefined,
    composeRequest: async () => { throw new Error('tidying must not start an answer') },
    summarize,
    onSummaryFailed: (error) => { failure = error },
    onListenerError: ({ event, error }) => { throw new Error(`${event}: ${error}`) },
  })
  return {
    requests,
    dispose: () => pi.dispose(),
    compact: async (asked?: string): Promise<LaneCompactionEntry> => {
      await pi.compact(asked).catch((error: unknown) => { throw failure ?? error })
      return session.branchEntries().filter((entry): entry is LaneCompactionEntry => entry.type === 'compaction').at(-1)!
    },
  }
}

/** 创作者点了「现在整理」。`asked` 是他说的「要记住什么」。 */
export async function tidySession(
  input: TidyInput & { settings: TidySettings; asked?: string },
): Promise<{ entry: LaneCompactionEntry; requests: string[] }> {
  const { session, faux, options, settings, asked } = input
  const pi = await openTidyPi(input, (streamFn) => ({
    settings: () => settings,
    summarize: (event) => summarizeLaneConversation({ session, model: faux.getModel(), streamFn, options, retry, event }),
  }))
  try {
    return { entry: await pi.compact(asked), requests: pi.requests }
  } finally {
    pi.dispose()
  }
}

/** 一直聊下去：对话文件每多一条就问一声 `next()`，到线了它就真整理一次，没到就什么都不做。 */
export async function openTidyingTalk(input: TidyInput) {
  const { session, faux, options } = input
  const meter = createLaneContextMeter({
    session, config: () => options.model, model: () => faux.getModel(), tidyAt: options.tidyAt ?? (() => 80), isContextOverflow: () => false,
  })
  let tidying!: ReturnType<typeof createLaneTidying>
  const pi = await openTidyPi(input, (streamFn) => (tidying = createLaneTidying({
    laneName: 'main', session, options, model: faux.getModel(), meter, streamFn, retry, tools: () => [], stopped: () => false, failed: () => false, publish: () => undefined,
  })))
  return {
    requests: pi.requests,
    next: async (): Promise<LaneCompactionEntry | undefined> => {
      await tidying.afterMessage()
      return tidying.settings().reserveTokens ? pi.compact() : undefined
    },
    dispose: () => {
      tidying.dispose()
      pi.dispose()
    },
  }
}
