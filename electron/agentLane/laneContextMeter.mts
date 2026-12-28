// Agent lane · 这段对话现在占了多少、到没到该整理的线。圈上的数、什么时候整理、先清哪些旧读数，全问这一处。
//
// 准的数只有供应商回完话那一刻报的那一个。两次之间（刚读完一份剧本、刚整理完）只能按字数接着估；
// 不用 pi 的「4 个字母一个 token」：中文一个字就是一个多 token，它会少算到四分之一，一回合读几份中文剧本就撑爆了。
import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type { AssistantMessage, Model, Api } from '@earendil-works/pi-ai';
import type { ProjectedSessionEntry } from '@earendil-works/pi-coding-agent';
import type { LaneContextUsage, LaneMetric, LaneTidyAt } from '../shared/agentLane/laneContracts.js';
import type { NomiModelConfig } from '../shared/agentLane/laneModelConfig.js';
import { usageReported } from '../shared/agentLane/laneProjection.js';
import { isLaneFilmStateMessage } from '../shared/agentLane/laneInputMessage.js';
import type { LaneSession } from './laneSession.mjs';

/**
 * 每个字算多少 token：13 段真对话（gemini-4-neon，中英混着，2026-12-26）逐条和供应商报的数比，
 * 平均差 5.3%、最大 12.8%，都是少算。少掉的那点由 `calibrate` 按这段对话自己的比例补回来。
 */
