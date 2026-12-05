# 方向检查：模型目录变更失效广播收敛至唯一持久化提交边界（R256-M1 类根因复盘）

**这一处的全图在哪**：表外（不在 `docs/engineering/seams.json` 交接处表内；概念主人在 `docs/engineering/concept-owners/catalog.commit-notification.json` 与 `docs/engineering/concept-owners/canvas.composer-resident-data.json`）。链路：主进程全部目录写入口（`electron/capabilityCore/modelOnboarding/dispatch.ts`、12 处 `mutateCatalog` 及 `catalogStore` 公开写接口）→ `electron/catalog/catalogStore.ts:191`（`commitCatalogChange`）→ `electron/catalog/catalogBroadcast.ts`（`installCatalogBroadcaster` 注册回调，向全部存活 `BrowserWindow` 发送 `nomi:model-catalog:changed`）→ `electron/preload/modelOnboardingBridge.ts:12`（`modelCatalog.onChanged`）→ `src/NomiRouterApp.tsx:40`（捕获阶段先于组件 listener 调 `notifyModelOptionsRefresh('all')`）→ `src/config/modelCatalogCache.ts:59-106`（`catalogRevision++` 作废在途旧读与各级缓存并派发 `nomi-model-catalog-changed`）→ 渲染层订阅者（画布节点菜单、`useAgentPanelV4Data.ts`、`onboardingModelAvailability.ts`、`useOnboardingDrawerCatalog.ts`、`NoTextModelRecoveryCard.tsx`、`useHasTextModel.ts`、`NomiStudioApp.tsx`）。

### 0. 一句话根因

目录持久化唯一主人 `electron/catalog/catalogStore.ts` 只管落盘不管失效广播，迫使各调用方与渲染按钮各自手补 `nomi:model-catalog:changed` / `nomi-model-catalog-changed`，写漏即导致主进程目录已提交而打开中的画布菜单停留在过期缓存（21 项不变，重载才出现第 22 项），且渲染缓存缺少版本号保护，并发旧读仍能回填覆盖新选项。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `2026-09-05-agent-model-catalog-refresh` | `ProjectAgentResidentShell` 仅挂载时读一次目录、缺变更订阅；只补了消费端监听，未把广播收回写盘主人 | 写盘主人缺位，靠调用方/消费端零散补洞 |
| `#1586#issuecomment-7420637660`（Mac `0b4901265` 隔离窗复现：接完视频模型仍 21 项、重载才变 22 项） | 仅 `catalogReconciliation.ts` 与渲染层 3 处各自手补广播；MCP `dispatch.ts`（`submit_declaration` / `set_key`）及多数 `mutateCatalog` 不发通知，且 `modelCatalogCache.ts` 无 `catalogRevision` 守卫旧读回填 | 写盘主人缺位，靠调用方各自手补通知（漏发 + 旧读回填） |
| **RW 命中说明（共享目录/热点共住，非本次扩展逻辑）** | | |
| `electron/ai/onboarding/` 14 天 8 fix（`bacbc2539`、`252d06033`、`d56ec3989`、`12f6d8483`、`42f0b4501`、`f4a944e3c`、`00da4bce9`、`ddafc24a3`） | 均改余额/额度/约价读取；R256-M1 仅删除 `catalogReconciliation.ts` 原私自发起的 `BrowserWindow` 广播 | 目录共住热点（本次删旧广播） |
| `electron/capabilityCore/modelOnboarding/` 14 天 2 fix（`b4b0b33f9`、`ca6be3e8b`） | 属试跑取回与声明接入；R256-M1 仅把 `dispatch.ts:259-265` 的 `setKey` 并入单次 `mutateCatalog` 事务避免两次落盘两次广播 | 事务边界收口（非另加特例） |
| `electron/main.ts` 14 天 3 fix（`bf4fc6047`、`a6e53ddd2`、`c022d0881`） | 属启窗/冷启生命周期；R256-M1 仅在 `app.whenReady` 调用 `installCatalogBroadcaster()` | 主进程唯一宿主挂载点 |
| `src/ui/onboarding/useApimartVerification.ts`（14 天 4 fix）及自写登记 `apimart-onboarding-balance`（30 天 7 fix：`bacbc2539`..`ddafc24a3`） | 均改 APIMart 官方余额与 Key 额度双信号状态机；R256-M1 不改余额逻辑，反而**删掉**它手动补发的 `nomi-model-catalog-changed` 与 `refreshOnboardingModelAvailability()` | 删掉调用方手补事件（`apimart-onboarding-balance` 不增反减） |

