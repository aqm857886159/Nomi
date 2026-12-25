// 「同一个工具连着失败」的计数器（从 laneHost 抽出来，2026-09-17）。
//
// 它解决的真实摩擦：模型收到一句读不懂的错误就把一模一样的调用再发一遍，六次。上游 pi 没有这条
// 规则（它假设错误正文足够可行动），我们两边都做：正文可行动（laneToolContract）**且**连续失败有上限。
//
// 「连续」的定义只在这一个文件里：**这个工具**成功一次、或者用户又说了一句话（被模型读到），计数归零。
// 最后那条是 2026-09-17 真机复现后加的——此前熔断只认工具结果，用户照着 Agent 的建议去点开文稿页也
// 救不回来，整条会话的 read_script 就此报废（`docs/lessons/capability-bound-to-component-lifecycle-reports-stale.md`）。
// 用户动作是回合边界：他既然又开口，就该让工具重新试一次；再撞满阈值照样拦。
//
// ── 2026-09-22：每个工具各记各的 ──
//
// 真实模型 18 句实测（`docs/evidence/2026-09-21-askback-real-model/`）把上一版的三个洞一次照全了。
// 拿那 121 次调用重放旧计数器：**整轮只有一次摸到 3**，而 `draft_shots` 在 A3 那一轮连错 7 次。
// 三个洞：
//   ① **墙的身份取自失败正文的首行**，而首行里有 id、镜头数、字段值——同一堵墙每次长得不一样
//      （A6：`draft_shots` 连着撞，首行在「Validation failed…」与「The generation action…」之间来回）。
//   ② **一个槽位**：换个工具就把上一堵墙的计数冲掉（A3 的 27 次调用在三个工具之间来回）。
//   ③ **任何一次成功都清零**，包括一次无关的读。A3 seq 30 的 `list_models` 成功把 `draft_shots`
//      连撞两次的计数抹平了，于是它又撞了两次——一次读成功不证明那堵墙倒了。
// 当时的修法是按「工具 + 失败码 + 出错字段路径」分桶，每桶一个计数。
//
// ── 2026-11-09：止损按「这个工具自上次成功以来失败了几次」计，不再按码 / 字段分桶 ──
//
// 分桶让「每次换一个错字段」永远摸不到 3：10 次失败、10 个桶、熔断一次不跳（免费复现：一回合 11 次模型请求）。
// 换错字段不是进展——这个工具一次都没做成。所以止损只认一件事：**这个工具**上次成功之后连着失败了几次。
// ② ③ 照旧堵着（每个工具一个计数；只有它自己成功才清零）；① 不复存在（计数根本不认正文）。
// 码、字段路径、合法值只留作诊断：拒收正文和转提问的选项照旧用它们，计数不看。
// 连续改错不同字段的有限自纠也会在同参第 2 次或渐进第 5 次停下转提问——这是 2026-11-09 用户拍板接受的取舍。
//
// 一条助手消息是一次纠错机会。等同一工具在该消息中的结果收齐，才知道能否发出警告：
// 任一次成功都重置，否则有失败才记一次，每种参数也只记一次。政策拒绝等只结清调用，不改变连败。
// 触发熔断（同参 2 次或渐进 5 次）之后模型还发这个工具 = 无视了「这一轮别再发」：宿主当场结束这一轮（`laneHost.mts` 的回合预算，
// 下一次模型请求不再发出）。墙不再无限地产生「不执行」的立即结果。
export const LANE_IDENTICAL_FAILURE_BLOCK = 2;
export const LANE_PROGRESSIVE_FAILURE_BLOCK = 5;

import type { TimelineFailureRecord } from "../shared/agentLane/timelineFailureRecord.js";

/** 一次失败的诊断事实（`LaneToolPublicFailure` 的子集，不 import 它以免把 zod 那条链拖进来）。 */
export type LaneFailureIdentity = Readonly<{
  code?: string;
  issues?: readonly { readonly path: string }[];
  allowed?: readonly string[];
  /** 起草期被拒的闭合原因：只拿码去报遥测（认墙仍按码 + 字段路径，不按它）。 */
  problem?: { readonly code: string };
  /** 我们自己失败记录多记的两格（闭合词表）；认墙不看它。 */
  record?: TimelineFailureRecord;
}>;

