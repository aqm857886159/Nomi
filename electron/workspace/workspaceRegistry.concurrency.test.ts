import { describe, it, expect } from "vitest";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { listRecentWorkspaces, recentWorkspacesPath } from "./workspaceRegistry";

const tsxCli = path.resolve(__dirname, "../../node_modules/tsx/dist/cli.mjs");
type Receipt = { id: string; returned: string[] };
type Writer = {
  prefix: string;
  code: number | null;
  signal: NodeJS.Signals | null;
  stderr: string;
  error?: string;
  rows: Receipt[];
};

function run(root: string, prefix: string, count: number, failAfterWrite = false): Promise<Writer> {
  const worker = path.join(root, "worker.ts");
  return new Promise((resolve) => {
    const result: Writer = { prefix, code: null, signal: null, stderr: "", rows: [] };
    const child = spawn(process.execPath, [tsxCli, worker, prefix, String(count), failAfterWrite ? "fail" : "ok"], {
      env: { ...process.env, RR: root }, stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    child.stdout.setEncoding("utf8").on("data", (text: string) => { stdout += text; });
    child.stderr.setEncoding("utf8").on("data", (text: string) => { result.stderr += text; });
    child.on("error", (error) => { result.error = error.message; });
    child.once("close", (code, signal) => {
      result.code = code;
      result.signal = signal;
      try {
        const rows = JSON.parse(stdout);
        if (!Array.isArray(rows)) throw new Error("Missing writer receipts");
        result.rows = rows;
      } catch (error) {
        result.error ??= String(error);
      }
      resolve(result);
    });
  });
}

function fixture(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-registry-race-"));
  fs.writeFileSync(path.join(root, "worker.ts"), [
    `import { bindWorkspaceLocation } from ${JSON.stringify(path.resolve(__dirname, "workspaceRegistry.ts"))};`,
    "const root = process.env.RR; const [, , p, count, mode] = process.argv;",
    "const rows = [];",
    "try {",
    "  for (let i = 0; i < Number(count); i++) {",
    "    const id = p + '-' + i;",
    "    const entries = bindWorkspaceLocation(root, { id, name: id, rootPath: root });",
    "    rows.push({ id, returned: entries.map(e => e.id) });",
    "  }",
    "  if (mode === 'fail') throw new Error('controlled writer failure');",
    "} catch (error) {",
    "  console.error(p, 'completed', rows.length, error); process.exitCode = 1;",
    "} finally { process.stdout.write(JSON.stringify(rows)); }",
  ].join("\n"));
  return root;
}

function verify(writers: Writer[], count: number, raw: string[], listed: string[], prefixes = ["A", "B"]) {
  const expected = prefixes.flatMap(prefix => Array.from({ length: count }, (_, i) => prefix + "-" + i));
  const failed = writers.filter(({ code, signal, error, rows, prefix }) =>
    code !== 0 || signal !== null || error !== undefined || rows.length !== count ||
    rows.some((r, i) => r?.id !== prefix + "-" + i || !Array.isArray(r.returned) || !r.returned.includes(r.id)),
  );
  const incomplete = writers.length !== prefixes.length || prefixes.some(p => !writers.some(w => w.prefix === p));
  const lost = expected.filter(id => !listed.includes(id)).length;
  if (incomplete || failed.length || lost || [raw, listed].some(ids => ids.length !== expected.length || expected.some(id => !ids.includes(id)))) {
    throw new Error((incomplete || failed.length ? "writer failed " : "registry mismatch ") + JSON.stringify({ lost, raw, listed, writers }));
  }
  expect(lost).toBe(0);
}

function verifyDisk(root: string, writers: Writer[], count: number, prefixes?: string[]) {
  const read = (fn: () => string[]) => {
    try { return fn(); }
    catch (error) { throw Object.assign(new Error("registry read failed " + JSON.stringify(writers)), { cause: error }); }
  };
  const raw = read(() => JSON.parse(fs.readFileSync(recentWorkspacesPath(root), "utf8")).map((e: { id: string }) => e.id));
  const listed = read(() => listRecentWorkspaces(root).map(e => e.id));
  verify(writers, count, raw, listed, prefixes);
}

describe("注册表并发写不丢条目（poison 根因回归）", () => {
  it.skipIf(!fs.existsSync(tsxCli))("两进程各写 40 条 → 全留存（无锁会丢约一半）", async () => {
    const root = fixture();
    const writers = await Promise.all([run(root, "A", 40), run(root, "B", 40)]);
    verifyDisk(root, writers, 40);
  }, 30000);

  it("拒绝两个成功写者各自从同一旧表发布造成的覆盖", () => {
    // Controlled stale snapshots. Both calls return their own ID. Only B survives.
    let disk: string[] = [];
    const old = disk.slice();
    const writers = ["A", "B"].map(prefix => {
      const id = prefix + "-0";
      return { prefix, code: 0, signal: null, stderr: "", rows: [{ id, returned: [...old, id] }] };
    });
    for (const writer of writers) disk = writer.rows[0]!.returned;
    expect(disk).toEqual(["B-0"]);
    expect(() => verify(writers, 1, disk, disk)).toThrow(/registry mismatch .*"lost":1/);
  });

  it.skipIf(!fs.existsSync(tsxCli))("即使完整写入也拒绝异常退出的写者，并保留首错", async () => {
    const root = fixture();
    const writer = await run(root, "A", 1, true);
    expect(writer.rows).toEqual([{ id: "A-0", returned: ["A-0"] }]);
    expect(writer.code).toBe(1);
    expect(writer.signal).toBeNull();
    expect(writer.stderr).toContain("controlled writer failure");
    expect(() => verifyDisk(root, [writer], 1, ["A"])).toThrow(/writer failed .*controlled writer failure/);
  });
});
