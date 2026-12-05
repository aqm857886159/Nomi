# 方向检查：类根因复盘（RW）｜默认生成模型「按场景细分」：设置里能选、存得进盘、没有读者

**这一处的全图在哪**　表外（`docs/engineering/seams.json` 里没有「默认模型偏好」这一处）。读者全图：主进程 `electron/capabilityCore/generationDefaultModelResolver.ts:41-75`；渲染层 `src/workbench/generationCanvas/nodes/defaultNodeModelSelection.ts:55-72`；概念登记 `docs/engineering/concept-owners/generation.declared-default-model.json`（`migration_status: pending`，渲染层第二份匹配尚未收口）。

**触发**　`fix-churn` 按目录数：`electron/shared/contracts/` 近 14 天 6 个 fix、`src/workbench/generationCanvas/model/` 4 个、`src/workbench/settings/` 3 个。本次提交碰这三个目录，commit-msg 要求本复盘。**本次是删，不是第 N 刀补丁**（见 §1：热点计数基本不是同一概念）。

---

### 0. 一句话根因

设置页加了一个「按场景细分」入口，往盘里多存了一份 `byTaskKind`，但**所有读默认模型的地方只按 image / video 两档（`byKind`）取值**，没有一个读者读它；加「写」的时候没人要求同时列出「谁来读」，验收只查了界面和存盘，没查「选了以后新建节点真的换了模型」。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| #1761（65dbbe648）「按场景细分」开关 + 四格 + 合同可选字段 `byTaskKind` | 写端（设置页、合同、渲染层 `toMap`/`toContract`）都做了；读端 `resolver` 用 `defaults.byKind[mediaKindForTaskKind(taskKind)]`（`generationDefaultModelResolver.ts:60`），画布 `resolveDefaultModelOption` 用 `defaults[mediaKindForTaskKind(taskKind)]`（`defaultNodeModelSelection.ts:67`），都丢掉了任务级 | **有写无读**（本类） |
| d56ec3989（2026-11-24）fix(settings) 对齐已批准的默认模型与策略页 | 同一概念（`DefaultGenerationModelsSection`、`defaultGenerationModelOptions`），界面对齐板 | 界面与板不一致，相邻但不同类 |
| e420684f8 / 00da4bce9 / 643fc2db9 / 12f6d8483 / 252d06033 / bacbc2539（contracts 6 个 fix） | 分别是提示词库、账户余额、待确认花费、单价预览，与默认模型偏好合同无关；只是都在 `contracts/` 目录 | 目录巧合，非同概念 |
| ad678aa4e / 62c617a15 / 61194e769 / 862b6276d（model/ 4 个 fix） | 粘贴落点、样片事实、参考图槽位、派生输出；无一碰 `generationModelDefaults.ts` | 目录巧合，非同概念 |
| 953eb7973（settings） | 恢复 CI 合同与视觉基线，与默认模型无关 | 目录巧合 |

结论：三个目录的热点计数里，**只有 d56ec3989 与本概念同源**，整体不是「同一概念连修」。这次要防的不是补丁堆积，而是「入口先于读者」的方向错误。

### 2. 为什么这一类会一直出现

结构上，「默认模型」有两份读者（主进程 resolver、渲染层 `resolveDefaultModelOption`），概念登记自己也写着 `pending`——渲染层仍在自己按 `(vendorKey, modelKey)` 匹配。新增一个维度（任务级）要同时改写端和两处读端，类型却允许只改写端：`byTaskKind` 是**可选字段**，缺了读者编译照过、测试照绿，用户却点了没效果。再叠加方向层：SG-1（2026-11-27 AutoModel 板拍板，图片一行同时管文字出图与改图，`docs/plan/2026-11-28-s-g-auto-model-explicit.md:16,56`）已经定了「不要四行」，#1761 的设计板把它又加了回来，没人对账旧决定。

**落到铁律 ⑫ 点了=以为的**：用户点开「按场景细分」，预期「改图单独用另一个模型」，真实结果是新建改图节点仍走图片那一行。最小证据应是 `tests/ux/full-walk/catalog.mjs` 里该开关的 `userExpectation` 与 `actualObservation` 对照；#1761 的验收证据（见其 PR 正文「★9 验收项与反例」）只列了外框高度、四类模型框、品牌图标，没有这一条，所以没被拦。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 以后再往设置里加任何「默认 X」（如音频、按画幅）会再出现一个写了没人读的字段 | 复查日 2026-12-19：`git grep -n "generationModelDefaults\|byKind"` 看新增字段是否每个都有读者；没有则复发 |
| 老用户盘上残留 `byTaskKind` 的 `generation-model-defaults.json` 升级后行为不明（读时丢弃还是报错） | `electron/settings/generationModelDefaults.oldUser.test.ts` 用 `tests/fixtures/old-user-data/generation-defaults/main-by-scene/` 真夹具读一遍：不报错、`byKind` 保留、不出现 `byTaskKind` |
| `useAgentPanelV4Data.ts:340-341` 的 `setGenerationDefault` 仍收「媒介或任务」两种键再折成媒介，是留着的第二道门，可能被再次误用成任务级入口 | 后续清理时把参数类型收成只收 `GenerationDefaultMediaKind`，`tsc` 能证明没有调用方依赖任务键 |

