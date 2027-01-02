// Agent lane · `LaneSnapshot` → `LaneProjection`（纯函数，中立契约层）
//
// **它住在 `electron/shared/` 而不是 `electron/agentLane/`，因为它一个运行时依赖都没有。**
// 输入是 pi 的快照形状（`import type`，编译后一行不剩）、输出是本目录里那份中立契约，
// 中间只有算术和分支——没有 pi 的函数、没有 Electron、没有 Node。谁需要「这份快照画出来
// 长什么样」谁就能调它：主进程的 `laneHost`、设计实验室、以及阶段 4 之后的渲染层。
//
// 这不是搬家图省事，是把一条今天真的炸过的路堵死：投影早先 `import { getSupportedThinkingLevels }
// from '@earendil-works/pi-ai'`——一个**运行时**导入。设计实验室 import 它的那一刻，
// 整个 pi-ai（以及它内部那条 CJS 的 `partial-json`）就被拖进了浏览器 bundle，实验室页面
// 当场白屏，只能靠 `vite.config.ts` 的 `optimizeDeps` 兜一层（#614 的止血贴）。
// 档位表现在由**调用方**（认识 pi 的那一层）算好装进 `LaneModelFacts` 传进来，
// 于是这一层对 pi 只剩类型；止血贴随之删掉，`check:boundaries` 的 `src/devlab` 规则
// 负责保证没人再把主进程实现文件拉回浏览器（R28：能让门岗拦的别留给人）。
//
// **这一层唯一的职责是「走一遍，不重排」。** pi 的 transcript 已经有序（探针报告 §5.1：
// 一条助手消息里 thinking / text / toolCall 各占一个 `contentIndex`，顺序是落盘的），
// 所以这里做的事就是从头走到尾、顺手给每一段编号。编号（`sequence`）之后是下游唯一
// 认的顺序凭据——不变量 I1「顺序只有一个来源」。
//
// 对照今天：`agentPanelV4Projection.sortedItems()` 拿 `createdAt` 加数组下标排一遍，
// 是因为宿主那边的记录本来就没有可信顺序。那个 `sort` 在阶段 4 会被整个删掉。
import type { AssistantMessage, JsonValue, Usage } from '@earendil-works/pi-ai';
import type { LaneQueueItem, LaneSnapshot } from './laneSnapshotTypes.js';

export type { LaneSnapshot } from './laneSnapshotTypes.js';
import { draftInputFromMessage, isLaneInputMessage } from './laneInputMessage.js';
import type { LaneComposerContext } from './laneDesktopContracts.js';
import { isCanvasResult } from '../agentContextSnapshot.js';
import { pointedAsSent } from '../pointedContext.js';
import { resolveCanvasCardLinks, withoutThingUrlsIn } from '../thingLink.js';
import { collectDraftCardLinks } from './draftCardLinks.js';
import type { NomiPricingBasis } from './laneModelConfig.js';
import { LANE_LEGACY_NOTE, LANE_LEGACY_COMPLETE_NOTE, LANE_LEGACY_TOOLS_NOTE, LANE_RETIRED_TASK_NOTE, laneLegacyFacts } from './laneLegacyNote.js';
import {
  type LaneAttachmentResolver, type LaneContextUsage, type LaneMetric, type LanePart, type LanePendingApproval, type LaneProjection,
  type LaneWorkspaceProjection, type LaneCanvasReference,
  type LaneQueueKind, type LaneQueuedMessage, type LaneThinking, type LaneThinkingLevel,
  type LaneToolMeta, type ToolCall, type ToolCallContent, type ToolKind,
  laneTidyAtOf, withLaneToolMeta,
} from './laneContracts.js';
import { laneToolNextActionOf } from './laneToolNextAction.js';
import { laneToolFailureOf, type LaneToolPublicFailure } from './laneToolFailureEnvelope.js';
import { LANE_PICTURES_REFUSED_DIAGNOSTIC, laneAssistantFaultOf, laneOutputTruncatedOf, laneVendorFailureText, type LaneAssistantFault } from './laneAssistantFault.js';

const faultField = (fault: LaneAssistantFault | undefined): { fault?: LaneAssistantFault } => (fault ? { fault } : {});

function textOf(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((part): part is { type: 'text'; text: string } =>
      !!part && typeof part === 'object' && (part as { type?: unknown }).type === 'text')
    .map((part) => part.text)
    .join('');
}

