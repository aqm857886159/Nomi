# 方向检查：生成底栏把「候选清单为空」等同于「未连模型」（RW 类根因复盘）

**这一处的全图在哪**：表外（`docs/engineering/seams.json` 未单列「节点/镜卡已存模型身份 vs 当前能力候选清单（`modelOptions`）→ 底栏模型格与发送/连接位裁决」交接处；`InlineParameterBar.tsx` 仅按前缀落入 `archetype-panel-request`、`composer-bar-yield`、`window-shell-layout`，`NodeParameterControls.tsx` 不在表中；概念登记散见于 `canvas.parameter-summary-pill.json` 与 `generation.parameter-reference-contract.json`）。全链路：节点/镜卡持久化身份 `nodeSelectedModelAddress(meta)`（`electron/shared/contracts/parameterReferenceContract.ts:46-52`）与 `target.modelKey`（`StoryboardComposerParams.tsx:94`）→ 候选清单与空态状态 `useGenerationModelOptionsState` / `deriveGenerationModelCatalogStatus`（`modelOptionsAdapter.ts:28-41`）→ 底栏与发送/连接位渲染 `InlineParameterBar.tsx:222-239,442,477-487,548-565` → 运行前放行与主进程三分裁决 `catalogTaskResolve.ts` → `findExecutableModel`（`electron/catalog/executableModel.ts:12-38`）→ 错误卡恢复 `NodeErrorReport.tsx:199-233`。

## 触发

- `node scripts/fix-churn.mjs src/workbench/generationCanvas/nodes/InlineParameterBar.tsx src/workbench/generationCanvas/nodes/NodeParameterControls.tsx` 命中 14 天热点：
  - `InlineParameterBar.tsx` 近 14 天已有 2 个 `fix`（`b76b2914a`、`414a49889`），本次修复为第 3 个；
  - `NodeParameterControls.tsx` 近 14 天已有 2 个 `fix`（`b88e4c82c`、`d56ec3989`），本次修复为第 3 个。
- 复现事实（CI `run 47647108096` 与本机 `f9cc82961`）：`#1795`（`66fc9a497`）修通 `commitCatalogChange` 目录变更广播后，`tests/ux/model-kind-misguess.walk.mjs:230-265` 把唯一可用的中转图像模型 `seedream-4-0` 改回 `text`，节点 `modelOptions` 立即更新为 `[]`；`InlineParameterBar.tsx:442,477-487` 直接渲染「未连模型」与「连接模型」主按钮并隐藏 `↑`（`[aria-label="生成素材"]`），吞掉了原本通往 `findExecutableModel` → `NodeErrorReport`（「改成图像并重试」）的唯一路径。

### 0. 一句话根因

`InlineParameterBar` 把「当前能力候选列表为空（`modelOptions.length === 0`）」直接等同于「节点尚未接入/指定任何模型（O1a `entry.composer-connect`）」，没有把**节点已存模型身份**与**当前候选目录（`modelOptions`）**作为两个正交维度建模；结果在 `#1795` 让目录更新实时生效后，节点已存模型因类型错配、停用或下架从 `modelOptions` 消失且恰好使当前类型候选归零时，底栏抹掉原模型并隐藏 `↑` 发送钮，把「已选模型不可执行需诊断恢复」错判成「全新未连模型」。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `6581d5e3a`（2026-11-24，#1586 S7a `entry.composer-connect`） | `InlineParameterBar.tsx:442,477-487` 只判 `modelOptions.length === 0 && status !== 'loading'` 就替换 `EmptyModelCatalogControl`（未连模型）与 `ComposerFooterConnectButton`（连接模型），未检查节点/镜卡是否已有保存的模型身份 | 候选空态混同身份空态类 |
| `e54dad499` / `236f845b5`（2026-12-06，#1807 `RetiredModels`） | 为下架模型在 `NodeParameterControls.tsx:155` 与 `StoryboardComposerParams.tsx:96` 经 `retiredModelChip.ts` 单独计算并传入特例 prop `retiredModel`；仅覆盖下架表，且在 `modelOptions.length === 0` 时仍被 `:477` 早退吞掉 | 特例 prop 局部补洞类 |
| `66fc9a497`（2026-12-05，#1795 `mutateCatalog` 广播）→ 本案复现 | 之前 `retypeModel` 不广播目录变更，渲染层残留旧 `modelOptions` 掩盖了上述混淆；#1795 补齐即时广播后，`seedream-4-0` 改回 `text` 使 `modelOptions` 立即归零，触发 `:442,477` 隐藏 `↑`、阻断 `findExecutableModel` 错配错误卡 | 旧缓存掩盖的边界暴露类 |
| 14 天热点连带修改（`b76b2914a`、`414a49889`、`b88e4c82c`、`d56ec3989`） | 两个中心文件同时承载多宿主底栏排布、自动选模、下架特例与连接入口开关，每次新增状态都往既有条件分支与透传 props 叠补丁 | 热点组件多责耦合类 |

