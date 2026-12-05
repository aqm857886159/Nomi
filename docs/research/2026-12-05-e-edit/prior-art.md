# 【伙伴 · E-edit · G0】Agent 剪辑外部调研（标准、开源内核、工具面、分析库与单源 Schema）

> 调研日期：2026-12-05 · 关联方向：E-edit（Agent 原生视频剪辑，对齐 ChatCut 并落实本地优先粗剪方向）  
> 基准来源：仓库实核（`origin/main` 与 `origin/docs/editing-direction-rough-cut-first`）+ GitHub API / npm / 官方文档在线实核（全部链接 HTTP 200、星标与提交日期为 2026-12-05 当日实测）。

---

## 一、仓库既有基线与方向约束（读码实核）

在评估外部方案前，先核清 Nomi 已有底座与已拍板方向，避免「重复造轮子」或「违背产品边界」：

| 层次 | 仓库现况（repo-relative 锚点） | 关键发现 |
|---|---|---|
| **方向拍板（§5.0 & §6）** | `docs/plan/2026-10-28-editing-direction-rough-cut-first.md`（`origin/docs/editing-direction-rough-cut-first`） | **§5.0 已拍板**：人和 Agent 共改时间轴走「**直接落盘、留检查点、随时回滚**」，除花钱与不可逆操作外不再每步弹审批卡；补「按片段判冲突」与「锁定人手改过的片段」。**§5.2/§5.3**：砍掉 P2 重型合成器（特效/遮罩/关键帧/变速/自由加轨），冻结时间轴复杂 UI，力气压在 **E2 粗剪补声 → OTIO 导出（§6，取代逆向剪映草稿）→ 标注/划区间预览（G'）**。 |
| **既有方案与原则** | `docs/plan/2026-09-09-agent-native-editing-plan.md`、`docs/research/2026-09-09-nomi-editing-architecture-analysis.md`、`docs/research/2026-09-09-agent-tool-surface-minimalism.md` | 确定了 **A'–G'**（X1–X5 修正落点）与**极简原语工具面**：常驻控制在 ~16 个以内，`edit_timeline(operations[])` 为单工具 `ops-union` 投影，**禁止**拆成 `move_clip`/`trim_clip`/`split_clip` 等上百个独立工具。 |
| **确定性时间轴内核（L1/L2）** | `src/workbench/timeline/kernel/timelineKernel.ts`、`src/workbench/timeline/timelineTypes.ts` | 已有 `TimelineState`（固定 3 轨 `image`/`video`/`audio` + `textClips[]` + `transitions[]`，帧原生）与 `TimelineOperation`（`move`/`remove`/`split`/`trim`/`source-window`/`ripple`/`transition`/`text`×4/`clip-audio`），自带 `applyTimelineOperations` 事务执行、`timelineRevision` CAS 乐观锁、`validateTimeline` 与 `diffTimelines`。 |
| **单源 Schema 与双通道（L5/L6）** | `package.json`（`zod@^3.25.76`、`zod-to-json-schema@3.25.1`）、`electron/shared/agentCapabilities/`（`timelineRead.ts`、`timelineWrite.ts`、`verbs/writeVerbs.ts`、`verbs/verbProjections.ts`、`modelVisibleJsonSchema.ts`、`electron/capabilityCore/mcpTransportSchemaFromZod.ts`） | `edit_timeline` 与 `undo` **已接入** `writeVerbs.ts` 与 `timelineCapabilityTarget.ts`，但当前仍挂着 `nextAction: "user_sees_review_card"` 且使用整轴 `baseRevision` CAS（待按 §5.0 改直接落盘 + 片段级冲突检查点）。`propose_edit_plan` 已从模型面移除，仅保留在传输层方法词表。 |
| **预览/导出同源链（L3/L4）** | `electron/export/`（`exportPlanner.ts`、`exportManifest.ts`、`ffmpegFiltergraph.ts`、`ffmpegCommandBuilder.ts`、`ffmpegRunner.ts`、`exportAuditManifest.ts`、`mediaProbe.ts`）、`package.json`（`@ffmpeg-installer/ffmpeg@^1.1.0`、`@ffprobe-installer/ffprobe@^2.1.2`） | 导出链完整且与渲染层预览共用同一帧级语义（取景 `contain`/`cover`+`scale`+`offset`、片段音频 `gainDb`/`muted`/`fadeIn`/`fadeOut`、转场 `dissolve`/`fade`、全画幅文字 PNG overlay）。注：`match_cut`/`whip_pan` 目前在 `ffmpegFiltergraph.ts` 退回硬切并产生 warning。 |
| **本地语音转写（L0）** | `electron/localSpeech/`（`localSpeechServer.ts`、`localSpeechTranscribe.ts`、`localSpeechSegments.ts`）、`electron/shared/localSpeech/localSpeechAssets.ts`、`docs/engineering/framework-boundaries.json` | **已使用 `whisper.cpp`**（钉死 `OpenWhispr/whisper.cpp@0.0.10` sidecar HTTP `/inference` + Silero VAD v5.1.2 + `large-v3-turbo-q5_0` 权重）。**关键现状**：请求已带 `response_format=verbose_json`，但 `localSpeechServer.ts:217-244` 的 `parseInferenceResponse` 当前只提取段级 `{ start, end, text }`，尚未提取 `words[]` 词级时间戳；且 `framework-boundaries.json` 已明令禁止引入 `faster-whisper`/`sherpa-onnx`/`whisper-rs` 第二引擎。 |
| **视频分析原语（L0）** | `electron/video/detectShotCuts.ts`、`electron/video/extractVideoFrame.ts`、`electron/video/extractAudioTrack.ts`、`electron/video/deconstructVideo.ts` | **切镜检测已存在**：两趟 FFmpeg（`select='gt(scene,0.1)',metadata=print` + 按整数 `pts` 点名拼 8 列联系表 + 2 帧去重 `SHOT_CUT_DEDUPE_FRAMES=2` + 按分数上限 `MAX_CUTS=120`）。抽帧（`first`/`last`/秒数夹紧 `END_MARGIN_SECONDS=0.1`）与抽音轨（16kHz 单声道 64kbps）已存在，但尚未抽成独立理解资产供剪辑 Agent 查询。 |