const TOOL_KIND_BY_NAME: Readonly<Record<string, ToolKind>> = {
  read: 'read',
  edit: 'edit',
  write: 'edit',
  grep: 'search',
  find: 'search',
  ls: 'search',
  bash: 'execute',
};

function toolKindOf(name: string): ToolKind {
  return TOOL_KIND_BY_NAME[name] ?? 'other';
}

function toolContentOf(text: string): ToolCallContent[] {
  return text ? [{ type: 'content', content: { type: 'text', text } }] : [];
}

function pushAssistantParts(
  message: AssistantMessage, entrySeq: number, streaming: boolean,
  runningToolCallIds: ReadonlySet<string>, out: LanePart[], toolIndexById: Map<string, number>,
  draftCards: ReadonlyMap<string, string | null>, entryId?: string, inputEntryId?: string,
): void {
  message.content.forEach((part, contentIndex) => {
    const identity = { sequence: out.length, entrySeq, contentIndex, ...(entryId ? { entryId } : {}) };
    if (part.type === 'text') {
      out.push({ ...identity, kind: 'assistant-text', text: resolveCanvasCardLinks(part.text, draftCards), streaming,
        ...(inputEntryId ? { retryInputEntryId: inputEntryId } : {}),
        ...(message.stopReason === 'aborted' ? { interrupted: true as const,
          ...(entryId && part.text.trim() ? { continuationEntryId: entryId } : {}) } : {}) });
      return;
    }
    if (part.type === 'thinking') {
      out.push({ ...identity, kind: 'thinking', text: part.thinking, streaming });
      return;
    }
    if (part.type === 'toolCall') {
      const toolCall: ToolCall = {
        toolCallId: part.id,
        title: part.name,
        name: part.name,
        kind: toolKindOf(part.name),
        status: runningToolCallIds.has(part.id) ? 'in_progress' : 'pending',
        rawInput: withoutThingUrlsIn(part.arguments),
      };
      toolIndexById.set(part.id, out.length);
      out.push({ ...identity, kind: 'tool', toolCall });
    }
  });
  // 「停止」的回执不是正文的一个属性，是**这一回合的终局**。上面那圈只按 `content` 发段，
  // 所以一次在模型吐出第一个字之前就被叫停的回合（`stopReason:'aborted'` + `content: []`）
  // 一段都不产出——面板上停止不留任何痕迹，用户只能判断成「没停下来」。
  // 真实会话 2026-09-12 的 5 次停止全是这个形状（`nomi.ui.trace` 记的停止时延是 3–11ms，
  // 停是真停了，只是**没人看见**）。缺席的是回执，不是取消。
  //
  // 空正文不给 `continuationEntryId`：没有半句话可接，「继续」在那里就是一颗按下去没有去处的钮。
  if (!streaming && message.stopReason === 'aborted'
    && !message.content.some((part) => part.type === 'text')) {
    out.push({ sequence: out.length, entrySeq, ...(entryId ? { entryId } : {}), contentIndex: message.content.length,
      kind: 'assistant-text', text: '', streaming: false, interrupted: true,
      ...(inputEntryId ? { retryInputEntryId: inputEntryId } : {}) });
  }
}

/**
 * 把一份 lane 快照摊成有序段。
 *
 * 历史行可来自同一 pi 分支的只读分页缓存；运行状态和用量仍只读原运行快照。
 * 缓存不落盘、不回灌模型，不创建另一个转录 owner。原 entry ID 是跨页身份。
 */
