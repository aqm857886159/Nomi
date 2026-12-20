# 方向检查：镜头行在本地补回主人丢掉的那一半（失败动作只读一张表）

> 触发：`node scripts/fix-churn.mjs src/workbench/creation/storyboard/shotRow/StoryboardFrameActions.tsx` 命中 `shotRow/` 目录 14 天 6 个 fix，本刀是第 7 个；交接处 `upstream-error-reason` 两周 12 个 fix。
> 写的线：L-failure-actions-one-table（没参与过这 18 个 fix）。旧复盘沿用：`2026-11-18-failure-classify-one-home.md`（判定收一处、出口只投影）、`2026-11-21-retry-one-home.md`（重发只由画布准入定）、`2026-12-11-oloop-t2-failure-consistency.md`（付费账本与坏结果收口）。三份的方向今天仍成立，本刀照它们收，不另起。

**这一处的全图在哪**：判定和动作表的全图是 11-18 那份复盘 + `docs/engineering/concept-owners/` 的失败判定条目；上游原因这一段登记在 `docs/engineering/seams.json` 的 `upstream-error-reason`，地图是 `docs/plan/2026-11-22-gen-chain-s4.md`。那张地图的「一、四个入口」第 ① 行（Agent 大脑）只画了「服务商回了非 2xx」这一支，**没画「请求还没出门就被本机拦下」**：媒体那条走 `vendorHttp` 的守卫，Agent 那条根本到不了我们的 fetch（见 §2）。第二段把这一行补进地图。

### 0. 一句话根因

主人只往外交「有损投影」——把「主动作 / 次动作」压成一个 `canRetry` 布尔、一个 `opensModelSettings` 布尔，或一句静态目录文案、一个只认「已下架」的徽标——走查最少的那几个消费者（镜头行、参考卡、任务中心、Agent 条）只好在本地把丢掉的那一半补回来，补法各不相同，于是和节点卡分叉；Agent 自己的模型请求又没走同一道出门守卫，本机拦下的失败拿不到结构，只剩一句 SDK 英文。

### 1. 归类表：bug → 直接原因 → 类

`shotRow/` 目录 6 个（协调给的标签是「目录 3、读屏 1、覆盖值 1、走查 1」；按 diff 逐个读，归法略有出入，以下表为准）：

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 87f35a419（12-10）目录没到时生成位换成「连接模型」 | 镜头行自己写死目录状态文案，没读 `useModelOptionsState` | 消费者本地补投影 |
| cfa14ed27（12-10）分镜行已有模型仍另画目录状态 | 又在行里加一条本地规则 `modelOptions.length===0 ? status : 'ready'` | 消费者本地补投影 |
| dd330cd55（12-10）目录确认空之前一直算加载中 | 主人（`catalogHealth` / `modelCatalogCache` / `useModelOptions`）自己判错，镜头行只是读者之一 | 主人自己错 |
| 9502d12ce（12-07）模型错配不可恢复 | 镜头行用只认「已下架」的 `useRetiredModelChip`，节点用共享的 `resolveUnavailableModelChip` | 消费者拿了更窄的接口 |
| 9ecd4e011（12-09）缺必填参考时生成钮没置灰 | 行里没接共享的缺参判据，走查后在行里补闸 | 消费者本地补投影 |
| 296e4af13（12-12）覆盖值显示成内部键 | 共享 `StoryboardOverrideBadge` 要 shot + 模型目录上下文，镜头行没传 | 消费者喂的上下文不全 |
| **本刀**：守卫拦下 / 400 时镜头行只有红框「重试」、原因写两遍 | `StoryboardFrameActions.tsx:162` 读 `canRetry` 自判主按钮；`NodeGenerationStatus.tsx:10` 本地判「卡里说过没有」只认两类 | 消费者本地补投影 |

交接处 `upstream-error-reason` 12 个：

| 提交 | 直接原因 | 类 |
|---|---|---|
| f2e911b57、caab1087e、9c54a738d（12-16，#1990 一条线三轮） | 点名参数码表归位；请求没出门如实说；400 没点名参数如实说 | 真改原因（主人那一侧） |
| 4ccad68cc（12-06）、0b65b3544（12-07） | 本地轮询丢了服务商证据；文本断流人话透传 | 真改原因 |
| 0cf62056e、429d1de70（12-13） | Agent 那一侧：错误条丢了真实失败；错误投影改成封闭联合 | 真改原因（Agent 那条路不走同一条证据管线） |
| 85b6c00fc、02b8ec05d（12-15/16） | 幂等键（`vendorHttp`） | 与原因无关，前缀撞上 |
| e0c3e38ff、2436b5695（12-05） | 思考档位（`laneModelProvider`） | 与原因无关，前缀撞上 |
| 436a89453（12-13） | MCP 工具提示，是另一个消费者 | 与本交接处无关 |

