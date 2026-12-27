# 可灵 4.5 Preview · APIMart 能力表

- archetype: kling-v4.5-preview
- vendor: apimart
- 文档：https://docs.apimart.ai/en/api-reference/videos/kling-v4.5-preview/generation.md（中文版 https://docs.apimart.ai/cn/api-reference/videos/kling-v4.5-preview/generation.md）；模型页 https://apimart.ai/zh/model/kling-v4-5-preview；价目 https://api.apimart.ai/api/pricing/model?model=kling-v4.5-preview。均为 2026-12-20 取。
- 厂商源：可灵官方博客 https://kling.ai/blog/kling45preview-is-now-live-subscribers-get-early-access（2026-12-14 发布，2026-12-20 取）。可灵开发者文档（app.klingai.com / kling.ai 的 document-api）是 JS 单页，抓不到正文，所以厂商侧只认博客。
- 格式按 [README](./README.md)。第一张四列表是能力表（合同测试双向读）；第二张五列表是 Nomi 落点对照，合同测试只解析四列行，会跳过它。
- 计数口径：「现有直接用」指只在新档案或目录行里声明就能用，控件类型、参考槽和发送形状都是现成的；「要改」指要动内核、界面或花钱估算的代码。每个新模型都要新建档案和目录行，这一项不算「要改」。

## 能力表