export interface LaneModelFacts {
  /**
   * 这个模型真正可选的推理档，**由调用方喂 `getSupportedThinkingLevels(model)` 算好**
   * （`laneHost.mts` 那一行）。判据仍然只有 pi 那一把尺子——搬的是「谁去问它」，不是尺子本身：
   * 在这里调那个函数会把整个 pi-ai 运行时拖进每一个 import 本模块的地方（含浏览器）。
   * 长度 ≤ 1 就是「这个模型没有推理这回事」，与 pi 的 `thinkingLevelMap` 语义一致。
   */
  readonly supportedThinkingLevels: readonly LaneThinkingLevel[];
  /** 目录声明的计费三态。**不从 `model.cost` 反推**——那份全零同时长得像三件事。 */
  readonly pricing: NomiPricingBasis;
  /** 这段对话占了多少，由 `laneContextMeter` 量好交进来。不传 = 没有一段对话可量（一次性调用、旧对话搬家）。 */
  readonly context?: LaneContextUsage;
  /**
   * 这条出错的助手消息算不算「瞬时」（断线 / 超时 / 限流 / 5xx，值得再试一次）。
   * **由调用方喂 pi 导出的 `isRetryableAssistantError`**：同一个事实 pi 已经有一张表，这里不再抄第二张；
   * 和 `supportedThinkingLevels` 一样，在这里直接 import 它会把 pi-ai 运行时拖进浏览器 bundle。
   * 不传 = 不下判断（设计实验室、冷读历史）。
   */
  readonly isTransientError?: (message: AssistantMessage) => boolean;
  /**
   * 这条出错的助手消息是不是「上下文装不下」。同上，**由宿主喂 pi 的 `isContextOverflow`**（各家服务商的溢出原话
   * pi 有一张表），投影只把结论变成 `fault`。不传 = 只认 pi 自己补的那句（`PI_CONTEXT_OVERFLOW_MESSAGE`）。
   */
  readonly isContextOverflow?: (message: AssistantMessage) => boolean;
  /**
   * 一条**没有信封**的失败工具结果，是不是入参边界写下的（形状校验 / 熔断拦下，pi 的「立即结果」不经
   * `after_tool`，`details` 恒为空）。是就按这次调用的入参重推出信封。**由宿主喂**（`laneToolInputBoundary`）：
   * 重推要 pi 的校验器和工具 schema，这一层是浏览器也 import 的中立层。不传 = 不重推（冷读历史）。
   */
  readonly toolInputFailure?: (input: Readonly<{ toolName: string; toolCallId: string; args: unknown; text: string }>) => LaneToolPublicFailure | undefined;
}

/**
 * 哪些出错的助手消息「已自动重试」：同一回合里（用户下一条输入之前）、它后面又接上了一次助手尝试——成功的、
 * 又失败的、正在流式的、或宿主正在重试（`operation.retry`，请求发出去了还没开口）的都算（宿主自动重试时会把那条错误从上下文里删掉、却留在转录里）。所以一回合里只有最后那次
 * 失败是「这一轮没跑完」，前面的都是被重试掉的那几次；重试中和收场后说法一致。
 * `aborted` 不算接上（用户自己按了停止）。
 */
function recoveredErrorEntryIds(entries: readonly LaneSnapshot['transcript'][number][], attemptUnderway: boolean): ReadonlySet<string> {
  const recovered = new Set<string>();
  let laterAttempt = attemptUnderway;
  for (let index = entries.length - 1; index >= 0; index--) {
    const entry = entries[index]!;
    if (entry.type !== 'message') continue;
    const message = entry.message;
    if (message.role === 'user' || isLaneInputMessage(message)) { laterAttempt = false; continue; }
    if (message.role !== 'assistant') continue;
    if (message.stopReason === 'error') { if (laterAttempt) recovered.add(entry.id); laterAttempt = true; continue; }
    if (message.stopReason !== 'aborted') laterAttempt = true;
  }
  return recovered;
}

const KNOWN = (value: number): LaneMetric => ({ state: 'known', value });

/**
 * 这条回复的用量是不是供应商**报过**的。pi-ai 每条回复的 usage 先填四个 0，收到供应商的用量报文才改写
 * （`pi-ai/dist/api/openai-completions.js` 初值与 `parseChunkUsage` 两处）；OpenAI 系在流的最后才报，
 * 半路叫停、请求失败、或供应商根本不报用量时，留下的就是那四个 0。真发出去的请求 prompt 不可能是空的，
 * 所以四列全 0 = 「没量过」，不是「装了 0 个」——把它当测量值，「已用」就会在叫停后从 11 掉到 0。
 * 有的供应商开头就报输入（Anthropic 的 message_start），那种叫停照样算一次测量。
 */
export function usageReported(usage: Usage): boolean {
  return usage.input + usage.output + usage.cacheRead + usage.cacheWrite > 0;
}

