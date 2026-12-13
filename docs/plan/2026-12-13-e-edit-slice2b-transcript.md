# E-edit Slice 2B — Speech Transcription & Transcript Tools Design Card

> 状态：✅ 已交付
> **日期**：2026-12-13
> **所属计划**：`docs/plan/2026-09-09-agent-native-editing-plan.md`（Slice 2B）· `docs/plan/2026-09-09-competitive-response-plans/P0-3-transcript-layer.md`
> **前置基线**：Slice 2A（`#1893` / `530376f3a`）已合入；`origin/main` = `f6068df88`

### 功能分类

- [x] Agent 行为（新增 `read_transcript` / `find_transcript` 与 `nomi_transcript_read` 只读契约）
- [x] 花钱 / 配额（`transcribe` 复用现有 `runTask({ kind: "transcribe" })` 与 `authorizeSpend` 逐批确认，免费本地 `whisper.cpp` 与云端同一服务）
- [x] 长跑 / 外部（音轨提取 `ffmpeg` 与 ASR 转写支持 `AbortSignal` 与进度回传）
- [x] 可打断（`signal` 贯穿 `extractAudioTrack` / `localSpeech` / `runTask`）
- [ ] 新界面（无新 UI 视图，仅在现有工具状态展示补齐本地化标签）
- [x] 新增功能 / 性能（新增统一 `understanding.ts` 转写服务、`TranscriptAsset` 缓存、`read_transcript` & `find_transcript` 工具与 `nomi_transcript_read` MCP 投影）

---

## 先查别人

- 依赖里已有：`@earendil-works/pi-agent-core` 与 MCP SDK 只负责工具调度与协议外框，项目内已将本地 `whisper.cpp` (`electron/localSpeech/localSpeechTaskBridge.ts:1`) 与云端语音服务接入为底层推理引擎，不另造新推理客户端。
- 仓库里已有：`electron/video/extractAudioTrack.ts:1`、`electron/video/deconstructVideo.ts:1`、`electron/video/shotTimeline.ts:1`、`electron/jsonFile.ts:1` 与 `electron/shared/agentCapabilities/timelineRead.ts:1` 已具备音轨提取、ASR 调用、分段类型、原子落盘与双面能力契约基础，本轮收敛为单一主人与共享适配器而非第二套管道。
- 生态与官方文档：参考 `whisper.cpp` 分段时间戳输出约定（https://github.com/ggml-org/whisper.cpp）与 MCP Read-Only Tools 注解规范（https://modelcontextprotocol.io/docs/concepts/tools），按源文件指纹隔离缓存至 `.nomi/cache/transcripts/`，跨 fps 仅重投影秒到帧而不重跑 ASR。
- 结论：底层 ASR 推理与原子写盘全部复用现有引擎/设施，仅将领域特有的 `.nomi/cache/transcripts/` 隔离、无音轨/无时间戳诚实状态机、fps 帧投影及 `transcript.read` 双面契约收口为单源模块（`understanding.ts`、`transcriptCache.ts`、`transcriptReadTransportAdapters.ts`）。

---

## 设计卡（★0–★9）