| 项 | 文档原文 | 去处 | 落点 / 原因 |
| - | - | - | - |
| 方式：文生视频 | `Supports text-to-video and image-to-video (first frame / first + last frame)` | 露出 | `mode:t2v` `prompt:t2v=required` |
| 方式：图生视频（首帧，可带尾帧） | `Case 3: Image-to-Video (First Frame)` / `Case 4: Image-to-Video (First + Last Frame)` | 露出 | `mode:i2v` `prompt:i2v=required` |
| 提示词两种方式都必填（和 kling-v4 图生可选不同） | `Text prompt, required for both text-to-video and image-to-video` | 露出 | `mode:t2v` `mode:i2v` `prompt:t2v=required` `prompt:i2v=required` |
| 首帧图 first_frame_image | `First frame image URL, an alternative to image_urls` | 露出 | `slot:i2v/first_frame:1:first_frame_image` |
| 尾帧图 last_frame_image（要先有首帧） | `Last frame image URL; a first frame must also be provided` | 露出 | `slot:i2v/last_frame:1:last_frame_image` |
| image_urls（1 张为首帧，2 张为首尾帧） | `1 image: used as the first frame` / `2 images: the 1st is the first frame, the 2nd is the last frame` | 不露出 | `absent:image_urls` `reason:同一件事`（首帧、尾帧两个槽已经表达，不能和 first_frame_image 混发） |
| image_with_roles（只收 first_frame / last_frame） | `role 仅接受 first_frame / last_frame（必须恰好 1 张首帧、最多 1 张尾帧）；传 keyframe 或 reference_image 返回 400` | 不露出 | `absent:image_with_roles` `reason:同一件事` |
| 时长 3–45 整数，默认 5 | `Range: integer from 3 to 45` / `Default: 5` | 露出 | `param:*/duration=3..45@5` |
| 时长别名 seconds | `The alias seconds is also accepted; if both are provided, they must be equal` | 不露出 | `absent:seconds` `reason:同一件事` |
| 清晰度 480p / 1080p，默认 1080p | `Options: 480p, 1080p` / `Other values (such as 720p, 2k, 4k) return 400` | 露出 | `param:*/resolution=480p,1080p@1080p` |
| 比例（只文生）6 档，默认 16:9 | `Video aspect ratio, text-to-video only` / `Options: 21:9, 16:9, 4:3, 1:1, 3:4, 9:16` | 露出 | `param:t2v/aspect_ratio=21:9,16:9,4:3,1:1,3:4,9:16@16:9` |
| 比例（图生跟首帧，传了报 400） | `图生视频画幅跟随首帧，传 aspect_ratio 返回 400` | 不露出 | `absent:i2v/aspect_ratio` `reason:模型无效` |
| 提交前内容审核 nsfw_check | `true: use omni-moderation-latest to review the prompt and the first / last frame images; if flagged, returns 400 ... no task is created and no charge is made` | 露出 | `param:*/nsfw_check=bool@false` |
| 声音始终和画面一起出，不能关 | `Audio is generated together with the video; output always includes an audio track` / `传入 audio: false 会直接返回 400` | 不露出 | `absent:audio` `reason:模型无效`（没有开关字段。档案声明 `fixedOutputByVendor` 的 apimart 为 `audioTrack: true`，复用 minimaxH3Apimart.ts 的写法） |
| 原生音画：多语对白口型、音乐、立体声、音效（厂商） | `Multilingual dialogue features precise lip sync, natural delivery, and expressive performances.` / `Two-channel stereo gives individual musical parts distinct positions and depth.` | 露出 | `mode:t2v` `mode:i2v` `prompt:t2v=required` `prompt:i2v=required`（靠提示词驱动，没有参数） |
| 长提示词排镜头顺序、跨镜头一致（厂商：每条最多 16,000 tokens；APIMart 文档未写明长度上限） | `With up to 16,000 tokens per prompt, you can specify shot order` / `The color palette, lighting, texture, and art direction stay consistent across cuts.` | 露出 | `mode:t2v` `mode:i2v` `prompt:t2v=required` `prompt:i2v=required` |
| 水印（只能不加） | `同样不支持 watermark: true（传了返回 400）` | 不露出 | `absent:watermark` `reason:模型无效` |
| 档位 mode std/pro | `mode（std/pro）、negative_prompt、watermark: true、audio: false ... 传了都会直接返回 400 且不扣费` | 不露出 | `absent:mode` `reason:模型无效` |
| 反向提示词 negative_prompt | `mode（std/pro）、negative_prompt ... 传了都会直接返回 400 且不扣费` | 不露出 | `absent:negative_prompt` `reason:模型无效` |
| 声音设置 audio_setting | `audio_setting ... 传了都会直接返回 400 且不扣费` | 不露出 | `absent:audio_setting` `reason:模型无效` |
| 多镜头 multi_shot / multi_prompt | `multi_shot / multi_prompt ... 传了都会直接返回 400 且不扣费` | 不露出 | `absent:multi_shot` `absent:multi_prompt` `reason:模型无效` |
| 运镜控制 camera_control | `camera_control ... 传了都会直接返回 400 且不扣费` | 不露出 | `absent:camera_control` `reason:模型无效` |
| 主体 / 音色 / 视频列表 element_list、voice_list、video_list | `element_list、voice_list、video_list 传了都会直接返回 400 且不扣费` | 不露出 | `absent:element_list` `absent:voice_list` `absent:video_list` `reason:模型无效` |
| 参考生、视频编辑、续写、参考音频、中间帧 | `传入 video_urls、role: reference_image、video_url + omni_reference_task_type、audio_urls / audio_url 或 role: keyframe 均会直接返回 400 且不扣费` | 不露出 | `absent:video_urls` `absent:video_url` `absent:audio_urls` `absent:audio_url` `reason:模型无效`（在 Nomi 中，参考生、视频编辑和续写可选 kling-v4，参考生可带音频） |
| 样片模式 Draft Mode（厂商：先出 480p 样片，再出 1080p 成片） | `Start with a lower-cost 480p draft to test an idea` / `generate the final video in 1080p.` | 不露出 | `reason:现在做不到` `condition:APIMart 接口出现「样片转成片」字段（样片任务号之类）后，按档案的样片规格接 480p 样片和 1080p 成片两档。现在 APIMart 只有 480p 和 1080p 两个清晰度，创作者能先出 480p 再重出 1080p，但两次是独立生成，不是同一条片子的升级` |
| 精准模式 Precision Mode（厂商企业 API） | `can select Precision Mode via the API for more direct control through their own prompts.` | 不露出 | `reason:现在做不到` `condition:APIMart 文档开放对应字段，或接可灵直连企业 API（博客原话：API access for select enterprise customers and developers）` |
| MCP / CLI 调用（厂商） | `API access for select enterprise customers and developers` / `plus MCP and CLI support.` | 不露出 | `reason:管道` |
| model | `kling-v4.5-preview - Kling 4.5 Preview` | 不露出 | `reason:管道` |

## Nomi 落点对照

