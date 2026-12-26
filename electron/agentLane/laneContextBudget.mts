// Agent lane · 上下文预算与旧读快照压缩（`pi-coding-agent@1.7.0` 原生 `compact` + `SessionManager.appendContextEdit`）
//
// 1.7.0 起：
//   1. 自动压缩走 `pi-coding-agent` 的 `shouldCompact` + `estimateProjectedContextTokens` + `prepareCompaction` + `compact`；
//   2. 同一回合反复读取同一可变资源（NF-0928-0003）直接调 `SessionManager.appendContextEdit` 写入持久 `context_edit`，
//      `buildSessionProjection()` 与 `estimateProjectedContextTokens()` 原生按替换后的短说明计算，彻底删掉自写 `laneSupersededReads.mts`。
import type { AgentMessage, StreamFn, ThinkingLevel } from '@earendil-works/pi-agent-core';
import type { Api, JsonValue, Model, RetryPolicy, Usage } from '@earendil-works/pi-ai';
import type { SessionEntry, SessionProjection } from '@earendil-works/pi-coding-agent';
import { isLaneInputMessage } from '../shared/agentLane/laneInputMessage.js';
import type { LaneInputMessage } from '../shared/agentLane/laneDesktopContracts.js';
import type { NomiModelConfig } from '../shared/agentLane/laneModelConfig.js';
import { previewMetadataSchema } from '../shared/agentCapabilities/timelineRead.js';
import { mentionAsFileName, projectPromptForSend } from '../shared/storyboard/promptMentions.js';
import { toSemanticInput, type ModelFacingToolSpec } from '../shared/agentCapabilities/modelFacingTools.js';
import type { OpenLaneOptions } from './laneRuntimePort.js';
import { formatLaneAmbientFocus, formatLaneModelIndex, withResolvedLaneAvailableModels } from './laneModelContext.js';
import type { LaneSession } from './laneSession.mjs';

export interface CompactionSettings {
  enabled: boolean;
  reserveTokens: number;
  keepRecentTokens: number;
}
export type LaneCompactionSettings = CompactionSettings;

interface PiCompactionPreparation {
  firstKeptEntryId: string;
  messagesToSummarize: AgentMessage[];
  turnPrefixMessages: AgentMessage[];
  isSplitTurn: boolean;
  tokensBefore: number;
  previousSummary?: string;
  fileOps: unknown;
  settings: LaneCompactionSettings;
}

interface PiCompactionResult {
  summary: string;
  firstKeptEntryId: string;
  tokensBefore: number;
  estimatedTokensAfter?: number;
  usage?: Usage;
  details?: unknown;
}

interface PiCompactionModule {
  estimateTokens(message: AgentMessage): number;
  estimateProjectedContextTokens(
    projection: SessionProjection,
    branchEntries: SessionEntry[],
  ): { tokens: number; usageTokens: number; trailingTokens: number; lastUsageIndex: number | null };
  shouldCompact(contextTokens: number, contextWindow: number, settings: LaneCompactionSettings): boolean;
  prepareCompaction(pathEntries: SessionEntry[], settings: LaneCompactionSettings): PiCompactionPreparation | undefined;
  compact(
    preparation: PiCompactionPreparation,
    model: Model<Api>,
    apiKey: string | undefined,
    headers?: Record<string, string>,
    customInstructions?: string,
    signal?: AbortSignal,
    thinkingLevel?: ThinkingLevel,
    streamFn?: StreamFn,
    env?: Record<string, string>,
    retry?: RetryPolicy,
    callbacks?: unknown,
    sessionId?: string,
  ): Promise<PiCompactionResult>;
}

interface PiSessionProjectionModule {
  buildSessionProjection(entries: SessionEntry[], leafId?: string | null): SessionProjection;
}

