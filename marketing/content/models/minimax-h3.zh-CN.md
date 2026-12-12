---
model: minimax h3
name: MiniMax H3
maker: MiniMax
released: "2026-07-31"
checkedAt: "2026-12-12"
headline: MiniMax 的多模态视频模型，图文声像都能当参考，原生立体声，最高 2K，也叫 Hailuo 3。
description: "MiniMax H3 在 Nomi 中的能力与实战指南：768P 到 2K 上下文内重生成、AA-Video-T2V v2.1 #4（1,162 Elo）、结构化剧本音画分轨与 12 参考上限。"
verdict: "通过「上下文内重生成」实现真正清晰的 2K 招牌与文字纹理（而非传统超分涂抹），AA-Video-T2V v2.1 排名 #4（1,162 ± 11 Elo），支持 9 图 + 3 视频 + 3 音频（共 12 份）多模态参考。"
bestFor:
  - 画面里需要清晰店招、产品包装文字与片头标题的商业短片与 2K 成片交付
  - 按结构化剧本写法严格区分 <d>[Language] 对白</d>、overall_soundscape 环境音与背景配乐
  - 结合参考视频运镜、角色图像与参考音频的 4–15 秒复杂多模态迁移镜头
notFor:
  - 单次生成上限为 15 秒（4–15 秒，超长片段请选 Seedance 2.5、Wan 3.0 或 HappyWan）
  - Nomi 中原生音频开关仅在 minimax-h3（APIMart 通道）可用；minimax-h3-max 在 Nomi 目录中默认无原生音频
  - 首尾帧模式与多模态参考不可同次混用；不把对白写进 <d>...</d> 标签容易导致人物把音效词念出口
evaluation:
  - benchmark: aa-video-t2v
    date: "2026-12-12"
    rank: 4
    rankRange: [3, 6]
    elo: 1162
    ci: 11
    votes: 10220
    variant: 768p
    summary: 在 2026 年 12 月 AA-Video-T2V v2.1 榜位列第 4（10,220 样本），文生指令遵循与招牌文字清晰度突出。
  - benchmark: aa-video-i2v
    date: "2026-12-12"
    rank: 7
    rankRange: [4, 9]
    elo: 1135
    ci: 12
    votes: 8332
    variant: 768p
    summary: 在 AA 图生视频榜位列第 7，首帧驱动与参考迁移表现稳健。
  - benchmark: aa-video-editing
    date: "2026-12-12"
    rank: 6
    rankRange: [5, 6]
    elo: 1149
    ci: 9
    votes: 11495
    variant: 768p
    summary: 在 AA 视频编辑榜位列第 6（11,495 样本），依托统一多模态理解处理局部修改与重绘。
  - benchmark: higgsfield-video
    date: "2026-12-12"
    rank: 8
    elo: 810.5
    ciLow: 804.4
    ciHigh: 816.7
    winRate: 31.45
    votes: 47624
    summary: 在 Higgsfield 视频盲测榜位列第 8，明显落后于其在 AA 文生/编辑榜的表现，建议结合 2K 重生成实测。
cases:
  - title: 带清晰店招与日语/英语分轨对白的深夜拉面店
    scenario: 使用 MiniMax 官方结构化格式隔离对白、环境拟音与背景音乐，防止角色误读音效词
    settings: 文生视频 · 16:9 · 5 秒 · 2K · APIMart 开启声音
    prompt: |
      integrated_multimodal_description:
      [Shot 1] (00:00.000 - 00:05.000) Live-action, cinematic. A close-up tracking shot inside a bustling Tokyo ramen shop at night. Steam billows from a ceramic bowl. A chef places a soft-boiled egg cut in half onto the noodles. A clean sign on the back wall reads "MIDNIGHT RAMEN" in crisp white English letters. Speaker (S1) leans in and whispers, <d>[English] This is the best spot in the city.</d>

      overall_soundscape: Heavy hiss of boiling broth, bubbling water, faint murmurs of patrons and clinking chopsticks.
      non_diegetic_music: Low-fi ambient jazz instrumental with warm vinyl crackle.
  - title: 首帧跑车海岸加速商业镜头（适配 2K 再生成）
    scenario: 基于 Picture 1 首帧锁定车型与海岸构图，再配合 minimax-h3-regeneration 升至 2K 质感
    settings: 图生视频（首帧）· 16:9 · 6 秒 · 768P → 2K 再生成
    prompt: |
      How the reference pictures align with the target video - Picture 1 (from Shot 1) aligns with the 0.00-second mark of the target video.

      integrated_multimodal_description:
      [Shot 1] Live-action, commercial style. Starting exactly from the framing and subject in Picture 1, a vintage yellow sports car accelerates smoothly down a sun-drenched coastal highway. The camera tracks steadily alongside the passenger window.

      overall_soundscape: Roaring vintage engine, tires humming against asphalt, rushing coastal wind.
      non_diegetic_music: Upbeat driving indie-rock synth bassline.