### 2. 为什么这一类会一直出现

1. **两个独立维度的状态被压扁成单一布尔判断**：
   - 维度 A（**已存模型身份**）：`NodeParameterControls.tsx:152` 读 `nodeSelectedModelAddress(meta)`、`StoryboardComposerParams.tsx:94` 读 `target.modelKey/modelVendor`，表达「这张卡记住要跑哪个模型」。
   - 维度 B（**当前可执行候选集**）：`modelOptions` 按 `kind + mode + enabled + published` 过滤，表达「当下目录里还能挑谁」。
   - `selectedModelOption === null` 存在两种截然不同的语义：**真未选/未连模型**（`savedModelKey` 为空）与**已存模型不在当前候选集内**（`savedModelKey` 非空——可能是类型错配、已下架、已停用或供应商断开）。`InlineParameterBar` 此前只看 `modelOptions.length === 0` 一刀切。
2. **用单点特例 prop 代替通用状态模型**：`#1807` 发现「下架模型在 `selectedModelOption === null` 时会误落回 `自动 · X` / `默认模型`」，没有抽象「已存但不在候选集中的不可用模型（`unavailableModel`）」，而是加了 `retiredModel` 特例 prop；于是 `kind` 错配、停用模型等同类缺失继续裸奔，而下架模型本身一旦遇到同类无其它可用模型（`modelOptions.length === 0`），照样被 `:477` 的早退截杀。
3. **四宿主共用底栏但宿主层各自拼装**：`InlineParameterBar` 服务画布节点、列表详情（`NodeParameterControls.tsx:516`）与分镜行、参考卡（`StoryboardComposerParams.tsx:152`），若状态判定散在各宿主用特例 props 透传，很容易再次分叉。

#### 三条体验铁律

| 铁律 | 适用性与归因 | 证据与落点 |
|---|---|---|
| ⑩ 说的=摆的 | **部分适用**：节点存档 `meta` 里说的是 `seedream-4-0`，生成时主进程也按它报错；底栏却摆出「未连模型 / 连接模型」，摆出来的身份与存档事实不一致。 | `nodeSelectedModelAddress(meta)` 非空 vs `InlineParameterBar.tsx:479` 渲染 `modelChipEmpty`。 |
| ⑪ 能选到 | **不适用**：模型按 `kind` 过滤出 `[]` 本身符合类型过滤语义，问题不在下拉漏列可选项。 | `docs/plan/2026-08-11-model-kind-misguess.md` §5.3（不动下拉 kind 过滤）。 |
| ⑫ 点了=以为的 | **直接命中（主落点）**：用户/旧项目已绑定模型但类型被猜错时，预期点 `↑`（`生成素材`）能触发检验并出现「类型登记错了 → 改成图像并重试」卡；实际结果是 `↑` 消失、只剩「连接模型」，自愈链路中断。 | `tests/ux/model-kind-misguess.walk.mjs:247-271` vs `InlineParameterBar.tsx:442,462-468`。 |

### 3. 不改结构的话，接下来会冒出什么（2–3 个可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 1. 若只在 `InlineParameterBar.tsx:442,477` 加一个 `hasSavedModel` 开关跳过早退、但不把已存模型身份纳入模型格模型，当唯一模型既不在 `modelOptions` 又未进下架表（如 `seedream-4-0` 改回 `text`）时，模型格将露出空白占位「选择模型」而非原模型身份，且当 `modelOptions` 非空时仍会误落回 `自动 · X` / `默认模型`。 | `pnpm vitest run src/workbench/generationCanvas/nodes/InlineParameterBar.test.ts`（传入 `modelOptions=[]` 或 `[other]` 且 `selectedModelOption=null`、非下架已存模型验证触发器显示与选中值）。 |
| 2. 若只在 `NodeParameterControls.tsx` 修画布节点，分镜行（`StoryboardComposerParams.tsx:152`）与参考卡（`StoryboardAnchorRow.tsx:267`）复用同一个 `InlineParameterBar`，在唯一模型已下架或被改回 `text` 时仍会显示「未连模型 / 连接模型」并隐藏「生成」钮。 | `pnpm vitest run src/workbench/creation/storyboard/shotRow/StoryboardComposerParams.retired.test.ts`（增加 `modelOptions=[]` + `shot.modelKey='gemini-2.5-flash-image-preview'` 或 `'seedream-4-0'` 用例）。 |
| 3. 若继续保留 `retiredModel` 这种按单一原因命名的双轨 prop，下一个遇到「模型在设置里被停用（`enabled: false`）」或新未列模型且该 `kind` 无其它模型时，会再次以平行 prop 打补丁并重撞 RW。 | 检查 `InlineParameterBarProps` 与 `StoryboardComposerParams.tsx` 是否已将 `retiredModel` 合并收敛为唯一的 `unavailableModel` 契约。 |

