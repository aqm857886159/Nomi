# 方向检查：放弃旧单重发前的模型可用性预检（原型号 vs 接替型号）

**这一处的全图在哪**：表外。画布单镜生成与任务中心「再发一次」共有三道检查点：
1. 生成按钮置灰（`canRunGenerationNode` → `generationNodeInputsReady` → `canAttemptModelForGenerationNode`，`src/workbench/generationCanvas/adapters/modelOptionsAdapter.ts:132`）；
2. 放弃旧单前准备检查（`confirmAndRunNode` → `resolveSingleNodeResendPrompt` → `generationNodePrecheck`，`src/workbench/generationCanvas/runner/generationNodeReadiness.ts`）；
3. 实际派发前执行检查（`findExecutableModel`，`electron/catalog/executableModel.ts:63`）。

### 0. 一句话根因

「按钮能否点下去（允许已下线但有接替的模型进执行层展示一键换型卡）」与「此刻能否在不丢旧单的前提下按**原型号**把重发请求真正送出去」是两件不同的事；放弃旧单前复用了前者（`canAttemptModelForGenerationNode`），导致空目录、下线无后继之外，**下线但仅有后继可用**的旧图卡仍会先写 `user_checked_abandon` 释放旧单预占，随后在 `findExecutableModel` 原地拒单且 0 新请求发出。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `Nomi#2636` 首次验收（`08597e72b6`） | `resolveSingleNodeResendPrompt` 先释放旧单再调 `runGenerationNode`；空目录时 `runGenerationNode` 在受理前抛错，控制器吞错仍返 `started` | 不可逆释放早于发送前预检，且未受理失败被误报 `started` |
| `Nomi#2636` 第二次验收（`6985ddbde9`） | 新增的 `generationNodePrecheck` 沿用了 `canAttemptModelForGenerationNode`，对「原型号已下线、仅后继在目录中」返回 `true`，放行释放旧单后又在 `findExecutableModel` 拒单 | 渲染层「允许进错误卡换型」判据与「释放旧单前确认原型号可执行」判据混用 |
| `Nomi#2636` 第三次验收（`4b95741820`） | 冷开取不到模型目录时，`ensureGenerationNodeCatalogHydrated` 收掉加载错误使 `peekGenerationNodeModelOptions === null`，`hasUsableModelForGenerationNode` 面向普通按钮按 `null → true` 暂放行，导致退役表静态已拒的原型号仍放行释放旧单 | 静态退役真值（`retiredModelFor`）未前置在释放前守卫，被普通按钮的 `null → true` 宽松口径掩盖 |
| `Nomi#2636` 第四次验收（`f0aeace46c`） | 非退役型号在主进程已停用且冷开取不到模型目录（`peek === null`）时，仅前置静态退役表仍跌入 `hasUsableModelForGenerationNode === true`，先释放旧单预占再在主进程 `findExecutableModel` 报 `Model is not enabled` | 释放未决旧单前未对「目录仍未拿到（`peek === null`）」执行 fail-closed 拦截，允许在未知模型状态时放弃不可逆预占 |
| 同类旁支扫描（`directorPreviewSpendBlock`） | `ledger === 'run'` 时 `generationNodePrecheck` 跳过顶层 `previewBlock`，跌入 `unrunnableNodeErrorMessage` 时未识别 3D-BOX 预演阻塞，误报通用不支持类型 | 预检报错分支与实际阻断原因不同源 |

### 2. 为什么这一类会一直出现

`modelOptionsAdapter.ts` 中原本就并存两个语义明确的谓词：
- `hasUsableModelForGenerationNode(node, context)`：节点上钉着的**原型号**当前是否真的在可用目录里；
- `canAttemptModelForGenerationNode(node, context)`：`hasUsableModelForGenerationNode` 或「原型号已下线且接替型号在目录里」（专供普通首发进入失败卡露出「换成〈后继〉」）。

重发放弃旧单是**不可逆账本写操作**（会令原 `submission_unknown` / `reconciling` 预占释放、晚到查单无法接回），它必须要求**拿到目录清单且原型号确认可用**才放行（`originalModelReleaseBlock`：先查静态退役表 `retiredModelFor` → 再查 `peekGenerationNodeModelOptions === null` 判 `'catalog-unloaded'` 失败封闭 → 再查 `hasUsableModelForGenerationNode`），绝不因普通按钮的 `null → true` 宽松放行或后继型号可用而在未知或不可用状态下释放旧单。

#### 三条体验铁律

- **⑫ 点了=以为的**：创作者点「再发一次」并确认，预期要么旧单放行且新单按原型号发出去，要么这次没发且原待核对任务完整保留、并直接看到原因；绝不能出现「旧单被放弃、新单 0 笔发出、界面却什么都不说或报已开始」。最小证据：`src/workbench/generationCanvas/runner/resendOneHome.crossLayer.test.ts` 中空目录、确认后断连、已下线仅后继可用三条真 IPC 跨层回归。
- ⑩、⑪ 不适用（不涉及意图抽取或参数清单生成）。

### 3. 什么会证明这次判断错了

