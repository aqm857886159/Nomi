// 一次拆解要花钱的那几单：每镜读一次图，有声音再转写一次。
//
// 发什么在问价之前就定死（模型、参数、逐镜的提示词），之后只把占位换成刚抽出来的帧和音轨——
// 报过价的是哪一份，发出去的就是哪一份。上次已经读到的镜直接用，不进这次的次数，也不再花一次钱。
//
// 问不问他归 `askForAppBatch`（2026-10-18 用户拍板「短片不弹，长片才弹」）；每单怎么记账、断了怎么接归 `openAppBatch`。
import { firstString, isJsonRecord, parseLooseJsonObject } from "../jsonUtils";
import { runTask, type TaskRequest, type TaskResult } from "../runtime";
import { readProject } from "../projects/repository";
import { answeredSubmissionFailure } from "../outboundDispatchEvidence";
import { openAppBatch, previewAppBatch, type AppBatchOrder } from "../productionRun/appBatch";
import type { AppOrderOutcome } from "../productionRun/appOrder";
import { quoteBeforeCut, type AppBatchOrigin } from "../productionRun/appSpendDecision";
import { desktopT } from "../i18n";
import { awaitedMediaToken } from "../shared/canvas/approvedRequest";
import { stripNomiErrorCode, tagNomiError } from "../shared/nomiErrorCodes";
import { resolveVisionLeg } from "./deconstructVisionLeg";
import { hasTimedAnswer, resolveTranscribeLeg, runTranscription, transcribeLanguage, transcriptSourceOf } from "./understanding";

type ModelIdentity = { vendorKey: string; modelKey: string };

export const DECONSTRUCT_MAX_TOKENS = 4000;

const frameToken = (shot: number, nth: number): string => awaitedMediaToken(`shot-${shot}-frame-${nth}`, "image");
const AUDIO_TOKEN = awaitedMediaToken("audio-track", "audio");

/** 模型读这一镜回的那段 JSON（文本任务的 raw 是 OpenAI choices 形状）；读不出来 = null。 */
export function shotReadingOf({ raw }: Pick<TaskResult, "raw">): Record<string, unknown> | null {
  const first = isJsonRecord(raw) && Array.isArray(raw.choices) ? raw.choices[0] : null;
  const message = isJsonRecord(first) ? first.message : null;
  return parseLooseJsonObject(isJsonRecord(message) ? firstString(message.content) : "");
}

/** 取项目名给卡上那一行（读不到就不显示，绝不编一个）。 */
function projectNameOf(projectId: string): string | undefined {
  try {
    const record = readProject(projectId);
    const name = typeof record?.name === "string" ? record.name.trim() : "";
    return name || undefined;
  } catch {
    return undefined;
  }
}

export type DeconstructBatch = {
  /** 半路上不能再往下发的原因；有了它，后面的镜都不发。 */
  readonly broken: Error | null;
  readShot(index: number, frameUrls: readonly string[]): Promise<AppOrderOutcome<TaskResult>>;
  transcribe(audioUrl: string): Promise<AppOrderOutcome<TaskResult>>;
};

/** 发出去了、没等到回话的那一单：先说清可能已经扣过，再给原话。带码，顶上那一行按全软件同一套话说。 */
async function plainly(sent: Promise<AppOrderOutcome<TaskResult>>): Promise<AppOrderOutcome<TaskResult>> {
  const outcome = await sent;
  // 对方答了、只是这份回答用不上（片子里没人说话）：不是「没等到」，照原话说。
  if (outcome.kind !== "unknown" || answeredSubmissionFailure(outcome.error)) return outcome;
  const detail = outcome.error instanceof Error ? outcome.error.message : String(outcome.error);
  return { kind: "unknown", error: new Error(tagNomiError("submission-unknown", desktopT("deconstruct.answerLost", { detail: stripNomiErrorCode(detail) })), { cause: outcome.error }) };
}

type DeconstructPlan = {
  projectId: string;
  /** 这次拆解挂在哪张分镜表上：同一张表断了重来，接着用它已经读到的。 */
  nodeId: string;
  videoUrl: string;
  vision: ModelIdentity;
  /** 没有音轨、没有能转写的模型、已经有现成的字幕 → null，这次不转写。 */
  transcribe: ModelIdentity | null;
  shots: ReadonlyArray<{ index: number; prompt: string; frameSeconds: readonly number[] }>;
  /** 他点名重拆的镜：上次读到过也重读一次。 */
  again: boolean;
  signal: AbortSignal;
};

