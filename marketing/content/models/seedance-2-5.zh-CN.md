---
model: seedance 2.5
name: Seedance 2.5
maker: 字节跳动 Seed
released: "2026-07-31"
checkedAt: "2026-12-12"
headline: 字节跳动的视频模型，一次生成最长 30 秒、带声音的多镜头片段，一次最多参考 30 张图、10 段视频、10 段音频。
description: "Seedance 2.5 在 Nomi 中的能力与实战指南：30 秒多镜头、50 份全能参考、AA-Video-I2V #2（1,156 Elo）、括号音画语法与 480p 样片试拍。"
verdict: "兼顾 50 份全能参考上限（30 图 + 10 视频 + 10 音频）与原生 4K 多镜头叙事的商用主力，在 AA-Video-I2V v2.1 位列 #2（1,156 ± 13 Elo）、Higgsfield Video Arena 位列 #2，Nomi 已打通 5 家渠道及 480p 样片模式。"
bestFor:
  - 需要把角色三视图（@Image）、运镜参考视频（@Video）与配乐音轨（@Audio）同时绑定的重参考商业短片
  - 单次 30 秒内按 [0-3s] / [3-8s] 分段推进、并用括号语法分离对白/拟音/音乐的多镜头故事
  - 先跑 Seedance 2.5（样片模式）480p 低成本校验构图，锁定提示词后再切 1080p / 4K 出正片
notFor:
  - 首尾帧（first_frame / last_frame）不能与 @Image / @Video 全能参考在同一次请求里混用
  - 超过 15–20 秒若不按时间码切分镜头，长镜头容易出现服装细节或背景物体漂移
  - 同一镜内同时塞入重叠对白和大量爆炸音效容易串音，需用 < > / { } / ( ) 分轨标注
evaluation:
  - benchmark: aa-video-i2v
    date: "2026-12-12"
    rank: 2
    rankRange: [1, 3]
    elo: 1156
    ci: 13
    votes: 8411
    summary: 在图生视频榜位列第 2（仅落后榜首 MAGI-2 两分，置信区间高度重叠），配合多图参考与关键帧起始表现稳健。
  - benchmark: aa-video-t2v
    date: "2026-12-12"
    rank: 6
    rankRange: [5, 12]
    elo: 1150
    ci: 11
    votes: 10101
    summary: 在文生视频榜位列第 6（10,101 样本），相比 2.0 在提示词遵循度与长片段衔接上提升明显。
  - benchmark: aa-video-editing
    date: "2026-12-12"
    rank: 3
    rankRange: [2, 4]
    elo: 1169
    ci: 10
    votes: 9671
    summary: 在视频编辑榜位居前三（9,671 样本），支持按时间点做局部替换与参考运镜编辑。
  - benchmark: higgsfield-video
    date: "2026-12-12"
    rank: 2
    elo: 1143.6
    ciLow: 1137.2
    ciHigh: 1151.5
    winRate: 54.42
    votes: 37271
    summary: 在 2026 年 12 月 Higgsfield 视频盲测榜稳居第 2（胜率 54.42%），仅次于 HappyWan。
cases:
  - title: 50 素材全能参考动作迁移
    scenario: 用 @Image 锁角色与新场景、用 @Video 提取武打运镜、用 @Audio 绑定配乐，忽略原视频背景
    settings: 全能参考 · 16:9 · 10 秒 · 1080p
    prompt: |
      @Image1 defines the warrior's facial features and bronze armor. @Video1 dictates the exact martial arts choreography and sweeping 180-degree camera arc, ignoring its original studio background. The scene takes place inside @Image2 (a misty bamboo courtyard at dawn). Audio: @Audio1 provides the orchestral percussion cue, paired with <bamboo leaves rustling> and <metal blade slicing air>.
  - title: 括号分轨语法多镜头雨夜戏
    scenario: 用 < > 写拟音、{ } 写台词、( ) 写配乐，让音画联合解码器清晰分轨
    settings: 文生视频 · 16:9 · 8 秒 · 1080p · 开启声音
    prompt: |
      Shot 1 [0-3s]: Static wide shot, a traveler in a matte yellow rain jacket stands on a neon-lit Tokyo street corner in pouring rain, reflective wet asphalt. Audio: <heavy rhythmic rain on fabric>, (low melancholic synth drone). Shot 2 [3-8s]: Low-angle tracking shot moving backward ahead of him as he turns into a narrow lantern alley and says calmly: {We are out of time.} Audio: <footsteps splashing in puddles>, <distant muffled sirens>.
  - title: 480p 样片预演到 4K 商业成片
    scenario: 先用 APIMart 样片模式验证推轨速度与蒸汽动态，再原词升到 4K 出正片
    settings: 文生视频 · 16:9 · 10 秒 · 480p 样片 → 4K 成片
    prompt: |
      A vintage brushed-aluminum espresso machine on a warm walnut counter in morning sunbeams. Slow orbital push-in, shallow depth of field. From 0-5s, dark crema-rich espresso pours smoothly into a pre-warmed glass; from 5-10s, steam curls upward through golden light dust motes. Audio: <high-pressure espresso extraction hiss>, <soft ceramic clink>, (warm acoustic guitar chord).
