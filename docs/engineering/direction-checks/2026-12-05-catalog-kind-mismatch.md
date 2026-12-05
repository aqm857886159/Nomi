# 方向检查：目录行状态裁决跨层抢答（`catalogTaskResolve.ts` 类根因复盘）

**这一处的全图在哪**：表外（`docs/engineering/seams.json` 将 `src/workbench/generationCanvas/runner/` 归入 `result-to-project`，`map: "无"`；「解析 → 裁决 → 归类 → 恢复卡」跨 `catalogTaskResolve.ts` → `electron/catalog/executableModel.ts` → `electron/shared/generationFailure.ts` → `classifyError.ts` → `NodeErrorReport.tsx` 五跳，概念归属 `docs/engineering/concept-owners/catalog.row-status.json` 与 `generation.dispatched-attempt.json`）。

### 0. 一句话根因

「这一行在目录里到底怎么了（可用 / 已退役 / 已停用或无密钥 / 类型不符）」只有一个真主人（主进程 `findExecutableModel`），但渲染层请求前守卫 `resolveExecutableNodeFromCatalog` 在 `match` 落空时默认抢答 `providerDisconnected`（`NOMI_ERR::model-config`），仅对「整条不在」开了特例放行；导致「行在、启用、只是登记的 `kind` 与节点请求不符」的活跃行被提前截杀成「模型未配置」，永远到不了主进程给出 `Model kind mismatch`，恢复卡也出不来「改成〈目标类型〉并重试」。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `b43624e31`（2026-09-29，Sora 2 退役卡片够不着） | `catalogTaskResolve.ts:213` 对「供应商在、但 `kind` 过滤后的可用清单找不到同名行」一律抢答 `providerDisconnected`；仅在 `:207` 加 `catalogRowIsGone` 放行「整条不在」 | 双轨裁决·白名单补洞类 |
| `0bd667843` / `b4b0f33f9`（11-21 / 11-24） | `CatalogTaskActionOptions.canvasRun` 随重发授权收口变更 | 重发授权类 |
| 本案（`PR-W2-10` 活跃行 `kind` 错配落进「供应商断开」） | `catalogTaskResolve.ts:199` 按 `kind: catalogKindForNode(node)` 查询，`match` 为空后 `:207` `catalogRowIsGone` 查全表发现行还在返回 `false`，落入 `:213` 抛 `NOMI_ERR::model-config`，压过 `detectModelKindMismatch` | 双轨裁决·白名单补洞类 |

### 2. 为什么这一类会一直出现

`resolveExecutableNodeFromCatalog`（`src/workbench/generationCanvas/runner/catalogTaskResolve.ts:168-263`）在节点钉死的供应商仍在且已启用时，只拉取 `kind: catalogKindForNode(node), enabled: true` 子集；一旦没命中可用行就默认「供应商断开 / 模型不可用」，再由调用方撞墙后逐个挖「特例豁免」——`b43624e31` 挖出 `catalogRowIsGone`（`Model is retired`），今天撞上第二个豁免（`Model kind mismatch`）。体验铁律落点：**⑫ 点了=以为的**（真实原因「类型登记错了」应落一键「改成〈目标类型〉并重试」，实际被渲染层拦截成「模型未配置」）。

### 3. 不改结构的话，接下来会冒出什么（2–3 个可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 1. 若只在 `:207` 旁再叠加特例函数，执行侧新增状态时渲染层仍会先抢答 `providerDisconnected` | 检查 `catalogTaskResolve.ts:197-213` 是否仍默认兜底抛 `providerDisconnected` |
| 2. 若仅放行 `kind` 错配未同步更新 `retiredRowParity.test.ts:103,113-117`，该对等测试会把正确放行判红 | `pnpm vitest run electron/catalog/retiredRowParity.test.ts` |
| 3. 仅凭主进程 `canvasRefusalCard.test.ts` 绿灯仍会放走渲染层抢答回归 | `pnpm vitest run src/workbench/generationCanvas/runner/catalogTaskActions.test.ts` + `node tests/ux/model-kind-misguess.walk.mjs` |

