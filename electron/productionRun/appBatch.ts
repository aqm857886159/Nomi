// 一次点头要发很多单（拆一条片子：每镜读一次图，有声音再转写一次）。每单在软件自己的账本里各记一笔、各发一次；
// 问他只问一次，问的是「上次还没答到的那些」。断了重来，答过的直接用，不再花一次钱。
//
// 为什么一单一本小账、不是一批一本：账本每走一步都把整份 Run 存一遍，一百多单挂在同一本上会长到几十 MB、每走一步都卡一下。
import type { TaskRequest, TaskResult } from "../runtime";
import type { BoundIdempotencyKey } from "../shared/generationIdempotencyKey";
import { endedBeforeAcceptance } from "../shared/productionSubmissionActions";
import { appIntent, AppTaskAlreadyClaimedError, settleOrder, type AppOrderOutcome } from "./appOrder";
import { askForAppBatch, quoteAppBatch, type AppBatchLine, type AppBatchOrigin } from "./appSpendDecision";
import { stoppableAdmission, type TaskAdmission } from "./runApprovedAdmission";
import { SubmissionDeclinedError, type SubmissionIntentReceipt } from "./submissionIntent";

export type AppBatchOrder = Omit<AppBatchLine, "intentId" | "uncertainAttempt"> & {
  /** 请求模板之外、决定「是不是同一单」的东西：素材的内容指纹、抽哪几秒的帧。 */
  basis: readonly string[];
  /** 他点名要重来的这一单：上次答过也再发一次。 */
  again?: boolean;
  /** 账上留着的回答还读得出来、能直接用。 */
  readable: (reply: TaskResult) => boolean;
};

export type AppBatch = {
  /** 半路上不能再往下发的原因（价变了、账记不上）；有了它，后面的一单都不发。 */
  readonly broken: Error | null;
  send(key: string, files: Readonly<Record<string, string>>): Promise<AppOrderOutcome<TaskResult>>;
};

/** 同一单正在路上：连点两下、停了马上重来，都等它的结果，不另发一次。 */
const inFlight = new Map<string, Promise<AppOrderOutcome<TaskResult>>>();
/** 翻一本旧账约半毫秒，一百多本连着翻会卡住界面：每翻几本让一下。 */
const LOOKUPS_PER_TURN = 8;

/** `refusedAttempt`：上次答过、但他点名要重来的那一次。 */
type Entry = { order: AppBatchOrder; intent: ReturnType<typeof appIntent>; kept?: TaskResult; refusedAttempt?: string; uncertainAttempt?: string };

const asError = (error: unknown): Error => error instanceof Error ? error : new Error(String(error));

function keptAnswer(order: AppBatchOrder, receipt: SubmissionIntentReceipt | null): TaskResult | undefined {
  const reply = receipt?.result as TaskResult | undefined;
  return reply?.status === "succeeded" && order.readable(reply) ? reply : undefined;
}

/** 没等到回话和「回了但用不上」不同。重试若在本机被拦住，前次的疑问仍在。 */
function uncertainAttempt(receipt: SubmissionIntentReceipt | null): string | undefined {
  if (!receipt || receipt.result) return undefined;
  return receipt.accepted === "unknown" || (endedBeforeAcceptance(receipt) && receipt.request?.priorOutcomeUnknown)
    ? receipt.attemptId : undefined;
}

type AppBatchPlan = {
  scope: readonly string[];
  orders: readonly AppBatchOrder[];
  signal: AbortSignal;
};

async function readAppBatch(input: AppBatchPlan) {
  const entries = new Map<string, Entry>();
  for (const [index, order] of input.orders.entries()) {
    if (index % LOOKUPS_PER_TURN === LOOKUPS_PER_TURN - 1) await new Promise<void>((resolve) => { setImmediate(resolve); });
    input.signal.throwIfAborted();
    const intent = appIntent([...input.scope, JSON.stringify([order.vendorKey, order.modelKey, order.approved, order.basis])]);
    const receipt = intent.read();
    const kept = keptAnswer(order, receipt);
    entries.set(order.key, { order, intent, uncertainAttempt: uncertainAttempt(receipt),
      ...(kept ? order.again ? { refusedAttempt: receipt?.attemptId } : { kept } : {}) });
  }
  const unanswered = [...entries.values()].filter((entry) => !entry.kept)
    .map(({ order, intent, uncertainAttempt }) => ({ ...order, intentId: intent.intentId, uncertainAttempt }));
  return { entries, unanswered };
}

