---
model: wan 3.0
name: Wan 3.0
maker: 阿里巴巴通义万相
released: "2026-08"
checkedAt: "2026-12-12"
headline: 阿里通义万相 3.0，原生 30 秒时长，最多 20 个素材参考生成，支持文档和网页解析，自带音效。
description: "Wan 3.0 在 Nomi 中的能力与实战指南：AA-Video-Editing #1（1,217 Elo）、T2V #3（1,171 Elo）、2–30 秒音画同步与 20 份全能参考。"
verdict: "2026 年 12 月 AA-Video-Editing v1.2 榜首（#1 · 1,217 ± 9 Elo）且 AA-Video-T2V v2.1 排名 #3（1,171 ± 11 Elo），提供 2–30 秒原生音画同步与 20 份多模态参考；最高 1080P/30fps，可通过 Wan 3.0 Prime 提速试样。"
bestFor:
  - 需要稳健音画同步、多镜头叙事与高性价比 API 调度的 2–30 秒商业短片
  - 结合最多 10 张图 + 5 段视频 + 5 段音频的全能参考人物与产品一致性短片
  - 先用 480P / 720P 或 Wan 3.0 Prime（高速档）快速出样验证，再按需切 1080P 成片
notFor:
  - 最高分辨率为 1080P / 30fps，不支持原生 4K（原生 4K 请选可灵 3.0 或 Seedance 2.5）
  - 为闭源商用 API，无 Apache 2.0 开源本地权重；标准 1080P 渲染排队明显慢于 720P
  - 首尾帧（first_frame / last_frame）与全能参考模式（10 图 + 5 视频 + 5 音频）互斥；不要要求模型在画面中直接渲染长段小字
evaluation:
  - benchmark: aa-video-t2v
    date: "2026-12-12"
    rank: 3
    rankRange: [1, 4]
    elo: 1171
    ci: 11
    votes: 10123
    summary: 在 2026 年 12 月 AA 文生视频榜位列第 3（区间 1–4，10,123 样本），兼具高动态遵循度与友好调度效率。
  - benchmark: aa-video-editing
    date: "2026-12-12"
    rank: 1
    elo: 1217
    ci: 9
    votes: 11793
    summary: 在 AA 视频编辑榜位居第一（11,793 样本），领先第二名 39 Elo，局部修改与参考编辑能力突出。
  - benchmark: aa-video-i2v
    date: "2026-12-12"
    rank: 16
    rankRange: [12, 17]
    elo: 1110
    ci: 12
    votes: 8509
    summary: 图生视频榜位列第 16（8,509 样本），强项集中在文生视频与视频编辑。
  - benchmark: higgsfield-video
    date: "2026-12-12"
    rank: 5
    elo: 965.3
    ciLow: 960.1
    ciHigh: 969.5
    winRate: 50.0
    votes: 47795
    summary: 在 Higgsfield 视频盲测榜位列第 5（50.00% 胜率，47,795 票）。
cases:
  - title: 黄金时段码头英文口播一镜到底
    scenario: 精准对齐美式英语人物口播表情与海风环境底噪，保持无多余配乐干扰
    settings: 文生视频 · 16:9 · 10 秒 · 1080P · 开启声音
    prompt: |
      A 1080p single continuous shot. A woman in her mid-twenties with wavy copper-red hair and a cream knit sweater leans on the wooden rail of a pier at golden hour. She turns to the camera and says with a warm, amused expression: "Nobody filmed this. Somebody typed it." She smiles as a gentle breeze lifts her hair. Low warm sun from the left, sea softly blurred in the background, 50mm lens, shallow depth of field. Audio: her clear warm voice in American English, gentle waves against the pier, a light breeze, distant gulls. No background music.
  - title: 夜市炒面三镜连切与锅气拟音
    scenario: 通过 Shot 1 [0-6s] / Shot 2 [7-13s] / Shot 3 [14-20s] 分段组织全景、慢动作特写与人物微笑收尾
    settings: 文生视频 · 16:9 · 20 秒 · 1080P · 开启声音
    prompt: |
      A cinematic night market sequence in three shots. Shot 1 [0-6s]: Wide shot, a street food stall glows under red paper lanterns in light rain as a cook tosses noodles in a wok and a burst of flame leaps up. Shot 2 [7-13s]: Hard cut to a close-up of the wok, noodles and vegetables flipping through flames in slow motion, sparks and steam rising. Shot 3 [14-20s]: Hard cut to a medium shot, the cook slides a steaming plate across the counter toward the camera and smiles. Audio: sizzling wok, spitting oil, soft patter of rain, distant night market chatter. No background music.
  - title: 双人时装秀全能参考身份锁死
    scenario: 绑定 @Image 1 与 @Image 2 两位模特走秀，防串脸混衣
    settings: 全能参考 · adaptive · 12 秒 · 1080P
    prompt: |
      A cinematic fashion runway show. @Image 1 and @Image 2 walk side-by-side down a minimalist concrete runway, keeping each character's exact face and outfit distinct without blending. Crisp high-contrast overhead spotlighting. @Image 1 turns her head slightly left while @Image 2 gazes steadily forward. Camera tracks smoothly backward in front of them at a low angle. Audio: heavy bass electronic runway beat, synchronized heels clicking on concrete. No dialogue.