/** 推理 token 从转录本身取：`snapshot.stats.usage` 并的时候把 `reasoning` 丢掉了（pi `core/usage-totals.js`）。 */
function walkUsage(snapshot: LaneSnapshot): { reasoning?: number; sawSettledTurn: boolean } {
  let reasoning: number | undefined;
  let sawSettledTurn = false;
  for (const entry of snapshot.transcript) {
    if (entry.type !== 'message' || entry.message.role !== 'assistant') continue;
    const usage: Usage = entry.message.usage;
    if (!usageReported(usage)) continue;
    sawSettledTurn = true;
    if (typeof usage.reasoning === 'number' && Number.isFinite(usage.reasoning)) {
      reasoning = (reasoning ?? 0) + usage.reasoning;
    }
  }
  return { ...(reasoning === undefined ? {} : { reasoning }), sawSettledTurn };
}

function costMetric(snapshot: LaneSnapshot, pricing: NomiPricingBasis, sawSettledTurn: boolean): LaneMetric {
  if (pricing === 'free') return { state: 'not-applicable', reason: 'model-is-free' };
  if (pricing === 'unpriced') return { state: 'unknown', reason: 'model-has-no-pricing' };
  // 有价目、但一条回合都还没结算：那个 0 是「还没开始」，不是「花了 0 块」。
  if (!sawSettledTurn) return { state: 'unknown', reason: 'no-settled-turn' };
  const total = snapshot.stats.usage.cost?.total;
  return typeof total === 'number' && Number.isFinite(total)
    ? KNOWN(total) : { state: 'unknown', reason: 'no-settled-turn' };
}

function reasoningMetric(levels: readonly LaneThinkingLevel[], walk: ReturnType<typeof walkUsage>): LaneMetric {
  // 「这个模型有没有推理这回事」仍由 pi 判（`getSupportedThinkingLevels`），只是那一问
  // 发生在调用方那一层；我们不看名字也不另列一张档位表。
  if (levels.length <= 1) return { state: 'not-applicable', reason: 'model-has-no-reasoning' };
  if (!walk.sawSettledTurn) return { state: 'unknown', reason: 'no-settled-turn' };
  // 会思考，但供应商这一轮一个 reasoning 字段都没报——那是「没告诉我们」，不是「思考了 0 个 token」。
  return walk.reasoning === undefined
    ? { state: 'unknown', reason: 'provider-omits-reasoning' } : KNOWN(walk.reasoning);
}

/**
 * pi 的队列 → 面板要画的那几条。
 *
 * **`kind:"write"` 一条都不画**（方案 §1.4 规则三）。pi 把「操作进行中的 `appendCustomEntry`」
 * 也排进同一个 inbox（`runtime/lane.js:1490-1545`），所以等待期的 `queues` 里躺着的
 * 可能是我们自己那条审批记录——把它画成「排队的用户消息」，用户会在队列里读到一句
 * 他从没打过的话。判据是 `kind`，不是「看内容像不像用户说的」。
 *
 * 反过来，**除 write 之外的每一条都画**（含我们今天不发的 `nextRun`）：一条排在队里
 * 却在面板上不存在的话，比多画一行危险得多——用户没法取消一个他看不见的东西。
 */
function projectQueues(snapshot: LaneSnapshot): LaneQueuedMessage[] {
  const queued: LaneQueuedMessage[] = [];
  for (const item of snapshot.queues) {
    if (item.kind === 'write') continue;
    // 拿不出文本的（纯图片插话）不编一个占位串：面板画一行空白，比画一句我们编的话诚实。
    queued.push(projectQueuedMessage(item));
  }
  return queued;
}

export function projectQueuedMessage(item: Exclude<LaneQueueItem, { kind: 'write' }>): LaneQueuedMessage {
  return { entryId: item.entryId, kind: QUEUE_KIND[item.kind], ...draftInputFromMessage(item.message) };
}

/** pi 的 camelCase 队列词 → 中立层的词表。两侧各自的拼写习惯，一张表管死。 */
const QUEUE_KIND: Readonly<Record<'steer' | 'followUp' | 'nextRun', LaneQueueKind>> = {
  steer: 'steer', followUp: 'follow-up', nextRun: 'next-run',
};

const NOT_MEASURED: LaneContextUsage = {
  tokens: { state: 'unknown', reason: 'no-settled-turn' }, tidyAt: laneTidyAtOf(undefined), tidyCost: 'nothing',
};