| 出现什么就算判断错了（含不改结构会冒出的下一个） | 谁来发现：哪条回归用例或日巡条件 |
|---|---|
| 普通首发（无待释放旧单）下线有后继的模型不再进失败卡露出「换成〈后继〉」 | `src/workbench/generationCanvas/nodes/NodeGenerationComposer.modelUnavailable.test.tsx` + `src/workbench/generationCanvas/runner/generationRunController.modelUnavailable.test.ts` |
| 有待释放旧单时，原型号已下线（仅后继可用）或模型断连仍释放了 `unsettled` 预占或返回 `started` | `src/workbench/generationCanvas/runner/resendOneHome.crossLayer.test.ts`（含 `v0.24.1-retired-model-nodes` 与 `reconciling` 延迟查单两条跨层回归） |
| 删卡后显式点「放弃记录」被活卡预检误拦 | `src/workbench/production/useProductionStatus.test.ts` + `resendOneHome.crossLayer.test.ts` 已删卡回归 |

### 4. 靶子独立性检查

- 跨层回归与 `v0.24.1-retired-model-nodes` 夹具复现由跨机评审（Win-Codex）独立构造并验证，走真实 `confirmAndRunNode` → `taskApi` → `productionRunApi` → IPC → `productionRunService` → `findExecutableModel` → 账本，无 mock 绕过。

### 5. 这一整块归谁（P0）

- 这一整块：画布单镜生成前的唯一准备检查与不可逆释放前守卫。
- 归谁：唯一主人 `src/workbench/generationCanvas/runner/generationNodeReadiness.ts`（`generationNodePrecheck`、`unrunnableNodeErrorMessage`）与 `src/workbench/generationCanvas/adapters/modelOptionsAdapter.ts`（`originalModelReleaseBlock` / `hasUsableModelForGenerationNode` / `canAttemptModelForGenerationNode`）。
- 我们哪里绕开了它：`generationNodePrecheck` 在 `releasing.length > 0` 时未对 `peekGenerationNodeModelOptions === null` 执行 fail-closed 拦截，只在目录已载入或静态退役命中时才拦，导致非退役已停用型号冷开取不到目录时仍能释放旧单预占。

**成熟实现对照**
- [Temporal Workflow Reset / Idempotency](https://docs.temporal.io/workflows#idempotency) 与 [Stripe Idempotent Requests](https://docs.stripe.com/api/idempotent_requests)：把「确认旧尝试终结」与「新尝试参数/凭据预校验」做成无副作用前置校验，前置校验未通过时原状态与幂等占坑保持原样，绝不在前置校验失败时销毁旧尝试状态。Nomi 的领域约束是桌面端本地目录（含下线模型接替表）与主进程单镜 `ProductionRun` 预占账本跨进程协同，必须在本地准备检查单一主人内区分「普通首发允许进换型提示」与「释放旧单前要求原型号可执行」。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在 `resolveSingleNodeResendPrompt` 外层单写一行 `if (retiredModelFor(...))` 特例 | 漏掉非下线但仅后继可用或 3D-BOX 预演阻塞 | 会——每多一种「按钮允许进错误卡但执行层必拒」的规则就再漏一次 | 特例分叉 | 不选 |
| 换一种做法 | 在唯一主人 `modelOptionsAdapter.ts` 收拢 `originalModelReleaseBlock`（静态退役 `'retired'` → 目录仍未拿到 `'catalog-unloaded'` fail-closed → 目录已载入但原型号不可用 `'unavailable'` → 仅目录已载入且原型号可用才返回 `null`；普通按钮 `hasUsableModelForGenerationNode` 遇 `null` 暂放行原样保留），在 `generationNodePrecheck` / `unrunnableNodeErrorMessage` 按 `requireUsableModel = Boolean(options.releasing?.length)` 调用并补齐 `directorPreviewSpendBlock`；`resolveSingleNodeResendPrompt` 在 `decision.release.length > 0` 阻塞时经 `releaseConfirm.blockedKeepOpen` 明示「这次没发、上一笔待核对任务仍保留」且冷开未拿到目录给可重试提示 | 改 5 个已有文件 + 3 条 i18n 词条，无新模块 | 不会——无论原型号退役、停用、断连或冷开未拿到目录，释放未决旧单前全在同一处按「拿到列表且原型号可用才放行」统一判定 | 低；普通首发 `releasing` 为空，原有换型提示与正常重发不变 | **推荐** |
| 删掉 | 删掉退役模型普通首发进失败卡的 defer 机制 | 老项目点生成直接灰掉，失去一键「换成〈后继〉」引导 | 破坏既有老项目迁移体验 | 高（回退既有产品能力） | 不选 |

### 7. 用户要权衡的核心

旧图卡型号已下线且手里还有一笔结果不明的旧单时，点「再发一次」绝不能先放弃旧单再原地报错，也不替用户自动换成新模型花钱；应保住旧单并明说「这个模型已经下线了。这次没有重新发送，上一笔待核对任务仍保留」，由用户决定先等旧单结果、放弃旧单还是手动换模型。

## 特征测试清单（动结构前先锁住）

- `src/workbench/generationCanvas/runner/resendOneHome.crossLayer.test.ts`
- `src/workbench/generationCanvas/runner/generationRunController.modelUnavailable.test.ts`
- `src/workbench/generationCanvas/nodes/NodeGenerationComposer.modelUnavailable.test.tsx`
- `src/workbench/generationCanvas/runner/canRunGenerationNode.test.ts`
- `src/workbench/generationCanvas/runner/shotResultOwnership.test.ts`
- `src/workbench/production/useProductionStatus.test.ts`
- `electron/productionRun/submissionNotDispatched.test.ts`
