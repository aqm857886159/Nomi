# Wan 3.0 · APIMart 能力表

- archetype: wan-3.0-apimart
- vendor: apimart
- 文档：[APIMart 请求参数](https://docs.apimart.ai/en/api-reference/videos/wan3.0-video/generation.md)（2026-12-06 核对）

| 项 | 文档原文 | 去处 | 落点 / 原因 |
| - | - | - | - |
| model | Video generation model name | 不露出 | `reason:管道` |
| nsfw_check | Whether to run content moderation before submitting the video task. | 替创作者定 | `absent:nsfw_check` `source:出处未找到` |
| 文生视频 | `prompt` only | 露出 | `mode:t2v` `prompt:t2v=required` |
| 首帧 | one item in `image_urls` (frame family) | 露出 | `mode:first` `prompt:first=optional` `fixed:first/generation_type=frame` |
| 首尾帧 | two items in `image_urls`, or `image_with_roles` with `first_frame` / `last_frame` | 露出 | `mode:firstlast` `prompt:firstlast=optional` `fixed:firstlast/generation_type=frame` |
| image_with_roles | Images with explicit roles. | 露出 | `combine:first=image_with_roles` `combine:firstlast=image_with_roles` `slot:first/first_frame:1` `slot:firstlast/first_frame:1` `slot:firstlast/last_frame:1` |
| 多模态参考 | reference images / videos / audio | 露出 | `mode:ref` `prompt:ref=optional` `fixed:ref/generation_type=reference` |
| image_urls 参考图 | Reduce to ≤10 | 露出 | `slot:ref/image_ref:10:image_urls` |
| video_urls | Reference videos, up to **5** clips | 露出 | `slot:ref/video_ref:5:video_urls` |
| audio_urls | Reference audio, up to **5** clips | 露出 | `slot:ref/audio_ref:5:audio_urls` |
| audio_url | Single reference audio (single-value form of `audio_urls`) | 不露出 | `absent:audio_url` `reason:同一件事` |
| size | Aspect ratio. `aspect_ratio` is also accepted. | 露出 | `param:t2v+ref/size=adaptive,16:9,4:3,1:1,3:4,9:16@adaptive` |
| aspect_ratio 别名 | Aspect ratio. `aspect_ratio` is also accepted. | 不露出 | `absent:aspect_ratio` `reason:同一件事` |
| 首帧和首尾帧跟随输入比例 | `adaptive` is recommended to follow the media | 替创作者定 | `absent:first/size` `absent:firstlast/size` `source:产品已定·wan30Apimart.ts` |
| 21:9 档位 | explicit ratios including `21:9` are also supported | 待用户判 | `why:现有档案未列此档，需确认是否补入` |
| resolution | Only `480P` / `720P` / `1080P` | 露出 | `param:*/resolution=480P,720P,1080P@1080P` |
| duration | `2`–`30`: fixed output length (default `5`) | 露出 | `param:*/duration=2..30@5` |
| 自动时长 | `-1`: **model decides** the duration | 露出 | `auto:*/duration=-1`（时长控件里的「自动」档，选中发 -1；估价按最长 30 秒给上限「≤」） |
| audio | Whether the output includes an audio track. | 露出 | `param:*/audio=bool@true` |
| watermark | Whether to add a watermark. | 露出 | `param:*/watermark=bool@false` |
| seed | Integer random seed: `-1` or `[0, 2147483647]`. | 露出 | `param:*/seed` |
| prompt_extend | Enable intelligent prompt rewriting. | 替创作者定 | `absent:prompt_extend` `source:出处未找到` |
| file_url | Reference document URL, at most **1**. | 待定 | `pending:需要文档参考槽` |
| link_url | Public web page URL, at most **1**. | 待定 | `pending:需要网页参考槽` |