/** 创作者改过的那份要点是一条新的整理记录，`details` 里记着它改的是哪一条（写的人：`laneSummaryEdits.mts`）。 */
export function editedSummaryTarget(details: JsonValue | undefined): string | undefined {
  const target = details && typeof details === 'object' && !Array.isArray(details) ? (details as Record<string, JsonValue>).editOf : undefined;
  return typeof target === 'string' ? target : undefined;
}

export const CREATOR_WORDS_HEADING = '创作者原话（按时间顺序，仅供核对偏好与约束）：';
/** pi 会在要点后面接上读过、改过的文件清单，我们再接创作者说过的原话。 */
const AFTER_NOTES = new RegExp(`(?:^|\\n)(?=<read-files>\\n|<modified-files>\\n|${CREATOR_WORDS_HEADING})`);

/** 一条整理记录存的就是发给助手的那一整份。前面是要点，他看到、改到的只有这段；后面那段只给助手，老记录也是这样接的。 */
export function splitLaneSummary(summary: string): { readonly notes: string; readonly rest: string } {
  const at = summary.search(AFTER_NOTES);
  return at === -1 ? { notes: summary.trim(), rest: '' } : { notes: summary.slice(0, at).trim(), rest: summary.slice(at).trim() };
}

function projectThinking(snapshot: LaneSnapshot, supportedLevels: readonly LaneThinkingLevel[]): LaneThinking {
  return {
    supportedLevels,
    level: snapshot.configuration.thinkingLevel as LaneThinkingLevel,
    canTurnOff: supportedLevels.includes('off'),
  };
}

/** 同一次调用的入参：按 toolCallId 从已投出来的 ACP `tool` 行读取。 */
function toolCallArgsOf(parts: readonly LanePart[], toolIndexById: ReadonlyMap<string, number>, toolCallId: string): unknown {
  const index = toolIndexById.get(toolCallId);
  if (index === undefined) return undefined;
  const part = parts[index];
  return part?.kind === 'tool' ? part.toolCall.rawInput : undefined;
}

/** Keep only what this message named. An explicitly empty target excludes even still-highlighted cards. */
function sentCanvasReferences({ target, contextSnapshot }: LaneComposerContext): LaneCanvasReference[] {
  if (target?.kind !== 'canvas' || !Array.isArray(target.nodeIds) || !Array.isArray(contextSnapshot?.handles)) return [];
  const remaining = new Set(target.nodeIds);
  const references: LaneCanvasReference[] = [];
  for (const handle of contextSnapshot.handles) {
    if (handle?.kind !== 'canvasNode' || handle.intentRole !== 'subject') continue;
    const { targetId, display, canvasResult } = handle;
    if (typeof targetId !== 'string' || !targetId || typeof display?.title !== 'string' || !remaining.delete(targetId)) continue;
    // A legacy card without a version keeps its label. Never infer a result from title, poster or current selection.
    references.push({ targetId, title: display.title,
      ...(isCanvasResult(canvasResult) ? { canvasResult: { resultId: canvasResult.resultId, versionNo: canvasResult.versionNo } } : {}) });
  }
  return references;
}

/** 可见页与被页界切开的同轮上下文不可分开传。旧回执只贡献地址，不产出可见行。 */
export interface LaneProjectionHistory {
  readonly entries: readonly LaneSnapshot['transcript'][number][];
  readonly previousInputId: string | undefined;
  readonly previousDraftCards: ReadonlyMap<string, string | null>;
}

