import type { GeneratePresentationOutcome } from "../productionGenerationPresentation";
import type { LeftOutShot } from "../agentCapabilities/generationShotScope";
import type { ResolveBlocker } from "../videoCapabilities/planResolver";

export type GenerationRunOutcome = "started" | "declined" | "nothing-to-run" | "unavailable";

/** 照常落下、但发不出去的一镜。 */
export type StoryboardUnavailableShot = Readonly<{ shotId: string; field: string; reason: string; allowedValues: readonly string[] }>;

export type StoryboardPresentResult =
  | { status: "presented"; designId: string; shotIds: readonly string[]; decision: GenerationRunOutcome; operations?: string[]; unavailableShots?: readonly StoryboardUnavailableShot[];
    /** 点了名、这一次没摆上的镜和原因；`shotIds` 里不含它们。 */ leftOut?: readonly LeftOutShot[] }
  | { status: "blocked"; designId: string; shotIds: readonly string[]; blocker: ResolveBlocker };

export function generateUserDecisionOfRunOutcome(outcome: GenerationRunOutcome): GenerateUserDecision | undefined {
  if (outcome === "started") return { outcome: "approved" };
  if (outcome === "declined") return { outcome: "declined" };
  return undefined;
}

// `generate` 的结果里「用户在那张报价卡上到底做了什么」这一格——端口写、回执读，形状只有这一份。
//
// 三种都是**成功形状**（2026-09-22 裁决 A）：没有任何东西坏了。错误形状会让模型重试、进熔断、
// 向用户报「出错了」——对一个「他说不」或「他想先改一下」，三样都是错的。

export const GENERATE_USER_DECISION_KEY = "userDecision";

/** 报价卡开着时他打了字：只说事实，他的话在下一条消息里（带着画面和附件），抄一遍模型就会当成两个要求。 */
export const WROTE_INSTEAD_OF_DECIDING = "He did not decide on the priced card; he wrote something instead, and it is the next message. Whatever it says, it does not approve that card: only a new generate call can ask him again.";

export type GenerateUserDecision =
  /** 文稿方案（分镜编辑器那张整份确认框）：点了开拍。 */
  | Readonly<{ outcome: "approved" }>
  /** 文稿方案：点了取消。 */
  | Readonly<{ outcome: "declined" }>
  /**
   * 付费卡（逐镜，2026-09-30）：这一次出价关了——每一镜都决定了，或者他点了 ×。每一镜的结局都在 `shots` 里，
   * 是宿主给的那一个值（`generationPresentationOutcome`），回执只渲染它。
   */
  | Readonly<{ outcome: "card_closed"; shots: GeneratePresentationOutcome }>
  /** 卡待决时他打了字：这一次出价收回，计划留着。他的话是紧跟着的下一条消息，这里不抄。付费卡那条路同时带上逐镜结局。 */
  | Readonly<{ outcome: "redirected"; shots?: GeneratePresentationOutcome }>;

function presentationOutcomeOf(value: unknown): GeneratePresentationOutcome | undefined {
  if (!value || typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  const ids = (key: string) => Array.isArray(record[key]) && (record[key] as unknown[]).every((id) => typeof id === "string");
  const undecided = Array.isArray(record.undecided) && (record.undecided as unknown[]).every((entry) => Boolean(entry)
    && typeof (entry as { shotId?: unknown }).shotId === "string" && typeof (entry as { reason?: unknown }).reason === "string");
  return typeof record.closedBy === "string" && ids("generating") && ids("failedBeforeSending") && ids("removed") && ids("takenByCanvas") && undecided
    ? value as GeneratePresentationOutcome
    : undefined;
}

export function generateUserDecisionOf(result: unknown): GenerateUserDecision | undefined {
  if (!result || typeof result !== "object") return undefined;
  const value = (result as Record<string, unknown>)[GENERATE_USER_DECISION_KEY];
  if (!value || typeof value !== "object") return undefined;
  const outcome = (value as { outcome?: unknown }).outcome;
  if (outcome === "approved" || outcome === "declined") return { outcome };
  const shots = presentationOutcomeOf((value as { shots?: unknown }).shots);
  if (outcome === "card_closed") return shots ? { outcome, shots } : undefined;
  return outcome === "redirected" ? { outcome, ...(shots ? { shots } : {}) } : undefined;
}
