// 不属于任何项目的一单（试跑脚本、读说明、查参考）：先在账上记好再发，回来只有三种结局，调用方照着走，不各自猜。
import type { TaskRequest } from "../runtime";
import { endedBeforeAcceptance } from "../shared/productionSubmissionActions";
import { AppTaskAlreadyClaimedError, claimAppTask } from "./appSpendDecision";
import type { AppSpendRequest, AppSpendSource } from "./submissionIntent";

/** 只有前两种能接着换一条路再发；不知道成没成就停在这里，不替他再花一次。 */
export type AppOrderOutcome<T> =
  | { kind: "answered"; reply: T }
  /** 确知对方没收：没写出去、当场被拒，或者他没点头（`error` 是 SubmissionDeclinedError）。 */
  | { kind: "not-accepted"; error: unknown }
  | { kind: "unknown"; error: unknown };

/** 同一个 `operationId` 只发一次：再来就看上次的结局，回答还留在账上的直接用。 */
export async function placeAppOrder<T>(
  order: { operationId: string; request: AppSpendRequest & { source: AppSpendSource }; signal?: AbortSignal },
  send: () => Promise<T>,
): Promise<AppOrderOutcome<T>> {
  let task: ReturnType<typeof claimAppTask> | undefined;
  let settled: { ok: true; reply: T } | { ok: false; error: unknown } | undefined;
  let failure: unknown;
  try {
    task = claimAppTask(order.operationId, order.request);
    await task.submit(async (approved, admission) => {
      const vendor = approved.vendor;
      const request = approved.request as TaskRequest;
      await admission.spendGate({ nodeId: String(request.extras?.nodeId ?? ""), vendorKey: vendor, modelKey: order.request.model, request });
      try {
        const reply = await send();
        settled = { ok: true, reply };
        return { id: order.operationId, kind: request.kind, status: "succeeded", assets: [], raw: reply };
      } catch (error) {
        settled = { ok: false, error };
        throw error;
      }
    }, () => !order.signal?.aborted);
  } catch (error) { failure = error; }
  // 对方已经答了：记账收尾没成，也不该把花了钱的回答扔掉。
  if (settled?.ok) return { kind: "answered", reply: settled.reply };
  if (failure instanceof AppTaskAlreadyClaimedError) {
    const kept = failure.receipt.result?.raw;
    if (kept !== undefined) return { kind: "answered", reply: kept as T };
    return { kind: endedBeforeAcceptance(failure.receipt) ? "not-accepted" : "unknown", error: failure };
  }
  const neverAccepted = !settled || (!!task && endedBeforeAcceptance(task.receipt()));
  return { kind: neverAccepted ? "not-accepted" : "unknown", error: settled ? settled.error : failure };
}
