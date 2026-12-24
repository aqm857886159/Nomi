# Image model options audit

Public documentation checked on 2026-12-24. The 27 entries below are the rows in Nomi’s APIMart image catalog. Twelve rows gained a count selector, three already had one, and twelve omit the field. Every declared count defaults to the number 1.

| APIMart model | Output count | Nomi behavior | Official reference |
| --- | --- | --- | --- |
| `doubao-seedream-5-0-pro` | 1 | Omit `n`; layer count has its own field. | [API](https://docs.apimart.ai/en/api-reference/images/seedream-5-0-pro/generation.md) |
| `seedream-5-5` | 1 | Omit `n`; layer count has its own field. | [API](https://docs.apimart.ai/en/api-reference/images/seedream-5-5/generation.md) |
| `doubao-seedream-4.5` | 1–15 | Added. Edit references and outputs share a total of 15. | [API](https://docs.apimart.ai/en/api-reference/images/seedream-4.5/generation.md) |
| `gemini-3.1-flash-image-preview` | 1 | Omit `n`. | [API](https://docs.apimart.ai/en/api-reference/images/gemini-3.1-flash/generation.md) |
| `gpt-image-2` | 1 | Omit `n`. | [API](https://docs.apimart.ai/en/api-reference/images/gpt-image-2/generation.md) |
| `gpt-image-2.5-flare` | 1–4 | Added. | [API](https://docs.apimart.ai/en/api-reference/images/gpt-image-2.5/generation.md) |
| `gpt-image-2.5-sunburst` | 1–4 | Added. | [API](https://docs.apimart.ai/en/api-reference/images/gpt-image-2.5/generation.md) |
| `gpt-image-2.6-flare` | 1–4 | Existing raster modes. | [API](https://docs.apimart.ai/en/api-reference/images/gpt-image-2.6/generation.md) |
| `gpt-image-2.6-sunburst` | 1–4 | Existing raster modes. | [API](https://docs.apimart.ai/en/api-reference/images/gpt-image-2.6/generation.md) |
| `gemini-nano-banana-2.1` | 1–4 | Added. | [API](https://docs.apimart.ai/en/api-reference/images/gemini-nano-banana-2.1/generation.md) |
| `gemini-nano-banana-2.1-ext` | 1 | Omit `n`. | [API](https://docs.apimart.ai/en/api-reference/images/gemini-nano-banana-2.1/generation.md) |
| `gemini-nano-banana-3` | 1–4 | Existing. 8K or search limits output to one. Upscale omits `n`. | [API](https://docs.apimart.ai/en/api-reference/images/gemini-nano-banana-3/generation.md) |
| `gemini-nano-banana-3-ext` | Undeclared | Omit `n`. Upscale uses the supplied inputs. | [API](https://docs.apimart.ai/en/api-reference/images/gemini-nano-banana-3/generation.md) |
| `gemini-3.1-flash-lite-image` | 1–4 | Added. APIMart recommends one and bills successful outputs. | [API](https://docs.apimart.ai/en/api-reference/images/gemini-3.1-flash/generation-lite.md) |
| `gemini-3.1-flash-lite-image-ext` | 1–4 | Added. Same count contract as Lite. | [API](https://docs.apimart.ai/en/api-reference/images/gemini-3.1-flash/generation-lite.md) |
| `flux-3-image` | 1 | Omit `n`. | [API](https://docs.apimart.ai/en/api-reference/images/flux-3-image/generation.md) |
| `flux-3-image-klein` | 1 | Omit `n`. | [API](https://docs.apimart.ai/en/api-reference/images/flux-3-image-klein/generation.md) |
| `grok-imagine-image-2.0` | 1–10 | Added to generation and editing. | [API](https://docs.apimart.ai/en/api-reference/images/grok-imagine-2.0-ext/official.md) |
| `grok-imagine-2.0-ext` | 1–12 | Added to the catalog’s text mode. APIMart limits editing to one. | [API](https://docs.apimart.ai/en/api-reference/images/grok-imagine-2.0-ext/generation.md) |
| `hy-image-v3.5-preview` | 1 | Omit `n`. | [API](https://docs.apimart.ai/en/api-reference/images/hy-image-v3.5-preview/generation.md) |
| `muse-image-ext` | 1 | Omit `n`. | [API](https://docs.apimart.ai/en/api-reference/images/muse-image-ext/generation.md) |
| `wan2.7-image` | 1–4 | Added to ordinary generation and editing. Sequential generation uses a separate switch. | [API](https://docs.apimart.ai/en/api-reference/images/wan2.7-image/generation.md) |
| `wan2.7-image-pro` | 1–4 | Added to ordinary generation and editing. | [API](https://docs.apimart.ai/en/api-reference/images/wan2.7-image/generation.md) |
| `gemini-3-pro-image-preview` | 1 | Omit `n`. Standard-channel alias is `nano-banana-pro-ext`. | [API](https://docs.apimart.ai/en/api-reference/images/gemini-3-pro/generation.md) |
| `qwen-image-2.0` | 1–6 | Added. Includes the Pro variant. | [API](https://docs.apimart.ai/en/api-reference/images/qwen-image/generation.md) |
| `qwen-image-3.0` | 1–6 | Added. Includes the Pro variant. | [API](https://docs.apimart.ai/en/api-reference/images/qwen-image-3.0/generation.md) |
| `z-image-turbo` | Single output | No count field. | [API](https://docs.apimart.ai/en/api-reference/images/z-image-turbo/generation.md) |

## KIE resolution constraints

Both GPT Image 2.5 tiers restrict `27:16`, `16:27`, `9:8` and `8:9` to 1K in both modes. Other listed ratios retain 1K, 2K and 4K. The regression matrix checks every offered ratio and size in the selector and the direct-request validator. [Flare generation](https://docs.kie.ai/market/gpt/gpt-image-2-5-flare-text-to-image.md) · [Flare edit](https://docs.kie.ai/market/gpt/gpt-image-2-5-flare-image-to-image.md) · [Sunburst generation](https://docs.kie.ai/market/gpt/gpt-image-2-5-sunburst-text-to-image.md) · [Sunburst edit](https://docs.kie.ai/market/gpt/gpt-image-2-5-sunburst-image-to-image.md)

For GPT Image 2, both endpoint references and the product FAQ exclude five ratios at 2K (`5:4`, `4:5`, `3:1`, `1:3`, `9:21`) and three at 4K (`3:1`, `1:3`, `9:21`). The playground tooltip also excludes `5:4` and `4:5` at 4K. None of those sources lists square at 4K. The implementation follows the endpoint references. The requested square restriction also appears in Nomi’s June design note and remains a product decision. [Text endpoint](https://docs.kie.ai/market/gpt/gpt-image-2-text-to-image.md) · [Edit endpoint](https://docs.kie.ai/market/gpt/gpt-image-2-image-to-image.md) · [Playground and FAQ](https://kie.ai/gpt-image-2) · [June design note](../plan/2026-06-24-model-param-consistency-invariant.md)

## Pro Ext identity

APIMart lists `nano-banana-pro-ext` as an alias of `gemini-3-pro-image-preview`. They share the generation endpoint, 11 size choices, the 1K/2K/4K resolution values, up to 14 reference images via `image_urls`, and a single output. Nomi resolves the alias to the same catalog row for pricing and submission. The original Nano Banana profile has a different resolution contract and KIE uses a separate request shape. [APIMart Gemini 3 Pro contract](https://docs.apimart.ai/en/api-reference/images/gemini-3-pro/generation.md)

## Verification scope

Wire regressions compare 25 serialized requests from count-free modes against the pre-change baseline, including stale `n=4` in caller parameters. Offline tests exercise real request construction, price quotes and confirmation, then check that one simulated task delivers all returned outputs as ordered versions on the canvas node. Actual paid generation, billing and provider acceptance are **未验证**.

The byte fixtures were recorded at branch base `ffb06948f4`. The tracked `origin/main` later advanced to `d91c447f84`; its intervening change touched batch progress and left the audited request builders and catalog intact.

The final Vitest run passed 1,680 tests across 32 files. Removing the new declarations produced 26 failing checks. A mutation that removed all large sizes failed both GPT Image 2.5 tier tests. The snapshot comparison passed all 25 cases. All five projects passed the repository typecheck. A final scoped TypeScript run covered the changed files after the last alias and price edits. ESLint passed with zero warnings, and the test-copy-literal check passed. The root-cause contract passed with one advisory that classifies the Vitest byte snapshot as a production entry point.

## Changed files

- `docs/fixes/2026-12-24-image-model-options-audit.md`
- `docs/fixes/2026-12-24-image-model-options.root-cause.json`
- `electron/ai/onboarding/vendorPricePreview.ts`
- `electron/ai/onboarding/vendorPriceRequest.test.ts`
- `electron/ai/onboarding/vendorPriceRequest.ts`
- `electron/catalog/__snapshots__/apimartMediaRestWire.test.ts.snap`
- `electron/catalog/apimartImages.ts`
- `electron/catalog/apimartMediaOfficialValues.test.ts`
- `electron/catalog/apimartMediaRestWire.test.ts`
- `electron/catalog/apimartModelHealth.ts`
- `electron/catalog/executableModel.ts`
- `electron/catalog/kieGptImage25.ts`
- `electron/catalog/taskParams.ts`
- `electron/catalog/types.ts`
- `electron/catalog/vendorProfiles20260918.test.ts`
- `electron/shared/agentCapabilities/availableModelsSchema.ts`
- `electron/shared/catalog/vendorModelAliases.ts`
- `electron/shared/imageCapabilities/imageOutputCount.ts`
- `electron/shared/modelArchetypes/gptImage2.ts`
- `electron/shared/modelArchetypes/gptImage25.ts`
- `electron/shared/modelArchetypes/gptImage26.ts`
- `electron/shared/modelArchetypes/grokImageOfficial.ts`
- `electron/shared/modelArchetypes/image2026Models.test.ts`
- `electron/shared/modelArchetypes/nanoBanana21.ts`
- `electron/shared/modelArchetypes/nanoBanana3.ts`
- `electron/shared/modelArchetypes/nanoBananaLite.ts`
- `electron/shared/modelArchetypes/qwenImage.ts`
- `electron/shared/modelArchetypes/qwenImage3.ts`
- `electron/shared/modelArchetypes/runwayNativeImage.ts`
- `electron/shared/modelArchetypes/seedream.ts`
- `electron/shared/modelArchetypes/wan27Image.ts`
- `electron/shared/videoCapabilities/crossFieldConstraints.ts`
- `electron/shared/videoCapabilities/types.ts`
- `src/workbench/generationCanvas/components/batchPlanPreview.ts`
- `src/workbench/generationCanvas/runner/catalogTaskActions.ts`
- `src/workbench/generationCanvas/runner/generationConfirmCopy.test.ts`
- `src/workbench/generationCanvas/runner/generationRunController.ts`
- `src/workbench/generationCanvas/runner/multiResultLanding.test.ts`
- `src/workbench/generationCanvas/spend/spendConfirm.ts`
- `src/workbench/generationCanvas/spend/useNodePricePreview.ts`
- `src/workbench/taskCenter/retryFailedRows.ts`
