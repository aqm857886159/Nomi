---
model: magi-2
name: MAGI-2
maker: Sand AI
released: "2026-11-24"
checkedAt: "2026-12-12"
headline: Sand AI 统一音视频大模型，支持单次 4–30 秒 1080p 连续出片、原生同步声效与首尾帧过渡。
description: MAGI-2 在 Nomi 中的能力与提示词指南：4–30 秒单遍 1080p 出片、AA-Video-I2V v2.1 榜首（#1 · 1,158 Elo）、首尾帧规则与可复制时间轴脚本。
verdict: "擅长 15–30 秒连续长镜头、首尾帧过渡与多资产全能参考，原生同出拟音与环境声；AA-Video-I2V v2.1 排名 #1（1,158 ± 13 Elo），Nomi 中支持文生视频、首尾帧与全能参考（10 图 + 5 视频 + 5 音频）。"
bestFor:
  - 15–30 秒单遍连续长镜头叙事，需要同步拟音、环境声底与人物情绪节奏
  - 基于首帧或首尾两张关键帧的平滑过渡、光影演变与物理驱动变换镜头
  - 追求 1080p / 25fps 细粒度画质与清晰物体动态连续性的广告特写
notFor:
  - APIMart 通道目前未开放视频编辑（edit）与视频续写（extend），且仅支持 1080p 输出清晰度
  - 图生视频模式不接受 21:9 画幅（21:9 仅限纯文生视频；图生请选 auto / 16:9 / 9:16 / 1:1 / 4:3 / 3:4）
  - 不按时间码分段或写多套相互冲突的运镜指令，20–30 秒长镜容易在后半段发生道具漂移；未写明「no background music」时模型常自带配乐
evaluation:
  - benchmark: aa-video-i2v
    date: "2026-12-12"
    rank: 1
    rankRange: [1, 3]
    elo: 1158
    ci: 13
    votes: 6870
    summary: 图生视频总榜排名第一，适合由清晰关键帧启动连续长镜头。
  - benchmark: aa-video-t2v
    date: "2026-12-12"
    rank: 7
    rankRange: [5, 12]
    elo: 1150
    ci: 12
    votes: 6326
    summary: 文生视频与同代旗舰 Seedance 2.5（1,150 ± 11 Elo）处于同一梯队，具备统一音画解码优势。
  - benchmark: higgsfield-video
    date: "2026-12-12"
    rank: 4
    elo: 1036.6
    ciLow: 1032.3
    ciHigh: 1041.4
    winRate: 50.12
    votes: 47797
    summary: 在 Higgsfield 视频盲测榜位列第 4（胜率 50.12%），长镜头运动与声画同步表现稳定。
cases:
  - title: 25 秒赛博夜市单镜头长拍
    scenario: 使用精确时间码与单一匀速横向推轨，拍出带环境拟音的连贯夜景戏
    settings: 文生视频 · 16:9 · 25 秒 · 1080p · 开启声音
    prompt: |
      A 25-second continuous long take inside a dimly lit, rain-streaked cyberpunk ramen shop. Subject: A weary detective in a worn tan trench coat seated at a wooden counter. Action timeline: At 00:00, he stares down at a steaming bowl of noodles; at 00:08, he lifts a ceramic spoon, takes a slow sip, and sighs quietly; at 00:18, he turns his head slowly toward the neon-lit window as a patrol siren passes outside. Camera: Medium close-up, 50mm lens, slow lateral dolly track right holding steady framing. Lighting: Moody neon magenta and cyan rim light mixed with warm overhead tungsten. Sound: Soft bubbling broth, clinking ceramic spoon, heavy rain on glass, distant siren rising and fading, no background music.
  - title: 物理驱动炭火铁灯特写
    scenario: 用真实的物理变化过程代替笼统“魔法特效”，先以 4–6 秒验证逻辑
    settings: 文生视频 · 16:9 · 6 秒 · 1080p · 开启声音
    prompt: |
      Medium shot on a dark volcanic beach at dusk. A blackened iron lantern resting on wet sand slowly heats from within; glowing orange embers crawl outward across the metal seams, sending thin ribbons of white smoke and tiny sparks rising into the sea breeze. Camera: Locked-off tripod, slight shallow depth of field. Sound: Crackling embers, low ocean surf, wind hiss, no music.
  - title: 首尾帧定格产品微距变焦
    scenario: 用清晰首帧与尾帧锁定品牌瓶身构图，实现受控光影推进
    settings: 图生视频（首尾帧）· auto · 8 秒 · 开启声音
    prompt: |
      Cinematic macro product shot transitioning smoothly from the first frame to the ending frame. From 00:00 to 00:04, cold studio water mist drifts across the dark glass bottle; at 00:05, crisp morning sunbeams sweep across the label typography and droplets condense along the neck. Camera: Slow locked-off dolly push-in. Sound: Subtle glass water droplet chime, quiet studio room tone, no background music.
