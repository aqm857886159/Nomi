# 方向检查：APIMart 鉴权估价参数按供应商公开价目单源投影（2026-12-13）

**这一处的全图在哪**：表外（主链为 `src/workbench/generationCanvas/spend/useNodePricePreview.ts` / `electron/ai/onboarding/modelSettingsUsage.ts` → `electron/ai/onboarding/onboardingIpc.ts` → `electron/ai/onboarding/vendorPriceRequest.ts` → `electron/ai/onboarding/vendorPricePreview.ts`，由 `src/workbench/generationCanvas/spend/sendCostFormat.test.ts` 守卫唯一读取边界；自写登记 `send-cost-public-estimate` 位于 `docs/engineering/self-written.json`）。

> 触发说明：`node scripts/fix-churn.mjs electron/ai/onboarding/vendorPricePreview.ts` 命中（目录 `electron/ai/onboarding/` 近 14 天已有 5 个 fix，且自写登记 `send-cost-public-estimate` 近 30 天已有 5 个 fix）。

### 0. 一句话根因

`vendorPricePreview.ts` 在调用 `GET /v1/pricing/model` 时未经过 `/api/pricing/model` 公开规格投影，直接透传生成参数（`resolution` / `size` / `quality` / `duration`），导致仅属生成端而不参与计费的参数触发 HTTP 400。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `912cc8707`（2026-11-28）接入 `/v1/pricing/model` 鉴权估价 | `readAuthenticatedDiscountedPrice` 直接把 `query.resolution/size/quality/durationSec` 写入 URL，未对照模型公开价目表校验维度 | A：协议查询边界缺供应商规格投影 |
| `5689e39c5`（2026-11-29）约价链命名与重试判定收口 | 统一命名与缓存键但未修正参数投影，跨模型与大小写差异仍会落到同一无校验透传口 | B：沿原透传形状补外围而非收紧投影核 |
| `2c0ec32ea` / `872606869`（2026-12-06）同步目录与 `priceQueryFromRequest` | 新增模型或补全 `t2i/t2v` 生成参数（含 `resolution` / `size`）时，估价侧随之多传生成参数 | A：生成能力表扩张暴露估价端未裁参数 |
| `72fb4ab1e`（2026-12-12）补齐 R5.1 官方能力字段 | `vendorPriceRequest.ts` 新增不报价键归类，仍未约束 `vendorPricePreview.ts` 出站参数是否被计费端接受 | A：生成请求归类与计费接口规格两层脱节 |
| 本次实测（2026-12-13）`z-image-turbo` 查询 `/v1/pricing/model?...&resolution=1K` 报 HTTP 400 | `z-image-turbo` 仅有默认单价、无 `resolution_enabled`/`resolution_paid_prices`，传 `resolution=1K` 被供应商拒收 | A：协议查询边界缺供应商规格投影 |

### 2. 为什么这一类会一直出现

1. **生成请求体参数与计费维度不是同一张表**：生成端点（如 `z-image-turbo`、`wan2.7-image`）接收 `size`、`resolution` 控制出图尺寸，但计费层面它们是固定单价，并不按 `resolution` 分档；设置页单价巡检 `readModelUnitPrices` 也会对所有模型统一附带小写 `'1k'`/`'720p'`、`size: '1:1'`、`quality: 'medium'`、`durationSec: 1`。
2. **公开算价已读规格，鉴权估价却绕开了规格**：`publicPriceFor` 早已读取 `/api/pricing/model` 返回的 `resolution_enabled`、`resolution_paid_prices`、`size_quality_paid_prices` 来决定哪些字段参与算价；而 `readAuthenticatedDiscountedPrice` 被放在 `publicPrices` 之前执行，只能盲传原始 `query` 字段。

#### 三条体验铁律

| 铁律 | 类根因要回答的问题 | 最小证据 |
|---|---|---|
| ⑩ 说的=摆的 | 节点/设置页选择的模型与规格和发往供应商估价接口的参数是否一致？`z-image-turbo` 在 `1K`/`2K` 切换时计费规格同为默认单价，归一化后共享同一缓存键。 | `electron/ai/onboarding/vendorPricePreview.test.ts` 中 `z-image-turbo` `1K`/`2K` 单测 |
| ⑪ 能选到 | 画布可选的全部 APIMart 模型（`z-image-turbo`、`gpt-image-2`、`flux-3-video`、`grok-imagine-image-2.0`、`gpt-image-2.6-flare`、`Omni-Flash-Ext`）在估价侧是否都能正确投影或闭环？ | `electron/ai/onboarding/vendorPricePreview.test.ts#buildAuthenticatedPriceSearchParams` 覆盖 5 类价目规格 |
| ⑫ 点了=以为的 | 本次同时修复 `tests/ux/agent-spend-real-image.paid.mjs` 滞后于 `2026-11-15-spend-ask-split` 的指针定位器 `offerRows(card).locator(pointerOf(...))`。 | `tests/ux/agent-spend-real-image.paid.mjs:90` |

### 3. 不改结构的话，接下来会冒出什么（2–3 个可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 1. `wan2.7-image`、`wan2.7-image-pro`、`kling-v3`、`magi-2` 等平价模型在配置 APIMart Key 后查询 `/v1/pricing/model` 同样会收到 HTTP 400（Unsupported `resolution`）并回退失效 | 对上述任一模型调用 `readVendorPricePreview`（携带 `resolution: "1K"` 或 `"1080p"`）观察 `/v1/pricing/model` 请求串仍含 `resolution=` |
| 2. 设置页 `readModelUnitPrices` 对 `gpt-image-2` 传入小写 `resolution: '1k'`、`size: '1:1'`、`quality: 'medium'`、`durationSec: 1` 将持续把无关参数或非规范大小写发往 `/v1/pricing/model` | 跑 `readModelUnitPrices` 观察出站 `/v1/pricing/model` 参数包含 `duration=1&quality=medium&size=1%3A1` |