export function projectLaneSnapshot(
  snapshot: LaneSnapshot,
  facts: LaneModelFacts,
  /**
   * 「它在等你」。**它不在快照里，所以它只能当参数进来**：停在预检里的调用 `execute`
   * 还没开始，pi 眼里它不存在（`runningTools` 空、`operation.status` 恒 `open`——
   * 探针 §2.1）。想从快照里把它推出来，只能靠猜。
   */
  pending?: LanePendingApproval,
  history?: LaneProjectionHistory,
  /**
   * 用户消息上的附件 claim → 展示快照。claim 是转录里已有的事实，文件名要按 assetId 现查，
   * 而查询只有主进程做得了（项目素材索引在那边），所以从参数进来。
   */
  attachments?: LaneAttachmentResolver,
): LaneProjection {
  const parts: LanePart[] = [];
  const toolIndexById = new Map<string, number>();
  const draftCards = new Map(history?.previousDraftCards);
  let inputEntryId = history?.previousInputId;
  let legacy: ReturnType<typeof laneLegacyFacts>;
  const running = snapshot.operation?.runningTools ?? [];
  const runningToolCallIds = new Set(running.map((tool) => tool.toolCallId));
  const entries = history?.entries ?? snapshot.transcript;
  const recoveredErrors = recoveredErrorEntryIds(entries, Boolean(snapshot.operation?.streamingMessage || snapshot.operation?.retry));
  const editedSummaries = new Map<string, string>();
  let latestSummary: string | undefined;
  for (const entry of entries) {
    if (entry.type !== 'compaction') continue;
    latestSummary = editedSummaryTarget(entry.details) ?? entry.id;
    if (latestSummary !== entry.id) editedSummaries.set(latestSummary, splitLaneSummary(entry.summary).notes);
  }
  for (const entry of entries) {
    if (entry.type === 'custom') {
      if (entry.customType === LANE_LEGACY_NOTE) {
        const facts = laneLegacyFacts(entry.data);
        if (facts) { legacy = facts; continue; }
      }
      if (entry.customType === LANE_LEGACY_COMPLETE_NOTE || entry.customType === LANE_LEGACY_TOOLS_NOTE
        || entry.customType === LANE_RETIRED_TASK_NOTE) continue;
      parts.push({ sequence: parts.length, entryId: entry.id, entrySeq: entry.seq, contentIndex: 0,
        kind: 'host-note', noteType: entry.customType, data: entry.data });
      continue;
    }
    if (entry.type === 'compaction') {
      // 改过的要点不另起一行：换掉它改的那一行里的字。那一行还没翻到，就等翻到时再换。
      if (editedSummaryTarget(entry.details)) continue;
      parts.push({ sequence: parts.length, entryId: entry.id, entrySeq: entry.seq, contentIndex: 0, kind: 'tidied',
        text: editedSummaries.get(entry.id) ?? splitLaneSummary(entry.summary).notes,
        ...(entry.id === latestSummary ? { editable: true as const } : {}) });
      continue;
    }
    if (entry.type !== 'message') continue;
    const message = entry.message;
    if (message.role === 'user' || isLaneInputMessage(message)) {
      draftCards.clear();
      inputEntryId = entry.id;
      // 技能只从**这条消息自己**的 context 读。用「当前选中的技能」去补历史那几条，
      // 会把今天选的技能追认到昨天那句话上——那是编一个用户没做过的操作。
      const skillKey = isLaneInputMessage(message) ? message.details.skillKey : undefined;
      const canvasReferences = isLaneInputMessage(message) ? sentCanvasReferences(message.details) : [];
      // 附件同理只从**这条消息自己**的 context 读——发出去的那一刻挂了什么，重开项目后就还是什么。
      const claims = isLaneInputMessage(message) ? message.details.attachments : undefined;
      const attached = claims?.length
        ? (attachments?.(claims) ?? claims.map(claim => ({ assetId: claim.assetId, version: claim.version })))
        : undefined;
      const pointed = isLaneInputMessage(message) ? pointedAsSent(message.details.contextSnapshot) : {};
      const target = isLaneInputMessage(message) ? message.details.target : undefined;
      const about = target?.kind === 'timeline' && target.clipIds?.length === 1 ? target.clipIds[0] : undefined;
      parts.push({ sequence: parts.length, entryId: entry.id, entrySeq: entry.seq, contentIndex: 0,
        kind: 'user', text: isLaneInputMessage(message) ? message.details.displayText ?? message.content : textOf(message.content),
        ...(skillKey ? { skillKey } : {}),
        ...(about ? { aboutClipId: about } : {}),
        ...(Object.keys(pointed).length ? { pointed } : {}),
        ...(attached?.length ? { attachments: attached } : {}),
        ...(canvasReferences.length ? { canvasReferences } : {}),
        ...(isLaneInputMessage(message) && message.details.storyboardTarget ? { storyboardTarget: message.details.storyboardTarget } : {}),
        ...(isLaneInputMessage(message) && message.details.skillSnapshot ? { skillSnapshot: message.details.skillSnapshot } : {}) });
      continue;
    }
    if (message.role === 'assistant') {
      pushAssistantParts(message, entry.seq, false, runningToolCallIds, parts, toolIndexById, draftCards, entry.id, inputEntryId);
      if (message.diagnostics?.some((diagnostic) => diagnostic.type === LANE_PICTURES_REFUSED_DIAGNOSTIC)) {
        parts.push({ kind: 'pictures-unseen', reason: 'refused', sequence: parts.length, entryId: entry.id, entrySeq: entry.seq, contentIndex: message.content.length + 1 });
      }
      if (message.stopReason === 'error' && message.errorMessage) {
        // 文字先取上游失败的结构化载荷（主进程按这次调用的传输事实铸的，见 laneVendorFailureText）；
        // 没有才用 pi 的展示串。瞬时 / 故障两样事实照旧读 pi 的 errorMessage、溢出判据与输出截断诊断。
        parts.push({ kind: 'error', text: laneVendorFailureText(message) ?? message.errorMessage, sequence: parts.length,
          entryId: entry.id, entrySeq: entry.seq, contentIndex: message.content.length,
          ...(facts.isTransientError?.(message) ? { transient: true as const } : {}),
          ...(recoveredErrors.has(entry.id) ? { recovered: true as const } : {}),
          ...faultField(laneAssistantFaultOf(message.errorMessage, facts.isContextOverflow?.(message) ?? false, laneOutputTruncatedOf(message))) });
      } else if (message.stopReason === 'length') {
        parts.push({ kind: 'error', text: '', sequence: parts.length,
          entryId: entry.id, entrySeq: entry.seq, contentIndex: message.content.length,
          fault: { kind: 'output-truncated' } });
      }
      continue;
    }
    if (message.role === 'toolResult') {
      if (message.details && typeof message.details === 'object' && 'imageUnsupportedByModel' in message.details) {
        parts.push({ kind: 'pictures-unseen', reason: 'unsupported', sequence: parts.length, entryId: entry.id, entrySeq: entry.seq, contentIndex: 0 });
      }
      collectDraftCardLinks(draftCards, message);
      // 正文与信封合并回同一次 toolCallId 的那一行（ACP ToolCall 一行语义，无双轨成对段）。
      const nextAction = laneToolNextActionOf(message.details);
      const text = textOf(message.content);
      const failure = laneToolFailureOf(message.details) ?? (message.isError && facts.toolInputFailure
        ? facts.toolInputFailure({ toolName: message.toolName, toolCallId: message.toolCallId, text,
          args: toolCallArgsOf(parts, toolIndexById, message.toolCallId) })
        : undefined);
      const content = toolContentOf(text);
      const status = message.isError ? 'failed' : 'completed';
      const stopOutcome = message.isError && message.details && typeof message.details === 'object'
        && 'stopOutcome' in message.details && message.details.stopOutcome;
      const metaPatch: LaneToolMeta = {
        ...(stopOutcome === 'stopped' || stopOutcome === 'check' ? { stopOutcome } : {}),
        resultEntryId: entry.id,
        resultEntrySeq: entry.seq,
        ...(nextAction ? { nextAction } : {}),
        ...(failure ? { failure } : {}),
      };
      const existingIndex = toolIndexById.get(message.toolCallId);
      const existingPart = existingIndex === undefined ? undefined : parts[existingIndex];
      if (existingPart?.kind === 'tool') {
        parts[existingIndex!] = {
          ...existingPart,
          toolCall: withLaneToolMeta(
            { ...existingPart.toolCall, status, content },
            metaPatch,
          ),
        };
      } else {
        const orphan: ToolCall = withLaneToolMeta(
          {
            toolCallId: message.toolCallId,
            title: message.toolName,
            name: message.toolName,
            kind: toolKindOf(message.toolName),
            status,
            content,
          },
          { ...metaPatch, resultOnly: true },
        );
        toolIndexById.set(message.toolCallId, parts.length);
        parts.push({ sequence: parts.length, entryId: entry.id, entrySeq: entry.seq, contentIndex: 0, kind: 'tool', toolCall: orphan });
      }
    }
  }
  // 流式中的那条助手消息还没落成 entry。它接在转录末尾，用同一套编号继续往下走——
  // 落定之后它变成一条真 entry，段的相对顺序一个字都不会变。
  const streaming = snapshot.operation?.streamingMessage;
  if (streaming) {
    const nextSeq = (snapshot.transcript.at(-1)?.seq ?? 0) + 1;
    pushAssistantParts(streaming, nextSeq, true, runningToolCallIds, parts, toolIndexById, draftCards);
  }
  for (const tool of running) {
    const index = tool.note ? toolIndexById.get(tool.toolCallId) : undefined;
    const part = index === undefined ? undefined : parts[index];
    if (part?.kind === 'tool') parts[index!] = { ...part, toolCall: withLaneToolMeta(part.toolCall, { progressNote: tool.note }) };
  }
  const usage = snapshot.stats.usage;
  const walk = walkUsage(snapshot);
  // 重试三元组原样带出来。**不换算成百分比、不算倒计时**：那两件事各有一个更靠近用户的
  // 归宿（渲染层每帧自己算），在这里先算一遍就是第二个真相，而它会和屏幕差半秒。
  const retry = snapshot.operation?.retry;
  return {
    ...(legacy ? { legacy } : {}),
    lane: snapshot.lane,
    ...(snapshot.configuration.model.provider && snapshot.configuration.model.modelId
      ? { model: { ...snapshot.configuration.model } } : {}),
    parts,
    running: snapshot.operation !== null,
    ...(snapshot.operation?.id ? { operationId: snapshot.operation.id } : {}),
    ...(retry ? { retry: { attempt: retry.attempt, maxAttempts: retry.maxAttempts,
      nextAttemptAt: retry.nextAttemptAt } } : {}),
    ...(snapshot.operation?.compacting ? { compacting: true } : {}),
    ...(pending ? { pending } : {}),
    queues: projectQueues(snapshot),
    usage: {
      inputTokens: usage.input,
      outputTokens: usage.output,
      // 缓存两列原样带出来，不并进 `inputTokens`（理由在 `LaneUsage` 的注释里）。
      cacheReadTokens: usage.cacheRead,
      cacheWriteTokens: usage.cacheWrite,
      totalTokens: usage.totalTokens,
      // 持久会话按各次请求的历史依据汇总。一次性请求没有会话。
      ...(snapshot.stats.chatCosts ?? { cost: costMetric(snapshot, facts.pricing, walk.sawSettledTurn) }),
      context: facts.context ?? NOT_MEASURED,
      reasoningTokens: reasoningMetric(facts.supportedThinkingLevels, walk),
    },
    thinking: projectThinking(snapshot, facts.supportedThinkingLevels),
  };
}

