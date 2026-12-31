# MAGI-2.5 · kie 能力表

- archetype: magi-2-5-kie
- vendor: kie
- 文档（2026-12-31）[text](https://docs.kie.ai/market/magi-2-5/text-to-video) · [image](https://docs.kie.ai/market/magi-2-5/image-to-video) · [reference](https://docs.kie.ai/market/magi-2-5/reference-to-video)

参考视频和音频每段 2–30 秒，各自合计不超过 30 秒。图生跟随首帧。参考模式至少提供一种素材。16 积分/输出秒，10 积分/输入视频秒，输入视频逐段四舍五入再相加。

| 项 | 文档原文 | 去处 | 落点 / 原因 |
| - | - | - | - |
| model | magi-2-5/text-to-video | 露出 | `mode:t2v` `prompt:t2v=required` |
| image-to-video | magi-2-5/image-to-video | 露出 | `mode:i2v` `prompt:i2v=required` |
| reference-to-video | magi-2-5/reference-to-video | 露出 | `mode:ref` `prompt:ref=required` |
| callBackUrl | The callback URL | 不露出 | `reason:管道` |
| prompt | up to 20,000 characters | 露出 | `mode:t2v` `mode:i2v` `mode:ref` |
| duration | 4 to 30 seconds | 露出 | `param:*/duration=4..30@5` |
| resolution | Only 1080p | 替创作者定 | `absent:resolution` `source:产品已定·#601` |
| aspect_ratio | 16:9, 9:16, 1:1, 4:3, 3:4, 21:9, adaptive | 露出 | `param:t2v+ref/aspect_ratio=16:9,9:16,1:1,4:3,3:4,21:9,adaptive@16:9` |
| generate_audio | default: true | 露出 | `param:*/generate_audio=bool@true` |
| seed | 0–4294967295 | 露出 | `param:*/seed=0..4294967295` |
| enhance_prompt | On by default | 露出 | `param:*/enhance_prompt=bool@true` |
| watermark | Off by default | 露出 | `param:*/watermark=bool@false` |
| first_frame_url | first-frame image | 露出 | `slot:i2v/first_frame:1:first_frame_url` |
| last_frame_url | last-frame image | 露出 | `slot:i2v/last_frame:1:last_frame_url` |
| reference_image_urls | up to 50 reference images | 露出 | `slot:ref/image_ref:50:reference_image_urls` |
| reference_video_urls | up to 10 reference videos | 露出 | `slot:ref/video_ref:10:reference_video_urls` |
| reference_audio_urls | up to 10 reference audio clips | 露出 | `slot:ref/audio_ref:10:reference_audio_urls` |