---

## 二、外部开源项目、标准与库逐项实核

> **接入裁决口径**：每项仅使用三种主裁决之一——`直接接入（加依赖）`、`改造后用`、`只学做法`（对仓库已内置的 `FFmpeg`、`whisper.cpp`、`zod`，标注「只学做法 / 复用既有依赖，不新加外部包」）。

### 2.1 时间轴交换标准（Timeline Interchange Standard）

#### 1. OpenTimelineIO（`AcademySoftwareFoundation/OpenTimelineIO`）
- **地址**：https://github.com/AcademySoftwareFoundation/OpenTimelineIO · 文档：https://opentimelineio.readthedocs.io/en/latest/
- **解决什么问题**：由 Pixar 发起、Academy Software Foundation（ASWF）托管的开放时间轴交换 API 与 JSON Schema 标准（`.otio` / `.otioz`），用于在不同 NLE（DaVinci Resolve、Premiere Pro、Avid、Blender 等）之间无损传递轨道、片段、入出点、空隙、转场、标记与素材外部引用，替代语义贫乏的 EDL 或厂商绑定的 FCPXML。
- **许可 / 活跃度**：`Apache-2.0` · **2,140★** · 最近提交 `2026-12-03` · 最新 Tag `v0.18.1`
- **Schema / JSON 核心结构实核**：
  - 每个序列化对象携带 `"OTIO_SCHEMA": "<Type>.<Version>"` 自描述版本标签，支持单类型独立演进：
    - 顶层 `Timeline.1`（`name`、`global_start_time`: `RationalTime.1`、`tracks`: `Stack.1`）
    - 容器 `Stack.1` → `Track.1`（`kind`: `"Video"` | `"Audio"`、`children`）
    - 轨道元素 `Clip.2`（`source_range`: `TimeRange.1`、`media_reference`: `ExternalReference.1` 含 `target_url` 与 `available_range`）、`Gap.1`、`Transition.1`（`transition_type`、`in_offset`、`out_offset`）、`Marker.2`（`marked_range`、`color`、`name`、`metadata`）
    - 精密时间基：`RationalTime.1`（`{ value, rate }`）+ `TimeRange.1`（`{ start_time, duration }`），天然与 Nomi 的帧原生整型坐标（`fps` + `startFrame`/`endFrame`/`offsetStartFrame`）无浮点误差一一映射。
- **Premiere / DaVinci 互操作实况**：
  - **DaVinci Resolve**：18.5 起原生支持 `.otio` / `.otioz` 导入导出（`File > Import/Export > Timeline`），是业界最稳定的 OTIO 枢纽。
  - **Adobe Premiere Pro**：已提供原生 OTIO 导入/导出支持（beta 起步并持续迭代），但实务中部分专有特效/转场与画幅元数据仍会降级为硬切或需进入后微调，跨软往返常以 Resolve 作中转验证。
  - **JS/TS 生态**：ASWF 官方核为 C++ / Python（无官方 JS/TS SDK）；npm 上 `opentimelineio@0.1.0` 实为个人仓库 `fifteen42/otio.js`（**3★**、`MIT`、`2026-04-12`），属早期个人包，不适合做生产依赖。
- **接入裁决**：`只学做法`（不引入 Python 运行时或第三方个人 npm 包；在 TS 内按 OTIO 官方 JSON Schema 直接序列化合法 `.otio` 文档，并用 DaVinci Resolve / Python `opentimelineio` 校验器作门岗或真机回归验证）。
- **G2 设计必须回答的问题（承接 §6）**：
  1. **直接Schema对齐 vs 有损映射边界**：Nomi 固定 3 轨（`image`/`video`/`audio`）+ 独立 `textClips[]`（PNG overlay）如何落进 OTIO `Stack.1` 的 `Track.1`（例如 `image` 轨与 `video` 轨合并或分列 `V1/V2`；`textClips` 是进独立字幕/标题 `Track` 还是附带 `Marker`/`Effect` metadata；`clipFraming` 的 `contain`/`cover`+`scale`+`offset` 能否无损转成 `LinearTimeWarp`/transform metadata 还是明确标为「Nomi 预览构图在 NLE 需重确认」）。
  2. **外部媒体引用契约**：`ExternalReference.1.target_url` 用相对路径（配合 `.otioz` 打包或项目目录相对引用）还是 `file://` 绝对路径，确保用户把项目文件夹发给剪辑师或在 Resolve 打开时不丢链。
  3. **真实往返验收**：按 `§9` 要求，在 G2 验收阶段用真实 6–10 镜 AI 短片导出 `.otio` 并在 DaVinci Resolve（及可选 Premiere）实机导入，逐项核对轨道、帧精确入出点、转场与音轨对齐。

