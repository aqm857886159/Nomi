// 冻结主人命名空间（D-test-world-owner-only C'）：测试时给主人模块末尾注入「自引用后 Object.freeze」。
// 冻住之后 `vi.spyOn(命名空间, …)` 和 `Object.defineProperty(命名空间, …)` 都抛，结构上做不出来；
// 只在 vitest 里装（vitest.config.ts 的 plugins），不进产品构建。
import path from "node:path";
import type { VitestPluginContext } from "vitest/node";
import { isOwnerModule } from "./ownerModules";

const SCRIPT = /\.[cm]?[jt]sx?$/;

/** 这个模块转换时要不要注入冻结。transform 和缓存键问的是同一句。 */
function freezes(code: string, id: string): boolean {
  const file = id.split("?")[0];
  return SCRIPT.test(file) && !file.includes("/node_modules/") && isOwnerModule(file, code);
}

export function ownerFreezePlugin() {
  return {
    name: "nomi-world-freeze-owner-namespace",
    enforce: "pre" as const,
    // Vitest 跨次缓存转换结果，默认只认源码和配置；要不要冻结还看主人名单（含按目录读出来的），得进缓存键。
    configureVitest({ defineCacheKeyGenerator }: VitestPluginContext) {
      defineCacheKeyGenerator(({ id, sourceCode }) => (freezes(sourceCode, id) ? "frozen-owner" : "plain"));
    },
    transform(code: string, id: string) {
      if (!freezes(code, id)) return null;
      const file = id.split("?")[0];
      const self = `./${path.basename(file)}`;
      return {
        code: `${code}\nimport * as __nomiOwnerNamespace from ${JSON.stringify(self)};\nObject.freeze(__nomiOwnerNamespace);\n`,
        map: null,
      };
    },
  };
}
