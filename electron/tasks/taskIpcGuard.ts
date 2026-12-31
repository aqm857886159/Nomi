import { ApimartGenerationProviderError } from "../capabilityCore/apimartGenerationErrors";
import { SAMPLE_FINAL_MODE_ID } from "../shared/videoCapabilities/sampleMode";
import { providerExplicitlyRejected } from "../outboundDispatchEvidence";
import { failureAlreadyRecorded } from "../events/vendorCallTraceFailures";
// S4-2:VendorRequestError 的 structured 经 base64 标记穿 IPC(rejection 只剩 message 字符串);
// 顺带补「创建即失败」的 vendor.call.completed(failed) 事件(执行器记过的不重记;成功/轮询终态在执行器内记)。
export async function runTaskIpcGuard<T>(payload: unknown, thunk: () => Promise<T>): Promise<T> {
  try {
    return await thunk();
  } catch (error) {
    const { VendorRequestError, encodeVendorErrorMessage } = await import("../vendor/vendorHttp");
    // The catalog adapter adds call context around the same request. Other wrappers
    // describe a separate outcome (for example, an unconfirmed submission).
    const vendorError = error instanceof ApimartGenerationProviderError ? error.cause : error;
    if (vendorError instanceof VendorRequestError) {
      const { traceVendorCompleted } = await import("../events/vendorCallTrace");
      const extras = (payload as { request?: { extras?: Record<string, unknown> } })?.request?.extras || {};
      if (!failureAlreadyRecorded(vendorError)) {
        traceVendorCompleted(String(extras.projectId || ""), {
          runId: `failed-${Math.random().toString(36).slice(2, 10)}`,
          ...(extras.nodeId ? { nodeId: String(extras.nodeId) } : {}),
          status: "failed",
          assetCount: 0,
          error: vendorError.structured,
        });
      }
      // 仅将本次明确拒绝的成片档位交给诊断。无任务号必须有响应证据，不能从报错文案猜。
      const selection = extras.archetype as { id?: unknown; modeId?: unknown } | undefined;
      const answer = vendorError.providerAnswer;
      if (selection?.modeId === SAMPLE_FINAL_MODE_ID && typeof selection.id === "string"
        && typeof extras.resolution === "string" && vendorError.structured.method === "POST"
        && answer?.httpStatus === 400 && answer.taskIdReturned === false && providerExplicitlyRejected(vendorError)) {
        const { encodeStructuredErrorMessage } = await import("../vendor/vendorHttp");
        const rejectedFinal = { archetypeId: selection.id, resolution: extras.resolution };
        throw new Error(encodeStructuredErrorMessage({ ...vendorError.structured, rejectedFinal }, vendorError.message), { cause: error });
      }
      throw new Error(encodeVendorErrorMessage(vendorError), { cause: error });
    }
    const code = error && typeof error === "object" && typeof (error as { code?: unknown }).code === "string"
      ? (error as { code: string }).code : undefined;
    const reason = error && typeof error === "object" && typeof (error as { reason?: unknown }).reason === "string"
      ? (error as { reason: string }).reason : undefined;
    if (code && reason) {
      const { encodeStructuredErrorMessage } = await import("../vendor/vendorHttp");
      throw new Error(encodeStructuredErrorMessage({ code, reason }, error instanceof Error ? error.message : String(error)), { cause: error });
    }
    throw error;
  }
}
