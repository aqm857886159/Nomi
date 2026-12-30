# FLUX 3 Video（样片模式） · APIMart 能力表

- archetype: flux-3-video-sample
- vendor: apimart
- [官方请求文档](https://docs.apimart.ai/en/api-reference/videos/flux-3-video/generation.md)（2026-12-30 核对）

选样片模式时，三种生成方式都提交到 `POST /v1/videos/generations`，用 `data[0].task_id` 向 `GET /v1/tasks/{task_id}` 查询。成功后取 `result.videos[0].url`。视频为 H.264，开启同步声音时音频为 AAC。最终费用以查询结果 `cost` 为准，失败全额退还。

样片按秒计费，文档示例约为正片的三分之一。续拍用续拍单价，先按请求秒数预扣，交付较短时完成后退还差额。静音不打折。

| 项 | 文档原文 | 去处 | 落点 / 原因 |
| - | - | - | - |
| model | Fixed value: `flux-3-video` | 不露出 | `reason:管道`（目录区分样片，提交时使用主型号） |
| 文生视频 | **Text-to-video (t2v)** | 露出 | `mode:t2v` `prompt:t2v=required`（只用文字） |
| 图生视频 | **Image-to-video (i2v)** | 露出 | `mode:i2v` `prompt:i2v=required` |
| 视频续写 | **Video continuation (v2v)** | 露出 | `mode:v2v` `prompt:v2v=required` |
| 生成方式 mode | Explicit `mode` has highest priority. | 露出 | `fixed:t2v/mode=t2v` `fixed:i2v/mode=i2v` `fixed:v2v/mode=v2v`（按所选方式提交） |
| 关键帧 image_urls | Image-to-video keyframes, **1\~10**, public http(s) URL or base64 | 露出 | `slot:i2v/image_ref:10:image_urls`（1 张为首帧，2 张为首尾帧，3–10 张时中间帧等距排列。保持原序和重复帧，不指定逐帧时刻） |
| 源视频 video_urls | Same as `video_url`; uses the **first** item (compat) | 露出 | `slot:v2v/video_ref:1:video_urls`（只接一段 MP4） |
| 别名 video_url | Input video for continuation (mp4, public URL or base64) | 不露出 | `absent:video_url` `reason:同一件事`（兼读单值，统一提交 `video_urls`） |
| 画幅 aspect_ratio | Options: `21:9`, `2:1`, `16:9`, `4:3`, `1:1`, `3:4`, `9:16`, or `auto` | 露出 | `param:*/aspect_ratio=auto,21:9,2:1,16:9,4:3,1:1,3:4,9:16@auto` |
| 样片清晰度 resolution | Draft mode (`draft:true`) **only** allows `hd`. | 露出 | `param:*/resolution=hd@hd`（仅 `hd`，即 720p 档） |
| 时长 duration | Duration in seconds, integer **5\~20**, default `5` | 露出 | `param:*/duration=5..20@5`（整秒，不支持自动时长） |
| 同步声音 audio | Generate synced audio, default `true`. | 露出 | `param:*/audio=bool@true` |
| 安全容忍度 safety_tolerance | Moderation tolerance **0\~4**, default `2` | 露出 | `param:*/safety_tolerance=0,1,2,3,4@2` |
| 提交前审核 nsfw_check | Whether to run content moderation before submitting the video task. | 露出 | `param:*/nsfw_check=bool@false`（开启时审核提示词和输入图） |
| 样片开关 draft | Draft mode: \~**1/3 price** low-quality preview | 不露出 | `reason:同一件事`（选择本目录行即发 `draft:true`，没有第二个开关） |
| 转正片的样片号 draft_from_task_id | Draft → final: ID of **your** successful draft task | 不露出 | `reason:管道`（由「出高清」带入本人成功样片的任务号，不手填） |

「出高清」是已有样片上的后续动作。默认 `fhd`（1080p 档），也可选 `hd`。请求仅含 `model`、`draft_from_task_id` 和 `resolution`，不再发送 `draft`、提示词、时长或参考素材。正片另按全价收费，不抵扣样片费，续拍样片按续拍正片费率结算。文档没有给出样片有效期。
