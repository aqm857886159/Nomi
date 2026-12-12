---
model: 可灵 3.0
name: 可灵 3.0
maker: 快手（可灵 AI）
released: "2026-01-31"
checkedAt: "2026-12-12"
headline: 快手可灵的旗舰视频模型，支持文生/图生视频、多镜头故事板、音画同步生成，画质可选到原生 4K。
description: 可灵 3.0 在 Nomi 中的能力与实战指南：原生 4K / 60fps、3–15 秒多镜头故事板、多语种对白音画同步与 AA-Video v2.1 基准锚点解读。
verdict: 具备原生 4K 输出与单次最多 6 个自动切换镜头的多镜头主力，支持中英日韩西五语种同步人声，也是 Artificial Analysis AA-Video v2.1 的 1,000 Elo 官方基准锚点模型。
bestFor:
  - 3–15 秒内需要正反打、特写切远景等多镜头故事板自动衔接的商业短片与对话戏
  - 原生 4K 皮肤/文字纹理细节与最高 60fps 高速车拍、运动追焦镜头
  - 需要中/英/日/韩/西多语种角色开口说话并带同步拟音的场景
notFor:
  - 单次生成上限为 15 秒（需要 30–45 秒单镜长拍请换 Seedance 2.5、Wan 3.0 或 HappyWan）
  - Nomi 中 `kling-3-0` 仅开放最多 2 张参考图与首尾帧（`kling-3-0-turbo` 无声音且仅支持首帧）
  - 多镜头自动切镜由模型调度内部节奏，毫秒级逐帧剪辑控制仍需分条出片进时间轴精剪
evaluation:
  - benchmark: aa-video-t2v
    date: "2026-12-12"
    rank: 28
    rankRange: [28, 29]
    elo: 1000
    anchor: true
    votes: 8891
    variant: 1080p (Pro)
    summary: "在 AA-Video-T2V v2.1 榜单固定为 1,000 Elo 基准锚点，2026 下半年新模型均以此基线相对计分（同系 Kling 3.0 Omni 1080p Pro 为 #27、1,012 ± 12 Elo）。"
  - benchmark: aa-video-i2v
    date: "2026-12-12"
    rank: 29
    rankRange: [27, 30]
    elo: 1000
    anchor: true
    votes: 6647
    variant: 1080p (Pro)
    summary: 同步作为 AA-Video-I2V v2.1 的 1,000 Elo 固定锚点模型（6,647 样本）。
cases:
  - title: 12 秒咖啡馆双人正反打对白（三镜连切）
    scenario: 在单次 12 秒生成内完成过肩正反打与桌面对手特写，保持人物服装与午后光线统一
    settings: 文生视频 · 16:9 · 10 秒或 15 秒 · 1080p / 4K · 开启声音
    prompt: |
      Master Prompt: Warm sunlit Parisian cafe interior, shallow depth of field, 35mm film grain. Character A is a man in a navy wool sweater; Character B is a woman in an olive trench coat across the table.
      Shot 1 (4s): Medium over-the-shoulder shot on Character A; he leans forward and says calmly in English: "Did you bring the key?"
      Shot 2 (4s): Cut to reverse close-up on Character B; she smiles faintly, slides a brass key across the marble table, and replies: "Right where we left it."
      Shot 3 (4s): High-angle close-up on their hands and the brass key catching morning sunlight. Ambient espresso machine hum, clinking porcelain cups.
  - title: 原生 4K / 60fps 雨夜跑车高速追拍
    scenario: 展示高速车轮溅水、低机位追拍与车内第一视角三段快速切镜
    settings: 文生视频 · 16:9 · 10 秒 · 4K · 开启声音
    prompt: |
      Master Prompt: Matte obsidian electric coupe speeding along a rain-slicked mountain switchback at twilight, cool overcast reflections.
      Shot 1 (4s): Low-angle front tracking shot as headlights cut through mist. Sound: quiet electric motor whine, wet tires slicing pavement.
      Shot 2 (3s): Tight wheel-level macro tracking shot watching water spray off the spinning alloy rim.
      Shot 3 (3s): Interior dashboard POV through the windshield as the road curves open toward city lights below.