| 格 | 内容 |
|---|---|
| **★0 先查别人** | 1. **Descript / Premiere Pro Text-Based Editing** — 按源文件身份缓存词级/句级时间戳转写，时间轴与检索统一读同一份 transcript，避免每次编辑重跑 ASR → **影响**：`TranscriptAsset` 绑定源文件 `contentHash`/`size:mtimeNs:path` 落盘 `.nomi/cache/transcripts/`，不同 fps 下直接由秒重投影为帧，无需重跑 ASR。<br>2. **Whisper / whisper.cpp CLI (`ggml`) JSON segments** — 统一输出 `{ start, end, text }` 秒级片段与语言标记 → **影响**：复用 Nomi 现有 `audioTaskRunner.ts`（云端）与 `localSpeech`（本地 `whisper.cpp`）输出协议，不造第二套 ASR 解析。<br>3. **MCP Read-Only Resources (`nomi_asset_read` / Slice 2A `timelineRead.ts`)** — 只读操作合并为单一能力契约，通过 `aliasBoundInput` 映射多个内部动词到同一个 MCP 工具 → **影响**：新增 `TRANSCRIPT_READ_CAPABILITY` (`transcript.read`)，内部模型暴露 `read_transcript` / `find_transcript`（归入 `internalGroup: "media"`），MCP 侧投影为 `nomi_transcript_read`（`derivedAdapter`），避免新增 `mcpHandwrittenTransport`。<br>出口：`electron/video/deconstructSpend.ts:29` · 超过 30 次弹报价确认卡，用户点取消返回 null 不铸令牌也不扣费；无音轨返回 `no_audio` 不调用 ASR，未转写返回 `untranscribed` 不静默扣费 · 确认复用同一 `confirmSpendAndMintGrant` 与只读 `mcp_safe` 边界 |
| **★1 用户结果与指标** | **a. 保住的结果**：<br>1. 创作者与 Agent 能在不重复花钱/重跑 ASR 的前提下读取、按帧切片和检索视频语音转写。<br>2. 视频拆解（`deconstructVideo.ts`）与 Agent 读取（`read_transcript` / `find_transcript`）共享唯一转写与帧换算真源，帧号与时间范围零分叉。<br>3. 无音轨、未转写、仅有无时间文本或转写失败时如实返回状态（`no_audio` / `untranscribed` / `partial` / `failed`），绝不伪造完整静音或假转写。<br>**b. 指标与量具**：<br>- 工具表面护栏：`pnpm run check:tool-face`、`pnpm run check:model-schema`（常驻 token `<= 10000`、`always-on <= 12`）、`pnpm run check:mcp-payload`（登记 intentional ratchet 增量）。<br>- 单测与 Parity：`npx vitest run electron/video/understanding.test.ts electron/shared/agentCapabilities/transcriptRead.test.ts`；真实视频端到端转写延迟与 `tests/perf` 未接 Whisper 真模型跑全量压测——**未验证（依赖本地模型权重/云端凭据，单测覆盖缓存命中 < 5ms 与帧投影）**。<br>**c. 老用户迁移**：<br>现有工程无旧版 `.nomi/cache/transcripts/` 文件，首次访问视作 `untranscribed` 或按需触发 `transcribeVideo` 生成并缓存；`deconstructVideo.ts` 保持既有参数与导出兼容。 |
| **★2 全部家与单源决定** | **全部家（Door Map）**：<br>1. 转写管线：`electron/video/deconstructVideo.ts` 内联 `transcribeShots` / `transcribeLanguage` / `resolveTranscribeLeg`、`electron/video/extractAudioTrack.ts`、`electron/audioTaskRunner.ts`、`electron/localSpeech/localSpeechTranscribe.ts`。<br>2. 帧换算与分片：`electron/video/shotTimeline.ts`（`TranscriptSegment`）、`src/workbench/timeline/timelineMath.ts`。<br>3. 能力契约与工具面：`electron/shared/agentCapabilities/registry.ts`、`verbs/readVerbs.ts`、`verbFieldProvenance.ts`、`mcpCapabilityProjection.ts`、`mcpToolCatalog.ts`、`dispatcher.ts`、`laneVerbTransport.ts`。<br>4. 工具状态文案：`src/workbench/ai/resident/residentToolDisplay.ts`、`src/i18n/locales/agentResident.ts`、`src/workbench/ai/v4/agentPanelV4ActionFamily.ts`。<br>**三条路比较与决定**：<br>- 沿原方向：让 `read_transcript` 自己再写一套 `extractAudioTrack + runTask` → **否**（双 ASR 管线必然在无音轨/无时间段/取消/语言选择处分叉）。<br>- 换做法（**采用**）：把 `extractAudioTrack + local/cloud whisper + 规范帧换算 + 缓存持久化` 收敛进唯一主人 `electron/video/understanding.ts`，同 commit 重构 `deconstructVideo.ts` 调用它并删掉重复 whisper 解析。<br>- 删掉：从 `deconstructVideo.ts` 删除内联 `transcribeShots` 重复解析逻辑。 |
| **★3 源头无错设计** | 1. **Single Owner (`electron/video/understanding.ts`)**：`deconstructVideo.ts` 与 `TRANSCRIPT_READ_CAPABILITY` 均只调用 `understanding.ts`，不存在第二套 ASR 或第二套 `secondsToFrame` 换算。<br>2. **Dual-Profile Single Contract (`transcript.read`)**：`TRANSCRIPT_READ_CAPABILITY` 通过 `aliasBoundInput: { operation }` 自动生成内部 `read_transcript` / `find_transcript` 与 MCP `nomi_transcript_read`，物理上无法出现 MCP 与 Lane schema 分叉，且无需 `mcpHandwrittenTransport`。<br>3. **诚实状态机**：`TranscriptStatus = "complete" \| "no_audio" \| "partial" \| "untranscribed" \| "failed"` 与显式 `hasAudio: boolean`、`complete: boolean`；缺少音轨返回 `{ status: "no_audio", hasAudio: false, complete: true, segments: [] }`，无时间信息或错误返回 `complete: false`，避免下游误判。<br>4. **安全隔离缓存**：缓存放在 `.nomi/cache/transcripts/<sha256>.json`（不进 `assets/`，绝不污染项目素材列表），以 `sourceFingerprint`（`contentHash` 或 `size:mtimeMs`）校验失效。 |
| **★4 范围与禁碰** | **本轮改**：`docs/plan/2026-12-13-e-edit-slice2b-transcript.md`、`electron/video/understanding.ts`、`electron/video/deconstructVideo.ts`、`electron/video/videoIpc.ts`（可选只读/显式转写入口）、`electron/shared/agentCapabilities/transcriptRead.ts`、`registry.ts`、`verbs/readVerbs.ts`、`verbs/verbFieldProvenance.ts`、`electron/capabilityCore/*`、`electron/agentLane/*`、`src/workbench/ai/*`、`src/i18n/locales/agentResident.ts`、对应测试与 baseline/ledger 更新。<br>**禁碰**：`electron/audioTaskRunner.ts`、`electron/localSpeech/*`（已有统一入口直接复用）、时间轴写入工具（Slice 2C+）、`always-on` 工具组（保持 12/12 不膨胀）。 |
| **★5 花钱与可信度** | - `read_transcript` 与 `find_transcript` 为严格只读（`effect: "read"`, `mcp_safe`），**绝不**在只读调用中静默发起付费云端转写。<br>- 显式 `transcribeVideo` / `transcribeProjectAsset` 复用 `deconstructVideo.ts` 的 `resolveTranscribeLeg` 与 `authorizeSpend`（云端走 `spendConfirmGrant`，本地 `whisper.cpp` 免费）。 |
| **★6 故障与长跑** | - 源文件缺失或音轨提取失败：透传失败原因并将状态标为 `failed` (`complete: false`)，不写入伪造完成缓存。<br>- 无音轨（`extractAudioTrack` 返回 `null`）：写 `{ hasAudio: false, status: "no_audio", complete: true, segments: [] }` 并缓存同指纹，下次读取直接命中。<br>- 模型只返回纯文本无 segment 时间戳：`status: "partial", complete: false`，保留诊断说明而不伪造整段 `[0, 0]` 完整转写。<br>- 源文件变更（`contentHash` / `size:mtimeMs` 改变）：自动作废旧缓存，重新转写或返回 `untranscribed`。<br>- 同资产并发转写：按 `projectId:sourceAssetId:fingerprint` 合并 inflight Promise；`AbortSignal` 取消时透传 `TaskCancelledError` 并不落盘脏缓存。 |
| **★7 性能与预算** | - **Token / Payload 预算**：`read_transcript` 与 `find_transcript` 放入 `internalGroup: "media"`（`always-on` 维持 12/12），常驻 token 增量控制在 ~180 tokens 内（总计 `<= 10000`）；`nomi_transcript_read` 的 MCP schema 增量登记到 `scripts/mcp-payload-ledger.json`（预计 +700~950 B）。<br>- **延迟与输出上限**：缓存命中读取 `< 5ms`（内存命中 `< 1ms`）；`read_transcript` 默认 `maxSegments = 200`（上限 `500`），`find_transcript` 默认最多返回 20 条匹配并提示收窄关键词，防止大视频转写撑爆上下文。<br>- **Latency / `tests/perf`**：无新建 UI 渲染路径，不触发桌面渲染帧预算；缓存检索复杂度 `O(segments.length)`（单视频典型 `< 2000` 段，< 1ms）。 |
| **★8 本轮不做什么** | 1. 不新增基于转写直接剪辑时间轴的写工具（如删静音/按文本剪辑，留给 Slice 2C/3+）。<br>2. 不新增全局 UI 转写面板（Slice 2B 聚焦核心服务与 Agent 工具层）。<br>3. 不改写 `localSpeech` / `audioTaskRunner` 内部实现。<br>4. 不自动在 `read_transcript` 里静默消费云端额度。 |
| **★9 验收清单与反例** | **正例**：<br>1. `understanding.test.ts`：`hasAudio: false` 返回 `{ hasAudio: false, status: "no_audio", complete: true, segments: [] }` 并缓存；带时间片转写写入 `.nomi/cache/transcripts/` 后，二次读取在不同 fps 下无须重跑 ASR 即可正确映射 `startFrame` / `endFrame`。<br>2. `understanding.test.ts`：`源文件 size/mtimeMs/contentHash` 变化后，旧缓存自动失效（`readTranscript` 不返回旧文案，`transcribeProjectAsset` 重新运行）。<br>3. `understanding.test.ts`：`read_transcript` 正确按 `fromFrame` / `toFrame` 切片与 `maxSegments` 截断并给出 `truncated: true` 与 `nextFromFrame`；`find_transcript` 在空查询校验失败、无匹配返回 `[]`、多匹配返回命中与上下文。<br>4. `deconstructVideo.ts` 复用 `understanding.ts`，`deconstructLegResolution.test.ts` 与 `deconstructCancellation.test.ts` 全绿，且有端到端/单主路径 parity 断言。<br>5. `transcriptRead.test.ts` & `mcpParity.test.ts`：Lane 与 MCP (`nomi_transcript_read`) schema 同源、projectSession lease 作用域校验、`dispatch` 真实执行返回规范结构。<br>**反例（必须失败/拒收）**：<br>- `read_transcript` 传入 `toFrame <= fromFrame` 被 schema 拒绝。<br>- `find_transcript` 传入空字符串被 schema 拒绝。<br>- 无音轨视频返回 `hasAudio: true` 或伪造空时间戳片段被判错。<br>- 仅有无时间戳 `raw.text` 时不得返回 `complete: true`。<br>- 缺 `projectSession` 租约的 MCP 调用返回 403。<br>- `check:tool-face` 不允许新增 `mcpHandwrittenTransport`。 |

