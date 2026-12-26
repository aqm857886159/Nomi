# 方向检查：`.mts` 模块在 `tsconfig.json` 下需使用 `.mjs` 扩展名导入

- **直接原因**：`src/design/identity.tsx:3` 此前省略了扩展名（`./brandPlaces`）导入 `src/design/brandPlaces.mts`。在 TypeScript 5.9.3 + `moduleResolution: "Bundler"`（`tsconfig.json:8`）且 `allowImportingTsExtensions: false` 下，无扩展名不解析 `.mts`（报 `TS2307`），`.mts` 又禁止直接写进导入路径。
- **修复**：改为 `import { BRAND_PLACES } from './brandPlaces.mjs'`（对齐 Vite 7 ESM 解析与仓内 `.mts` / `.mjs` 约定），并同 commit 把 `docs/design/nomi-design-system.md:965` 过期过渡行 `NomiAgentFace` 更新为 `NomiAgentFigure`。
- 这一整块：跨 Node 脚本与渲染层共用的品牌位置登记表 `src/design/brandPlaces.mts` 及其在 `src/design/identity.tsx` 的导入路径。
- 归谁：TypeScript 模块解析规则（`tsconfig.json:8`，`moduleResolution: "Bundler"`）与唯一登记表 `src/design/brandPlaces.mts:6`。
- 我们哪里绕开了它：`src/design/identity.tsx:3` 在合并 `origin/main` 的 `brandPlaces.mts` 时沿用了 `.ts` 省略扩展名的写法，未带 `.mjs` 扩展名。
- **预防与核验**：仓内无扩展名导入与误写 `.ts` 后缀的引用均为 0；待上游/评审跑类型检查与 Vite 构建确认 `TS2307` 清零。