| 项 | 现有直接用 / 要改 | 改哪里 | 层级（§1.5） | 说明 |
| - | - | - | - | - |
| 档案与目录行（所有行的前提，不计数） | 新建 | 新文件 `electron/shared/videoCapabilities/kling45Preview.ts`（照 `kling4.ts` 改）；`electron/shared/videoCapabilities/registry.ts` 登记（视频档案由 `builtInCatalog.ts` 从这里推出，不另登记）；`electron/catalog/apimartVideos.ts` 加 `videoModel` 行（labelZh 写「可灵 4.5 Preview」） | — | t2vBody：`aspect_ratio` / `resolution` / `duration` / `nsfw_check`。i2vBody：`resolution` / `duration` / `first_frame_image` / `last_frame_image` / `nsfw_check`，不带 aspect_ratio。比例 6 档没有「自动」，直接发（不需要 `OPTIONAL_ASPECT_PARAM_MAP`）；nsfw_check 走现有写法 |
| 跟着改的固定件（不计数） | 新建或刷新 | `tests/fixtures/vendor-official/apimart/kling-v4.5-preview.json`（requestFields：model、prompt、duration、seconds、resolution、aspect_ratio、image_urls、first_frame_image、last_frame_image、image_with_roles、nsfw_check）；`docs/models/capabilities/kling-v4-5-preview.md`（本表）；`electron/catalog/priceSnapshot.json`（按归一函数加这一行，带单行取价日期 `quoteSource`）；`src/config/modelBoxDefaults.ts`；`electron/parity/officialWire.bodies.snapshot.json`、`paramsKeysByMode.snapshot.json`；`src/devlab/designLab/retiredModels/apimartLabRows.ts`；`tests/fixtures/apimart/model-generations-media.json`；`electron/shared/activeBuiltinCatalog.generated.ts` | — | 参照 MAGI-2 接入提交 90c8bc4ea 的文件清单 |
| 文生 / 图生两种方式 | 直接用 | 只声明 | — | 照 kling4.ts 的 i2v（intent firstlast，首帧 min 1、尾帧 min 0），把 promptRequired 改为 true |
| 首帧 / 尾帧 | 要改（花钱估算） | `electron/ai/onboarding/vendorPriceRequest.ts` 的 `PRICE_IGNORED_KEYS_BY_WIRE_MODEL` 给 `kling-v4.5-preview` 登记 `first_frame_image`、`last_frame_image`，注释写出处（模型页原文「文生图生同价」） | L1（节点参考条，现有首帧 / 尾帧口） | 已用测试验证（`vendorPriceRequest.test.ts`，kling-v4 首帧反例在旧代码上红）：节点价格预览会带上已连的参考，按真实请求渲染（`useNodePricePreview.ts` → `buildCatalogTaskRequest`），而 `first_frame_image` 和 `last_frame_image` 不在 PRICE_QUERY_KEYS、PRICE_IGNORED_KEYS 或任何按模型的登记里，所以图生请求会落到 `not-listed`，估不出价。kling-v4 和其他发这两个键的模型今天也是这样，是现有缺口，不是 4.5 才有。价目没有 `-input` 档，文档也写明同价，所以按模型忽略这两个键就够，这是正确口径。估算按清晰度 × 秒数出约数。kling-v4 按它的计费表（图生按输出秒数、标准档）同一处一并登记 |
| 时长 3–45 | 直接用 | 只声明 | L1（底栏「时长」chip，`parameterControlRole` = duration） | 已有 45 秒上限的先例（metasoH3、happywan）。超时相关的数都按代码读出，未验证：<br>① 文档实测「1080p 45 秒约 9 分钟」。<br>② 画布视频慢道：硬超时 20 分钟，够用；软超时 5 分钟（`catalogTaskPolling.ts` 的 `resolvePollBudget`），所以每条 45 秒片都会先显示「已超常规时长」文案。<br>③ 找回轮询上限 10 分钟（`recoverTaskActions.ts` 的 `RECOVER_POLL_TIMEOUT_MS`），比 9 分钟只多一点。<br>④ 制作运行观察器默认等 300 秒，到点挂起可续，不丢任务（`singleShotGenerationObserver.ts`）。 |
| 清晰度 480p / 1080p | 直接用 | 只声明 | L1（底栏「清晰度」chip） | 价目按清晰度分档，归一化后得到按秒价 `{480p, 1080p}`（`priceSnapshotNormalize.ts` 的 rateTable），没有 billing_tiers，估算出约数 |
| 文生比例 6 档 | 直接用 | 只声明 | L1（底栏「比例」chip） | 和 kling-v4 的 4 档不同，多了 4:3 和 3:4 |
| 提交前内容审核 | 直接用 | 只声明 | L4（高级设置，`ADVANCED_CLASS_BY_KEY.nsfw_check` = moderation） | 打开后估算会变成「估不出」：`PRICE_UNQUOTABLE_KEYS.nsfw_check` 已是现行口径，文档只写「false 时不产生审核费」，没写开启后收多少 |
| 始终带声音 | 直接用 | 只声明 `fixedOutputByVendor: { apimart: { audioTrack: true } }` | — | 复用 minimaxH3Apimart.ts 的写法，界面没有开关 |
| 原生音画、长提示词、多镜头一致 | 直接用 | 不用改 | L1（提示词框） | 都是提示词驱动。APIMart 文档未写明提示词长度上限，Nomi 提示词框有没有截断没核（未验证） |
| Preview 标识 | 直接用 | `apimartVideos.ts` 的 labelZh / 英文 label | — | 协调已定「能调用就接，界面标 preview」。模型名里带 Preview，不另做徽章 |
| 样片模式 | 不露出 · 现在做不到 | 等 APIMart 出字段后接 `sampleMode.ts` | L3（参数面板，等将来真有时） | 现在用 480p 档顶上，不做假的「样片升级」 |
| 结果形状 | 直接用 | 不用改 | — | `GET /v1/tasks/{task_id}`，成片在 `data.result.videos[0].url[0]`，保留 72 小时，走共用的 APIMART_VIDEO_QUERY_OP |