### 4. 靶子独立性检查

`electron/catalog/retiredRowParity.test.ts:103-117` 由 `b43624e31` 同一轮编写，把「行还在、登记成了别的类型」写死为 `renderer: "pre-empt"`。真实 UX 独立靶子 `tests/ux/model-kind-misguess.walk.mjs:195-295` 已从 UI 操作路径独立钉住「改回文本 → 点生成 → 必须落到类型不符卡与一键按钮」。

### 5. 这一整块归谁（P0）

这一整块：模型运行时目录解析、可用性/退役/类型错配三分裁决边界与渲染层零误抢答
归谁：主进程唯一裁决 `electron/catalog/executableModel.ts:12-67`（`findExecutableModel`）+ 渲染层解析边界 `src/workbench/generationCanvas/runner/catalogTaskResolve.ts:168-213`（`resolveExecutableNodeFromCatalog`）+ 错误签名归类 `electron/shared/generationFailure.ts:129-183` / `src/workbench/observability/classifyError.ts:71-73`（`classifyGenerationError`）+ 恢复卡 `src/workbench/generationCanvas/nodes/NodeErrorReport.tsx:186-227`（`kindFixTarget` / `handleFixModelKind`）
我们哪里绕开了它：`b43624e31` 只在 `src/workbench/generationCanvas/runner/catalogTaskResolve.ts:207` 放行 `catalogRowIsGone`（行整条不在时才 `return node`），导致行还在且 `enabled: true` 但 `kind !== catalogKindForNode(node)` 的模型在 `src/workbench/generationCanvas/runner/catalogTaskResolve.ts:213` 被提前抢答抛出 `NOMI_ERR::model-config`（`providerDisconnected`），在 `electron/shared/generationFailure.ts:130` 先命中 `model-config`，绕开了主进程 `electron/catalog/executableModel.ts:34-36` 的唯一 `Model kind mismatch` 裁决。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 同类还会不会出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在 `catalogTaskResolve.ts:207` 旁加第二个布尔特例 `catalogRowHasKindMismatch` | 改几行 | 会；渲染层与主进程继续靠特例列表漂移 | 同类重犯 | 否 |
| **换一种做法** | 让渲染层与执行侧三分裁决同源对齐：在 `catalogTaskResolve.ts:197-213`（供应商在且启用时）把 `active-row kind mismatch` 同 `retired` 一样零出站放行给主进程 `findExecutableModel` 给出唯一真签名，同步将 `retiredRowParity.test.ts` 升级为对齐三分裁决的对等棘轮（同时保持停用行/停用供应商零出站拦截） | 中（对齐边界 + 更新对等单测 + 端到端单测） | 不会；主进程三分裁决成为唯一真源 | 停用行/无密钥仍零出站 | **推荐（协调裁决采纳）** |
| 删掉 | 删 `catalogTaskResolve.ts:197-213` 抢答或删 `model-kind-mismatch` 恢复卡 | 高/丢功能 | 退回死路 | 破坏 UX 承诺 | 否 |

### 7. 用户要权衡的核心

不需要用户另做产品方向取舍：按推荐方案把「活跃行类型错配」与「已退役」同源放行给主进程 `findExecutableModel` 给出唯一真签名、让节点直接落出「改成目标类型并重试」恢复卡（停用/断网供应商仍保留零执行恢复路）。

## 特征测试清单

- `electron/catalog/executableModel.test.ts:124-138` & `electron/capabilityCore/canvasRefusalCard.test.ts:120-129`
- `src/workbench/observability/modelKindMismatch.test.ts:11-48`
- `electron/catalog/retiredRowParity.test.ts:99-127`（对齐 `defer ⇔ retired || activeKindMismatch`）
- `src/workbench/generationCanvas/runner/catalogTaskActions.test.ts` & `tests/ux/model-kind-misguess.walk.mjs`
