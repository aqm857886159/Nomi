---
model: veo 3.1
name: Veo 3.1
maker: 谷歌 DeepMind
released: "2025-10-15"
checkedAt: "2026-12-12"
headline: 谷歌 DeepMind 的视频模型，生成时自带同步音效和对白，能用参考图和场景续接把片段接到一分钟以上。
description: Veo 3.1 在 Nomi 中的能力与实战指南：Ingredients 3 图参考、原生 9:16 竖屏、48kHz 立体声、AA-Video v2.1 评测与谷歌五段提示词公式。
verdict: 主打写实皮肤质感、自然日光物理与原生 9:16 竖屏 Ingredients to Video（3 图参考），适合与 Nano Banana 系列出图衔接制作 4–8 秒高拟真广告与短片镜头。
bestFor:
  - 9:16 原生竖屏短视频广告，用 Ingredients to Video 绑定角色、商品和环境三张参考图
  - 写实人物肤色、户外黄金时段自然光影与 48kHz 立体声环境音景
  - 先在 Nano Banana 3 / Nano Banana Pro 出定妆图，再交给 Veo 3.1 做动态演绎的 Nomi 标准链路
notFor:
  - 单遍生成最长仅 8 秒（Nomi 里 `veo-3-1` 的 APIMart 路由固定为 8 秒且声音只在 RunningHub 通道开放；如需原生 4/6/8 秒开关声音请切换 `veo3-1-fast-official`）
  - 最多 3 张参考图，不支持参考视频或参考音频文件
  - 单条 8 秒提示词只能安排一个主体动作和一种运镜，动作堆叠容易引发画面融合错乱
evaluation:
  - benchmark: aa-video-t2v
    date: "2026-12-12"
    rank: 31
    rankRange: [30, 32]
    elo: 963
    ci: 12
    votes: 7322
    summary: 在 30 秒新生代长视频榜上分数低于 Wan 3.0 与 Seedance 2.5，但在 4–8 秒写实光影、原生 9:16 与 48kHz 音频上依然表现突出。
  - benchmark: aa-video-i2v
    date: "2026-12-12"
    rank: 32
    elo: 950
    ci: 13
    votes: 6662
    summary: 图生视频榜位列第 32（6,662 样本），更适合配合 Ingredients 3 图参考做短镜写实广告。
cases:
  - title: 五段公式赛博夜景跟拍
    scenario: 遵循谷歌「运镜 + 主体 + 动作 + 场景 + 风格音景」五段结构，保证霓虹湿滑地面反射真实
    settings: 文生视频 · 16:9 · 8 秒 · 1080p
    prompt: |
      Medium tracking shot, a woman in a silver raincoat moving through a neon market alley, glancing back over her shoulder as paper lanterns sway above her. Wet pavement, crowded night market, reflective surfaces, cool magenta-blue lighting, atmospheric cyberpunk realism. Audio: distant chatter, rain, scooter hum.
  - title: Ingredients 3 图竖屏护肤品广告
    scenario: 将模特（图 1）、玻璃瓶（图 2）与清晨石板浴室（图 3）融合成 9:16 竖屏广告
    settings: 参考图 · 9:16 · 8 秒 · 1080p
    prompt: |
      Close-up macro shot transitioning to medium portrait, the minimalist glass skincare bottle resting on wet slate with water droplets sliding down as soft morning sunlight breaks through. Clean editorial commercial feel, high-end beauty aesthetic. Audio: subtle water drip, soft atmospheric room tone.
  - title: 首尾帧晨光到暮色平滑过渡
    scenario: 用首帧正午木桌与尾帧暮色蓝调锁定商品杯子位置，让光线自然流转
    settings: 首尾帧 · 16:9 · 8 秒 · 1080p
    prompt: |
      Slow locked-off overhead shot as warm golden afternoon sunlight sweeps across the wooden table into cool twilight blue hour, the ceramic mug steaming gently throughout. Shallow depth of field, natural physics. Audio: quiet evening breeze, subtle porcelain clink.
faqs:
  - q: Veo 3.1 里的 Ingredients to Video 是什么？
    a: 允许一次上传最多 3 张参考图（例如人物、商品、环境背景），在 4–8 秒横屏或原生 9:16 竖屏片段里保持角色和物体外观一致。
  - q: 需要把 "4k, 16:9, 8 seconds" 写进 Veo 3.1 提示词里吗？
    a: 谷歌官方建议把清晰度、画幅与时长留给 Nomi 界面参数控制，提示词正文专注描述运镜、主体、动作与光线。
  - q: Nomi 里 veo-3-1 和 veo3-1-fast-official 有什么区别？
    a: "veo-3-1 聚合 APIMart（固定 8 秒）与 RunningHub（支持参考图与音频）；veo3-1-fast-official 与 veo3-1-quality-official 走 APIMart 官方通道，均支持 4/6/8 秒选择与独立音频开关。"
  - q: 怎么避免 Veo 3.1 在 8 秒内出现画面扭曲或重影？
    a: 严格遵循「单镜单动作 + 单运镜」原则，不要把互相冲突的摄影机轨迹或过多人物动作塞进同一条 8 秒提示词。