type FailureStatus = Readonly<{
  /** 这个工具是否已经触发连续失败拦截（同参 2 次或渐进 5 次）；到了就给出模型看到的那句拦截理由。 */
  block(toolName: string): { reason: string } | null;
  /**
   * 撞满之后那一次**转提问**要带的两个数：这是第几次、上次拒收给的合法值是哪些。
   * `undefined` = 现在没有撞满的连败，这次提问是模型自己要问的（不该盖上「试了 N 次」那句话）。
   */
  exhausted(): { attempts: number; allowed?: readonly string[] } | undefined;
}>;

export type LaneFailureBatch = FailureStatus & Readonly<{
  /** 每次调用回报一次。只有同工具的最后一条回执能触发警告。 */
  note(toolName: string, isError: boolean, failure?: LaneFailureIdentity | readonly string[], args?: unknown): number;
  /** 没有可计次的结果。若同组此前的失败在此刻触发警告，交给这条回执。 */
  skip(toolName: string): string | undefined;
  /** 中断等情况下，未执行的调用按中性结算，已收到的结果仍然生效。 */
  finish(): void;
}>;

export type LaneRepeatedFailureTracker = FailureStatus & Readonly<{
  /** 一条助手消息的完整调用列表，保留重复的工具名。 */
  forMessage(toolNames: readonly string[]): LaneFailureBatch;
  /** 用户发话即清零连败。原批次仍须接收回执，但不再计次。 */
  reset(): void;
}>;

/** 第三个位置也收一份裸的合法值清单（测试和老调用方的写法）。 */
function identityOf(failure: LaneFailureIdentity | readonly string[] | undefined): LaneFailureIdentity | undefined {
  if (failure === undefined) return undefined;
  return Array.isArray(failure) ? { allowed: failure as readonly string[] } : failure as LaneFailureIdentity;
}

function stableArgsValue(value: unknown, seen: WeakSet<object>): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return '[Circular]';
  seen.add(value);
  if (Array.isArray(value)) return value.map((item) => stableArgsValue(item, seen));
  const record = value as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(record).sort()) {
    const entry = record[key];
    if (entry !== undefined) sorted[key] = stableArgsValue(entry, seen);
  }
  return sorted;
}

function stableArgsKey(args: unknown): string {
  try {
    return JSON.stringify(stableArgsValue(args, new WeakSet())) ?? 'undefined';
  } catch {
    return String(args);
  }
}

type ToolFailureStreak = {
  count: number;
  allowed?: readonly string[];
  argCounts: Map<string, number>;
  identicalWall: boolean;
};

type BatchTool = {
  remaining: number;
  outcome: 'neutral' | 'failure' | 'success';
  args: Set<string>;
  allowed?: readonly string[];
};

