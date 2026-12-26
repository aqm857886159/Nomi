// 不属于任何项目的一单（试跑脚本、读说明、查参考、拆片子）：先在账上记好再发，回来只有三种结局，调用方照着走，不各自猜。
import type { RunTaskFn } from "../capabilityCore/core";
import type { TaskRequest, TaskResult } from "../runtime";
import { endedBeforeAcceptance } from "../shared/productionSubmissionActions";
import { AppTaskAlreadyClaimedError, claimAppTask } from "./appSpendDecision";
import type { SubmissionIntentReceipt } from "./submissionIntent";

/** 只有前两种能接着换一条路再发；不知道成没成就停在这里，不替他再花一次。 */
export type AppOrderOutcome<T> =
  | { kind: "answered"; reply: T }
  /** 确知对方没收：没写出去、当场被拒，或者他没点头（`error` 是 SubmissionDeclinedError）。 */
  | { kind: "not-accepted"; error: unknown }
  | { kind: "unknown"; error: unknown };

/** 已经领到手的一单：发出去，把「发没发成、对方收没收」按它自己的账归成三种结局。 */
export async function settleOrder<T>(
  task: { submit: (dispatch: RunTaskFn) => Promise<unknown>; receipt: () => SubmissionIntentReceipt },
  run: (...sent: Parameters<RunTaskFn>) => Promise<{ reply: T; result: Pick<TaskResult, "id" | "kind" | "status" | "assets" | "raw"> }>,
): Promise<AppOrderOutcome<T>> {
  let settled: { ok: true; reply: T } | { ok: false; error: unknown } | undefined;
  let failure: unknown;
  try {
    await task.submit(async (...sent) => {
      try {
        const { reply, result } = await run(...sent);
        settled = { ok: true, reply };
        return result;
      } catch (error) {
        settled = { ok: false, error };
        throw error;
      }
    });
  } catch (error) { failure = error; }
  // 对方已经答了：记账收尾没成，也不该把花了钱的回答扔掉。
  if (settled?.ok) return { kind: "answered", reply: settled.reply };
  const neverAccepted = !settled || endedBeforeAcceptance(task.receipt());
  return { kind: neverAccepted ? "not-accepted" : "unknown", error: settled ? settled.error : failure };
}

/** 同一个 `operationId` 只发一次：再来就看上次的结局，回答还留在账上的直接用。 */
export async function placeAppOrder<T>(
  order: { operationId: string; request: Parameters<typeof claimAppTask>[1]; signal?: AbortSignal },
  send: () => Promise<T>,
): Promise<AppOrderOutcome<T>> {
  let task: ReturnType<typeof claimAppTask>;
  try { task = claimAppTask(order.operationId, order.request); }
  catch (error) {
    if (!(error instanceof AppTaskAlreadyClaimedError)) return { kind: "not-accepted", error };
    const kept = error.receipt.result?.raw;
    if (kept !== undefined) return { kind: "answered", reply: kept as T };
    return { kind: endedBeforeAcceptance(error.receipt) ? "not-accepted" : "unknown", error };
  }
  return settleOrder({ ...task, submit: (dispatch) => task.submit(dispatch, () => !order.signal?.aborted) }, async (approved, admission) => {
    const request = approved.request as TaskRequest;
    await admission.spendGate({ nodeId: String(request.extras?.nodeId ?? ""), vendorKey: approved.vendor, modelKey: order.request.model, request });
    const reply = await send();
    return { reply, result: { id: order.operationId, kind: request.kind, status: "succeeded", assets: [], raw: reply } };
  });
}