---

### 2.2 开源视频编辑器内核与声明式 FFmpeg 库

| 项目 | 解决什么问题 | 许可 | Stars / 最近提交 | 核心机制（操作模型 / 撤销 / 渲染） | 接入裁决 |
|---|---|---|---|---|---|
| **mifi/editly**<br>https://github.com/mifi/editly | 基于 Node.js + FFmpeg + headless-gl/Fabric.js 的声明式 JSON 视频拼接与转场渲染 CLI/SDK | `MIT` | **5,673★**<br>`2025-05-12` | 输入声明式 `clips[]` JSON spec，流式逐帧喂给 FFmpeg；支持自定义 Canvas/Fabric/GLSL shader 转场。**无**交互式预览内核、**无**增量操作/撤销/检查点模型、依赖 `gl` + `canvas` 原生编译。 | `只学做法`（Nomi 已有 `exportManifest` + `ffmpegFiltergraph`，且受 §5.2 约束不扩 GL 转场；只借鉴其流式/声明式 spec 思路，不加原生编译包） |
| **OpenCut-app/OpenCut**<br>https://github.com/OpenCut-app/OpenCut<br>（旧版 `OpenCut-app/opencut-classic`：`MIT`，**304★**，`archived: true`，`2026-05-17`） | 开源剪映替代品（原 Web 端 TS/React 现已归档至 `opencut-classic`，主仓正全面重写为 Rust GPUI 跨端桌面+Web+`crates/media` 内核） | `MIT` | **99,912★**<br>`2026-09-24` | 主仓处于 Rust 架构重写期（规划 Editor API + 插件 + Headless + MCP），当前 Web 端仅存路由壳；旧版命令/历史架构已冻结归档，与 Nomi 的 Electron + TS `timelineKernel.ts` 技术栈异构且稳定性不足。 | `只学做法`（跟踪其 Editor API / 命令模式思路，不接入正在重写的 Rust 内核或已归档的 classic） |
| **diffusionstudio/core**<br>https://github.com/diffusionstudio/core | 基于浏览器 Canvas2D + WebCodecs 硬件加速的 TS 声明式时间轴合成与渲染引擎 | `MPL-2.0` | **1,252★**<br>`2025-11-18` | 提供 `Composition` / `Layer` / `VideoClip`、关键帧、遮罩、音频包络、**checkpoints** 与浏览器端实时播放+硬件编码导出。但**强绑定浏览器 WebCodecs/DOM 环境**（主进程 headless Node 无法直接运行），且 `MPL-2.0` 与 Nomi 已有成熟 `ffmpegFiltergraph.ts` 导出链重叠、会造成预览与导出两套渲染器分叉。 | `只学做法`（借鉴其 `checkpoints` 与 `SEQUENTIAL` 轨道模式语义；不替代 Nomi 现有的同源预览/FFmpeg 导出核） |
| **remotion-dev/remotion**<br>https://github.com/remotion-dev/remotion<br>许可：https://www.remotion.dev/license | 用 React 组件以帧为单位程序化生成与渲染视频（含 `@remotion/player` 预览、服务端 headless 渲染与 OTIO 导出能力） | **自定义商业许可**<br>（`NOASSERTION`；≤3 人免费，**4+ 人营利组织需购公司授权**；禁二改转售衍生框架） | **77,773★**<br>`2026-12-05` | OpenChatCut 的渲染底座（预览与导出同套 React 组件帧求值，自带 `export-opentimeline` 文档说明）。但 **Remotion License 与 Nomi 的 `AGPL-3.0-only` 开源定位及 4+ 人团队商业使用直接冲突**，且引入 Chromium/Puppeteer 级渲染管线违背 Nomi 轻量化粗剪目标。 | `只学做法`（学习其「预览与导出帧求值同源」与 OTIO 导出映射文档，**绝不引入依赖**） |

---

### 2.3 Agent 剪辑工具面与交互范式

