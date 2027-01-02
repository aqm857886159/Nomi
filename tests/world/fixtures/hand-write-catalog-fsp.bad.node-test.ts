import { writeFile } from "node:fs/promises";
import path from "node:path";
import { it } from "vitest";
import { makeTempDir } from "../../../scripts/_test-temp.mjs";

it("测试经 node:fs/promises 具名 writeFile 写主人文件：红", async () => {
  const dir = makeTempDir("nomi-world-bad-fsp-");
  await writeFile(path.join(dir, "model-catalog.json"), "{}");
});