### 4. 靶子独立性检查

- `tests/ux/model-kind-misguess.walk.mjs` 建于 `2026-08-11`（先于 `6581d5e3a` 的 `entry.composer-connect`、先于 `#1795` 目录广播、先于 `#1807` 下架特例），依据 `docs/plan/2026-08-11-model-kind-misguess.md` 从真机用户流独立验收：「改回文本 → 点节点 `↑` → 必须出现类型错配错误卡与『改成图像并重试』」。不是本轮修补线自写的尺子。
- **「修对了反而掉分」的先例（精确命中）**：`#1795` 修对了 `commitCatalogChange` 的实时广播，却立刻让依赖旧缓存未刷新才侥幸点到 `↑` 的 `model-kind-misguess.walk.mjs` 在 CI 与本机变红。因此**绝不能**改弱该走查或回退 `#1795`。
- 同时 `Onboarding.board.json` 的 `entry.composer-connect`（`src/ui/onboarding/onboardingS7aEntries.test.tsx:121-164`）仅约束「生成框**没连模型**时」（测试中 `meta={{}}`、`selectedModelOption={null}`、`modelOptions={[]}`），两套靶子前提正交、互不冲突。

### 5. 这一整块归谁（P0）

这一整块：生成参数底栏对「节点/镜卡已存模型身份」与「当前可用候选列表（`modelOptions`）」的分离裁决（模型格呈现与底栏主动作切换为生成 `↑` 或引导连接模型）。
归谁：src/workbench/generationCanvas/nodes/InlineParameterBar.tsx:189（底栏模型格与发送/连接位唯一 UI 宿主，O1a `entry.composer-connect` 见 `docs/design/boards/2026-11-07-onboarding/Onboarding.board.json`）+ src/workbench/generationCanvas/nodes/retiredModelChip.ts:10（唯一不可用/已存模型芯片解析器）+ electron/shared/contracts/parameterReferenceContract.ts:46-52（`parameterReferenceModelIdentity` 唯一读口）+ electron/catalog/executableModel.ts:12-38（`findExecutableModel` 唯一三分裁决）。
我们哪里绕开了它：src/workbench/generationCanvas/nodes/InlineParameterBar.tsx:442,477-487 只凭 `modelOptions.length === 0 && modelCatalogStatus.status !== 'loading'` 就渲染 `EmptyModelCatalogControl` 与 `ComposerFooterConnectButton`（`连接模型`），完全绕开了节点/镜卡是否已保存模型身份（`NodeParameterControls.tsx:152`、`StoryboardComposerParams.tsx:94`）；同时 `NodeParameterControls.tsx:155` 与 `StoryboardComposerParams.tsx:96` 经 `retiredModelChip.ts:10-17` 为下架场景单独向 `InlineParameterBar.tsx:140,231-239,556-560` 注入 `retiredModel` 特例 prop，只治下架、漏掉类型错配与停用，且在 `modelOptions.length === 0` 时被 `:477` 早退整段吞没，导致靠下游或新增平行 prop 都修不好这一类问题。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 保留 `retiredModel` 双轨 prop，只在 `InlineParameterBar.tsx:442,477` 旁加 `savedModelLabel` 或 `hasSavedModel` 平行 prop 放行 `↑` | 改数行 | **会**。`retiredModel` 与 `savedModelLabel` 两套 prop 并行，`StoryboardComposerParams` 漏接时 `modelOptions=[]` 的下架/错配分镜仍失败，且停用/未发布状态还会再添特例 | 两套身份判断并行腐化，分镜宿主持续遗漏 | 否 |
| **换一种做法（推荐）** | **在 `modelOptions` 过滤外彻底分离「已存模型身份」与「空目录未接入态」，用单一 `unavailableModel?: { label: string; retired?: boolean; icon?: NomiSelectOption['icon'] }` 替换 `retiredModel` 与平行 prop**（Nomi 领域交互契约，无现成第三方库可接）：由唯一解析器 `retiredModelChip.ts` 同时服务 `NodeParameterControls` 与 `StoryboardComposerParams`——命中下架表返回 `{ label, retired: true }`（无论 `modelOptions` 是否为空）；未命中下架表但在 `modelOptions.length === 0` 时仍显式持有固定 `modelKey` 则返回 `{ label, retired: false }`。唯一宿主 `InlineParameterBar` 据此统一裁决 `emptyCatalog = modelOptions.length === 0 && !unavailableModel`：空态仅覆盖真正未选模型且 `modelAuto !== true`，已存不可用模型保留原身份展示并保留 `ComposerSendButton`（`↑`），直达 `findExecutableModel` → `NodeErrorReport` 恢复卡 | 中（收口 `retiredModelChip.ts`、`InlineParameterBar.tsx` 单一 prop，同 commit 同步画布与分镜两处宿主及单测） | **不会再以同类出现**：单一 `unavailableModel` 口径同时覆盖画布与分镜，无论下架、类型错配还是停用且 `modelOptions=[]` 都保留原身份与 `↑` 自愈，不再长出第二条/第三条特例 prop | 需确保「默认/自动」且无固定模型的节点（`modelAuto === true` 或空 `modelKey`）仍走 `entry.composer-connect`；且当 `modelOptions > 0` 且未进下架表时分镜仍保留「默认模型」原行为以兼容既有旧契约 | **是（协调定）** |
| 删掉 | 最小单位：删掉 `InlineParameterBar.tsx:442,477-487` 的 `showFooterConnect` 与 `EmptyModelCatalogControl` 空态替换逻辑，空目录也永远显示 `↑` + 占位下拉 | 极低 | 不再隐藏 `↑`，但会令全新未接入模型的节点失去 `连接模型` 主引导 | **直接违反已拍板的 `Onboarding.board.json` `entry.composer-connect`**，新用户空态操作死路 | 否 |