export function createLaneRepeatedFailureTracker(): LaneRepeatedFailureTracker {
  const streaks = new Map<string, ToolFailureStreak>();
  // Insertion order records which blocked tool tripped most recently; deleting/re-adding keeps
  // attribution intact when a different unblocked tool fails next.
  const blockedOrder = new Set<string>();
  const isBlocked = (streak: ToolFailureStreak | undefined): boolean =>
    Boolean(streak && (streak.identicalWall || streak.count >= LANE_PROGRESSIVE_FAILURE_BLOCK));

  const status: FailureStatus = {
    block(toolName) {
      const streak = streaks.get(toolName);
      if (!streak || !isBlocked(streak)) return null;
      const { count, allowed, identicalWall } = streak;
      const head = identicalWall
        ? `${toolName} has failed ${LANE_IDENTICAL_FAILURE_BLOCK} times with identical arguments since it last succeeded.`
        : `${toolName} has failed ${count} times in a row since it last succeeded.`;
      return {
        // 2026-09-21：这句话原来的收尾是「换条路，或者跟用户说清是什么挡住了」。
        // 「跟用户说清」在真机上落成的是一段散文，用户读完仍然不知道该回什么——
        // 而此刻缺的恰恰是**一个他答得上来的问题**。所以撞满之后的下一步点名 `ask_user`：
        // 拒收信里那几个合法值直接就是选项，用户点一下这条路就通了。
        // 2026-11-09：再发一次这个工具这一轮就结束（宿主不再发下一次模型请求），这句话要事先说到。
        reason: `${head} `
          + 'Do not send it again in this turn: one more call to it ends this turn at once. '
          + 'It becomes available again after the user\'s next message. '
          + 'Either take a different route — a different tool, a narrower scope, values re-read from the current state — '
          + 'or, when the thing you cannot get right is something only the user can decide, ask him with ask_user'
          + (allowed && allowed.length > 0
            ? `, offering the values this call would accept: ${allowed.slice(0, 4).join(', ')}.`
            : ', offering the two to four answers you would choose between.'),
      };
    },
    exhausted() {
      let lastBlocked: string | undefined;
      for (const name of blockedOrder) lastBlocked = name;
      if (!lastBlocked) return undefined;
      const streak = streaks.get(lastBlocked);
      if (!streak || !isBlocked(streak)) return undefined;
      return { attempts: streak.count, ...(streak.allowed && streak.allowed.length > 0 ? { allowed: streak.allowed } : {}) };
    },
  };

  // 打字回答或改口时，原调用还在等回执。只有结批才能关闭槽位，用户输入只划分连败计数。
  let streakEpoch = 0;
  let activeBatch: LaneFailureBatch | undefined;
  function forMessage(toolNames: readonly string[]): LaneFailureBatch {
    activeBatch?.finish();
    const batchEpoch = streakEpoch;
    const tools = new Map<string, BatchTool>();
    for (const name of toolNames) {
      const tool = tools.get(name);
      if (tool) tool.remaining += 1;
      else tools.set(name, { remaining: 1, outcome: 'neutral', args: new Set() });
    }

    function consume(name: string) {
      const tool = tools.get(name);
      if (!tool || !tool.remaining) throw new Error('Unexpected tool result outside its assistant message');
      tool.remaining -= 1;
      return tool;
    }

    function commit(name: string, tool: BatchTool) {
      if (batchEpoch !== streakEpoch || tool.outcome !== 'failure') return 0;
      const previous = streaks.get(name);
      const count = (previous?.count ?? 0) + 1;
      if (tool.remaining) return count;

      const argCounts = previous?.argCounts ?? new Map<string, number>();
      let identicalWall = previous?.identicalWall ?? false;
      for (const key of tool.args) {
        const times = (argCounts.get(key) ?? 0) + 1;
        argCounts.set(key, times);
        if (times >= LANE_IDENTICAL_FAILURE_BLOCK) identicalWall = true;
      }
      const next = { count, argCounts, identicalWall, allowed: tool.allowed ?? previous?.allowed };
      streaks.set(name, next);
      if (isBlocked(next)) {
        blockedOrder.delete(name);
        blockedOrder.add(name);
      }
      return count;
    }

    activeBatch = Object.freeze<LaneFailureBatch>({
      ...status,
      note(name, isError, failure, args) {
        const tool = consume(name);
        if (!isError) {
          tool.outcome = 'success';
          streaks.delete(name);
          blockedOrder.delete(name);
        } else if (tool.outcome !== 'success') {
          tool.outcome = 'failure';
          const allowed = identityOf(failure)?.allowed;
          if (allowed?.length) tool.allowed = allowed;
          if (args !== undefined) tool.args.add(stableArgsKey(args));
        }
        return commit(name, tool);
      },
      skip(name) {
        const tool = consume(name);
        if (tool.remaining || tool.outcome !== 'failure') return;
        commit(name, tool);
        return status.block(name)?.reason;
      },
      finish() {
        for (const [name, tool] of tools) {
          if (!tool.remaining) continue;
          tool.remaining = 0;
          commit(name, tool);
        }
      },
    });
    return activeBatch;
  }

  return Object.freeze({
    ...status,
    forMessage,
    reset() {
      streakEpoch += 1;
      streaks.clear();
      blockedOrder.clear();
    },
  });
}
