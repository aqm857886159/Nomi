---
model: happywan
name: HappyWan
maker: 阿里巴巴 ATH 实验室
released: "2026-12-07"
checkedAt: "2026-12-12"
headline: 阿里 ATH 实验室音视频生成模型，支持单次最长 45 秒出片、50 图 + 10 视频 + 10 音频全能参考与多语种原生声音。
description: "HappyWan 在 Nomi 中的全能能力指南：45 秒单遍生成上限、70 份多模态参考、Higgsfield Arena #1 评测与分段提示词模板。"
verdict: "具备商用视频模型中罕见的 45 秒单次上限与 70 份多模态参考能力（50 图 + 10 视频 + 10 音频），在 Higgsfield Video Arena 盲测榜登顶 #1，适合多段故事与强 IP 一致性短片。"
bestFor:
  - 30–45 秒完整多镜头小故事与迷你品牌广告一次直出，减少手动拼接
  - 需要同时绑定大量角色设定图、参考视频运镜和参考音频（共 70 份）的重度 IP 工作流
  - 在 Nomi 里先用 HappyWan Prime 480P/720P 快速试样，定稿后切 HappyWan 1080P 出正片
notFor:
  - 截至 2026-12-12 暂无 Artificial Analysis（AA-Video-T2V / I2V v2.1）官方收录，请勿把 Higgsfield 榜单得分直接跨榜类比
  - 长达 30–45 秒不写时间分段（0–8s / 8–20s）或「one continuous shot, no cuts」时，模型容易自发插入跳切或字幕
  - Nomi 已接全六种模式（文生、首帧、首尾帧、全能参考、视频编辑、视频续写）与返回尾帧开关；编辑和续写仅支持 adaptive 比例，续写模式不可传参考音频，官方不支持自定义整数 seed
evaluation:
  - benchmark: higgsfield-video
    date: "2026-12-12"
    rank: 1
    elo: 1202.6
    ciLow: 1196.7
    ciHigh: 1208.0
    winRate: 67.97
    votes: 43858
    variant: Black Falcon
    summary: 截至 2026-12-12 在 43,858 次盲测投票中稳居第一，领先第二名 Seedance 2.5（1,143.6 Elo）达 59.0 分。
  - benchmark: aa-video-t2v
    date: "2026-12-12"
    status: unlisted
    summary: 截至 2026-12-12 尚未收录进 AA-Video-T2V v2.1 公开榜，建议结合官方模型文档与 Prime 样片实测评估。
  - benchmark: aa-video-i2v
    date: "2026-12-12"
    status: unlisted
    summary: 截至 2026-12-12 尚未收录进 AA-Video-I2V v2.1 公开榜。
cases:
  - title: 一镜到底餐车人物口播广告（无跳切）
    scenario: 锁定单机位不切镜，用 { } 标环境拟音、引号标清晰人声台词
    settings: 文生视频 · 16:9 · 12 秒 · 1080P · 开启音频
    prompt: |
      A woman in her 30s with dark curly hair tied up in a red bandana and a white apron leans out of a mint-green food truck window, holding a paper boat of fish tacos toward the camera with a wide grin. Close mid-shot at eye level, steady handheld drift. Warm morning sunlight, shallow depth of field. One continuous shot, no cuts. Sound: {muffled street chatter, distant traffic}, her voice warm and quick: "Fresh catch every morning, come hungry!" No background music, no subtitles.
  - title: 20 秒户外徒步双段叙事（时间分段）
    scenario: 用明确 0–8s / 8–20s 分段控制镜头切换节奏，防止模型随机跳切
    settings: 文生视频 · 16:9 · 20 秒 · 1080P · 开启音频
    prompt: |
      0-8s: A trail runner in a neon windbreaker jogs steadily along a narrow cliffside path at sunrise; medium tracking shot moving beside her. Sound: {rhythmic heavy breathing, loose gravel crunching underfoot}. 8-20s: She slows to a walk, stops at a weathered wooden railing, and looks out over a foggy mountain valley; slow push-in close-up shot. Sound: {wind howling softly, distant bird calls}. No background music.
  - title: 70 份全能参考角色与运镜锁定
    scenario: 显式分配图片（角色/服装）与视频（推轨速度）各自负责的约束维度
    settings: 全能参考 · adaptive · 10 秒 · 1080P
    prompt: |
      [Reference Mapping] Image 1 defines the cybernetic courier's jacket and face; Video 1 defines the forward dolly speed only. [Setup] Rainy Neo-Seoul overpass at dusk, wet concrete reflections, cool cyan lighting. 0-10s: Courier walks briskly toward camera through light mist, medium full shot. Sound: {wet footsteps on concrete, distant highway hum}. No background music, no subtitles.
