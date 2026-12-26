import { once } from "node:events";
import fs from "node:fs";
import { createServer } from "node:http";
import type { Session } from "electron";
import { afterEach, expect, it, vi } from "vitest";
import i18n from "../../src/i18n";
import { handOverFailureText } from "../../src/workbench/ai/v4/spendCardFailure";
import { classifyGenerationError, describeSurfaceFailure } from "../../src/workbench/observability/classifyError";
import { handOverFailureOf } from "../capabilityCore/canvasShotHandover";
import { CANVAS_TEST_PROJECT, setupCanvasShots } from "../capabilityCore/canvasShotTestUtils";
import { parseVendorErrorFromMessage } from "../shared/generationFailureWire";
import { applySystemProxy, resetProxyStateForTests } from "../systemProxy";
import { runTaskIpcGuard } from "../tasks/taskIpcGuard";
import { requestJson, requestMultipart } from "../vendor/vendorHttp";
import { canvasRunIdFor } from "./canvasShotRunIndex";

// The domain fixture replaces appFetch and skips the actual route selection.
vi.unmock("../appFetch");

const publicOrigin = "https://unconfigured.invalid";
const vendor = (origin: string) => ({
  key: "acme", name: "Acme", enabled: true, authType: "none", baseUrlHint: origin, createdAt: "", updatedAt: "",
} as const);
const post = (origin: string) => requestJson(vendor(origin), "", "POST", `${origin}/generate`, {}, {}, { prompt: "a red cube" });

const originalLanguage = i18n.language;
afterEach(async () => {
  vi.unstubAllEnvs();
  resetProxyStateForTests();
  await i18n.changeLanguage(originalLanguage);
});

async function failedSubmission(send: () => Promise<unknown>) {
  const { root, submit, repository } = setupCanvasShots({ transport: {
    networkTransport: "app-fetch",
    execute: async () => {
      await send();
      throw new Error("Expected a transport failure");
    },
    fetchResult: async () => { throw new Error("Unexpected poll"); },
  } });
  try {
    const message = await runTaskIpcGuard({}, () => submit("node", "run")).then(
      () => { throw new Error("Unexpected acceptance"); },
      (error: Error) => error.message,
    );
    const runId = canvasRunIdFor("run");
    const job = repository.read(CANVAS_TEST_PROJECT, runId)!.jobs[0];
    const budget = repository.readBudgetLedger(CANVAS_TEST_PROJECT, runId);
    await i18n.changeLanguage("zh-CN");
    const zh = classifyGenerationError(message);
    await i18n.changeLanguage("en");
    const en = classifyGenerationError(message);
    return { job, reservation: Object.values(budget.reservations)[0].status, message, zh, en };
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

it.each(["not initialized", "first setup failed"])("public POST with network settings %s stays unsent and retryable", async (state) => {
  if (state === "first setup failed") {
    await applySystemProxy({ setProxy: async () => { throw new Error("Proxy unavailable"); } } as unknown as Session,
      { mode: "off", customUrl: "" });
  }
  const { job, reservation, message, zh, en } = await failedSubmission(() => state === "not initialized"
    ? post(publicOrigin)
    : requestMultipart(vendor(publicOrigin), "", publicOrigin, {}, {}, new FormData()));
  expect(job.status).toBe("needs_attention");
  expect(reservation).toBe("released");
  expect(job.errorCode).toBe("provider_not_reached");
  expect(parseVendorErrorFromMessage(message)).toMatchObject({ code: "submission_not_sent", reason: "never_reached_network" });
  expect(zh.reason).toMatch(/网络设置.*没有发出去/);
  expect(zh.hint).toMatch(/检查网络设置.*再试/);
  expect(en.reason).toMatch(/^Not sent\. Network settings/);
  expect(en.hint).toMatch(/^Check your network settings.*try again/);
  for (const [locale, report, separator] of [["zh-CN", zh, "。"], ["en", en, ". "]] as const) {
    await i18n.changeLanguage(locale);
    expect(report).toMatchObject({ kind: "network-not-ready", vendorSide: false, primary: "retry", secondary: null });
    expect(report.reason + report.hint).not.toMatch(/扣费|charged/i);
    expect(report.reason).not.toMatch(/[.。]$/);
    const t = i18n.getFixedT(locale) as unknown as Parameters<typeof handOverFailureText>[1];
    const spendCard = handOverFailureText(handOverFailureOf(undefined, job), t);
    expect(spendCard).toBe(`${report.reason}${separator}${report.hint}`);
    const { reason, hint } = describeSurfaceFailure(message);
    expect({ reason, hint }).toEqual({ reason: report.reason, hint: report.hint });
    const sampleTitle = t("generationCommon.sample.failed", { reason });
    expect(sampleTitle).toContain(`${reason}${separator}`);
    expect(sampleTitle).not.toMatch(/[.。]{2}/);
  }
  expect(classifyGenerationError(job.errorMessage!).kind).toBe(en.kind);
});

it.each(["drop", "timeout", "later route failure"])("a POST read before %s still requires reconciliation", async (mode) => {
  let received = 0;
  const server = createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      received++;
      if (mode === "drop") req.socket.destroy();
      if (mode === "later route failure") res.end("{}");
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Expected TCP fixture");
    if (mode === "timeout") vi.stubEnv("NOMI_VENDOR_HTTP_TIMEOUT_MS", "1000");
    const { job, reservation, zh, en } = await failedSubmission(async () => {
      await post(`http://127.0.0.1:${address.port}`);
      await post(publicOrigin);
    });
    expect(received).toBe(1);
    expect(job.status).toBe("submission_unknown");
    expect(reservation).toBe("unsettled");
    expect(zh.reason).toMatch(/可能.*扣费/);
    expect(en.reason).toMatch(/may have been charged/i);
    for (const report of [zh, en]) {
      expect(report).toMatchObject({ kind: "submission-unknown", secondary: "reconcile" });
    }
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
