// 一次任务凭什么能发：批的是哪一份，发的就得是哪一份。
// 核的地方是 `runTask` 的门口（进门先核，一个字节都没出去）和付费闸（同一张准入只放行一次）。
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildWorld } from "../../tests/world";
import { readCatalog } from "../catalog/catalogStore";

vi.mock("electron", () => ({ app: { getPath: () => "/nonexistent-nomi-test", getAppPath: () => process.cwd(), isPackaged: false }, safeStorage: { isEncryptionAvailable: () => false }, webContents: { getAllWebContents: () => [] }, BrowserWindow: { getAllWindows: () => [] }, ipcMain: { on: () => undefined, handle: () => undefined } }));

import { runTask } from "../runtime";
import { NOTHING_PAUSED } from "../shared/contracts/pausedFeatures";
import { explainedRefusalOf } from "../shared/generationDefiniteSendRefusal";
import { adoptPausedList } from "../update/pausedFeatures";
import { admitApprovedRequest, approvedRequestDigest, assertApprovedPayload, LOCAL_ONLY_ADMISSION, stoppableAdmission, type TaskCharge } from "./runApprovedAdmission";

const world = buildWorld({ projects: [] });
const leave = world.activate();
afterAll(() => { leave(); world.cleanup(); });
const paid = readCatalog().models.find((model) => model.vendorKey === "apimart" && model.kind === "video")!;
const shot = (resolution: string) => ({ vendor: "apimart", request: { kind: "text_to_video" as const, prompt: "一辆车开过雨夜", extras: { modelKey: paid.modelKey, resolution } } });
const chargeOf = (vendorKey: string, modelKey: string): TaskCharge => ({ vendorKey, modelKey, request: { kind: "text_to_video", prompt: "x", extras: { modelKey } } }) as TaskCharge;

const fetchSpy = vi.spyOn(globalThis, "fetch");
beforeEach(() => { fetchSpy.mockReset().mockRejectedValue(new Error("this test never reaches a supplier")); });

describe("批的是哪一份，发的就得是哪一份", () => {
  it("拿 480p 那份的同意去发 720p：在门口就拒，闸没放行、一个请求都没出去", async () => {
    const admission = admitApprovedRequest(approvedRequestDigest(shot("480p")));
    const spendGate = vi.fn(admission.spendGate);
    await expect(runTask(shot("720p"), { ...admission, spendGate })).rejects.toThrow(/no longer matches the approved authorization/);
    expect(spendGate).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("同一份：门口放过，走到后面才因为别的原因停", async () => {
    const payload = shot("480p");
    await expect(runTask(payload, admitApprovedRequest(approvedRequestDigest(payload)))).rejects.not.toThrow(/no longer matches the approved authorization/);
  });

  it("外面套一层「能停」：批的那一份还跟着走", () => {
    const admission = stoppableAdmission(new AbortController().signal, admitApprovedRequest(approvedRequestDigest(shot("480p"))));
    expect(() => assertApprovedPayload(shot("480p"), admission)).not.toThrow();
    expect(() => assertApprovedPayload(shot("720p"), admission)).toThrow(/no longer matches/);
  });
});

describe("一张准入放行一次", () => {
  it("第二次过闸被拒", async () => {
    const admission = admitApprovedRequest("digest");
    await admission.spendGate(chargeOf("apimart", paid.modelKey));
    await expect(admission.spendGate(chargeOf("apimart", paid.modelKey))).rejects.toThrow("Task does not match approved Run");
  });

  it("执行时挑中的不是批的那一行目录：拒，而且这一次没用掉", async () => {
    const admission = admitApprovedRequest("digest", (charge) => charge.modelKey === "mini");
    await expect(admission.spendGate(chargeOf("apimart", "fast"))).rejects.toThrow("Task does not match approved Run");
    await expect(admission.spendGate(chargeOf("apimart", "mini"))).resolves.toBeUndefined();
  });
});

describe("名单停住的模型", () => {
  const pause = (...pausedModels: Array<{ vendor: string; model: string }>) => adoptPausedList({ ...NOTHING_PAUSED, pausedModels }, Date.now());
  afterEach(() => { pause(); });

  it("他已经点过头、还没发出去就停了：门上拒，说得出是停用；放开以后同一次点头照样能发", async () => {
    const admission = admitApprovedRequest("digest");
    pause({ vendor: "apimart", model: paid.modelKey });
    const refused = await admission.spendGate(chargeOf("apimart", paid.modelKey)).then(() => undefined, (error: unknown) => error);
    expect(explainedRefusalOf(refused)?.refusalCode).toBe("model-paused");
    pause();
    await expect(admission.spendGate(chargeOf("apimart", paid.modelKey))).resolves.toBeUndefined();
  });

  it("只停那一家的那一个：别家同名的照常放行", async () => {
    pause({ vendor: "relay", model: paid.modelKey });
    await expect(admitApprovedRequest("digest").spendGate(chargeOf("apimart", paid.modelKey))).resolves.toBeUndefined();
  });
});

describe("渲染层直接发的那条路", () => {
  it("要花钱的一律不放行", async () => {
    await expect(LOCAL_ONLY_ADMISSION.spendGate(chargeOf("apimart", paid.modelKey))).rejects.toThrow("This task costs money and has no approved Run");
  });

  it("报不出价的也不放行：问不出不等于不花钱", async () => {
    await expect(LOCAL_ONLY_ADMISSION.spendGate(chargeOf("someone-new", "unknown-model"))).rejects.toThrow("This task costs money and has no approved Run");
  });
});
