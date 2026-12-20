/**
 * 这一轮 Agent 此刻在干什么——**唯一主人**（概念 `agent-lane.turn-activity`）。
 *
 * 面板回复尾的状态行、顶栏头像、「回到最新」上的呼吸点都只读这一份。渲染端不再自己猜
 * （以前三处各猜一份：补一行假「正在想」、思考行自己掐秒表、折叠逻辑按「最后一条是不是用户」判在跑）。
 * 判别联合 + 渲染端 `switch` 穷举：漏一态编译不过；「卡在等你、尾行还说正在想」写不出来，
 * 因为等你本身就是这里的一个取值（设计卡 docs/design/boards/2026-12-20-p0-u1-status-line/design-card.md ★2 ★3）。
 *
 * 只用快照里已有的事实：`operation`（pi 那一轮的运行态）、转录末尾、`pending`（等用户，
 * 不在 pi 快照里，只能当参数进来）、`lastRun`（上一轮怎么结束的，主进程驾驶层记的）。
 */
import type { LaneEntry, LaneSnapshot } from './laneSnapshotTypes.js';

/** 本轮起点（epoch ms，主进程时钟）。整轮算，跨重试不清零。 */
type Live = { readonly startedAt: number };

export type LaneActivity =
  | { readonly kind: 'idle' }
  /** Ask / Spend 卡打开：卡本身就是状态，尾行整行不画。 */
  | { readonly kind: 'awaiting-user' }
  | (Live & { readonly kind: 'thinking' })
  /** 正在调（或正在写参数的）那个工具。名字的人话由渲染层按 `toolName` + `args` 查。 */
  | (Live & { readonly kind: 'tool'; readonly toolName: string; readonly args: unknown })
  /** 工具已返回、模型还没出第一个字。以前这一段界面上是空白。 */
  | (Live & { readonly kind: 'synthesizing' })
  | (Live & { readonly kind: 'streaming' })
  /** 上游失败后的退避。三个数原样带出，倒计时由渲染层每帧自己算，这里不算第二遍。 */
  | (Live & { readonly kind: 'retrying'; readonly attempt: number; readonly maxAttempts: number; readonly nextAttemptAt: number })
  /**
   * 最后一轮是被叫停的。`elapsedMs` 只有这次会话亲眼看着它停下时才有（`lastRun`）；
   * 重开项目后的历史停止没有用时，不编。`continuationEntryId` 只在停下时已经吐出半句话时才有——
   * 没有半句话可接，「继续」就是一颗按下去没有去处的钮。
   */
  | { readonly kind: 'stopped'; readonly elapsedMs?: number; readonly continuationEntryId?: string };

export type LaneActivityKind = LaneActivity['kind'];

function lastMessageEntry(transcript: readonly LaneEntry[]): Extract<LaneEntry, { type: 'message' }> | undefined {
  for (let index = transcript.length - 1; index >= 0; index -= 1) {
    const entry = transcript[index]!;
    if (entry.type === 'message') return entry;
  }
  return undefined;
}

function liveActivity(operation: NonNullable<LaneSnapshot['operation']>, transcript: readonly LaneEntry[]): LaneActivity {
  const startedAt = operation.startedAt ?? 0;
  if (operation.retry) {
    return { kind: 'retrying', startedAt, attempt: operation.retry.attempt,
      maxAttempts: operation.retry.maxAttempts, nextAttemptAt: operation.retry.nextAttemptAt };
  }
  const running = operation.runningTools?.at(-1);
  if (running) return { kind: 'tool', startedAt, toolName: running.toolName, args: running.args };
  const streaming = operation.streamingMessage;
  if (streaming) {
    // 流式消息里**最后一段**就是模型此刻在吐的东西：在写工具参数 = 工具；在出正文 = 回复；
    // 只有推理或还空着 = 想。
    const tail = streaming.content.at(-1);
    if (tail?.type === 'toolCall') return { kind: 'tool', startedAt, toolName: tail.name, args: tail.arguments };
    if (tail?.type === 'text' && tail.text.trim()) return { kind: 'streaming', startedAt };
    return { kind: 'thinking', startedAt };
  }
  // 两次请求之间：上一条落定的是工具结果 = 模型正在读结果，还没开口。
  return lastMessageEntry(transcript)?.message.role === 'toolResult'
    ? { kind: 'synthesizing', startedAt }
    : { kind: 'thinking', startedAt };
}

export function projectLaneActivity(snapshot: LaneSnapshot, awaitingUser: boolean): LaneActivity {
  if (awaitingUser) return { kind: 'awaiting-user' };
  if (snapshot.operation) return liveActivity(snapshot.operation, snapshot.transcript);
  const last = lastMessageEntry(snapshot.transcript);
  const abortedReply = last?.message.role === 'assistant' && last.message.stopReason === 'aborted' ? last : undefined;
  // 停在工具执行中时转录末尾是一条被取消的工具结果，不是 aborted 的助手消息——那一轮照样是叫停的，
  // 认 `lastRun`。重开项目后 `lastRun` 没了，只剩转录上那条 aborted 能认。
  const run = snapshot.lastRun?.status === 'aborted' ? snapshot.lastRun : undefined;
  if (!abortedReply && !run) return { kind: 'idle' };
  const spoke = abortedReply?.message.role === 'assistant'
    && abortedReply.message.content.some((part) => part.type === 'text' && part.text.trim());
  return {
    kind: 'stopped',
    ...(run ? { elapsedMs: Math.max(0, run.endedAt - run.startedAt) } : {}),
    ...(spoke && abortedReply ? { continuationEntryId: abortedReply.id } : {}),
  };
}
