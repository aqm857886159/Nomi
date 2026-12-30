/**
 * 端到端：自定义脚本把本机路径、签名链接、密钥抛进一句话 → 失败写进 run.json（原因码的插值是百分号编码的）→
 * 导出诊断包 → 原文和编码后的都搜不到，原因码还在。日志、遥测同一句话各核一次（抹除只有 redactKernel 一处）。
 */
import fs from "node:fs";
import path from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { expect, it, vi } from "vitest";

vi.mock("electron", async (original) => ({
  ...await original<typeof import("electron")>(),
  safeStorage: { isEncryptionAvailable: () => true, encryptString: (v: string) => Buffer.from(v), decryptString: (v: Buffer) => v.toString() },
}));

import { setupCanvasShots } from "../capabilityCore/canvasShotTestUtils";
import { WHOLE_SCRIPT_APPROVED } from "../catalog/customCallAdmission";
import { CustomCallScriptError, runCustomCallScript } from "../catalog/customCallRunner";
import type { Model, Vendor } from "../catalog/types";
import { redactError, redactLogValue } from "../logging/redact";
import { nomiErrorParams } from "../shared/nomiErrorCodes";
import { redactKernel } from "../shared/redaction/redactKernel";
import { settlementIdentity } from "../telemetry/taskSettlement";
import { buildDiagnosticsBundle } from "./diagnosticsBundle";

const KEY = ["sk", "fake1234567890abcdef"].join("-");
const WORDS = `上传失败 /Users/alice/Movies/secret-film/input.mp4 https://cdn.example.com/a.mp4?X-Amz-Signature=deadbeef ${KEY}`;
const LEAKS = ["alice", "secret-film", "deadbeef", "X-Amz-Signature", KEY];

/** 原文一遍，百分号解开再一遍。 */
function expectClean(text: string): void {
  const decoded = text.replace(/(?:%[0-9A-F]{2})+/g, (run) => { try { return decodeURIComponent(run); } catch { return run; } });
  for (const leak of LEAKS) {
    expect(text).not.toContain(leak);
    expect(decoded).not.toContain(leak);
  }
}

it("脚本原话里的路径、签名链接、密钥不随诊断包、日志、遥测出机", async () => {
  let thrownError: unknown;
  const fx = setupCanvasShots({ transport: {
    networkTransport: "app-fetch",
    execute: async () => {
      await runCustomCallScript({ vendor: { key: "acme" } as unknown as Vendor, model: { vendorKey: "acme", modelKey: "m" } as unknown as Model, apiKey: "k-test", admission: WHOLE_SCRIPT_APPROVED, script: `throw new Error(${JSON.stringify(WORDS)})`, prompt: "p", params: {}, taskKind: "text_to_image" })
        .catch((error: unknown) => { thrownError = error instanceof CustomCallScriptError ? error.causeError ?? error : error; throw thrownError; });
      throw new Error("unreachable");
    },
    fetchResult: async () => { throw new Error("unreachable"); },
  } });
  await fx.submit("n1", "rr-1", "p", {}).catch(() => undefined);

  const root = fx.root;
  const runs = path.join(root, ".nomi", "runs");
  const receipts = fs.readdirSync(runs).map((id) => fs.readFileSync(path.join(runs, id, "run.json"), "utf8")).join("\n");
  const errorMessage = /"errorMessage": ?("(?:[^"\\]|\\.)*")/.exec(receipts)?.[1];
  expect(errorMessage, "失败写进了 run.json").toBeDefined();
  const stored = JSON.parse(errorMessage!) as string;
  expect(nomiErrorParams(stored).subject).toContain(KEY);

  const { zip } = buildDiagnosticsBundle({
    logsDir: path.join(root, "logs"), settingsRoot: path.join(root, "settings"), projectId: "p", projectDir: root, agentLedgerPath: null,
    stallTimeline: { monitor: { running: false, rowsThisSession: 0 }, read: { rows: [], droppedLines: 0, file: "absent" } },
    hardware: {} as never, projectSize: { available: false } as never, now: new Date(), app: {} as never, system: {} as never,
  });
  const bundled = Object.entries(unzipSync(zip)).filter(([name]) => name.endsWith("run.json")).map(([, bytes]) => strFromU8(bytes)).join("\n");
  expectClean(bundled);
  expect(bundled).toContain("NOMI_ERR::custom-script-failed?");

  expectClean(redactLogValue(stored));
  expectClean(redactError(thrownError));
  expectClean(redactKernel(stored));
  expect(settlementIdentity(stored).code).toBe("nomi.custom-script-failed");
  expectClean(JSON.stringify([settlementIdentity(stored), settlementIdentity(thrownError)]));
});
