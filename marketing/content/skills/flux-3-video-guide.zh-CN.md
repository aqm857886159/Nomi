> Nomi 说明：本技能包内置了 Black Forest Labs 官方的 6 篇 FLUX 3 视频专项参考（位于 `references/`，按需查阅）。时长、画幅、清晰度与草稿/缓存能力以你在 Nomi 中所选 FLUX 3 模型的实际参数为准。

# FLUX 3 视频路由指南

把创作需求分派到最少、最对口的专项指南；如果任务本身已经明确指向单一工作，直接选用对应专项即可。

| 创作者需求 | 对应参考文档 |
| --- | --- |
| 生成前诊断或修复提示词问题 | `references/prompt-doctor.md` |
| 为全新镜头撰写文生视频提示词 | `references/cinematic-inserts.md` |
| 基于已有图片或视频素材继续生成 | `references/keyframes-continuation.md` |
| 设计对白、旁白、环境音、音效或配乐 | `references/audio-dialogue.md` |
| 给镜头加上胶片、录像带等年代感外观 | `references/archival-formats.md` |
| 提交任务、增强画质与技术复核 | `flux-3-generate` |
| 制作带旁白的完整产品广告片 | `references/product-ads.md` |

## 默认推进顺序

按以下顺序推进，已经完成的阶段直接跳过（英文流程原图见下方代码块）：

```text
Prompt Doctor (until READY; owns the shot-structure decision)
  → Cinematic Inserts OR Keyframes & Continuation (one, chosen by whether
    supplied media must constrain the result)
  → Audio & Dialogue (only when sound matters)
  → Generate (only when execution is requested)
```

中文顺序对照：**提示词诊断**（确定镜头结构并过检）→ **电影插入镜** 或 **关键帧续写**（按有没有现成图/视频二选一）→ **音频与对白**（需要声音时再补）→ **提交生成**。

## 关键交接与成本原则

- **先出草稿再定终版。** 完整高清渲染耗时较长，还没验证过的创意先跑草稿，挑中满意的草稿再按全质量重放。
- **阶段交接信息要完整。** 每次在专项之间交接时，写清预期结果、路由模式（`t2v`、`i2v`/`keyframes`、`v2v`/`start_video` 或 `draft_enhance`/`draft_cache`）、唯一必要动作、素材角色、不可变要素、交付规格（时长、画幅、清晰度、镜头结构）、运镜、音频、文字策略与潜在风险，让下一环节不用自己瞎猜关键决定。
- **确定性需求留给后期。** 精确字体排版、逐帧口型对齐、终混音频等要求，应放进明确的后期剪辑计划，而不是硬靠生成模型一次赌出来。

官方文档参考：[docs.bfl.ai](https://docs.bfl.ai)

## 内置专项参考目录

- `references/prompt-doctor.md` — 诊断弱提示词或失败提示词（附 `references/prompt-doctor-brief-template.md`）
- `references/archival-formats.md` — 年代胶片、磁带、广播质感与可核验的画质特征线索
- `references/audio-dialogue.md` — 原生音频、对白节奏、环境声与混音边界
- `references/cinematic-inserts.md` — 电影感插入镜写法（附 `references/cinematic-inserts-field-guide.md` 与 `references/cinematic-inserts-review-scorecard.md`）
- `references/keyframes-continuation.md` — 首尾关键帧、镜头续写与起始视频控制
- `references/product-ads.md` — 产品广告镜头规划（附 `references/product-ads-pipeline.md`）
