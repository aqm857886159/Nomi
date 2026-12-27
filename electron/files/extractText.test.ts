import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { extractTextFromBytes } from "./extractText";

describe("extractTextFromBytes (real libs)", () => {
  it("reads plain text + markdown + csv as utf8", async () => {
    expect(await extractTextFromBytes(Buffer.from("hello\nworld"), "text/plain", "a.txt")).toBe("hello\nworld");
    expect(await extractTextFromBytes(Buffer.from("# 标题"), "text/markdown", "b.md")).toBe("# 标题");
    expect(await extractTextFromBytes(Buffer.from("a,b\n1,2"), "text/csv", "d.csv")).toContain("a,b");
  });

  it("returns null for unknown binary", async () => {
    expect(await extractTextFromBytes(Buffer.from([0, 1, 2, 3]), "application/octet-stream", "x.bin")).toBeNull();
  });

  it("caps overly long content", async () => {
    const long = "x".repeat(200_000);
    const out = (await extractTextFromBytes(Buffer.from(long), "text/plain", "big.txt")) || "";
    expect(out.length).toBeLessThan(long.length);
    expect(out).toContain("已截断");
  });
});

// 样本是提交进仓的真实文件，期望值是升级前（SheetJS 0.18.5）读出来的原文：换解析库版本不许改变创作者看到的一个字。
const SHEETS = join(__dirname, "__fixtures__", "sheets");
const expected = JSON.parse(readFileSync(join(SHEETS, "expected-0.18.5.json"), "utf8"));
// 盘上加 .bin 后缀：真表格是二进制文件；交给解析器的仍是创作者看到的文件名。
const readSheet = (name: string) => extractTextFromBytes(readFileSync(join(SHEETS, `${name}.bin`)), "", name);

describe("extractTextFromBytes (spreadsheets)", () => {
  it.each(["multi.xlsx", "multi.xls"])("reads %s exactly as before", async (name) => {
    expect(await readSheet(name)).toBe(expected[name]);
  });

  it("truncates an oversize sheet at the same place with the same sentence", async () => {
    const out = (await readSheet("oversize.xlsx")) ?? "";
    const want = expected["oversize.xlsx"];
    expect(out.length).toBe(want.length);
    expect(out.slice(-want.tail.length)).toBe(want.tail);
    expect(createHash("sha256").update(out).digest("hex")).toBe(want.sha256);
  });

  it("returns null for a broken file", async () => {
    expect(await readSheet("corrupt.xlsx")).toBeNull();
  });
});

describe("extractTextFromBytes (hostile spreadsheets)", () => {
  afterEach(() => {
    delete (Object.prototype as { c?: unknown }).c;
  });

  // CVE-2023-30533：批注的单元格地址写成 __proto__。
  it("does not pollute Object.prototype", async () => {
    await readSheet("proto-pollution.xlsx");
    expect(({} as { c?: unknown }).c).toBeUndefined();
  });

  // CVE-2024-22363：样式表里六十万个不闭合的注释开头。解析是同步的，旧版本要回溯两分钟以上，
  // 修过的版本几十毫秒；判分就是用例本身的超时，不另立一条耗时断言。
  // 30 秒是 vitest 配置的用例默认超时：同一台机器上旧库（0.18.5）跑了 236 秒、修过的 0.20.3 几十毫秒，
  // 差几千倍，机器快慢翻不了案；这是有意按超时判，别调大超时，也别缩小样本。
  it("does not stall on a backtracking payload", async () => {
    expect(await readSheet("redos.xlsx")).not.toBeNull();
  });
});
