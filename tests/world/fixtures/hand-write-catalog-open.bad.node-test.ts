import fs from "node:fs";
import path from "node:path";
import { it } from "vitest";
import { makeTempDir } from "../../../scripts/_test-temp.mjs";

it("测试经 fs.openSync(w) 绕过 writeFile 写主人文件：打开那一刻即红", () => {
  const dir = makeTempDir("nomi-world-bad-open-");
  const fd = fs.openSync(path.join(dir, "model-catalog.json"), "w");
  fs.closeSync(fd);
});
