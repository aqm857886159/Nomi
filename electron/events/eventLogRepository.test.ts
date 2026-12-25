import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  app: { getPath: () => os.tmpdir(), getAppPath: () => process.cwd() },
}));

import {
  appendEvents,
  readEvents,
  resetEventLogStateForTests,
  setEventLogProjectDirResolverForTests,
  setEventLogSecretsProvider,
} from "./eventLogRepository";
import * as logger from "../logging/logger";
import { redactDeep } from "../shared/redaction/redactKernel";
import { stripOversizeStrings } from "./eventLogRepository";

let tmpRoot = "";

beforeEach(() => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-events-"));
  setEventLogProjectDirResolverForTests((projectId) => (projectId === "missing" ? null : path.join(tmpRoot, projectId)));
  setEventLogSecretsProvider(() => ["sk-test-supersecret-12345"]);
  fs.mkdirSync(path.join(tmpRoot, "p1"), { recursive: true });
});

afterEach(() => {
  resetEventLogStateForTests();
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

const evt = (type: string, payload: Record<string, unknown> = {}) =>
  ({ id: `evt_${Math.random().toString(36).slice(2)}`, source: "agent" as const, type, payload });

describe("eventLogRepository", () => {
  it("append 统一编号 seq,读回按序", () => {
    appendEvents("p1", [evt("agent.turn.started"), evt("agent.tool.proposed")]);
    appendEvents("p1", [evt("agent.turn.finished")]);
    const events = readEvents("p1");
    expect(events.map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(events[0].v).toBe(1);
    expect(events[0].ts).toMatch(/^\d{4}-/);
  });

  it("reading a missing or empty history leaves it exactly as found", () => {
    const dir = path.join(tmpRoot, "p1", ".nomi", "events");
    expect(readEvents("p1")).toEqual([]);
    expect(fs.existsSync(dir)).toBe(false);
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "log-0.jsonl");
    fs.writeFileSync(file, "");
    expect(readEvents("p1")).toEqual([]);
    expect(fs.statSync(file).size).toBe(0);
  });

  it("routes preview diagnostics before opening a writer, including mixed batches", () => {
    const info = vi.spyOn(logger, "logInfo").mockImplementation(() => undefined);
    try {
      const preview = [evt("preview.local.response", { status: 206 }), evt("preview.video.state", { state: "playing" })];
      const dir = path.join(tmpRoot, "p1", ".nomi", "events");
      expect(appendEvents("p1", preview).length).toBe(0);
      expect(fs.existsSync(dir)).toBe(false);
      const batch = appendEvents("p1", [evt("canvas.node.added"), ...preview, evt("agent.turn.finished")]);
      expect(batch.map(e => [e.seq, e.type])).toEqual([[1, "canvas.node.added"], [2, "agent.turn.finished"]]);
      expect(readEvents("p1")).toEqual(batch);
      expect(info.mock.calls.map(call => call[1])).toEqual([...preview, ...preview].map(e => e.type));
    } finally {
      info.mockRestore();
    }
  });

  it("单段全损(解析为空但含 seq)时按行尾的 seq 恢复,不重号", () => {
    // 模拟:唯一段 log-0.jsonl 的行全部 JSON 损坏(parseLines 得空),行尾我们自己写的 "seq":N,"ts" 还在。
    // 旧逻辑 segments.length===1 → seq 回退 0 → 下一条 append 得 seq 1,与历史重号。
    const eventsDir = path.join(tmpRoot, "p1", ".nomi", "events");
    fs.mkdirSync(eventsDir, { recursive: true });
    fs.writeFileSync(
      path.join(eventsDir, "log-0.jsonl"),
      '"type":"x","seq":3,"ts":"2026-12-01T00:00:00.000Z"}\n"type":"y","payload":{"prompt":"\\"seq\\":999"},"seq":5,"ts":"2026-12-01T00:00:01.000Z"}\n',
    );
    resetEventLogStateForTests();
    const appended = appendEvents("p1", [evt("agent.turn.started")]);
    expect(appended[0].seq).toBe(6); // 5(高水位)+1,绝不回到 1,也不认内容里写着的 999
  });

  it("重启(内存态清空)后 seq 从磁盘恢复继续递增", () => {
    appendEvents("p1", [evt("a"), evt("b")]);
    resetEventLogStateForTests();
    setEventLogProjectDirResolverForTests((projectId) => path.join(tmpRoot, projectId));
    appendEvents("p1", [evt("c")]);
    expect(readEvents("p1").map((e) => e.seq)).toEqual([1, 2, 3]);
  });

  it("撕裂尾行容忍:最后半行损坏不影响读取与续写", () => {
    appendEvents("p1", [evt("a")]);
    const logPath = path.join(tmpRoot, "p1", ".nomi", "events", "log-0.jsonl");
    fs.appendFileSync(logPath, '{"v":1,"seq":2,"type":"torn'); // 模拟崩溃撕裂
    resetEventLogStateForTests();
    setEventLogProjectDirResolverForTests((projectId) => path.join(tmpRoot, projectId));
    const before = fs.readFileSync(logPath);
    expect(readEvents("p1")).toHaveLength(1);
    expect(fs.readFileSync(logPath).equals(before)).toBe(true);
    appendEvents("p1", [evt("b")]);
    expect(readEvents("p1").map((e) => e.seq)).toEqual([1, 2]);
  });

  it("API key 绝不落盘:已知密钥与 sk- 形态全部脱敏(评测安全铁律)", () => {
    appendEvents("p1", [
      evt("agent.tool.proposed", {
        url: "https://api.x.com/v1?key=sk-test-supersecret-12345",
        apiKey: "whatever-value",
        note: "auth sk-abcdefgh12345678 done",
      }),
    ]);
    const raw = fs.readFileSync(path.join(tmpRoot, "p1", ".nomi", "events", "log-0.jsonl"), "utf8");
    expect(raw).not.toContain("sk-test-supersecret-12345");
    expect(raw).not.toContain("whatever-value");
    expect(raw).not.toContain("sk-abcdefgh12345678");
  });

  it("超 4KB 的 payload 字段截断落 sidecar;readEvents 回读还原全文(重放不拿残值)", () => {
    const big = "x".repeat(10_000);
    const bigObject = { node: { id: "n1", prompt: "y".repeat(9_000) } };
    appendEvents("p1", [evt("agent.tool.completed", { resultHead: big, small: "ok" })]);
    appendEvents("p1", [evt("canvas.node.added", bigObject)]);
    // 磁盘上的 JSONL 行是截断形态(防爆炸)
    const raw = fs.readFileSync(path.join(tmpRoot, "p1", ".nomi", "events", "log-0.jsonl"), "utf8");
    expect(raw).toContain('"truncated":true');
    expect(raw.length).toBeLessThan(big.length);
    // readEvents 经 sidecar 还原:字符串原样、对象 JSON.parse 回结构
    const [first, second] = readEvents("p1");
    expect(first.payload.resultHead).toBe(big);
    expect(first.payload.small).toBe("ok");
    expect(second.payload.node).toEqual(bigObject.node);
  });

  it("项目不可解析时静默跳过(旁路绝不打断主流程)", () => {
    expect(appendEvents("missing", [evt("a")])).toEqual([]);
    expect(readEvents("missing")).toEqual([]);
  });

});

describe("redactDeep", () => {
  it("递归清洗嵌套结构与敏感字段名,不改入参", () => {
    const input = { nested: { authorization: "Bearer abc12345678901234", list: ["sk-1234567890abcdef"] } };
    const out = redactDeep(input, []);
    expect(JSON.stringify(out)).not.toContain("abc12345678901234");
    expect(JSON.stringify(out)).not.toContain("sk-1234567890abcdef");
    expect(input.nested.authorization).toContain("abc12345678901234"); // 入参不被修改
  });

  // 黑名单→对 query 鉴权参数补白名单:?key= / &token= 等的值,无论是否 URL 编码都脱敏
  // (此前只盖对象字段名 + sk-/Bearer 值,query 形态密钥漏网)。
  it("脱敏 URL query 里的鉴权参数值(含编码)", () => {
    const out = redactDeep(
      { url: "https://api.x.com/v1/gen?model=foo&key=secretKEY123&token=AbC%2Bd123", note: "ok" },
      [],
    );
    const s = JSON.stringify(out);
    expect(s).not.toContain("secretKEY123");
    expect(s).not.toContain("AbC%2Bd123");
    expect(s).toContain("model=foo"); // 非鉴权参数保留
    expect(s).toContain("ok");
  });
});

describe("超大字段硬上限(旁路观察不许拖死主进程)", () => {
  // 2026-08-20 用户报「九宫格切图卡了半个小时」：写路径是同步跑在主进程的，
  // 一条带 11MB base64 的 patch 会让 redactDeep 逐密钥 split/join + 两遍全局正则、
  // sha256 整串、再 writeFileSync 一份 11MB sidecar。十条 = 上百 MB 同步 IO，app 全冻。
  const huge = `data:image/png;base64,${"A".repeat(2 * 1024 * 1024)}`;

  it("大字符串被换成体积标记：不留全文、不算 sha256", () => {
    const out = stripOversizeStrings({ nodeId: "n1", patch: { result: { url: huge } } }) as unknown as {
      nodeId: string;
      patch: { result: { url: { truncated: boolean; oversize: boolean; byteSize: number; sha256: string } } };
    };
    expect(out.nodeId).toBe("n1"); // 小字段原样穿过
    const field = out.patch.result.url;
    expect(field.truncated).toBe(true);
    expect(field.oversize).toBe(true);
    expect(field.byteSize).toBeGreaterThan(2 * 1024 * 1024);
    expect(field.sha256).toBe(""); // 不哈希——哈希本身就是那笔要命的开销
  });

  it("落盘后日志里不含大字段全文，也不写 sidecar 大文件", () => {
    appendEvents("p1", [evt("agent.tool.completed", { nodeId: "n1", patch: { result: { url: huge } } })]);
    const dir = path.join(tmpRoot, "p1", ".nomi", "events");
    const logBytes = fs
      .readdirSync(dir)
      .filter((name) => name.endsWith(".jsonl"))
      .reduce((sum, name) => sum + fs.statSync(path.join(dir, name)).size, 0);
    expect(logBytes).toBeLessThan(64 * 1024); // 11MB 的图绝不进日志
    const sidecarDir = path.join(dir, "sidecar");
    const sidecarBytes = fs.existsSync(sidecarDir)
      ? fs.readdirSync(sidecarDir).reduce((sum, name) => sum + fs.statSync(path.join(sidecarDir, name)).size, 0)
      : 0;
    expect(sidecarBytes).toBeLessThan(64 * 1024);
    expect(readEvents("p1")).toHaveLength(1); // 事件本身照记：少记内容，不少记事
  });
});