/** 读一镜、听一遍各发什么。报价和真发都从这里出；键的先后也进账本的单号，动了顺序，已经答过的会被当成新的一单重买。 */
const readingRequest = (modelKey: string, projectId: string, prompt: string, frames: readonly string[]): TaskRequest =>
  ({ kind: "image_to_prompt", prompt, extras: { projectId, modelKey, temperature: 0.2, maxTokens: DECONSTRUCT_MAX_TOKENS, referenceImages: frames } });
const transcribeRequest = (modelKey: string, projectId: string): TaskRequest =>
  ({ kind: "transcribe", prompt: "", extras: { projectId, modelKey, language: transcribeLanguage(), file: AUDIO_TOKEN } });

/** 首拆按钮的只读问价：用谁读、用谁听和真拆同一次解析，不发模型请求，也不动视频。 */
export function estimateDeconstruction(asked: { vision?: unknown; visionPreferred?: unknown; transcribe?: Parameters<typeof resolveTranscribeLeg>[0] }) {
  const vision = resolveVisionLeg({ requested: asked.vision, preferred: asked.visionPreferred });
  const transcribe = resolveTranscribeLeg(asked.transcribe);
  return quoteBeforeCut(
    { ...vision, request: readingRequest(vision.modelKey, "", "", []) },
    transcribe && { ...transcribe, request: transcribeRequest(transcribe.modelKey, "") },
  );
}

function deconstructOrders(input: DeconstructPlan) {
  const { projectId, nodeId, vision, transcribe } = input;
  const { fingerprint } = transcriptSourceOf(projectId, input.videoUrl);
  const orders: AppBatchOrder[] = input.shots.map(({ index, prompt, frameSeconds }) => {
    const tokens = frameSeconds.map((_, nth) => frameToken(index, nth));
    return {
      key: `shot-${index}`, role: "vision", ...vision,
      approved: {
        requests: [readingRequest(vision.modelKey, projectId, prompt, tokens)],
        awaits: tokens.map((token) => ({ token, from: `shot-${index}`, gives: "frame" as const })),
      },
      basis: [fingerprint, ...frameSeconds.map(String)],
      again: input.again,
      readable: (reply) => shotReadingOf(reply) !== null,
    };
  });
  if (transcribe) orders.push({
    key: "transcribe", role: "transcribe", ...transcribe,
    approved: {
      requests: [transcribeRequest(transcribe.modelKey, projectId)],
      awaits: [{ token: AUDIO_TOKEN, from: "audio-track", gives: "media" }],
    },
    basis: [fingerprint],
    readable: (reply) => hasTimedAnswer(reply.raw),
  });
  return { scope: ["deconstruct", projectId, nodeId], orders, signal: input.signal };
}

export function quoteDeconstructBatch(input: DeconstructPlan) {
  return previewAppBatch(deconstructOrders(input));
}

/** 摆出这一批、翻旧账、按次数问他一次。没点头 = null，一单都不发。 */
export async function openDeconstructBatch(input: DeconstructPlan & {
  origin: AppBatchOrigin;
  resumeQuoteId?: string;
  count: { quoted: (calls: number) => void; admitted: () => void };
  onSpeechDetail?: (detail: string) => void;
}): Promise<DeconstructBatch | null> {
  const { projectId, nodeId, origin, count, resumeQuoteId } = input;
  const batch = await openAppBatch({
    ...deconstructOrders(input), origin, projectId, projectName: projectNameOf(projectId), nodeId, resumeQuoteId, count,
    run: (payload, admission, options) => payload.request.kind === "transcribe"
      ? runTranscription(payload, admission, options, { onDetail: input.onSpeechDetail, signal: input.signal })
      : runTask(payload, admission, { ...options, resendTurnedAway: false }),
  });
  return batch && {
    get broken() { return batch.broken; },
    readShot: (index, frameUrls) => plainly(batch.send(`shot-${index}`, Object.fromEntries(frameUrls.map((url, nth) => [frameToken(index, nth), url])))),
    transcribe: (audioUrl) => plainly(batch.send("transcribe", { [AUDIO_TOKEN]: audioUrl })),
  };
}