faqs:
  - q: Nomi 里的 minimax-h3、minimax-h3-max 和 minimax-h3-regeneration 怎么分工？
    a: minimax-h3 为旗舰全能版（768P/2K，4–15 秒，APIMart 通道支持原生立体声）；minimax-h3-max 主打高吞吐（480P/768P/1080P，5–15 秒，在 Nomi 中不输出音频）；minimax-h3-regeneration 专门用于把已有的 768P 视频上下文内重生成到 2K。
  - q: 为什么有时候角色会把我的音效描述直接念出来？
    a: 请把角色口播台词放进 <d>[Language] ...</d> 标签，把拟音写进 overall_soundscape（如果安静可写 N/A），即可把对话和环境声清晰分轨。
  - q: 什么是 MiniMax H3 的 2K 上下文内重生成（In-Context Regeneration）？
    a: 它不像传统超分那样只做像素锐化，而是把 768P 视频连同原提示词和音频上下文重新送入多模态 Transformer 重绘人脸、面料和小字招牌，同时锁死音轨不变。
  - q: MiniMax H3 支持开源本地部署吗？
    a: MiniMax 已在 Hugging Face 开源 H3-Base 基础权重，但 H3-Context-IR 与 2K 上下文内重生成能力仍依托托管 API 通道提供。
relatedModels:
  - kling-3-0
  - seedance-2-5
  - wan-3-0
  - magi-2
sources:
  - title: MiniMax H3：An Open Model Breaking the Boundaries Between Tasks and Modalities（MiniMax 官方博客，2026-07-31）
    url: https://www.minimax.io/blog/minimax-h3
  - title: MiniMax H3 开源仓库与技术指标（Hugging Face）
    url: https://huggingface.co/MiniMaxAI/MiniMax-H3
  - title: Video Generation（MiniMax 官方 API 文档）
    url: https://platform.minimax.io/docs/guides/video-generation
  - title: MiniMax H3 接口文档（Kie.ai）
    url: https://docs.kie.ai/market/minimax-h3/text-to-video
  - title: Artificial Analysis Video Text-to-Video 排行榜
    url: https://artificialanalysis.ai/video/leaderboard/text-to-video
  - title: Artificial Analysis Video Image-to-Video 排行榜
    url: https://artificialanalysis.ai/video/leaderboard/image-to-video
  - title: Artificial Analysis Video Editing 排行榜
    url: https://artificialanalysis.ai/video/leaderboard/video-editing
  - title: Higgsfield Video Arena 排行榜
    url: https://higgsfield.ai/arena/video
---

## 新在哪

和 MiniMax 之前的海螺（Hailuo）01、02 系列相比：

- **一个模型打通多种任务**：以前做视频要分别用文生视频、图生视频、首尾帧、角色参考、运动参考等好几个专门模型，H3 把这些统一成一个模型，直接用自然语言描述"参考素材和目标画面的关系"就行。
- **原生立体声**：生成的视频自带同步立体声，不需要额外的配音步骤。
- **原生多镜头**：预训练阶段就包含多镜头数据，天然支持一条视频里有好几个镜头。
- **2K 直出**：靠模型自己对低分辨率结果做"上下文内重生成"，而不是外挂一个超分模块，官方说这样能找回小字、细节这类传统超分找不回的内容。

## 适合做什么

- 片头字幕、产品官网视频、动态海报这类需要精致收尾的短内容。
- 广告和电商场景：官方明确把这两类列为 H3 的目标用例。
- 需要把参考视频的运镜、参考图里的角色、参考音频的声音混在一起用的复杂创作。

## 提示词要点

- **直接用一句话描述参考素材之间的关系**，比如"参照视频 1 的运镜，让图片 2 里的角色对口型唱音频 3"，不用套固定任务模板。
- **纯文生视频要指定比例**（不支持自适应），参考模式下比例可以留空走自适应。
- **用方括号写运镜指令**，比如 [推镜]、[拉镜]，加在关键描述后面控制镜头运动。
- **参考素材分三类各有上限**：参考图最多 9 张、参考视频最多 3 段（每段 2–15 秒，合计不超过 15 秒）、参考音频最多 3 段（合计不超过 15 秒），三类素材总数不超过 12 个。
- **拿不准复杂提示词怎么写，可以先过一遍官方的 H3-Context-IR 接口**，把描述扩写成更详细的结构化提示词，再拿去生成视频。
- **提示词最长 7000 字符**，比大多数视频模型的上限宽松，可以写得更具体。

```text
文生视频，16:9，2K，10 秒。
参照参考视频 1 的希区柯克式变焦运镜，让参考图 2 里的女孩对口型唱参考音频 3 的旋律。
[推镜] 从远景缓慢推近她的脸部特写，光线从逆光转为顺光。
背景是老式电影院的舞台，红色幕布，暖黄射灯。
```

## 已知限制

- 官方在发布时坦言：模型的多模态理解能力还有提升空间。
- 官方也提到，当前模型规模还限制了部分能力的发挥，一些场景下的画面细节还能再打磨。
- 首尾帧模式和多模态参考模式不能在同一次请求里混用。
