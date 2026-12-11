---
model: gpt image 2.6 sunburst
name: GPT Image 2.6 Sunburst
maker: OpenAI
released: "2026-11-04"
checkedAt: "2026-12-12"
headline: "OpenAI GPT Image 2.6 旗舰精修档，2026 年 12 月 AA-Image-T2I v2.1 榜首（1,266 Elo），主打复杂排版与 16 图精密编辑。"
description: "GPT Image 2.6 Sunburst 在 Nomi 中的能力与评测：AA-Image-T2I v2.1 榜首 1,266 Elo、改图 #2、包装文字提示词与避坑指南。"
verdict: "2026 年 12 月 AA-Image-T2I v2.1 排名 #1（1,266 Elo）与图像编辑 #2（1,211 Elo），是密集商业排版、商品包装文字与高一致性多轮精修的首选终稿模型。"
bestFor:
  - 对拼写与空间布局要求极严的杂志排版、护肤品包装盒、品牌海报终稿
  - 带最多 16 张参考图的精密局部修图，需要跨轮保持几何结构与光照不变
  - 对阴影、透明通道边界与材质光学质感要求极高的最终商用出图
notFor:
  - 预算或延迟敏感的大量早期草稿（建议先用 Flare 或 Nano Banana 3 试构图，定稿再切 Sunburst）
  - Nomi 已开放 1K–4K 位图、quality、complexity 规划复杂度、n (1–4)、output_format (png/jpeg/webp)、background、moderation、nsfw_check 与无头 mask_url/markup_url（互斥）；暂未开放 GIF 动图、SVG 矢量、output_compression 与 safety_identifier
  - 不支持 8K 分辨率放大（8K 请选 Nano Banana 3）
evaluation:
  - benchmark: aa-image-t2i
    date: "2026-12-12"
    rank: 1
    elo: 1266
    ci: 13
    votes: 6003
    variant: max
    summary: 在 2026 年 12 月 AA 文生图总榜排名第一，在复杂提示词遵循与密集排版上保持领先。
  - benchmark: aa-image-editing
    date: "2026-12-12"
    rank: 2
    rankRange: [1, 4]
    elo: 1211
    ci: 13
    votes: 7206
    variant: max
    summary: 在编辑榜名列第二，多图参考与精确文字替换稳定性突出。
  - benchmark: higgsfield-image
    date: "2026-12-12"
    rank: 5
    elo: 980.4
    ciLow: 962.8
    ciHigh: 1000.9
    winRate: 49.79
    votes: 2425
    summary: 在偏重视觉第一印象的 Higgsfield 社区盲测图片榜位列第 5，体现不同榜单审美偏好差异。
cases:
  - title: 多行衬线体包装平铺海报
    scenario: 在同一画面中准确渲染品牌大标题与小号成分规格副标题，零乱码
    settings: 文生图 · 4:5 · 4K · quality high
    prompt: |
      Editorial studio overhead flat-lay of a matte cobalt-blue botanical serum box and frosted dropper bottle on travertine stone. Crisp serif headline printed on the box reads "NOCTURNE BOTANICALS" with subtext "CELLULAR NIGHT ELIXIR - 30ML". Sharp directional morning window shadows, zero extra text, ultra-clean commercial photography.
  - title: 16 图参考多物体商业静物精修
    scenario: 将主产品与配角材质合成到指定场景并锁死边缘光影
    settings: 改图 · 16:9 · 4K · quality high · 多参考图
    prompt: |
      Place the matte ceramic skincare jar from Image 1 beside the brushed brass tray from Image 2 on wet dark basalt stone. Keep the jar label typography "VELVET NIGHT" sharp and legible. Soft diffused skylight from upper left, natural wet reflections, photorealistic editorial photography.
faqs:
  - q: GPT Image 2.6 Sunburst 和 Flare 的主要差异是什么？
    a: "Sunburst 是精修旗舰线，在 AA-Image-T2I v2.1 拿下了榜首 1,266 ± 13 Elo（编辑榜 #2），擅长密集文字排版与多物体空间推理；Flare 则主打快速交互试稿（#2 T2I，1,228 ± 11 Elo）。"
  - q: 为什么 Nomi 默认把 quality 设成 medium？
    a: OpenAI / APIMart 文档提示 auto 会直接按最高的 max 档预扣，因此 Nomi 默认设在 medium 以防意外高消耗，需要精修终稿时手动切到 high / xhigh / max 即可。
  - q: 在 Nomi 里能控制透明背景和参考图数量吗？
    a: 可以。Nomi 为 Sunburst 提供了 background（auto / transparent / opaque）选择器、1K/2K/4K 清晰度以及最多 16 张参考图输入槽位。
relatedModels:
  - gpt-image-2-6-flare
  - nano-banana-3
  - gpt-image-2
  - seedream-5-0-pro
sources:
  - title: ChatGPT Images 2.6 System Card（OpenAI，2026-11-04）
    url: https://deploymentsafety.openai.com/chatgpt-images-2-6
  - title: OpenAI 图像提示词官方指南
    url: https://developers.openai.com/api/docs/guides/image-prompting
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

- **AA-Image-T2I v2.1 榜首精度**：2026 年 11 月 4 日上线，2.6 Sunburst 主打空间布局推理、多行小字排版与细粒度质感控制，在 12 月总榜排名第一。
- **五档清晰质量分级 + 透明底**：Nomi 内置 `low / medium / high / xhigh / max` 与 `transparent` 背景开关，覆盖从快速核对到终稿成片的不同精度需求。
- **最多 16 张参考图稳定合成**：在多物体电商静物与跨轮微调中保持几何、标签文字和光照稳定。

## 适合做什么

- 需要极高拼写准确度的商品包装、KV 主海报和信息排版图。
- 用多张参考图做商业级光影合成与局部细节打磨。
- 作为分镜表里的核心定妆关键帧模型，再衔接下游高清视频模型生成动态镜头。

## 提示词要点

- **多段排版文字全部加引号并分主次**：写清 `"MAIN HEADLINE"` 与 `"SUBTEXT"` 的位置与字体风格，并附带 `zero extra text`。
- **改图遵循先锁不变项再提修改项**：尤其对标签文字、光影方向、拍摄角度做明确约束。
- **按阶段选质量档位**：试排版先跑 `medium`，出商用终稿再切 `high` 或 `max`。

```text
Luxury minimalist studio hero shot of an amber glass perfume flacon on fluted dark limestone. Printed serif label reads "SOLSTICE NO. 04" centered cleanly in warm gold foil. Crisp window blind shadows, zero extra text, photorealistic editorial photography.
```

## 已知限制

- 最高档位（`xhigh` / `max`）生成耗时明显长于 Flare 与 Nano Banana 3，大规模草稿探索阶段不建议直接全开最高档。
- Nomi 内置面板已开放 `complexity`（`low`/`medium`/`high`）、`n`（`1–4`）、`output_format`（`png`/`jpeg`/`webp`，`transparent` 下仅允许 `png`/`webp`）、`moderation`、`nsfw_check` 与无头 `mask_url`/`markup_url`（互斥）；暂未接入 `gif`/`svg`、`output_compression` 与 `safety_identifier`。
- 最高输出清晰度为 `4K`（如需 `8K` 请选 Nano Banana 3）。
