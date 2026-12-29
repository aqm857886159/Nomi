import { ignoreExpectedError } from "../shared/expectedError";

/** 等人决定没有时限。发起者取消只撤原问，晚到的点头不再交给调用方。 */
export async function waitForGenerationGateAnswer<T>(
  asked: Promise<T>,
  signal: AbortSignal | undefined,
  challengeId: string,
  requestRendererDecision: (channel: "generation.gate.withdraw", payload: { challengeId: string }) => Promise<unknown>,
): Promise<T | null> {
  if (!signal) return asked;
  let onAbort!: () => void;
  const abandoned = new Promise<null>((resolve) => {
    onAbort = () => resolve(null);
    if (signal.aborted) onAbort();
    else signal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    const result = await Promise.race([asked, abandoned]);
    if (!signal.aborted) return result;
    // 同一通道按序送达。撤回只认这一张，不能把刚晋升的下一张当成它。
    void requestRendererDecision("generation.gate.withdraw", { challengeId })
      .catch((error) => ignoreExpectedError("generation-gate-withdraw-unavailable", error));
    return null;
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}
