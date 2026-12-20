# 方向检查：价格显示的单一主人（electron/ai/onboarding 价目与设置页单价；第二轮：价目主人拆成三步）

**这一处的全图在哪**：表外（价格显示：发送键 / 设置页单价；封印 / Agent 卡由 A2 接入同一个函数，设计卡 `docs/plan/2026-12-15-spend-price-single-owner.md`）

### 0. 一句话根因
发送键和设置页显示的价各自联网问价、各自规范化模型名，没有「同一个请求体对应同一个价」的唯一主人，所以每次只修到出错的那一头。

### 1. 归类表：这个目录近 14 天的 5 个 fix
| 提交 | 直接原因 | 类 |
|---|---|---|
| 2c0ec32ea 收敛单源 ModelArchetype 与通道事实投影 | 档案与通道事实有两份 | 同一事实两个来源 |
| 872606869 对齐 5 组 APIMart 视频模型档案 | 型号档案和官方事实不一致 | 同一事实两个来源 |
| 0c958f8ef 统一节点模型身份并验证预览与线上请求一致 | 预览价用的模型身份和真请求不同 | 显示价不是按最终请求体算的 |
| f408d8d1a 目录变更广播从提交边界发出 | 价/目录显示没收到变更 | 缺同一个边界 |
| ddafc24a3 余额检查放行回环源、统一假密钥 | 账户余额读法各处不同 | 同一事实两个来源 |
### 2. 为什么会一直出现
价格的「怎么算」散在发送键（联网问价 + 两个缓存）、设置页（另一套参考规格）、封印（目录价）三处；模型名规范化（doubao-seedance-2.5 → seedance-2.5）只在真请求里做。铁律 ⑩ 说的=摆的：显示的价必须和真发的请求体逐项一致，原先靠各处自觉。

### 3. 不改结构会冒出什么
| 预测 | 验证 |
|---|---|
| 再有一个型号的线上名与目录键不同，设置页单价静默落成「价目未收录」 | `electron/ai/onboarding/t6aModelUsage.test.ts` 的 Seedance 2.5 行（破坏规范化即红，已留反例 6） |
| 参考图 / token / 分档的型号再各被说成「价目里没有」 | `vendorPricePreview.test.ts` 的行级原因用例（反例 7） |
### 4. 靶子独立性
测试期望值来自入仓快照 `priceSnapshot.json`（与主进程同一份），原因文案走 `satisfies Record<PriceUnknownReason,…>` 穷尽；没有「修对了反而掉分」的先例。

### 5. 这一整块归谁（P0）
这一整块：按最终请求体给出创作者看得到的价格（发送键、设置页单价、后续封印）
归谁：我们唯一的主人：`electron/ai/onboarding/vendorPricePreview.ts:127`（`quoteFinalRequest`，读入仓带日期快照；公开价源是 APIMart 自家价目接口，只在发版前由 `scripts/refresh-price-snapshot.mjs` 读）
我们哪里绕开了它：绕开点已删——设置页改为 `electron/ai/onboarding/modelSettingsUsage.ts:69` 经 `quoteReferenceSpec` 取价，线上 model 与真请求同一规范化（`normalizeApimartCanonicalModelId`）；封印 / Agent 卡仍走目录价，由 A2 接入同一函数。自写登记 `model-settings-usage-receipts` 是通用的设置页用量汇总，价格部分已并入唯一主人，不再单独维护。

### 6. 三条路与推荐
| 路 | 代价 |
|---|---|
| 沿原方向给设置页再补规范化特例 | 第 7 个补丁，下一个型号再冒 |
| 换做法：单一函数 + 同一规范化后的线上 model（本 PR，**推荐**） | 一次迁移；发版前要刷新快照，过期 30 天 CI 红 |
| 删掉设置页单价行 | 创作者看不到每个型号单价，丢功能 |
### 复查
14 天后（2026-12-29）再数 `electron/ai/onboarding/` 的 fix 数，目标 ≤ 1；量具 `node scripts/fix-churn.mjs electron/ai/onboarding/modelSettingsUsage.ts`。未达则重开、升档。
自写登记 send-cost-public-estimate：现在换不了现成方案——价目是 APIMart 自家目录加按镜头花钱的语义（P0 领域约束），没有通用库做「按最终请求体读带日期快照」；这一刀把它收成唯一主人，不再新增并行路径；复查日同上（2026-12-29），仍 ≥2 个 fix 就重评登记。

## 第二轮：价目主人拆成三步（查身份 / 定参数 / 渲染报文；A2.1，2026-12-15）

