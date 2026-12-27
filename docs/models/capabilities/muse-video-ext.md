# Muse Video 2.0 Ext · APIMart 能力表

- archetype: muse-video-ext
- vendor: apimart
- [官方请求文档](https://docs.apimart.ai/en/api-reference/videos/muse-video-ext/generation.md)

`POST /v1/videos/generations` 提交，默认响应取 `data[0].task_id`。用 `GET /v1/tasks/{task_id}` 查询，成功时取 `data.result.videos[0].url[0]`。自动时长以 `data.result.videos[0].seconds` 为准，可能短于 4 秒。续写只返回新增片段。生成页未写明计费公式。

每次最多 30 个附件，共 200 MiB。图片含首尾帧共 20 张，每张至多 200 MiB。视频最多 5 段，每段 40 MiB、120 秒以内。音频最多 5 段，PDF 最多 10 份，每件至多 32 MiB。源任务占一份。远端文件的实际字节数和时长仍需服务端核验。

所有方式都要有去掉空白后仍有文字的提示词（`prompt`），每种方式各自登记。

| 项 | 文档原文 | 去处 | 落点 / 原因 |
| - | - | - | - |
| model | Use `muse-video-2-ext`. The legacy model ID `muse-video-ext` accepts the same parameters. | 不露出 | `reason:管道`（沿用旧 ID，兼容既有项目） |
| 文生视频 | Send a prompt and omit all attachments. | 露出 | `mode:t2v` `prompt:t2v=required` |
| 自动选择，省略 generation_type。只有图片时首图作首帧，其余作参考 | Chooses the mode from the input. | 露出 | `mode:auto` `prompt:auto=required` `total:auto=30` `slot:auto/image_ref:20:image_urls` `slot:auto/video_ref:5:video_urls` `slot:auto/audio_ref:5:audio_urls` `slot:auto/first_frame:1:first_frame_image` `slot:auto/last_frame:1:last_frame_image` |
| 图生视频 | Provide at least one image. Audio and PDFs are optional. | 露出 | `mode:i2v` `prompt:i2v=required` `fixed:i2v/generation_type=i2v` `total:i2v=30` `slot:i2v/image_ref:20:image_urls` `slot:i2v/audio_ref:5:audio_urls` |
| 首帧 | Provide exactly one opening image. Audio and PDFs are optional. | 露出 | `mode:frame` `prompt:frame=required` `fixed:frame/generation_type=frame` `total:frame=30` `slot:frame/first_frame:1:first_frame_image` `slot:frame/audio_ref:5:audio_urls` |
| 首尾帧，前两图设首尾，另可加 18 图和音频 | The first two set the opening and ending frames. | 露出 | `mode:first_last` `prompt:first_last=required` `fixed:first_last/generation_type=first_last` `total:first_last=30` `slot:first_last/first_frame:1:first_frame_image` `slot:first_last/last_frame:1:last_frame_image` `slot:first_last/image_ref:18:image_urls` `slot:first_last/audio_ref:5:audio_urls` |
| 按图片数选帧，单张为首帧，多张取前两张作首尾帧 | Multiple images use the first-and-last-frame mode. | 露出 | `mode:frames` `prompt:frames=required` `fixed:frames/generation_type=frames` `total:frames=30` `slot:frames/image_ref:20:image_urls` `slot:frames/audio_ref:5:audio_urls` |
| 全能参考 | Provide at least one attachment. Audio-only and PDF-only references are accepted. Images serve as references. | 露出 | `mode:reference` `prompt:reference=required` `fixed:reference/generation_type=reference` `total:reference=30` `slot:reference/image_ref:20:image_urls` `slot:reference/video_ref:5:video_urls` `slot:reference/audio_ref:5:audio_urls` |
| 视频转视频 | Provide a source video. Images, audio, and PDFs are optional. | 露出 | `mode:v2v` `prompt:v2v=required` `fixed:v2v/generation_type=v2v` `total:v2v=30` `slot:v2v/video_ref:5:video_urls` `slot:v2v/image_ref:20:image_urls` `slot:v2v/audio_ref:5:audio_urls` |
| 视频编辑 | Provide a source video and describe the changes in the prompt. | 露出 | `mode:edit` `prompt:edit=required` `fixed:edit/generation_type=edit` `total:edit=30` `slot:edit/video_ref:5:video_urls` `slot:edit/image_ref:20:image_urls` `slot:edit/audio_ref:5:audio_urls` |
| 视频续写，时长仅指新增段，支持自动时长 | The result contains only the new clip. | 露出 | `mode:extend` `prompt:extend=required` `fixed:extend/generation_type=extend` `total:extend=30` `slot:extend/video_ref:5:video_urls` `slot:extend/image_ref:20:image_urls` `slot:extend/audio_ref:5:audio_urls` |
| 自动方式单独指定 last_frame_image 时，画布要求同时填首帧 | To supply an ending frame, also supply an opening frame. | 露出 | `requires:auto/last_frame=first_frame` |
| 自动比例省略 aspect_ratio，纯文字默认 16:9，有图时跟随参考图 | `1:1`, `16:9`, `9:16`, `4:3`, `3:4`, `3:2`, `2:3`, `21:9` | 露出 | `param:*/aspect_ratio=auto,16:9,9:16,1:1,4:3,3:4,3:2,2:3,21:9@auto` |
| 时长，固定秒数或字符串 auto | 4 to 30 seconds and defaults to `10` / `duration: "auto"` | 露出 | `param:*/duration=auto,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30@10` |
| 清晰度 | Accepts `720p` or `auto`, with a 720p output target. | 露出 | `param:*/resolution=720p,auto@720p` |
| 生成声音 | Set to `false` for an MP4 with no audio track. | 露出 | `param:*/generate_audio=bool@true` |
| 负向提示 | Describe elements or effects to avoid in the video. | 露出 | `param:*/negative_prompt` |
| 提交前审核 | Whether to run content moderation before submitting the video task. | 露出 | `param:*/nsfw_check=bool@false` |
| 源任务 extend_from_task_id，填同账号仍可访问的已完成 Muse 任务号，替代源视频 | Use either this field or `video_urls`. | 露出 | `slot:v2v/video_ref:5:video_urls` `slot:edit/video_ref:5:video_urls` `slot:extend/video_ref:5:video_urls`（源任务 ID，与视频二选一，计一件） |
| PDF document_urls | Each PDF counts as one attachment. | 待定 | `pending:请求层可传 PDF 数组，画布尚无 PDF 附件入口` |
| 角色图 image_with_roles | Array of image objects with roles for the first frame, last frame, or reference images. | 不露出 | `reason:同一件事`（首尾帧和参考图用独立字段） |
| 图像兼容字段 images、image、reference_image、input_reference | `images`, `image`, `reference_image`, and `input_reference` | 不露出 | `reason:同一件事`（统一用 image_urls，image 与 reference_image 只能选其一） |
| 模式别名 video_mode | The alias `video_mode` is also accepted. | 不露出 | `reason:同一件事`（用 generation_type） |
| 比例兼容字段 size | Pixel dimensions select a ratio. | 不露出 | `reason:同一件事`（用 aspect_ratio） |
| 时长别名 seconds、duration_seconds | The aliases are `seconds` and `duration_seconds`. | 不露出 | `reason:同一件事`（用 duration） |
| 自动时长兼容写法 custom_duration | `custom_duration: false` | 不露出 | `reason:同一件事`（用 duration 的 auto 档） |
| 声音别名 with_audio、audio | Accepts `with_audio` and boolean `audio` as aliases. | 不露出 | `reason:同一件事`（用 generate_audio） |
| 数量 n 与格式 output_format | Only one result per request. / The accepted value is `mp4`. | 不露出 | `reason:模型无效`（仅 1 条 MP4） |
| 通知 webhook 和语言 language | Omit when using polling only. / Controls Webhook error-message language, not generated content. | 不露出 | `reason:管道` |
| 无效参数 | Omit masks, `seed`, `system_prompt`, `width`, `height`, and `response_format`. `quality` has no effect. | 不露出 | `reason:模型无效` |