| 产品 / 仓库 | 定位与许可 | Stars / 最近提交 | 工具面与核心交互最新实核（相对 09-09 文档增量） | 与 Nomi 的取舍 |
|---|---|---|---|---|
| **OpenChatCut**<br>https://github.com/0xsline/OpenChatCut | 开源本地优先对话式 AI 剪辑器（Electron + React + **Remotion 4** + MCP）<br>`AGPL-3.0` | **3,494★**（较 09-09 的 1,653★ 翻倍）<br>`2026-12-02` | 工具面膨胀至 **149 个工具**（`assets/agent/openchatcut-tool-schemas.json`：`edit` 125 个 + `ask` 24 个），新增代码化生成门（`generate-tool-catalog.mts --check`）、默认启用**本地 Whisper**、新增 `manage_design_style`、`apply_caption_avoidance`、`place_graphics_in_safe_zone`、`manage_markers`（marker-note-v2）、`read_script`/`apply_script`、`verify_export` 等。**关键机制实核**：`edit_item` 与 `undo_last_change` 仍走 `propose→confirm→apply` 逐卡确认；`manage_versions` 提供命名快照（`restore` 二次 `confirm`）；保留 `export_jianying_draft`（依赖 `capcut-cli`）。 | `只学做法`（参考其 `read_script`/`apply_script` 幂等戳、`find_transcript` 时间坐标定位、`detect_scenes`/`verify_export`、`manage_markers` 语义；绕开其 149 工具碎片化与每步弹窗确认） |
| **ChatCut（官方）**<br>https://chatcut.io<br>开源插件仓：https://github.com/ChatCut-Inc/agent-plugin | 闭源 SaaS + Desktop（提供外部托管 MCP `api.chatcut.io/api/external-mcp/mcp` 与本地 Desktop MCP + 多宿主插件包）<br>插件仓 `Apache-2.0` | 插件仓 **1,135★**<br>`2026-12-04` | 已上线 **Antigravity Desktop 插件**（`antigravity-desktop/`），740MB 桌面端自带本地 MCP 与 Skill 自动注册。核心纪律在 `editing-and-project-workflows.md` 固化为：① **发现阶梯**（`read_project` → `preview_timeline` 分页/帧图 → `inspect_item`）；② **直接修改可见时间轴**，不以导出 MP4 冒充完成；③ **先验旧后动刀**（防用户手改覆盖）；④ **改后视觉验证**（合成帧回读）。 | `只学做法`（学习其发现阶梯、帧原生坐标、改后视觉验证与不冒充完成纪律；不做闭源云端项目与庞杂生成插件全家桶） |
| **Descript（Underlord）**<br>https://help.descript.com/ai-assistant/revert | 商业文本式剪辑标杆 + AI 协作者 Underlord（闭源） | —（文档 2026-12-05 HTTP 200） | **文本即剪辑**（删除/重排文稿即改音视频）+ **直接改+自动检查点**：Underlord 每次改项目前自动在对话流存 Checkpoint，消息下方直接挂一键 **Revert** 按钮，同时与编辑器 `Cmd+Z` 及项目 Version History 分层共存。 | `只学做法`（直接对齐其「改前自动建检查点 + 对话里一键 Revert + 文本式剪辑 B'/C'」交互模型） |

#### 关键回答：Nomi 在哪里有意绕开了 ChatCut / OpenChatCut？（「我们哪里绕开了它」）

1. **工具面：极简原语组合（~16–20 工具）绕开 149 个碎片工具**  
   OpenChatCut 从 120 膨到 149 个工具（既有细碎的 `move_item`/`set_item_timing`/`split_item`/`remove_item`/`duplicate_item`，又叠了一层大而全的 `edit_item` 和各种专域 CRUD），必须靠 `ToolSearch` 延迟加载救火。Nomi **坚持单一 `ops-union` 投影**（`edit_timeline(operations[])` 直接由 `timelineKernel.ts` 的 `TimelineOperation` 联合类型 derive），新增能力优先加操作分支而非加新工具，把常驻核心工具压在 16–20 个内，避开模型工具选择准确率断崖（Berkeley 数据：20+ 工具骤降至 65–78%）。
2. **协作安全：直接落盘 + 按片段判冲突 + 锁定手改，绕开「步步弹卡」与「全轴整批拒收」**  
   OpenChatCut 至今连 `edit_item` 和 `undo_last_change` 都走 `propose→confirm→apply` 弹卡确认，拖慢剪辑节奏；而纯直接落盘（部分商业产品）又没有保护用户手改的机制。Nomi 按 **§5.0 已拍板方向** 绕开两头陷阱：**时间轴常规编辑直接落盘 + 改前自动存检查点 + 聊天内一行摘要与一键回滚**，同时把乐观锁从「整轴 revision 冲突全盘作废」升级为「**按片段判冲突 + 默认锁定用户手改片段**」，仅把确认卡留给**花钱**（配音/生图/生视频）与**不可逆**操作。
3. **领域纵深：分镜/制作流同源 + OTIO 交专业 NLE，绕开全能重型剪辑器与加密私有格式**  
   ChatCut 与 OpenChatCut 走「通用全能编辑器」路线（WebGL 特效/滤镜/211 个 React MG 模板/关键帧/剪映草稿逆向）。Nomi 按 **§5.2/§5.3/§6** 有意绕开这条红海：① 利用独有的**创作分镜结构与 `productionRun` 预算账本**做 E2 确定性粗剪，不用 AI 盲猜；② 放弃关键帧/变速/自建 WebGL 合成器，冻结时间轴 UI，把精修通过 **OTIO（Apache-2.0）** 交给 DaVinci Resolve / Premiere Pro；③ 放弃随时会因上游加密而断裂的剪映草稿逆向（`pyJianYingDraft` 已验证剪映 6+ 加密 `draft_content.json`）。