/** A one-shot response has no session. Reuse the same native-message projection and accounting. */
export function projectSingleShotResponse(message: AssistantMessage, facts: LaneModelFacts): LaneProjection {
  return projectLaneSnapshot({
    lane: 'single-shot',
    // This local ordinal is projection identity only; it is never saved or admitted to a user lane.
    transcript: [{ type: 'message', id: 'single-shot', parentId: null, seq: 1,
      timestamp: message.timestamp, message }],
    tipId: null, operation: null, queues: [], faulted: false,
    configuration: { model: { provider: message.provider, modelId: message.model }, thinkingLevel: 'off', activeToolNames: [] },
    stats: { messageCount: 1, usage: message.usage },
  }, facts);
}

/**
 * 推往渲染层 IPC 的投影裁剪（唯一边界）：已完成（`status === 'completed'`）的 ACP `ToolCall.content`
 * 是给模型读的大段 JSON / 原文，渲染层对成功工具完全不读正文（只用 `toolCallId` / `name` / `status` / `_meta.nomi.nextAction`）；
 * 失败工具（`status === 'failed'`）照留 `content` 与 `_meta.nomi.failure` 信封供本地化错误文案和排障使用。
 */
export function trimLaneProjectionForIpc(projection: LaneProjection): LaneProjection {
  let changed = false;
  const parts = projection.parts.map((part) => {
    if (part.kind !== 'tool' || part.toolCall.status !== 'completed' || !part.toolCall.content?.length) return part;
    changed = true;
    const { content: _content, ...rest } = part.toolCall;
    return { ...part, toolCall: rest };
  });
  return changed ? { ...projection, parts } : projection;
}

export function trimWorkspaceProjectionForIpc(projection: LaneWorkspaceProjection): LaneWorkspaceProjection {
  const active = trimLaneProjectionForIpc(projection.active);
  return active === projection.active ? projection : { ...projection, active };
}