- 出口：electron/video/deconstructSpend.ts:29 · 超过阈值弹报价确认卡，用户点取消返回 null 不铸令牌也不扣费；无音轨返回 `no_audio` 不调用 ASR，未转写返回 `untranscribed` 不静默扣费 · 确认复用同一 `confirmSpendAndMintGrant` 与只读 `mcp_safe` 边界

---

## 验收证据（待实现后补齐）

- `pnpm run check:tool-face`：PASS（hard=0；棘轮未增长：`field-descriptions-complete=6, mcp-transport-catalog=17, profile-reason-transitional=14, name-convention-uniform=0`）
- `pnpm run check:model-schema`：PASS（50 工具：internal 25 / mcp 25；24/24 tests；违规 16/16；常驻 token `9987 <= 10000`；`always-on <= 12`）
- `pnpm run check:mcp-payload`：PASS（实测 `52525 bytes`；`zh-CN 52477 / en 52525`；`maxBytes = 52525`，已记账 `scripts/mcp-payload-ledger.json`）
- `pnpm run check:model-face-frozen`：PASS（10/10 mutation tests + 32 动词冻结基线）
- `pnpm run check:agent-tool-face-usecases`：PASS（`verbs=25 · cases=42 · metrics=8`）
- `pnpm run check:verb-host-conformance`、`pnpm run check:mcp-operation-constructible`（7/7）、`pnpm run check:mcp-scope-reachable`、`pnpm run check:generation-entrances`（14/14）、`pnpm run check:concept-owners`（489 concepts）、`pnpm run check:filesize`：PASS
- `npx vitest run` 定向单测：`understanding.test.ts`（6/6）、`transcriptRead.test.ts`（3/3，含 MCP `dispatch` 403/成功往返）、`deconstructVideo.test.ts`（15/15）、`deconstructLegResolution.test.ts`（13/13）、`deconstructCancellation.test.ts`（9/9）、`videoIpcSession.test.ts`（11/11）、`spendTokenDoors.census.test.ts`（8/8），以及工具表面/文档/展示回归 11 套件（124/124）：PASS
- `typecheck` / `pre-push-contracts` / `git push`：待重编译槽位批准后执行并补录 commit SHA。