faqs:
  - q: Wan 3.0 还是像 Wan 2.1 / 2.2 一样开源权重吗？
    a: 不是。阿里巴巴从 Wan 3.0 起转向闭源商用托管 API（Model Studio 与 APIMart、Kie.ai、Runway Dev 等接入渠道）。
  - q: Wan 3.0 支持 4K 输出吗？
    a: 不支持。Wan 3.0 输出 480P、720P 和 1080P（30fps）；需要原生 4K 可改用可灵 3.0、Seedance 2.5 或 Veo 3.1。
  - q: Wan 3.0 高速档（wan-3-0-prime）有什么作用？
    a: 它拥有完全相同的 2–30 秒时长、1080P 清晰度与 10+5+5 参考能力，通过加速队列大幅缩短 1080P 成片的排队耗时。
  - q: Wan 3.0 和新出的 HappyWan 怎么选？
    a: "Wan 3.0 在 AA-Video-Editing v1.2 位居榜首（#1）且在 AA-Video-T2V v2.1 排名 #3（2–30 秒，3 家渠道可选）；如果单镜需要 30–45 秒或超过 20 份参考（最高 70 份），可以切到同门新旗舰 HappyWan。"
relatedModels:
  - happywan
  - seedance-2-5
  - magi-2
  - kling-3-0
sources:
  - title: 万相（Wan）官网 · 万相 3.0 能力介绍
    url: https://tongyi.aliyun.com/wan/
  - title: 阿里云 Model Studio 官方产品页
    url: https://www.alibabacloud.com/en/product/modelstudio
  - title: Wan 3.0 接口文档（Kie.ai）
    url: https://docs.kie.ai/market/wan/3-0-video.md
  - title: Wan 3.0 接口文档（APIMart）
    url: https://docs.apimart.ai/cn/api-reference/videos/wan3.0-video/generation
  - title: Artificial Analysis Video Text-to-Video 排行榜
    url: https://artificialanalysis.ai/video/leaderboard/text-to-video
  - title: Artificial Analysis Video Editing 排行榜
    url: https://artificialanalysis.ai/video/leaderboard/video-editing
  - title: Artificial Analysis Video Image-to-Video 排行榜
    url: https://artificialanalysis.ai/video/leaderboard/image-to-video
  - title: Higgsfield Video Arena 排行榜
    url: https://higgsfield.ai/arena/video
---

## 新在哪

- **原生 30 秒时长**：一次生成最长能到 30 秒，官方说这样能讲更完整的故事、创作自由度更大，还支持"智能时长"——不指定具体秒数，让模型自己判断。
- **全能参考，一次最多 20 个素材**：图片、视频、音频加起来最多能传 20 个，还能解析复杂文档和网页内容作参考。
- **像素级一致性**：官方说能精准还原参考细节，面向要交付的生产场景提升确定性，不是"大致像"而是"细节对得上"。
- **沉浸式视听体验和精准视频编辑**：官方强调这一版在真实感、画面质感、音效上全面提升，还支持用指令或参考对已有视频做精准编辑。

## 适合做什么

- 需要讲完整故事的稍长短片：原生 30 秒，不用像有些模型那样分段再拼接。
- 品牌、产品类素材，需要参考细节被精准还原的场景。
- 已经有一段视频，想用文字指令或参考素材做局部修改，而不是整条重新生成。

## 提示词要点

- **提示词上限很宽松，最多 2 万字符**，可以把场景、人物、运镜写得很具体。
- **首尾帧模式和全能参考模式不能同时用**：选了首帧/尾帧就不能再加参考图、参考视频、参考音频，两条路二选一。
- **参考视频、参考音频按段算时长**：每段 1–15 秒，加上最终输出的时长，合计不能超过 30 秒。
- **拿不准要什么比例就别选，用默认的自适应**：比例会根据参考素材自动判断，手动选反而可能和素材对不上。
- **要不要声音提前想好**：音频默认是开启的，不需要生成声音时记得主动关闭。

```text
全能参考，自适应比例，1080P，20 秒。
参考图 1 里的女孩全程保持同一张脸、同一套白色连衣裙。
参考视频 1 提供运镜节奏：缓慢横移接近，再匀速环绕一周。
清晨的花园，阳光透过树叶洒下光斑，她在花丛间穿行，最后停在一棵樱花树下抬头微笑。
声音：鸟鸣、微风吹动树叶、远处的风铃。
```

## 已知限制

- 首帧/尾帧模式不能和全能参考模式一起用，两者互斥。
- NSFW 内容过滤默认关闭，官方文档也提示过滤效果不保证，需要自己留意内容合规。
- 参考视频、参考图片对分辨率和文件大小有要求（像素、宽高比、文件体积都有上限），素材不合规会直接影响能不能用。
