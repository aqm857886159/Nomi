---
model: nano banana 3
name: Nano Banana 3
maker: 谷歌 DeepMind
released: "2026-12-08"
checkedAt: "2026-12-12"
headline: 谷歌 DeepMind 图像生成与编辑模型，支持 1K–8K 分辨率、14 张参考图与品牌级精准色值排版控制。
description: "谷歌 DeepMind Nano Banana 3 在 Nomi 中的能力与提示词指南：1K–8K 分辨率、14 张参考图、AA-Image-T2I v2.1 #5 评测与实战案例。"
verdict: "兼顾高精度排版、品牌精确色号控制与直出 8K 放大的主力图像模型；在 AA-Image-T2I v2.1 排名 #5（1,212 ± 14 Elo）、Higgsfield Image Arena 排名 #2，通过自有 API Key 在 Nomi 中无订阅直连。"
bestFor:
  - 需要 8K 高清放大或 1:4、4:1、1:8、8:1 超宽横幅/竖屏海报的商业视觉资产
  - 要求严格锁定品牌十六进制色值（HEX）、指定字体与商品一致性的 14 图多轮改图
  - 通过提示词要求孤立透明底的电商产品抠图、贴纸与 UI 图标
notFor:
  - 不用于视频或循环 GIF 动图生成（视频请选 Veo 3.1 / Seedance 2.5）
  - Nomi 内置通道已开放独立放大模式（upscale，2K/4K/8K）、1–4 张出图、思考深度、背景/PNG/JPEG、联网/图像检索与无头 mask_url；图层拆解（layer_decomposition）与矢量 SVG 输出暂未接入面板
  - 提示词里不要写 checkerboard 或“灰白格子”等字样，否则模型会画出真实棋盘格而非透明效果
evaluation:
  - benchmark: aa-image-t2i
    date: "2026-12-12"
    rank: 5
    rankRange: [3, 7]
    elo: 1212
    ci: 14
    votes: 5094
    summary: 在 2026 年 12 月 AA 文生图榜单稳居前五（紧随 GPT Image 2.5/2.6 系列之后），推理效率与文字/色号控制兼备。
  - benchmark: aa-image-editing
    date: "2026-12-12"
    rank: 5
    rankRange: [5, 8]
    elo: 1189
    ci: 14
    votes: 4955
    summary: 在 AA 图像编辑榜位列第 5，支持局部精准修改与多图主体保持，适合品牌物料迭代。
  - benchmark: higgsfield-image
    date: "2026-12-12"
    rank: 2
    elo: 1052.2
    ciLow: 1034.7
    ciHigh: 1068.8
    winRate: 57.37
    votes: 2333
    summary: 在 Higgsfield 图片盲测榜位列第 2（57.37% 胜率），仅以 2.1 Elo 微弱落后于榜首 Seedream 5.5。
