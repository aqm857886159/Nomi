/**
 * 发出去之前就拦下的请求：卡上说真实原因 + 一个真能解决它的动作。逐类喂**真守卫**，走真的包裹口 → 真 IPC 守卫 → 真分类器，
 * 花钱卡读同一个错误。钱的那一面（发出去之后抛错仍是「结果未知」）在 unsentAttemptClaim.matrix.test.ts。
 */
import fs from "node:fs";
import path from "node:path";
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

function refusedWhilePaused(vendorKey: string, modelKey: string): Error {
  const world = buildWorld({
    projects: [], builtinSeeds: false,
    catalog: { vendors: [{ key: "acme", name: "Acme", enabled: true, authType: "none" }], models: [{ modelKey: "paint", vendorKey: "acme", labelZh: "Paint", kind: "image", enabled: true }] },
  });
  const restore = world.activate();
  adoptPausedList({ ...NOTHING_PAUSED, pausedModels: [{ vendor: vendorKey, model: modelKey }] }, Date.now());
  try {
    return thrown(() => refusePausedModel(vendorKey, modelKey));
  } finally {
    adoptPausedList(NOTHING_PAUSED, Date.now());
    restore();
    world.cleanup();
  }
}

import { refusePausedModel } from "../catalog/pausedModelRefusal";
import { NOTHING_PAUSED } from "../shared/contracts/pausedFeatures";
import { adoptPausedList } from "../update/pausedFeatures";
import { handOverFailureOf, settleFromRun } from "../capabilityCore/canvasShotHandover";
import { consentedDraft } from "../capabilityCore/canvasShotRunApi";
import { executeMultipartOperation } from "../catalog/multipartOperation";
import { localizeProductionReferenceUrls } from "../capabilityCore/productionReferenceUrls";
import { findExecutableModel } from "../catalog/executableModel";
import { assertReferenceCapacity } from "../catalog/referenceReachability";
import { imageEditGuardRefusal } from "../catalog/taskParamsGuard";
import { createCanvasTransportProvider } from "../capabilityCore/canvasTransportProvider";
import { PreSendError } from "../shared/generationDefiniteSendRefusal";
import { NOMI_ERROR_ONLY_BEFORE_SUBMIT, tagNomiError, type NomiErrorCode } from "../shared/nomiErrorCodes";
import { runTaskIpcGuard } from "../tasks/taskIpcGuard";
import { SubmissionNotDispatchedError } from "./submissionOutbox";
import { classifyGenerationError, describeSurfaceFailure } from "../../src/workbench/observability/classifyError";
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
  return classifyGenerationError(await wireOf(original));
}

/** 过了真包裹口和真 IPC 守卫之后渲染层拿到的那句。 */
function wireOf(original: Error): Promise<string> {
  return runTaskIpcGuard({}, async () => {
    throw new SubmissionNotDispatchedError(original, "never_reached_network");
  }).then(() => "", (error: Error) => error.message);
}

const request = (extras: Record<string, unknown>) => ({ kind: "text_to_image", prompt: "p", extras });

