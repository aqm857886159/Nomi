import fs from "node:fs";
import path from "node:path";
import { it } from "vitest";
import { makeTempDir } from "../../../scripts/_test-temp.mjs";

it("测试经 createWriteStream 流式写主人文件：红", () => {
  const dir = makeTempDir("nomi-world-bad-stream-");
  fs.createWriteStream(path.join(dir, "model-catalog.json")).end("{}");
});
