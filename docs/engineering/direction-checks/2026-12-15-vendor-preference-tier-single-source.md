# 方向检查：内置中转分级登记与供应商目录同源

**这一处的全图在哪**：表外。内置供应商由 `electron/catalog/builtinVendorSeeds.ts` 统一声明，渲染层选择器（`src/config/modelIdentity.ts`）与主进程执行侧（`electron/catalog/executableModel.ts`）共用 `electron/shared/contracts/vendorPreference.ts` 里的 `vendorTier()` / `compareVendorLanding()` 决定默认供应商排序。触发点为 `fix-churn.mjs` 报告的 `electron/shared/contracts/` 目录近 14 天第 8 个 `fix` 提交。

### 0. 一句话根因

`BUILTIN_RELAY_VENDOR_KEYS` 在 `electron/shared/contracts/vendorPreference.ts` 里手写一份供应商键集合，新增内置供应商时如果只加在 `builtinVendorSeeds.ts` 而漏添这里，新供应商会被静默归进 `tier 2`（用户自接档），并在同模型组内改写既有默认供应商顺序。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| PR #1980 接入 `metaso` 后 `modelIdentity.channelMerge.test.ts` 失败 | `metaso` 已加入 `builtinVendorSeeds.ts`，但未加入 `BUILTIN_RELAY_VENDOR_KEYS`，导致 `vendorTier('metaso') === 2`，同模型组 `{metaso, runway}` 默认选中 `runway` | 跨文件手写两份供应商分级表 |
| `electron/shared/contracts/` 近期多轮合同修复 | 运行时校验、状态词典或分级表散落在 `contracts/` 独立静态集合，缺少从单一真源派生或门岗守卫 | 静态声明与目录种子脱节 |

### 2. 为什么这一类会一直出现

`builtinVendorSeeds.ts` 与 `vendorPreference.ts` 分别位于 `electron/catalog/` 和 `electron/shared/contracts/`，没有一个编译期或契约门岗检查「`builtinVendorSeeds` 里声明为内置中转 / 直连中转的 `vendorKey` 是否全在 `BUILTIN_RELAY_VENDOR_KEYS` 或 `OFFICIAL_VENDOR_KEYS` 中」。每次新增内置供应商（且该供应商提供已有模型如 `MiniMax-H3` 时），默认排序在 `runway` 等渠道之后悄悄翻转，只有渠道合并测试（`modelIdentity.channelMerge.test.ts`）或 `vendorLandingParity.test.ts` 才会发现。

#### 三条体验铁律

| 铁律 | 归类与说明 |
|---|---|
| ⑩ 说的=摆的 | 不直接适用：参数、比例、时长与引用本身一致，偏差在默认供应商分级顺序。 |
| ⑪ 能选到 | 适用：创作者可在模型下拉内选到所有已接入供应商，但同名模型组默认落点随 `vendorTier` 决定。 |
| ⑫ 点了=以为的 | 不直接适用：点击后实际发送的供应商与弹窗选中项一致，只是未排序用户的初始默认家不应意外落向渠道行 `runway`。 |

### 3. 不改结构的话，接下来会冒出什么（可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 再新增第 5 家内置中转供应商且提供任一 `MERGED` 同名模型时，`channelMerge` 默认家仍会翻转到 `runway` | 只在 `builtinVendorSeeds.ts` 加新内置供应商而不改 `vendorPreference.ts`，运行 `pnpm exec vitest run src/config/modelIdentity.channelMerge.test.ts` |
| 两端（渲染层模型选择器 vs 主进程执行侧）各自重排会造成「界面显示 A、扣费走 B」 | 通过 `electron/parity/vendorLandingParity.test.ts` 对比 `sortModelProviders` 与主进程 `orderByVendorPreference` 顺序 |

### 4. 靶子独立性检查

- 判定标准来自既有主线测试 `src/config/modelIdentity.channelMerge.test.ts` 与 `electron/parity/vendorLandingParity.test.ts`，并非本次 PR 新建测试自判。
- 不存在「修对了反而掉分」的先例；仅 `channelMerge` 要求逐家列出 `providers` 以防止未经核查的模型悄悄并组。

### 5. 这一整块归谁（P0）

这一整块：内置与用户自接供应商的默认挑选优先级与跨进程排序契约。
归谁：`electron/shared/contracts/vendorPreference.ts:41`（唯一跨进程比较器 `vendorTier` / `compareVendorLanding`）与 `electron/catalog/builtinVendorSeeds.ts:1`（内置供应商种子清单）。
我们哪里绕开了它：`electron/catalog/builtinVendorSeeds.ts` 新增 `metaso` 种子时未同步更新 `electron/shared/contracts/vendorPreference.ts:41` 的 `BUILTIN_RELAY_VENDOR_KEYS`，使新增内置供应商落入 `tier 2`。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 把 `'metaso'` 补入 `BUILTIN_RELAY_VENDOR_KEYS`，并同步更新 `modelIdentity.channelMerge.test.ts` | 1 行业务代码 + 1 行测试期待 | 未来再接全新内置供应商时仍需记得登记 `vendorPreference.ts`（或由种子声明派生 tier） | 零破坏现有供应商排序，不改变任何既有用例或默认行为 | 是（当前 PR 最小干净止血） |
| 换一种做法 | 让 `builtinVendorSeeds` 显式标注 `tier: 'official' | 'relay'` 并在 `electron/shared/contracts/` 由共享真源读取或加目录契约单测校验全覆盖 | 需调整 20 家既有内置种子的类型字段并跨文件同步 `shared/contracts` 依赖边界 | 彻底消灭漏登记 | 若未仔细审计既有 20 家供应商层级易误改老用户默认顺序 | 后续 PR 评估，不在 PR2 扩大范围 |
| 删掉 | 删掉 `metaso:MiniMax-H3` 的 `canonicalModelId` 合并 | 下拉列表重复出现两条 MiniMax H3 | 违背 R5.1 与单行模型合组约定 | 破坏创作者选模型体验 | 否 |

### 7. 用户要权衡的核心

将 `metaso` 登记进内置中转档（`tier 1`）后，接了 `metaso` 的创作者与既有的 `apimart` / `kie` 处于同一内置中转优先级，不会在同名模型组里被默认落到渠道行 `runway`。

## 特征测试清单

- `src/config/modelIdentity.channelMerge.test.ts`（验证 `minimax h3` 合并组含 `metaso:MiniMax-H3` 且默认供应商不变）
- `electron/parity/vendorLandingParity.test.ts`（验证渲染层与主进程执行侧排序一致）