**这一处的全图在哪**：表外。价格显示与令牌金额（发送键、Agent 卡、批量条、令牌 `quoteSpendLine`、封印账本桥 `ledgerShotPriceOf`）。设计卡在 `docs/plan/2026-12-15-spend-price-single-owner.md`，第一轮见上文。

触发条件，`node scripts/fix-churn.mjs electron/ai/onboarding/vendorPricePreview.ts` 三项都命中：

- 目录 `electron/ai/onboarding/` 14 天内已有 7 个 fix，这是第 8 个；
- 自写登记 `send-cost-public-estimate` 30 天内已有 6 个 fix，这是第 7 个；
- 概念 `spend.price-estimate-keys`（约价查询里请求体的键算不算价格因素）这是第 3 个 fix。

#### 0. 一句话根因

价目主人把三件不同的事拧成了一步：

- ① 查身份：这是哪一家、哪一个目录行；
- ② 定参数：这一次按哪份参数算；
- ③ 渲染报文：只有官方价目要按报文找价。

结果是，任何一步选不中，前一步也跟着丢。映射选不中，连「这是哪个模型」都认不出来，于是用户填的价找不到。

#### 1. 归类表：8 次修，各归到哪一步混了

| 提交 / bug | 直接原因 | 混在哪一步 |
|---|---|---|
| ddafc24a3 余额检查放行回环源、统一假密钥 | 账户余额各处读法不同（同目录，按目录计数被算进来） | 三步之外：余额，和价目无关 |
| f408d8d1a 目录变更广播从提交边界发出 | 目录改了，渲染层没收到通知 | 三步之外：缓存刷新 |
| 0c958f8ef 统一节点模型身份，校验预览与线上一致 | 预览价认的模型和真请求认的不同 | ① 身份从参数和参考里各自推，① 混进了 ② |
| 872606869 对齐 5 组 APIMart 视频档案 | 档案默认值、枚举和官方不一致，约价按错参数算 | ② 默认值有两个来源 |
| 2c0ec32ea 收敛单源 ModelArchetype | 档案和通道事实各一份，约价补默认值读的那份不是真发那份 | ② 补默认值不同源 |
| 69db86e97 出高清钮按真请求体问价 | 钮上按样片的参数问价，真发的是成片请求 | ② 问价参数不是真发那一份 |
| 32f48baf0 测试映射补 id / name | 测试夹具缺字段 | 三步之外：只改测试 |
| 本次（A2.1） | 见下面三条 | ① 绑在 ② 上，② 又绑在 ③ 上 |

本次（A2.1）的三条直接原因：

- customCall 和无映射图片在 `selectPriceRequest` 选不中映射，连目录行一起丢，用户填的价读不到。这是 ① 绑在 ② 的「选映射」上。
- origin/main 上，用户价按渲染后的报文键 `final.body` 去命中 `specKey`。agnes 报文里叫 `seconds`，目录里叫 `duration`，于是对不上。这是 ② 绑在 ③ 上。
- 本地 ComfyUI「不要钱」的判断不在主人里，散在 `quoteSpendLine` 和 `taskSpend` 两处。这是 ① 的「这是哪一类供应商」不在主人那里。

30 天自写登记多出来的 3 条：

- 42f0b4501：哪些报文键算价格因素。归 ③，只有官方价目一支需要。
- 12f6d8483：设置页单价按模型自己的价。归 ①，找自己那一行。
- 963bd7325：参考汇率。三步之外，属于印价。

#### 2. 为什么这一类会一直出现

主人原来只有一条线：`renderFinalPriceRequest` → 有价就读用户价 → 没有就读快照。这条线的前提是「每个请求都能渲染成官方报文」，可实际上：

- 用户价只要 ① 和 ②，不需要 ③；
- customCall、无映射、文本、读图、转写根本走不到 ③；
- 本地供应商在 ① 就该答完。

每次修都在这条线上打一个分支，所以下一个走不到 ③ 的请求又会丢价。

铁律 ⑩（说的 = 摆的）对应在这里就是：发送键、Agent 卡、批量条和令牌，要对同一份请求、同一组参数（`===`）给出同一个答案。

#### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 新接一种不走目录映射的调用（脚本 / 插件），填了价也显示「估不出」 | `electron/ai/onboarding/userCatalogPrice.test.ts` 的「查身份不绑在选映射上」组：把 `quoteFinalRequest` 里的 `priceModelOf` 换回 `selection?.model` 立刻红 |
| 报文里改名的参数（`seconds` / `duration` 一类）让用户价按错档 | 全目录对拍 `electron/parity/paramValueType.parity.test.ts` 的 agnes `seconds` 行：把用户价的参数改回读渲染后的报文就红 |
| 再加一个本地供应商，整组确认冒出「≥」和「1 个估不出」 | `electron/spendQuoteSites.test.ts` 的 ComfyUI 例：主人不答 `local` 就红（未知数不为 0） |

