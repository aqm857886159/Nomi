// 试跑脚本的每一单：用和正式生成同一套账（ProductionRun）记，先记再发。
import { randomUUID } from "node:crypto";
import { desktopT } from "../i18n";
import { providerExplicitlyRejected } from "../outboundDispatchEvidence";
import { claimAppTask } from "../productionRun/appSpendDecision";
import { SubmissionDeclinedError } from "../productionRun/submissionIntent";
import { SubmissionNotDispatchedError } from "../productionRun/submissionOutbox";
import type { ScriptAdmission } from "./customCallAdmission";
import type { ProfileKind } from "./types";

/** 那一下「测试运行」批的是第一单。脚本还要再下一单就停下来问；上一单被对方明确拒了、或根本没发出去，换个写法重来仍算第一单。 */
export function scriptTrialAdmission(input: { runId: string; vendorKey: string; modelKey: string; taskKind: ProfileKind }): ScriptAdmission {
  let orders = 0;
  let priorOutcomeUnknown = false;
  return {
    kind: "per-request",
    async sendBilled(send, signal) {
      const nth = ++orders;
      const task = claimAppTask(`script-trial-${input.runId}-${randomUUID()}`, {
        vendor: input.vendorKey, model: input.modelKey, kind: input.taskKind, prompt: "", params: {},
        source: { kind: "script-trial", nth }, ...(priorOutcomeUnknown ? { priorOutcomeUnknown } : {}),
      });
      type Reply = Awaited<ReturnType<typeof send>>;
      const outcome: { settled?: { ok: true; reply: Reply } | { ok: false; failure: unknown } } = {};
      try {
        await task.submit(async ({ request }, admission) => {
          await admission.spendGate({ nodeId: String(request.extras?.nodeId ?? ""), vendorKey: input.vendorKey, modelKey: input.modelKey, request });
          try { outcome.settled = { ok: true, reply: await send() }; }
          catch (failure) { outcome.settled = { ok: false, failure }; throw failure; }
          return { id: String(request.extras?.nodeId ?? ""), kind: request.kind, status: "succeeded", assets: [], raw: null };
        }, () => !signal.aborted);
      } catch (error) {
        if (outcome.settled?.ok) return outcome.settled.reply; // 对方已经答了，记账收尾没成不该把结果扔掉
        if (error instanceof SubmissionDeclinedError) {
          orders -= 1;
          throw new Error(desktopT("customCall.trialOrderNotSent"));
        }
        const failure = outcome.settled ? outcome.settled.failure : error;
        if (error instanceof SubmissionNotDispatchedError || providerExplicitlyRejected(failure)) orders -= 1;
        else priorOutcomeUnknown = true;
        throw failure;
      }
      if (!outcome.settled?.ok) throw new Error("Script trial finished without a reply");
      return outcome.settled.reply;
    },
  };
}
