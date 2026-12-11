---
model: nano banana 2
name: Nano Banana 2
maker: 谷歌 DeepMind
released: "2026-02-26"
checkedAt: "2026-12-12"
headline: 谷歌图像模型，Pro 级生成改图效果，Flash 级速度，一次最多带 14 张参考图。
description: Nano Banana 2 在 Nomi 中的能力与实战指南：4 家高可用供应商、71 种极端画幅与像素尺寸、14 张参考图、AA-Image v2.1 评测与升级对比。
verdict: 经实战检验的高速性价比图像主力，覆盖 4 家 Nomi 供应商（Kie.ai、APIMart、fal.ai、Runway Dev）、71 种画幅尺寸和 14 张参考图；如需 8K 放大请直接升级 Nano Banana 3。
bestFor:
  - 在 4 家供应商之间灵活切换、不易拥堵的日常 1K–4K 高频商业出图
  - 网站超宽头图与极端长条物料（支持 4:1、8:1、1:8、21:9 等 71 种画幅与固定尺寸）
  - 结合 Gemini 搜索增强的信息图、多语种广告标语与最多 14 张参考图一致性改图
notFor:
  - 不支持 8K 放大与原生图层拆分（8K 输出与品牌色精准锁定请切换 Nano Banana 3）
  - 信息图与数据可视化里的数字与标签仍需人工核对事实
  - 画面角落极小人脸或冷僻书法字形偶有模糊或拼写偏差
evaluation:
  - benchmark: aa-image-t2i
    date: "2026-12-12"
    rank: 16
    rankRange: [15, 17]
    elo: 1145
    ci: 10
    votes: 17309
    variant: Gemini 3.1 Flash Image
    summary: "在 AA-Image-T2I v2.1 现行基准尺度上位列第 16（17,309 样本）；同系升级档 Nano Banana 2.1 为 #11（1,171 ± 11 Elo），Nano Banana 3 为 #5（1,212 ± 14 Elo）。"
  - benchmark: aa-image-editing
    date: "2026-12-12"
    rank: 21
    rankRange: [18, 25]
    elo: 1127
    ci: 11
    votes: 18001
    variant: Gemini 3.1 Flash Image
    summary: 在 AA 图像编辑榜位列第 21（18,001 样本），依托 4 家渠道备份仍适合日常高频改图。
cases:
  - title: 21:9 左侧负空间电商头图
    scenario: 左侧保留干净纯色区域叠加网页标题，右侧放高质感摄影棚商品
    settings: 文生图 · 21:9 · 2K · 4 家供应商均可用
    prompt: |
      A minimalist 21:9 e-commerce hero banner with clean matte warm-beige negative space on the left half and a crisp studio shot of an anodized aluminum pour-over kettle on the right half. Soft directional morning window light, subtle shadows, photorealistic commercial photography.
  - title: 9:16 竖屏社媒广告带醒目标题
    scenario: 在冷峻深色石材背景中渲染清晰无衬线广告大字与水珠反光
    settings: 文生图 · 9:16 · 2K
    prompt: |
      A vibrant 9:16 vertical social media ad. Centered on a wet dark slate rock stands a matte cobalt insulated water bottle beaded with fresh condensation. Bold, clean sans-serif headline typography near the top reads "STAY HYDRATED". Crisp studio rim light, photorealistic.
  - title: 多轮商品跨场景本地化替换
    scenario: 锁定水壶轮廓、瓶盖与镜头角度，仅把棚拍背景换进北欧厨房并修改标签版本号
    settings: 改图 · 4:5 · 2K · 参考图 1 张
    prompt: |
      Keep the bottle shape, cap, and camera angle from the reference image identical. Move the scene from the studio backdrop onto a sunlit Scandinavian oak kitchen counter with soft plants out of focus behind it, and update the front label text to read "EDITION 2.0".
faqs:
  - q: Nano Banana 3 已经发布，什么时候还应该用 Nano Banana 2？
    a: Nano Banana 2 在 Nomi 接入了 Kie.ai、APIMart、fal.ai 和 Runway Dev 四家供应商，提供 71 种画幅与固定像素尺寸，日常 1K–4K 响应快且多渠道备份极其稳健。
  - q: Nomi 里的 nano-banana-2、nano-banana-2-lite 和 nano-banana-2-1 有什么不同？
    a: "nano-banana-2 是四渠道旗舰档（14 张参考、71 种画幅，AA-Image-T2I v2.1 #16 · 1,145 ± 10 Elo）；nano-banana-2-lite 是 Kie.ai 的性价比档（10 张参考）；nano-banana-2-1 则是 APIMart 的 2.1 升级检查点（AA-Image-T2I v2.1 #11 · 1,171 ± 11 Elo）。"
  - q: Nano Banana 2 最多支持几张参考图？
    a: Nomi 中标准版 nano-banana-2 与 nano-banana-2-1 均支持最多 14 张参考图（nano-banana-2-lite 为 10 张）。
  - q: 需要 8K 放大或更严格的品牌色控时该换哪个模型？
    a: 直接切换至同门新一代 Nano Banana 3（支持 8K 放大与更强的十六进制品牌色遵循），或选用排行榜首的 GPT Image 2.6 Sunburst。
