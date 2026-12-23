# Seedance 2.6 · APIMart 能力表

- archetype: seedance-2-6-apimart
- vendor: apimart
- 文档：https://docs.apimart.ai/en/api-reference/videos/seedance-2-6/generation.md；价目 https://api.apimart.ai/api/pricing/model?model=seedance-2-6。均为 2026-12-20 取。
- 厂商源：TechNode 发布报道 https://technode.com/2026/12/16/bytedance-launches-seedance-2-6-with-improved-video-editing-and-extension/（2026-12-16 发布，2026-12-20 取），原话 `strengthening reference-based generation, video editing and clip extension`。字节官方没有单独的 API 文档页，参数以 APIMart 页为准。
- 格式按 [README](./README.md)。第一张四列表是能力表（合同测试双向读）；第二张五列表是 Nomi 落点对照，合同测试只解析四列行，会跳过它。
- 和 2.5 的差别：没有 480p；多了 `web_search` 开关；不支持样片（draft）；三档成功后都按 token 结算（2.5 只有 4K）。其余方式、参考上限、size 约束和素材库都和 2.5 相同，所以档案从 2.5 推出，只写差别（`seedance26Apimart.ts`）。

## 能力表

| 项 | 文档原文 | 去处 | 落点 / 原因 |
| - | - | - | - |
| 方式：文生视频 | `Text to video: Provide only prompt, without reference media` | 露出 | `mode:t2v` `prompt:t2v=required` |
| 方式：首帧 | `First frame / first and last frames: Use image_with_roles; size must be adaptive` | 露出 | `mode:first` `slot:first/first_frame:1` `combine:first=image_with_roles` `fixed:first/size=adaptive` `prompt:first=required` |
| 方式：首尾帧 | `last_frame: last frame, at most 1, must be paired with a first frame` | 露出 | `mode:firstlast` `slot:firstlast/first_frame:1` `slot:firstlast/last_frame:1` `combine:firstlast=image_with_roles` `fixed:firstlast/size=adaptive` `prompt:firstlast=required` |
| 首尾帧不能和参考视频 / 音频同发 | `First and last frames (first_frame / last_frame) cannot be combined with video_urls / audio_urls; such requests synchronously return HTTP 400.` | 露出 | `absent:first/video_urls` `absent:first/audio_urls` `absent:firstlast/video_urls` `absent:firstlast/audio_urls`（首帧、首尾帧方式没有视频 / 音频槽，造不出这种请求） |
| 方式：全能参考 | `Reference to video: Provide reference media; reference is optional; no extra limits on duration or aspect ratio` | 露出 | `mode:omni` `prompt:omni=required` |
| 参考图 ≤30（image_urls） | `At most 30 images combined across image_urls and image_with_roles. Use image_with_roles for first and last frames.` | 露出 | `slot:omni/image_ref:30:image_urls` |
| 参考视频 ≤10 | `At most 10 videos` / `2–30 seconds each, at most 30 seconds combined` | 露出 | `slot:omni/video_ref:10:video_urls` |
| 参考音频 ≤10（可只给音频） | `Audio-only reference is supported; images or videos are not required.` | 露出 | `slot:omni/audio_ref:10:audio_urls` |
| 方式：视频编辑 | `Video editing: edit; at least 1 reference video, source video 4–30 seconds; size must be adaptive, and duration must be -1 or omitted` | 露出 | `mode:edit` `fixed:edit/omni_reference_task_type=edit` `fixed:edit/size=adaptive` `slot:edit/video_ref:10:video_urls` `slot:edit/image_ref:30:image_urls` `slot:edit/audio_ref:10:audio_urls` `prompt:edit=required` |
| 方式：视频续写 | `Video extension: extend; at least 1 reference video; size must be adaptive` | 露出 | `mode:extend` `fixed:extend/omni_reference_task_type=extend` `fixed:extend/size=adaptive` `slot:extend/video_ref:10:video_urls` `slot:extend/image_ref:30:image_urls` `slot:extend/audio_ref:10:audio_urls` `prompt:extend=required` |
| 比例 size（文生 / 全能参考可选） | `Supported values: 16:9, 4:3, 1:1, 3:4, 9:16, 21:9, adaptive (default)` | 露出 | `param:t2v+omni/size=adaptive,16:9,9:16,1:1,4:3,3:4,21:9@adaptive` |
| 别名 aspect_ratio | `Video aspect ratio. The field name aspect_ratio is also accepted.` | 不露出 | `absent:aspect_ratio` `reason:同一件事` |
| 清晰度 720p / 1080p / 4k | `Options: 720p (default), 1080p, 4k` | 露出 | `param:*/resolution=720p,1080p,4k@720p` |
| 清晰度 480p / 2k / 2160p | `Values such as 480p, 2k, and 2160p are not supported and synchronously return HTTP 400.` | 不露出 | `reason:模型无效`（选项里就没有这几档） |
| 时长 4–30 | `4 ~ 30: a specific duration` / `When omitted, a 5-second video is generated.` | 露出 | `param:t2v+first+firstlast+omni+extend/duration=4..30@5` |
| 编辑：时长不发（平台补 -1） | `Video editing (edit) only accepts -1 or omission; omission is treated as -1` | 不露出 | `absent:edit/duration` `reason:模型无效`（编辑时只有一个合法值，不发由平台补） |
| 时长 -1（模型自选，按 30 秒预扣） | `-1: the model decides the duration automatically` / `duration: -1, or edit with omitted duration, reserves 30 seconds` | 露出 | `auto:t2v+first+firstlast+omni+extend/duration=-1`（时长控件里的「自动」档，选中发 -1；估价按最长 30 秒给上限「≤」） |
| 生成音频 generate_audio | `Whether to generate audio. The field name audio is also accepted.` / `true: video with audio (default)` | 露出 | `param:*/generate_audio=bool@true` |
| 别名 audio | `The field name audio is also accepted. This is separate from the reference audio in audio_urls.` | 不露出 | `absent:audio` `reason:同一件事` |
| 返回尾帧 return_last_frame | `Set to true to also return a last-frame image after success at data.result.last_frame_url` | 露出 | `param:*/return_last_frame=bool@false` |
| 种子 seed | `Random seed. The same seed produces similar results, but identical output is not guaranteed.` | 露出 | `param:*/seed` |
| 水印 watermark | `Whether to add an "AI generated" watermark; default false.` | 露出 | `param:*/watermark=bool@false` |
| 输出容器 output_format | `mp4 (default)` / `mov: higher color precision, recommended for video editing / extension` | 露出 | `param:*/output_format=mp4,mov@mp4` |
| 提交前内容审核 nsfw_check | `true: use omni-moderation-latest to review prompts and input images` / `false or omitted: do not send a moderation request, adding no moderation cost or latency (default)` | 露出 | `param:*/nsfw_check=bool@false` |
| 联网搜索 web_search（2.6 新增） | `web_search boolean (default: false)` / `Whether to allow the model to search the web as needed; default false.` | 露出 | `param:*/web_search=bool@false` |
| 工具列表 tools（web_search） | `List of tools for enhanced capabilities such as web search.` / `"tools": [{"type": "web_search"}]` | 不露出 | `absent:tools` `reason:同一件事`（和 web_search 开关是同一件事，只发开关） |
| 子任务类型 omni_reference_task_type（auto / reference） | `auto: the model infers the type from the media and prompt (default)` / `reference: reference to video` | 不露出 | `absent:omni/omni_reference_task_type` `reason:同一件事`（auto 等于不发；reference 和全能参考默认同一件事；edit / extend 已由方式钉死） |
| 角色数组 image_with_roles | `Image array with roles, used for a first frame, first and last frames, or to declare reference images.` | 露出 | `combine:first=image_with_roles` `combine:firstlast=image_with_roles`（首帧 / 尾帧槽就是它） |
| image_with_roles 的 reference_image 角色 | `reference_image: reference image` / `image_urls: Reference image array, all treated as reference images (reference_image)` | 不露出 | `reason:同一件事`（和 image_urls 参考图是同一件事） |
| model | `Video generation model name. Always seedance-2-6.` / `the dotted name seedance-2.6 is not supported` | 不露出 | `reason:管道`（目录键就是线上名 seedance-2-6） |
| 样片 draft / draft_task_id | `Draft mode (draft: true / draft_task_id) is not supported; these fields synchronously return HTTP 400.` | 不露出 | `absent:draft` `absent:draft_task_id` `reason:模型无效`（要样片用 Seedance 2.5） |
| 私有素材库 asset://（真人脸要先入库） | `Media containing real human faces must first be uploaded to the asset library for review, then referenced with asset://` | 不露出 | `reason:现在做不到` `condition:账号要先通过平台的素材上传与审核流程，拿到可引用的素材库条目；有了这个入口才能露出一个「选素材库素材」的槽（和 2.5 共用素材库）` |

