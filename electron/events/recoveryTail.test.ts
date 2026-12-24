// 重开项目时接回画布的那几笔:写进去什么、读回来就是什么;缺了一点就停在那里,绝不拿残的往画布上放。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ app: { getPath: () => os.tmpdir(), getAppPath: () => process.cwd() } }));

import { appendEvents, readEvents, readRecoveryTail, resetEventLogStateForTests, setEventLogProjectDirResolverForTests, setEventLogSecretsProvider } from "./eventLogRepository";

let root = "";
const eventsDir = () => path.join(root, ".nomi", "events");
const logFile = () => path.join(eventsDir(), "log-0.jsonl");
const sidecars = () => fs.readdirSync(path.join(eventsDir(), "sidecar")).map((name) => path.join(eventsDir(), "sidecar", name));
/** 改盘上第 n 行(从 0 数):测的是「写完以后被动过」,不经过写者。 */
const editLine = (n: number, edit: (line: string) => string) => {
  const lines = fs.readFileSync(logFile(), "utf8").split("\n");
  lines[n] = edit(lines[n]);
  fs.writeFileSync(logFile(), lines.join("\n"));
};

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-recovery-"));
  setEventLogProjectDirResolverForTests(() => root);
  setEventLogSecretsProvider(() => ["sk-test-supersecret-12345"]);
});
afterEach(() => {
  resetEventLogStateForTests();
  fs.rmSync(root, { recursive: true, force: true });
});

let id = 0;
const evt = (type: string, payload: Record<string, unknown> = {}, extra: { txnId?: string; source?: "user" | "system" } = {}) =>
  ({ id: `evt_${(id += 1)}`, source: "user" as const, type, payload, ...extra });
const prompt = (text: string, txnId?: string) => evt("canvas.node.updated", { nodeId: "n1", patch: { prompt: text } }, { txnId });
const whole = (text: string) => evt("canvas.snapshot.restored", { nodes: [{ id: "n1", prompt: text }], edges: [], groups: [] });
/** 读回来的那几笔里的字,够认出是哪一笔。 */
const texts = (afterSeq = 0) => readRecoveryTail("p1", afterSeq).map(({ payload }) =>
  (payload.patch as { prompt?: string } | undefined)?.prompt ?? (payload.nodes as { prompt?: string }[] | undefined)?.[0]?.prompt);

describe("画布事件写进去什么,读回来就是什么", () => {
  it.each([
    ["本机图片链接", { nodeId: "n1", patch: { result: { url: "nomi-local://asset/p1/assets/generated/2026-12/shot.png?token=a%2Bb" } } }],
    ["邮箱、电话、网址、钥匙样子的字", { nodeId: "n1", patch: { prompt: "致电 13800138000 或 hi@nomi.example，见 https://nomi.example/a?key=1，sk-test-supersecret-12345" } }],
    ["字段名像密钥", { nodeId: "n1", patch: { meta: { token: "风铃", password: "芝麻开门", authorization: "授权书" } } }],
    ["上游原话字段", { nodeId: "n1", patch: { runs: [{ id: "r1", error: "NOMI_ERR::x::", upstreamMsg: "原话" }] } }],
    ["30 万字的正文", { nodeId: "n1", patch: { prompt: "长".repeat(300_000) } }],
    ["内容里写着序号", { nodeId: "n1", patch: { prompt: '"seq":999,"ts":"x"}' } }],
  ])("%s", (_name, payload) => {
    appendEvents("p1", [evt("canvas.node.updated", payload)]);
    resetEventLogStateForTests();
    appendEvents("p1", [prompt("后面接着改")]);
    const [first, second] = readRecoveryTail("p1", 0);
    expect(first).toEqual({ seq: 1, type: "canvas.node.updated", payload });
    expect(second.seq).toBe(2);
  });

  // 放开的只有画布那几类。同一份日志里给人看的记录,各按真写口的形状来一条:照旧遮,重放也拿不到。
  const said = "致电 hi@nomi.example，sk-test-supersecret-12345，nomi-local://asset/p1/assets/generated/shot.png";
  it.each<[string, string, Record<string, unknown>]>([
    ["Agent 对话", "agent.turn.started", { sessionId: "s1", promptHead: said }],
    ["Agent 调工具", "agent.tool.proposed", { toolCallId: "t1", toolName: "canvas.edit", args: { prompt: said } }],
    ["供应商调用", "vendor.call.requested", { runId: "r1", recipe: { prompt: said } }],
    ["审片", "review.technical.completed", { nodeId: "n1", assetUrl: said, verdict: "ok" }],
  ])("不是画布的照旧遮,哪怕和画布写在同一批:%s", (_name, type, payload) => {
    appendEvents("p1", [evt(type, payload), prompt(said)]);
    const [record, canvas] = fs.readFileSync(logFile(), "utf8").trim().split("\n");
    for (const secret of ["hi@nomi.example", "supersecret", "nomi-local://"]) {
      expect(record).not.toContain(secret);
      expect(canvas).toContain(secret);
    }
    expect(readEvents("p1").map((event) => event.v)).toEqual([1, 2]);
    expect(texts()).toEqual([said]);
  });

  it.skipIf(process.platform === "win32")("新建的日志和小文件只给本人读写", () => {
    appendEvents("p1", [prompt("长".repeat(5_000))]);
    for (const file of [logFile(), ...sidecars()]) expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });
});

