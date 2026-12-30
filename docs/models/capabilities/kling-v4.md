# 可灵 4.0 · APIMart 能力表

- archetype: kling-v4
- vendor: apimart
- [官方请求文档](https://docs.apimart.ai/en/api-reference/videos/kling-v4/generation.md)

`POST /v1/videos/generations` 提交，生成页列出 `GET /v1/videos/generations/{task_id}` 查询。Nomi 目前沿用 APIMart 视频公共查询 `GET /v1/tasks/{task_id}`，按 `data.result.videos[0].url` 读取地址或数组首项。两条查询路径未在此处做实机对照。

成片带立体声，续写返回原片和新增段合成的视频。按清晰度分档，续写只计新增秒数。编辑和带视频的参考生按视频输入档计算，计费秒数为输出秒数加上输入、输出中较长的一项。输入时长合计向上取整，最多算 30 秒。缺少该档报价时不套用普通输出价。

| 项 | 文档原文 | 去处 | 落点 / 原因 |
| - | - | - | - |
| model | Must be `kling-v4`. | 不露出 | `reason:管道` |
| 文生视频 | No image, video, or audio assets | 露出 | `mode:t2v` `prompt:t2v=required` |
| 图生视频 | A first frame, optionally a last frame and up to 8 intermediate frames | 露出 | `mode:i2v` `prompt:i2v=optional` `slot:i2v/first_frame:1:first_frame_image` `slot:i2v/last_frame:1:last_frame_image` |
| image_with_roles 中间帧 | Intermediate frame for image-to-video | 待定 | `pending:中间帧需保留角色和顺序，现有独立首尾帧和参考图字段不能表达` |
| 全能参考 | When explicitly set to `reference`, images in `image_urls` are treated as reference images. | 露出 | `mode:reference` `fixed:reference/omni_reference_task_type=reference` `prompt:reference=required` |
| 参考素材共限 15 份，视频合计最多 30 秒，每段音频 5–30 秒 | 10 reference images, 5 reference videos, and 3 reference audio clips | 露出 | `slot:reference/image_ref:10:image_urls` `slot:reference/video_ref:5:video_urls` `slot:reference/audio_ref:3:audio_urls` `total:reference=15`（画布按已知素材时长校验，未知时由服务端判定） |
| 编辑时源视频至少 3 秒，超过 30 秒只取前 30 秒 | the input video must be at least 3 seconds | 露出 | `mode:edit` `fixed:edit/omni_reference_task_type=edit` `slot:edit/video_ref:1:video_urls` `prompt:edit=required` |
| 编辑参考图 | Reference-based generation and video editing: up to 10 reference images. | 露出 | `slot:edit/image_ref:10:image_urls` |
| 视频续写 | Set `omni_reference_task_type: "extend"` and supply an input video | 露出 | `mode:extend` `fixed:extend/omni_reference_task_type=extend` `slot:extend/video_ref:1:video_urls` `prompt:extend=required` |
| 续写可选尾帧 | Supply a target last frame with `last_frame_image` | 露出 | `slot:extend/last_frame:1:last_frame_image` |
| 续写不收比例和声音设置 | Extension does not support `aspect_ratio` or `audio_setting`. | 不露出 | `absent:extend/aspect_ratio` `absent:extend/audio_setting` `reason:模型无效` |
| video_url | exactly 1 video URL in place of `video_url` | 不露出 | `absent:video_url` `reason:同一件事`（采用单元素 video_urls） |
| 时长，续写只计新段 | Generated duration in seconds, from `3` to `30`; default: `5`. | 露出 | `param:t2v+i2v+reference+extend/duration=3..30@5` |
| 编辑时长 | Video editing: when omitted, the output duration follows the input video. | 露出 | `param:edit/duration=3..30` |
| 清晰度 | Output resolution: `720p` or `1080p`. | 露出 | `param:*/resolution=720p,1080p@720p` |
| 文生比例 | Supports `16:9`, `9:16`, `1:1`, and `21:9`. | 露出 | `param:t2v/aspect_ratio=16:9,9:16,1:1,21:9@16:9` |
| 参考及编辑比例，auto 均省略 | Reference-based generation also supports `auto`. / Follows the input video | 露出 | `param:reference+edit/aspect_ratio=auto,16:9,9:16,1:1,21:9@auto` |
| 图生比例沿用首帧 | Follows the first frame | 不露出 | `absent:i2v/aspect_ratio` `reason:模型无效` |
| 全能参考默认生成新声音，选 auto 时省略此字段 | generates new audio by default | 露出 | `param:reference/audio_setting=auto,origin@auto` |
| 全能参考有视频时才能选择保留原声 | Only for video editing or reference-based generation with reference videos. | 露出 | `when:reference/audio_setting=origin:slotEmpty:video_ref` |
| 编辑默认保留原声，选 auto 时显式发送 | preserves the original audio by default | 露出 | `param:edit/audio_setting=auto,origin@origin` |
| 提交前审核 | Whether to run content moderation before submitting the video task. | 露出 | `param:*/nsfw_check=bool@false` |
| 自动路由 | equivalent to omitting the field | 不露出 | `reason:同一件事`（文生和图生省略，另三种显式固定） |
| 不支持的参数或值，含 watermark 为 true、audio 为 false | parameters or values return HTTP 400 | 不露出 | `absent:mode` `absent:negative_prompt` `absent:watermark` `absent:audio` `absent:multi_shot` `absent:multi_prompt` `absent:element_list` `absent:video_list` `absent:camera_control` `absent:voice_list` `reason:模型无效` |