cases:
  - title: 电商产品透明底主图
    scenario: 生成干净、无重投影、可直接置入商店详情页或画布合成的商品图
    settings: 1:1 · 2K · 改图或文生图
    prompt: |
      A minimalist ceramic coffee mug in matte sage green (#7D9B76), isolated on a transparent background. Clean edges, no drop shadow, studio softbox lighting, three-quarter angle.
  - title: 品牌海报本地化改字与换色
    scenario: 保持商品和背景纹理完全不动，只改主标题文字与 CTA 徽章 HEX 色号
    settings: 3:4 · 4K · 参考图 1 张
    prompt: |
      Swap the headline text to "SUMMIT 2026" in bold uppercase Futura font and recolor the primary CTA badge to exact hex code #1626C7, keeping the background texture, product lighting, and overall layout grid completely identical.
  - title: 8K 超宽官网头图生成
    scenario: 左侧保留干净负空间用于叠加网页标题，右侧呈现摄影棚光影产品
    settings: 21:9 · 8K · 文生图
    prompt: |
      A minimalist 21:9 studio banner with clean matte charcoal (#141416) negative space on the left half and a precision anodized titanium camera lens on the right half. Soft directional rim light, photorealistic commercial photography.
faqs:
  - q: Nano Banana 3 和 Nano Banana 3 Ext 在 Nomi 里有什么区别？
    a: 两者底层能力与画质处于同一代，均支持 1K–8K 与最多 14 张参考图；官方通道（nano-banana-3）按实际 Token 结算，Ext 通道（nano-banana-3-ext）按分辨率档逐张结算且单张改图素材上限为 10MB。
  - q: 怎么让 Nano Banana 3 生成干净的透明背景而不是棋盘格？
    a: 在提示词里直接写「isolated on a transparent background」并要求无投影，同时避免出现 checkerboard、gray and white grid 等描述棋盘格的词汇。
  - q: 可以直接锁死品牌标准色吗？
    a: "可以。直接在提示词中写出精确的 #RRGGBB 十六进制色号和字体名称，模型会严格对齐品牌色板与排版结构。"
  - q: 在 Nomi 里能用 Nano Banana 3 的 8K 和图层拆分吗？
    a: Nomi 的内置节点已开放 1K / 2K / 4K / 8K 清晰度、14 档比例、14 张参考图、独立放大模式（upscale）、1–4 张出图（8K 或开启搜索时限制为 1 张）、思考深度、背景（transparent/opaque/auto）、PNG/JPEG 格式、联网/图像检索与无头 mask_url 遮罩；官方接口里的图层拆解（layer_decomposition）与矢量 SVG 输出暂未在面板中开放。
relatedModels:
  - nano-banana-3-ext
  - gpt-image-2-6-sunburst
  - gpt-image-2-6-flare
  - nano-banana-2
sources:
  - title: Nano Banana 3 官方发布博客（Google，2026-12-08）
    url: https://blog.google/innovation-and-ai/models-and-research/gemini-models/nano-banana-3/
  - title: Gemini API 图像生成文档（Google AI Studio）
    url: https://aistudio.google.com/docs/image-generation
  - title: Nano Banana 3 接口文档（APIMart，2026-12-12 核）
    url: https://docs.apimart.ai/en/api-reference/images/gemini-nano-banana-3/generation.md
  - title: Artificial Analysis Text-to-Image 排行榜
    url: https://artificialanalysis.ai/image/leaderboard/text-to-image
  - title: Artificial Analysis Image Editing 排行榜
    url: https://artificialanalysis.ai/image/leaderboard/editing
  - title: Higgsfield Image Arena 排行榜
    url: https://higgsfield.ai/arena/image
---

## 新在哪

- **直出 8K 清晰度与极端横幅画幅**：基于 Gemini 3.6 Flash 图像架构，除 1K、2K、4K 外支持 8K 高清放大，并覆盖 `1:4`、`4:1`、`1:8`、`8:1` 与 `21:9` 等宽幅比例。
- **精准色号与字体排版**：官方强调其能稳定遵循明确的 `#RRGGBB` 十六进制色号与指定字体风格，在商品包装与活动海报本地化时减少色偏。
- **14 张参考图的多轮一致性**：在改图模式下一次最多放入 14 张参考图，适合同时锁住人物脸部、服装面料与背景布光。

## 适合做什么

- 需要 8K 印刷级清晰度或超宽广告横幅的电商与品牌物料。
- 在保留原有构图、光影与背景的前提下，批量更换海报文字或按钮配色的本地化改图。
- 为后续 Veo 3.1、Seedance 2.5 等视频模型准备高一致性角色定妆卡与场景关键帧。

## 提示词要点

- **改图必须明确写出「保留什么」**：官方指南提醒只写「改什么」容易引起整图重打光；改图时把「Keep ... completely identical」写全。
- **品牌色直接给 HEX 码**：写 `#1626C7` 比写「深蓝色」可控得多。
- **需要透明底时避开棋盘格词汇**：直接要求 `isolated on a transparent background, clean edges, no drop shadow`，勿提 `checkerboard`。

```text
Decompose this product studio scene visually and keep the product geometry, ceramic glaze texture, and studio rim lighting completely identical. Recolor the backdrop badge to exact hex #7DB4FF and update the center label text to "NOMI EDITION" in clean uppercase sans-serif.
```

## 已知限制

- 不生成视频或循环 GIF 动图。
- Nomi 内置节点已覆盖比例、1K–8K、独立 `upscale` 放大模式（`2K`/`4K`/`8K`）、1–4 张出图、思考深度、参考图精度（改图）、背景/格式（`png`/`jpeg`）、联网/图像检索与无头 `mask_url`；官方 API 中的 `layer_decomposition` 图层拆解与 `svg` 矢量输出暂未接入内置面板。
- 官方文档限制 8K 输出或开启联网/图像搜索时单次仅支持生成 1 张（非 8K 且未开搜索时支持 `1–4` 张），官方通道输入参考图单张不超过 20MB、总计不超过 64MB。
