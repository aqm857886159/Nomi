// 试跑脚本的每一单：用和正式生成同一套账（ProductionRun）记，先记再发。
import { randomUUID } from "node:crypto";
import { desktopT } from "../i18n";
import { placeAppOrder } from "../productionRun/appOrder";
import { SubmissionDeclinedError } from "../productionRun/submissionIntent";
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
      const outcome = await placeAppOrder({
        operationId: `script-trial-${input.runId}-${randomUUID()}`, signal,
        request: { vendor: input.vendorKey, model: input.modelKey, kind: input.taskKind, prompt: "", params: {},
          source: { kind: "script-trial", nth }, ...(priorOutcomeUnknown ? { priorOutcomeUnknown } : {}) },
      }, send);
      if (outcome.kind === "answered") return outcome.reply;
      if (outcome.kind === "not-accepted") orders -= 1;
      else priorOutcomeUnknown = true;
      throw outcome.error instanceof SubmissionDeclinedError ? new Error(desktopT("customCall.trialOrderNotSent")) : outcome.error;
    },
  };
}