describe("从哪里接、接到哪里停", () => {
  it("没有整张画布:从存盘位置往后接,别的事件跳过", () => {
    appendEvents("p1", [prompt("一"), evt("agent.turn.started"), prompt("二"), prompt("三")]);
    expect(texts(1)).toEqual(["二", "三"]);
    expect(texts(4)).toEqual([]);
  });

  it("有整张画布:拿最后一份完整的作底;旧版本留下的尾巴在它前面,不碍事", () => {
    appendEvents("p1", [prompt("旧"), whole("底一"), whole("底二"), prompt("新")]);
    editLine(0, (line) => line.replace('"v":2', '"v":1'));
    expect(texts()).toEqual(["底二", "新"]);
  });

  it("最后那份整张画布残了:退到前一份完整的,停在残的那份前面", () => {
    appendEvents("p1", [whole("底一"), prompt("新"), whole("长".repeat(5_000)), prompt("后")]);
    for (const file of sidecars()) fs.rmSync(file);
    expect(texts()).toEqual(["底一", "新"]);
  });

  it.each<[string, () => void]>([
    ["0.25.1 写的(可能遮过字)", () => editLine(1, (line) => line.replace('"v":2', '"v":1'))],
    ["小文件丢了", () => sidecars().forEach((file) => fs.rmSync(file))],
    ["小文件被改过", () => sidecars().forEach((file) => fs.appendFileSync(file, " "))],
    ["只剩开头 256 个字", () => editLine(1, (line) => line.replace(/,"sidecarRef":"[^"]*"/, ""))],
    ["这一行读不懂", () => editLine(1, (line) => line.slice(0, 80))],
    ["少了一行", () => editLine(1, () => "")],
  ])("%s:停在它前面,后面的也不用", (_name, damage) => {
    appendEvents("p1", [prompt("一"), prompt("长".repeat(5_000)), prompt("三")]);
    damage();
    expect(texts()).toEqual(["一"]);
  });

  it("停在一次操作中间:那次操作整个不用,不留一半", () => {
    appendEvents("p1", [prompt("一"), prompt("二甲", "txn"), prompt("长".repeat(5_000), "txn")]);
    sidecars().forEach((file) => fs.rmSync(file));
    expect(texts()).toEqual(["一"]);
  });

  it("写盘失败过:号空着,读回来停在缺口前面", () => {
    appendEvents("p1", [prompt("一")]);
    const append = vi.spyOn(fs, "appendFileSync").mockImplementationOnce(() => { throw new Error("ENOSPC"); });
    expect(appendEvents("p1", [prompt("没写进去")])).toEqual([]);
    append.mockRestore();
    appendEvents("p1", [prompt("三")]);
    expect(texts()).toEqual(["一"]);
  });

  it("停下以后,主进程直接改盘的那几笔照样接上(它们已经在项目文件里)", () => {
    appendEvents("p1", [whole("底"), prompt("残"), evt("canvas.node.updated", { nodeId: "n1", patch: { prompt: "付费结果" } }, { source: "system" })]);
    editLine(1, (line) => line.replace('"v":2', '"v":1'));
    expect(texts()).toEqual(["底", "付费结果"]);
  });

  it("没有日志、项目认不出:什么都不接,也不动盘", () => {
    expect(readRecoveryTail("p1", 0)).toEqual([]);
    expect(fs.existsSync(eventsDir())).toBe(false);
    setEventLogProjectDirResolverForTests(() => null);
    expect(readRecoveryTail("p1", 0)).toEqual([]);
  });
});