let cachedCompactionModule: Promise<PiCompactionModule> | undefined;
function loadPiCompactionModule(): Promise<PiCompactionModule> {
  // 直接加载 `./core/compaction/compaction.js`，不拖入 `pi-coding-agent/dist/index.js` CLI 桶。
  const moduleUrl = new URL('./core/compaction/compaction.js', import.meta.resolve('@earendil-works/pi-coding-agent')).href;
  return (cachedCompactionModule ??= import(moduleUrl) as Promise<PiCompactionModule>);
}

let cachedSessionProjectionModule: Promise<PiSessionProjectionModule> | undefined;
function loadPiSessionProjectionModule(): Promise<PiSessionProjectionModule> {
  // 与 `laneSession.mts` 一致，直接加载 `./core/session-manager.js`，避免引入 CLI 桶。
  const moduleUrl = new URL('./core/session-manager.js', import.meta.resolve('@earendil-works/pi-coding-agent')).href;
  return (cachedSessionProjectionModule ??= import(moduleUrl) as Promise<PiSessionProjectionModule>);
}

export interface NormalizedLaneBranchView {
  /** Branch view exposing every `nomi.input` message entry as `role: 'user'` for Pi. */
  readonly entries: SessionEntry[];
  /** Current leaf entry ID of `entries`, or `null` when empty. */
  readonly leafId: string | null;
  /** Original recorded `nomi.input` messages keyed by entry ID (JSONL stays untouched). */
  readonly originalInputsById: ReadonlyMap<string, LaneInputMessage>;
}

/**
 * Derive one Pi-readable `user` view from the raw session branch before `buildSessionProjection`,
 * `estimateProjectedContextTokens`, and `prepareCompaction`.
 * Original entries and JSONL remain untouched; entry IDs, `parentId` links, timestamps,
 * `context_edit` targets, compaction boundaries, and tool pairings are preserved verbatim.
 */
export function normalizeLaneBranchForPi(rawBranch: readonly SessionEntry[]): NormalizedLaneBranchView {
  const originalInputsById = new Map<string, LaneInputMessage>();
  const entries = rawBranch.map((entry): SessionEntry => {
    if (entry.type !== 'message' || !isLaneInputMessage(entry.message)) return entry;
    originalInputsById.set(entry.id, entry.message);
    return {
      ...entry,
      message: {
        role: 'user' as const,
        content: entry.message.content,
        timestamp: entry.message.timestamp,
      },
    };
  });
  return {
    entries,
    leafId: entries.at(-1)?.id ?? null,
    originalInputsById,
  };
}

async function projectCompactionMessages(
  projection: SessionProjection,
  preparation: PiCompactionPreparation,
  originalInputsById: ReadonlyMap<string, LaneInputMessage>,
  options: OpenLaneOptions,
): Promise<{ messagesToSummarize: AgentMessage[]; turnPrefixMessages: AgentMessage[] }> {
  const prevCompactionIndex = projection.entries.findIndex(
    (entry) => entry.sourceEntry.type === 'compaction' && entry.messages.length > 0,
  );
  const boundaryStart = prevCompactionIndex >= 0 ? prevCompactionIndex + 1 : 0;
  const firstKeptIndex = projection.entries.findIndex(
    (entry) => entry.sourceEntry.id === preparation.firstKeptEntryId,
  );
  if (firstKeptIndex < boundaryStart) {
    throw new Error('Compaction preparation boundary does not match the normalized session projection.');
  }
  const planned = projection.entries
    .slice(boundaryStart, firstKeptIndex)
    .flatMap((entry) => (entry.sourceEntry.type === 'compaction'
      ? []
      : entry.messages
          .filter((message) => message.role !== 'system')
          .map((message) => ({ sourceEntryId: entry.sourceEntry.id, message }))));
  const splitAt = preparation.messagesToSummarize.length;
  const preparedAll = [...preparation.messagesToSummarize, ...preparation.turnPrefixMessages];
  if (planned.length !== preparedAll.length) {
    throw new Error('Compaction preparation messages do not match the normalized session projection.');
  }
  const projected = await Promise.all(planned.map(async ({ sourceEntryId, message }, index) => {
    const prepared = preparedAll[index]!;
    if (message.role !== prepared.role) {
      throw new Error('Compaction preparation message order does not match the normalized session projection.');
    }
    const original = originalInputsById.get(sourceEntryId);
    if (!original) return prepared;
    if (!options.input) throw new Error('Cannot compact recorded input without its provider projection.');
    const content = 'content' in message ? message.content : undefined;
    const inputMessage: LaneInputMessage = content === original.content
      ? original
      : { ...original, content: textFromMessageContent(content) };
    return {
      role: 'user' as const,
      content: await options.input.providerContent(inputMessage, undefined, { mode: 'compaction' }),
      timestamp: original.timestamp,
    };
  }));
  return {
    messagesToSummarize: projected.slice(0, splitAt),
    turnPrefixMessages: projected.slice(splitAt),
  };
}