### 4. 靶子独立性检查

- 尺子：#1761 的验收判据由实现线自己写（外框零跳动、四类模型框等），没有独立的「写入的偏好必有读者」的检查，等于自己验自己。
- 修对了反而掉分的先例：未查到。
- 靶子本身有错：设计板 `SettingsRedesign.board.json` 的 `settings.ai.default-models-and-policy` 把「按场景细分」画成了正式功能，与更早的 AutoModel 板 SG-1 冲突；本次已在暂存改动里同步改板（板与实现一起改，不留旧板）。

### 5. 这一整块归谁（P0）

这一整块：用户声明的默认生成模型偏好（设置里存什么、盘上长什么样、谁在新建节点 / Agent / 分镜时按它挑模型）
归谁：我们唯一的主人，合同 `electron/shared/contracts/generationModelDefaultsContract.ts:48-60`（`byKind`，`schemaVersion: 2`）+ 读者唯一主人 `electron/capabilityCore/generationDefaultModelResolver.ts:41-75`，登记见 `docs/engineering/concept-owners/generation.declared-default-model.json`。这是产品自己的领域偏好（按镜头、按供应商双段身份的选择），没有现成库可接。
我们哪里绕开了它：渲染层 `src/workbench/generationCanvas/nodes/defaultNodeModelSelection.ts:67` 自己按同一份设置再匹配一遍（登记里已列为 `pending` 收口项），以及 `src/workbench/ai/v4/useAgentPanelV4Data.ts:340-341` 的双键入口；#1761 在这两处之外又新增写端字段而没有给任何读者接线。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修（接线） | 让 resolver、`resolveDefaultModelOption`、`availableModels`、`nodeAutoModelPicker`、分镜 / Agent 各处都读 `byTaskKind`，并处理「设了文生图、没设改图」的回落 | 创作者要多读一行、多配四项（违背 SG-1 与「让创作者少配」）；读者多处同改；渲染层第二份匹配继续放大 | 会，下次加维度仍是多处手改 | 与已拍板 SG-1 与用户 12-05 原话「删掉，回到两行」直接冲突 | 否 |
| 换一种做法 | 把渲染层匹配收成主进程 resolver 单一结果（登记里的收口），再按需加维度 | 一次较大的 IPC 重构，不解决眼前这个用户不想要的功能 | 收口后不会 | 与本次无关的范围蔓延 | 另排期，不在本 PR |
| 删掉 | 只删「按场景细分」这一个机制：设置页开关与四格、合同 `byTaskKind` 字段与读时清洗、渲染层 `toMap`/`toContract` 的任务级分支；要保住的是图片 / 视频两行默认照常生效，且图片一行同时管文字出图与改图；老用户：盘上有 `byTaskKind` 的文件读时丢弃该字段，`byKind` 保留，不报错、不迁移（上游自己加的，不是外部下线） | 极少数已经在 #1761 之后设过细分的内部用户需重设一次，依赖结果的一方多付「重选一次」，少付「多一组要读要维护的默认」 | 该字段物理上不再存在，写了没人读这一路被类型切断；同一类仍可能从「新增别的默认字段」出现，由 §3 第 1 条的复查守 | 低：读时清洗有老数据夹具 | **推荐** |

### 7. 用户要权衡的核心

用户已拍板「回到两行」，核心只剩：保住图片 / 视频两行默认不变，细分入口一次删净，不留开关、不留兼容字段。

## 特征测试清单（动结构前先锁住）

- `electron/settings/generationModelDefaults.oldUser.test.ts`（新增，用 `tests/fixtures/old-user-data/generation-defaults/{main-by-scene,v0.24.1-four-rows}/` 真夹具）
- `electron/settings/generationModelDefaultsContract.test.ts`（合同读时清洗）
- `src/workbench/settings/DefaultGenerationModelsSection.test.tsx`、`src/workbench/settings/settingsDialogStructure.test.ts`（设置页只剩两行）
- 未钉住：渲染层 `toMap`/`toContract` 对「盘上多余字段」的往返（读时丢弃、保存时不回写）；原因：此路径只在设置页保存时触发，由上面老用户测试间接覆盖。
