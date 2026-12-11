---
model: gpt image 2.6 flare
name: GPT Image 2.6 Flare
maker: OpenAI
released: "2026-11-04"
checkedAt: "2026-12-12"
headline: "OpenAI GPT Image 2.6 速度优先档，在 AA-Image-T2I v2.1 排名 #2（1,228 Elo），支持 1K–4K、16 张参考图与透明背景输出。"
description: "GPT Image 2.6 Flare 在 Nomi 中的能力与实测：AA-Image-T2I v2.1 排名 #2（1,228 Elo）、16 张参考图改图、速度与质量档位搭配指南。"
verdict: OpenAI 2.6 代高速主力档，AA-Image-T2I v2.1 榜眼（1,228 ± 11 Elo）且比 Sunburst 响应更快，适合高速探索构图、批量电商图与日常改图；Nomi 默认质量设为 medium 防止自动按最高档预扣。
bestFor:
  - 快速头脑风暴、电商多角度配图与高吞吐商业物料探索
  - 配合 16 张参考图与显式 transparent 背景生成可直接叠层的电商主图
  - 在 Nomi 画布先用 Flare + medium 快速出几版构图，再把定稿交给 Sunburst high/max 精修
notFor:
  - "极密集多行包装小字与极限空间精度场景仍建议交给排行 #1 的 GPT Image 2.6 Sunburst"
  - Nomi 已开放 1K–4K 位图、quality、complexity 规划复杂度、n (1–4)、output_format (png/jpeg/webp)、background、moderation、nsfw_check 与无头 mask_url/markup_url（互斥）；暂未开放 GIF 动图、SVG 矢量、output_compression 与 safety_identifier
  - 需要 8K 超大分辨率放大时请改用 Nano Banana 3
evaluation:
  - benchmark: aa-image-t2i
    date: "2026-12-12"
    rank: 2
    rankRange: [2, 4]
    elo: 1228
    ci: 11
    votes: 7907
    variant: max
    summary: "在 2026 年 12 月文生图榜单仅次于同代 Sunburst（#1），兼具高画质与更快出图速度。"
  - benchmark: aa-image-editing
    date: "2026-12-12"
    rank: 3
    rankRange: [1, 4]
    elo: 1207
    ci: 12
    votes: 7424
    variant: max
    summary: 在图像编辑榜位居前三，多图参考与局部替换响应稳定。
  - benchmark: higgsfield-image
    date: "2026-12-12"
    rank: 6
    elo: 974.8
    ciLow: 956.5
    ciHigh: 992.0
    winRate: 47.94
    votes: 2415
    summary: 在 Higgsfield 社区盲测图片榜位列第 6，与偏重提示词与排版精度的 AA 榜单维度互补。
cases:
  - title: 多轮产品材质与配色快速换款（Change / Keep 模板）
    scenario: 保持模特姿态、大衣与街景光线完全一致，只更换配饰材质与款式
    settings: 改图 · 3:4 · 2K · quality medium · 参考图 1 张
    prompt: |
      Change: Replace the canvas tote bag on the model's shoulder with a structured cognac-leather crossbody bag with brushed brass hardware. Keep: The model's pose, facial expression, linen trench coat, overcast street lighting, shadows, and cobblestone background completely identical.
  - title: 透明背景极简电商商品渲染
    scenario: 开启 Nomi 的 transparent 背景选项，生成干净隔离主体图用于画布合成
    settings: 文生图 · 1:1 · 2K · background transparent · quality medium
    prompt: |
      Minimalist matte olive aluminum travel tumbler centered in studio softbox lighting, subtle specular highlights, clean crisp silhouette, isolated on transparent background with no cast shadow on a ground plane.
