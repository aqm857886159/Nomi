---
model: nano banana 3 ext
name: Nano Banana 3 Ext
maker: 谷歌 DeepMind（APIMart Ext 通道）
released: "2026-12-08"
checkedAt: "2026-12-12"
headline: Nano Banana 3 的 APIMart Ext 扩展通道，支持 1K–8K 四档清晰度、14 张参考图与按分辨率档结算。
description: Nomi 中 Nano Banana 3 Ext 通道详解：与官方通道的参数差异、1K–8K 出图能力、14 张参考图实测与可直接复制的品牌改图提示词。
verdict: 与 Nano Banana 3 同源画质，改走 APIMart Ext 扩展通道（aspect_ratio 参数、按分辨率档结算），适合偏好清晰度分档预估的 1K–8K 生图与改图任务。
bestFor:
  - 希望按 1K / 2K / 4K / 8K 清晰度档位明确预期每次生成消耗的团队流程
  - 需要 1:4、4:1、1:8、8:1、21:9 超宽幅物料与 14 张参考图保持商品一致性的改图
  - 在 Nomi 画布中快速批量出多版本对比构图后挑一张放大到 4K 或 8K
notFor:
  - 单个参考图文件超过 10MB 时会触发改图体积限制（超过 10MB 建议换官方通道 nano-banana-3）
  - Nomi 已开放 Ext 的比例、1K–8K、14 张参考图、独立批量放大（upscale，2K/4K/8K）、背景/PNG/JPEG 格式、思考深度、改图参考精度与联网/图像检索；暂未接入 svg_layering 矢量分层，且官方 Ext 不支持批次 n (>1) 与 mask_url
  - 不适用于视频或动态 GIF 生成
evaluation:
  - benchmark: aa-image-t2i
    date: "2026-12-12"
    rank: 5
    rankRange: [3, 7]
    elo: 1212
    ci: 14
    votes: 5094
    variant: 同源基座 Nano Banana 3
    summary: 基座模型在 2026 年 12 月榜单排名第 5；APIMart Ext 通道暂无单独拆榜，画质与官方同代。
  - benchmark: aa-image-editing
    date: "2026-12-12"
    rank: 5
    rankRange: [5, 8]
    elo: 1189
    ci: 14
    votes: 4955
    variant: 同源基座 Nano Banana 3
    summary: 同源基座在 AA 图像编辑榜位列第 5，适合多参考图品牌改图。
  - benchmark: higgsfield-image
    date: "2026-12-12"
    rank: 2
    elo: 1052.2
    ciLow: 1034.7
    ciHigh: 1068.8
    winRate: 57.37
    votes: 2333
    variant: 同源基座 Nano Banana 3
    summary: 同源基座在 Higgsfield 图片盲测榜位列第 2（胜率 57.37%）。
cases:
  - title: 14 图多角度商品一致性改图
    scenario: 基于产品三视图参考生成统一的电商白底与生活方式场景图
    settings: 4:5 · 2K · 改图（输入参考图 ≤10MB/张）
    prompt: |
      Keep the exact matte black espresso grinder silhouette, brushed steel dial, and "BREW LAB" wordmark from the reference images. Place it on a warm oak countertop in soft morning window light, photorealistic editorial photography.
  - title: 品牌徽章扁平色板生成
    scenario: 严格锁定三种企业 HEX 色值输出极简图形徽章
    settings: 1:1 · 2K · 文生图
    prompt: |
      A flat-fill vector-style circular emblem of a mountain ridge using exactly three flat colors (#0F172A, #38BDF8, #F8FAFC), sharp geometric edges, centered on a solid #0F172A background with crisp sans-serif text reading "ALPINE LABS".
faqs:
  - q: Nano Banana 3 Ext 与标准版 Nano Banana 3 画质有区别吗？
    a: 出图基座处于同一代、同样支持 1K–8K 和 14 张参考图。主要区别在接口字段（Ext 用 aspect_ratio）和渠道结算方式不同，且 Ext 改图要求单张参考图不超过 10MB。
  - q: Ext 通道在 Nomi 里支持批量超分或遮罩吗？
    a: 支持独立「放大（upscale）」模式，可对 1–14 张参考图按 2K / 4K / 8K 进行无提示词批量放大；Ext 官方接口不支持 mask_url 遮罩与多张批次 n (>1)，矢量分层 SVG（svg_layering）暂未在 Nomi 接线。
relatedModels:
  - nano-banana-3
  - gpt-image-2-6-flare
  - nano-banana-2
sources:
  - title: Nano Banana 3 接口文档（APIMart，同时说明官方通道与 Ext 通道）
    url: https://docs.apimart.ai/en/api-reference/images/gemini-nano-banana-3/generation.md
  - title: Nano Banana 3 官方发布博客（Google，2026-12-08）
    url: https://blog.google/innovation-and-ai/models-and-research/gemini-models/nano-banana-3/
  - title: Artificial Analysis Text-to-Image 排行榜
    url: https://artificialanalysis.ai/image/leaderboard/text-to-image
  - title: Artificial Analysis Image Editing 排行榜
    url: https://artificialanalysis.ai/image/leaderboard/editing
  - title: Higgsfield Image Arena 排行榜
    url: https://higgsfield.ai/arena/image
---

## 新在哪

- **与标准版同代的 APIMart Ext 路由**：采用 `aspect_ratio` 传参，支持相同的 14 档比例 + 自适应，以及 `1K / 2K / 4K / 8K` 四档清晰度。
- **按分辨率档结算的计费结构**：官方通道按实际 token 浮动预扣，Ext 通道按所选分辨率档位结算，并在文档中要求精简请求参数。
- **14 张参考图改图**：支持最多 14 张输入图共同约束画面主体、材质与构图。

## 适合做什么

- 需要按清晰度档位稳定控制批量出图节奏的日常运营与设计任务。
- 超宽屏（`4:1`、`8:1`、`21:9`）活动页横幅与多参考图商品延展。
- 先出 1K 草图筛选构图，定稿后再直接选 `4K` 或 `8K` 重跑终稿。

## 提示词要点

- **先确认单张输入图体积**：Ext 通道改图要求单张参考图 ≤10MB，大尺寸原图先压缩后再拖入画布。
- **写清精确色号与字体描述**：借助 `#RRGGBB` 十六进制色号与明确的文字引号锁定画面排版。
- **显式写出保留项**：局部改图时说明主体角度、布光和背景保持不变。

```text
Keep the product proportions, camera angle, and soft side-lighting identical to the reference image. Change the outer packaging sleeve color to #1E293B and print crisp silver typography reading "SERIES III" along the front edge.
```

## 已知限制

- Ext 通道改图对单张输入图限制为 10MB 以内；超大图请优先改用 `nano-banana-3` 官方通道（单张 20MB）。
- Nomi 内置节点已暴露比例、1K–8K 清晰度、独立 `upscale` 批量放大模式（`2K`/`4K`/`8K`）、背景/格式（`png`/`jpeg`）、思考深度、改图精度（`media_resolution`）与联网/图像检索；分层 SVG 输出（`svg_layering`）暂未接线，且 Ext 官方文档不支持 `mask_url` 与多张批次 `n`（>1）。
- 不支持视频或 GIF 动图输出。
