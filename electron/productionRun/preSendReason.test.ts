/**
 * 发出去之前就拦下的请求：卡上说真实原因 + 一个真能解决它的动作。逐类喂**真守卫**，走真的包裹口 → 真 IPC 守卫 → 真分类器，
 * 花钱卡读同一个错误。钱的那一面（发出去之后抛错仍是「结果未知」）在 unsentAttemptClaim.matrix.test.ts。
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("electron", async (original) => ({
  ...await original<typeof import("electron")>(),
  safeStorage: { isEncryptionAvailable: () => true, encryptString: (v: string) => Buffer.from(v), decryptString: (v: Buffer) => v.toString() },
}));

import { buildWorld } from "../../tests/world";
import { makeApiKeyRecordFromPlain } from "../catalog/secrets";

/** 主人造的目录：没给密钥时模型是发布过的；给了密钥时模型没写请求格式（没发布）。 */
function lookUp(vendorKey: string, withKey: boolean): Error {
  const at = new Date().toISOString();
  const world = buildWorld({
    projects: [], builtinSeeds: false,
    ...(withKey ? { encryptedApiKeys: { acme: makeApiKeyRecordFromPlain("test-key", "acme", true, at, at) } } : {}),
    catalog: {
      vendors: [{ key: "acme", name: "Acme", enabled: true, authType: "bearer" }],
      models: [{ modelKey: "paint", vendorKey: "acme", labelZh: "Paint", kind: "image", enabled: true, selectable: !withKey }],
    },
  });
  const restore = world.activate();
  try {
    return thrown(() => findExecutableModel(vendorKey, "paint", "image"));
  } finally {
    restore();
    world.cleanup();
  }
}

import { handOverFailureOf } from "../capabilityCore/canvasShotHandover";
import { findExecutableModel } from "../catalog/executableModel";
import { assertReferenceCapacity } from "../catalog/referenceReachability";
import { imageEditGuardRefusal } from "../catalog/taskParamsGuard";
import { PreSendError } from "../shared/generationDefiniteSendRefusal";
import { NOMI_ERROR_ONLY_BEFORE_SUBMIT, type NomiErrorCode } from "../shared/nomiErrorCodes";
import { runTaskIpcGuard } from "../tasks/taskIpcGuard";
import { SubmissionNotDispatchedError } from "./submissionOutbox";
import { classifyGenerationError } from "../../src/workbench/observability/classifyError";
import { handOverFailureText } from "../../src/workbench/ai/v4/spendCardFailure";
import i18n from "../../src/i18n";

function thrown(run: () => unknown): Error {
  try {
    run();
  } catch (error) {
    return error as Error;
  }
  throw new Error("the guard did not refuse");
}

/** 节点卡那一面看到的：真包裹口 + 真 IPC 守卫 + 真分类器。 */
async function card(original: Error) {
  const wire = await runTaskIpcGuard({}, async () => {
    throw new SubmissionNotDispatchedError(original, "never_reached_network");
  }).then(() => "", (error: Error) => error.message);
  return classifyGenerationError(wire);
}

const request = (extras: Record<string, unknown>) => ({ kind: "text_to_image", prompt: "p", extras });

const ROWS: Array<[string, () => Error, NomiErrorCode, string, string[]]> = [
  ["没填密钥", () => lookUp("acme", false), "api-key-missing", "open-model-access", ["Acme"]],
  ["模型没发布", () => lookUp("acme", true), "model-not-published", "open-model-access", ["paint"]],
  ["连接停用", () => lookUp("gone", true), "model-disabled", "open-model-access", ["gone"]],
  ["参考超上限", () => thrown(() => assertReferenceCapacity("image", 3, 5)), "reference-limit-exceeded", "edit-references", ["3", "5"]],
  ["参考发不出", () => imageEditGuardRefusal("image_edit", request({ referenceImages: ["https://a.test/x.png"] }), false, "Paint")!,
    "reference-unsendable", "switch-model", [i18n.t("generationCommon.observability.error.referenceUnsendable.reason")]],
];

describe("真守卫 → 卡片说原因、给对的动作", () => {
  it.each(ROWS)("%s", async (_name, make, code, primary, words) => {
    const original = make();
    const report = await card(original);
    // 重试的规矩：去别处修好原样再发就能成的给，得改节点自己参考的不给。
    const secondary = code === "reference-limit-exceeded" ? null : code === "reference-unsendable" ? "edit-references" : "retry";
    expect({ kind: report.kind, primary: report.primary, secondary: report.secondary }).toEqual({ kind: code, primary, secondary });
    for (const word of words) expect(`${report.reason} ${report.hint}`).toContain(word);
    // 这几个码只在发出之前抛，表里必须登记成 true（取回阶段改码靠它）。
    expect(NOMI_ERROR_ONLY_BEFORE_SUBMIT[code]).toBe(true);
    // 花钱卡读的是同一个原因。
    const failure = handOverFailureOf(original);
    expect(failure).toMatchObject({ kind: "not_sent", code });
    expect(handOverFailureText(failure, (key, options) => String(i18n.t(key as "common.confirm", options)))).toContain(report.reason);
  });
});

describe("不许把别的说成这些", () => {
  it("没带原因的照旧说「没发出去」", async () => {
    expect((await card(new Error("socket hang up"))).kind).toBe("submission-not-sent");
  });

  it("花钱卡不认「只挂了属性」的错误：那不是没离开本机的证据", () => {
    const scriptFault = Object.assign(new Error("boom"), { refusalCode: "custom-script-failed" });
    expect(handOverFailureOf(scriptFault).code).toBe("not_sent");
    expect(handOverFailureOf(new PreSendError("connector-invalid", "Base URL missing")).code).toBe("connector-invalid");
  });
});
