// 不属于任何项目的单子（写字、试跑、拆片子）天天在攒：有结局的放够 30 天自己清，「不知道成没成」的一个字节不动。
// 单子全从真账本那几扇门开出来，不手写记录。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handOffToNetwork } from "../outboundDispatchEvidence";
import { VendorRequestError } from "../shared/vendorFailure";
import { claimAppTask } from "./appOrder";
import { appExecutionsRoot, createSubmissionIntent, forgetSettledAppOrders } from "./submissionIntent";
import { SubmissionNotDispatchedError } from "./submissionOutbox";

vi.mock("electron", () => ({ app: { getPath: () => os.tmpdir(), getName: () => "Nomi" }, ipcMain: { on() {}, handle() {} } }));

const DAY = 24 * 60 * 60_000;
let settings: string;
beforeEach(() => {
  settings = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-settled-orders-"));
  vi.stubEnv("NOMI_SETTINGS_DIR", settings);
});
afterEach(() => { vi.unstubAllEnvs(); fs.rmSync(settings, { recursive: true, force: true }); });

type Reply = { id: string; status: string };
const done = async (): Promise<Reply> => ({ id: "t", status: "succeeded" });
const ENDINGS = {
  answered: done,
  refused: async () => {
    throw new VendorRequestError("bad prompt", { vendorKey: "v", method: "POST", url: "", httpStatus: 400, upstreamMsg: "bad prompt", category: "input", retryable: false },
      { httpStatus: 400, envelopeFailure: true, taskIdReturned: false });
  },
  "never-left": async () => { throw new SubmissionNotDispatchedError(new Error("offline"), "never_reached_network"); },
  "cut-halfway": () => handOffToNetwork("https://vendor.test/v1/chat", { method: "POST", body: "{}" }, async () => { throw new Error("socket hang up"); }),
  "still-running": async () => ({ id: "remote", status: "queued" }),
} satisfies Record<string, () => Promise<Reply>>;
/** 他点了一次写字，收到这种结局。 */
async function write(id: string, ending: () => Promise<Reply>) {
  await claimAppTask(id, { vendor: "v", model: "m", kind: "chat", prompt: "p", params: {}, source: { kind: "text" } }).submit(ending).catch(() => undefined);
}
const under = (name: string) => { const dir = path.join(appExecutionsRoot(), ".nomi", name); return fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []; };
const everything = () => ({ runs: under("runs"), claims: under("intent-claims") });
const bytesOf = (id: string) => ["runs", "intent-claims"].flatMap((name) => fs.readdirSync(path.join(appExecutionsRoot(), ".nomi", name, id), { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile()).map((entry) => fs.readFileSync(path.join(entry.parentPath, entry.name), "utf8")));
const after = (days: number) => forgetSettledAppOrders(appExecutionsRoot(), Date.now() + days * DAY);

describe("放够 30 天", () => {
  it("成了、被拒、没发出去的清干净；断在半路、还在跑的一个字节不动；29 天时谁都不动", async () => {
    for (const [id, ending] of Object.entries(ENDINGS)) await write(id, ending);
    const kept = ["cut-halfway", "still-running"];
    const before = kept.map(bytesOf);

    expect(await after(29)).toBe(0);
    expect(everything()).toEqual({ runs: Object.keys(ENDINGS).sort(), claims: Object.keys(ENDINGS).sort() });

    expect(await after(31)).toBe(3);
    expect(everything()).toEqual({ runs: kept, claims: kept });
    expect(kept.map(bytesOf)).toEqual(before);
    // 再清一遍没有新的事。
    expect(await after(31)).toBe(0);
  });

  it("卡弹着时软件关了，他从没点过头：也清", async () => {
    claimAppTask("asked", { vendor: "v", model: "m", kind: "chat", prompt: "p", params: {}, source: { kind: "text" } });
    expect(await after(31)).toBe(1);
    expect(everything()).toEqual({ runs: [], claims: [] });
  });

  it("卡弹着时软件关了、那一单的回执又读不出来：软件自己都说不知道，一个字节不动", async () => {
    claimAppTask("asked", { vendor: "v", model: "m", kind: "chat", prompt: "p", params: {}, source: { kind: "text" } });
    fs.writeFileSync(path.join(appExecutionsRoot(), ".nomi", "runs", "asked", "jobs", "attempt-1", "runtime.json"), "broken");
    expect(createSubmissionIntent({ root: appExecutionsRoot(), scope: [], operationId: "asked" }).read()).toMatchObject({ accepted: "unknown", recordDamage: "receipt_unreadable" });
    const before = bytesOf("asked");
    expect(await after(31)).toBe(0);
    expect(bytesOf("asked")).toEqual(before);
  });

  it("还没用过（没有账本）：什么都不建", async () => {
    expect(await after(31)).toBe(0);
    expect(fs.existsSync(appExecutionsRoot())).toBe(false);
  });
});

describe("同一件事试过好几次的（模型试跑、拆片子的一镜）", () => {
  const trial = () => createSubmissionIntent({ root: appExecutionsRoot(), scope: ["model-trial", "v", "m"] });
  async function send(ending: () => Promise<Reply>, newAttemptOf?: string) {
    const claimed = trial().claim({ vendor: "v", model: "m", kind: "chat", prompt: "p", params: {}, source: { kind: "text" } }, newAttemptOf);
    if (!claimed.owned) throw new Error("already claimed");
    await trial().submit(claimed, ending).catch(() => undefined);
  }

  it("没发出去、再发一次成了：两次一起清，之后从头再来，照常领到第一单", async () => {
    await send(ENDINGS["never-left"]);
    await send(done);
    expect(under("runs")).toHaveLength(2);

    expect(await after(31)).toBe(1);

    expect(everything()).toEqual({ runs: [], claims: [] });
    expect(trial().read()).toBeNull();
    await send(done);
    expect(trial().read()).toMatchObject({ attemptId: "attempt-1", accepted: "accepted" });
  });

  it("前一次说不准、后一次成了：都留着，那次可能扣过钱的事不能忘", async () => {
    await send(ENDINGS["cut-halfway"]);
    await send(done, trial().read()!.attemptId);
    expect(await after(31)).toBe(0);
    expect(under("runs")).toHaveLength(2);
  });

  it("清到一半断电：剩下的下次接着清，中间再来一次也不会被当成记录坏了", async () => {
    await send(ENDINGS["never-left"]);
    await send(done);
    const [claim] = under("intent-claims");
    fs.rmSync(path.join(appExecutionsRoot(), ".nomi", "intent-claims", claim, "issued.json"));
    expect(trial().read()?.recordDamage).toBeUndefined();
    expect(await after(31)).toBe(1);
    expect(everything()).toEqual({ runs: [], claims: [] });
  });

  it("清到一半锁被别人接走、他又开了新的一单：新单一样不少，这一边就此停手", async () => {
    await send(ENDINGS["never-left"]);
    await send(done);
    const [first, second] = under("runs");
    const claimDir = path.join(appExecutionsRoot(), ".nomi", "intent-claims", under("intent-claims")[0]);
    const move = fs.promises.rename;
    const moving = vi.spyOn(fs.promises, "rename").mockImplementation(async (from, to) => {
      await move(from, to);
      if (from !== path.join(appExecutionsRoot(), ".nomi", "runs", first)) return;
      // 电脑睡了一觉：这边的锁过期，另一个进程照常领走，开了新的一单。
      const lock = path.join(claimDir, "claim.lock");
      fs.writeFileSync(lock, JSON.stringify({ ...JSON.parse(fs.readFileSync(lock, "utf8")), expiresAt: new Date(0).toISOString() }));
      expect(trial().claim({ vendor: "v", model: "m", kind: "chat", prompt: "p", params: {}, source: { kind: "text" } }).owned).toBe(true);
    });
    try { expect(await after(31)).toBe(0); } finally { moving.mockRestore(); }
    expect(under("runs")).toEqual([first, second]);
    expect(fs.existsSync(path.join(claimDir, "issued.json"))).toBe(true);
    expect(fs.existsSync(path.join(claimDir, "claim.lock.epoch"))).toBe(true);
  });

  it("记录读不出来的：不知道成没成，留着", async () => {
    await send(done);
    const [run] = under("runs");
    fs.writeFileSync(path.join(appExecutionsRoot(), ".nomi", "runs", run, "events.ndjson"), "{");
    expect(await after(31)).toBe(0);
    expect(under("runs")).toEqual([run]);
  });
});
