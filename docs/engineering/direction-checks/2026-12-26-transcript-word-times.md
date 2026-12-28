# 方向检查：口播稿的时间不够准，助手也听不到

**这一处的全图在哪**：表外（本机听写 → 读稿缓存 → 助手读稿 / 生成字幕 / 拆解，一条链，唯一主人 `electron/video/transcriptCache.ts` 与 `electron/video/understanding.ts`）。

### 0. 一句话根因

听写能力只接进了「拆解」一条路，读稿那条路只会读缓存；引擎给出的词级信息在解析那一步整批丢掉，下游只剩整段时间。

### 1. 归类表

| 现象 | 直接原因 | 类 |
|---|---|---|
| 助手让用户「先去转写」，界面上没有这个按钮 | `understanding.ts` 读稿遇到没缓存只回 `untranscribed`，没有去听的路 | 能力在，没接到用它的那个入口 |
| 助手问用户识别模型文件在哪 | 下载与启动只在拆解里走得到 | 同上 |
| 助手没听过就断言镜头无声 | 回执没区分「没听过」和「没有声音」 | 表示层缺状态 |
| 词尾时间偏几秒，剪下来切在半句 | `localSpeechServer.ts` 解析只留整段 start/end/text；静音过滤开着，词时间还会漂 | 下游丢字段 |
| 中文口播整段没有一个标点，字幕断在半句上（12-27 做自动字幕时听出来的） | 分句靠标点和停顿（`segmentsFromWords`），送给引擎时却没要它写标点 | 下游要靠的东西，没在问引擎的那一步要 |

| 一分钟以上的旁白少了整句（12-27 上字幕时看出来的） | 判断「是不是编出来的」用了引擎给整句的起止，它越说越偏，后面的真话被当成落在没人说话的地方 | 收了一份不准的时间，又拿它做判断 |
| 音乐后面的第一句没了 | 人声检测在音乐后面会漏掉整句，我们跟着跳过 8 秒以上的空处 | 拿检测的「没人」当成一定没人 |

### 2. 为什么这一类会一直出现

「读稿」和「听写」是两个入口各接各的：新加的读口只认缓存；稿子的形状里没有「词」这一层，所以引擎给得再细也到不了剪辑的人手里。三条体验铁律里落到第 ⑫ 条（点了 = 以为的：说「剪一条」就该剪出那句话）。

12-27 补：两种时间并排摆着，就会有人拿错的那种做判断。整句的起止不再收进来，代码里没有东西可拿；短的合成音量不出这个错，所以回归换成三分钟的公开朗读（`localSpeechHeard.test.ts`，只存引擎的回答和原文，不存录音）。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 新的读稿入口（外部助手、搜索台词）同样只回「没转写」 | 在没缓存的项目上调 `dispatchTranscriptRead`，看是否拿到台词 |
| 按句剪的切点落在字中间 | 合成音已知词尾时间，比读稿里的句尾 |
| 静音和纯音乐素材读出凭空的句子 | 对静音、纯音乐文件跑本机听写 |
| 要标点的那句开场自己混进稿子，或者把英文听成中文 | 静音、呼吸声、一开头就说话、纯英文的片子各听一遍；`localSpeechServer.test.ts` 钉住「只给中文、念出来就丢」 |

### 4. 靶子独立性检查

- 合成音的词尾时间由拼接时的样本点算出，不取自听写引擎本身。
- 英文错字率的原文取自古登堡计划的公有领域文本，不是本仓库写的。
- 真人口播的词尾手标本条线做不了，写「未验证」。

### 5. 这一整块归谁（P0）

这一整块：把素材里的话变成带时间的句子和词，并让读它的人（助手、字幕、拆解）拿到同一份。
归谁：听写归 whisper.cpp 的 server（OpenWhispr 打包 0.0.10，https://github.com/ggml-org/whisper.cpp 的 `-dtw` 词级对齐）；缓存与读稿归 `electron/video/transcriptCache.ts` 和 `electron/video/understanding.ts`。
我们哪里绕开了它：`electron/localSpeech/localSpeechServer.ts` 的 `parseInferenceResponse` 把引擎返回的 `words` 整批丢掉，且没开 `-dtw`；`electron/localSpeech/localSpeechSegments.ts` 按引擎整段出句，没走仓库里已有的分句函数 `electron/catalog/transcriptSegments.ts` 的 `segmentsFromWords`；`electron/video/understanding.ts` 读稿分支没有接听写主人 `transcribeVideo`。