## Nomi 落点对照

| 项 | 现有直接用 / 要改 | 改哪里 | 层级（§1.5） | 说明 |
| - | - | - | - | - |
| 档案与目录行（所有行的前提，不计数） | 新建 | 新文件 `electron/shared/videoCapabilities/seedance26Apimart.ts`（方式与参考从 2.5 档案推出，换清晰度、加 web_search）；`registry.ts` 登记；`electron/catalog/apimartVideos.ts` 加 `videoModel` 行（labelZh「Seedance 2.6」，目录键 `seedance-2-6`，不经名字转换） | — | body 键和 2.5 相同，另起 `SEEDANCE_2_6_*_BODY` 常量加 `web_search`，不往 2.5 共用的常量里加键 |
| 跟着改的固定件（不计数） | 新建或刷新 | `tests/fixtures/vendor-official/apimart/seedance-2-6.json`；本表；`electron/catalog/priceSnapshot.json`（按归一函数加一行，带单行取价日期）；`src/config/modelBoxDefaults.ts`；`officialWire.bodies.snapshot.json`、`paramsKeysByMode.snapshot.json`；`apimartLabRows.ts`；`model-generations-media.json`；`activeBuiltinCatalog.generated.ts` | — | 参照 MAGI-2 接入提交 90c8bc4ea 的文件清单 |
| 六种方式（文生 / 首帧 / 首尾帧 / 全能参考 / 编辑 / 续写） | 直接用 | 只声明 | L1（生成框方式切换） | 和 2.5 同一套方式与约束 |
| 参考图 / 视频 / 音频槽 | 直接用 | 只声明 | L1（节点参考条） | 上限 30 / 10 / 10 |
| 清晰度 720p / 1080p / 4k | 直接用 | 只声明 | L1（底栏「清晰度」chip） | 没有 480p |
| 比例、时长、生成音频 | 直接用 | 只声明 | L1（底栏 chip） | — |
| 返回尾帧、种子、水印、输出容器、提交前内容审核 | 直接用 | 只声明 | L4（高级设置，`ADVANCED_CLASS_BY_KEY`） | 和 2.5 同 |
| 联网搜索 web_search | 直接用（控件）+ 要改（花钱估算） | 档案加开关；价目行 `unquotableFlags: ["web_search"]`（`priceSnapshotNormalize.ts` 的 `VERIFIED_PER_SECOND` 登记） | L3（参数面板，同 FLUX 3「联网检索」） | 计费文档没写联网搜索收不收费：关着（官方默认）照常估价，打开就「估不出」，不猜 |
| 按秒估价 | 要改（花钱估算） | `priceSnapshotNormalize.ts` 的 `VERIFIED_PER_SECOND` 登记 `seedance-2-6`；`vendorPriceRequest.ts` 按线上型号登记不改价的键 | — | 价目带 `billing_tiers`，不登记就整行「分档」估不出。文档：提交时按清晰度每秒价预扣，成功后按 completion_tokens 结算；三档每秒价正好等于 token 单价 × 16:9 标准画幅每秒 token 数，所以约数 = 预扣额。参考图只给下限，带参考视频「估不出」（换 input 档，输入秒数怎么算文档没写） |
| 首帧 / 尾帧估价 | 要改（花钱估算） | `vendorPriceRequest.ts` 给 `seedance-2-6` 登记 `image_with_roles` 不改价 | L1（节点参考条） | 计费因素只有清晰度、秒数、参考视频；首帧 / 尾帧请求出约数 |
| 时长 -1 | 直接用（控件）+ 要改（花钱估算） | 时长控件声明 `autoValue: -1`，控件里多一档「自动」；估价按 max 30 秒出上限「≤」 | L1（底栏时长 chip） | 同 2.5 |
| 样片 | 不露出 · 模型无效 | — | — | 文档明写 400，没有样片行 |