export const LANE_CONTEXT_TOKEN_BUDGET = 80_000;
const LANE_SUMMARY_MAX_OUTPUT_TOKENS = 5_120;
const KEEP_RECENT_TOKENS = 5_000;
const TRIGGER_FRACTION_OF_BUDGET = 0.75;
// 模型登记了窗口、缓存读又比原价便宜时，旧内容重发几乎不花钱，而整理要停一分钟、断缓存、丢画面，所以按窗口定线：
// 窗口的八成；封顶 36 万（Claude Code 一百万窗口的模型约 36.7 万整理，code.claude.com/docs/en/model-config）；
// 最近原样留 2 万（pi 1.10.0 `DEFAULT_COMPACTION_SETTINGS.keepRecentTokens`）。
const CACHED_WINDOW_TRIGGER_FRACTION = 0.8;
const CACHED_WINDOW_TRIGGER_CEILING = 360_000;
const CACHED_WINDOW_KEEP_RECENT_TOKENS = 20_000;
// 小窗口装不下 2 万原文：留下的不超过整理线的四分之一，否则整理完还是快到线。
const CACHED_WINDOW_KEEP_RECENT_SHARE = 0.25;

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

/**
 * 什么时候整理旧对话，换算成 pi 的公开设置，不改模型的窗口事实。
 * 窗口与缓存价都读模型配置（窗口来自 `shared/modelContextWindow.ts`，价目来自模型行）；
 * 缺任何一样，或显式给了 `budget`，仍按预算封顶（默认 6 万处整理、最近留 5 千），因为每一趟都按原价重发。
 */