### 2. 为什么这一类会一直出现

- **投影把主次压扁了**。动作表（`errorTaxonomyDomains.ts:39` `GENERATION`）每类都有主、次两个动作，`failureActionsFor`（`generationFailureCopy.ts:263`）却多交一个 `canRetry = primary==='retry' || secondary==='retry'`。#1990 把守卫拦下 / 400 改成「主：换个模型，次：重试」之后，这个布尔照旧是 true，于是只读布尔的镜头行、参考卡照旧把「重试」当唯一的红按钮，节点卡却已经是「换个模型」。`opensModelSettings`（`classifyError.ts:106`）是同一类：Agent 条只知道「要不要去设置」，不知道主次。
- **「卡里说过没有」在消费者里判**。镜头行把格内原因和 `NodeGenerationStatus` 那条圆角条都画出来，后者只在「可找回」或「结果不明」两类时让位（`NodeGenerationStatus.tsx:10`），其余失败同一句话写两遍。
- **Agent 的出门路不经过同一道守卫**。媒体请求在 `vendorHttp.ts:191` 先跑 `findIllegalHeader`，抛结构化的 `VendorRequestError`。Agent 的请求由 `createNomiProvider`（`laneModelProvider.mts:315` 取 headers、`:323` 交给 pi）装配，OpenAI SDK 7.59.0、Anthropic SDK 0.129.0、@google/genai 3.6.1 在**调我们的 fetch 之前**就自己抛 `TypeError: Cannot convert argument to a ByteString…`（本线探针三家都是 `reached=false`，见报告）。`observeModelFetch` 一次尝试都记不到，`withVendorFailure` 没东西可铸，Agent 条只能拿那句英文去猜，判成「生成失败 + 重来」。
- **第二个消费者走查最少**。节点卡有几何、文案、动作的走查；镜头行 / 参考卡 / 任务中心各只有零星断言，主人一改，它们最后知道。

三条铁律：⑫「点了 = 以为的」适用——红框「重试」暗示重发能好，而守卫拦下的请求原样重发必然再被拦；Agent 的「重来」同理。⑩（说的 = 摆的）、⑪（能选到）不适用：这里没有意图抽取，也没有模型参数清单。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 动作表里再有一类改成「主：换个模型 / 检查模型，次：重试」（例如 `asset-too-large`、`input-image-blocked` 已经是），镜头行和参考卡照旧只有红框「重试」 | 设计实验室 `failure-actions` 屏对每个 SWITCH_FIRST / ACCESS_FIRST 类各渲一格镜头行，断言主按钮文字等于 `narrateErrorActionLabel(primary,'primary')` |
| Agent 那条路上任何「SDK 自己在出门前抛」的失败（非法头、密钥里混进全角字符、Google 的 `x-goog-api-key`），Agent 条都是「生成失败 + 重来」 | 单测：`createNomiProvider` 配一个中文头值跑一轮，断言 diagnostics 里有 `nomi.vendor-failure` 且 `decideProblem` 判 `submission-not-sent` |
| 任务中心那一行对守卫拦下给的唯一按钮仍是「重试」，与节点卡的主动作相反 | `taskCenterEntries.test.ts` 加一行：守卫拦下的失败，行的主动作等于动作表的主动作 |

### 4. 靶子独立性检查

- 抓到这个 bug 的是 #1990 的独立验收线（真窗 + 回环假服务商），不是写的人。
- 量具偏粗：`seams.json` 把 `vendorHttp`、`laneModelProvider` 整个文件算进这处交接，12 个里 4 个（幂等键、思考档位）与原因无关，1 个是 MCP。真改原因的是 7 个，集中在两块：主人这一侧 #1990 三轮（正常收敛），和 Agent 那一侧不走同一条证据管线（真问题）。第二段不改量具前缀——那两个文件确实也装着原因相关代码——但本文件把这 5 个排除写清。
- 没有「修对了反而掉分」的先例。

### 5. 这一整块归谁（P0）

