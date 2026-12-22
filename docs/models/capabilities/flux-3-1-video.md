# FLUX 3.1 Video · APIMart 能力表

- archetype: flux-3.1-video
- vendor: apimart
- 文档：https://docs.apimart.ai/cn/api-reference/videos/flux-3.1-video/generation.md；模型页 https://apimart.ai/zh/model/flux-3.1-video ；价目 https://api.apimart.ai/api/pricing/model?model=flux-3.1-video 。均为 2026-12-22 取。
- 格式按 [README](./README.md)。

## 能力表

| 项 | 文档原文 | 去处 | 落点 / 原因 |
| - | - | - | - |
| 方式：文生视频 | `提供 prompt，省略素材字段。` | 露出 | `mode:t2v` `prompt:t2v=required` |
| 方式：首帧生成 | `通过 first_frame_image 提供一张首帧图。` | 露出 | `mode:first` `prompt:first=required` `slot:first/first_frame:1:first_frame_image` |
| 方式：参考素材生成或视频编辑 | `通过 image_urls、video_urls 和 audio_urls 提供合计 1–8 个素材。` | 露出 | `mode:ref` `prompt:ref=required` `slot:ref/image_ref:8:image_urls` `slot:ref/video_ref:8:video_urls` `slot:ref/audio_ref:8:audio_urls` `total:ref=8` |
| 画质模式 mode | `quality` 优先细节，`fast` 优先生成速度 | 露出 | `param:*/mode=quality,fast@quality` |
| 提交前内容审核 nsfw_check | `是否在创建任务前对提示词和输入图片进行 APIMart 内容预审` | 露出 | `param:*/nsfw_check=bool@false` |
| 清晰度 resolution | `hd` 对应 720p，`fhd` 对应 1080p，`qhd` 对应 2K，`uhd` 对应 4K | 露出 | `param:*/resolution=hd,fhd,qhd,uhd@hd` |
| 清晰度别名（720p / 1080p / 1440p / 2k / 2160p / 4k） | `也接受 720p、1080p、1440p、2k、2160p 和 4k` | 不露出 | `reason:同一件事` |
| 时长 duration | `输出时长，接受 5–20 的整数秒。` | 露出 | `param:*/duration=5..20@5` |
| 比例 aspect_ratio | `输出画幅。可选下列比例或 auto。` | 露出 | `param:*/aspect_ratio=auto,21:9,2:1,16:9,4:3,1:1,3:4,9:16,9:21@auto` |
| 安全容忍度 safety_tolerance | `内容安全容忍度，取值为 0–4，0 最严格。` | 露出 | `param:*/safety_tolerance=0,1,2,3,4@2` |
| 声音固定带 | `生成结果包含同步音频。` | 不露出 | `absent:audio` `reason:模型无效`（没有开关字段；档案 fixedOutputByVendor 声明带声音） |
| 尾帧 last_frame_image | `请省略 last_frame_image、draft 和 draft_task_id。` | 不露出 | `absent:last_frame_image` `reason:模型无效` |
| 样片 draft / draft_task_id | `请省略 last_frame_image、draft 和 draft_task_id。` | 不露出 | `absent:draft` `absent:draft_task_id` `reason:模型无效` |
| model | 固定为 `flux-3.1-video` | 不露出 | `reason:管道` |

计价：模式 × 清晰度的每秒价 × 秒数；带任意参考素材走 REF 档，首帧与文生同价。参考素材分项上限（图 / 视频 / 音频各几个）文档没写：未知，这里只按合计 8 个。没核实：真实出片。