faqs:
  - q: 可灵 3.0 输出的 4K 是原生 4K 还是后期放大？
    a: 快手可灵 3.0 基于多模态视觉语言（MVL）统一架构直接在扩散阶段输出原生 4K，并支持高达 60fps 的流畅高速运动。
  - q: 可灵 3.0 和可灵 3.0 Turbo 在 Nomi 里有什么区别？
    a: 标准版 `kling-3-0` 支持 720p / 1080p / 4K、2 张参考图、首尾帧和原生音画同步；`kling-3-0-turbo` 为提速档位，仅提供 720p / 1080p 与首帧图生，不输出声音。
  - q: 怎么在可灵 3.0 里写多镜头正反打对白？
    a: 先用 Master Prompt 交代统一环境与角色外观，再按 Shot 1 (4s) / Shot 2 (4s) / Shot 3 (4s) 逐镜描述景别、动作与引号台词，避免单句塞入过多场景切换。
relatedModels:
  - seedance-2-5
  - wan-3-0
  - magi-2
  - veo-3-1
sources:
  - title: Kling AI 官方 Release Notes（可灵 3.0 全量上线，2026-01-31）
    url: https://kling.ai/release-note/release-history
  - title: 快手 IR · 可灵 3.0 全球发布公告（2026-02-05）
    url: https://ir.kuaishou.com/news-releases/news-release-details/kling-ai-launches-30-model-ushering-era-where-everyone-can-be/
  - title: Kling AI 开放平台 API 文档 · Getting Started Overview
    url: https://kling.ai/document-api/guides/get-started/overview
  - title: 可灵 3.0 接口文档（Kie.ai）
    url: https://docs.kie.ai/market/kling/kling-3-0
  - title: Artificial Analysis Video Text-to-Video 排行榜
    url: https://artificialanalysis.ai/video/leaderboard/text-to-video
  - title: Artificial Analysis Video Image-to-Video 排行榜
    url: https://artificialanalysis.ai/video/leaderboard/image-to-video
---

## 新在哪

- **音画同步生成**：视频自带同步音效，不用再单独配音，官方把这个列为 3.0 系列的核心能力之一。
- **多镜头故事板**：一次最多排 5 个镜头，每个镜头能单独写提示词，适合把一个小故事从头讲到尾。
- **元素参考**：用 `@元素名` 的写法，把最多 3 组人物、产品或声音素材交给模型，让它在整条视频里保持一致。
- **原生 4K 画质**：官方在 2026 年 4 月称可灵是首个支持原生 4K 输出的 AI 视频模型，3.0 系列可以直接选 4K 档位出片。

## 适合做什么

- 要有开头、发展、结尾的多镜头短片：广告、产品展示、短剧片段。
- 角色或产品需要从头到尾长一个样的片子：用元素参考把关键素材钉住。
- 想要成片自带声音、不想后期再单独配音的项目。

## 提示词要点

- **先选画质档位**：std（标清）、pro（高清）、4K，档位越高细节越多，生成也越慢。
- **时长按秒写清楚**：3–15 秒之间任选；多镜头模式下再把总时长拆给每个镜头。
- **要声音就打开声效开关**，并且具体写"什么声音"，别只写"要有声音"。
- **用 `@元素名` 引用参考素材**：一条任务最多引用 3 组元素，每组最多放 2–4 张图、1 段 3–8 秒的视频，或 1 段 5–30 秒的音频。
- **给了参考图就不用自己定比例**：画幅会跟着参考图自动适配。
- **多镜头要写清楚切换点**：一个镜头一句话交代画面在讲什么，别把好几个场景压进一句话里。

```text
16:9，pro 画质，15 秒，三个连续镜头，打开声效。
参考 @女孩：全程同一张脸、同一件红色外套。
镜头一（0-5秒）：清晨，女孩走出咖啡店，手里端着咖啡。
镜头二（5-10秒）：中景，她在长椅坐下，风吹起她的头发。
镜头三（10-15秒）：远景，她望向街道尽头，笑了一下。
声音：街道环境音、风声、远处车流。不要出现多余的人物。
```

## 已知限制

- 多镜头模式只能用首帧图，不能和首尾帧一起用。
- 一条任务最多引用 3 组 `@` 元素，每组素材数量也有上限（图 2–4 张、视频限 1 段、音频限 1 段）。
- 画质档位越高生成越慢，尤其是 4K，官方文档没给出具体慢多少。