faqs:
  - q: 为什么 Seedance 2.5 里首尾帧和 @Image 参考不能一起用？
    a: 上游接口把「首尾帧插值模式」与「全能参考模式（@Image / @Video / @Audio）」设计为互斥路径；在 Nomi 里选了首尾帧后就不能再挂载多参考素材池。
  - q: Seedance 2.5 的括号音频语法怎么写？
    a: 社区和官方提示指南常使用 < > 标具体拟音 SFX、{ } 标人声台词、( ) 标背景音乐或环境底噪，帮助模型把人声和声效干净分开。
  - q: Nomi 里的 Seedance 2.5（样片模式）是干什么用的？
    a: 它是 APIMart 提供的 480p 低规格预演通道，适合在 4–30 秒长镜头出 1080p / 4K 成片之前低成本验证运镜与节奏。
  - q: Seedance 2.5 和 Wan 3.0、HappyWan 比有什么差异？
    a: Seedance 2.5 同时支持 4K 输出、5 家主流供应商切换和 50 份全能参考；Wan 3.0 最高 1080p（20 份参考）在 AA-Video-T2V v2.1 榜单略高一点；HappyWan 时长上限可达 45 秒与 70 份参考（最高 1080p）。
relatedModels:
  - happywan
  - kling-3-0
  - wan-3-0
  - magi-2
sources:
  - title: Introducing Seedance 2.5（字节跳动 Seed 官方博客，2026-07-31）
    url: https://seed.bytedance.com/en/blog/one-take-creation-flexible-referencing-introducing-seedance-2-5
  - title: Seedance 2.5 产品页（字节跳动 Seed）
    url: https://seed.bytedance.com/en/seedance2_5
  - title: Seedance 2.5 提示词指南（即梦）
    url: https://dreamina.capcut.com/seedance/seedance-2-5-prompt
  - title: Seedance 2.5 接口文档（Kie.ai）
    url: https://docs.kie.ai/market/bytedance/seedance-2-5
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

- **单次最长 30 秒**，是 2.0 的两倍，还能接着往后续写。30 秒里可以排几个前后相连的镜头，把一段小故事从交代讲到收尾。
- **参考素材多了很多**：一次最多 30 张图、10 段视频、10 段音频。人物、产品、场景、声音都可以交给它去对齐。
- **能只改一段**：按时间点指定要改的地方，不用整条重新生成；官方还提到绿幕、白模和参照视频运镜的编辑能力。
- **镜头之间更连贯**：官方说换镜头、换场景时的衔接更稳，材质、皮肤、眼睛和光影更真实。

## 适合做什么

- 30 秒以内、要有起承转合的完整小片：广告、产品展示、短剧片段。
- 角色或产品要从头到尾长一个样的片子：把参考图、参考视频、参考音频一起交给它。
- 已经出了一条，只想改一处：用局部编辑改细节，而不是整条重来。

## 提示词要点

- **先交代格式**：时长、画幅、几个镜头，比如「30 秒，16:9，四个相连的镜头」。
- **按秒分段写节奏**：0–6 秒交代，6–18 秒展开，18–26 秒高潮，26–30 秒收尾定格。
- **景别和运镜分开写**：「中近景，缓慢顺时针环绕」，别把运镜埋进一串风格词里。
- **把参考素材和人物对上号**：写清楚哪张参考图是谁、从头到尾要保持一致。
- **声音跟着动作写**：「雨声、远处的电车、行李箱扣上」，而不是「声音好听」。
- **排除项只写要紧的**：「不要换脸、不要换衣服、不要多出人」。

```text
30 秒，16:9，四个相连的镜头。参考图 1 里的女孩全程保持同一张脸、同一件黄色雨衣。
清晨的海边小镇。0–6 秒：远景，她推着自行车走下石板坡。6–18 秒：中景跟拍，她把车停在灯塔下，抬头看海。
18–26 秒：近景，海风掀起帽檐，她笑了。26–30 秒：大远景定格在灯塔和整片海湾。
声音：海浪、自行车链条、远处的海鸥。不要换脸，不要多出人物。
```

## 已知限制

- 官方说，复杂动作的物理合理性、多个主体互动时的画面稳定性，还有提升空间。
- 首尾帧和多参考不能同时用：选了首尾帧，就不能再放参考图、参考视频和参考音频。