4. **渲染与许可：本地同源帧语义 + AGPL 纯净栈，绕开 Remotion 授权地雷**  
   OpenChatCut 深度绑定 Remotion 4 渲染预览与导出，导致任何基于它的商业团队（4+ 人）都必须跨过 Remotion Company License 门槛。Nomi 自持轻量 `timelineKernel.ts` + `ffmpegFiltergraph.ts`（预览与导出同源帧语义），不引入 Remotion、Chromium 渲染进程或 MPL/专有许可包。

---

### 2.4 媒体分析库与许可证审查（语音转写 / 切镜 / 音频节拍与响度）

#### A. 词级时间戳语音转写（Word-level Timestamps ASR）

| 方案 | 解决什么问题 | 许可 | Stars / 最近提交 | 在 Nomi 的实况与评估 | 接入裁决 |
|---|---|---|---|---|---|
| **ggml-org/whisper.cpp**（**仓库已内置**）<br>https://github.com/ggml-org/whisper.cpp | 跨平台本地 C++ ASR 引擎，原生支持 `--vad`（Silero）、`language=auto` 与 `verbose_json` 词级时间戳（`words[]` / `-wt` / `-dtw`） | `MIT` | **55,918★**<br>`2026-12-01` | Nomi `electron/localSpeech/` 已用 `OpenWhispr/whisper.cpp@0.0.10` sidecar 并传了 `response_format=verbose_json`，实测 `server.cpp` 在 `verbose_json` 下默认开启 per-token 时间戳并输出 `words[]`；**只是 `localSpeechServer.ts` 目前丢弃了 `words[]`**！且 `framework-boundaries.json` 明确锁死单引擎。 | **复用既有依赖（不新加包）**；改造 `localSpeechServer.ts` 解析 `words[]` 并向上透传（`只学做法` 补充 `-dtw` 精度参数调研） |
| **k2-fsa/sherpa-onnx**<br>https://github.com/k2-fsa/sherpa-onnx | 基于 ONNX Runtime 的离线语音全套（Paraformer/SenseVoice/Whisper/Speaker Diarization） | `Apache-2.0` | **16,460★**<br>`2026-12-05` | 中文/说话人分离强，但引入会直接触发 `framework-boundaries.json` 的 `no-second-engine` 门岗红灯，且会额外增加跨平台二进制分发与校验成本。v1 词级时间戳无需引入；仅作未来 **v2 说话人分离（Diarization）** 候选观察。 | `只学做法`（v1 禁止接入；仅登记为 v2 说话人分离备选） |
| **huggingface/transformers.js**（`@huggingface/transformers`）<br>https://github.com/huggingface/transformers.js | JS/WASM/WebGPU 跑 HuggingFace 模型（Whisper / CLIP / 音频分类）；仓库 `package.json` 已有 `onnxruntime-web@1.21.0` | `Apache-2.0` | **16,476★**<br>`2026-12-03` | 在 Node/Electron 下跑 Whisper 比原生 Metal `whisper.cpp`（实测 M5 **11.5×–13.2× 实时**）慢且内存不可控；对本地转写属于重复造轮子。不过 `@huggingface/transformers` 的纯 JS/ONNX 管线对未来可选端侧特征（如无需独立 sidecar 的轻量语义嵌入）有参考价值。 | `只学做法`（不用于 ASR，避免与 `whisper.cpp` 双引擎冲突） |

#### B. 画面切镜检测（Shot-Cut Detection）

| 方案 | 解决什么问题 | 许可 | Stars / 最近提交 | 在 Nomi 的实况与评估 | 接入裁决 |
|---|---|---|---|---|---|
| **FFmpeg `select='gt(scene,...)'` / `scdet`**（**仓库已内置**）<br>https://github.com/FFmpeg/FFmpeg<br>滤镜文档：https://ffmpeg.org/ffmpeg-filters.html | 视频画面场景切换检测，内置两种滤镜：`select='gt(scene,T)'`（SAD 帧差分数 `lavfi.scene_score`）与 `scdet`（带运动自适应的 `lavfi.scdet.s_score`） | `LGPL-2.1+` / `GPL-2.0+`（随构建参数；Nomi 已随 `@ffmpeg-installer/ffmpeg` 分发） | **68,938★**<br>`2026-12-05` | `electron/video/detectShotCuts.ts` **已实现**两趟法（`gt(scene,0.1)` 全集 + 整数 `pts` 点名联系表 + 2 帧去重），零新依赖、已过真素材验收。可评估用 `scdet`（抗渐变/运动误报更稳）做小幅参数对比，但不需换库。 | **复用既有依赖（不新加包）** |
| **Breakthrough/PySceneDetect**<br>https://github.com/Breakthrough/PySceneDetect | Python + OpenCV 专业切镜检测（`ContentDetector` HSV 阈值、`AdaptiveDetector` 抗相机摇移、`ThresholdDetector` 淡入淡出） | `BSD-3-Clause` | **5,762★**<br>`2026-12-05` | 算法比单 `gt(scene)` 强（尤其 `AdaptiveDetector` 处理运镜防误切），但强依赖 **Python + OpenCV**——Nomi 打包链与本地转写调研（`2026-09-17-local-transcription.md`）已明确排除了要求用户装 Python 运行时的路线。 | `只学做法`（借鉴其 `AdaptiveDetector` 滑动窗口均值比值去重思路优化 `detectShotCuts.ts` 算法，不引入 Python 依赖） |

