import { ipcMain } from "electron";
import type { AdapterAuthType } from "./types";
import type { ProviderAdapterRegisterInput } from "./service";
import {
  getConnectionCertificationService,
  type ConnectionCertificationService,
} from "../integrationCertification/service";
import { runLiveProviderAdapterHarnessFromEnv } from "./liveHarness";
import { generationIdentity, projectDomainProblem } from "../shared/observability/errorTaxonomy";
import { modelConnectionAttempt } from "../telemetry/modelConnectionTelemetry";
import type { ModelClass } from "../shared/contracts/telemetry";

import { assertTrustedSender } from "../ipcSenderGuard";
import { safeCertificationIpcError } from "./ipcValidationError";

function providerClassOfConnection(baseUrl: string): ModelClass {
  try {
    const host = new URL(baseUrl).hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "::1" ? "local" : "custom";
  } catch {
    return "custom";
  }
}

function adapterConnectionInput(payload: unknown): ProviderAdapterRegisterInput {
  const raw = (payload || {}) as Record<string, unknown>;
  const models = Array.isArray(raw.models)
    ? raw.models.map((item) => {
        const model = (item || {}) as Record<string, unknown>;
        const kind = String(model.kind || "text");
        return {
          modelKey: String(model.modelKey || model.id || ""),
          labelZh: String(model.labelZh || model.displayName || "") || undefined,
          kind: (kind === "image" || kind === "video" || kind === "audio" || kind === "model3d" ? kind : "text") as ProviderAdapterRegisterInput["models"][number]["kind"],
        };
      })
    : [];
  const headers: Record<string, string> = {};
  if (raw.headers && typeof raw.headers === "object") {
    for (const [key, value] of Object.entries(raw.headers as Record<string, unknown>)) {
      const cleanKey = key.trim();
      const cleanValue = String(value ?? "").trim();
      if (cleanKey && cleanValue) headers[cleanKey] = cleanValue;
    }
  }
  const authType = String(raw.authType || "bearer") as AdapterAuthType;
  return {
    vendorName: String(raw.vendorName || "").trim(),
    baseUrl: String(raw.baseUrl || "").trim(),
    apiKey: String(raw.apiKey || "").trim(),
    authType: authType === "none" || authType === "x-api-key" || authType === "query" ? authType : "bearer",
    providerKind:
      raw.providerKind === "anthropic" || raw.providerKind === "openai-responses"
        ? raw.providerKind
        : "openai-compatible",
    ...(typeof raw.authHeader === "string" ? { authHeader: raw.authHeader } : {}),
    ...(typeof raw.authQueryParam === "string" ? { authQueryParam: raw.authQueryParam } : {}),
    ...(typeof raw.proxyUrl === "string" ? { proxyUrl: raw.proxyUrl } : {}),
    headers,
    models,
  };
}

export function registerProviderAdapterIpc(service: ConnectionCertificationService = getConnectionCertificationService()): void {
  ipcMain.handle("nomi:integration-certification:http:configure", async (event, payload: unknown) => {
    assertTrustedSender(event);
    const input = adapterConnectionInput(payload);
    const providerClass = providerClassOfConnection(input.baseUrl);
    const step = modelConnectionAttempt(providerClass);
    try {
      const registration = service.configureHttpConnection(input);
      step("verify_succeeded");
      return { ok: true, registration };
    } catch (error) {
      const message = safeCertificationIpcError(error, "Connection configuration failed");
      step(
        "verify_failed",
        !/^https?:\/\//i.test(input.baseUrl) || message !== "Connection configuration failed"
          ? generationIdentity("input")
          : projectDomainProblem("connection", "START_FAILED"),
      );
      return { ok: false, code: "START_FAILED", error: message };
    }
  });
  ipcMain.handle("nomi:integration-certification:http:start", async (event, payload: unknown) => {
    assertTrustedSender(event);
    try {
      const raw = (payload || {}) as Record<string, unknown>;
      return {
        ok: true,
        run: await service.startHttp({
          entryPoint: "manual-ui",
          idempotencyKey: String(raw.idempotencyKey || "").trim(),
          connection: adapterConnectionInput(payload),
        }),
      };
    } catch (error) {
      return { ok: false, code: "START_FAILED", error: safeCertificationIpcError(error, "Certification start failed") };
    }
  });
  ipcMain.handle("nomi:integration-certification:get", async (event, payload: unknown) => {
    assertTrustedSender(event);
    const runId = String((payload as { runId?: unknown } | null)?.runId || "").trim();
    const run = runId ? service.get(runId) : undefined;
    return run ? { ok: true, run } : { ok: false, code: "RUN_NOT_FOUND", error: "Certification run not found" };
  });
  ipcMain.handle("nomi:integration-certification:cancel", async (event, payload: unknown) => {
    assertTrustedSender(event);
    const runId = String((payload as { runId?: unknown } | null)?.runId || "").trim();
    const run = runId ? service.cancel(runId) : undefined;
    return run ? { ok: true, run } : { ok: false, code: "RUN_NOT_FOUND", error: "Certification run not found" };
  });
  ipcMain.handle("nomi:integration-certification:list", async (event, payload: unknown) => {
    assertTrustedSender(event);
    const raw = (payload || {}) as Record<string, unknown>;
    const vendorKey = String(raw.vendorKey || "").trim();
    const requestedLimit = Number(raw.limit);
    const options = {
      ...(vendorKey ? { vendorKey } : {}),
      activeOnly: raw.activeOnly === true,
      ...(Number.isFinite(requestedLimit) ? { limit: requestedLimit } : {}),
    };
    return { ok: true, runs: service.list(options) };
  });
  service.resumeInterrupted();
  void runLiveProviderAdapterHarnessFromEnv(service);
}