const WIDE_CHARACTER = /[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/g;
const TOKENS_PER_WIDE_CHARACTER = 1.2;
const OTHER_CHARACTERS_PER_TOKEN = 2.6;
const TOKENS_PER_PICTURE = 1_200;

/** 自动整理时，再大的窗口也只当 40 万：和 Claude Code 同一档，再往上又慢又贵，还更容易忘。 */
const TIDY_CAPACITY = 400_000;
/** 整理以后，最近的话原样留多少。 */
const KEEP_RECENT = 20_000;
/** 整理的请求里，每份工具结果 pi 只带前 2,000 个字符。 */
const SUMMARY_TOOL_RESULT_CHARACTERS = 2_000;
/** 整理的请求里固定带的那段要求。 */
const SUMMARY_INSTRUCTIONS = 1_500;
const SUMMARY_OUTPUT = 5_000;

export function estimateTextTokens(text: string): number {
  const wide = text.match(WIDE_CHARACTER)?.length ?? 0;
  return wide * TOKENS_PER_WIDE_CHARACTER + (text.length - wide) / OTHER_CHARACTERS_PER_TOKEN;
}

/** 写进对话文件的消息不会再变，量过一次就记着：长对话一回合要量几十次。 */
const weighed = new WeakMap<AgentMessage, number>();

/** 一条消息发出去大约多少 token。 */
export function estimateMessageTokens(message: AgentMessage): number {
  const known = weighed.get(message);
  if (known !== undefined) return known;
  const tokens = weigh(message);
  weighed.set(message, tokens);
  return tokens;
}

/** 想的过程不算：多数供应商不要求带回去，算进去反而离真数更远。 */
function weigh(message: AgentMessage, textLimit = Infinity): number {
  if (message.role === 'compactionSummary' || message.role === 'branchSummary') return estimateTextTokens(message.summary);
  if (!('content' in message) || message.role === 'system') return 0;
  if (typeof message.content === 'string') return estimateTextTokens(message.content.slice(0, textLimit));
  return (message.content as readonly { type: string; text?: string }[]).reduce((sum, part) => {
    if (part.type === 'text') return sum + estimateTextTokens((part.text ?? '').slice(0, textLimit));
    if (part.type === 'image') return sum + TOKENS_PER_PICTURE;
    if (part.type !== 'toolCall') return sum;
    const call = part as unknown as { name: string; arguments: unknown };
    return sum + estimateTextTokens(call.name + JSON.stringify(call.arguments));
  }, 0);
}

const isSummary = ({ role }: AgentMessage) => role === 'compactionSummary';
const isFilm = (message: AgentMessage) => message.role === 'toolResult' || isLaneFilmStateMessage(message);

export interface LaneContextRow {
  readonly id: string;
  readonly messages: readonly AgentMessage[];
  /** 已按这段对话自己的比例换算过。 */
  readonly tokens: number;
}

export interface LaneContextReading {
  /** 聊过至少一轮。没聊过时没有数可上屏。 */
  readonly talked: boolean;
  /** `total` 是按字数估的：供应商从来不报用量，或上次报数以后整理过。 */
  readonly estimated: boolean;
  /** 发给模型的那份对话，最前面一条可能是要点。 */
  readonly rows: readonly LaneContextRow[];
  /** 系统提示、工具说明这些每次都带的。 */
  readonly head: number;
  readonly total: number;
  /** 这段对话里，按字数估的数要乘上这个才是真数。 */
  readonly scale: number;
}

export interface LaneContextLimits {
  readonly tidyAt: LaneTidyAt;
  /** 100% 指什么：自动时是「再多就该整理」的上限，不自动时是模型真能装下的量。 */
  readonly capacity: number;
  /** 过了这条线就整理（不自动时只清旧读数）。 */
  readonly line: number;
  /** 整理以后，最近的话原样留多少。 */
  readonly keep: number;
  /** 剩下不到这么多就答不出一句完整的话了。 */
  readonly answerRoom: number;
}

export function laneContextLimits(window: number, choice: LaneTidyAt): LaneContextLimits {
  const capacity = choice === 'off' ? window : Math.min(window, TIDY_CAPACITY);
  const answerRoom = Math.min(8_192, Math.floor(window / 5));
  const line = Math.min(Math.floor(capacity * (choice === 'off' ? 90 : choice) / 100), capacity - answerRoom);
  // 每次都带的那些约 3 万、要点约 1 万：窗口小就少留，否则整理完马上又到线。
  return { tidyAt: choice, capacity, line, answerRoom, keep: line >= 100_000 ? KEEP_RECENT : Math.floor(line / 8) };
}

/** 最近 `keep` 个 token 从哪一行开始（`reach`），以及从那里往后第一处能切开的地方（`cut`，工具结果不能和它的调用拆开）。 */
export function recentTail(rows: readonly LaneContextRow[], keep: number): { reach: number; cut: number } {
  const start = rows[0]?.messages.some(isSummary) ? 1 : 0;
  const canCut = (index: number) => rows[index]!.messages.some((message) => message.role !== 'toolResult' && message.role !== 'system');
  let sum = 0;
  for (let reach = rows.length - 1; reach >= start; reach -= 1) {
    sum += rows[reach]!.tokens;
    if (sum < keep) continue;
    for (let cut = reach; cut < rows.length; cut += 1) if (canCut(cut)) return { reach, cut };
    for (let cut = reach; cut > start; cut -= 1) if (canCut(cut)) return { reach, cut };
    break;
  }
  return { reach: start, cut: start };
}

/** 要是现在整理，能收起来的有多少（上一份要点不算：它还在）。 */
export const foldable = (rows: readonly LaneContextRow[], cut: number): readonly LaneContextRow[] =>
  rows.slice(0, cut).filter(({ messages }) => messages.some((message) => !isSummary(message) && message.role !== 'system'));

const promptOf = ({ usage }: AssistantMessage) => usage.input + usage.cacheRead + usage.cacheWrite;
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

export function createLaneContextMeter(input: {
  session: LaneSession;
  config: () => NomiModelConfig | undefined;
  /** pi 手里的那份模型：没写窗口时它有一个兜底数，够拿来决定何时整理，不够格上屏。 */
  model: () => Pick<Model<Api>, 'contextWindow'> | undefined;
  tidyAt: () => LaneTidyAt;
  isContextOverflow: (message: AssistantMessage) => boolean;
}) {
  const { session } = input;

  /** 停在某一条时，发给模型的那份对话按字数估是多少。前面的条目不会再变，记住就行。 */
  const guessedAt = new Map<string, number>();
  const guess = (entries: readonly ProjectedSessionEntry[]) =>
    entries.reduce((sum, { messages }) => sum + messages.reduce((part, message) => part + estimateMessageTokens(message), 0), 0);
  const guessAt = (id: string, parentId: string | null): number => {
    const known = guessedAt.get(id);
    if (known !== undefined) return known;
    const value = guess(session.projection(parentId).entries);
    guessedAt.set(id, value);
    return value;
  };

  /**
   * 拿供应商报过的数校一次：第一次报的数减去那时的对话，就是每次都带的那些；最近一次报的数再定出「这段对话一个字到底算多少」。
   * 比例只在 0.8–1.4 之间动，超出的算进每次都带的那些（换过工具、换过技能）。
   */
  function calibrate(): { head: number; scale: number; lastReplyId?: string } {
    const replies = session.manager.getBranch().flatMap((entry) => (
      entry.type === 'message' && entry.message.role === 'assistant' && usageReported(entry.message.usage)
        ? [{ id: entry.id, parentId: entry.parentId, prompt: promptOf(entry.message) }] : []));
    const [first] = replies;
    const last = replies.at(-1);
    if (!first || !last) return { head: 0, scale: 1 };
    const guessed = guessAt(last.id, last.parentId);
    const scale = guessed > 0 ? clamp((last.prompt - Math.max(0, first.prompt - guessAt(first.id, first.parentId))) / guessed, 0.8, 1.4) : 1;
    return { head: Math.max(0, last.prompt - scale * guessed), scale, lastReplyId: last.id };
  }

  let readTip: string | null | undefined;
  let reading: LaneContextReading | undefined;

  /** 只有对话文件长了一条才重量：流式吐字时一秒问几十次。 */
  function read(): LaneContextReading {
    const tip = session.getTipId();
    if (reading && readTip === tip) return reading;
    const { head: known, scale, lastReplyId } = calibrate();
    const { entries, messages: sent } = session.projection();
    // 供应商从来不报用量时，每次都带的那些只能照 pi 记下的系统提示和工具表估。
    const head = lastReplyId ? known : estimateTextTokens(JSON.stringify(sent.filter(({ role }) => role === 'system').at(-1) ?? ''));
    const rows = entries.flatMap(({ sourceEntry, messages }) => (messages.length ? [{
      id: sourceEntry.id, messages, tokens: scale * messages.reduce((sum, message) => sum + estimateMessageTokens(message), 0),
    }] : []));
    const branch = session.manager.getBranch();
    const lastReply = branch.findIndex((entry) => entry.id === lastReplyId);
    readTip = tip;
    return reading = {
      talked: branch.some((entry) => entry.type === 'message' && entry.message.role === 'assistant'
        && entry.message.stopReason !== 'error' && entry.message.stopReason !== 'aborted'),
      estimated: lastReplyId === undefined || branch.slice(lastReply + 1).some((entry) => entry.type === 'compaction'),
      rows, head, scale, total: head + rows.reduce((sum, row) => sum + row.tokens, 0),
    };
  }

  function limits(): LaneContextLimits {
    // 没写窗口的模型不给选，存着的「不自动」也不算数：不知道多大就没法提醒他装满了。
    const declared = input.config()?.contextWindow;
    const choice = input.tidyAt();
    return laneContextLimits(declared ?? input.model()?.contextWindow ?? TIDY_CAPACITY, declared === undefined && choice === 'off' ? 80 : choice);
  }

  function isFull({ total }: LaneContextReading, { capacity, answerRoom, tidyAt }: LaneContextLimits): boolean {
    if (tidyAt !== 'off') return false;
    if (capacity - total <= answerRoom) return true;
    const last = session.manager.getBranch().filter(({ type }) => type === 'compaction' || type === 'message').at(-1);
    return last?.type === 'message' && last.message.role === 'assistant' && input.isContextOverflow(last.message);
  }

  /** 现在整理一次大约多少钱：要收起来的那段按价目算，加上写要点。 */
  function tidyCost({ rows }: LaneContextReading, { keep }: LaneContextLimits): LaneMetric | 'nothing' {
    const { cut } = recentTail(rows, keep);
    if (session.manager.getLeafEntry()?.type === 'compaction' || !foldable(rows, cut).length) return 'nothing';
    const config = input.config();
    if (config?.free) return { state: 'not-applicable', reason: 'model-is-free' };
    if (!config?.tokenPricing) return { state: 'unknown', reason: 'model-has-no-pricing' };
    const tokens = rows.slice(0, cut).reduce((sum, row) => sum + row.messages.reduce((part, message) => (
      part + (message.role === 'toolResult' ? weigh(message, SUMMARY_TOOL_RESULT_CHARACTERS) : estimateMessageTokens(message))), 0), SUMMARY_INSTRUCTIONS);
    const { inputPerMTokUsd, outputPerMTokUsd } = config.tokenPricing;
    return { state: 'known', value: (tokens * inputPerMTokUsd + SUMMARY_OUTPUT * outputPerMTokUsd) / 1_000_000 };
  }

  let shown: { now: LaneContextReading; config: NomiModelConfig | undefined; tidyAt: LaneTidyAt; usage: LaneContextUsage } | undefined;

  function usage(): LaneContextUsage {
    const now = read();
    const config = input.config();
    const limit = limits();
    if (shown?.now === now && shown.config === config && shown.tidyAt === limit.tidyAt) return shown.usage;
    const film = now.rows.reduce((sum, row) => sum + (row.messages.some(isFilm) ? row.tokens : 0), 0);
    const cost = tidyCost(now, limit);
    const next: LaneContextUsage = {
      ...(now.talked
        ? {
            tokens: { state: 'known', value: Math.round(now.total) },
            parts: { film: Math.round(film), talk: Math.round(now.total - now.head - film), other: Math.round(now.head) },
            ...(now.estimated ? { estimated: true } : {}),
          }
        : { tokens: { state: 'unknown', reason: 'no-settled-turn' } }),
      ...(config?.contextWindow === undefined ? {} : { capacity: limit.capacity }),
      // 没有能收起来的旧消息时不拦：拦了他也没有办法。
      ...(cost !== 'nothing' && isFull(now, limit) ? { full: true } : {}),
      tidyAt: limit.tidyAt,
      tidyCost: cost,
    };
    shown = { now, config, tidyAt: limit.tidyAt, usage: next };
    return next;
  }

  return { read, limits, usage };
}

export type LaneContextMeter = ReturnType<typeof createLaneContextMeter>;