#### C. 音频节拍 / 响度 / 静音检测（Beat / Loudness / Silence）

| 方案 | 解决什么问题 | 许可 | Stars / 最近提交 | 在 Nomi 的实况与评估 | 接入裁决 |
|---|---|---|---|---|---|
| **FFmpeg `ebur128` / `astats` / `silencedetect`**（**仓库已内置**）<br>https://ffmpeg.org/ffmpeg-filters.html | EBU R128 综合响度（`I` LUFS / `TP` 真峰值）、逐帧 RMS 能量包络（`astats=metadata=1:reset=1`）、静音区间起止检测（`silencedetect=noise=...:d=...`） | `LGPL-2.1+` / `GPL-2.0+`（已有） | **68,938★**<br>`2026-12-05` | 零新依赖、跨平台主进程可跑：`silencedetect` 与 `ebur128` 可直接支撑口播静音清理与音轨响度分析；`astats` / PCM 解码能量包络配合 TS 确定性 onset/autocorrelation 算法即可实现 **E' 节拍检测**（`detect_beats`），无需重型模型即可起步。 | **复用既有依赖（不新加包）** |
| **chrisguttandin/web-audio-beat-detector**<br>https://github.com/chrisguttandin/web-audio-beat-detector | 基于浏览器 Web Audio API（`AudioBuffer` + 滤波峰值自相关）估算 BPM 与首拍偏移 `offset` | `MIT` | **683★**<br>`2026-08-30` | MIT 轻量纯 TS/JS（npm 依赖 `standardized-audio-context` 生态），但**只返回全局 BPM 与第一拍 offset，不返回逐拍 timestamp 数组**（对于变拍/流行曲卡点会漂移），且依赖 Web Audio API（必须在渲染层解码）。 | `只学做法`（若在主进程用 FFmpeg 抽单声道 PCM float32 流做包络 onset 峰值拾取 + 局部节拍网格，既脱离浏览器线程又能输出逐拍时间点；不强依赖它） |
| **MTG/essentia.js**<br>https://github.com/MTG/essentia.js | 学术级音乐信息检索（MIR）WASM 库，支持精准 `BeatTrackerDegara` / `RhythmExtractor2013` / 响度 / 调性 | **`AGPL-3.0`**（⚠️ 强传染性警示） | **875★**<br>`2025-12-10` | 功能虽最强（真逐拍跟踪而非单一 BPM），但 **AGPL-3.0** 存在传染风险（虽然 Nomi 本身也是 `AGPL-3.0-only`，但若未来技能/插件或商业双许可切分需避免被底层分析库锁死在 AGPL，必须警惕；且 WASM 体积大、近一年已很少更新）。 | `只学做法`（**⚠️ 规避 `AGPL-3.0` 传染与大 WASM 包袱**，不直接引入；先用 FFmpeg PCM + 确定性 TS onset 算法实现 E'，复杂变拍音乐留待后续评测） |

---

### 2.5 单源 Schema（`zod` + `zod-to-json-schema`）与 Nomi 现状实核

- **`colinhacks/zod`**：https://github.com/colinhacks/zod · `MIT` · **44,628★** · `2026-12-02`（npm 最新 `4.6.7`，Nomi 当前锁 `^3.25.76`）
- **`StefanTerdell/zod-to-json-schema`**：https://github.com/StefanTerdell/zod-to-json-schema · `ISC` · **1,250★** · `2026-03-27` · **⚠️ 已归档（`archived: true`）**（npm 最新 `3.25.2`，Nomi 当前锁 `3.25.1`）
- **为什么 `zod-to-json-schema` 被归档**：Zod v4 已内置官方 `z.toJSONSchema()`，上游作者停止维护独立转换器。
- **Nomi 当前如何优雅解决单源 Schema（实核结论）**：
  Nomi 已经在 `electron/shared/agentCapabilities/` 构建了比一般开源项目更严谨的「**单一真相源 + 机器投影 + 发布门岗**」流水线，E-edit 应**直接沿用并收口到这套机制，不升 Zod v4（避免跨主版本破坏性迁移挤占 E-edit 预算）**：
  1. **契约即真源**：`timelineRead.ts` / `timelineWrite.ts` 用 Zod 3 定义宿主侧权威语义 Schema（`timelineOperationSchema`、`timelineEditPlanSchema`、`timelineWriteSemanticInputSchema`）。
  2. **扁平化与投影**：
     - `flatModelInput.ts`（`flattenDiscriminatedUnion`）把多操作 `z.union` 拍平为模型友好单对象数组；
     - `verbs/verbProjections.ts` 通过 `.omit()` / `.extend()` 派生模型面，并用编译期类型 `HostFill<Host, Model>` 强制宿主补齐被隐藏字段，补完后重过同一份 `semanticSchema.parse()`。
  3. **唯一发布出口与跨供应商净化**：
     - 内部 lane 统一经 `modelVisibleJsonSchema.ts`（`toPublishedJsonSchema` → `toStandardModelSchema`）剥离过渡态 `JSON_TEXT_BRANCH_MARKER`、把 `$schema`/`default`/`minLength`/`maxLength` 转为模型可读说明并消除 Anthropic 丢根级 `anyOf` 与 Google OpenAPI 3.03 拒 `const` 的供应商陷阱；
     - 外部 MCP 统一经 `mcpTransportSchemaFromZod.ts` 派生 `tools/list` 广播 Schema，并共用同一份白名单检查 `collectStandardSchemaFailures`。
  4. **待补的一道门（沿用架构分析 X1）**：让 `timelineOperationSchema` 的操作词表与 `src/workbench/timeline/kernel/timelineKernel.ts` 的 `TimelineOperation` 类型 + `ffmpegFiltergraph.ts` 支持转场集合在编译期/测试门岗（`check:timeline-contract`）锁死一致，避免像 `match_cut`/`whip_pan` 那样契约发布出来、导出却退回硬切。
  - **接入裁决**：`复用既有依赖`（维持 `zod@^3.25.76` + `zod-to-json-schema@3.25.1` 不升级；将 Zod v4 `z.toJSONSchema()` 迁移记为技术栈线独立评估项，不阻塞 E-edit）。

