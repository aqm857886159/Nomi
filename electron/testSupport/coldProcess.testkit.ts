import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

/**
 * 测试要起真的新进程时，那份代码只打一次包。
 * 每次起进程都现场转译的话，一次两秒多处理器，产品那头多连进来一个模块就再乘上起的次数。
 * electron：新进程里顶替 electron 的文件（相对 tests/fixtures）；不给就是空的，谁碰谁当场报错。
 */
export async function bundleColdProcess(fixture: string, options: { electron?: string } = {}): Promise<{ file: string; dispose: () => void }> {
  const { build } = createRequire(createRequire(import.meta.url).resolve("vite/package.json"))("esbuild");
  const fixtures = path.resolve(import.meta.dirname, "../../tests/fixtures");
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "nomi-cold-process-")));
  const file = path.join(dir, fixture);
  const noElectron = path.join(dir, "electron.cjs");
  fs.writeFileSync(noElectron, "module.exports = {};");
  await build({
    entryPoints: [path.join(fixtures, fixture)],
    bundle: true, platform: "node", format: "esm", outfile: file, logLevel: "error",
    alias: { electron: options.electron ? path.join(fixtures, options.electron) : noElectron },
    banner: { js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);' },
  });
  const remove = fs.rmSync.bind(fs); // 用它的测试会把 fs 换成假的
  return { file, dispose: () => remove(dir, { recursive: true, force: true }) };
}
