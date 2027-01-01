import { ipcMain } from "electron";
import { assertTrustedSender } from "../ipcSenderGuard";
import { logWarn } from "../logging/logger";
import type { IntegrationSessionService } from "./integrationSession";
import { submittedComfySource } from "./comfySourceVendor";

function objectPayload(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid integration session request");
  return value as Record<string, unknown>;
}

/** Trusted renderer seam for credential entry and for starting the free self-check.
 * Secrets only cross this main-window IPC boundary and are never returned in its projections.
 *
 * `service` 必填：以前它是 optional、缺席时回落到单例零参兜底构造，于是整条 ComfyUI
 * 认证链拿不到运行时依赖而必炸且静默（2026-09-11 真机矩阵 §BUG-2）。装配处见
 * `integrationSessionRuntimeInstall.installIntegrationSessionRuntime`。 */
export function registerIntegrationSessionIpc(service: IntegrationSessionService): void {
  ipcMain.handle("nomi:integration-session:get", (event, raw: unknown) => {
    assertTrustedSender(event);
    const payload = objectPayload(raw);
    return service.get(String(payload.sessionId || ""));
  });
  ipcMain.handle("nomi:integration-session:comfyui:prepare", (event, raw: unknown) => {
    assertTrustedSender(event);
    const payload = objectPayload(raw);
    const vendorKey = String(payload.vendorKey || "").trim();
    const modelKey = typeof payload.modelKey === "string" && payload.modelKey.trim() ? payload.modelKey.trim() : undefined;
    const vendor = submittedComfySource(vendorKey, modelKey);
    const resume = payload.resume === undefined ? undefined : objectPayload(payload.resume);
    // 这是一次完整提交。会话收到所有字段才判断是否重试，不能先按地址借用另一份稿。
    return service.begin({
      kind: "comfyui-workflow",
      name: String(payload.name || "ComfyUI workflow"),
      baseUrl: String(vendor.baseUrlHint || ""),
      comfyWorkflow: {
        vendorKey: vendor.key, modelKey,
        ...(resume ? { resume: { sessionId: String(resume.sessionId || ""), revision: resume.revision } } : {}),
        workflow: String(payload.workflow || ""), binding: payload.binding,
        enumOptions: payload.enumOptions,
        uiWorkflow: typeof payload.uiWorkflow === "string" && payload.uiWorkflow ? payload.uiWorkflow : undefined,
      },
    }, "nomi");
  });
  ipcMain.handle("nomi:integration-session:credential", async (event, raw: unknown) => {
    assertTrustedSender(event);
    const payload = objectPayload(raw);
    const saved = service.saveCredential(
      payload.sessionId,
      payload.expectedRevision,
      "nomi",
      payload.apiKey,
    );
    // Saving a key is the shared discovery boundary: immediately populate the
    // durable session from the provider's authoritative list endpoint.
    //
    // 身份用**这条会话自己的 owner**，不是写 key 的那一方。两者本来就可以不同：
    // `saveCredential` 明确允许 owner="nomi" 往别的客户端提出的会话里写 key（交接单那条路——
    // MCP 客户端提议接入、用户在 Nomi 的安全页手填），而发现模型走的是会话本人的身份。
    // 写死 "nomi" 会让交接来的会话在 key 落地那一刻报 owner mismatch（mcp-l2-journeys C7 实测）。
    //
    // 发现失败**不许把「key 已经存好」说成失败**：key 是用户刚亲手输入、已经落库的事实，
    // 而「这家有没有 /models 接口」是我们额外替他多做的一步。把这一步的异常沿 IPC 抛回去，
    // 调用方（引导向导 / MCP 交接单那条路）只能读成「保存失败」——2026-09-17 CI 的
    // mcp-l2-journeys C7 就是这么红的：中转站没有 /models，于是整条存 key 被判失败。
    // 所以这里把它降成会话上的一条阻塞原因，由 `credentialSaveNotice` 在原地说人话。
    if (saved.kind !== "http-api-provider") return saved;
    try {
      return await service.propose(saved.id, saved.revision, saved.ownerClientId, {});
    } catch (error) {
      logWarn("onboarding", "credential-discovery-failed", { sessionId: saved.id }, error);
      return service.blockDiscovery(saved.id, "model_discovery_unavailable");
    }
  });
  /** 从 Nomi 的自检页手动开始。ComfyUI 会提交真实工作流，启动前须显示该实例和试跑风险。 */
  ipcMain.handle("nomi:integration-session:start-self-check", async (event, raw: unknown) => {
    assertTrustedSender(event);
    const payload = objectPayload(raw);
    const sessionId = String(payload.sessionId || "");
    return service.start(sessionId, Number(payload.expectedRevision), "nomi", `manual-${sessionId}`, payload.confirmComfyRetry === true, payload.recoverComfyOnly === true,
      typeof payload.comfyRecoveryToken === "string" ? payload.comfyRecoveryToken : undefined);
  });
  ipcMain.handle("nomi:integration-session:comfyui:stop", (event, raw: unknown) => {
    assertTrustedSender(event);
    const payload = objectPayload(raw);
    return service.stopComfySelfCheck(payload.sessionId, "nomi");
  });
}