faqs:
  - q: HappyWan 和 HappyWan Prime 在 Nomi 里有什么区别？
    a: 两者共享相同的 2–45 秒时长上限、480P/720P/1080P 清晰度、原生声音和 70 份参考素材上限；HappyWan 为标准队列，HappyWan Prime 为加速队列，适合先用 480P/720P 快速试稿。
  - q: 怎么防止 HappyWan 自己乱切镜头或往画面里加字幕、配乐？
    a: 想要一镜到底时写明「One continuous shot, no cuts」，多段剧情则明确标出 0–8s、8–20s 等时间区间，并在末尾加上「No background music, no subtitles」。
  - q: HappyWan 提示词里怎么区分对白和音效？
    a: 说话台词建议放在引号或「 」中并写清语气，环境声和拟音放进大括号 { } 内（如 {heavy rain on glass}），可降低串音概率。
  - q: Nomi 的 HappyWan 最多能传多少参考素材？
    a: 在全能参考模式下，最多支持 50 张参考图、10 段参考视频和 10 段参考音频（共 70 份素材）；首帧/首尾帧模式则自动跟随输入帧比例。
relatedModels:
  - happywan-prime
  - magi-2
  - seedance-2-5
  - wan-3-0
sources:
  - title: 阿里云 Model Studio 官方产品页（通义万相 / HappyWan）
    url: https://www.alibabacloud.com/en/product/modelstudio
  - title: HappyWan 官方仓库与能力说明（AlibabaCloud-Official GitHub）
    url: https://github.com/AlibabaCloud-Official/HappyWan
  - title: HappyWan 提示词官方指南（Alibaba Cloud Model Studio）
    url: https://www.alibabacloud.com/help/en/model-studio/happywan-video-generation-prompt-guide
  - title: HappyWan 接口文档（APIMart，2026-12-12 核）
    url: https://docs.apimart.ai/en/api-reference/videos/happywan/generation.md
  - title: Higgsfield Video Arena 排行榜
    url: https://higgsfield.ai/arena/video
---

## 新在哪

- **通义万相与 HappyHorse 合流后的新旗舰**：阿里巴巴 ATH 多模态生成实验室于 2026 年 12 月 7–8 日发布（曾以代号 `"Black Falcon"` 参加盲测）。
- **单次 45 秒行业高上限**：支持 2 到 45 秒连续视频输出（480P / 720P / 1080P @ 24fps），在需要完整叙事起承转合的片子里减少二次剪辑拼接。
- **70 份全能参考素材**：全能参考模式可一次传入最多 50 张图片、10 段视频和 10 段音频，并内置数十种语言与方言的同步人声、配乐与拟音生成。

## 适合做什么

- 20–45 秒的完整故事片段、带旁白的产品演示片与连续品牌小短片。
- 需要大量角色多角度定妆照、场景风格图与运镜参考视频协同约束的系列剧集。
- 与 HappyWan Prime 搭配形成「480P 快速定稿 → 1080P 终稿交付」工作流。

## 提示词要点

- **单镜或分段必须显式声明**：一镜到底写 `One continuous shot, no cuts`；多镜头写 `0-8s:`、`8-20s:` 时间戳范围。
- **人声与拟音用标点隔离**：台词用引号与语气修饰，声效用 `{ }` 括起来。
- **明确关闭多余字幕和配乐**：需要干净干声与无字画面时在末尾加上 `No background music, no subtitles`。

```text
0-8s: Wide tracking shot moving beside a cyclist climbing a misty alpine road at sunrise. Sound: {steady breathing, bicycle chain ticking, tires rolling over damp asphalt}. 8-18s: Medium close-up as she crests the summit and pauses beside a wooden signpost looking down at the clouds below. Sound: {mountain wind rushing softly, distant cowbells}. One smooth transition, no background music, no subtitles.
```

## 已知限制

- 手指与小物件近距离复杂交互偶发轻微形变，建议近景避开高频手指特写。
- Nomi 内置通道已支持文生、首帧、首尾帧、全能参考、视频编辑（`edit`，固定 `adaptive` 并省略固定时长）与视频续写（`extend`，固定 `adaptive` 且不传参考音频）以及 `return_last_frame`；首帧/首尾帧与全能参考不可混用，且官方不支持自定义整数 `seed`。
- 最高输出清晰度为 `1080P`（无原生 4K），4K 交付需配合 Kling 3.0 或 Seedance 2.5。
