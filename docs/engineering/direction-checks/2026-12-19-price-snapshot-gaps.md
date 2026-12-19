# 方向检查：发送前图片与样片的公开价（2026-12-19）

**这一处的全图在哪**：表外。接续 [12 月 15 日价格单一主人](2026-12-15-price-single-owner.md)。画布 → 预览 IPC、花钱令牌 → 最终请求报价 → 选映射、渲染报文、按键询价 → 入仓快照。触发项为 `electron/ai/onboarding/` 14 天内重复修复与自写登记 `send-cost-public-estimate`。

### 0. 一句话根因

创作者要在发送前知道本次生成要花多少，令牌闸要拿到同一个数或同一个未知原因。共用报价函数仍依赖调用方先改写样片，快照和请求键分类也缺少已核实的计费事实。

### 1. 归类表

| 现象 | 直接原因 | 类 |
|---|---|---|
| Seedream 5.0 Pro 默认文生图价未知 | 线上型号未登记输出格式与价格无关 | 计费键证据缺失 |
| GPT Image 2 带图价未知或下限偏高 | 缺输入图费率。省略 size 时输出跟随输入图，所选清晰度无法保证计费档 | 快照缺少独立的尺寸与费率规则 |
| 同一份样片在不同入口报价不同 | 仅画布把 draft 投影为父型号 480p，逐镜授权直接按执行行查价 | 计费行与参数由各入口分别选择 |
| 样片转正片 | 结算取决于生成后的 token 用量 | 合理未知，保留 token 原因 |

### 2. 为什么这一类会一直出现

铁律 ⑩ 说的=摆的。上次统一了查价函数，入口仍能决定传原请求还是计费投影。验收只看画布改写过的请求，漏掉主进程直接报价。仅普查键名也无法区分不同型号的同名键或参考图费率。按原请求跨入口比金额、档位和未知原因，保留未核型号的反例。

### 3. 不改结构的预测

| 预测 | 量具 |
|---|---|
| 原样片从令牌入口仍得不到画布的 480p 价 | `pricePreviewMatchesSubmittedWire.test.ts` 对照原请求、父型号和令牌行 |
| 仅手改快照，下次刷新 GPT 编辑又报 input-media | `priceSnapshotNormalize.test.ts` 同测缺项、显式费率和未核型号 |
| 省略 size 的 4K 改图误报高档下限，逐镜授权漏掉父行自填价 | `vendorPricePreview.test.ts` 对照实际报文中的 size，`liveGenerationRuntime.test.ts` 对照父行 480p、样片自填价与出高清 |
| 信封记 5，规划预览和确认仍报未知 | `spendUnknownPriceParity.test.ts` 和 `mcpGenerationTools.test.ts` 对照父行基价 2 加 480p 规格价 3、单镜与多镜回执、信封和出高清 |
| V-2067 B4 仅真目录强制逐镜查价，新目录仍可漏传，三处各自退回模型行 | 在 `GenerationCallCatalog` 和两处投影入参上要求逐镜查价，删除退路。`generationDomain.test.ts` 守住缺函数编译失败，`mcpGenerationTools.test.ts` 验证静态目录有价和缺行两种结果 |
| 放宽整类输出格式或审核键，会给未核请求报数 | `vendorPriceRequest.test.ts` 对照 5.0 Pro、5.5 和开启审核 |

### 4. 靶子独立性检查

