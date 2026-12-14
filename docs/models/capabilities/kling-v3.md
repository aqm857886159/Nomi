# 可灵 3.0 · APIMart 能力表

- archetype: kling-3.0
- vendor: apimart
- 文档：[APIMart 请求参数](https://docs.apimart.ai/en/api-reference/videos/kling-v3/generation.md)（2026-12-06 核对）

| 项 | 文档原文 | 去处 | 落点 / 原因 |
| - | - | - | - |
| model | Video generation model name | 不露出 | `reason:管道` |
| nsfw_check | Whether to run content moderation before submitting the video task. | 替创作者定 | `absent:nsfw_check` `source:出处未找到` |
| 文生视频 | no images means text-to-video | 露出 | `mode:t2v` `prompt:t2v=required` |
| 首帧 / 首尾帧 | with images means image-to-video | 露出 | `mode:i2v` `prompt:i2v=required` |
| image_urls | Maximum 2 images supported | 露出 | `slot:i2v/image_ref:2:image_urls` |
| negative_prompt | Negative prompt to exclude unwanted content | 露出 | `param:*/negative_prompt` |
| 画质（Nomi 默认 pro，API 默认 std） | **mode** `string` (default: std) | 露出 | `param:*/mode=std,pro,4k@pro` |
| 标准档 | Standard mode (720P) | 露出 | `param:*/mode` |
| 专业档 | Professional mode (1080P) | 露出 | `param:*/mode` |
| 4K 档 | `mode=4k` is supported for `kling-v3` | 露出 | `param:*/mode` |
| 时长 | Range: 3-15 (minimum 3 seconds, maximum 15 seconds) | 露出 | `param:*/duration=3..15@5` |
| 文生比例 | Video aspect ratio | 露出 | `param:t2v/aspect_ratio=16:9,9:16,1:1@16:9` |
| 图生比例由输入图决定 | `aspect_ratio` may be overridden by the actual image ratio | 替创作者定 | `absent:i2v/aspect_ratio` `source:产品已定·kling.ts` |
| audio | Whether to generate video with audio | 露出 | `param:*/audio=bool@false` |
| watermark | Whether to add watermark | 替创作者定 | `absent:watermark` `source:出处未找到` |
| multi_shot | Whether to enable multi-shot mode. | 待定 | `pending:需要逐镜生成流程` |
| shot_type | Shot split method: `customize` / `intelligence`. | 待定 | `pending:依赖多镜头方式` |
| multi_prompt | Per-shot information, such as prompt and duration. | 待定 | `pending:需要带顺序和时长的逐镜提示词` |
| element_list | Reference subject list, up to 3 subjects. | 待定 | `pending:需要为每个命名角色绑定多张参考图` |
