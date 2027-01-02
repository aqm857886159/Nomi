# Seed Audio 1.5 · APIMart 能力表

- archetype: seed-audio-1.5
- vendor: apimart
- 文档：[Seed Audio 1.5 Audio Generation](https://docs.apimart.ai/en/api-reference/audios/seed-audio-1-5/generation.md)（2026-12-14 核对）

| 项 | 文档原文 | 去处 | 落点 / 原因 |
| - | - | - | - |
| model | Use `seed-audio-1.5`. | 不露出 | `reason:管道` `absent:model` |
| task_type 音频生成 | `generate` creates audio from a prompt, with optional references. | 露出 | `mode:generate` `prompt:generate=required` |
| task_type 音轨分离 | `separate` splits one audio file into up to 6 tracks. | 露出 | `mode:separate` `prompt:separate=required` `slot:separate/audio_ref:1:audio_urls` |
| task_type 视频配音 | `dubbing` translates and replaces the dialogue in a video. | 露出 | `mode:dubbing` `prompt:dubbing=optional` `slot:dubbing/video_ref:1:video_urls` |
| audio_urls | `generate` accepts up to 6 entries. | 露出 | `slot:generate/audio_ref:6:audio_urls` |
| image_urls | `generate` accepts one reference image. When using an image, omit `audio_urls` and `video_urls`. | 露出 | `slot:generate/image_ref:1:image_urls` |
| video_urls | Accepts one video URL. Use it as a reference for `generate`. It is required for `dubbing` and must be omitted for `separate`. | 露出 | `slot:generate/video_ref:1:video_urls` |
| preset_voice | a preset voice `speaker://<voice_id>`, or a custom voice `file://voice-…` | 露出 | `param:generate/preset_voice` |
| output_format | Choose `mp3`, `wav`, `pcm`, or `ogg_opus`. | 露出 | `param:*/output_format=mp3,wav,pcm,ogg_opus@mp3` |
| audio_config | `generate` also accepts `speech_rate` (-50 to 100), `loudness_rate` (-50 to 100), and `pitch_rate` (-12 to 12). | 露出 | `param:generate/speech_rate=-50..100@0` `param:generate/loudness_rate=-50..100@0` `param:generate/pitch_rate=-12..12@0` |
| sample_rate | `sample_rate` sets the sample rate. | 待定 | `pending:接口页没有列出可选采样率` |
| include | Pass an array to request extra assets. `subtitles.srt` and `subtitles.jsonl` return subtitles for `generate` or `dubbing`. `subtitles_source.srt` and `subtitles_source.jsonl` return source-language subtitles for `dubbing` only. | 露出 | `param:generate/include_srt=bool@false` `param:generate/include_jsonl=bool@false` `param:dubbing/include_video=bool@false` `param:dubbing/include_srt=bool@false` `param:dubbing/include_jsonl=bool@false` `param:dubbing/include_source_srt=bool@false` `param:dubbing/include_source_jsonl=bool@false` |
| include 的 video_url | `video_url` returns the finished video and requires video input. | 露出 | `param:generate/include_video=bool@false` `when:generate/include_video=true:slotEmpty:video_ref` `when:dubbing/include_video=true:slotEmpty:video_ref` |
| dubbing_config | Required for `dubbing`. Set `target_language` to a code listed below. | 露出 | `param:dubbing/target_language=zh,en,ja,ko,th,vi,id,ms,fil,hi,ar,tr,ru,de,fr,it,es-ES,es-MX,pt-BR,pt-PT,nl,pl,sv,no,da,fi,cs,hu,ro,el@zh` |
| glossaries | Optionally set `glossaries` (up to 20 term pairs) | 露出 | `param:dubbing/glossary` |
| custom_subtitle | `custom_subtitle` (a URL to an existing translated SRT file). Use at most one of these fields. | 露出 | `param:dubbing/custom_subtitle` |
| dialogue_enhancement | `dialogue_enhancement` accepts `off`, `low`, `medium`, or `high`. | 露出 | `param:dubbing/dialogue_enhancement=off,low,medium,high@off` |
| watermark | Set to `true` to add an audio watermark. | 露出 | `param:*/watermark=bool@false` |