金额和边界来自任务书及 APIMart 的 [Seedream](https://docs.apimart.ai/en/api-reference/images/seedream-5-0-pro/generation.md)、[GPT Image 2](https://docs.apimart.ai/en/api-reference/images/gpt-image-2/generation.md)、[样片结算](https://docs.apimart.ai/en/api-reference/videos/seedance-2-5/generation.md#draft-mode-billing) 与分型号公开价。原反例把已核过的 5.0 Pro 当未核型号，修对会变红。保留规则，换真实 5.5。要求 2K 文生图估价 0.072 USD、样片有价、正片未知。GPT Image 2 改图省略或留空 size 时三档下限均为 0.0085 USD，显式传入 size（含 auto）时按档报 0.0085 / 0.015 / 0.022 USD。

### 5. 这一整块归谁（P0）

这一整块：按最终请求体（含样片改写、参考图与键分类）向创作者与令牌闸输出单一价格或带原因的 unknown
归谁：electron/ai/onboarding/vendorPricePreview.ts:224（resolveEffectiveCatalogPricing）与 :271（quoteFinalRequest）、electron/ai/onboarding/vendorPriceRequest.ts:88（classifyPriceKey）、:160（selectPriceRequest）及 :276（priceQueryFromFinalRequest）、electron/catalog/priceSnapshotNormalize.ts:61（normalizeApimartModel）、electron/catalog/priceSnapshotShape.ts:116（validRow）、electron/shared/videoCapabilities/sampleMode.ts:84（sampleBillingRequest）
我们哪里绕开了它：渲染层 src/workbench/generationCanvas/spend/useNodePricePreview.ts 原第 45–48 行独自准备并调用 sampleBillingRequest（已删除），主进程 electron/spendQuote.ts:21 与 electron/ai/onboarding/onboardingIpc.ts:88 绕开它直调 quoteFinalRequest。只改顶层清晰度时，模板仍会用 archetypeInput 中的旧值。seedream-5-0-pro 缺计费无关键登记，gpt-image-2 缺输入图计费规则。

复审还发现 `electron/capabilityCore/liveGenerationRuntime.ts:100` 直接用执行行查价。改为将合同和调用入口的目录交给 `resolveCatalogShotPrice`，与预览共用计费行、参数和自填价算式。授权只记目录价，公开快照估价不进账本。重新生成状态机保持原样。

二轮复审删除了只剩测试调用的 `createCatalogShotPriceResolver`，两闸对照改走真实运行时。规划入口原先只传模型行，漏传了同版目录的 `resolveShotPrice`。现在单镜报价 `priceForCandidate`、规划预览 `projectGenerationOperationPreview` 和多镜确认 `buildMultiShotGateProjectionFor` 都用它与授权对齐。出高清仍报未知，Agent 付款卡字段不变。

自写登记 `send-cost-public-estimate` 继续保留。[Dinero.js 的 add](https://www.dinerojs.com/docs/api/mutations/add) 处理已知金额相加，无法从供应商 HTTP 请求体选出样片计费型号、解释参考图费率和未核键，也无法判定报价是下限还是 token 未知。2026-12-29 复查请求构造器能否直接产出同形计费投影，可替代时删掉对应自写适配。届时重跑上表用例与 `node scripts/fix-churn.mjs electron/ai/onboarding/vendorPriceRequest.ts`，目标是同一请求跨入口零差异、刷新后零回退、本类新增修补为零，未达则重开升档。

### 6. 三条路对比与推荐

| 路径 | 做法 | 代价与复发风险 | 推荐 |
|---|---|---|---|
| 沿原方向修 | IPC 和令牌各加一次改写，手改快照 | 新入口会漏，刷新会丢 | 否 |
| 换一种做法 | 在 selectPriceRequest 选映射前统一投影，删除画布改写。按线上型号登记无关键，按公开价归一化已核费率 | 需要维护供应商证据，显式新费率优先。调用方无需知道样片计费细节 | **推荐** |
| 删掉 | 单独撤掉样片发送前约价，旧项目仍可发样片 | 创作者少了试拍预算依据，令牌也失去可知的价格 | 否 |

### 7. 用户要权衡的核心

能核实的请求在发送前给出可比较的价格，审核附加费和正片实际用量未知时说明原因。令牌仍认样片的执行型号。用户单独给样片填价时优先用它，否则按父行 480p 的自填价或公开价估算。沿用原项目请求和授权流程，无需迁移。

## 特征测试清单

保留 `src/workbench/generationCanvas/model/sampleFacts.test.ts` 的正片边界和 `electron/ai/onboarding/vendorPriceRequest.test.ts` 的跨型号反例。补齐上表用例，另用 `electron/capabilityCore/generationCallCatalogVersion.test.ts` 验证调用中途改价或删模型不影响入口目录。
