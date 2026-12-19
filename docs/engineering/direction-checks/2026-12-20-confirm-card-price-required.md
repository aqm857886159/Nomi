# 方向检查：「开始生成」确认卡上的预估（问价单必填，费用块唯一）

**这一处的全图在哪**：表外（`docs/engineering/seams.json` 里没有价格这一处）。花钱前印价共有四个出口：发送键、批量条、确认卡、Agent 卡。价目主人、问价入口和印法都只有一份，见 `docs/engineering/direction-checks/2026-12-15-price-single-owner.md`。

触发：`node scripts/fix-churn.mjs` 命中了以下几处：
- 目录 `src/workbench/generationCanvas/spend/` 14 天内已有 8 个 fix，这是第 9 个。
- `BatchPlanOverlay.tsx` 是第 5 个。
- `storyboardRowActions.ts` 是第 4 个。
- 概念「分镜批量生成的确认缝」是第 12 个。
- 自写登记 `send-cost-public-estimate` 30 天内是第 15 个。

### 0. 一句话根因
每个出口都由入口自己决定印不印价。确认卡这个出口没有义务问价，旧决定（09-26「卡上不印金额」）在 11-15 就已推翻，代码里却还留着。0.26 体检这才发现：卡弹出来了，价却没有。

### 1. 归类表：近 14 天这一块的 fix
| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 0c958f8ef 统一节点模型身份，校验预览与线上一致 | 预览价认的模型和真请求不是同一个 | 显示价不是按最终请求体算的（已由价目主人收口） |
| 69db86e97 出高清钮按真请求体问价 | 钮按样片参数问价 | 同上 |
| 5fbfecf75 / e6e82775a 卡逐镜价、批量条与发送键共用同一条暂留规则 | 各出口各自暂留 | 出口各自实现同一件事 |
| e068b2f7d 批量条合计带单位记号 | 批量条自己拼字，和发送键不是同一格 | 出口各自实现同一件事 |
| 044adb864 / e0e771758 / 0735bd5ff 批量条在窄舞台里的位置与折行 | 布局 | 与价无关（同文件计数） |
| 4ca736077 补齐主力图片与样片模型发送前约价 | 价目缺行 | 价目数据 |
| 本次 | 确认卡不问价；逐项分支用 `message: ''` 把整句盖掉（`batchPlanPreview.ts:166`，origin/main） | 出口没有义务问价 |
| 本次（顺带查出） | 问价入口按 kind 字面只认 `image / video / audio`（`useNodePricePreview.ts:31`，origin/main），角色卡、场景卡、首帧卡也出图却永远「价未知」 | 种类判定没读节点登记表（`getGenerationNodeExecutionKind`），自己另写了一份 |

### 2. 为什么这一类会一直出现
「印不印价、问哪一份价」原先由每个弹卡入口自己决定。`confirmGenerationSpend` 的参数里根本没有价这一项，所以新入口最自然的写法就是不带价。批量条和确认卡又各自拼合计的字，每修一处，另一处就落后一步。

对应铁律 ⑫「点了=以为的」：点「生成」之前看到的那一批，应该就是随后真发的那一批，价也该按那一批来算。

### 3. 不改结构的话，接下来会冒出什么
| 预测 | 怎么验证 |
|---|---|
| 再加一个弹卡入口（比如新的批量入口），卡上又没有价 | `spendInitiatorRequired.test.ts` 里有「缺 price」的 `@ts-expect-error`。谁把 `price` 改回可选，`check:test-types` 就报 TS2578 变红 |
| 批量条和确认卡的合计写法分叉（比如一处写「≥」，另一处不写） | 两处都只渲染 `PriceTotalsEstimate`。`itemizedConfirmPrice.test.tsx` 的期望值用 `priceTotalsText` 现算，不写字面量 |
| 勾选变了，合计没跟着变，或者把没勾的也算了进去 | `itemizedConfirmPrice.test.tsx`：勾掉一项合计变小、勾上默认没勾的一项合计变大、全勾掉不能确认（勾回一项又能点）、确认后真发的就是勾着的那几项 |