标点归同一个引擎：whisper.cpp 的 `prompt` 参数就是给它看上文的写法的（https://github.com/ggml-org/whisper.cpp/tree/master/examples/server ），模型作者的说明把「留住标点」列为它的用处之一（https://developers.openai.com/api/docs/guides/speech-to-text ）。所以不另接一个加标点的模型，也不在字幕那头猜断句；先用引擎自己的 `detect_language` 认出语言，再按那种语言给。

语言也归同一个引擎：它认语言时会报自己有几成把握（`detected_language_probability`），也收调用方指定的语言（`language`）。把握不到九成的那一处，用同一份素材里说得最多的语言去听，不接第二个认语言的模型。

**成熟实现对照**

- L1：whisper.cpp 自带 DTW 词级时间（头文件注明实验性：https://github.com/ggml-org/whisper.cpp/blob/master/include/whisper.h ）。静音过滤开着时词时间没映射回原时间轴，上游修复仍未合入（https://github.com/ggml-org/whisper.cpp/pull/3764 ）。
- L2：WhisperX 用第二个对齐模型（wav2vec2）做强制对齐，每种语言一个模型，数字等字典外字符没有时间（https://github.com/m-bain/whisperX ）。faster-whisper 给 `word_timestamps` 并用 Silero VAD 去静音（https://github.com/SYSTRAN/faster-whisper ）。两者都要 Python 运行时，桌面应用不带。
- L3：按稿剪辑的界面本条不动。

保留自写的部分只有领域约束：长素材分块要能逐块报进度、单块重试。

**自写登记 `send-cost-public-estimate`**：本条只在 `electron/ai/onboarding/vendorPricePreview.ts` 的 `quoteFinalRequest` 里把本机听写和本地 ComfyUI 归到同一支「本机跑」（全仓只在这里判），不新增价目逻辑。现在不换现成方案：约价要靠本仓库的节点、变体和最终请求才能算，没有库能接；登记里写的条件（请求构造器直接给出只读报价投影，或公开价读取迁进模型连接的统一主人）达到时合并。

**自写登记 `video-transcript-asset-cache`**：本条在 `electron/video/transcriptCache.ts` 里只加一件事：稿子带了词以后，读稿时把词的秒数换成项目帧。存在哪、按源文件认身份、原子落盘都没动，仍走登记里写的那几处现成设施。现在不换现成方案：通用缓存不认识项目目录边界，也分不清「没听过」「没有声音」「只听到一半」，而这三种状态正是这次出事的地方。登记里写的条件（所有源媒体的分析结果统一迁进工程的清单索引存储）达到时合进去，删掉这个模块。

### 6. 三条路对比表

| 选项 | 做什么 | 代价 | 同一类还会不会出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 读稿处加一句更好的提示，让用户自己去拆解 | 很小 | 会：没有入口可点，词时间照丢 | 用户继续被支使 | 否 |
| 换一种做法 | 读稿遇到没听过就调同一个听写主人；接引擎自带的词级时间，分句走已有的 `segmentsFromWords`，稿子带词 | 中等；要量准不准 | 读口都走 `executeTranscriptReadCapability`；词在稿子形状里，下游不用各自猜 | DTW 精度不够就得换对齐器（候选 sherpa-onnx，本条不换） | 是 |
| 删掉 | 听写时不再开静音过滤（12-27 补：模型文件留着，只拿它先问「哪几处有人说话」） | 多问一次，十几毫秒 | 词时间漂移这一类不再有来源 | 只量响度时，音乐和音效照样出凭空的句子（45 段里 40 多段）；先问过之后剩 2 段 | 随「换一种做法」一起，以实测为准 |

### 7. 用户要权衡的核心

第一次用要下约 575MB 识别文件（问一次），换来之后听写免费、不出本机、助手自己听。

## 特征测试清单

`electron/video/understanding.test.ts`（缓存、帧换算、失败不冒充完成）、`electron/localSpeech/localSpeechSegments.test.ts`（分块）、`electron/catalog/transcriptSegments.test.ts`（分句）。
