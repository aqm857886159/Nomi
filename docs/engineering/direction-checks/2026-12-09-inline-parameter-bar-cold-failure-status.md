# 方向检查：生成底栏冷启动目录加载失败状态被吞（RW 类根因复盘）

**这一处的全图在哪**：表外（`InlineParameterBar.tsx` 仅按前缀落入 `archetype-panel-request`、`composer-bar-yield`、`window-shell-layout`，未在 `docs/engineering/seams.json` 单列「目录状态机 `ModelCatalogStatus` → 生成底栏各分支渲染」）。全链路：目录缓存与回读 `modelCatalogCache.ts` → 状态派生 `deriveModelCatalogStatus`（`src/config/modelCatalogStatus.ts:36-88`）→ `deriveGenerationModelCatalogStatus`（`src/workbench/generationCanvas/adapters/modelOptionsAdapter.ts:32-41`）→ 唯一底栏宿主 `InlineParameterBar.tsx`（空目录分支 `EmptyModelCatalogControl` + 已存模型/常规分支底部状态行）。

## 触发

- `node scripts/fix-churn.mjs src/workbench/generationCanvas/nodes/InlineParameterBar.tsx` 命中 14 天热点：近 14 天已有 3 个 `fix`，本次修复为第 4 个。
- 复现事实：`tests/ux/model-catalog-keep-on-failure.walk.mjs` 在 `cold` 场景下（冷启动读取 `models:list` 抛错且缓存未预热），`deriveModelCatalogStatus` 正确给出 `status: 'api_unreachable'` 与 `message`；但 `InlineParameterBar.tsx` 仅在常规分支末尾判断 `status === 'stale_kept'` 渲染状态提示，既漏掉了 `if (emptyCatalog)` 早退分支，也漏掉了保存了 `unavailableModel` 时的 `api_unreachable` 提示。同时实验室 `installCatalogBridge()` 无条件预种缓存，使 `cold` 场景从未真正触达冷启动失败路径。

### 0. 一句话根因

`InlineParameterBar` 把目录异常提示写死在常规分支末尾的单一 `stale_kept` 条件里，而把 `emptyCatalog` 早退分支和 `api_unreachable` 状态切裂成两套渲染路径，导致冷启动失败原因无法经同一份 `ModelCatalogStatus` 契约到达屏幕。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `6581d5e3a`（2026-11-24，#1586 S7a） | `if (emptyCatalog)` 改为渲染 `EmptyModelCatalogControl`（未连模型）与 `ComposerFooterConnectButton`（连接模型），未透出 `modelCatalogStatus.message` | 早退分支遗漏状态契约类 |
| `67414aaf9`（2026-10-21） | `installCatalogBridge()` 在模块挂载前无条件调用 `seedModelCatalogForTests` 预热缓存，导致 `model-catalog-keep-on-failure.walk.mjs` `cold` 场景绕开桥抛错 | 测试夹具预热掩盖冷态类 |
| 本案（`model-catalog-keep-on-failure.walk.mjs`） | `InlineParameterBar.tsx` 末尾仅判 `status === 'stale_kept'`，当冷启动失败命中 `emptyCatalog` 或 `unavailableModel` 分支时，`api_unreachable` 原因完全不可见 | 异常状态提示未收敛单核类 |

### 2. 为什么这一类会一直出现

1. **状态提示逻辑挂在特定渲染分支末尾而非共享渲染包装**：`stale_kept` 的提示写在 `InlineParameterBar.tsx` 文件末尾，`if (emptyCatalog)` 早退提前 `return wrapFooter(...)` 直接绕过了它；而新增 `unavailableModel` 后，节点带着已存 `modelKey` 冷启动失败时同样不会进入 `stale_kept`。
2. **实验室夹具的缓存预热与冷态验证共用同一入口无隔离开关**：`installCatalogBridge()` 为避免常规取景台首帧闪烁而预种 `seedModelCatalogForTests`，但未区分「冷启动失败隔离场景」，使失败注入在真实运行中失效。

#### 三条体验铁律

| 铁律 | 适用性与归因 | 证据与落点 |
|---|---|---|
| ⑩ 说的=摆的 | **直接命中**：主进程/缓存层已明确判为 `api_unreachable` 并给出失败原因，界面却仅摆出「未连模型」或静态芯片、对读取失败只字不提。 | `src/config/modelCatalogStatus.ts:54-59` vs `src/workbench/generationCanvas/nodes/InlineParameterBar.tsx` |
| ⑪ 能选到 | **不适用**：目录接口已报错，当前确实无可选清单。 | `modelCatalogCache.ts:220-235` |
| ⑫ 点了=以为的 | **部分适用**：冷启动目录加载失败时，创作者需要区分「还没连接供应商」和「读取目录接口异常」，否则会误以为配置丢失而重复去连模型。 | `tests/ux/model-catalog-keep-on-failure.walk.mjs` |