### 2. 为什么这一类会一直出现

`electron/catalog/catalogStore.ts` 是模型目录的唯一持久化出口（全仓 12 个模块调 `mutateCatalog` 以及公开的 `upsert*`/`delete*`/`clear*`/`import*`），但长期以来只提供 `writeCatalog` 写盘，不负责在提交成功后通知窗口失效。虽然同仓 `electron/skills/skillLibraryBroadcast.ts:13`（`327ca0787`）已明确总结「把通知挂在写盘那一层，新增入口不必记得补一行，范式与 `nomi:model-catalog:changed` 一致」，但模型目录这边实际一直只有 `catalogReconciliation.ts` 自己发 IPC，渲染层又另长出 3 处手写 `window.dispatchEvent(new CustomEvent('nomi-model-catalog-changed'))` 与 `onboardingModelAvailability.ts` 里重复的 `bridge.modelCatalog.onChanged()` 直连。同时 `NomiRouterApp.tsx` 原用冒泡阶段监听事件，若组件 effect 先于路由根重读就会命中旧缓存；`modelCatalogCache.ts` 又缺递增 `catalogRevision`，在途旧读完成后仍会把过时清单回填进 `lastGoodOptions`。

体验铁律落点：**⑫ 点了=以为的**（Agent 或其他入口接好模型并存 Key 后，创作者打开画布节点菜单预期立即可选，实际仍停留在 21 项直到重载窗口），同时守住 **⑪ 能选到**（所有入口模型清单与已提交目录一致）。

### 3. 不改结构的话，接下来会冒出什么（2–3 个可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 1. 凡新增或走主进程写入目录的入口（MCP `submit_declaration` / `set_key`、工作流导入、适配器启用）未显式手补广播，已挂载的画布与 Agent 模型菜单持续显示过期选项数（21 项不变） | `node tests/ux/model-catalog-live-refresh.walk.mjs`（不重载窗口连续通过 `mutateCatalog` 与 `dispatchModelOnboarding('set_key')` 写入模型及密钥，改前必停在 21 项） |
| 2. 即使收到失效信号，若未在捕获阶段先清缓存且 `modelCatalogCache` 无 `catalogRevision` 版本校验，在途旧读晚到仍会把旧模型回填进 `lastGoodOptions` | `pnpm exec vitest run src/config/modelCatalogCache.test.ts`（`keeps the current options when an older catalog read completes after invalidation`） |
| 3. 测试外壳（如 `tests/ux/_paidRun.mjs:329` 等）继续手动补发 `nomi-model-catalog-changed`，会掩盖生产写入端漏发通知的缺陷并扰动付费走查回执指纹 | `pnpm exec vitest run electron/capabilityCore/modelOnboarding/credentialInvariants.test.ts electron/catalog/catalogReadCache.test.ts` |

### 4. 靶子独立性检查

- 复现靶子与尺子非同一条线抄写：问题由 Mac 在 `0b4901265` 上用独立隔离窗口走查直接观测到（`#1586#issuecomment-7420637660`：`21 → 21 → 重载才 22`），已沉淀为独立黑盒走查 `tests/ux/model-catalog-live-refresh.walk.mjs`（校验 `performance.timeOrigin` 未重载且选项数 `21 → 22 → 23`）和逃逸账本 `tests/ux/full-walk/escapeLedger/UX-20261205-model-catalog-live-refresh.json`。
- 唯一需要同步更新的旧测试断言是 `electron/ai/onboarding/catalogReconciliation.test.ts`：旧版在该文件内 mock `BrowserWindow` 断言 `catalogReconciliation.ts` 自己直接发 IPC；广播收口到 `catalogStore.ts` 后，该测试改为断言通过 `mutateCatalog` 提交一次变更，真实广播语义改由 `credentialInvariants.test.ts`、`catalogReadCache.test.ts`、`catalogReadOnly.test.ts` 在 `catalogStore` 边界锁住。合并后另需按 Mac 提示在后续清理 `tests/ux/_paidRun.mjs:329` 等测试外壳里绕开旧 bug 的手动事件补发。

### 5. 这一整块归谁（P0）

