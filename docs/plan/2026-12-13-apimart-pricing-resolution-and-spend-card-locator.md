# 设计卡：APIMart 鉴权估价按价目维度投影参数 & 付费卡真花钱走查同步拆卡定位器

> 类别：[花钱]（纯 bug 修复，不改用户可见界面、布局或文案）。

## ★0 先查别人

- 出处 1：[APIMart Request Logs and Account Pricing 官方文档](https://docs.apimart.ai/en/api-reference/account/request-logs) · `GET /v1/pricing/model` 按 `model` 校验所传 `resolution` / `size` / `quality` / `duration` / `n`，对无对应维度的模型传 `resolution` 会直接返回 HTTP 400 `invalid_request` · 确认必须在出站前先按模型公开规格裁掉非计费参数、对齐键名大小写。
- 出处 2：[APIMart 公开单模型规格接口（z-image-turbo）](https://api.apimart.ai/api/pricing/model?model=z-image-turbo) & `electron/ai/onboarding/vendorPricePreview.ts:81`（`publicPriceFor`） · 公开算价路径早已用 `detail.data` 的 `resolution_enabled` / `resolution_paid_prices` / `size_quality_paid_prices` 决定哪些参数参与计费 · 决定鉴权估价也统一从 `detail.data` 投影查询参数，不做模型名硬编码名单。
- 出处 3：`tests/ux/_spendCardWalk.mjs:42`（`offerRows`）& [付费确认拆开设计卡](docs/plan/2026-11-15-spend-ask-split.md) · 拆卡后确认条 `card` 不再包含 `[data-node-pointer-id]`，镜头行在对话流容器 `offerRows(card)` 中 · 确认把 `tests/ux/agent-spend-real-image.paid.mjs:90` 同步为 `offerRows(card).locator(pointerOf(...))`。
- 出口：不涉及：本修复不新增、扩大或挪动任何会挡住用户的保护，仅在 `electron/ai/onboarding/vendorPricePreview.ts:160` 按公开价目维度裁掉非法 `resolution` 参数并同步走查指针定位器。

## ★1 用户怎么用

当已配置 APIMart API Key 的创作者在画布选用 `z-image-turbo`、`wan2.7-image` 等生成端带 `resolution` 但不按清晰度分档的模型，或设置页用小写清晰度读单价时，估价读取不再向 `/v1/pricing/model` 发送非法参数触发 HTTP 400，从而能正常拿到当前凭据折后估价；真花钱走查 `agent-spend-real-image.paid.mjs` 在拆卡后的对话行组正确核对草稿节点指针。

1. 渲染层通过 `useNodePricePreview`（或设置页通过 `readModelUnitPrices`）发起 `VendorPriceQuery`。
2. `readPublicPriceListing` 先读并复用 5 分钟单飞缓存的 `/api/pricing/model` 公开规格 `detail`。
3. `buildAuthenticatedPriceSearchParams` 仅把 `detail.data` 中声明的计费维度及规范键写入 `/v1/pricing/model` 查询串，省略仅用于生成端的参数（如 `z-image-turbo` 的 `resolution` / `size`）。
4. 命中 `authenticatedPriceCache`（相同规格与不同 `1K`/`2K` 切换共享同一归一化键），返回预览；瞬断仍回退公开规格。
5. `agent-spend-real-image.paid.mjs` 使用 `offerRows(card).locator(pointerOf(drafted[0].id))` 核对草稿节点后点击确认生成。

量具：`pnpm vitest run electron/ai/onboarding/vendorPricePreview.test.ts electron/ai/onboarding/vendorPriceRequest.test.ts electron/ai/onboarding/vendorPriceKeyCensus.test.ts electron/ai/onboarding/pricePreviewMatchesSubmittedWire.test.ts electron/ai/onboarding/t6aModelUsage.test.ts src/workbench/generationCanvas/spend/sendCostFormat.test.ts`。

不做什么：不改公开价目计算 `publicPriceFor`、不改任何用户可见界面与文案、不在仓内硬编码模型白名单、不在子工作区执行真实花钱脚本 `*.paid.mjs`。
已知坑：`src/workbench/generationCanvas/spend/sendCostFormat.test.ts` 禁止约价链源码出现特定账户/余额词根，注释与标识符需严格遵守。

### ★1b 连带界面

不涉及：纯后端参数投影与走查定位器修复，不改画布发送键、付费确认条、设置页或 Agent 工具回执的任何 UI 元素与文案。

### ★1c 老用户

不适用：无持久化数据格式或老用户配置改动；内存单飞缓存随新查询自然切换。

## ★2 谁说了算

- 唯一 owner：`electron/ai/onboarding/vendorPricePreview.ts`（`readPublicPriceListing` / `buildAuthenticatedPriceSearchParams`）；允许的调用方仅 `electron/ai/onboarding/onboardingIpc.ts`（由 `sendCostFormat.test.ts` 守卫）。
- 走查指针定位唯一 helper：`tests/ux/_spendCardWalk.mjs#offerRows`。
- 门表：`node scripts/door-map.mjs electron/ai/onboarding/vendorPricePreview.ts`（read 3 扇 + write 3 扇，均收口在 `onboardingIpc.ts` 与 `vendorPricePreview.ts`）。
- 到点与结束：每次 HTTP 请求带 `AbortSignal.timeout(8000)`，5 分钟内存缓存仅缓存非 `null` 结果，失败不留毒缓存。

## ★3 源头无错与单源演进

- 源头无错（`shared-core`）：通过单一纯函数 `buildAuthenticatedPriceSearchParams(query, detail)`，把 APIMart `/api/pricing/model` 公开规格直接作为构造 `/v1/pricing/model` 查询参数的唯一输入真源。凡价目未声明的维度（如 `z-image-turbo` 的 `resolution`/`size`，图片模型的 `duration`）在结构上无法进入 `URLSearchParams`；缺失规格或档位不存在时闭环返回 `null`。
- 路线对比：硬编码「无 resolution 模型清单」会随上游新增模型立即漂移；仅在收到 HTTP 400 后剥离参数重试会白白浪费首次请求与限流额度；先读已缓存的公开规格并单源投影一劳永逸解决全品类。

## ★4 全状态

- 加载 / 空 / 失败 / 过期 / 能力不可用：公开规格缺失或远端返回非 200 时均安全返回 `null`（不缓存错误），渲染层显示「价格未知」且不阻断生成；未改 UI 文案（`check:i18n` 不受影响）。

## 5 中途表

只读 GET 预览，无扣费与持久状态写入；断网 / 关窗 / 连点由 `createSingleFlightCache` 合并并发、失败不污染缓存。

## 6 外部数据与失败

- [APIMart Request Logs and Account Pricing](https://docs.apimart.ai/en/api-reference/account/request-logs)：传不支持的 `resolution` 返回 HTTP 400。修复后按 `/api/pricing/model` 声明的键与大小写投影，若上游仍返回非 2xx 则取消响应体并平滑回退 `publicPriceFor`。

## ★7 性能

不适用：纯 bug 修复（复用既有 5 分钟 `createSingleFlightCache`，且统一归一化键后同价模型如 `z-image-turbo` 切换 `1K`/`2K` 反而减少重复 `/v1/pricing/model` 请求）。

## 8 真实条件

- 已在 `tests/ux/agent-spend-real-image.paid.mjs` 中对齐 `offerRows(card).locator(pointerOf(...))`；真凭据付费运行 `*.paid.mjs` 交由协调会话按规则执行，其余门岗与单测在本工作树全部实跑通过。

## 拍板图清单

不适用：纯 bug 修复，未改任何用户可见界面或布局。

## ★9 验收与回滚

1. `z-image-turbo` 携带 `resolution: "1K"`、`size: "1:1"` 询价时，`/v1/pricing/model` 仅收到 `?model=z-image-turbo&n=1` 并成功返回折后估价，切换 `2K`/`16:9` 命中同一缓存键；反例：若取消 `buildAuthenticatedPriceSearchParams` 裁剪，mock 对带 `resolution` 的请求回 400，测试立即变红。
2. 分档模型（`gpt-image-2` 传入 `"1k"`+冗余 `size/quality/duration`、`doubao-seedance-2.5` 传入 `"720p"`、`flux-3-video` 传入 `"hd"`、`grok-imagine-image-2.0`、`gpt-image-2.6-flare`、`Omni-Flash-Ext`）均输出与价目键一致的规范参数，未列入价目的档位（如 `gemini-3-pro-image-preview` 的 `"1K"`）闭环返回 `null`。
3. `tests/ux/agent-spend-real-image.paid.mjs` 使用 `offerRows(card).locator(pointerOf(drafted[0].id))`，全仓 `git grep -n "pointerOf" -- tests/ src/` 无残留 `card.locator(pointerOf(...))`。
4. 回滚：`git revert` 本次提交即可恢复原状，无数据结构或迁移依赖。

### 功能分类
- [x] 花钱