faqs:
  - q: GPT Image 2.6 Flare 和 Sunburst 该怎么选？
    a: "追求快速出稿、批量探索构图或日常广告图选 Flare（AA-Image-T2I v2.1 #2，速度更快）；追求极致多行文字排版精度与终稿细节则切到 Sunburst（#1）。"
  - q: 为什么 Nomi 把 GPT Image 2.6 的默认质量设为 medium 而不是 auto？
    a: 官方文档注明将 quality 设为 auto 时上游会直接按最贵的 max 档预扣额度，因此 Nomi 默认设在 medium 档位，把是否切到 high / xhigh / max 的决定权留给你。
  - q: Nomi 的 GPT Image 2.6 支持原生 GIF 或 SVG 输出吗？
    a: Nomi 当前已为 GPT Image 2.6 接入复杂度 complexity（low/medium/high）、1–4 张出图 n、png/jpeg/webp 格式（transparent 下限定 png/webp）、内容审核与无头 mask_url/markup_url；GIF 动图、SVG 矢量与压缩比参数暂未接入内置面板。
relatedModels:
  - gpt-image-2-6-sunburst
  - nano-banana-3
  - nano-banana-2
  - gpt-image-2
sources:
  - title: ChatGPT Images 2.6 System Card（OpenAI，2026-11-04）
    url: https://deploymentsafety.openai.com/chatgpt-images-2-6
  - title: GPT Image 2.6 Flare 模型文档（OpenAI API）
    url: https://developers.openai.com/api/docs/models/gpt-image-2.6-flare
  - title: GPT Image 2.6 接口文档（APIMart）
    url: https://docs.apimart.ai/en/api-reference/images/gpt-image-2.6/generation.md
  - title: Artificial Analysis Text-to-Image 排行榜
    url: https://artificialanalysis.ai/image/leaderboard/text-to-image
  - title: Artificial Analysis Image Editing 排行榜
    url: https://artificialanalysis.ai/image/leaderboard/editing
  - title: Higgsfield Image Arena 排行榜
    url: https://higgsfield.ai/arena/image
---

## 新在哪

- **兼顾榜眼画质与高响应速度**：OpenAI 于 2026 年 11 月 4 日推出 2.6 代，其中 Flare 面向快速迭代场景优化延迟，同时在 `AA-Image-T2I v2.1` 拿下第二名（1,228 ± 11 Elo）。
- **延续 16 张参考图与透明底控制**：Nomi 内置 `low / medium / high / xhigh / max` 五档质量与 `auto / transparent / opaque` 三档背景，直接满足电商透明主图需求。
- **15 档比例覆盖超宽与长条物料**：支持 `3:1`、`1:3`、`21:9`、`9:21` 与常规竖横比。

## 适合做什么

- 在画布中快速探索多种构图、灯光和商品配色方案。
- 用 `Change: / Keep:` 结构化模板做高频电商商品替换或局部风格调整。
- 开启 `transparent` 背景直接生成免抠图、阴影可控的产品静物。

## 提示词要点

- **改图使用 Change / Keep 双段句式**：前面只写要改的目标，后面逐项列出必须保留不变的元素。
- **把要写进图里的字放进引号**：明确字体风格（serif / sans-serif）和排版区域。
- **草稿先用 medium 质量**：构图和光影敲定后再按需拉高到 `high` 或 `max`。

```text
Studio overhead shot of a brushed silver mechanical watch resting on dark charcoal linen. Sharp directional key light, subtle metallic reflections, ultra-clean commercial catalog photography.
```

## 已知限制

- 复杂多段小字与高密度场景精修仍略逊于同代兄妹模型 Sunburst。
- Nomi 内置节点已开放 `complexity`（`low`/`medium`/`high`）、`n`（`1–4`）、`output_format`（`png`/`jpeg`/`webp`，`transparent` 下仅允许 `png`/`webp`）、`moderation`、`nsfw_check` 与无头 `mask_url`/`markup_url`（互斥）；暂未开放 `gif`/`svg`、`output_compression` 与 `safety_identifier`。
- 最高输出清晰度为 `4K`（如需 `8K` 请选 Nano Banana 3）。
