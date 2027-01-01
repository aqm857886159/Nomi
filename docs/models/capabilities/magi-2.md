# MAGI-2 · apimart 能力表

- archetype: magi-2
- vendor: apimart
- 文档（2026-12-31）[generation](https://docs.apimart.ai/en/api-reference/videos/magi-2/generation.md)

参考视频和音频每段 2–30 秒，各自合计建议不超过 30 秒。图生不支持 21:9，自动比例跟随首帧。参考模式至少提供一种素材。每输出秒 $0.08，参考素材不加价。

| 项 | 文档原文 | 去处 | 落点 / 原因 |
| - | - | - | - |
| model | MAGI-2 text-to-video | 露出 | `mode:t2v` `prompt:t2v=required` |
| image-to-video | MAGI-2 image-to-video | 露出 | `mode:i2v` `prompt:i2v=required` |
| reference-to-video | MAGI-2 reference-to-video | 露出 | `mode:ref` `prompt:ref=required` |
| prompt | 15,000 characters | 露出 | `mode:t2v` `mode:i2v` `mode:ref` |
| duration | 4 to 30 seconds | 露出 | `param:*/duration=4..30@5` |
| resolution | Only 1080p | 替创作者定 | `absent:resolution` `source:产品已定·#601` |
| aspect_ratio | 16:9, 9:16, 1:1, 4:3, 3:4, 21:9 | 露出 | `param:t2v+ref/aspect_ratio=16:9,9:16,1:1,4:3,3:4,21:9@16:9` |
| aspect_ratio | Image-to-video excludes 21:9 | 露出 | `param:i2v/aspect_ratio=auto,16:9,9:16,1:1,4:3,3:4@auto` |
| nsfw_check | default: false | 露出 | `param:*/nsfw_check=bool@false` |
| omni_reference_task_type | reference | 露出 | `fixed:ref/omni_reference_task_type=reference` |
| generate_audio | default: true | 露出 | `param:*/generate_audio=bool@true` |
| seed | 0–2147483647 | 露出 | `param:*/seed=0..2147483647` |
| enhance_prompt | SandBase channel | 露出 | `param:*/enhance_prompt=auto,true,false@auto` |
| audio | Alias for generate_audio | 不露出 | `reason:同一件事` |
| seconds | Alias for duration | 不露出 | `reason:同一件事` |
| image_with_roles | first_frame, last_frame or reference_image | 不露出 | `reason:同一件事` |
| first_frame_image | first-frame image | 露出 | `slot:i2v/first_frame:1:first_frame_image` |
| last_frame_image | last-frame image | 露出 | `slot:i2v/last_frame:1:last_frame_image` |
| image_urls | up to 10 reference images | 露出 | `slot:ref/image_ref:10:image_urls` |
| video_urls | up to 5 reference videos | 露出 | `slot:ref/video_ref:5:video_urls` |
| audio_urls | up to 5 reference audio clips | 露出 | `slot:ref/audio_ref:5:audio_urls` |