### 4. 靶子独立性检查

- 现行 `vendorPricePreview.test.ts` 原先把 `/v1/pricing/model` mock 为无条件接受 `resolution=720p` 且先于 `/api/pricing/model` 被调，靶子本身没有模拟服务端对无清晰度模型拒收 `resolution=1K` 的真实校验；本次按 [APIMart 官方文档](https://docs.apimart.ai/en/api-reference/account/request-logs) 与真实 `HTTP 400` 行为修正测试桩，并保留非鉴权/中转站隔离断言。

### 5. 这一整块归谁（P0）

这一整块：APIMart 发单前按当前节点/设置参数读取供应商公开单价与鉴权折后估价的查询投影与缓存边界（自写登记条目 **`send-cost-public-estimate`**）。
归谁：唯一主人为 `electron/ai/onboarding/vendorPricePreview.ts`（`readPublicPriceListing` / `buildAuthenticatedPriceSearchParams` / `publicPriceFor`）与 `electron/ai/onboarding/vendorPriceRequest.ts`（`priceQueryFromRequest`，已登记 `docs/engineering/self-written.json` 状态 `justified`）。为什么现在换不了现成方案、哪天换：该能力深度耦合 Nomi 内部 `buildProfileHttpRequest`、APIMart `/api/pricing/model` + `/v1/pricing/model` 私有返回结构、`safeStorage` 凭据与「算不出不印 0」门控，不存在可替换的第三方通用 SDK（通用 HTTP/校验层已复用 `fetchVendorWithBaseFallback` 与标准 `URLSearchParams`），复审日期为 `2026-12-20`。
我们哪里绕开了它：`electron/ai/onboarding/vendorPricePreview.ts` 原 `readAuthenticatedDiscountedPrice` 直接把 `VendorPriceQuery` 字段透传给 `/v1/pricing/model`，绕开了同文件内 `publicPrices`（`/api/pricing/model`）已经拿到的模型计费规格。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 接入现成方案（优先评估 P0） | 核对能否用开源定价库/官方 SDK 替代 `send-cost-public-estimate` | 无可用第三方库：APIMart `/api/pricing/model` 与 `/v1/pricing/model` 专有结构及 Nomi `VendorPriceQuery` 契约无现成 SDK，复审日 `2026-12-20` | 不适用（传输已复用 `fetchVendorWithBaseFallback`，URL 编码已用 `URLSearchParams`） | 无法表达 Nomi 门控语义 | 仅保留现有基础设施复用 |
| 沿原方向修 | 在代码里手写「不传 `resolution` 的模型黑名单」（如仅针对 `z-image-turbo`） | 改动小，但立即与线上新增模型脱节 | 会。`wan2.7-image`、新上架模型或新的维度差异会继续 400 | 列表持续过期 | 否 |
| 换一种做法 | 在 `readPublicPriceListing` 先读取（并复用 5 分钟缓存的）`/api/pricing/model` 规格 `detail`，经单一纯函数 `buildAuthenticatedPriceSearchParams(query, detail)` 按模型实际计费维度裁剪参数并对齐规范大小写，无对应维度时结构上省略、缺失规格闭环返回 `null` | `electron/ai/onboarding/vendorPricePreview.ts` 调整约 80 行 + 更新并扩充 `vendorPricePreview.test.ts` | 同一类从源头收敛：所有当前及后续 APIMart 模型均由供应商自身 `/api/pricing/model` 规格驱动查询参数 | 低（`/api/pricing/model` 已有 5 分钟单飞缓存且失败时共用） | **是** |
| 删掉 | 最小可删单位：删掉 `readAuthenticatedDiscountedPrice` 中无条件透传 `query.resolution/size/quality/duration` 的手写拼接段（`vendorPricePreview.ts` 原 L184-187），由 `buildAuthenticatedPriceSearchParams` 唯一替代；保留「算不出不猜」的创作者语义，无老用户数据迁移 | 仅删 4 行旧拼接 | 若仅删参数不按 `detail` 投影，分档模型将退化为仅查 `default` 价从而算错高档清晰度 | 单独只删会算错分档价 | **是（并入「换一种做法」同提交替换）** |

### 7. 用户要权衡的核心

直接以供应商 `/api/pricing/model` 公开规格为唯一输入真源在 `buildAuthenticatedPriceSearchParams` 里源头裁剪并归一化 `/v1/pricing/model` 参数（彻底消掉 `z-image-turbo` 类 HTTP 400 且无需维护模型名单），还是在代码里零散豁免单个模型？

## 特征测试清单（动结构前先锁住）

已钉住：
- `electron/ai/onboarding/vendorPricePreview.test.ts`：锁 `z-image-turbo` 省略 `resolution`/`size`（先复现 400 回退红灯后转绿）、`gpt-image-2` 规范化 `1k -> 1K` 并省略无关参数、`doubao-seedance-2.5` 规范化 `720p -> 720P`、5 类价目投影与缺失规格闭环返回 `null`。
- `electron/ai/onboarding/vendorPriceRequest.test.ts` & `vendorPriceKeyCensus.test.ts` & `pricePreviewMatchesSubmittedWire.test.ts`：锁请求投影与全量目录键普查。
- `src/workbench/generationCanvas/spend/sendCostFormat.test.ts`：锁约价链单源读取、单源格式化及零账户词根泄漏边界。

未钉住（原因）：
- `tests/ux/agent-spend-real-image.paid.mjs` 为真实付费走查脚本（由协调会话执行，不在子工作树运行；已完成语法校验与全局定位器检索对齐）。
