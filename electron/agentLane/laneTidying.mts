// Agent lane · 什么时候把前面的对话整理成要点，整理时创作者等不等。
//
// 平时发过的内容一个字不改：供应商按「开头和上次一样」便宜算钱，改一处，后面全按原价重算。
// 快到线时才动手，而且一次做完：先把后来又读过的旧读数清掉，够用就不整理；不够，就在后台先把要点写好，
// 到线那一刻直接换上。一口气读过了线、还没来得及写的，清掉旧读数退得回来就接着答，不让他停下来等。
// 换上时片子现状从项目里重读一遍放回去，不靠要点转述。
// 到没到线由 `laneContextMeter` 说，从哪一句切、怎么写进对话文件是 pi 的。
import { randomUUID } from 'node:crypto';
import type { StreamFn } from '@earendil-works/pi-agent-core';
import type { Api, Model, RetryPolicy } from '@earendil-works/pi-ai';
import {
  estimateTokens, type CompactionResult, type CompactionSettings, type SessionBeforeCompactEvent, type SessionEntry, type SettingsManager,
} from '@earendil-works/pi-coding-agent';
import { logWarn } from '../logging/logger.js';
import { isLaneFilmStateMessage, LANE_FILM_STATE_TYPE } from '../shared/agentLane/laneInputMessage.js';
import { clearReads, dropOldestPictures, readsInContext, staleReads, summarizeLaneConversation } from './laneContextBudget.mjs';
import { estimateTextTokens, foldable, recentTail, type LaneContextMeter, type LaneContextRow } from './laneContextMeter.mjs';
import { awaitWithAbortSignal } from './laneInputAdmission.mjs';
import { pricingBasisOf } from './laneModelProvider.mjs';
import type { OpenLaneOptions } from './laneRuntimePort.js';
import type { LaneSession } from './laneSession.mjs';
import { takeLaneToolFailure, type LaneExecutableTool } from './laneTools.mjs';
import { isFeaturePaused } from '../update/pausedFeatures.js';

type Preparation = SessionBeforeCompactEvent['preparation'];
type PrepareCompaction = (branch: SessionEntry[], settings: ReturnType<SettingsManager['getCompactionSettings']>) => Preparation | undefined;

/** pi 自己整理前就是用它选「收起哪一段」，只是没从包入口交出来；挪了位置，`laneTidying.test.ts` 第一条就红。 */
export async function loadPrepareCompaction(): Promise<PrepareCompaction> {
  const module = await import(new URL('./core/compaction/compaction.js', import.meta.resolve('@earendil-works/pi-coding-agent')).href) as { prepareCompaction: PrepareCompaction };
  return module.prepareCompaction;
}

/** 片子现状就是这两样：画布上有什么、时间轴上怎么排。都不带参数，读的是整份。 */
const FILM_READS = ['look_at_canvas', 'read_timeline'] as const;
const FILM_STATE_HEADING = 'The project as it is right now, read again after the notes above. It outranks anything the notes say about the project.';

/** 提前量：离线还有一成时开始准备，清完至少再退一成才算够用。 */
const HEADROOM = 0.1;
/** 收起来的不到半成就不值得动：换来的地方抵不过重算一遍的钱，下一步又会到线。 */
const WORTHWHILE = 0.05;

interface Draft {
  /** 从对话停在这一条时写起。之后说的话都在它后面，换上要点时原样留着。 */
  readonly tip: string | null;
  readonly work: Promise<CompactionResult | undefined>;
  readonly controller: AbortController;
}

const tokensOf = (rows: readonly LaneContextRow[]) => rows.reduce((sum, row) => sum + row.tokens, 0);