#### 4. 靶子独立性检查

- 期望值有两个来源，都不是这条线编的：
  - 改前那一版（origin/main 3efef041d6）的 `quoteSpendLine` 真实输出；
  - 改前的算式 `deriveShotPrice` 现算（`electron/spendQuoteSites.test.ts` 两边都对）。
- 官方价目一支的期望来自入仓快照 `priceSnapshot.json`，还有全目录对拍 `cmp.mts`（396,600 组合）。
- 没有「修对了反而掉分」的先例。

#### 5. 这一整块归谁（P0）

这一整块：给「这一次真要发的请求」报一个创作者看得到、令牌也认的价（发送键、Agent 卡、批量条、令牌金额、封印账本桥）。
归谁：我们唯一的主人：`electron/ai/onboarding/vendorPricePreview.ts:256`（`quoteFinalRequest`）。三步分别在 `electron/ai/onboarding/vendorPriceRequest.ts:142`（① `priceModelOf`）、`electron/ai/onboarding/vendorPriceRequest.ts:154`（② `selectPriceRequest`）、`electron/ai/onboarding/vendorPriceRequest.ts:207`（③ `renderSelectionForSnapshot`；渲染只经 `:185` 的 `renderSelection` 一处，生成入口登记表记的就是它）。
我们哪里绕开了它：本 PR 前有两处绕开。一是令牌金额 `electron/spendQuote.ts`（origin/main 版第 13 行起）自己按 `deriveShotPrice` 算；二是 ComfyUI 判断写在 `electron/spendQuote.ts` 和 `electron/tasks/taskSpend.ts` 两处。本 PR 删掉了这两处，统一读主人。还剩一处：封印账本 `catalogPricingResolver`，留给 A2.2 删。

自写登记 `send-cost-public-estimate` 为什么现在换不了：

- 价目是 APIMart 自家目录，加上「按镜头花钱」的语义，属于 P0 领域约束。
- 没有通用库能做「按最终请求体读带日期的快照」，也没有通用库能做「用户自填价按目录行加参数档」。
- 哪天换：A2.2 删 `catalogPricingResolver` 之后，主人是唯一入口。那时如果供应商 SDK 提供同形的只读报价，就并进去、删掉自写。
- 复查日：2026-12-29。

自写登记 `model-settings-usage-receipts`（`electron/ai/onboarding/modelSettingsUsage.ts`）这次只收窄了类型：设置页单价只读快照那一半（`SnapshotPricePreview`），本机跑的「已知 0」不会进设置页。

- 为什么现在换不了：它按项目和 runId 配对 Nomi 的请求和成功终态，还要分清「缺积分回执」「真实的 0」「未知」三种情况。这是领域约束，没有现成库能做。
- 哪天换：本机回执仓库直接提供「按连接、按时间窗汇总积分」的读面时，删掉这个聚合器，迁进仓库。
- 复查日：同上，2026-12-29。

#### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 给 customCall、无映射、文本各加一条「选不中映射时另找目录行」的分支 | 3 个特例分支，ComfyUI 再一个 | 会：下一种走不到渲染的请求又会丢价 | 特例越堆越多，分支之间的优先级互相打架 | 否 |
| 换一种做法 | 主人拆成三步（本 PR）：① `priceModelOf` 只按 vendor + model 找目录行，用的就是执行时挑模型的 `selectExecutableModel`（`electron/catalog/types.ts:681`），本地供应商在这一步就答「已知 0」；② 选中映射就用补完默认值的那一份（与真发同源 `===`），选不中就用 `request.extras` 原样；③ 只有官方价目一支渲染报文。用户价只依赖 ① ②。没有成熟外部方案可接（见 §5），所以按「同一类不会再出现」选 | 一次结构改动：三个函数加一个 `VendorPriceLocal` 合同成员；`quoteFinalRequest` 签名不变 | 不会。用户价从类型上就够不到渲染结果；本地供应商只在主人判断一次 | 本地 0 和用户填的 0 要分开：令牌只认 `kind: "local"`，不认金额 0，有测试锁住 | **推荐** |
| 删掉 | 最小能删的单位：用户自填价这条支路 | 中转、Kie、ElevenLabs 这些没有官方价目的连接全部「估不出」，确认卡看不到数 | 不会，但能力被收掉了 | 创作者自己填的价白填；老用户的 `model.pricing` 失效 | 否 |