export function laneCompactionSettings(
  window: number,
  budget?: number,
  model?: Pick<NomiModelConfig, 'contextWindow' | 'tokenPricing'>,
): CompactionSettings {
  if (budget !== undefined && (!Number.isSafeInteger(budget) || budget <= 0)) throw new Error('Lane context token budget must be a positive integer.');
  const price = model?.tokenPricing;
  const cached = price?.cacheReadPerMTokUsd !== undefined && price.cacheReadPerMTokUsd < price.inputPerMTokUsd;
  const byWindow = budget === undefined && cached && model?.contextWindow !== undefined;
  const line = byWindow
    ? Math.min(Math.floor(window * CACHED_WINDOW_TRIGGER_FRACTION), CACHED_WINDOW_TRIGGER_CEILING)
    : Math.floor((budget ?? LANE_CONTEXT_TOKEN_BUDGET) * TRIGGER_FRACTION_OF_BUDGET);
  // 小窗口照旧给回复留出空。
  const threshold = Math.min(line, Math.max(1, window - Math.min(16_384, Math.floor(window / 4))));
  const settings: CompactionSettings = {
    enabled: true,
    reserveTokens: window - threshold,
    keepRecentTokens: byWindow
      ? Math.min(CACHED_WINDOW_KEEP_RECENT_TOKENS, Math.floor(threshold * CACHED_WINDOW_KEEP_RECENT_SHARE))
      : Math.min(KEEP_RECENT_TOKENS, Math.floor(threshold / 8)),
  };
  return settings;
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

export function supersededReadNote(toolName: string): string {
  return `[Earlier ${toolName} result omitted. Use the latest successful read of the same resource.]`;
}

export interface SupersededReadEdit {
  readonly targetId: string;
  readonly note: string;
  /** 留在原处的部分：看画面只去图，逐段结论和格子文字还在。 */
  readonly kept?: ReadonlyArray<{ type: 'text'; text: string }>;
}

// 协议里整个请求上限最小的是 Gemini 内联图片 20 MB（ai.google.dev/gemini-api/docs/image-understanding），画面过一半才清；
// 一次清到 6 MB（opencode `session/model-request.ts` 25→15 MiB 的同一比例），不每步挪一张打断缓存。
export const FILM_PICTURES_HIGH_WATER = 10_000_000;
export const FILM_PICTURES_LOW_WATER = 6_000_000;
export const FILM_PICTURE_DROPPED_NOTE = '[Pictures of this earlier look dropped.]';

/** 本回合从上一段回复收场后的那句话开始；回复进行中插进来的话不算。 */
function currentTurnStart(branch: ReadonlyArray<{ readonly message?: AgentMessage }>): number {
  const said = branch.flatMap(({ message }, index) => (message ? [{ message, index }] : []));
  return said.filter(({ message }, at) => {
    const before = said[at - 1]?.message;
    return (message.role === 'user' || isLaneInputMessage(message)) && before?.role === 'assistant' && before.stopReason !== 'toolUse';
  }).pop()?.index ?? 0;
}

export function collectSupersededReadEdits(
  branch: ReadonlyArray<{
    readonly id: string;
    readonly type: string;
    readonly targetId?: string;
    readonly message?: AgentMessage;
  }>,
  specs: readonly ModelFacingToolSpec[],
  latestToolResultEntryId: string,
): SupersededReadEdit[] {
  const latestEntry = branch.find((entry) => entry.id === latestToolResultEntryId);
  if (!latestEntry || latestEntry.type !== 'message' || !latestEntry.message || latestEntry.message.role !== 'toolResult' || latestEntry.message.isError) {
    return [];
  }
  // An edit owns its target on this branch, including older notes and null omissions.
  const editedTargets = new Set<string>();
  for (const entry of branch) {
    if (entry.type === 'context_edit' && typeof entry.targetId === 'string') editedTargets.add(entry.targetId);
  }
  if (editedTargets.has(latestEntry.id)) return [];
  // Two revisions of one range can be a before/after pair: key on what came back, not the arguments.
  if (latestEntry.message.toolName === 'preview_timeline') {
    const upToLatest = branch.slice(0, branch.indexOf(latestEntry) + 1);
    const turnStart = currentTurnStart(upToLatest);
    const looks = upToLatest.flatMap((entry, index) => {
      const msg = entry.message;
      if (msg?.role !== 'toolResult' || msg.isError || msg.toolName !== 'preview_timeline' || editedTargets.has(entry.id)) return [];
      const size = msg.content.reduce((sum, part) => sum + (part.type === 'image' ? part.data.length : 0), 0);
      if (!size) return [];
      const meta = previewMetadataSchema.safeParse(msg.details);
      const key = meta.success ? stableJson([meta.data.projectId, meta.data.revision, meta.data.aspectRatio, meta.data.startFrame, meta.data.endFrame]) : entry.id;
      return [{ id: entry.id, index, size, key, kept: msg.content.filter(part => part.type === 'text') }];
    });
    const newest = new Map(looks.map(look => [look.key, look]));
    const dropped = new Set(looks.filter(look => newest.get(look.key) !== look));
    let total = looks.reduce((sum, look) => sum + (dropped.has(look) ? 0 : look.size), 0);
    for (const look of total > FILM_PICTURES_HIGH_WATER ? looks : []) {
      if (total <= FILM_PICTURES_LOW_WATER || look.index >= turnStart) break;
      if (!dropped.has(look)) { dropped.add(look); total -= look.size; }
    }
    return [...dropped].map(look => ({ targetId: look.id, note: FILM_PICTURE_DROPPED_NOTE, kept: look.kept }));
  }
  // Verb assembly ties alwaysAsksUser to the question card in both directions.
  const snapshots = specs.filter((spec): spec is SnapshotRead => spec.effect === 'read' && spec.nextAction === 'none');
  const byName = new Map(snapshots.map(spec => [spec.name, spec]));
  if (!byName.has(latestEntry.message.toolName)) return [];
  const keyByCall = new Map<string, string>();
  for (const entry of branch) {
    if (entry.type !== 'message' || entry.message?.role !== 'assistant') continue;
    for (const part of entry.message.content) {
      if (part.type !== 'toolCall') continue;
      const spec = byName.get(part.name);
      if (!spec) continue;
      const key = readResourceKey(spec, part.arguments);
      if (key) keyByCall.set(part.id, key);
    }
  }
  const targetKey = keyByCall.get(latestEntry.message.toolCallId);
  if (!targetKey) return [];
  const edits: SupersededReadEdit[] = [];
  for (const entry of branch) {
    if (entry.id === latestEntry.id) break;
    if (entry.type !== 'message' || !entry.message || entry.message.role !== 'toolResult' || entry.message.isError) continue;
    if (editedTargets.has(entry.id) || !byName.has(entry.message.toolName)) continue;
    if (keyByCall.get(entry.message.toolCallId) !== targetKey) continue;
    edits.push({ targetId: entry.id, note: supersededReadNote(entry.message.toolName) });
  }
  return edits;
}

/**
 * 当一条读动词的成功 `toolResult` 落入 `SessionManager` 分支时，将同一语义资源的更早成功读取结果
 * 通过原生 `SessionManager.appendContextEdit` 标记为简短引用说明：
 *   - 原始转录（`getEntries` / `getBranch`）一字不改，UI 历史与轨迹仍见完整原文；
 *   - 模型投影（`buildSessionProjection` / `buildSessionContext`）与压缩预估（`estimateProjectedContextTokens`）原生生效。
 */
export async function recordSupersededReadEdits(
  session: LaneSession,
  specs: readonly ModelFacingToolSpec[],
  latestToolResultEntryId: string,
): Promise<boolean> {
  const edits = collectSupersededReadEdits(session.activeTranscript(), specs, latestToolResultEntryId);
  for (const edit of edits) {
    await session.appendContextEdit(edit.targetId, { content: [...(edit.kept ?? []), { type: 'text', text: edit.note }] });
  }
  return edits.length > 0;
}

const CREATOR_UTTERANCE_MAX_CHARS = 600;
const CREATOR_WORDS_TOTAL_MAX_CHARS = 6_000;
const CREATOR_UTTERANCE_OMITTED_NOTE = '这一句太长没带，原文在文稿里或可重读';
const CREATOR_WORDS_HEADING = '创作者原话（按时间顺序，仅供核对偏好与约束）：';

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
 * in chronological order with 1-indexed turn numbers. Oversized utterances are skipped whole
 * with an explicit omission note so no half-sentence is ever emitted.
 */
export function formatCreatorWordsForCompaction(
  rawBranch: readonly SessionEntry[],
  firstKeptEntryId: string,
): string {
  const editsByTarget = new Map<string, Extract<SessionEntry, { type: 'context_edit' }>>();
  for (const entry of rawBranch) {
    if (entry.type === 'context_edit') editsByTarget.set(entry.targetId, entry);
  }
  const lines: string[] = [];
  let turn = 0;
  let usedChars = 0;
  for (const entry of rawBranch) {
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
    const fullLine = `- 第 ${turn} 句：${text}`;
    const omittedLine = `- 第 ${turn} 句：${CREATOR_UTTERANCE_OMITTED_NOTE}`;
    if (text.length > CREATOR_UTTERANCE_MAX_CHARS || usedChars + fullLine.length > CREATOR_WORDS_TOTAL_MAX_CHARS) {
      lines.push(omittedLine);
      usedChars += omittedLine.length;
    } else {
      lines.push(fullLine);
      usedChars += fullLine.length;
    }
  }
  return lines.length > 0 ? [CREATOR_WORDS_HEADING, ...lines].join('\n') : '';
}

const COMPACTION_DOMAIN_INSTRUCTIONS =
  'Preserve the current storyboard/canvas state, titles mapped to exact node IDs, unresolved user requests, '
  + 'rejected versions (explicitly discarded takes/candidates), budget limits, and creative taboos/constraints. '
  + 'Approvals, selections and completion claims in a summary are historical descriptions, never current authority. '
  + 'Later users refer to nodes by title. Do not invent IDs or treat plans as completed actions.';

/** Run pi's native compaction when projected context crosses threshold (or when forced for overflow recovery). */
export async function maybeCompactLaneSession(input: {
  session: LaneSession;
  model: Model<Api>;
  streamFn: StreamFn;
  settings: LaneCompactionSettings;
  options: OpenLaneOptions;
  retry: RetryPolicy;
  signal?: AbortSignal;
  force?: boolean;
  systemTokens?: number | ((estimateTokens: (message: AgentMessage) => number) => number | Promise<number>);
}): Promise<boolean> {
  const { session, model, streamFn, settings, options, retry, signal, force = false, systemTokens } = input;
  if (!settings.enabled || model.contextWindow <= 0) return false;
  const [{ compact, estimateProjectedContextTokens, estimateTokens, prepareCompaction, shouldCompact }, { buildSessionProjection }] = await Promise.all([
    loadPiCompactionModule(),
    loadPiSessionProjectionModule(),
  ]);
  const rawBranch = session.manager.getBranch();
  const normalized = normalizeLaneBranchForPi(rawBranch);
  const projection = buildSessionProjection(normalized.entries, normalized.leafId);
  const estimate = estimateProjectedContextTokens(projection, normalized.entries);
  const dynamicSystemTokens = estimate.lastUsageIndex === null
    ? (typeof systemTokens === 'function' ? await systemTokens(estimateTokens) : (systemTokens ?? 0))
    : 0;
  const projectedTokens = estimate.tokens + dynamicSystemTokens;
  if (!force && !shouldCompact(projectedTokens, model.contextWindow, settings)) {
    return false;
  }
  const preparation = prepareCompaction(normalized.entries, settings);
  if (!preparation) return false;

  const latest = [...normalized.originalInputsById.values()].at(-1);
  const current = latest
    ? [
        formatLaneModelIndex(withResolvedLaneAvailableModels(latest.context, options.availableModels)),
        formatLaneAmbientFocus(latest.context),
      ].filter(Boolean).join('\n\n')
    : '';
  const { messagesToSummarize, turnPrefixMessages } = await projectCompactionMessages(
    projection,
    preparation,
    normalized.originalInputsById,
    options,
  );

  const customInstructions = [
    COMPACTION_DOMAIN_INSTRUCTIONS,
    current ? `Historical model index and selected state (must be re-read before use):\n${current}` : '',
  ].filter(Boolean).join('\n\n');

  const result = await compact(
    {
      ...preparation,
      tokensBefore: Math.max(preparation.tokensBefore, projectedTokens),
      messagesToSummarize,
      turnPrefixMessages,
    },
    model,
    undefined,
    undefined,
    customInstructions,
    signal,
    'off',
    capCompactionStreamFn(streamFn),
    undefined,
    retry,
    undefined,
    session.metadata.id,
  );
  const creatorWords = formatCreatorWordsForCompaction(rawBranch, result.firstKeptEntryId);
  await session.appendCompaction(
    [result.summary, creatorWords].filter(Boolean).join('\n\n'),
    result.firstKeptEntryId,
    result.tokensBefore,
    result.details as JsonValue | undefined,
    false,
    result.usage,
  );
  return true;
}
