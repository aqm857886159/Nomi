# Veo 3.1 Ext · APIMart 能力表

- archetype: veo-3.1
- vendor: apimart
- 文档：[APIMart 请求参数](https://docs.apimart.ai/en/api-reference/videos/veo3/generation.md)、[APIMart 模型页](https://apimart.ai/model/veo-3-1)（2026-12-25 核对）

| 项 | 文档原文 | 去处 | 落点 / 原因 |
| - | - | - | - |
| model | Video generation model name | 不露出 | `reason:管道` |
| nsfw_check | Whether to run content moderation before submitting the video task. | 露出 | `param:*/nsfw_check=bool@false` |
| 文生视频 | Supports multiple generation modes including text-to-video and image-to-video | 露出 | `mode:t2v` `prompt:t2v=required` |
| 参考图方式 | Reference image-to-video | 露出 | `mode:reference` `fixed:reference/generation_type=reference` `prompt:reference=required` |
| 参考图 image_urls | Maximum 3 images | 露出 | `slot:reference/image_ref:3:image_urls` |
| 首尾帧方式 | Frame-to-video (FL mode) | 露出 | `mode:frame` `fixed:frame/generation_type=frame` `prompt:frame=required` |
| 有序首尾帧 | first image is the start frame, second image is the end frame | 露出 | `slot:frame/first_frame:1` `slot:frame/last_frame:1` `combine:frame=image_urls` |
| 时长 duration（固定输出 8 秒） | Fixed value: `8` (Veo 3.1 Lite only supports 8 seconds duration) | 不露出 | `absent:duration` `reason:模型无效` |
| aspect_ratio | Video aspect ratio | 露出 | `param:*/aspect_ratio=16:9,9:16@16:9` |
| resolution | Video resolution | 露出 | `param:*/resolution=720p,1080p,4k@720p` |
| enable_gif | Enable GIF output format. Default: false; Note: GIF and 1080p/4k resolution cannot be used simultaneously | 露出 | `param:*/enable_gif=bool@false` `constrain:*/resolution:enable_gif=true=>720p` |
| official_fallback | Whether to use official channel as fallback | 替创作者定 | `absent:official_fallback` `source:出处未找到` |
| Quality 参考图限制 | `reference` (reference images; not on `veo3.1-quality`)（2026-12-25 核 `https://apimart.ai/model/veo-3-1`） | 不露出 | `reason:模型无效`（已通过 `allowedModeIds: ["t2v", "frame"]` 门控排除 `reference`） |
| Lite 图像输入限制 | Omit `generation_type`, `image_urls`, and `official_fallback`. Not supported by `veo3.1-lite` (alias `veo3.1-lite-ext`). | 不露出 | `reason:模型无效`（已通过 `allowedModeIds: ["t2v"]` 门控并在 `apimart-veo31-contract` 省略三键） |
