# 方向检查：`src/vendor/tablerIcons.ts` 手工登记表漏导新增图标

**这一处的全图在哪**：表外（构建 alias：`vite.config.ts:251-254` → `src/vendor/tablerIcons.ts`，扫描单测：`src/vendor/tablerIcons.structure.test.ts`，语义登记：`docs/design/nomi-design-system.md` §6）。

### 0. 一句话根因

`tsc` 和 `vitest` 解析真实 `@tabler/icons-react` 包，而 Vite 构建通过 alias 改读手工维护的 `src/vendor/tablerIcons.ts`，每新增一个图标都会在「写组件」之后才在 `tablerIcons.structure.test.ts` 或打包阶段暴露漏登，且还要再补一行 §6 语义登记表。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `1fa1aaecf3` (`IconAt`) | 源码导入 `IconAt`，`src/vendor/tablerIcons.ts` 缺转发导出 | 双源（真包 vs 手工 barrel） |
| `9eaed900b0` (`IconBoxAlignLeft` / `IconBoxAlignRight`) | 两颗裁剪钮导入新图标，未同步登记进 `src/vendor/tablerIcons.ts` 与 §6 | 双源（真包 vs 手工 barrel） |
| 本次 (`IconBookmark`) | `SelectionPromptSaveController.tsx:5` 换用 `IconBookmark`，未同步登记进 `src/vendor/tablerIcons.ts` 与 §6 | 双源（真包 vs 手工 barrel） |

### 2. 为什么这一类会一直出现

类型检查、单测与编辑器自动补全都直接从 `@tabler/icons-react` 取符号，开发时没有任何反馈提示「还要改手工 barrel」。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 下一次新需求引入词典外 Tabler 图标时，依然会先过 `tsc`，再在 `pre-push` 被 `tablerIcons.structure.test.ts` 与 `check:icon-semantics` 拦截 | 新增任意未登记图标后跑 `node node_modules/vitest/vitest.mjs run src/vendor/tablerIcons.structure.test.ts` |

### 4. 靶子独立性检查

- `src/vendor/tablerIcons.structure.test.ts` 扫源码导入并核对 `tablerIcons.ts`，准确拦住了构建期才会炸的漏登；靶子本身无误。

### 5. 这一整块归谁（P0）

这一整块：渲染层对 `@tabler/icons-react` 的按需导出与构建优化。
归谁：`@tabler/icons-react@3.59.0`（`package.json:351`）与 Vite alias 登记表 `src/vendor/tablerIcons.ts:1`（由 `vite.config.ts:251-254` 接入）。
我们哪里绕开了它：开发期（`tsc` / `vitest`）直接解析真包，而构建期靠手工维护的 `src/vendor/tablerIcons.ts` 子集导出，两者不是同一份真源。

**成熟实现对照**：Vite/Rollup 生态通常直接按子路径导入（如 `@tabler/icons-react/dist/esm/icons/IconX.mjs`）或由构建插件自动改写导入（如 `vite-plugin-imp` / unplugin 方案），避免手写子集 barrel；仓内暂沿用 `vite.config.ts:251-254` 既有 alias，后续评估是否去掉手工 `tablerIcons.ts` 改为构建插件或自动生成。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 同一类是否再出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 本次补齐 `IconBookmark` 导出与 §6 登记 | 低（仅本次 2 行） | 会（每次新增图标仍需手改） | 低 | 仅作本次门岗收口 |
| 换一种做法 | 让构建直接按需 tree-shake 或用脚本/插件从源码自动生成 alias 导出 | 需改 `vite.config.ts` 并验证打包体积与开发热更新 | 不会 | 中 | 后续独立 PR |
| 删掉 | 删掉 `vite.config.ts:251-254` alias 与手工 `tablerIcons.ts`（先核实打包产物/冷启动影响） | 需测构建体积与 dev 启动耗时 | 不会 | 中 | 与「换一种做法」一并评估 |

### 7. 用户要权衡的核心

现在只补 `IconBookmark` 可立刻放行本次分支且不扩改构建配置；彻底消除同类返工需另开小 PR 验证去掉手工 `tablerIcons.ts` 后的打包体积与构建时间。

## 特征测试清单

- `src/vendor/tablerIcons.structure.test.ts`（已钉住：源码导入的每个 `@tabler/icons-react` 图标必须已在 `src/vendor/tablerIcons.ts` 导出）
- `scripts/check-icon-semantics.mjs`（已钉住：新图标必须在 `docs/design/nomi-design-system.md` §6 登记）
