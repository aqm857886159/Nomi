# Direction Check: Model facts alignment — Suno v6.1, Veo 3.1 Lite, Kling 3.0 default, and price snapshot (2026-12-25)

## §0 一句话根因
供应商模型版本退场、变体×模式限制、默认值变更与公开价目刷新持续发生，而变体过去只支持 `paramOverrides` 不支持 `allowedModeIds` 门控，导致 Veo 3.1 Lite 等限制只能留在注释里，同时已停用的 Suno V5.5 种子仍滞留在目录中。

## §5 这一整块归谁（P0）
这一整块：媒体模型档案（变体可用模式与跨字段参数约束）、内置音频目录声明，以及发送前公开约价估算与价目快照归一（`send-cost-public-estimate`）。
归谁：变体与方式收窄归唯一入口 `electron/shared/modelArchetypes/entry.ts:177` 与 `electron/shared/videoCapabilities/types.ts:152`（`allowedModeIds`）；跨字段约束归 `electron/shared/videoCapabilities/crossFieldConstraints.ts:1`；约价快照归一与查询归 `electron/catalog/priceSnapshotNormalize.ts:1` 与 `electron/ai/onboarding/vendorPriceRequest.ts:1`（`send-cost-public-estimate`，领域约束：需把 APIMart / Metaso 等多家混杂的 `resolution_paid_prices`、`billing_tiers`、`size_quality_paid_prices` 与本地节点参数绑定，无通用第三方定价 SDK 可替代；来源见 [APIMart Music Generation](https://docs.apimart.ai/en/api-reference/audios/music/generation.md)、[APIMart Music Sounds](https://docs.apimart.ai/en/api-reference/audios/music/sounds.md)、[Kie Suno Music](https://docs.kie.ai/suno-api/generate-music.md)、[APIMart Veo 3.1 Docs](https://docs.apimart.ai/en/api-reference/videos/veo3/generation.md)、[APIMart Veo 3.1 Model Page](https://apimart.ai/model/veo-3-1)、[APIMart Kling v3](https://docs.apimart.ai/en/api-reference/videos/kling-v3/generation.md)）。
我们哪里绕开了它：此前 `electron/shared/videoCapabilities/veo31.ts` 只在注释里记了 `veo3.1-lite` 仅文生，`entry.ts` 未支持按变体收窄 `modes`；`kling.ts` 默认画质 `pro` 偏离官方文档默认 `std`；`electron/catalog/kieSunoAudio.ts` 保留已停用的 `V5_5`。本次全部收回唯一声明处并直接删旧（无迁移/兼容层）。

## §6 选项与决定
- 选项 1（接入现成方案）：核实无覆盖各家按秒/分档/按张/token 混杂计费且与本地画布节点参数契约对齐的现成定价 SDK；因此维持 `send-cost-public-estimate` 自写并持续用公开 GET 快照对账（计划复查 `2027-01-08`）。
- 选项 2（采用）：在 `ModelArchetypeVariant` 上增加 `allowedModeIds` 并在 `entry.ts` 唯一收窄入口执行（源头无错），辅以 `apimart-veo31-contract` 防御性省略 `generation_type`/`image_urls`/`official_fallback`；直接删除停用的 Kie Suno V5.5 并补齐 APIMart `v6.1`/`v6.1-wild`；将 Kling 3.0 `mode` 默认对齐为 `std`（不动既有已保存的 `pro` 节点）；刷新 `priceSnapshot.json` 至 `2026-12-25` 并如实归一 `muse-image-ext`（默认 1K）与 `happywan-prime`（新增 4K-HDR 分档表）。
- 复查日：`2027-01-08`。
- 未验证项：真实付费调用与扣费对账未执行。

## 特征测试清单
- `electron/catalog/apimartVideoSharedContracts.test.ts`（Veo 3.1 Lite 仅 t2v、变换省略三键、Kling 3.0 默认 `std`）
- `electron/shared/videoCapabilities/crossFieldConstraints.test.ts`（`variantAllowsMode`、`enable_gif` 与 `1080p`/`4k` 互斥）
- `electron/catalog/apimartLatestContracts.test.ts`（Suno v6 / v6-wild / v6-mini / v6.1 / v6.1-wild 契约）
- `electron/catalog/priceSnapshotNormalize.test.ts`、`electron/catalog/priceSnapshotCoverage.test.ts`、`electron/ai/onboarding/vendorPriceRequest.test.ts`（价目快照与约价查询覆盖）
- `src/workbench/generationCanvas/runner/apimartRequestBytes.golden.test.ts`（逐字节请求哈希锁）