这一整块：一次失败从「判成哪一类」到「每个失败面摆哪两个动作」的投影链，外加请求出门前的同一道请求头守卫（媒体与 Agent 两条出门路共用）。
归谁：我们唯一的主人——类别与主次动作 `electron/shared/observability/errorTaxonomy.ts:368`（`decideProblem`）+ 动作表 `electron/shared/observability/errorTaxonomyDomains.ts:39`（`GENERATION`），按任务来源改写 `electron/shared/generationFailureCopy.ts:263`（`failureActionsFor`）；出门前守卫 `electron/jsonUtils.ts:184`（`findIllegalHeader`）。没有现成库替我们决定「这类失败该给哪两个动作」，这是领域判断；错误载荷的形状对齐的公认做法是 RFC 9457 Problem Details（https://www.rfc-editor.org/rfc/rfc9457，一份结构化问题、各端只投影），我们的 `NomiProblemDetails` 已是同一形状。
我们哪里绕开了它：`electron/shared/generationFailureCopy.ts:276` 把主次压成 `canRetry`；`src/workbench/creation/storyboard/shotRow/StoryboardFrameActions.tsx:162` 读它自判主按钮；`src/workbench/generationCanvas/nodes/NodeGenerationStatus.tsx:10` 本地判「卡里说过没有」；`src/workbench/observability/classifyError.ts:106` 把主动作压成 `opensModelSettings`，`src/workbench/ai/v4/AgentPanelV4Receipt.tsx:387` 读它；`src/workbench/taskCenter/taskCenterEntries.ts:195`、`:267` 读 `canRetry` 定那一行唯一的按钮；`electron/agentLane/laneModelProvider.mts:315` 把 headers / apiKey 交给 SDK 之前没跑 `findIllegalHeader`。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 同一类还会不会出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 镜头行、参考卡、任务中心各自再加一个分支，认出 `submission-not-sent` / `request-rejected` 就换按钮 | 小 | 会：下一类改主次时又漏，第 8 个 fix 就在这里 | 特例越积越多 | 否 |
| 换一种做法 | 主人只交 `primary` / `secondary` 两个动作，删 `canRetry` 与 `opensModelSettings`；「这里给不给付费重跑」由主人旁边一个共用小函数算（结果与今天的 `canRetry` 逐个相等，花钱语义不动）；各失败面按主次摆两颗按钮，次动作放不下时收进 `NomiOverflowRow` 的「⋯」；守卫抽成一个「出门前拒绝」函数，`vendorHttp` 和 `createNomiProvider` 都调，抛同一个 `VendorRequestError`，Agent 那条挂进 `nomi.vendor-failure` 载荷 | 中：12 个调用文件、任务中心加一个「换个模型」动作 | 不会：消费者手里没有布尔可读，主次只有一个来源；新加的失败类在动作表里写一次，各面自动跟上 | 任务中心「换个模型」要能定位节点并打开它的模型菜单 | **是** |
| 删掉 | 最小能删的单位：镜头行里那条重复的圆角条（原因只留格内一处） | 极小 | 只解决「写两遍」，按钮仍分叉 | 无 | 并入上一行一起做 |

老用户：不迁数据。失败卡在渲染时读 `node.error` 现算，新表上线后老节点自动按新表摆按钮。

### 7. 用户要权衡的核心

已由协调定（12-16，方案 D）：任务中心那一行照动作表摆主次，「仍要重试」留作次动作、照样能点；整组「重试失败的 N 个」的计数和能不能点与今天完全相同。能付费重跑的节点集合一个不变，只是各面主次一致。

## 特征测试清单（动结构前先锁住）

- 已有：`electron/shared/generationFailure.test.ts`、`src/workbench/observability/narrateWithoutTask.test.ts`（动作表按任务来源改写）、`src/workbench/generationCanvas/components/batchPlanPreview.retryable.test.ts`（整组重试只收可重试的）、`src/workbench/taskCenter/taskCenterEntries.test.ts`、`src/workbench/creation/storyboard/shotRow/ShotRetry.browser.test.ts`。
- 第二段先补再改：①同一组失败（守卫拦下、400、429、结果不明、已下架），改前改后能付费重跑的节点 id 集合相等（任务中心 + 整组通知各一条）；②镜头行 / 参考卡 / 节点卡对同一条失败的主按钮文字相同；③`createNomiProvider` 配非法头值时不调 SDK、诊断里有结构化载荷。