faqs:
  - q: MAGI-2 单次最长能生成多少秒、什么清晰度？
    a: 单次连续生成支持 4 到 30 秒，固定输出原生 1080p / 25fps（Nomi 通道默认即 1080p，无需单独再选分辨率）。
  - q: 为什么只写了音效要求，MAGI-2 还是加上了背景配乐？
    a: MAGI-2 采用统一的 480B MoE 音视频联合骨干网络，声音与画面同遍生成；如果只需要纯粹环境声或台词，请在提示词末尾明确加上「no background music」。
  - q: 怎么避免 20–30 秒长镜头出现人物或道具漂移？
    a: 使用 00:00、00:08 等明确时间码分段推进动作，每次生成只保留一种单一明确的摄影机运动，并先用 4–6 秒跑通测试再拉长到 25–30 秒。
  - q: Nomi 里的 MAGI-2 支持多图/多视频参考和 21:9 图生吗？
    a: Nomi 已为 MAGI-2 开放文生视频（含 21:9）、首尾帧图生视频（支持 auto、16:9、9:16、1:1、4:3、3:4，不支持 21:9）以及全能参考模式（最多 10 张参考图、5 段参考视频与 5 段参考音频，支持 21:9），并开放提示词增强、种子与审核开关；APIMart 通道目前未开放 edit 与 extend 模式。
relatedModels:
  - happywan
  - seedance-2-5
  - wan-3-0
  - kling-3-0
sources:
  - title: Sand AI 官方发布博客（MAGI-2，2026-11-24）
    url: https://sand.ai/blog/magi-2/
  - title: MAGI-2 接口文档（APIMart，2026-12-12 核）
    url: https://docs.apimart.ai/en/api-reference/videos/magi-2/generation.md
  - title: Artificial Analysis Video Text-to-Video 排行榜
    url: https://artificialanalysis.ai/video/leaderboard/text-to-video
  - title: Artificial Analysis Video Image-to-Video 排行榜
    url: https://artificialanalysis.ai/video/leaderboard/image-to-video
  - title: Higgsfield Video Arena 排行榜
    url: https://higgsfield.ai/arena/video
---

## 新在哪

- **480B 统一音视频 MoE 架构**：Sand AI 于 2026 年 11 月 24 日发布，将画面、对白口型、拟音 SFX 与环境声底收进同一个骨干模型一次联合解码。
- **单次 4–30 秒原生 1080p / 25fps**：不需要分段拼接即可拍出 30 秒完整叙事镜头，并保持文字、人脸和暗部颗粒的细粒度稳定。
- **首尾帧稳健过渡**：在 AA-Video-I2V v2.1 榜单排名 #1（1,158 ± 13 Elo），配合关键帧首尾约束时镜头衔接非常自然。

## 适合做什么

- 需要 15–30 秒连贯调度、细腻光影演变与真实拟音的电影长镜头片段。
- 已有高定稿关键帧（如 Nano Banana 3 出图），想通过首尾帧驱动一段受控运镜与光影变化的商业镜头。
- 广告微距特写与强物理逻辑渐变画面。

## 提示词要点

- **时间码分段写动作**：按 `00:00`、`00:08`、`00:18` 列出节奏节点，单镜只给一种主运镜。
- **先跑 4–6 秒低成本短试**：确认物理动作与构图后再拉长到 20–30 秒。
- **明确排除背景配乐**：不想要自动铺底音乐时务必写上 `no background music`。

```text
Cinematic product commercial, macro close-up on wet dark slate. Action timeline: From 00:00 to 00:04, a matte black espresso cup sits still while faint steam rises; at 00:05, warm golden morning sunlight cuts diagonally across the rim. Camera: Locked-off macro shot with a slow rack focus onto the rising steam. Sound: Soft ceramic warmth, quiet room tone, no background music.
```

## 已知限制

- Nomi 内置 `magi-2` 通道已覆盖文生视频、首尾帧图生视频与全能参考（最多 10 图 + 5 视频 + 5 音频），并提供 `enhance_prompt`（默认不强切 SandBase）、`seed` 与 `nsfw_check`；APIMart 通道目前未开放视频编辑（`edit`）与视频续写（`extend`）。
- 图生视频模式不支持 `21:9` 画幅；输出固定为 `1080p`，不支持 `4K` 输出。
- 极高速剧烈动作或未分段的长镜仍可能出现时空连续性撕裂。