这一整块：模型目录持久化提交后的单源跨进程失效广播、渲染层捕获阶段缓存版本号作废，以及连接可用性随提交自动刷新。
归谁：Electron `43.4.1` `BrowserWindow.webContents.send` 跨进程消息通道（https://www.electronjs.org/docs/latest/api/web-contents ）+ `swr` `^2.4.1` 键控重验证（https://swr.vercel.app/docs/mutation ）+ Nomi 唯一写盘广播主人 `electron/catalog/catalogStore.ts:180-194`（`registerCatalogBroadcaster` / `commitCatalogChange`）与 `electron/catalog/catalogStore.ts:765-798`（`mutateCatalog`）、唯一宿主挂载 `electron/main.ts` 的 `app.whenReady` 与窗口投递模块 `electron/catalog/catalogBroadcast.ts`、预加载桥 `electron/preload/modelOnboardingBridge.ts:12-16`、唯一渲染端总控 `src/NomiRouterApp.tsx:40-41` 及缓存代次守卫 `src/config/modelCatalogCache.ts:59-106`（`catalogRevision` + `notifyModelOptionsRefresh`）。
我们哪里绕开了它：改前 `electron/catalog/catalogStore.ts` 只做 `writeCatalog` 不发布失效事件，仅 `electron/ai/onboarding/catalogReconciliation.ts`（改前 `:101`）私自遍历 `BrowserWindow.getAllWindows()` 发 `nomi:model-catalog:changed`；渲染层 3 处各自手补 `nomi-model-catalog-changed`（`src/ui/onboarding/useApimartVerification.ts` 改前 `:65-66`、`src/ui/onboarding/useOnboardingDrawerCatalog.ts` 改前 `:158`、`src/workbench/ai/NoTextModelRecoveryCard.tsx` 改前 `:80`）且 `src/ui/onboarding/onboardingModelAvailability.ts`（改前 `:178-186`）另挂第二条 `bridge.modelCatalog.onChanged` 直连；`electron/capabilityCore/modelOnboarding/dispatch.ts`（`submit_declaration` / `set_key`）与其余 `mutateCatalog` 入口全漏通知；`src/NomiRouterApp.tsx`（改前 `:39`）未用捕获阶段监听且 `src/config/modelCatalogCache.ts`（改前 `:61`）无 `catalogRevision` 守卫并发旧读。

**自写登记说明（`apimart-onboarding-balance`）**：
- 本次命中 `docs/engineering/self-written.json` 中的 `apimart-onboarding-balance`（`status: justified`，认领 `electron/ai/onboarding/vendorAccountBalance.ts`、`electron/shared/contracts/vendorAccountBalance.ts`、`src/ui/onboarding/useApimartVerification.ts`）。R256-M1 并未在该自写能力内新增任何逻辑，反而删除了 `useApimartVerification.ts` 里手补的 `nomi-model-catalog-changed` 与 `refreshOnboardingModelAvailability()`（目录失效通知改由 `catalog.upsertVendorApiKey` → `catalogStore.commitCatalogChange` + `swr` 监听唯一承载）。
- **为什么现在换不了现成方案**：通用网络/重试/出站守卫与目录变更失效已分别复用 `vendorBaseFallback.ts`、`vendorOutboundGuard.ts`、`catalogStore.ts`、`Electron` IPC 与 `swr`，但 Nomi 接入页仍独有地要求按 APIMart 两个独立官方信号驱动不同动作——账户余额（`/v1/user/balance`）为零才停在充值卡、Key 额度（`/v1/token/balance`）仅单行提示并按 `checkedKeyId` 隔离，通过后再触发 `APIMART_CONNECTED_EVENT` 恢复原节点草稿，尚无通用现成库能表达此业务状态流。
- **哪天换**：按 `self-written.json` 与前序复盘（`docs/engineering/direction-checks/2026-11-24-apimart-balance-sources.md`、`2026-12-05-apimart-balance-fixture-single-source.md`）约定，2026-12-24 复查；当供应商协议取消双信号区分或统一连接层能直接提供两份读数与草稿恢复状态时，合并或删除该独立投影。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 只在 `electron/capabilityCore/modelOnboarding/dispatch.ts`（`submit_declaration` / `set_key`）补一次 `BrowserWindow.webContents.send`，并保留现有 `catalogReconciliation.ts` 与渲染层 3 处手补事件 | 小（局部补发数行） | **会继续出现**：`mutateCatalog` 全仓 12 个写入口及未来新接入入口只要漏补一句就会再次静默过期；`modelCatalogCache` 并发旧读回填与监听顺序竞态仍在 | 高（多源广播持续漂移） | 不推荐 |
| 换一种做法 | ① 跨进程失效载体沿用成熟标准的 Electron `43.4.1` `BrowserWindow.webContents.send`（https://www.electronjs.org/docs/latest/api/web-contents ）与 `swr` `^2.4.1` 键控重验证（https://swr.vercel.app/docs/mutation ）（Nomi 持久化提交何时广播属本地目录语义，无第三方库可代管）；② 把全部应用级写入（含 `mutateCatalog` 与直接写接口）收口到 `electron/catalog/catalogStore.ts:191` `commitCatalogChange`（`mutateCatalog` 经 `isDeepStrictEqual` 跳过无变化提交，初始化迁移走私有 `writeCatalog` 不误广播），由 `electron/main.ts` 调用 `installCatalogBroadcaster()` 安装窗口投递回调，同时将 `dispatch.ts` `setKey` 合进单次 `mutateCatalog`；③ `src/NomiRouterApp.tsx:40` 捕获阶段先调 `notifyModelOptionsRefresh('all')`，`src/config/modelCatalogCache.ts:59-106` 用 `catalogRevision` 拒绝在途旧读回填；④ 同提交**删掉** `catalogReconciliation.ts`、`useApimartVerification.ts`、`useOnboardingDrawerCatalog.ts`、`NoTextModelRecoveryCard.tsx` 的手补发送与 `onboardingModelAvailability.ts` 重复桥接监听 | 中（重构唯一提交边界 + 清理 5 处旧发送/冗余监听 + 补单测与实窗走查） | **源头消灭**：所有应用级写入在物理上必经 `commitCatalogChange`，新写入入口不再可能忘发广播；捕获阶段作废 + `catalogRevision` 消灭监听顺序与旧读竞态 | 低（无窗测试/MCP 宿主安全空操作；`isDeepStrictEqual` 与只读拒写不误广播；合并后需按 Mac 提示清理测试外壳手补事件） | **推荐（协调裁决：换模式收敛单源）** |
| 删掉 | 删掉 `nomi:model-catalog:changed` 事件广播与缓存失效层，每次打开菜单全量重读磁盘解密目录（或要求用户手动重载窗口） | 回退 `catalogStore` 读缓存优化或直接损伤可用性 | 不保留缓存会恢复每次选卡 29–61 ms 卡顿；要求重载等于破坏主路径闭环 | 高（性能回退或核心体验倒退） | 不推荐 |

