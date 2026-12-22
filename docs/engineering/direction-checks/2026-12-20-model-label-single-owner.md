# 方向检查：界面显示名只从唯一主人取（模型胶囊、参数枚举，2026-12-20）

**这一处的全图在哪**：表外。分镜行 `StoryboardComposerParams` 与画布节点 `NodeParameterControls` 共用 `InlineParameterBar` 的模型胶囊；参数面板选项来自 `electron/shared/modelArchetypes` 档案。触发项为 `InlineParameterBar.tsx`、`StoryboardComposerParams.tsx`、`modelCatalogCache.ts` 与 modelArchetypes 目录 14 天内的重复修复。

### 0. 一句话根因

创作者在界面上读到的名字，必须由唯一主人（目录行的显示名、参数定义里的显示名）给出；以前调用方可以自己拼一个名字传进胶囊，档案也允许把接口原词当 label，于是没接供应商时露出 `doubao-seedance-2.5`、中文面板露出 `low / medium`。

### 1. 归类表

| 现象 | 直接原因 | 类 |
|---|---|---|
| 分镜行没接供应商时胶囊显示原始 id | 调用方传 `explicitLabel: target.modelKey`，胶囊只信调用方 | 调用方自带显示名 |
| 画布节点依赖节点里存的 `meta.modelLabel` | 同一口子，另一个调用方 | 调用方自带显示名 |
| 中文面板「质量」显示 low / medium | 档案里 `opt()` 把 value 当 label | 档案原词直出 |

### 2. 为什么这一类会一直出现

铁律 ⑩ 说的=摆的：胶囊的类型允许任意 label，档案的 `label` 类型允许任意字符串，两处都不是「做错一次」而是「允许做错」。以前的验收只在接了供应商的资料里看胶囊，没接的形状没人跑；选项只靠肉眼走查。

### 3. 不改结构的预测

| 预测 | 量具 |
|---|---|
| 再有人给胶囊传 label 或用原词做 label | `InlineParameterBar` 没有 label 入参（tsc 拦）；`optionLabelCensus.test.ts` 普查全部档案；`enumOptions` 遇到没登记的词直接抛 |
| 没接供应商又露 id | `StoryboardComposerParams.retired.test.ts`「目标」三格 |

### 4. 靶子独立性检查

- 普查读的是真实档案注册表（`MODEL_ARCHETYPES`），不是手抄清单；渲染层的自动档（auto / adaptive）判据复用 `isAutoOptionValue`。
- 反例：加 `enumOptions` 前普查红 24 条质量 / 背景 / 类型原词，改后绿；文件格式、语言码、`resolution`、`mode` 这类创作者认原词的控件在 `CODE_KEYS` 点名放过。

### 5. 这一整块归谁（P0）

这一整块：已存模型的显示名与参数枚举的显示名
归谁：模型目录行 `labelZh`（`electron/catalog/*` 种子 → `src/config/modelCatalogCache.ts` 的 `peekCatalogRowLabel`）；参数枚举为 `electron/shared/modelArchetypes/enumLabels.ts`
我们哪里绕开了它：`src/workbench/creation/storyboard/shotRow/StoryboardComposerParams.tsx` 原 `explicitLabel: target.modelKey`，`src/workbench/generationCanvas/nodes/retiredModelChip.ts` 原 `explicitLabel || modelKey`——本 PR 同 commit 删除

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 调用方改传目录名 | 各调用方各查各的 | 会，新调用方照旧能传任意名 | 低 | 否 |
| 换一种做法 | 胶囊收身份、内部向目录取名；枚举走唯一家 + 普查 | 动 4 个调用文件与一批档案 | 不会：入参里没有 label，档案词表之外直接抛错 | 画布存量节点的第三方模型名退回 id（目录已无时） | 是 |
| 删掉 | 删掉胶囊 | 创作者看不到镜头用的模型 | 不适用 | 违背「必须看得见」 | 否 |

### 7. 用户要权衡的核心

别人分享来的第三方模型、目录里没有时只能显示 id 并标未连接，换来胶囊的名字永远只有一个来源。

## 特征测试清单

`StoryboardComposerParams.retired.test.ts`、`retiredModelChip.test.tsx`、`nodeComposerModelIdentity.test.tsx`、`InlineParameterBar.test.ts`、`optionLabelCensus.test.ts`。
