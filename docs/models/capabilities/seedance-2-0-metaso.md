# Seedance 2.0 · 秘塔 AI 能力表

- archetype: seedance-2.0-metaso
- vendor: metaso
- [秘塔视频协议](https://metaso.cn/minimax-h3/api-docs/llms.txt)（2027-01-02）。单尾帧仅 HappyWan 明示。秘塔仅为 2.5 标注纯音频，2.0 的搭配条件沿用[同型号参考音频规则](https://docs.apimart.ai/en/api-reference/videos/seedance-2-0/generation)。

| 项 | 文档原文 | 去处 | 落点 / 原因 |
| - | - | - | - |
| 文生视频 | `至少包含 1 条非空 text 项` | 露出 | `mode:t2v` `prompt:t2v=required` |
| 首帧 | `first_frame` | 露出 | `mode:first` `prompt:first=required` `input:first/first_frame:1:first_frame_url` |
| 首尾帧 | `first_frame/last_frame` | 露出 | `mode:firstlast` `prompt:firstlast=required` `input:firstlast/first_frame:1:first_frame_url` `input:firstlast/last_frame:1:last_frame_url` |
| 多模态参考 | `可组合首尾帧图片，或参考图/视频/音频` | 露出 | `mode:ref` `prompt:ref=required` `total:ref=15` |
| 图与视频 | `图 ≤ 9、视频 ≤ 3(≤15s)` | 露出 | `input:ref/image_ref:9:reference_image_urls` `input:ref/video_ref:3:reference_video_urls` |
| 音频 | `音频 ≤ 3(≤15s)` · APIMart `Reference audio must be used together with reference images or reference videos` | 露出 | `input:ref/audio_ref:3:reference_audio_urls` `requires:ref/audio_ref=image_ref\|video_ref` |
| 画幅 ratio | `纯文生视频请传明确比例（如 16:9），图生/参考生视频推荐 adaptive` | 露出 | `param:t2v/aspect_ratio=21:9,16:9,4:3,1:1,3:4,9:16@16:9` `param:first+firstlast+ref/aspect_ratio=adaptive,21:9,16:9,4:3,1:1,3:4,9:16@adaptive` |
| 清晰度 | `seedance-2.0` · `480p, 720p, 1080p, 4k` | 露出 | `param:*/resolution=480p,720p,1080p,4k@720p` |
| 时长 | `4–15（2.5 为 4–30）` | 露出 | `param:*/duration=4..15@5` |
| 声音开关 generate_audio | `model_parameters.generate_audio · boolean · 默认 true · 是否生成伴随音频` | 露出 | `param:*/generate_audio=bool@true` |
| 随机数种子 seed | `model_parameters.seed · integer · 随机数种子` | 露出 | `param:*/seed` |
| 提取尾帧 generate_tail_frame | `为 true 时任务完成后额外生成尾帧 JPEG` | 露出 | `param:*/return_last_frame=bool@false` |
| model、content 和 model_parameters | `Seedance 模型 ID` · `多模态对象数组` · `扩展参数对象` | 不露出 | `reason:管道` |
| 输出格式 output_format | `仅 seedance-2.5 支持，Seedance 2.0 系列请省略` | 不露出 | `absent:output_format` `reason:模型无效` |
| 回调 callback_url | `异步完成回调地址` | 不露出 | `absent:callback_url` `reason:管道` |
| 水印 aigc_watermark | `aigc_watermark 请省略或传 false` | 不露出 | `absent:watermark` `reason:模型无效` |
