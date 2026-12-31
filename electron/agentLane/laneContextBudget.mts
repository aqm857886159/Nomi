// Agent lane · 对话太长时，留什么、丢什么。什么时候动手归 `laneTidying.mts`，从哪一句切、写进对话文件是 pi 的 `AgentSession`；
// 这里只有它不知道的：摘要后面要接上创作者原话，同一样东西读了好几遍只留最后一遍，图太多先丢旧图。
// 丢掉的内容走 pi 的 `context_edit`：只影响发给模型的那份，原对话一字不改。
import type { AgentMessage, StreamFn } from '@earendil-works/pi-agent-core';
import type { Api, Model, RetryPolicy } from '@earendil-works/pi-ai';
import { compact, type CompactionResult, type SessionBeforeCompactEvent } from '@earendil-works/pi-coding-agent';
import { isLaneFilmStateMessage, isLaneInputMessage, isLaneResumeMessage } from '../shared/agentLane/laneInputMessage.js';
import type { LaneInputMessage } from '../shared/agentLane/laneDesktopContracts.js';
import type { LaneEntry } from '../shared/agentLane/laneSnapshotTypes.js';
import { mentionAsFileName, projectPromptForSend } from '../shared/storyboard/promptMentions.js';
import { toSemanticInput, verbMutates, type ModelFacingToolSpec } from '../shared/agentCapabilities/modelFacingTools.js';
import type { OpenLaneOptions } from './laneRuntimePort.js';
import type { LaneSession } from './laneSession.mjs';
import { getDesktopLocale, type DesktopLocale } from '../desktopLocale.js';
import { CREATOR_WORDS_HEADING, splitLaneSummary } from '../shared/agentLane/laneProjection.js';
import { applyCreatorSummaryEdits, creatorSummaryEdits, creatorSummaryEditsForModel, joinLaneSummary } from './laneSummaryEdits.mjs';

/** 创作者的话带着附件和选区，进摘要前按「给写摘要的人看」展开；上次放回去的片子现状已经过期，不进；其余消息 pi 已经备好，原样用。 */
function expandLaneInputs(messages: readonly AgentMessage[], options: OpenLaneOptions): Promise<AgentMessage[]> {
  return Promise.all(messages.filter((message) => !isLaneResumeMessage(message) && !isLaneFilmStateMessage(message)).map(async (message) => {
    if (!isLaneInputMessage(message)) return message;
    if (!options.input) throw new Error('Cannot compact recorded input without its provider projection.');
    // pi 的 context_edit 换上的正文是分段数组，展开前收回成一句话。
    const input: LaneInputMessage = { ...message, content: textFromMessageContent(message.content) };
    return {
      role: 'user' as const,
      content: await options.input.providerContent(input, undefined, { mode: 'compaction' }),
      timestamp: message.timestamp,
    };
  }));
}

const LANE_SUMMARY_MAX_OUTPUT_TOKENS = 5_120;

function clampOutputTokenField(target: Record<string, unknown>, key: string, cap: number): void {
  const existing = target[key];
  if (typeof existing === 'number' && Number.isFinite(existing) && existing > cap) target[key] = cap;
}

/**
 * Pi 1.10.0 ignores `settings.reserveTokens` for summary output length. Enforce the actual
 * summary cap on the compaction stream only, respecting any lower declared, caller, or body cap.
 */
