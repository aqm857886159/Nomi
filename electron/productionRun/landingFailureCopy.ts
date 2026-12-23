import { desktopT } from "../desktopStrings";

// 「没放到画布上」那一句话（架构③：先落节点、再发请求）。回给 Agent 的工具结果里用——用户在 Codex / Claude 那边
// 读到的就是它，Nomi 不另加界面。只说真实状态：没放到画布上、这次没有发出生成请求、要做什么才能继续。
// 不对「花没花钱」下断言（界面不替账本说话）。

export type LandingFailureCopyInput = Readonly<{ code: string; projectName?: string }>;

export function landingFailureNotice(locale: "zh-CN" | "en", failure: LandingFailureCopyInput): string {
  const name = failure.projectName?.trim();
  const project = name ? desktopT("landing.title", { title: name }, locale) : desktopT("landing.unnamed", {}, locale);
  if (failure.code === "landing_lease_revoked") {
    return desktopT("landing.revoked", { project }, locale);
  }
  if (failure.code === "landing_project_not_open") {
    return desktopT("landing.notOpen", { project }, locale);
  }
  return desktopT("landing.retry", {}, locale);
}

export type LandingShotLabel = Readonly<{ index: number; title?: string }>;

export function landingShotList(locale: "zh-CN" | "en", shots: readonly { title?: unknown; index?: unknown }[]): string {
  return shots.map((shot) =>
    typeof shot.title === "string" && shot.title
      ? desktopT("landing.title", { title: shot.title }, locale)
      : desktopT("landing.index", { index: String(shot.index ?? "?") }, locale)
  ).join(desktopT("common.listSeparator", {}, locale));
}

/**
 * 开拍那一刻的逐镜说法（#1139 B1：按镜头算）：哪几镜已放到画布、开始生成，哪几镜没放上（没发）。
 * 这一句在入口当场回——调度器和供应商都还没跑（driveScheduler 是 fire-and-forget），所以**不说「已发出」**（第二轮复审）；
 * 没放上的那几镜确实 0 派发，「没有发出」那半句是真的。一镜都没放上时才说「这次没有发出生成请求」。不谈钱。
 */
export function landingOutcomeNotice(
  locale: "zh-CN" | "en",
  outcome: Readonly<{ placed: readonly LandingShotLabel[]; notPlaced: readonly LandingShotLabel[]; failure: LandingFailureCopyInput }>,
): string {
  if (outcome.placed.length === 0) return landingFailureNotice(locale, outcome.failure);
  const name = outcome.failure.projectName?.trim();
  return desktopT("landing.partial", {
    placedCount: outcome.placed.length,
    placed: landingShotList(locale, outcome.placed),
    notPlacedCount: outcome.notPlaced.length,
    notPlaced: landingShotList(locale, outcome.notPlaced),
    retry: name ? desktopT("landing.open", { name }, locale) : desktopT("landing.continue", {}, locale),
  }, locale);
}
