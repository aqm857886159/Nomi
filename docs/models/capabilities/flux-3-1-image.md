# FLUX 3.1 图像 · APIMart 能力表

- archetype: flux-3.1-image
- vendor: apimart
- 文档：https://docs.apimart.ai/cn/api-reference/images/flux-3.1-image/generation.md；模型页 https://apimart.ai/zh/model/flux-3.1-image ；价目 https://api.apimart.ai/api/pricing/model?model=flux-3.1-image 。均为 2026-12-22 取。
- 格式按 [README](./README.md)。

## 能力表

| 项 | 文档原文 | 去处 | 落点 / 原因 |
| - | - | - | - |
| 方式：文生图 | `图片描述或编辑指令` | 露出 | `mode:t2i` `prompt:t2i=required` |
| 方式：改图 / 多图参考 | `图片编辑和多图参考都使用这个字段。` | 露出 | `mode:i2i` `prompt:i2i=required` `slot:i2i/image_ref:10:image_urls` |
| 画质模式 mode | `quality` 优先细节，`fast` 优先生成速度 | 露出 | `param:t2i+i2i/mode=quality,fast@quality` |
| 提交前内容审核 nsfw_check | `是否在创建任务前对提示词和输入图片进行 APIMart 内容预审` | 露出 | `param:*/nsfw_check=bool@false` |
| 像素档 resolution | `1MP`（默认，别名 `1k`、`hd`）、`2MP`、`4MP`、`8MP`、`12MP`、`16MP` | 露出 | `param:*/resolution=1MP,2MP,4MP,8MP,12MP,16MP@1MP` |
| 像素档别名（1k / hd / fhd / 2k / qhd / uhd / 4k） | `预设像素档位，取值不区分大小写。` | 不露出 | `reason:同一件事`（同一档的别名） |
| 文生图比例 | `输出画幅。支持下列比例。` | 露出 | `param:t2i/aspect_ratio=auto,21:9,2:1,16:9,3:2,7:5,4:3,5:4,1:1,4:5,3:4,5:7,2:3,9:16,1:2,9:21@auto` |
| 改图比例（含跟随首图） | `match_first_image` 使用第一张参考图的画幅 | 露出 | `param:i2i/aspect_ratio=auto,match_first_image,21:9,2:1,16:9,3:2,7:5,4:3,5:4,1:1,4:5,3:4,5:7,2:3,9:16,1:2,9:21@auto` |
| 画幅别名 size | `可代替 aspect_ratio 指定画幅。也可传 2048x1536 这样的精确尺寸。` | 不露出 | `absent:size` `reason:同一件事`（比例走 aspect_ratio，精确尺寸走 width + height） |
| 自定义宽高 width / height | `自定义宽度和高度须一起传入。总像素须为 250,000–16,822,272` | 露出 | `param:*/custom_width` `param:*/custom_height` `absent:width` `absent:height`（两个都填时不发 resolution / aspect_ratio；范围之外由供应商回 400，不建任务） |
| 蒙版 mask_url | `局部编辑的蒙版，可通过 mask 传入。` | 不露出 | `reason:现在做不到` `condition:生成框有蒙版涂抹控件后露出；现在只给无界面调用方（档案 headlessReferenceKeys），改图请求里照发` |
| 定位框 bounding_boxes | `可选 1–32 个框。只接受 id、desc、bbox、from、src_bbox 和 tgt_bbox。` | 不露出 | `absent:bounding_boxes` `reason:现在做不到` `condition:生成框有画框控件后露出（新控件要先出样张拍板）` |
| 联网参考 grounding | `off` 关闭，`auto` 由模型决定是否检索，`force` 始终检索 | 露出 | `param:*/grounding=off,auto,force@off` |
| 输出格式 output_format | `图片输出格式。支持 jpeg 和 png。` | 露出 | `param:*/output_format=jpeg,png@jpeg` |
| 安全容忍度 safety_tolerance | `内容安全容忍度，取值为 0–4，0 最严格。` | 露出 | `param:*/safety_tolerance=0,1,2,3,4@2` |
| 张数 n | `每次生成一张图片。省略此字段或传 1。` | 不露出 | `absent:n` `reason:管道` |
| seed | `省略 seed 和 negative_prompt` | 不露出 | `absent:seed` `reason:模型无效` |
| negative_prompt | `省略 seed 和 negative_prompt` | 不露出 | `absent:negative_prompt` `reason:模型无效` |
| model | 固定为 `flux-3.1-image` | 不露出 | `reason:管道` |

计价：按张，只看模式 × 像素档；自定义宽高按总像素归档（模型页「如何计费」）。没核实：真实出图、蒙版与自定义宽高的上游实际表现。
