import { landingShotList } from "../productionRun/landingFailureCopy";
import type { RunHint } from "./mcpToolResultsRunHints";
import { desktopT } from "../desktopStrings";

export type ResultLocale = "zh-CN" | "en";

type Ctx = { locale: ResultLocale };
type LandingRef = { index?: unknown; title?: unknown };

export type UserStopFacts = { sent: LandingRef[]; notSent: LandingRef[] };

/** 用户停下（暂停 / 取消）的这一批的逐镜事实（投影 `stopped`，和落地失败同一份逐镜分类）。没有 = 不是用户停的 / 不是一批生成。 */
export function userStopFacts(value: Record<string, unknown>): UserStopFacts | null {
  const stopped =
    value.stopped && typeof value.stopped === "object" && !Array.isArray(value.stopped)
      ? (value.stopped as Record<string, unknown>)
      : {};
  const sent = Array.isArray(stopped.sent) ? (stopped.sent as LandingRef[]) : null;
  const notSent = Array.isArray(stopped.notSent) ? (stopped.notSent as LandingRef[]) : null;
  if (!sent || !notSent || sent.length + notSent.length === 0) return null;
  return { sent, notSent };
}

/** 用户停下这一批之后那一句（债 b：按真实段数说）。 */
export function userStopLine(ctx: Ctx, facts: UserStopFacts): string {
  if (facts.notSent.length === 0) {
    return desktopT("run.allSent", { count: facts.sent.length }, ctx.locale);
  }
  return desktopT("run.someSent", { sentCount: facts.sent.length, notSentCount: facts.notSent.length, shots: landingShotList(ctx.locale, facts.notSent) }, ctx.locale);
}

export function userStopContinuation(ctx: Ctx, action: string, facts: UserStopFacts): string | null {
  return action === "pause" && facts.notSent.length > 0
    ? desktopT("run.resume", {}, ctx.locale)
    : null;
}

export function userStopNextActions(hintAction: string | undefined, facts: UserStopFacts | null): string[] {
  return hintAction && !(facts && facts.notSent.length === 0) ? [hintAction] : [];
}

export function userStopDetails(
  ctx: Ctx,
  action: string,
  facts: UserStopFacts | null,
  hintAction?: string,
): {
  line: string | null;
  continuation: string | null;
  stoppedShots: { sent: number; notSent: number } | null;
  nextActions: string[];
} {
  return {
    line: facts ? userStopLine(ctx, facts) : null,
    continuation: facts ? userStopContinuation(ctx, action, facts) : null,
    stoppedShots: facts ? { sent: facts.sent.length, notSent: facts.notSent.length } : null,
    nextActions: userStopNextActions(hintAction, facts),
  };
}

export function userStopDetailsForValue(
  ctx: Ctx,
  value: Record<string, unknown>,
  enabled: boolean,
  action: string,
  hintAction?: string,
) {
  return userStopDetails(ctx, action, enabled ? userStopFacts(value) : null, hintAction);
}

export function userStopDetailsForRun(
  ctx: Ctx,
  value: Record<string, unknown>,
  stopReason: string,
  hintAction?: string,
) {
  return userStopDetailsForValue(
    ctx,
    value,
    stopReason === "user_paused" || stopReason === "user_cancelled",
    stopReason === "user_paused" ? "pause" : "cancel",
    hintAction,
  );
}

export function unsubmittedStopLine(ctx: Ctx, action: string, hasFacts: boolean): string | null {
  return action === "pause" && !hasFacts
    ? desktopT("run.unsubmitted", {}, ctx.locale)
    : null;
}

export function userStopDetailsForControl(
  ctx: Ctx,
  value: Record<string, unknown>,
  action: string,
  hintAction?: string,
) {
  return userStopDetailsForValue(ctx, value, action === "pause" || action === "cancel", action, hintAction);
}

export function userStopTextLines(
  ctx: Ctx,
  details: ReturnType<typeof userStopDetails>,
  hint: RunHint | undefined,
): string[] {
  return [
    details.line,
    details.stoppedShots ? details.continuation : hint ? desktopT(hint.next, hint.values, ctx.locale) : null,
  ].filter((line): line is string => Boolean(line));
}