---

## 三、框架 / SDK 四列表（`它提供 / 我们用了 / 我们另写了 / 我们拆散了`）

| 能力域 / 外部底座 | 它提供 | 我们用了 | 我们另写了 | 我们拆散了 |
|---|---|---|---|---|
| **Zod 3 + `zod-to-json-schema`**<br>（`zod@3.25.76`、`3.25.1`） | 运行时类型校验、`omit`/`extend` 派生、JSON Schema draft-07 导出、`superRefine` 交叉校验 | 宿主契约唯一真源校验、`VerbProjection` 模型面派生、JSON Schema 转换入口 | `modelVisibleJsonSchema.ts`（跨模型供应商关键词净化：去根 `anyOf`/去 `const`/去运输文本分支）、`mcpTransportSchemaFromZod.ts`（外部聚合超集拍平）、`HostFill` 编译期防漏补字段 | 不允许在 MCP 与内部 lane 各写一份手抄 Schema；**删掉**手抄 JSON Schema 广播双轨 |
| **FFmpeg / FFprobe**<br>（`@ffmpeg-installer/ffmpeg`、`@ffprobe-installer/ffprobe`） | 多媒体解码/探测、复杂滤镜图合成（scale/overlay/blend/afade/amix）、`select`/`scdet`/`ebur128`/`astats`/`silencedetect` 原语 | `mediaProbe` 探测、导出 MP4 `ffmpegFiltergraph`、抽帧 `extractVideoFrame`、抽音轨 `extractAudioTrack`、切镜 `detectShotCuts`、及后续 E' 节拍/响度/抽帧验证原语 | `exportPlanner`→`exportManifest`→`ffmpegFiltergraph` 帧精确映射（与渲染层预览同源算式）、2 帧切镜去重与 `pts` 点名联系表、`exportAuditManifest` | 不另写底层音视频编解码器；**不引入** `editly` / `PySceneDetect` / `essentia.js` 等重型/Python/AGPL 二次封装 |
| **`whisper.cpp` sidecar**<br>（`OpenWhispr/whisper.cpp@0.0.10` + Silero VAD v5.1.2） | 本地多语言 ASR、`--vad` 静音防幻听、`language=auto`、`/inference` `verbose_json`（含段级与词级 `words[]` 时间戳） | `LocalSpeechServer` 回环 sidecar 进程、`verbose_json` 段级转写结果 | 30s 整数倍窗口分段 + 句子边界接缝归并（`localSpeechSegments.ts`）、逐文件 sha256 资产校验、按显式动作切云端（禁止静默扣费）；**待补**：透传 `words[]` 并落 `TranscriptAsset` | 不自研 ASR 推理；**明令禁止**引入 `sherpa-onnx` / `faster-whisper` / `whisper-rs` 第二语音引擎 |
| **OpenTimelineIO（ASWF 标准）** | `OTIO_SCHEMA` JSON 规范（`Timeline.1` / `Stack.1` / `Track.1` / `Clip.2` / `Gap.1` / `Transition.1` / `Marker.2` / `RationalTime.1` / `TimeRange.1`） | G2 直接按官方 `.otio` JSON Schema 序列化导出（面向 DaVinci Resolve / Premiere） | Nomi 3 轨 + `textClips` + `clipFraming` 到 OTIO `Stack.1` 的领域映射与无损边界说明、项目相对媒体引用解析 | **不引入** Python OTIO 运行时或个人玩具 npm 包 `opentimelineio@0.1.0`；**砍掉**逆向加密剪映草稿方案 |
| **Zustand / Immer / `zundo`**<br>（`package.json` 既有） | 不可变状态更新与双栈撤销/重做时间旅行 | 渲染层 Store 与历史底层基础设施 | `workbench-session-history`（`historyMiddleware.ts`）：按项目生命周期隔离历史实例、§5.0 **Agent 改前自动检查点 + 按片段冲突检测 + `⌘Z` 多区焦点路由** | 不在 Agent 侧另写独立时间旅行引擎；按 §5.0 **删掉**时间轴常规编辑的审批卡确认链路 |

---

## 四、`docs/engineering/self-written.json` 自写领域理由声明

