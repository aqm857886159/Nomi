// 读文档写说明卡时每叫一次文本模型：先记一单再发，和正式生成同一套账（ProductionRun）。
import { createHash, randomUUID } from "node:crypto";
import { AppTaskAlreadyClaimedError, claimAppTask } from "../productionRun/appSpendDecision";
import { endedBeforeAcceptance } from "../shared/productionSubmissionActions";
import type { CompilerLanguageModel } from "./compiler";

/** 一次尝试只有三种结局。只有前两种能接着换一个模型再试；不知道成没成就停在这里，不替他再花一次。 */
export type CompileAttemptOutcome =
  | { kind: "answered"; text: string }
  | { kind: "not-accepted"; error: unknown }
  | { kind: "unknown"; error: unknown };

/** `nth` 是这个模型的第几次尝试。同一次接入重启后走到同一次尝试：答过的直接用上次的回答，没有下文的不再发。 */
export type CompileOrders = (
  attempt: { modelKey: string; nth: number; compiler: CompilerLanguageModel; signal: AbortSignal },
  send: () => Promise<{ text: string }>,
) => Promise<CompileAttemptOutcome>;

export function compileOrders(runId: string): CompileOrders {
  return async ({ modelKey, nth, compiler, signal }, send) => {
    let failure: unknown;
    let task: ReturnType<typeof claimAppTask> | undefined;
    try {
      const identity = createHash("sha256").update(JSON.stringify([runId, modelKey, nth])).digest("hex").slice(0, 32);
      task = claimAppTask(`adapter-compile-${identity}`, {
        vendor: compiler.providerId, model: compiler.modelId, kind: "chat", prompt: "", params: {}, source: { kind: "adapter-compile" },
      });
      const answered = await task.submit(async ({ request }, admission) => {
        await admission.spendGate({ nodeId: String(request.extras?.nodeId ?? ""), vendorKey: compiler.providerId, modelKey: compiler.modelId, request });
        try {
          return { id: `compile-${randomUUID()}`, kind: "chat" as const, status: "succeeded" as const, assets: [], raw: await send() };
        } catch (error) {
          failure = error;
          throw error;
        }
      }, () => !signal.aborted);
      return { kind: "answered", text: (answered.raw as { text: string }).text };
    } catch (error) {
      if (error instanceof AppTaskAlreadyClaimedError) {
        const previous = error.receipt.result?.raw as { text?: string } | undefined;
        if (typeof previous?.text === "string") return { kind: "answered", text: previous.text };
        return endedBeforeAcceptance(error.receipt) ? { kind: "not-accepted", error }
          : { kind: "unknown", error: new Error("An earlier request to read this model's documentation has no known outcome, so it was not sent again") };
      }
      return { kind: task && endedBeforeAcceptance(task.receipt()) ? "not-accepted" : "unknown", error: failure ?? error };
    }
  };
}
