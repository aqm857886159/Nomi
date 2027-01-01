// 停一份生成之后「哪几笔撤不回、哪几笔真没发、哪几笔说不清」，以及怎么说：只有这一份。
// 画布草稿（`productionGenerationOperationStore.cancel`）和文稿分镜 / 画布单镜（`storyboardRuns`）都用它。

import type { LaneActionOutcome } from "./agentLane/laneToolNextAction";

/** 停的那一刻数到的一笔。同一镜连出两版就是两条，镜号相同。 */
export type StoppedShot = Readonly<{
  shotId: string;
  /** 分镜表里第几镜。参考卡、已经删掉的行没有。 */
  number?: number;
  name?: string;
  /** 这一镜的画面图（首帧这一类；同一镜的片子是另一笔）。 */
  frame?: true;
  /** 行或卡已经删了，这一笔还在。 */
  removed?: true;
}>;

/**
 * `alreadySent` 撤不回，照常出、照常扣；`notSent` 一下都没交、也不会再交；
 * `unclear` 收没收下说不清：不许说停了，也不许说没花钱。
 */
export type GenerationStop = Readonly<{
  alreadySent: readonly StoppedShot[];
  notSent: readonly StoppedShot[];
  unclear?: readonly StoppedShot[];
  note: string;
}>;

const NOTHING_SENT = "Nothing had been sent to the provider. No shot will be submitted and nothing was charged.";
const SOME_SENT = "Shots in alreadySent were already submitted to the provider: they cannot be recalled, they finish (or have finished) and are billed. Never tell the user these were stopped.";
const UNCLEAR = "For the shots in unclear the provider may have received the request: they may still finish and be billed. Say it is unclear; ask the user to check the provider dashboard. Do not generate them again.";

export function generationStopOf(found: Readonly<{ sent: readonly StoppedShot[]; notSent: readonly StoppedShot[]; unclear?: readonly StoppedShot[] }>): GenerationStop {
  const unclear = found.unclear ?? [];
  const note = found.sent.length + unclear.length === 0 ? NOTHING_SENT : [
    ...(found.sent.length ? [SOME_SENT] : []),
    ...(unclear.length ? [UNCLEAR] : []),
    ...(found.notSent.length ? [`Shots in notSent were never submitted and will not be${unclear.length ? "" : ", and cost nothing"}.`] : []),
  ].join(" ");
  return { alreadySent: found.sent, notSent: found.notSent, ...(unclear.length ? { unclear } : {}), note };
}

function wordsFor(shot: StoppedShot): string {
  const card = shot.number !== undefined ? `shot ${shot.number}` : shot.name ? `"${shot.name}"` : "a card";
  return `${shot.frame ? `the frame image of ${card}` : card}${shot.removed ? " (since removed from the storyboard)" : ""}`;
}

/** 有号的归在一起，同一镜两笔写明几笔；画面图、参考卡和删掉的各自点名。 */
function named(shots: readonly StoppedShot[]): string {
  const count = new Map<string, number>();
  for (const shot of shots) count.set(wordsFor(shot), (count.get(wordsFor(shot)) ?? 0) + 1);
  const once = [...count].map(([words, times]) => times === 1 ? words : `${words} (${times} generations)`);
  const numbered = once.filter((words) => words.startsWith("shot "));
  return [...(numbered.length ? [`shot ${numbered.map((words) => words.slice(5)).join(", ")}`] : []),
    ...once.filter((words) => !words.startsWith("shot "))].join(", ");
}

const capitalized = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);

/** 停完那句给助手看的话。一笔都没停着、也没在跑，就照实说没有可停的。 */
export function stopSentence(stop: Pick<GenerationStop, "alreadySent" | "notSent" | "unclear">): string {
  const unclear = stop.unclear ?? [];
  const sentences = [
    ...(stop.alreadySent.length ? [`Not stopped: ${named(stop.alreadySent)} already sent to the provider, cannot be recalled and will still be billed.`] : []),
    ...(unclear.length ? [`Unclear: ${named(unclear)}. The provider may have received it; it may still finish and be billed. Ask the user to check the provider dashboard.`] : []),
    ...(stop.notSent.length ? [`${stop.alreadySent.length || unclear.length ? "" : "Stopped. "}${capitalized(named(stop.notSent))} was never sent and will not be.`] : []),
  ];
  return sentences.join(" ") || "Nothing was generating or waiting to be sent, so there was nothing to stop.";
}

/** 同一份事实给聊天那一行：停住了、停了一部分、没停住、本来没在跑、说不准。 */
export function stopResult(stop: Pick<GenerationStop, "alreadySent" | "notSent" | "unclear">): Extract<LaneActionOutcome, "done" | "partly_stopped" | "not_stopped" | "nothing_running" | "unknown"> {
  if (stop.alreadySent.length + (stop.unclear?.length ?? 0) === 0) return stop.notSent.length ? "done" : "nothing_running";
  if (stop.notSent.length) return "partly_stopped";
  return stop.alreadySent.length ? "not_stopped" : "unknown";
}

/** 分镜表里的一行。`number` = 第几镜；参考卡没有号，只有名字。 */
type StoryboardRow = Readonly<{ shotId: string; number?: number; name?: string }>;

/** 落卡时写在卡上的身份：哪份分镜、哪一行、是不是画面图。窗口读画布上的卡、主进程读已删的卡，都按这一条认。 */
export function storyboardCardIdentity(meta: Readonly<Record<string, unknown>> | undefined): Readonly<{ designId?: string; shotId?: string; frame?: true }> {
  const text = (value: unknown) => typeof value === "string" && value ? value : undefined;
  const designId = text(meta?.storyboardDesignId);
  const shotId = text(meta?.shotId) ?? text(meta?.anchorId);
  return { ...(designId ? { designId } : {}), ...(shotId ? { shotId } : {}),
    ...(meta?.storyboardKeyframe === true || text(meta?.storyboardFrameId) ? { frame: true as const } : {}) };
}

/** 画布上属于这份分镜的一张卡，以及窗口知道的它那几次生成。 */
export type StoryboardCard = Readonly<{
  nodeId: string;
  /** 这张卡出的是哪一行：镜头或参考卡的稳定号。认不出 = 缺。 */
  shotId?: string;
  name?: string;
  frame?: true;
  /** 窗口队列里还没了结的那几次（运行记录号）。 */
  queued: readonly string[];
  /** 卡上最近一次生成的运行记录号。 */
  lastRun?: string;
  hasResult: boolean;
}>;

/** 问窗口「这份分镜现在有哪几行、画布上有哪几张卡」。 */
export const STORYBOARD_CARDS_OP = "storyboard.cards";

/** `design` 空 = 项目里没有这份分镜（卡可能还在画布上）。`missing` = 点名问的卡里，画布上已经没有的。 */
export type StoryboardCardsReply = Readonly<{
  design: Readonly<{ designId: string; documentId: string; rows: readonly StoryboardRow[] }> | null;
  cards: readonly StoryboardCard[];
  missing: readonly string[];
}>;