依据 P0「只写我们独有的」及 `docs/engineering/self-written.json` 现行规则，E-edit 涉及的自写模块必须严格落在领域边界内，理由只认**领域约束**：

1. **确定性时间轴内核语义**（已有：`src/workbench/timeline/` 与 `src/workbench/timeline/kernel/timelineKernel.ts`）
   - **领域理由**：Nomi 的时间轴刻意收紧为「分镜粗剪 3 轨 + 独立文字叠加层 + 显式 `cut`/转场元数据 + 帧原生 `clipFraming`/`clipAudio`」，且承担「Agent 操作投影唯一源 + 渲染预览与 FFmpeg 导出同源算式」的双重不变量。现成库中，Remotion 许可冲突且绑 React 渲染树、Diffusion Studio 绑浏览器 WebCodecs、OpenCut 正处于 Rust 重写期、Editly 无交互操作/校验语义——没有任何第三方内核能直接表达 Nomi 的领域不变量与确定性 CAS diff。
2. **项目分镜 / 画布卡片联动与采纳桥**（已有：`src/workbench/adoption/`、`src/workbench/capability/`、`electron/productionRun/`）
   - **领域理由**：Nomi 的核心护城河是「创作剧本 → 分镜表 → 生成画布节点（含参考槽/角色一致性/按镜头花钱账本）→ 结构化粗剪 E2 拼片 → 就地重生成补镜头」的闭环。所有外部纯剪辑产品（OpenChatCut / OpenCut / Descript）均无「分镜卡片到时间轴片段双向 provenance（`sourceNodeId`）+ 付费额度门控」这一概念，必须自写且已归属 `domainRoots`。
3. **原子回滚检查点与按片段人机协同冲突保护**（待扩：`src/workbench/history/` 已有 `workbench-session-history` 登记，需随 §5.0 扩展）
   - **领域理由**：已登记的 `workbench-session-history` 明确指出通用 `zundo` 只管简单双栈撤销，不了解 Nomi 的项目切换销毁、跨区域（画布/时间轴/布局）快捷键归属、以及 **§5.0 拍板的人机共改语义**——即「Agent 写入前自动建立命名检查点、按片段级别而非整轴拒绝冲突、锁定人手精调过的片段不被 Agent/节拍器静默覆盖、历史记录区分人与 Agent 来源」。这是目前同类产品公开文档中的空白区，必须基于 `timelineKernel` + 既有 `historyMiddleware.ts` 在领域层实现并更新 `self-written.json` 登记。
4. **单源跨供应商 Schema 净化与 `TimelineOperation` 一致性投影**（已有：`electron/shared/agentCapabilities/`、`electron/capabilityCore/mcp*`）
   - **领域理由**：Nomi 同时服务内部 `pi` lane（多模型供应商直连，需规避 Anthropic `anyOf` / Google `const` 等静默失效）与外部 MCP 客户端（需派生扁平可构造 `tools/list` 并绑定付费/项目租约安全边界），同时约束模型面只暴露内核与导出器真正支持的能力子集。这是跨「多 LLM 供应商怪癖 × 本地付费安全闸 × 时间轴确定性内核」的复合领域约束，无现成通用库可替代。

---

## 五、对后续 Gate（G1/G2）的直接输入清单

1. **G1 契约与工具面收口**：
   - 将 `edit_timeline` 从「弹审批卡（`user_sees_review_card`）」改回 **§5.0 直接落盘 + 改前自动检查点 + 一键回滚**，并删掉时间轴常规编辑的审批卡路径；升级 `timelineKernel` / `timelineCapabilityTarget` 为**片段级冲突检测 + 用户手改片段锁定**。
   - 新增 `check:timeline-contract` 一致性门，锁死 `TimelineOperation`（kernel）≡ `edit_timeline`（Zod schema）≡ `ffmpegFiltergraph` 支持集（诚实剔除或显式标记尚未实现的转场，消除隐性降级）。
2. **G2 理解层（B'/E'）与 OTIO 交换格式**：
   - **B' 词级转写**：零新依赖改造 `electron/localSpeech/localSpeechServer.ts` 解析 `whisper.cpp` `verbose_json` 自带的 `words[]`，抽出共享 `electron/video/transcribe.ts`（统一服务拆解与剪辑 `read_transcript`/`find_transcript`，并评估 C' `read_script`/`apply_script`）。
   - **E' 节拍与响度**：直接基于既有 `@ffmpeg-installer/ffmpeg`（`ebur128`/`silencedetect` + PCM 包络 onset 检测），不引入 `essentia.js`（避 `AGPL-3.0` 与重型 WASM）或 `PySceneDetect`（避 Python）。
   - **D' 验证环**：复用 `ffmpegFiltergraph` / 渲染层帧 resolver 实现有界 `preview_timeline_frames`（不漏本地路径）。
   - **OTIO 导出（§6）**：直接按 ASWF `OpenTimelineIO` JSON Schema v1/v2 在 TS 实现 `.otio` 导出器，G2 设计卡必须先给出「Nomi 3 轨 + `textClips` + `clipFraming` → OTIO 映射与已知有损项对照表」，并以真素材在 DaVinci Resolve 实机打开验证入出点精确对齐。
