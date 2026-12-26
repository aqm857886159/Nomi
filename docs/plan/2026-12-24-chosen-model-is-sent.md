# 设计卡：选的哪家哪个模型，就发给哪家

> 📋 方案待拍板 · 状态由 docs-autosync 自动登记，作者请按实修改

```
改动名：选过的模型身份一定写进节点     线/负责人：I-presend-reason     类别：[花钱]
```

## 动手前冻结的验收表（A = 创作者选的那家，B = 设置里默认的那家；数字是假供应商收到的生成请求数）

| 场景 | 修前 | 修后 |
|---|---|---|
| 没有档案的图片模型（分镜行选 A） | A 0 / B 1 | A 1 / B 0，图落在这一镜 |
| 没有档案的视频模型（分镜行选 A） | A 0 / B 1 | A 1 / B 0 |
| 有档案、两家同名（选 A） | A 1 / B 0 | A 1 / B 0（正例，不许误伤） |
| 选过之后 A 停用，B 另有别的模型 | 节点换成别的或提示不清 | A 0 / B 0，这一镜停下并说清 |
| 选过之后 A 停用，B 有同名模型 | 界面把 B 当选中 | A 0 / B 0，停下；模型格显示「用不了」 |
| 整批混着（一镜 A 停用，其余正常） | 同上 | 只停那一镜，其余各发到自己那家 |
| Agent 提的模型名不存在 | 拒绝 | 拒绝，不建节点、零请求 |

反例（两个没做成的版本都必须红）：什么都不做 → 第 1、2 行红；全部拦下（没档案就不许发）→ 第 1、2 行红（A 必须收到 1 次）。

## ★0 先查别人

- Vercel AI SDK：模型号写成「供应商:型号」，先拆出供应商去找，找不到就报「没有这家」，家里没有这个型号就报「没有这个型号」，不去别家找同名的。https://github.com/vercel/ai/blob/main/packages/ai/src/registry/provider-registry.ts
- OpenCode：到处都写「供应商/型号」，同一个型号经不同供应商是两个不同的选择。https://opencode.ai/docs/models/
- OpenRouter：换备用供应商是一个写在请求里的开关，关掉以后指定的那几家不行就直接失败。它默认开着，因为它卖的就是转发；我们的创作者是自己挑了哪家付钱，所以默认不换。https://openrouter.ai/docs/guides/routing/provider-selection

出口：https://openrouter.ai/docs/guides/routing/provider-selection · 指定的那家不行就报失败，由人改选 · 确认了我们停下说清、让创作者自己换，不替他换


A/B 分流：B 单源演进（根因明确，唯一主人是 `buildPlannedNodeMeta` 与目录解析），不引外部库，不免「出口」。
出口：本仓现成的 `resolveUnavailableModelChip`（下架模型那套「用不了」胶囊）· 保留原名、置灰、让人自己换 · 确认：停用 / 删除走同一套样子，不新增界面。

## ★1 用户怎么用

当我在分镜表某一镜挑了「哪家的哪个模型」，我想点生成就发给那一家，发不了就告诉我为什么、一分钱不花到别处。
任务：接一个 Nomi 不认识型号的中转图片模型，在分镜表给第 1 镜选它并生成；视频同样。主指标：发到选中那家的次数 = 1、别家 = 0（量具：两个本地假供应商的请求计数走查）。不做：不给没档案的模型编造参数或模式；不放开 Agent 能挑的模型。

### ★1b 连带界面
模型格（分镜行、参考卡、画布节点）：停用 / 删除时显示原名且置灰。失败卡与整批：沿用现成的「供应商已断开」文案。不新增任何框和按钮。

### ★1c 老用户
盘上行存 A、节点落成 B 的项目：已经出好的图和节点不动。下次从分镜行点生成：行上的 A 写回节点，发给 A（A 停用则停下）。直接在画布节点上点生成：节点记的是 B，模型格写的也是 B，发给 B（显示与发送一致，不偷偷改）。数据格式不变（只是同样的 meta 键），退回旧版打得开。