#### 7. 用户要权衡的核心

不用用户权衡。三步拆开以后，表外 5 处的令牌金额、单位、封印账本和令牌上的模型号都回到改前的值，包括按别名交的请求（`electron/spendQuoteSites.test.ts` 逐处锁住）。

和改前不同的地方都能用这三步解释，协调已同意：

- 默认那家没填价的图片（GPT Image 2）：令牌金额从 null 变成公开价 usd。确认卡不印金额，封印账本仍是「未知」。
- 批量条和 Agent 卡改读主人之后，这张图也有了数（公开价）。
- 本地 ComfyUI 混在一组里时，批量条从「处理量待确认」变成按其余镜头印数，没有「≥」，也不说「估不出」。全是 ComfyUI 的一组，仍然是「处理量待确认」。Agent 卡有 ComfyUI 镜头时照旧不印价格明细。

### 同一 PR 里后补的三刀（渲染层读价钩子、批量条单位记号，2026-12-15）

`src/workbench/generationCanvas/spend/useNodePricePreview.ts` 14 天第 3 个 fix，`send-cost-public-estimate` 第 8、9 个。这两刀不是三步主人的问题，是同一类：卡和批量条的逐镜价，原来在渲染层同步算，现在改成经 IPC 异步读主人，中间多了「新价还没回来」这一段。

- 第一刀 `5fbfecf754`：新价回来前整组价会先变空，逐镜明细一闪、展开的被收起。修法不另起规则，直接用发送键那条暂留规则（`PRICE_HOLD_MS`）。
- 第二刀：暂留的计时器写成了 `window.setTimeout`，可卡的钩子也在没有 window 的测试渲染器里跑（`useAgentPanelSpendCard.test.ts`），一跑就抛错。推送钩子 `test:related` 拦下了，改用 `globalThis` 上的计时器。
- 哪一步漏了：本机验证只跑了钩子自己的 DOM 测试，没跑调用这个钩子的卡测试。推送钩子按改动挑相关测试，正好补上，所以门岗没有缺口，不另加门岗。
- 不再沿这个方向补：钩子以后只能是「一组请求 → 主人的答案 + 发送键同一条暂留」，不加任何按调用方分的特例。
- 第三刀（独立验收第 2 轮，`send-cost-public-estimate` 第 10 个）：批量条合计的字和发送键同出 `priceTotalsText → sendCostPrinted`，可整句走一条 i18n 字符串，单位记号（积分的硬币）塞不进去，真窗里只剩一个裸数「≥0.31」。修法同样不另起规则：`priceTotalsText` 把各单位小计（`parts`）一并交出，批量条逐段用发送键那一格 `SendCostAmount` 画（`SendCostTotalsAmount`）。哪一步漏了：A2.1 的断言只比字（`amount` 和发送键逐字相等），没比单位记号；`BatchPlanOverlay.cost.test.tsx` 现在比到每一段的 `data-price-unit` 和硬币，改回裸数即红。

### 特征测试清单（动结构前先锁住）

- `electron/spendQuoteSites.test.ts`：表外 5 处（拆解转写 / 读图、浏览器提词、customCallDispatch、runtime 引擎 A）同输入下改前、改后的金额、单位、封印值；ComfyUI 已知 0，整组未知数为 0。
- `electron/ai/onboarding/userCatalogPrice.test.ts`：
  - 同源 `===`；
  - 三个面（发送键、Agent 卡、批量条）一致；
  - customCall 和无映射图片在三个面加令牌上都有数。
- `electron/parity/paramValueType.parity.test.ts`：全目录对拍接到价目主人。agnes `seconds`、gemini-nano-banana-3 两个反例就在这里。
- `electron/tasks/taskSpend.test.ts`：本地按主人的答案跳过令牌；用户填 0 仍要令牌。
- `electron/parity/spendUnknownPriceParity.test.ts`、`electron/ai/onboarding/pricePreviewMatchesSubmittedWire.test.ts`：预览和线上报文一致。

### 复查

- 2026-12-29 跑 `node scripts/fix-churn.mjs electron/ai/onboarding/vendorPricePreview.ts`。目标：这 14 天里，`electron/ai/onboarding/` 下由价目三步引起的 fix 不超过 1 个。
- 没达到就重开这份复盘，并升档：把 ① ② ③ 拆成三个文件，各自只露一个函数。
