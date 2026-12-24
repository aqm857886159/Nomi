# Direction Check: Image model options, output counts, and resolution constraints (2026-12-24)

## Scope & Context
This change aligns APIMart image output counts (`n`), KIE GPT Image 2.5 resolution constraints, and the `nano-banana-pro-ext` alias with current official vendor documentation, and verifies count multiplication in `send-cost-public-estimate` plus ordered multi-image delivery on canvas nodes.

## §5 这一整块归谁（P0）
- 这一整块：图片模型的官方可选参数声明（`n` 输出张数、分辨率与比例交叉约束）、模型别名归并，以及发送前按张数乘算的公开约价估算（`send-cost-public-estimate`）。
- 归谁：参数与约束归 `electron/shared/imageCapabilities/imageOutputCount.ts`、`electron/shared/videoCapabilities/crossFieldConstraints.ts:1` 与各模型档案（来源见 [APIMart Gemini 3 Pro](https://docs.apimart.ai/en/api-reference/images/gemini-3-pro/generation.md)、[KIE GPT Image 2.5 Flare](https://docs.kie.ai/market/gpt/gpt-image-2-5-flare-text-to-image.md)、[KIE GPT Image 2](https://docs.kie.ai/market/gpt/gpt-image-2-text-to-image.md)）；别名归 `electron/shared/catalog/vendorModelAliases.ts:1`；发送前公开约价归 `electron/ai/onboarding/vendorPricePreview.ts:1`（`send-cost-public-estimate`，领域约束无通用第三方定价 SDK 可替代，因供应商按张/按尺寸质量/分层 token 混用且需绑定本地目录与 `priceSnapshot.json`）。
- 我们哪里绕开了它：此前只有 GPT Image 2.6 与 Nano Banana 3 声明了输出张数，其余 12 个官方支持多图的 APIMart 模型未声明；KIE GPT Image 2.5 注释写明「靠供应商报错」而未进 `optionConstraints`；`nano-banana-pro-ext` 未归并到 `gemini-3-pro-image-preview`。本次全部收回唯一声明表与现有定价核，不新增特判或并行定价路径。

## §6 选项与决定
- 选项 1（接入现成方案）：核实无覆盖 APIMart/KIE/Metaso/Volcengine 混杂计费公式的现成 SDK（见上）。
- 选项 2（采用）：在现有 `optionConstraints`、`imageOutputCount.ts`、`vendorModelAliases.ts` 与 `send-cost-public-estimate` 内按官方文档补齐声明，25 组快照锁住未声明 `n` 模型的逐字节请求不变。
- KIE GPT Image 2 的 `1:1` 4K 在当前官方接口文档与 FAQ 中未被排除，保留可选（详见 `docs/fixes/2026-12-24-image-model-options-audit.md`）。
- 真实付费生图、供应商受理与账单核销：**未验证**。
- 复查日：`2027-01-07`。