### 7. 用户要权衡的核心

在不破坏新用户未连模型时 `entry.composer-connect`（「未连模型 + 连接模型」）引导的前提下，按推荐「换一种做法」把 `retiredModel` 与平行身份彻底收拢进 `retiredModelChip.ts` + `InlineParameterBar` 唯一的 `unavailableModel` 契约并同 commit 覆盖画布与分镜两处宿主，彻底消灭「唯一可用模型被改类型/下架/停用后吞掉发送键与错误恢复」这一整类问题（无需新产品方向拍板，事后报用户）。

## 特征测试清单（动结构前先锁住）

- `tests/ux/model-kind-misguess.walk.mjs:195-298`（独立真机靶子，当前在 `origin/main` 稳定复现失败：把唯一图像模型 `seedream-4-0` 改回 `text` 后找不到 `[aria-label="生成素材"]`）
- `src/ui/onboarding/onboardingS7aEntries.test.tsx:121-164`（已锁住 `meta={{}}` + `modelOptions={[]}` 真正空态下 `entry.composer-connect` 的脉冲骨架、`未连模型` 与 `连接模型` 主按钮）
- `src/workbench/generationCanvas/nodes/InlineParameterBar.test.ts:220-240`（已锁住加载中骨架与非加载空态）
- `src/workbench/generationCanvas/nodes/retiredModelChip.test.tsx` & `src/workbench/creation/storyboard/shotRow/StoryboardComposerParams.retired.test.ts`（已锁住 `modelOptions` 非空时下架模型显示原名+「已下线」）
- `electron/catalog/executableModel.test.ts:124-138`、`electron/catalog/retiredRowParity.test.ts:95-130`、`src/workbench/observability/modelKindMismatch.test.ts`、`electron/capabilityCore/canvasRefusalCard.test.ts`（已锁住主进程 `findExecutableModel` 三分裁决、渲染层放行与错配错误卡）
- **本轮补充锁定的跨组合特征测试**：
  - `src/workbench/generationCanvas/nodes/nodeComposerModelIdentity.test.tsx`（覆盖画布节点 `modelOptions=[]` 时显式错配模型、退役模型、`modelAuto=true` 与真正空白节点）
  - `src/workbench/creation/storyboard/shotRow/StoryboardComposerParams.retired.test.ts`（补充 `modelOptions=[]` 时分镜行已存错配模型与已下架模型均保留原名及生成钮、不退化为 `未连模型` / `连接模型`）