const ROWS: Array<[string, () => Error, NomiErrorCode, string, string[]]> = [
  ["没填密钥", () => lookUp("acme", false), "api-key-missing", "open-model-access", ["Acme"]],
  ["模型没发布", () => lookUp("acme", true), "model-not-published", "open-model-access", ["paint"]],
  ["模型被名单停住", () => refusedWhilePaused("acme", "paint"), "model-paused", "switch-model", ["Paint"]],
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
    const secondary = code === "reference-limit-exceeded" || code === "model-paused" ? null : code === "reference-unsendable" ? "edit-references" : "retry";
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

const t = (key: string, options?: Record<string, unknown>) => String(i18n.t(key as "common.confirm", options));
const noReference = (kind: "image_edit" | "image_to_video") => imageEditGuardRefusal(kind, { extras: {} }, true, "Paint")!;

describe("缺参考图：按码认，字面只留给老卡", () => {
  it.each([["image_edit", "imageConnectionRequired"], ["image_to_video", "videoFirstFrameRequired"]] as const)("真缺 %s：原来那句、原来的按钮和身份", async (kind, key) => {
    const original = noReference(kind);
    const report = await card(original);
    const sentence = t(`generationCommon.composer.${key}`);
    expect(report).toMatchObject({ kind: "input", primary: "retry", secondary: "switch-model", reason: sentence });
    // Agent 出错条认的是这个身份，按钮表靠它。
    expect(describeSurfaceFailure(await wireOf(original)).identity.code).toBe("generation.input");
    const failure = handOverFailureOf(original);
    expect(failure).toMatchObject({ kind: "not_sent", code: "reference-missing" });
    // 花钱卡只说这一句：这张卡没有说明行，不许接上「参数不被接受」那句。
    expect(handOverFailureText(failure, t)).toBe(sentence);
  });

  it("脚本抛出和守卫一字不差的那句：卡上是脚本出错", async () => {
    const sentence = noReference("image_edit").message;
    const report = await card(Object.assign(new Error(sentence), { refusalCode: "custom-script-failed", refusalParams: { subject: sentence } }));
    expect(report).toMatchObject({ kind: "custom-script-failed", primary: "open-script" });
  });

  it("升级前存下的老卡（没有码的原句）仍认得出", () => {
    expect(classifyGenerationError("图生图缺少参考图：这次请求里没有任何图片可以发给模型。")).toMatchObject({ kind: "input", primary: "retry" });
  });

  it("升级前的老卡带着「没发出去」的传输码、没有原因码：仍认得出", async () => {
    expect((await card(new Error("图生图缺少参考图：这次请求里没有任何图片可以发给模型。"))).kind).toBe("input");
  });

  it("multipart 通道：缺图说缺图；缺的不是图照旧说没发出去", async () => {
    const refuse = (fileKind: "image" | "audio") => executeMultipartOperation({
      multipart: { fileField: "file", fileSource: "{{request.params.media}}", ...(fileKind === "audio" ? { fileKind } : {}) } as never,
      context: { request: { params: {} } }, resolveFile: async () => null as never, send: async () => { throw new Error("must not send"); },
    }).then(() => new Error("did not refuse"), (error: Error) => error);
    expect((await card(await refuse("image"))).kind).toBe("input");
    expect((await card(await refuse("audio"))).kind).toBe("submission-not-sent");
  });
});

describe("参考送不到、合同缺请求：不说「生成失败」、不拿英文当标题", () => {
  it("拿不到服务商取得到的地址 → 参考没能送到服务商", async () => {
    const original: Error = await localizeProductionReferenceUrls("acme", ["nomi-local://a.png"], {
      readCatalog: () => ({ vendors: [{ key: "acme", name: "Acme", enabled: true, authType: "bearer" }], models: [], mappings: [], apiKeysByVendor: {} }) as never,
      localizeForSend: async () => ({ value: { urls: [] } }) as never,
      assetIngestionResolver: () => (() => []) as never,
      assetLocalizationOptions: () => ({}) as never,
    }).then(() => new Error("did not refuse"), (error: Error) => error);
    expect((await card(original)).kind).toBe("asset-upload-failed");
    expect(handOverFailureOf(original)).toMatchObject({ kind: "not_sent", code: "asset-upload-failed" });
  });

  it("合同缺请求（真 buildRequest）→ 没发出去，英文原句只在技术详情", async () => {
    await i18n.changeLanguage("zh-CN");
    const original = thrown(() => createCanvasTransportProvider("acme", {} as never).buildRequest({ parameters: {} } as never));
    const wire = await runTaskIpcGuard({}, async () => { throw original; }).catch((error: Error) => error.message);
    const report = classifyGenerationError(wire as string);
    expect(report.kind).toBe("submission-not-sent");
    expect(report.reason).not.toContain("Canvas");
  });
});

describe("发出去没有还说不准的，花钱卡不许说没发", () => {
  it("合同缺请求在查询那一侧抛：单子可能早发出去了，不许说没发", async () => {
    const provider = createCanvasTransportProvider("acme", {} as never);
    const original = await provider.query!("task-1", { parameters: {} } as never).then(() => new Error("did not throw"), (error: Error) => error);
    const wire = await runTaskIpcGuard({}, async () => { throw original; }).catch((error: Error) => error.message);
    expect(classifyGenerationError(wire as string).kind).not.toBe("submission-not-sent");
  });

  it("收回同意那一处：已经有作业的 Run 不算「只同意了还没交」，不会写回「没发」", () => {
    const run = (jobs: unknown[]) => ({
      gates: [], jobs,
      generationPlan: { state: "draft", candidate: { candidateId: "c" }, presentations: [{ shotIds: ["c"], shots: [{ shotId: "c" }] }] },
    }) as never;
    expect(consentedDraft(run([]))).toBe(true);
    expect(consentedDraft(run([{ jobId: "j", status: "submission_unknown" }]))).toBe(false);
  });

  it("作业是「结果未知」、消息里又带着发送前的码：写回的是 unknown（挡在 settleFromRun 按作业分流那一处）", () => {
    const original = noReference("image_edit");
    const errorMessage = tagNomiError("reference-missing", original.message);
    const written: unknown[] = [];
    settleFromRun({
      projectId: "p", link: { runId: "batch", shotId: "s1" }, canvasRunId: "r", error: original,
      readRun: () => ({ jobs: [{ jobId: "j", status: "submission_unknown", attempt: 1, createdAt: new Date().toISOString(), errorMessage }] }) as never,
      writeBack: (input) => written.push(input.settlement), now: () => new Date().toISOString(),
    });
    expect(written).toEqual([{ outcome: "unknown" }]);
  });
});

describe("发送守卫里的例外放行只减不增", () => {
  it("新加一处 eslint-disable 就红", () => {
    const counts = Object.fromEntries(["executableModel", "referenceReachability", "taskParamsGuard", "modeInputRefusal", "multipartOperation"].map((name) =>
      [name, fs.readFileSync(path.join(__dirname, "../catalog", `${name}.ts`), "utf8").split("\n").filter((line) => /eslint-disable.*pre-send-reason|eslint-disable(?:-next-line)?\s*(?:--|\*\/|$)/.test(line)).length]));
    // 要改这张表只能往下改；新的拒发用 PreSendError 带码。
    expect(counts).toEqual({ executableModel: 4, referenceReachability: 0, taskParamsGuard: 0, modeInputRefusal: 1, multipartOperation: 1 });
    // 批量豁免文件是另一扇门。
    expect(fs.readFileSync(path.join(__dirname, "../../eslint-suppressions.json"), "utf8")).not.toContain("pre-send-reason");
  });
});

describe("交之前的准入拒绝：中文界面不拿内部英文当标题", () => {
  it.each(["canvas_consent_invalid", "canvas_consent_node_mismatch", "canvas_handover_mismatch", "canvas_handover_missing", "generation_policy_not_direct", "shot_not_landed"])("%s", async (code) => {
    await i18n.changeLanguage("zh-CN");
    const original = Object.assign(new Error(`${code}: run-1`), { code, reason: code });
    const wire = await runTaskIpcGuard({}, async () => { throw original; }).catch((error: Error) => error.message);
    const report = classifyGenerationError(wire as string);
    expect(report.kind).toBe("submission-not-sent");
    expect(report.reason).not.toContain(code);
  });
});

it("keeps confirmation refusals distinct from an active order on the agent card", () => {
  const code = "node_generation_in_flight";
  expect(handOverFailureOf({ code, reason: "resend_confirmation_required" })).toEqual({
    kind: "not_sent", code: "resend_confirmation_required",
  });
  expect(handOverFailureOf({ code, reason: "in_flight" }).code).toBe(code);
});
