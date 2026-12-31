import type { LaneConversationRef, LaneDraftInput, LaneQueueKind, LaneQueuedMessage } from './laneContracts'
import type { LaneRestoredDesktopInput } from './laneDesktopContracts'

/**
 * 还没发出去的话：输入框里正写着的、「未发送」列表里收着的、回复进行中排着队的。
 * 一个项目一份，只有主进程写盘（`<project>/.nomi/agent-unsent.json`）。
 */
export type LaneUnsentDraft = Readonly<{ id?: string; conversation?: LaneConversationRef }> & Readonly<Record<string, unknown>>

/** 界面交给主进程的那一份：它手里此刻的输入框和「未发送」列表，整份覆盖。 */
export type LaneUnsentClient = Readonly<{ composer: Readonly<Record<string, unknown>> | null; drafts: readonly LaneUnsentDraft[] }>

export type LaneUnsentQueued = LaneDraftInput & Readonly<{ entryId: string; kind: LaneQueueKind; conversation: LaneConversationRef }>

/** 打开项目时读出来的。`returned` = 上次还排着、没说出去的话：只摆出来，绝不回灌给 pi。 */
export type LaneUnsentLoad = LaneUnsentClient & Readonly<{ here: LaneConversationRef; returned: readonly LaneUnsentQueued[] }>

export type LaneUnsentOpen = LaneUnsentClient & Readonly<{
  /** 打开时停在的那条对话。 */
  here: LaneConversationRef
  returned: readonly Readonly<{ conversation: LaneConversationRef; input: LaneRestoredDesktopInput }>[]
}>

export type LaneQueueListener = (conversation: LaneConversationRef, entries: readonly LaneQueuedMessage[]) => void