## 调用、价格、限制

- **能不能调**：APIMart 目录、价目和体验页都已上线，没有标「即将上线」。原话：「4.5 Preview 是可灵预览版模型，后续能力与效果可能调整，正式版上线后会另行通知」。厂商博客原话：「Today’s release is a preview of Kling 4.5. … Stay tuned for the full release of Kling 4.5.」结论：文档显示现在可以调用，本线没有发真实请求验证。
- **接口**：`POST https://api.apimart.ai/v1/videos/generations`，返回 `{code:200, data:[{status:"submitted", task_id}]}`。错误码 400 参数错、401、402 余额、403 `model_price_not_configured`（选的清晰度档还没配价）、429 限流、500。
- **价格**（每秒，美元，2026-12-20 取）：

  | 档 | 实付（黄金） | 原价 | 白金 | 钻石 |
  | - | - | - | - | - |
  | 480P | 0.0529416 | 0.058824 | 0.05029452 | 0.04764744 |
  | 1080P | 0.1985296 | 0.220588 | 0.18860312 | 0.17867664 |

  白金、钻石两档是价目响应 `membership.levels` 里的折扣系数（0.95、0.9）乘实付价算出来的。文生和图生同价，声音不加价。提交时按请求秒数预扣，失败全额退回。参数不合法或审核命中返回 400，不扣费。
- **输出**：24fps、H.264 加 AAC。1080p 16:9 实测 1888×1072，480p 为 848×480，图生尺寸跟首帧比例。生成耗时：5 秒片约 1.5–2.5 分钟，1080p 45 秒约 9 分钟。文档建议每 10–20 秒轮询一次。
- **文档未写明**：并发上限（只写了 429）；提示词长度上限（厂商说 16,000 tokens）；输入图格式、大小、像素上限；45 秒 1080p 的文件大小。Nomi 按 URL 取回的缓冲上限是 200 MiB（`providerMediaRetrievalBudget.ts` 的 `PROVIDER_MEDIA_BYTE_CAP`）。推断 45 秒 1080p H.264 远低于这个数，未验证。

## 同类产品

- **LibTV**：已上线，并称「全球联合首发 Kling 4.5 Preview」。首页 https://www.libtv.com/ 写着「Kling 4.5 ¥0.07/秒起」「Kling 4.5 Preview仅18积分/秒」。报道 https://tech.ifeng.com/c/8ysIw9m3tGJ（2026-12-15）提到「支持最高45秒视频直出」，以及样片模式「先用成本更低的480p视频验证创意、分镜及拍法」。生成框露出哪些参数要登录才看得到，公开页和报道里没有，所以没看到。
- **TapNow**：没查到上线迹象。查过的地方：首页 https://www.tapnow.ai/（没有列具体模型名），`/models`（404），以及三次网页搜索（「TapNow Kling 4.5 Preview PixVerse V7」「tapnow.ai pixverse v7 OR kling 4.5」「TapNow 上线 可灵4.5 OR PixVerse V7 画布」）。ai-bot.cn 的介绍页 https://ai-bot.cn/tapnow/ 只列了 Hailuo2.3、Veo 3.1、Wan 2.5 等旧模型。
- 第三方旁证有冲突：Pixazo https://www.pixazo.ai/blog/introducing-kling-4-5-preview-api-pixverse-7-api-on-pixazo-api 说 Kling 4.5 Preview「返回无声片」，和 APIMart「始终带音轨」相反。这里按 APIMart 官方页为准，第三方说法不采用。

## 汇总

- 能力 28 项。
- 露出 11 项：现有直接用 9 项，要改 2 项。要改的是首帧、尾帧的花钱估算，改的是同一个文件里的同一个登记；kling-v4 的同一缺口一并修了，已用测试验证。
- 不露出 17 项：同一件事 3 项，模型无效 10 项，现在做不到 2 项（样片模式、精准模式），管道 2 项。