relatedModels:
  - nano-banana-3
  - gpt-image-2-6-flare
  - gpt-image-2-6-sunburst
  - seedream-5-0-pro
sources:
  - title: Nano Banana 2 模型页（Google DeepMind 官方）
    url: https://deepmind.google/models/gemini-image/flash/
  - title: Nano Banana 2 提示词指南（Google DeepMind 官方）
    url: https://deepmind.google/models/gemini-image/prompt-guide/
  - title: Nano Banana 2 上线 Gemini App 公告（Google Workspace Updates 官方博客，2026-02-26）
    url: https://workspaceupdates.googleblog.com/2026/02/introducing-nano-banana-2-in-gemini-app.html
  - title: Nano Banana 2 接口文档（Kie.ai）
    url: https://docs.kie.ai/market/google/nanobanana2.md
  - title: Artificial Analysis Text-to-Image 排行榜
    url: https://artificialanalysis.ai/image/leaderboard/text-to-image
  - title: Artificial Analysis Image Editing 排行榜
    url: https://artificialanalysis.ai/image/leaderboard/editing
---

## 新在哪

- **开发者接口里它的正式名字是 Gemini 3.1 Flash Image**：Nano Banana 2 是它在 Gemini App 等消费产品里的叫法，谷歌官方把它定位成"Pro 级的生成改图效果、Flash 级的速度"。
- **一次最多能认住 5 个角色、14 个物体**：跨多张图也能保持人物长相和道具细节一致，适合做需要反复出现同一角色或同一产品的系列图。
- **会先查真实信息再画**：官方说它会调用 Gemini 的知识库和实时网络搜索结果来画得更准，比如信息图、数据可视化这类需要"画对"的场景。
- **几秒内就能放大到 2K / 4K**：放大功能是内置的，出图后不用再换一个工具处理。

## 适合做什么

- 系列产品图或角色图：同一个人物或产品要在多张图里保持长相、细节一致。
- 海报、营销物料、信息图里要带准确文字：官方称它擅长把清晰、可读的文字直接画进图里，还能把文字翻译成不同语言。
- 同一张图要适配不同平台尺寸：按需要调整比例重新裁切。

## 提示词要点

- **五个要素说清楚**：风格（插画/摄影/水彩……）、主体（外观/服装/姿态）、场景（地点+氛围）、动作（在做什么）、构图（景别+角度）——细节写得越具体，出来的图越接近你想要的。
- **改图用官方给的五种方式之一**：换角色、调构图（换角度）、改动作、换场景、换风格——一次挑一种，清楚说明要变的地方。
- **画面里的文字用引号圈起来**：想让图里出现的字放进引号，再配上字体说明，比如"粗体无衬线"或"霓虹手写体"。
- **参考图里的角色/物体要起名字**：上传清晰的参考图，并在提示词里给人物、物体起固定的名字，跨图才认得是同一个。
- **要批量出图就直接说要几个版本**：比如"三种不同的产品实拍风格"或"四种配色方案"，一次生成多个变体。
- **比例和用途一起说**：比如"竖版社交媒体图"或"宽屏横版背景"，需要更高清晰度就用 2K/4K 放大。

```text
插画风格。主体：一只戴着复古潜水镜的橘猫"莫奇"，穿着黄色雨衣。场景：清晨的海边小镇，石板路，薄雾。
动作：莫奇推着一辆小自行车往灯塔方向走。构图：中景，略带俯视角度。画面左上角用手绘风格文字写着
"Good Morning"。9:16 竖版，适合做社交媒体海报。
```

## 已知限制

- **小脸孔、精确拼写、精细细节容易出错**：谷歌官方承认这几类问题还会出现。
- **信息图容易"理解错"**：生成信息图或数据可视化时，有时会曲解信息本身。
- **蒙版局部编辑、大幅度光线变化（比如白天改夜晚）、多图融合这类高级操作不够稳**：官方说这些操作有时会出现不自然的结果。
