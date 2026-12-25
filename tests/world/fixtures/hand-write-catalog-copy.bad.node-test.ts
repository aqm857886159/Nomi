import { makeTempDir } from "../../../scripts/_test-temp.mjs";
// 反例：把含主人文件的目录整个拷过去（cp 也是写）。只有 cpSync 这一步该红。
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

it("cpSync 一个含 model-catalog.json 的目录", () => {
  const src = makeTempDir("nomi-fixture-src-");
  fs.mkdirSync(path.join(src, "inner"), { recursive: true });
  // 由不装写锁的 Node 子进程造来源，避免依赖系统 cp 命令。
  execFileSync(process.execPath, ["-e", 'require("node:fs").writeFileSync(process.argv[1], "x")', path.join(src, "inner", "model-catalog.json")]);
  const dest = makeTempDir("nomi-fixture-dest-");
  fs.cpSync(src, path.join(dest, "copied"), { recursive: true });
  expect(fs.readFileSync(path.join(dest, "copied", "inner", "model-catalog.json"), "utf8")).toBe("x");
});
