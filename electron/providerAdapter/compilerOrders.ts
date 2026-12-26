// 读文档写说明卡时每叫一次文本模型：先记一单再发，和正式生成同一套账（ProductionRun）。
import { createHash } from "node:crypto";
import { placeAppOrder, type AppOrderOutcome } from "../productionRun/appOrder";
import { AppTaskAlreadyClaimedError } from "../productionRun/appSpendDecision";
import type { CompilerLanguageModel } from "./compiler";

/** `nth` 是这个模型的第几次尝试。同一次接入重启后走到同一次尝试：答过的直接用上次的回答，没有下文的不再发。 */
export type CompileOrders = (
  attempt: { modelKey: string; nth: number; compiler: CompilerLanguageModel; signal: AbortSignal },
  send: () => Promise<{ text: string }>,
) => Promise<AppOrderOutcome<{ text: string }>>;

export function compileOrders(runId: string): CompileOrders {
  return async ({ modelKey, nth, compiler, signal }, send) => {
    const identity = createHash("sha256").update(JSON.stringify([runId, modelKey, nth])).digest("hex").slice(0, 32);
    const outcome = await placeAppOrder({
      operationId: `adapter-compile-${identity}`, signal,
      request: { vendor: compiler.providerId, model: compiler.modelId, kind: "chat", prompt: "", params: {}, source: { kind: "adapter-compile" } },
    }, send);
    if (outcome.kind === "unknown" && outcome.error instanceof AppTaskAlreadyClaimedError) {
      return { kind: "unknown", error: new Error("An earlier request to read this model's documentation has no known outcome, so it was not sent again") };
    }
    return outcome;
  };
}