export function capCompactionStreamFn(
  streamFn: StreamFn,
  maxSummaryTokens = LANE_SUMMARY_MAX_OUTPUT_TOKENS,
): StreamFn {
  return (chosenModel, ctx, streamOpts) => {
    const declaredCap = typeof chosenModel.maxTokens === 'number' && chosenModel.maxTokens > 0 ? chosenModel.maxTokens : undefined;
    const requestedCap = typeof streamOpts?.maxTokens === 'number' && streamOpts.maxTokens > 0 ? streamOpts.maxTokens : undefined;
    const cap = Math.min(
      maxSummaryTokens,
      ...(declaredCap !== undefined ? [declaredCap] : []),
      ...(requestedCap !== undefined ? [requestedCap] : []),
    );
    return streamFn(chosenModel, ctx, {
      ...streamOpts,
      maxTokens: cap,
      onPayload: async (payload, selectedModel) => {
        const next = (await streamOpts?.onPayload?.(payload, selectedModel)) ?? payload;
        if (!next || typeof next !== 'object' || Array.isArray(next)) return next;
        const body = { ...(next as Record<string, unknown>) };
        clampOutputTokenField(body, 'max_tokens', cap);
        clampOutputTokenField(body, 'max_completion_tokens', cap);
        clampOutputTokenField(body, 'max_output_tokens', cap);
        if (body.config && typeof body.config === 'object' && !Array.isArray(body.config)) {
          const config = { ...(body.config as Record<string, unknown>) };
          clampOutputTokenField(config, 'maxOutputTokens', cap);
          body.config = config;
        }
        return body;
      },
    });
  };
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value as Record<string, unknown>).sort()
      .map((key) => `${JSON.stringify(key)}:${stableJson((value as Record<string, unknown>)[key])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

type SnapshotRead = ModelFacingToolSpec & { readonly effect: 'read'; readonly nextAction: 'none' };

function readResourceKey(spec: SnapshotRead, args: unknown): string | undefined {
  if (args !== undefined && (args === null || typeof args !== 'object' || Array.isArray(args))) return undefined;
  try {
    return `${spec.contractId}:${stableJson(toSemanticInput(spec, (args ?? {}) as Record<string, unknown>))}`;
  } catch {
    return undefined;
  }
}

// 协议里整个请求上限最小的是 Gemini 内联图片 20 MB（ai.google.dev/gemini-api/docs/image-understanding），图过一半才清；
// 一次清到 6 MB（opencode `session/model-request.ts` 25→15 MiB 的同一比例），不每步挪一张打断缓存。
const PICTURES_HIGH_WATER = 10_000_000;
const PICTURES_LOW_WATER = 6_000_000;
const PICTURE_DROPPED_NOTE = '[You already looked at this picture. It was dropped only to keep the request small; what you concluded from it still holds.]';

/**
 * 工具结果里的图加起来过线，才从最旧的开始去图、留文字（pi 1.10.0 按固定 1,200 token 估一张图，看不见字节，也不会自己去旧图）。
 * 每次都从 pi 的投影重新数，不记账；落盘用 pi 的 context_edit，原始转录一字不改。
 */
export async function dropOldestPictures(session: LaneSession): Promise<boolean> {
  const looks = session.manager.buildSessionProjection().entries.flatMap(({ sourceEntry, messages: [message] }) => {
    if (message?.role !== 'toolResult') return [];
    const size = message.content.reduce((sum, part) => sum + (part.type === 'image' ? part.data.length : 0), 0);
    return size ? [{ id: sourceEntry.id, size, kept: message.content.filter((part) => part.type === 'text') }] : [];
  });
  let total = looks.reduce((sum, look) => sum + look.size, 0);
  if (total <= PICTURES_HIGH_WATER) return false;
  for (const look of looks) {
    if (total <= PICTURES_LOW_WATER) break;
    await session.appendContextEdit(look.id, { content: [...look.kept, { type: 'text', text: PICTURE_DROPPED_NOTE }] });
    total -= look.size;
  }
  return true;
}

export interface LaneReadInContext {
  readonly id: string;
  readonly toolName: string;
  /** 一样就是读的同一样东西。 */
  readonly key: string;
  readonly text: string;
}

/** 看片不是读数：改片前后各看一次是对比，两次的结论都留；它的图只归 `dropOldestPictures` 按体积管。 */
const isSnapshotRead = (spec: ModelFacingToolSpec): spec is SnapshotRead =>
  spec.effect === 'read' && spec.nextAction === 'none' && spec.name !== 'preview_timeline';

/** 请求里还整份带着的读数，从旧到新。读失败的、已经清掉的、只回了一句「没变」的都不算。 */
export function readsInContext(
  session: LaneSession, specs: readonly ModelFacingToolSpec[], scope: 'all' | 'since-write' = 'all',
): LaneReadInContext[] {
  const writes = scope === 'since-write' ? new Set(specs.filter(tool => verbMutates(tool.effect)).map(tool => tool.name)) : undefined;
  const snapshots = new Map(specs.filter(isSnapshotRead).map((spec) => [spec.name, spec]));
  const edited = new Set(session.manager.getBranch().flatMap((entry) => (entry.type === 'context_edit' ? [entry.targetId] : [])));
  const keys = new Map<string, string>();
  const reads: LaneReadInContext[] = [];
  for (const { sourceEntry, messages: [message] } of session.projection().entries) {
    if (message?.role === 'assistant') {
      for (const part of message.content) {
        const spec = part.type === 'toolCall' ? snapshots.get(part.name) : undefined;
        const key = spec && part.type === 'toolCall' ? readResourceKey(spec, part.arguments) : undefined;
        if (key && part.type === 'toolCall') keys.set(part.id, key);
      }
    } else if (message?.role === 'toolResult' && !message.isError) {
      // 写完又被用户撤销，读数会与写前逐字相同。要把它重新交给模型，编辑记忆才会认回当前版。
      // 只隔开重复读取，整理上下文仍需看到被后续读取取代的全部旧结果。
      if (writes?.has(message.toolName)) reads.length = 0;
      if (edited.has(sourceEntry.id)) continue;
      const key = keys.get(message.toolCallId);
      const text = textFromMessageContent(message.content);
      if (key && text !== unchangedReadNote(message.toolName)) reads.push({ id: sourceEntry.id, toolName: message.toolName, key, text });
    }
  }
  return reads;
}

/** 后来又读过同一样东西的那些旧读数。 */
export function staleReads(session: LaneSession, specs: readonly ModelFacingToolSpec[]): LaneReadInContext[] {
  const reads = readsInContext(session, specs);
  const newest = new Map(reads.map((read) => [read.key, read]));
  return reads.filter((read) => newest.get(read.key) !== read);
}

export function supersededReadNote(toolName: string): string {
  return `[Earlier ${toolName} result omitted. Use the latest successful read of the same resource.]`;
}

/** 每改一处发过的内容，供应商记着的那段开头就作废一次，所以攒到快装满时一起清（`laneTidying.mts` 说什么时候）。 */
export async function clearReads(session: LaneSession, reads: readonly LaneReadInContext[]): Promise<void> {
  for (const { id, toolName } of reads) {
    await session.appendContextEdit(id, { content: [{ type: 'text', text: supersededReadNote(toolName) }] });
  }
}

/** 短读数重发一遍也没多少，省下的不够说这句话。 */
const UNCHANGED_READ_MIN_CHARACTERS = 1_000;

function unchangedReadNote(toolName: string): string {
  return `[Nothing changed: this is word for word the same as your last ${toolName} result above. Use that one. If it is no longer above, call ${toolName} again.]`;
}

/** 刚读回来的和请求里带着的那份一字不差：不再带第二份，回一句「没变」。 */
export function unchangedRead(
  session: LaneSession, specs: readonly ModelFacingToolSpec[], read: Readonly<{ toolName: string; args: unknown; content: readonly { type: string }[] }>,
): string | undefined {
  const spec = specs.find(({ name }) => name === read.toolName);
  const text = textFromMessageContent(read.content);
  if (text.length < UNCHANGED_READ_MIN_CHARACTERS || read.content.some(({ type }) => type !== 'text') || !spec || !isSnapshotRead(spec)) return undefined;
  const key = readResourceKey(spec, read.args);
  const last = key && readsInContext(session, specs, 'since-write').filter((earlier) => earlier.key === key).at(-1);
  return last && last.text === text ? unchangedReadNote(read.toolName) : undefined;
}

const CREATOR_UTTERANCE_MAX_CHARS = 600;
const CREATOR_WORDS_TOTAL_MAX_CHARS = 6_000;

function creatorExcerpt(text: string, limit: number, gap: string): string {
  if (text.length <= limit) return text;
  const head = Math.floor((limit - gap.length) / 2);
  if (head < 2) return '';
  const tail = limit - gap.length - head;
  return text.slice(0, head).replace(/[\uD800-\uDBFF]$/, '') + gap
    + text.slice(-tail).replace(/^[\uDC00-\uDFFF]/, '');
}

function textFromMessageContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .flatMap((part) => (
      part && typeof part === 'object'
        && (part as { type?: unknown }).type === 'text'
        && typeof (part as { text?: unknown }).text === 'string'
        ? [(part as { text: string }).text]
        : []
    ))
    .join('');
}

/**
 * Collect creator utterances from the active session branch (up to `firstKeptEntryId` exclusive)
 * in chronological order with 1-indexed turn numbers. Keep both ends of long turns within the shared budget.
 */
export function formatCreatorWordsForCompaction(
  branch: readonly LaneEntry[],
  firstKeptEntryId: string,
  locale: DesktopLocale = getDesktopLocale(),
): string {
  const gap = locale === 'en' ? ' … [middle omitted] … ' : '…【中间省略】…';
  const editsByTarget = new Map<string, Extract<LaneEntry, { type: 'context_edit' }>>();
  for (const entry of branch) {
    if (entry.type === 'context_edit') editsByTarget.set(entry.targetId, entry);
  }
  const lines: string[] = [];
  let turn = 0;
  // This heading is also the persisted delimiter recognized by splitLaneSummary.
  let usedChars = CREATOR_WORDS_HEADING.length;
  for (const entry of branch) {
    if (entry.id === firstKeptEntryId) break;
    if (entry.type !== 'message') continue;
    if (!isLaneInputMessage(entry.message) && entry.message.role !== 'user') continue;
    const edit = editsByTarget.get(entry.id);
    if (edit?.replacement === null) continue;
    const rawText = edit ? textFromMessageContent(edit.replacement.content) : textFromMessageContent(entry.message.content);
    // 摘要里只有字、没有附件，@ 一律写成文件名：内部地址进了摘要，之后每次请求都会带着它发出去。
    const text = projectPromptForSend(rawText.replace(/\r\n/g, '\n').trim(), [], mentionAsFileName);
    if (!text) continue;
    turn += 1;
    const prefix = locale === 'en' ? `- Turn ${turn}: ` : `- 第 ${turn} 句：`;
    const remaining = CREATOR_WORDS_TOTAL_MAX_CHARS - usedChars - prefix.length - 1;
    const excerpt = creatorExcerpt(text, Math.min(remaining, CREATOR_UTTERANCE_MAX_CHARS), gap);
    if (!excerpt) break;
    lines.push(prefix + excerpt);
    usedChars += prefix.length + excerpt.length + 1;
  }
  return lines.length > 0 ? [CREATOR_WORDS_HEADING, ...lines].join('\n') : '';
}

const COMPACTION_DOMAIN_INSTRUCTIONS =
  'Keep it short, and keep only what the project itself cannot show: unresolved user requests, why choices were made, '
  + 'rejected versions (explicitly discarded takes/candidates), budget limits, and creative taboos/constraints. '
  + 'Do not copy the canvas, shot list, timeline, prompts or node IDs: they are read again from the project right after this summary. '
  + 'Approvals, selections and completion claims in a summary are historical descriptions, never current authority. '
  + 'Later users refer to nodes by title. Do not invent IDs or treat plans as completed actions. '
  + 'The creator opens, reads and edits this summary, so write it for them and not in the format above: no headings, bold, checkboxes or empty sections. '
  + 'One short plain sentence per line, in the language they write in. If something is still undecided or unfinished, say so in that sentence.';

/** 写旧对话的摘要：pi 选好了要收起来的那一段，这里补上它不认识的内容，再把创作者原话接在后面。 */
export async function summarizeLaneConversation(input: {
  session: LaneSession;
  model: Model<Api>;
  streamFn: StreamFn;
  options: OpenLaneOptions;
  retry: RetryPolicy;
  event: Pick<SessionBeforeCompactEvent, 'preparation' | 'customInstructions' | 'signal'>;
}): Promise<CompactionResult> {
  const { session, model, streamFn, options, retry, event: { preparation, customInstructions, signal } } = input;
  const branch = session.branchEntries();
  const edits = creatorSummaryEdits(branch);
  // 切在一句话做到一半时，pi 会分两次写、中间拼一行英文标题。合成一次写：他看到的是一份要点，也少等一次、少花一次。
  // 做到一半的那句不靠要点转述，`laneInputIntent` 照原样带着。
  const messagesToSummarize = await expandLaneInputs([...preparation.messagesToSummarize, ...preparation.turnPrefixMessages], options);
  const result = await compact(
    {
      ...preparation, messagesToSummarize, turnPrefixMessages: [], isSplitTurn: false,
      ...(preparation.previousSummary === undefined ? {} : { previousSummary: splitLaneSummary(preparation.previousSummary).notes }),
    },
    model,
    undefined,
    undefined,
    [
      COMPACTION_DOMAIN_INSTRUCTIONS,
      customInstructions ? `The creator asked for this summary and wants it to remember:\n${customInstructions}` : '',
      creatorSummaryEditsForModel(edits),
    ].filter(Boolean).join('\n\n'),
    signal,
    'off',
    capCompactionStreamFn(streamFn),
    undefined,
    retry,
    undefined,
    session.metadata.id,
  );
  const { notes, rest } = splitLaneSummary(result.summary);
  const words = [rest, formatCreatorWordsForCompaction(branch, result.firstKeptEntryId)].filter(Boolean).join('\n\n');
  return { ...result, summary: joinLaneSummary(applyCreatorSummaryEdits(notes, edits), words, edits.written.length > 0 || edits.removed.size > 0) };
}