### 3. 不改结构的话，接下来会冒出什么（2–3 个可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 1. 若只在 `if (emptyCatalog)` 里复制一段 `span` 提示而不抽共享辅助函数，后续当节点自带已存 `modelKey`（如 `unavailableModel` 分支）在冷启动遇到 `api_unreachable` 时仍看不到报错。 | `pnpm exec vitest run src/workbench/generationCanvas/nodes/InlineParameterBar.test.ts`（同时覆盖空目录与 `unavailableModel` 两种 `api_unreachable` 场景）。 |
| 2. 若继续在 `installCatalogBridge()` 保持无条件预种缓存，任何冷启动失败走查都会继续被缓存短路成假绿。 | `node tests/ux/model-catalog-keep-on-failure.walk.mjs`（确认 `cold` 场景实际触发 `models:list exploded`）。 |

### 4. 靶子独立性检查

- `tests/ux/model-catalog-keep-on-failure.walk.mjs` 建于 `2026-10-18`（早于 `67414aaf9` 的 `seedModelCatalogForTests` 与 `6581d5e3a` 的 `EmptyModelCatalogControl`），独立验证「热刷新保留旧清单 + 冷启动失败不假装有选项并说清原因」。
- 与 `Onboarding.board.json`（`entry.composer-connect`，`onboardingS7aEntries.test.tsx:121-164`）与 `nodeComposerModelIdentity.test.tsx` 完全正交：`ready` / `catalog_empty` / `kind_empty` 下绝不渲染错误说明，保留原有空态引导与已存芯片逻辑。

### 5. 这一整块归谁（P0）

这一整块：生成参数底栏对 `ModelCatalogStatus`（含热刷新 `stale_kept` 警告与冷启动 `api_unreachable` 失败原因）的统一呈现。
归谁：src/workbench/generationCanvas/nodes/InlineParameterBar.tsx:41（底栏 `withCatalogStatusNote` 与渲染唯一宿主）+ src/config/modelCatalogStatus.ts:36（`ModelCatalogStatus` 与可读错误文案唯一派生函数）。
我们哪里绕开了它：src/workbench/generationCanvas/nodes/InlineParameterBar.tsx:480,672 将 `emptyCatalog` 早退与末尾 `stale_kept` 分叉处理，未通过统一的状态包装渲染 `api_unreachable` 原因。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 只在 `if (emptyCatalog)` 内联补一行 `api_unreachable` 文案 | 极低 | **会**。当节点持有已存 `modelKey`（`unavailableModel` 分支）冷启动失败时仍不展示错误原因，且双处 DOM 维护容易再次分叉 | 与末尾 `stale_kept` 结构重复 | 否 |
| **换一种做法（推荐）** | **在 `InlineParameterBar.tsx` 收敛唯一辅助函数 `withCatalogStatusNote`，由 `emptyCatalog` 与主分支共同调用，统一处理 `stale_kept`（`data-model-catalog-stale="true"`）与 `api_unreachable`（`data-model-catalog-error="true"`）；同时在 `nodeComposerBarLabKit.tsx` 仅对非失败注入场景预热缓存** | 低 | **不会再以同类出现**：所有底栏路径经同一 `withCatalogStatusNote` 呈现目录状态，且常规 `ready`/`kind_empty`/`catalog_empty` 状态零 DOM 变化 | 需在 `InlineParameterBar.test.ts` 与 `model-catalog-keep-on-failure.walk.mjs` 同时验证空目录与 `unavailableModel` 两种 `api_unreachable` 形态 | **是（协调定）** |
| 删掉 | 删掉 `emptyCatalog` 对 `EmptyModelCatalogControl` 的替换，退回旧版按钮 | 极低 | 破坏已拍板的 `Onboarding.board.json` `entry.composer-connect` 规范 | 违反 `onboardingS7aEntries.test.tsx` 门岗 | 否 |

### 7. 用户要权衡的核心

在不影响常规无模型空态（`entry.composer-connect`）与热刷新缓存保留（`stale_kept`）的前提下，将冷启动目录加载失败（`api_unreachable`）的错误说明收口进 `InlineParameterBar` 的唯一状态包装 `withCatalogStatusNote`，并让实验室失败注入场景真实跳过预热缓存。

## 特征测试清单（动结构前先锁住）

- `src/workbench/generationCanvas/nodes/InlineParameterBar.test.ts`（锁住 `loading`、`ready`、`api_unreachable` 空目录、`api_unreachable` 已存模型、`stale_kept` 五种状态）
- `src/ui/onboarding/onboardingS7aEntries.test.tsx:121-164`（锁住 `entry.composer-connect` 加载骨架与正常空态）
- `src/workbench/generationCanvas/nodes/nodeComposerModelIdentity.test.tsx`（锁住已存模型与误判改类型恢复链路）
- `tests/ux/model-catalog-keep-on-failure.walk.mjs`（中英双语真实组件走查 `kept` 与 `cold` 场景）