## 调用、价格、限制

- **能不能调**：APIMart 文档与价目已上线，本线没有发真实请求验证（付费封印由协调跑）。
- **接口**：`POST https://api.apimart.ai/v1/videos/generations`，返回 `{code:200, data:[{status:"submitted", task_id}]}`；结果 `GET /v1/tasks/{task_id}`，成片 `data.result.videos[0].url[0]`，开了返回尾帧时有 `data.result.last_frame_url`。
- **价格**（每秒，美元，2026-12-20 取，无折扣）：720P 0.25272、1080P 0.62208、4K 1.01088；带参考视频的 input 档 720P 0.1512、1080P 0.37424、4K 0.62208。token 单价（$/M）：720P 11.7、1080P 12.8、4K 5.2，input 档 7 / 7.7 / 3.2。不发时长按 5 秒预扣；`-1` 或编辑不发时长按 30 秒预扣；失败全额退回。
- **输出**：4K 与 1080p 是 10-bit H.265，有些浏览器内嵌预览黑屏（文档建议下载后播或开返回尾帧当封面）。
- **文档未写明**：联网搜索是否另收费；带参考视频时输入秒数怎么计入；并发上限；提示词长度上限；输出帧率（推算按 24 帧，未验证）。

## 同类产品

- LibTV：同类已上线。

## 汇总

- 能力 32 项。
- 露出 22 项：现有直接用 18 项，要改 4 项（清晰度三档按秒估价、首帧 / 尾帧（image_with_roles）估价、联网搜索开着时不报价——都在花钱估算，改的是价目登记，不加特例分支；时长「自动」档按最长 30 秒出上限）。
- 不露出 9 项：同一件事 5 项，模型无效 3 项，现在做不到 1 项（私有素材库）。管道 1 项（model）。