export function createLaneTidying(deps: {
  laneName: string;
  session: LaneSession;
  options: OpenLaneOptions;
  model: Model<Api>;
  meter: LaneContextMeter;
  streamFn: StreamFn;
  retry: RetryPolicy;
  tools: () => readonly LaneExecutableTool[];
  /** 创作者按了停，这一轮正在收尾。 */
  stopped: () => boolean;
  /** 这一轮里整理已经没做成过一次：他说下一句之前不再自己试，助手每走一步都试就是每一步都让他等、花他的钱。 */
  failed: () => boolean;
  publish: () => void;
}) {
  const { laneName, session, options, model, meter } = deps;
  const pricing = pricingBasisOf(options.model);
  let draft: Draft | undefined;
  let closed = false;

  /** 到没到线由我们的量法说，pi 每次要决定时来问，只收一个「现在就整理」或「还不用」，以及从哪里起原样留着（按它自己的数法换算）。 */
  function settings() {
    const { rows, total } = meter.read();
    const { tidyAt, line, capacity, keep } = meter.limits();
    const { reach, cut } = recentTail(rows, keep);
    const over = !deps.failed() && total > line && tokensOf(foldable(rows, cut)) >= capacity * WORTHWHILE;
    return {
      enabled: tidyAt !== 'off' && !isFeaturePaused('tidy'),
      reserveTokens: over ? model.contextWindow : 0,
      keepRecentTokens: rows.slice(reach).reduce((sum, { messages }) => sum + messages.reduce((part, message) => part + estimateTokens(message), 0), 0),
    } satisfies CompactionSettings;
  }

  const write = (preparation: Preparation, signal: AbortSignal, customInstructions?: string) => summarizeLaneConversation({
    session, model, options, streamFn: deps.streamFn, retry: deps.retry,
    event: { preparation, signal, ...(customInstructions === undefined ? {} : { customInstructions }) },
  });

  /** 提前写好的那份还作不作数：写它以后又整理过、或改过要点，就不作数了。 */
  function draftHolds({ tip }: Draft): boolean {
    const branch = session.manager.getBranch();
    const start = branch.findIndex(({ id }) => id === tip);
    return start !== -1 && !branch.slice(start + 1).some(({ type }) => type === 'compaction');
  }

  function dropDraft(): void {
    draft?.controller.abort();
    draft = undefined;
  }

  function startDraft(): void {
    // 写坏的那次也占着位置：同一段对话不在后台反复花钱，到线时再正经写一次。
    if (closed || deps.stopped() || deps.failed() || isFeaturePaused('tidy') || (draft && draftHolds(draft))) return;
    dropDraft();
    const tip = session.getTipId();
    const controller = new AbortController();
    const work = (async () => {
      const preparation = (await loadPrepareCompaction())(session.manager.getBranch(), settings());
      if (!preparation) return undefined;
      const { usage, ...written } = await write(preparation, controller.signal);
      controller.signal.throwIfAborted();
      // 写完就记账，用没用上都已经花了；换上时不再带这笔。
      if (usage) await session.appendUsage('compaction', model, usage, { pricing, tipId: tip });
      deps.publish();
      return written;
    })().catch((error: unknown) => {
      if (!controller.signal.aborted) logWarn('agent', 'lane-tidy-draft-failed', { lane: laneName }, error);
      return undefined;
    });
    draft = { tip, work, controller };
  }

  const staleIds = () => new Set(staleReads(session, options.tools).map(({ id }) => id));
  /** 换上这份要点以后，还原样留着的那些。 */
  const keptBy = ({ firstKeptEntryId }: CompactionResult): readonly LaneContextRow[] => {
    const { rows } = meter.read();
    return rows.slice(rows.findIndex(({ id }) => id === firstKeptEntryId));
  };
  /** 换上以后多大。留下的那段里过期的读数会顺手一起清，不算。 */
  const sizeAfter = (result: CompactionResult): number => {
    const { head, scale } = meter.read();
    const stale = staleIds();
    return head + scale * estimateTextTokens(result.summary) + tokensOf(keptBy(result).filter(({ id }) => !stale.has(id)));
  };

  /** 提前写好的那份换上以后够不够用；不够就当没写过。正在写就等它写完，不另写一份。 */
  async function takeDraft(signal: AbortSignal): Promise<CompactionResult | undefined> {
    const taken = draft && draftHolds(draft) ? draft : undefined;
    const written = taken && await awaitWithAbortSignal(taken.work, signal);
    if (!written || !draftHolds(taken)) return undefined;
    const { line, capacity } = meter.limits();
    return sizeAfter(written) < line - capacity * HEADROOM ? written : undefined;
  }

  /** 把片子现状从项目里重读一遍，放在留下的话后面。读不出来不耽误整理：助手要用时自己会再读。 */
  async function putFilmBack(result: CompactionResult, signal: AbortSignal): Promise<void> {
    const { line } = meter.limits();
    const kept = keptBy(result);
    for (const { id, messages } of kept) if (messages.some(isLaneFilmStateMessage)) await session.appendContextEdit(id, null);
    const keptIds = new Set(kept.map(({ id }) => id));
    const alreadyThere = new Set(readsInContext(session, options.tools).filter(({ id }) => keptIds.has(id)).map(({ text }) => text));
    let room = Math.min(line / 10, (line - sizeAfter(result)) / 2) / meter.read().scale;
    const parts: string[] = [];
    for (const name of FILM_READS) {
      const tool = deps.tools().find((candidate) => candidate.name === name);
      if (!tool) continue;
      const callId = randomUUID();
      try {
        const { content } = await tool.execute(callId, {}, signal);
        const text = content.map((part) => (part.type === 'text' ? part.text : '')).join('');
        if (alreadyThere.has(text)) continue;
        const cost = estimateTextTokens(text);
        parts.push(cost <= room ? `${name}:\n${text}` : `${name}: too long to repeat here. Call it when you need it.`);
        if (cost <= room) room -= cost;
      } catch (error) {
        takeLaneToolFailure(callId);
        if (signal.aborted) throw error;
        logWarn('agent', 'lane-tidy-film-read-failed', { lane: laneName, tool: name }, error);
      }
    }
    signal.throwIfAborted();
    if (parts.length) {
      await session.appendMessage({
        role: 'custom', customType: LANE_FILM_STATE_TYPE, display: false, timestamp: Date.now(),
        content: [FILM_STATE_HEADING, ...parts].join('\n\n'),
      });
    }
  }

  return {
    settings,
    /** 对话文件里刚多了一条：要不要清旧读数、要不要开始准备要点。 */
    afterMessage: async (): Promise<void> => {
      await dropOldestPictures(session);
      const { rows, total } = meter.read();
      const { tidyAt, line, capacity, keep } = meter.limits();
      const auto = tidyAt !== 'off';
      if (total < (auto ? line - capacity * HEADROOM : line)) return;
      const stale = staleIds();
      const saved = tokensOf(rows.filter(({ id }) => stale.has(id)));
      const enough = (left: number) => left < line - 2 * capacity * HEADROOM;
      // 一下就过了线、手里又没有写好的：清完能退回线下就先清了接着答，要点留到后台写。
      const jumped = total > line && total - saved <= line && (deps.failed() || !draft || !draftHolds(draft));
      if (saved >= capacity * WORTHWHILE && (!auto || jumped || enough(total - saved))) await clearReads(session, staleReads(session, options.tools));
      if (!auto || enough(total - saved)) return;
      // 收起来也腾不出多少（刚说完的那一条自己就占了大半）时先不写：写了到线也用不上，白花一次。
      const now = meter.read();
      if (enough(now.total - tokensOf(foldable(now.rows, recentTail(now.rows, keep).cut)))) startDraft();
    },
    /** pi 说该整理了（到线、装不下、或创作者点了「现在整理」）：交出要点，并把片子现状放回去。 */
    summarize: async ({ preparation, customInstructions, signal }: SessionBeforeCompactEvent): Promise<CompactionResult> => {
      // 停用时走「摘要没写成」那条老路：这次不整理，原话都在，话照样往下聊。
      if (isFeaturePaused('tidy')) throw new Error('Tidying is paused.');
      // 他特意交代了要记住什么：提前写的那份里没有这句，不能用。
      if (customInstructions) dropDraft();
      const ready = await takeDraft(signal);
      const result = ready ? { ...ready, tokensBefore: preparation.tokensBefore } : await write(preparation, signal, customInstructions);
      signal.throwIfAborted();
      dropDraft();
      // 换要点时开头本来就要重算，留下的那段里过期的读数顺手一起清。
      const kept = new Set(keptBy(result).map(({ id }) => id));
      await clearReads(session, staleReads(session, options.tools).filter(({ id }) => kept.has(id)));
      await putFilmBack(result, signal);
      return result;
    },
    /** 创作者改了「装到多少自动整理」。 */
    choiceChanged: (): void => {
      if (meter.limits().tidyAt === 'off') dropDraft();
    },
    /** 按停以后一次请求也不多：正写着的那份一起停。 */
    stop: dropDraft,
    dispose: (): void => {
      closed = true;
      dropDraft();
    },
  };
}
