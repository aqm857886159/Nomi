// 供应商收了单、回了话，可结果以后再也问不到（没给任务号，或这个模型没配查询步）：花钱的单不能记成失败。
import { profileMediaTaskResult, profileResponseReceipt } from "../capabilityCore/generationOutputMaterializer";
import { desktopT } from "../i18n";
import { redactNetworkMessage } from "../networkErrorDetails";
import { runsLocally } from "../productionRun/runApprovedAdmission";
import { MISSING_TASK_ID_MESSAGE, tagNomiError } from "../shared/nomiErrorCodes";
import { isTerminalTaskStatus } from "../shared/contracts/taskStatus";
import type { HttpOperation, Mapping, Model, Vendor } from "../catalog/types";
import { profileAcceptanceIdentity, taskFailureMessageFromResponse } from "./responseParsing";
import { expectedMediaKind, readTaskResponse, requestEchoUrls } from "./taskResultReading";
import type { TaskRequest } from "../runtime";

/**
 * 要抛的那个错；问得到、明说失败、结果已在手、本机不花钱 → null。
 * 码是 `submission-unknown`（和「没等到答复」同一种）：提交账记成结果不明，再发先问人。
 * 必须在记「供应商已收」的回执之前问：回执一落，提交账就当交成了。
 */
export function unaskableAcceptance(input: {
  response: unknown; mapping?: Mapping; operation: HttpOperation; request: TaskRequest;
  wantedKind: Model["kind"]; vendor: Vendor; model: Model; apiKey: string;
}): Error | null {
  const { mapping, operation, request, vendor, model } = input;
  // 有号、有查询步 = 最常见的那条路：这里什么都不解。回执要尽早落盘，解读答复的活（可能抛错）留给回执之后。
  if (mapping?.query && profileAcceptanceIdentity(input.response, operation, "").taskId) return null;
  const answer = { response: input.response, operation, request, taskIdFallback: "", vendor };
  if (profileMediaTaskResult(answer)) return null;
  const { response, taskId, responseMapping } = profileResponseReceipt(answer);
  const { status, assetUrls } = readTaskResponse({ response, responseMapping, statusMapping: mapping?.statusMapping, wantedKind: expectedMediaKind(input.wantedKind), echoUrls: requestEchoUrls(request.extras), vendorKey: vendor.key });
  if (status === "failed" || assetUrls.length) return null;
  // 没有查询步时，下一轮不看 mapping 再读一遍这份答复（`settleNoQueryTask`）：那样读得出结果的，不算问不到。
  if (!mapping?.query && readTaskResponse({ response: input.response, responseMapping: null, statusMapping: undefined, wantedKind: expectedMediaKind(input.wantedKind) }).assetUrls.length) return null;
  // 有查询步：只差任务号。没有查询步：文字的答复本身就是结果；其余拿没拿到号都问不到。
  // 没有 mapping 的兜底提交连「下一步」都没有，什么状态词都救不回来。
  if (mapping?.query) {
    const moreToAsk = !isTerminalTaskStatus(status) || Boolean(mapping.result);
    if (taskId || !moreToAsk) return null;
  } else if (input.wantedKind === "text" || (mapping && isTerminalTaskStatus(status))) return null;
  // 问价放最后：它要读一遍目录，只有真要落「结果不明」时才读。本机跑的不花钱，照旧。
  if (runsLocally({ vendorKey: vendor.key, modelKey: model.modelKey, request })) return null;
  const said = redactNetworkMessage((taskFailureMessageFromResponse(response, responseMapping) || JSON.stringify(response) || "").replace(/\s+/g, " "), [input.apiKey], 240);
  return new Error(tagNomiError("submission-unknown", taskId
    ? `The provider accepted this but its result cannot be queried. ${desktopT("tasks.unaskableAccepted", { id: taskId.slice(0, 80), detail: said })}`
    : `${MISSING_TASK_ID_MESSAGE} ${desktopT("tasks.checkCreateEndpoint", { detail: said })}`));
}
