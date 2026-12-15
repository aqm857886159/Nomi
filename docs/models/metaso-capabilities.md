# 秘塔 AI（Metaso）官方能力与交付阶段对照表

- vendor: `metaso`
- 官方文档：https://metaso.cn/minimax-h3/api-docs/llms.txt（2026-12-15 核对）
- 公开价表快照：https://metaso.cn/api/h3/prices（2026-12-15 快照，`billingVersion: 2`，`missingPrices: []`）
- 设计卡：[2026-12-14-metaso-builtin-vendor-design-card.md](../plan/2026-12-14-metaso-builtin-vendor-design-card.md)

| 阶段 | 能力 / 模型 | 端点与协议合同 | 落点 | 状态 |
|---|---|---|---|---|
| **PR1** | 声明式幂等键、取消能力、`prompt_refine` 输出读取 | `HttpOperation.idempotency`、`BoundIdempotencyKey`、`deriveMappingCapabilities`、`abandon.via = "cancel-operation"`、`extractTextTaskOutput` | `electron/vendor/vendorHttp.ts`、`electron/catalog/mappingCapabilities.ts`、`electron/shared/generationTextTaskResult.ts`、`electron/capabilityCore/apimartGenerationOutputs.ts` | 已合入 `origin/main`（#1966） |
| **PR2** | 供应商种子与零费用凭据探针 | `GET /api/minimax/v2/credits/balance`（`cost: "free"`、`successPath: "balance"`）、串行去重与 429 退避 `2s→4s→8s` | `electron/catalog/metasoVendor.ts`、`electron/ai/onboarding/vendorAccountBalance.ts` | 本 PR（已实现待核验） |
| **PR2** | 账户可用模型列表 | `GET /api/minimax/v1/models`（区分未配置 / 读取失败 / 空列表 / 可用列表） | `electron/catalog/metasoVendor.ts#fetchMetasoAvailableModels` | 本 PR |
| **PR2** | `MiniMax-H3`（文生 / 首帧 / 首尾帧 / 多模态参考；线缆支持首尾帧+参考图混用） | `POST /api/minimax/v2/video_generation`、`480p/512p/768P/1080p/2K`、`4–30s`（2K ≤15s）、规范参数 `return_last_frame` / `watermark` 映射为显式布尔 `generate_tail_frame` / `aigc_watermark`、`context_ir_enabled` / `generate_audio` / `fast_mode`、`DELETE` 取消、`/last-frame` 尾帧替换 | `electron/shared/videoCapabilities/minimaxH3Metaso.ts`、`electron/catalog/metasoVideos.ts`、`electron/catalog/metasoRequestTransforms.ts` | 本 PR |
| **PR2** | `MiniMax-H3-Context-IR`（独立提示词增强） | `POST /api/minimax/v2/h3_context_ir`、`prompt_refine`、`meta.promptRefineOnly`、禁用 `resolution`/`fast_mode`/`callback_url`、读取 `task.content.prompt`（`outputs: []`） | `electron/catalog/metasoVideos.ts`、`electron/catalog/metasoRequestTransforms.ts` | 本 PR |
| **PR2** | `MiniMax-H3-Regeneration`（768P → 2K 再生成） | `POST /api/minimax/v2/video_regeneration`、画布 `source_file` 露出 `source_video`（`base_video_url`）与 `watermark`，线缆与转换器同时支持 `source_task_id` / `content[]`（`role: "base_video"`）严格互斥并校验有声 768P / 24fps / 32 倍数宽高 / 107–362 帧 | `electron/shared/videoCapabilities/minimaxH3RegenerationMetaso.ts`、`electron/catalog/metasoVideos.ts` | 本 PR |
| **PR2** | `MiniMax-H3-Image`（文生图与 ≤3 张参考图编辑） | `POST /api/minimax/v2/image_generation`、10 比例 × 1K/2K/4K 预设 + 自定义 `WxH`（655,360–20,000,000 px、`1:3..3:1`）、`jpeg/jpg/png/webp`（PNG 省略 `output_compression`）、`enhance_prompt`、`images: [{ image_url }]`、`cancel: false`、`file_id`/`enhanced_prompt`/`seed` | `electron/shared/modelArchetypes/metasoImage.ts`、`electron/catalog/metasoImages.ts` | 本 PR |
| **PR2** | 本地点数价表与单任务对账 | 2026-12-15 credits 声明式快照（`MiniMax-H3` 5 档分辨率、前 5 张图免、超额 `4.37`、`context_ir_enabled` 加价 `8.74`、`≥16s` 整条双倍提示、`fast_mode: true` 返回未知；`MiniMax-H3-Image` `4.37`）、`usage` 与 `transactions` 解析 | `electron/catalog/priceSnapshot.json`、`electron/catalog/metasoAccounting.ts` | 本 PR |
| **PR2** | 设置接入卡、品牌图标与国际化词条 | 置入 `apimart` 之后（无 `recommended`）、192×192 PNG 标、双语说明与失败退还提示 | `src/config/knownVendors.ts`、`src/assets/vendor-logos/metaso.png`、`src/i18n/locales/onboardingProviders.ts` | 本 PR |
| **PR3** | `happywan`（2–45s / 单尾帧 / 纯音频参考 / `seed`）与 `seedance-2.0-*` / `2.5` | `POST /api/minimax/v2/video_generation` 共用轮询与取消、嵌套 `model_parameters`、Seedance 4k 小写与 30s 上限 | 独立 PR3（不在 PR2 提前写入） | 规划中 |

> 注：所有创建请求统一省略 `callback_url`。`MiniMax-H3` 的完整参数与模式合同表见 [minimax-h3-metaso.md](./capabilities/minimax-h3-metaso.md)；因画布参考投影层冻结期间不允许单模式同时声明 `first_frame` 与 `image_ref`、亦不允许 `source_file` 混装额外参考槽，`MiniMax-H3` 画布模式暂不单列 `firstlast_ref`、`MiniMax-H3-Regeneration` `source_file` 画布模式仅声明 `source_video`（`base_video_url`）。解冻条件：画布参考投影层解冻后按 R5.1 露出（出处：PR #1924，评论 7724978553；单列 `firstlast_ref`，首帧 1 + 尾帧 0..1 + 参考图 ≤ 8，合计 ≤ 9）；线缆与 `metasoRequestTransforms.ts` 已完整保留对 `first_frame + last_frame + reference_image_urls ≤ 9` 及原参考素材的校验与序列化能力。
