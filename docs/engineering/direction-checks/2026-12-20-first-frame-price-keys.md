# 方向检查：带首帧 / 尾帧的视频请求估不出价（2026-12-20）

**这一处的全图在哪**：表外。接续 [12 月 19 日发送前公开价](2026-12-19-price-snapshot-gaps.md)。画布节点 → `useNodePricePreview` 按真实请求渲染 → `quoteFinalRequest` → `priceQueryFromFinalRequest` 逐键归类 → 入仓快照。触发项为 `electron/ai/onboarding/vendorPriceRequest.ts` 14 天内重复修复与自写登记 `send-cost-public-estimate`。

### 0. 一句话根因

12-15 起带参考图的请求也去问价目，但约价普查（`vendorPriceKeyCensus.test.ts`）只扫文生图、文生视频和图层分离的模板键，没跟着扩到图生视频。图生视频模板里的 `first_frame_image`、`last_frame_image`、`image_with_roles` 等键没人归类，`quotable()` 判不过，整条请求落到 `not-listed`，发送键显示「估不出」。可灵 4.0 带首帧就是这样，用户看得到。

### 1. 归类表

| 现象 | 直接原因 | 类 |
|---|---|---|
| 可灵 4.0 首帧 / 首尾帧估不出 | `first_frame_image`、`last_frame_image` 没登记；计费表写明图生按输出秒数、标准档 | 计费键证据缺失 |
| 新接的可灵 4.5 Preview、Seedance 2.6 带帧会同样估不出 | 同上，新型号的帧键 | 计费键证据缺失 |
| Seedance 2.5 / 2.0、Wan、HappyWan、Vidu 等首帧请求估不出 | 同上，图生视频模板键整类没人普查 | 普查漏了这个形状 |

### 2. 为什么这一类会一直出现

报价范围在 12-15 放宽到带参考图的请求，普查的范围没跟着放宽。门岗只查「文生」形状，所以图生的新键一直悄悄落成「估不出」，CI 不红。每接一个新的图生视频型号，这个坑都会再来一次。

### 3. 不改结构的预测

| 预测 | 量具 |
|---|---|
| 新接一个发 `first_frame_image` 的型号，图生请求照旧「估不出」，CI 不红 | 图生视频普查（随 Mac2「一律估价」内核 PR 零缺口上线，见 §6）：任何图生映射带进没人归类的键当场红 |
| 图参考键一直逐个型号登记，新型号接着漏 | 同一 PR：首帧、尾帧、`image_with_roles` 改由约价内核按价目行已有的 `hasInputTier`、`imageRefKeepsTier` 判断，不再逐型号登记 |
| 可灵 4.0 带帧仍报「估不出」 | `vendorPriceRequest.test.ts` 的 kling-v4 首帧 / 首尾帧反例（旧代码上已红，见 PR） |

### 4. 靶子独立性检查

金额来自 APIMart 价目接口与计费说明：可灵 4.0 `Text-to-video, image-to-video … | Output seconds`、`Other modes use the standard generation rate`（https://docs.apimart.ai/en/api-reference/videos/kling-v4/generation.md#billing）；可灵 4.5 Preview 模型页「文生与图生同价」（https://apimart.ai/zh/model/kling-v4-5-preview）；Seedance 2.6 计费只按清晰度、秒数与是否带参考视频（https://docs.apimart.ai/en/api-reference/videos/seedance-2-6/generation.md#billing）。反例先在旧代码上跑红（收到 `kind: 'unknown'`），再改代码转绿。正例：开了提交前审核、开了联网搜索、带参考视频的请求仍是未知，证明没有一刀切放行。

### 5. 这一整块归谁（P0）

这一整块：按最终请求体逐键判断「改不改价」，给创作者与令牌闸同一个价或带原因的未知
归谁：electron/ai/onboarding/vendorPriceRequest.ts:40（PRICE_IGNORED_KEYS_BY_WIRE_MODEL）与 :99（classifyPriceKey）、:288（priceQueryFromFinalRequest）、electron/ai/onboarding/vendorPricePreview.ts:121（priceFromSnapshot）、electron/catalog/priceSnapshotNormalize.ts:20（VERIFIED_PER_SECOND）
我们哪里绕开了它：没有绕开主人，漏的是门岗。electron/ai/onboarding/vendorPriceKeyCensus.test.ts 只普查 text_to_image / text_to_video（加图层分离），12-15 报价放宽到图生视频时没同步，图生模板键从来没人归类。

自写登记 `send-cost-public-estimate` 继续保留，理由同 12-19：现成的金额库（如 Dinero.js）只做已知金额的加减，判断不了供应商请求体里哪个键改价、参考图该按下限还是未知。本次不加新分支：可灵两型号与 Seedance 2.6 都是在按线上型号的登记表里加行（每行带计费出处），联网搜索走价目行已有的 `unquotableFlags` 字段。2026-12-29 复查时重跑 `node scripts/fix-churn.mjs electron/ai/onboarding/vendorPriceRequest.ts`，目标：图生视频普查在 main 上零缺口全绿、本类新增修补为零，未达则重开升档。

### 6. 三条路对比与推荐

| 路径 | 做法 | 代价与复发风险 | 推荐 |
|---|---|---|---|
| 沿原方向修 | 只给可灵 4.0 登记两个键 | 下一个图生型号照样漏，CI 不红 | 否 |
| 换一种做法 | 图参考键（首帧、尾帧、`image_with_roles`）改由约价内核按价目行的 `hasInputTier` / `imageRefKeepsTier` 统一判断，其余键按各家计费说明登记，普查扩到图生视频、零缺口上线；本线先清掉可灵 4.0 / 4.5 与 Seedance 2.6 | 要动约价内核，正是 Mac2「一律估价」在改的那一处：30 行图参考键交它在同一个 PR 里做；15 行非图键（`generation_type`、`omni_reference_task_type`、`audio_setting`）由协调另派线读计费说明，交 Mac2 一起落 | **推荐** |
| 留基线 | 普查扩到图生视频，现有 45 行缺口写成只减不增的基线 | 用户 12-20 定的原则：发现的问题当下处理，不做存量冻住；基线等于把已知的「估不出」继续留给创作者 | 否 |
| 删掉 | 图生请求一律不报价 | 创作者带首帧就看不到价，和 12-15 放宽报价的决定相反 | 否 |

### 7. 用户要权衡的核心

带首帧的视频请求，凡是计费文档写明「不改价」的，发送键就出约数；文档没写清的仍说「估不出」，不猜。新型号漏登记：文生图、文生视频今天就在 CI 先红；图生视频要等 Mac2 内核 PR 把普查零缺口扩上以后才在 CI 先红，那之前和今天的 main 一样不拦。
