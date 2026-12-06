# Veo 3.1 Quality Official · APIMart 能力表

- archetype: veo3.1-quality-official
- vendor: apimart
- 文档：[APIMart 请求参数](https://docs.apimart.ai/en/api-reference/videos/veo3/generation-official.md)（2026-12-06 核对）

| 项 | 文档原文 | 去处 | 落点 / 原因 |
| - | - | - | - |
| model | Video generation model name | 不露出 | `reason:管道` |
| nsfw_check | Whether to run content moderation before submitting the video task. | 替创作者定 | `absent:nsfw_check` `source:出处未找到` |
| 文生视频 | no images for text-to-video | 露出 | `mode:t2v` `prompt:t2v=required` |
| 图生视频 | images for image-to-video | 露出 | `mode:i2v` `prompt:i2v=required` |
| first_frame_image | First frame image URL for image-to-video generation | 露出 | `slot:i2v/first_frame:1:first_frame_image` |
| last_frame_image | Last frame image URL for image-to-video generation | 露出 | `slot:i2v/last_frame:1:last_frame_image` |
| duration | Recommended values: `4` / `6` / `8` | 露出 | `param:*/duration=4,6,8@8` |
| aspect_ratio | Video aspect ratio | 露出 | `param:*/aspect_ratio=16:9,9:16@16:9` |
| resolution | `4K` - Ultra high definition | 露出 | `param:*/resolution=720p,1080p,4K@720p` |
| generate_audio | Whether to generate audio track | 露出 | `param:*/generate_audio=bool@false` |
| negative_prompt | Negative prompt to exclude unwanted content | 替创作者定 | `absent:negative_prompt` `source:出处未找到` |
| seed | Random seed for reproducing generation results | 替创作者定 | `absent:seed` `source:出处未找到` |
| person_generation | Person generation policy | 替创作者定 | `absent:person_generation` `source:出处未找到` |
| resize_mode | Image resize strategy (effective for image-to-video) | 替创作者定 | `absent:resize_mode` `source:出处未找到` |
| sample_count | Number of samples to generate (1-4) | 待定 | `pending:需要多结果的展示与计费` |
| enhance_prompt | This parameter can only be set to `true`. | 不露出 | `absent:enhance_prompt` `reason:模型无效` |