relatedModels:
  - veo3-1-fast-official
  - kling-3-0
  - seedance-2-5
  - nano-banana-3
sources:
  - title: Introducing Veo 3.1 and new creative capabilities in the Gemini API（Google Developers Blog，2025-10-15）
    url: https://developers.googleblog.com/introducing-veo-3-1-and-new-creative-capabilities-in-the-gemini-api/
  - title: Veo 3.1 模型主页（Google DeepMind）
    url: https://deepmind.google/models/veo/
  - title: Veo 3.1 技术文档（Google AI for Developers，Gemini API）
    url: https://ai.google.dev/gemini-api/docs/veo
  - title: Veo 3.1 Ingredients to Video 更新（Google 官方博客，2026-01-13）
    url: https://blog.google/innovation-and-ai/technology/ai/veo-3-1-ingredients-to-video/
  - title: Ultimate prompting guide for Veo 3.1（Google Cloud Blog，2025-10-15）
    url: https://cloud.google.com/blog/products/ai-machine-learning/ultimate-prompting-guide-for-veo-3-1
  - title: Veo3.1 视频生成接口文档（Kie.ai）
    url: https://docs.kie.ai/veo3-api/generate-veo-3-video
  - title: Artificial Analysis Video Text-to-Video 排行榜
    url: https://artificialanalysis.ai/video/leaderboard/text-to-video
  - title: Artificial Analysis Video Image-to-Video 排行榜
    url: https://artificialanalysis.ai/video/leaderboard/image-to-video
---

## 新在哪

- **参考图保持一致（Ingredients to Video）**：一次最多传 3 张参考图，人物长相、风格能在好几个镜头里保持一样；2026 年 1 月的更新还让这个模式原生出 9:16 竖屏，对白和人物、背景的一致性也更好。
- **能续到一分钟以上（Scene Extension）**：不必止步于 8 秒，官方说可以不断接新片段，做到一分钟以上还保持画面连贯——每次续写加 7 秒，最多能续 20 次，但续写用的素材本身得是 720p。
- **给头尾两帧，AI 补中间（首尾帧 / Frames to Video）**：只要给开头和结尾的画面，模型会自动生成中间的运镜和过渡；3.1 之前这个模式没有声音，现在也带上同步音效了。
- **画质拉到 4K，竖屏原生支持**：除了默认的 720p，8 秒版本能出 1080p 或 4K；配合 Ingredients to Video，还能直接出 9:16 竖屏，不用再裁剪。

## 适合做什么

- 角色或产品要在好几个镜头里长一个样的片子：把参考图交给 Ingredients to Video。
- 想要比 8 秒更长、有起承转合的叙事：先出一条，再用 Scene Extension 一路接下去。
- 已经有开头和结尾两张画面，想让 AI 补中间的转场和运镜：用首尾帧模式。

## 提示词要点

- **按官方公式搭骨架**：运镜 + 主体 + 动作 + 场景 + 风格氛围，五块按顺序写，比堆形容词管用。
- **运镜和构图分开写**：推轨、跟拍、升降、航拍、慢摇属于运镜；远景、特写、大特写、低角度属于构图，两件事别混在一起写。
- **台词用引号**：要角色说话，直接写成「她说："我们该走了。"」，模型才会当成台词处理，而不是画面描述。
- **音效和环境声分开标注**：写成「音效：远处雷声」「环境音：星舰驾驶舱的低鸣」这样的标签，比笼统写「声音好听」管用。
- **排除项写成正面描述**：不写「没有人造建筑」，改写「荒凉的地面，没有房子也没有道路」——具体的画面描述比否定词好使。
- **长镜头按时间戳分段**：一条提示词里可以用 [00:00–00:03]、[00:03–00:06] 这样按秒分段，控制一个镜头内的多次运镜切换。

```text
16:9，8 秒。低角度跟拍镜头，一位穿旧皮夹克的老船长站在渔船甲板上望向远方，海风吹起他的白发。
清晨多雾的渔港，涨潮的水拍打着船身。写实怀旧风格，胶片颗粒感，冷色调晨光。
[00:00–00:03] 船长转头望向镜头。[00:03–00:06] 他抬手指向远处的灯塔。[00:06–00:08] 镜头缓缓拉远，露出整个渔港。
他说："该出海了。" 音效：海浪拍打船身、缆绳摩擦声。环境音：远处海鸥、雾角声。
空旷的甲板，没有其他船员，没有现代设备。
```

## 已知限制

- 官方明确说，自然连贯的对白（尤其是短句）还在持续优化中，有时候会出现台词不连贯的情况。
- 想要 1080p、4K 或者用参考图（Ingredients to Video），时长必须选 8 秒；4 秒、6 秒只能配默认的 720p 基础生成。
- Scene Extension 只有 Veo 3.1 和 Veo 3.1 Fast 能用，Lite 版不支持；续写时上传的素材本身也必须是 720p。