### 7. 用户要权衡的核心

不需要额外产品取舍，建议直接按「换一种做法」把目录失效广播彻底收敛进 `commitCatalogChange` 唯一提交点并同提交删净 5 处旧手补发送与冗余监听（合并后同步按 Mac 提示清理测试外壳 `_paidRun.mjs` 等冗余事件补发以保持付费抽检指纹独立）。

## 特征测试清单（动结构前先锁住）

- `tests/ux/model-catalog-live-refresh.walk.mjs`（隔离 Electron 实窗黑盒走查：预热画布视频菜单 21 项 → 主进程 `mutateCatalog` 提交第 22 个模型 → 不重载窗口立即可见 22 项 → `dispatchModelOnboarding('set_key')` 保存密钥解锁第 23 个模型 → 不重载窗口立即可见 23 项且 `performance.timeOrigin` 不变；逃逸账本 `tests/ux/full-walk/escapeLedger/UX-20261205-model-catalog-live-refresh.json`）
- `electron/capabilityCore/modelOnboarding/credentialInvariants.test.ts`（锁住 `submit_declaration` 与 `set_key` 各触发 1 次 `nomi:model-catalog:changed` 且广播回调中可见已提交状态）
- `electron/catalog/catalogReadCache.test.ts`（锁住 `mutateCatalog` 抛错中止或无变化提交不广播，密钥写入/清除与删除供应商各广播 1 次，无窗宿主安全）
- `electron/catalog/catalogReadOnly.test.ts`（锁住高版本只读拒写不触发广播）
- `src/config/modelCatalogCache.test.ts`（锁住 `catalogRevision` 守卫：失效前在途的旧读晚到不会回填覆盖新选项）
- `electron/ai/onboarding/catalogReconciliation.test.ts`（锁住对账仅在有效变化时提交 1 次 `mutateCatalog`）
- `src/ui/onboarding/onboardingModelAvailability.test.ts`、`src/ui/onboarding/ApimartConnectPage.test.tsx`、`electron/ai/onboarding/vendorAccountBalance.test.ts`（锁住 `apimart-onboarding-balance` 在删掉手补广播后的双信号分流、草稿恢复与可用性刷新回归）
