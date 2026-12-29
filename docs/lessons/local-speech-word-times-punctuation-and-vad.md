# 本机听写：标点与认语言留给同一引擎，只收词级时间，VAD 先问不在听写里开

**结论**：改 `electron/localSpeech/`（字幕、自动转写、词级时间）时记住三条已实测的边界——① 标点和语言识别都走同一个 whisper.cpp 引擎，不另接模型；② 绝不把引擎的整句起止时间收进来做判断，只留词级时间；③ 听写时不开静音过滤（VAD），但保留 VAD 模型文件先问「哪几处有人说话」。

**触发场景**：中文口播字幕缺标点断在半句、一分钟以上旁白丢整句、纯音乐或音效出凭空字幕、单说一两个字的片段认错语言。

**为什么会踩**：
- 分句靠标点和停顿（`electron/catalog/transcriptSegments.ts#segmentsFromWords`），送给 whisper.cpp 时不给 `prompt` 就没标点；直接给中文提示会把英文听成中文或把开场句念进稿子。须先调 `detect_language`（`detected_language_probability < 0.9` 时改用同一份素材里说得最多的语言），只对中文给一句带标点的 `prompt`，念出来就丢（`electron/localSpeech/localSpeechServer.test.ts`）。
- 两种时间并排摆着就会拿错：whisper.cpp 的整句起止越说越偏，拿它判「是不是编出来的」会把一分钟后的真话当成静音丢掉。整句起止不再收进来；短合成音量不出这个错，回归用三分钟公开朗读（`electron/localSpeech/localSpeechHeard.test.ts`，只存引擎回答和原文，不存录音）。
- 听写里开静音过滤会让 DTW 词时间漂移；完全不问人声检测又会让音乐/音效凭空出 40 多段字幕；在音乐后跳过 8 秒空处会漏第一句。正解是听写时关静音过滤，仅用保留的 VAD 模型文件先问哪几处有人说话。

**出处**：2026-12-26–27 本地听写与字幕修复（`c8d643d5a0`、`cb49a70dce`、`ef8b62316d`、`9c7d9f2d0a`，合并自原 `2026-12-26-transcript-word-times.md`）。
