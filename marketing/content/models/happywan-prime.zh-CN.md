---
model: happywan prime
name: HappyWan Prime
maker: 阿里巴巴 ATH 实验室
released: "2026-12-07"
checkedAt: "2026-12-12"
headline: HappyWan 的加速推理档位，保留 2–45 秒时长、1080P 清晰度与 70 份全能参考能力，主打快速出样与分镜迭代。
description: HappyWan Prime 在 Nomi 中的能力与定位：与标准版相同的 45 秒上限与 70 素材参考，专注 480P/720P/1080P 快速验证运镜与节奏。
verdict: 与 HappyWan 拥有完全一致的 2–45 秒上限、1080P 分辨率和 70 份全能参考槽位，通过加速推理队列大幅缩短首轮试拍与分镜卡点等待时间。
bestFor:
  - 分镜测试阶段用 480P / 720P 快速验证 20–45 秒分段节奏、转场时机与多参考绑定效果
  - 同一提示词同时批量生成多版运镜变体进行画布比选
  - 对交付响应速度要求高于单镜排队成本的日常短视频创作
notFor:
  - 截至 2026-12-12 暂无 Artificial Analysis AA-Video v2.1 单独榜单条目
  - 与 HappyWan 标准版相比推理队列单价档位不同，跑通后若追求批量 1080P 成本平衡可切回 HappyWan 标准版
  - 不写时间码分段仍可能出现自发跳切或自动叠字幕
evaluation:
  - benchmark: higgsfield-video
    date: "2026-12-12"
    rank: 1
    elo: 1202.6
    ciLow: 1196.7
    ciHigh: 1208.0
    winRate: 67.97
    votes: 43858
    variant: 同源基座 HappyWan
    summary: 同代基座 HappyWan 截至 2026-12-12 在盲测榜位列第一；Prime 为同一模型的加速推理通道，暂无单独拆榜数据。
  - benchmark: aa-video-t2v
    date: "2026-12-12"
    status: unlisted
    summary: 截至 2026-12-12 HappyWan 与 Prime 均尚未收录进 AA-Video-T2V v2.1 公开榜。
cases:
  - title: 480P 多参考快速动效预演
    scenario: 在提交 1080P 成片前，用 Prime 加速档快速验证 10 秒角色走位与摄影机速度
    settings: 全能参考 · adaptive · 10 秒 · 480P
    prompt: |
      [Reference Mapping] Image 1 locks the explorer's weathered parka and backpack; Video 1 sets the gentle handheld follow speed only. 0-10s: Explorer steps through misty pine forest toward a glowing cabin window, medium rear tracking shot. Sound: {boots crunching pine needles, soft wind through branches}. One continuous shot, no background music, no subtitles.
  - title: 双段产品开箱快试脚本
    scenario: 验证 15 秒内两段镜头的衔接与配音自然度
    settings: 文生视频 · 9:16 · 15 秒 · 720P · 开启音频
    prompt: |
      0-6s: Close-up overhead shot on a clean light-oak desk as hands unbox a matte slate-blue mechanical keyboard; crisp studio lighting. Sound: {cardboard sliding open, crisp tactile click}. 6-15s: Cut to low 45-degree angle typing test, warm morning light across the keycaps. Sound: {deep thocky mechanical keystrokes}, voiceover cheerful: "Built for all-day flow." No background music, no subtitles.
faqs:
  - q: HappyWan Prime 和 HappyWan 出片能力有区别吗？
    a: 模型参数、2–45 秒时长上限、480P/720P/1080P 清晰度、50+10+10 参考上限与原生音画能力完全一致，区别仅在于 Prime 走加速推理通道，等待时间显著缩短。
  - q: 推荐怎么配合使用 HappyWan 和 HappyWan Prime？
    a: 在 Nomi 画布里先用 HappyWan Prime 选 480P 或 720P 快速跑通运镜、口播和参考映射；提示词定稿后既可直接用 Prime 切 1080P，也可切到 HappyWan 标准版渲染终稿。
relatedModels:
  - happywan
  - wan-3-0
  - seedance-2-5
  - magi-2
sources:
  - title: HappyWan 接口文档（APIMart，覆盖 happywan 与 happywan-prime）
    url: https://docs.apimart.ai/en/api-reference/videos/happywan/generation.md
  - title: 阿里云 Model Studio 官方产品页
    url: https://www.alibabacloud.com/en/product/modelstudio
  - title: HappyWan 官方仓库与能力说明（AlibabaCloud-Official GitHub）
    url: https://github.com/AlibabaCloud-Official/HappyWan
  - title: Higgsfield Video Arena 排行榜
    url: https://higgsfield.ai/arena/video
---

## 新在哪

- **与标准版对齐的加速通道**：保留 HappyWan 全部 2–45 秒单遍生成、原生数十种语言与方言音画同步与 70 份全能参考能力，只将调度切入更快响应的 Prime 队列。
- **开箱支持六档生成方式**：纯文生、单图首帧、首尾帧、50 图 + 10 视频 + 10 音频全能参考，以及视频编辑（`edit`）与视频续写（`extend`）在 Nomi 中全部直接可用。
- **可控水印、返回尾帧与审核开关**：内置 `480P`、`720P`、`1080P`、`return_last_frame`、默认关闭水印开关与提交前审核开关。

## 适合做什么

- 在分镜卡点与镜头走位阶段快速出 480P/720P 样片验证构图和节奏。
- 同屏派生多个多参考变体进行 A/B 筛选。
- 对交片时效敏感、需要更快出图反馈的日常商业短视频。

## 提示词要点

- **直接复用 HappyWan 提示词规范**：单镜加 `One continuous shot, no cuts`，多镜写 `0-6s:` / `6-15s:` 时间区间。
- **先降分辨率试节奏**：Prime 配 `480P` 验证动作和参考绑定，确定后再升到 `1080P`。
- **台词引号、拟音大括号**：用 `{ }` 隔离拟音，末尾加 `No background music, no subtitles`。

```text
0-7s: Medium shot inside a quiet pottery studio, warm afternoon sunbeams hitting a spinning clay wheel as artisan hands shape a tall ceramic vase. Sound: {wet clay sliding softly, low electric wheel hum}. 7-14s: Slow push-in close-up on the smooth rim forming cleanly. One continuous shot, no cuts, no background music, no subtitles.
```

## 已知限制

- 与 HappyWan 标准版相同，最高支持 `1080P`，暂未开放原生 `4K`。
- 首帧/首尾帧模式不可与全能参考混用；视频编辑（`edit`）与视频续写（`extend`）固定使用 `adaptive` 比例且续写模式不传参考音频，官方亦不支持自定义整数 `seed`。
- Prime 加速档按加速渠道计费单价档位运行，批量出长片建议对比标准版权衡耗时。
