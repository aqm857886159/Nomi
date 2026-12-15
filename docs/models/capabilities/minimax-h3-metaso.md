# MiniMax H3 · Metaso 能力表

- archetype: minimax-h3-metaso
- vendor: metaso
- 文档：https://metaso.cn/minimax-h3/api-docs/llms.txt（2026-12-15 取，L164、L302–624）
- 格式说明见 [README](./README.md)。

| 项 | 文档原文 | 去处 | 落点 / 原因 |
| - | - | - | - |
| 方式：文生视频 | `同时支持文生视频（t2va）` | 露出 | `mode:t2v` `prompt:t2v=required` |
| 方式：首帧驱动 | `首尾帧图生视频（i2va）` | 露出 | `mode:first` `prompt:first=required` `slot:first/first_frame:1:first_frame_url` |
| 方式：首尾帧 | `first_frame 与 last_frame 各自最多 1 张` | 露出 | `mode:firstlast` `prompt:firstlast=required` `slot:firstlast/first_frame:1:first_frame_url` `slot:firstlast/last_frame:1:last_frame_url` |
| 方式：多模态参考 | `多模态参考生视频（r2va，图片+视频+音频）` | 露出 | `mode:ref` `prompt:ref=required` |
| 方式：首尾帧 + 参考图混用 | `MiniMax-H3 支持首尾帧与 reference_image 混用（总图片 ≤ 9），但首尾帧不可与视频/音频混用` | 露出 | `mode:firstlast_ref` `prompt:firstlast_ref=required` `slot:firstlast_ref/first_frame:1:first_frame_url` `slot:firstlast_ref/last_frame:1:last_frame_url` `slot:firstlast_ref/image_ref:8:reference_image_urls` `total:firstlast_ref=9` |
| 参考图 ≤9 | `多模态参考图片上限：图片 ≤ 9 张（含参考图）` | 露出 | `slot:ref/image_ref:9:reference_image_urls` |
| 参考视频 ≤3（合计 ≤15s） | `视频 ≤ 3（总 ≤ 15s）` | 露出 | `slot:ref/video_ref:3:reference_video_urls` |
| 参考音频 ≤3，不能单独给 | `音频 ≤ 3（总 ≤ 15s）；MiniMax-H3 rule: Cannot be used alone; must be paired with a reference image or reference video` | 露出 | `slot:ref/audio_ref:3:reference_audio_urls` `requires:ref/audio_ref=image_ref\|video_ref` |
| 比例 `ratio`：文生（禁用 adaptive） | `21:9 \| 16:9 \| 4:3 \| 1:1 \| 3:4 \| 9:16；纯文生视频不支持 adaptive` | 露出 | `param:t2v/aspect_ratio=21:9,16:9,4:3,1:1,3:4,9:16@16:9` |
| 比例：图生与参考（含 adaptive） | `adaptive \| 21:9 \| 16:9 \| 4:3 \| 1:1 \| 3:4 \| 9:16；图生/参考生视频推荐 adaptive` | 露出 | `param:first+firstlast+ref+firstlast_ref/aspect_ratio=adaptive,21:9,16:9,4:3,1:1,3:4,9:16@adaptive` |
| 清晰度 480p / 512p / 768P / 1080p / 2K | `480p \| 512p \| 768P \| 1080p \| 2K` | 露出 | `param:*/resolution=480p,512p,768P,1080p,2K@480p` |
| 时长 4–30s（2K 限 4–15s） | `4–30（2K 为 4–15）` | 露出 | `param:*/duration=4..30@4` `constrain:*/duration:resolution=2K=>4,5,6,7,8,9,10,11,12,13,14,15` |
| 优先通道 `fast_mode` | `fast_mode boolean false：使用优先通道加快排队与生成` | 露出 | `param:*/fast_mode=bool@false` |
| 随片提示词增强 `context_ir_enabled` | `context_ir_enabled boolean：控制是否启用 H3 Context IR 提示词增强` | 露出 | `param:*/context_ir_enabled=bool@false` |
| 声音开关 `generate_audio` | `generate_audio boolean true（默认） \| false` | 露出 | `param:*/generate_audio=bool@true` |
| 提取尾帧 `generate_tail_frame` | `generate_tail_frame boolean false：额外提取尾帧图（JPEG）` | 露出 | `param:*/generate_tail_frame=bool@false` |
| 水印 `aigc_watermark` | `aigc_watermark boolean false：是否添加 AIGC 显式水印` | 露出 | `param:*/aigc_watermark=bool@false` |
| 回调地址 `callback_url` | `仅 /api/minimax/v2 视频类接口支持的公网 HTTP(S) 异步回调地址` | 不露出 | `absent:callback_url` `reason:管道` |
| 协议包装字段 `model` / `content` | `model: MiniMax-H3；content[] 多模态输入对象数组` | 不露出 | `reason:管道` |