export async function previewAppBatch(input: AppBatchPlan) {
  return quoteAppBatch((await readAppBatch(input)).unanswered, "preview").preview;
}

/** 翻旧账、报价、问他。没点头 = null，一单都不发。 */
export async function openAppBatch(input: AppBatchPlan & {
  origin: AppBatchOrigin;
  projectId: string;
  projectName?: string;
  nodeId: string;
  resumeQuoteId?: string;
  /** 这次要发几单（问他之前就知道）；真过了闸的一单一单报。 */
  count: { quoted: (calls: number) => void; admitted: () => void };
  run: (payload: { vendor: string; request: TaskRequest }, admission: TaskAdmission, options: { idempotencyKey: BoundIdempotencyKey }) => Promise<TaskResult>;
}): Promise<AppBatch | null> {
  const { entries, unanswered } = await readAppBatch(input);
  input.count.quoted(unanswered.length);
  const { signal, origin, projectId, projectName, nodeId, resumeQuoteId } = input;
  signal.throwIfAborted();
  const agreement = await askForAppBatch({ origin, projectId, ...(projectName ? { projectName } : {}), nodeId, lines: unanswered, resumeQuoteId, signal });
  if (!agreement) return null;

  let broken: Error | null = null;
  /** 从这里到登记进 `inFlight` 没有任何等待：两下点击不会各领一单。 */
  const start = ({ order, intent, refusedAttempt }: Entry, files: Readonly<Record<string, string>>): Promise<AppOrderOutcome<TaskResult>> | AppOrderOutcome<TaskResult> => {
    if (signal.aborted || broken) return { kind: "not-accepted", error: broken ?? signal.reason };
    let claimed: Extract<ReturnType<typeof intent.claim>, { owned: true }>;
    try {
      const latest = intent.read();
      const answered = keptAnswer(order, latest);
      if (answered && latest?.attemptId !== refusedAttempt) return { kind: "answered", reply: answered };
      const claim = intent.claim(agreement.order(order.key, files, uncertainAttempt(latest)), latest?.attemptId);
      if (!claim.owned) return { kind: endedBeforeAcceptance(claim.receipt) ? "not-accepted" : "unknown", error: new AppTaskAlreadyClaimedError(claim.receipt) };
      claimed = claim;
    } catch (error) {
      broken = asError(error);
      return { kind: "not-accepted", error: broken };
    }
    const running = settleOrder<TaskResult>({
      submit: (dispatch) => intent.submit(claimed, dispatch, () => !signal.aborted, agreement),
      receipt: () => intent.current(claimed.job.jobId),
    }, async (approved, admission, options) => {
      const reply = await input.run({ vendor: approved.vendor, request: approved.request as TaskRequest }, stoppableAdmission(signal, admission, input.count.admitted), options);
      return { reply, result: reply };
    }).then((outcome): AppOrderOutcome<TaskResult> => {
      if (outcome.kind === "not-accepted" && outcome.error instanceof SubmissionDeclinedError && !signal.aborted) broken = outcome.error;
      const settled = outcome.kind === "answered" && outcome.reply.status !== "succeeded"
        ? { kind: "unknown" as const, error: new Error(outcome.reply.error || `Provider answered "${outcome.reply.status}"`) } : outcome;
      // 本机跑的没有「可能扣过」这回事。
      return settled.kind === "unknown" && agreement.isLocal(order.key) ? { ...settled, kind: "not-accepted" } : settled;
    }).finally(() => { inFlight.delete(intent.intentId); });
    inFlight.set(intent.intentId, running);
    return running;
  };

  return {
    get broken() { return broken; },
    send: async (key, files) => {
      const entry = entries.get(key);
      if (!entry) throw new Error(`"${key}" is not in this batch`);
      if (entry.kept) return { kind: "answered", reply: entry.kept };
      for (;;) {
        const running = inFlight.get(entry.intent.intentId);
        if (!running) return start(entry, files);
        const outcome = await running;
        // 它没发出去（那一次被停下了）：这次自己发。
        if (outcome.kind !== "not-accepted") return outcome;
      }
    },
  };
}