## ★2 谁说了算

身份 `(vendor, modelKey)`：写入口唯一为 `buildPlannedNodeMeta`（门：落画布、分镜投影、底栏、Agent 改稿，`node scripts/door-map.mjs buildPlannedNodeMeta`）；发送读节点 meta（`parameterReferenceModelIdentity`），确认卡与估价读同一份节点 / 草稿。
清单（`AgentModelEntry`）只给标签、档案、参数，不再决定身份。「列不列」一处：`listCatalogModelEntries` 列全部可用行；「能不能让 Agent / 自动挑」一处：`isAgentConfigurableModel`（有模式）。到点以后归谁：生成仍归现有 run controller，本次不改。

## ★3 源头无错与单源演进

`buildPlannedNodeMeta` 只剩一个返回 undefined 的地方：没给 modelKey。给了就一定写出身份，清单查不到、两家对不上都没有路能把它丢掉；声明了供应商就不回落裸名别家；`findModelOptionByIdentifier` 同样。无生产调用方的 `resolvePlannedNodeArgs` 删掉。
以前定过什么：「模型不在清单 → 不写模型 meta，回退自动选」（避开自愈覆盖）——自愈现在只认节点身份、不跨家迁移，依据已不在，删。「记的那家不在了回退别家显示」——执行侧早已改为停下（`resolveExecutableNodeFromCatalog` 对钉住的供应商直接抛错），显示还在回退就是两个答案，删。

## ★4 全状态

空（没选）：照旧自动挑默认。加载中：目录没到时不闪原始 id。成功：图落在这一镜。失败：沿用错误卡。部分成功（整批）：只停那一镜。取消中 / 过期：本次不改。能力不可用（停用 / 删除 / 断开）：模型格显示原名并置灰，点生成停下说清，下一步是换模型或去模型接入页。

## 5 中途表

本次不改提交、排队、轮询；停 / 关窗 / 断网 / 重启 / 连点行为与现状相同。新增的状态只有「身份已写、目录里没有」：不发请求、不扣费。重启后节点仍记着同一身份。

## 6 外部数据与失败

外部来源只有用户自己接的目录行。行被停用 / 删除 / 改类型：发送前由现成的两道门停下（渲染层 `resolveExecutableNodeFromCatalog`、主进程 `findExecutableModel`），错误原话不归咎用户的 key。

## 8 真实条件

真窗口 + 本地假供应商，中英文。Windows / 最小窗口 / 真付费：unverified。

## 拍板图清单

不适用：不新增界面元素，复用下架模型已拍板的置灰胶囊。

## ★9 验收与回滚

独立验收线按上面冻结表逐行核请求次数与截图；回滚：revert 本 PR 的合并提交（无数据迁移）。
真实场景复现：按协调给的原话流程（分镜行选自接模型 → 点生成 → 数两家请求），与用户差别：假供应商代替真中转、未付费。

## 类型（协调已同意）

`身份`只从创作者 / 计划给的值算出（清单不在它的入参里）；`档案`（标签、别名、档案、参数）里没有身份字段，盖不掉。「没选过」= 没有身份；「选过却查不到」= 有身份、没有档案。

## 铺开前核清的四件