### 4. 靶子独立性检查
- 期望值由批量条和发送键用的同一套函数（`sumPricesByUnit` + `priceTotalsText`）当场算出，不是本线手写的数字。
- 反例在旧代码上 5/5 红，原因是卡上费用格为空，或「生成」键没有置灰。
- 没有「修对了反而掉分」的先例。

### 5. 这一整块归谁（P0）
这一整块：花钱前告诉创作者这一批大约多少钱（问哪几份请求 → 价目主人报价 → 按勾选合计 → 同一种印法）
归谁：价目主人 `electron/ai/onboarding/vendorPricePreview.ts:271`（`quoteFinalRequest`）；问价入口 `src/workbench/generationCanvas/spend/useNodePricePreview.ts:30`（`priceRequest`，本次加 `priceCandidateOf`，出高清走同文件 `sampleFinalPriceRequest`）；印法 `src/workbench/generationCanvas/spend/sendCostFormat.ts:176`（`priceTotalsText`）
我们哪里绕开了它：确认卡不问价，`src/workbench/generationCanvas/spend/spendConfirm.ts:245`（origin/main 的注释「卡上不印金额」）；逐项分支盖掉整句，`src/workbench/generationCanvas/components/batchPlanPreview.ts:166`（origin/main）；批量条自己拼合计的字，`src/workbench/generationCanvas/components/BatchPlanOverlay.tsx:81`（origin/main）。本次三处一起收口：`price` 改为必填，印法统一走 `PriceTotalsEstimate`。

自写登记 `send-cost-public-estimate`：现在换不了现成方案。价目是 APIMart 自家的带日期快照，加上「按镜头花钱」的语义（P0 领域约束），没有通用库能做「按最终请求体读快照、按勾选合计」。这一刀没有新增问价或印价路径，只是让第四个出口接上同一个主人。复查日沿用 2026-12-29：届时这一登记仍有 ≥2 个 fix，就重评登记。

### 6. 三条路对比表 + 推荐
| 选项 | 做什么 | 代价 | 同一类还会不会出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 只在逐项分支把整句留下 | 最小 | 会。普通卡今天同样没有金额，下一个入口照样漏 | 低 | |
| 换一种做法 | `price` 作为弹卡入口的必填参数；卡上只放一个共用费用块，问一次价、按勾选过滤后求和 | 6 个调用方各写一行问价单；分镜草稿要先在内存里接成图 | 不会。漏写 `price` 编译不过；印法只有一处 | 草稿图和落地后的图要一致：同一份 args 的边，按 clientId 换算 | 推荐 |
| 删掉 | 删掉确认卡上的价，只留批量条 | 无 | 不适用 | 违背 11-15「花钱前看得到预估」，创作者在卡上勾选时看不到价 | |

### 7. 用户要权衡的核心
卡上印的是**此刻输入**下的预估。同一批里上游还没出图时，下游发出去的价可能变成下限，或者「价未知」。这个缺口批量条和发送键今天同样有，另开一条线处理（让问价把「待产出的参考」记成占位）。

## 特征测试清单
- `src/workbench/generationCanvas/spend/itemizedConfirmPrice.test.tsx`：逐项卡、非逐项卡、未知项、全不勾再勾回、勾掉后真发的只有勾着的、勾着的行没有问价单，共 9 条；最早写下的 5 条在旧代码上红。
- `src/workbench/creation/storyboard/exec/storyboardBatchScope.test.ts`：分镜批量卡的每一行都带问价单；选了默认模型时每一行（含角色卡、场景卡）都问得出那家那个模型的价——旧的种类判定下参考卡那两行是空单，本条在旧代码上红。
- `src/workbench/generationCanvas/components/BatchPlanOverlay.cost.test.tsx`：合计的前缀按字面钉住（有一项价未知时第一段只带「≥」，其余段各一个「≈」），期望值由同一函数算时比不出叠字。
- `src/workbench/generationCanvas/spend/spendInitiatorRequired.test.ts`：缺 `price` 编译不过。
- `src/workbench/generationCanvas/spend/spendQuoteCard.test.ts`：`confirmGenerationSpend` 把问价单原样交给卡，自己不问价。