1. **Agent 编出来的模型名。** 建节点时写 `model` 名字，原本就当场退回并给可选项（`plannedNodeIdentity`），钉了用例。分镜方案（提方案 / 改镜头）里的 `modelKey` 原本不查，改后会落成一张写着假名字的卡，所以在这两个写入口补了同一道：新写进来的身份必须在目录里；原稿里已有的（用户选过、现在停用）照旧保留。Agent 现在实际用的 `draft_shots` 在主进程准入就按它读到的清单认名字，认不出当场退回。
2. **老用户。** 供应商编号按接入地址的域名生成：删了中转站按同一地址、同一名字再接一次，编号不变。会变的三种：换了接入地址（域名变了）；自定义脚本接入（每次随机编号）；同一域名的第二条连接在第一条删掉后重接。变了以后：已落到节点上的镜头今天发送时本来就停（不跨家），只是界面显示成了同名别家；还没落节点的分镜行今天会悄悄发给同名别家，改后显示原名置灰、点生成停下。一步换整批的现成路：对 Agent 说「把所有镜换成某某」（`patch_shots`，可选全部镜头，一次写完；参考卡要单独换）。界面上没有整批换模型的按钮（批量条已在 #1505 删掉）；要加就是新样子，先给图。
3. **查不到时各处屏幕变什么**（记了供应商、目录里此刻没有那一行）。名字一律显示存着的那个：画布节点与分镜行 / 参考卡模型格（置灰胶囊）、文字节点模型胶囊、生成列表卡与大详情头（本次补）。模型的参数控件（画幅、清晰度、视频时长、方式）不显示，和下架 / 停用模型今天一样，换个模型就回来，节点上存的值不动；分镜图片镜自己的「停留时长」保留（本次补）；整片画幅下拉保留现值。分镜表 @ 引用此刻插不进（没有可收的槽）。连线不再按别家模型给视频补比例；派生新节点时源模型不可用就按默认 / 自动挑。同能力的「换到某某」现在能提示出同名别家。会写回回落结果的 `resolveExecutableImageModel` 一串没有生产调用方，删掉。
4. **默认填进去的。** 节点记下默认那一对 `(vendor, modelKey)`（和从前清单查得到时一样），不带「自动 / 来自默认」标记（从前新节点也没有），方案行仍是「跟随默认」。钉了用例。
5. **`findModelOptionByIdentifier` 的调用方。** 行为只有一处变：记了供应商、清单里没有那一对时，从前给同名别家那一行，现在给 null。记了且找得到、或没记供应商的，和从前一样。路径省略 `src/workbench/`。

| 调用方 | 拿它做什么 | 返回 null 时现在 |
|---|---|---|
| `generationCanvas/adapters/modelOptionsAdapter.ts` | 画布侧转出口 | 原样透传 |
| `creation/storyboard/shotRow/StoryboardShotRow.tsx` | 行的模式与参数 | 模式为空，参数控件不显示 |
| `creation/storyboard/shotRow/ShotComposerBar.tsx` | 行模型格当前项 | 显示存着的名字、置灰 |
| `creation/storyboard/shotRow/StoryboardComposerParams.tsx`（两处） | 参数控件、整批参数 | 控件不显示，存的值不动 |
| `creation/storyboard/anchorZone/StoryboardAnchorRow.tsx` | 参考卡模型格 | 同上两行 |
| `creation/storyboard/exec/storyboardRowStatus.ts` | 行执行态的模式 | 模式为空 |
| `creation/storyboard/StoryboardShotTable.tsx` | @ 引用能插哪些槽 | 此刻插不进 |
| `creation/storyboard/StoryboardFilmAspect.tsx`、`storyboardBulkAspectOptions.ts` | 整片画幅可选值 | 这一镜不参与求交，现值保留 |
| `generation/list/generationListModelLabels.ts`（两处） | 列表卡与详情头名字 | 回落到存着的名字 |
| `generationCanvas/nodes/NodeGenerationComposer.tsx`、`NodeParameterControls.tsx`（两处）、`TextNodeComposer.tsx` | 画布节点与文字节点模型格 | 原名置灰，无参数控件 |
| `generationCanvas/nodes/buildNodeModelChangePatch.ts`（两处） | 换模型时对比旧控件 | 旧控件按空算 |
| `generationCanvas/nodes/sameCapabilityAlternative.ts` | 提示「换到某某」 | 能提示出同名别家 |
| `generationCanvas/nodes/StoryboardOverrideBadge.tsx` | 覆盖角标里的模型名 | 显示存着的 key |
| `generationCanvas/quickActions/deriveFromNode.ts`（两处） | 派生节点沿用源模型 | 走默认 / 自动挑 |
| `generationCanvas/store/canvasConnectDerivations.ts` | 连线时给视频补比例 | 不补 |
| `src/devlab/designLab/` 三个实验页 | 只在设计实验室 | 不影响产品 |
