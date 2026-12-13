# Nomi 视频体验整体重构 · 现状事实包（只读基线）

- **精确代码基线（HEAD）**：`4ba46d4430dedd40bd2470f52c8f6540f11cd138`（短号 `4ba46d443`，提交时间 `2026-12-14T00:54:51+08:00`，隔离只读 `origin/main`）
- **证据分支（无 PR）**：`evidence/video-factpack-1214`
- **生成方法**：确定性仓库脚本（`git ls-files` + AST/正则导入图扫描 + `docs/engineering/concept-owners/*.json` 核对 + `scripts/fix-churn.mjs` 实算）联合 5 路只读 `codex exec --model gpt-6.3-astra -c model_reasoning_effort='"xhigh"' --sandbox read-only` 逐文件代码核查与内存纯函数验证。
- **只读与卫生声明**：零代码修改、零 PR、零本机路径、零外部私仓名、零用户反馈原文。

---

## 文档索引

| 文件 | 覆盖内容 | 关键真源与规模 |
|---|---|---|
| [`01-file-map.md`](./01-file-map.md) + [`file-map.json`](./file-map.json) | 预览、时间轴（含 `agent/`）、播放器、主进程与渲染端导出、视频处理/拉片/深度、Agent/MCP 时间轴工具及画布→时间轴桥接的完整文件地图 | **172** 个生产文件 / **31,902** LOC / **96** 个配套测试文件；仅 **29/172（16%）** 登记为 `concept-owners` 的 `owner/write_api`；实测 **1** 处孤立死代码（`src/workbench/export/exportCopy.ts`，0 生产调用方） |
| [`02-data-model.md`](./02-data-model.md) | 主编辑时间轴结构、三套时间轴边界（主轴 vs `ClipNode` vs 3D 导演台）、分镜与画布全部送入入口、W1-E 根因链、**42 项时间轴表示（7 大层）**读写盘点与 5 项结构债 | 实证主轴无统一成片画幅/版本对象；W1-E 由 `StoryboardPlan.aspectRatio` 未传递到 `workbenchStore.previewAspect` + 首片方图触发 `matchFirstVisualAspect` 所致；另实证恢复多节点重复转场、UI/Agent 裁剪规则分叉、分割片段导致制作合同重复镜头等结构债 |
| [`03-renderers-and-parity.md`](./03-renderers-and-parity.md) | 三套渲染引擎（DOM 实时预览、Canvas 2D WebM/Agent 读帧、FFmpeg MP4 滤镜图）全景、FFmpeg 跨平台二进制分叉与 **G1–G10.7 全部预览/导出不一致清单** | 实证主预览为纯 DOM（`#1913` 已合入，时间轴已换胶片条）；WebM 回退**无音频（`-an`）**且方形 1080p 会错误落成 `720×720`、21:9 720p 会落成 `2520×1080`；缺 `bt709/tv` 色彩标记；`match_cut`/`whip_pan` 实为硬切且无音频 `acrossfade`；转场全用冻结末帧无 `realHandle`；字幕存在 FFmpeg 闭区间 vs DOM/Canvas 半开区间 1 帧差；`cover`+平移裁剪顺序分叉；全片 `gbrp + blend=all_expr` 引发 210s/421.8s 性能崩塌 |
| [`04-agent-editing.md`](./04-agent-editing.md) | 内置 Lane 与外部 MCP 全部时间轴/媒体/导出动词三层对照、10 类内核操作、画面读回与波形/转写实况、`verify_render` 真实边界与真实模型成功率诚实盘点 | Agent 已有 10 类编辑操作、真实单帧 Canvas JPEG 读回（Lane & MCP 均回传图片块）及源素材峰值/RMS 波形与缓存转写；但 `nomi_timeline_edit` 不可直接插入媒体、`export.write` 对 MCP 为 `internal_only`、`verify_render` 仅验文件与回执（`contentDecoded: false` 且存在 `export_job_receipt` vs `export_job_output` 契约漂移）；**真实模型自主剪辑/导出闭环成功率：缺量具** |
| [`05-problems-and-evidence.md`](./05-problems-and-evidence.md) | PR `#1920` Windows W1 视频相关条目、脱敏逃逸账本（仅编号与一句话概括）、Issue `#1121` 夜跑红灯（`run 49009758797`）、性能基线与 `scripts/fix-churn.mjs` 14 天修复次数 | PR `#1920` W1-E（16:9→1:1）、W1-D（编组进时间轴灰置无解释）、Win FFmpeg 2018 4.1 分叉；夜跑相关 70 条中 **8 红**（含长期从未绿过的 `clip-gesture-ownership` 与 `shot-cuts`）；60s 3 转场导出实测 **`209.8s`（`0.29×` 实时）**；`scripts/fix-churn.mjs` 命中 **`src/workbench/timeline/`（14d 2 fix）**、**`electron/video/` 自写转写缓存（30d 1 fix）** 与 **`electron/shared/agentCapabilities/`（14d 5 fix）** 三处热点 |
| [`06-creator-workflows.md`](./06-creator-workflows.md) | 产品遥测 11 个白名单事件全量审计、未埋点编辑行为清单与基于代码入口**推断**的 5 条核心创作者工作流 | 仅覆盖素材采纳（`timeline.adopted`）、导出结束（`export.completed`）与会话帧率（`perf.session.summary`），**无任何剪辑/分割/裁剪/转场/字幕/配乐/撤销/播放细粒度埋点，且仓内无真实生产聚合使用数据**；5 条高频工作流与摩擦点均明确标为 **`推断`** |
| [`summary-for-pr1924.md`](./summary-for-pr1924.md) | 供 `#1924` 直接复用的精炼摘要评论稿 | 一页纸核心事实、关键数字与缺量具标注，零本机路径、零反馈原文 |

---

## 核心事实速览（面向视频体验重构方向裁决）

1. **三套渲染器、无共享像素合成器**：DOM 预览、Canvas 2D（WebM 导出 + Agent 单帧读回）与 FFmpeg `filter_complex` 各自实现缩放裁剪、背景色、转场、字幕与音频语义，导致画幅、色彩、转场、字幕 1 帧边界与 WebM 静音/尺寸错配系统性漂移。
2. **数据真源碎片化（42 项表示 / 7 层）**：不存在同时持有剪辑内容、成片画幅（`previewAspect` 游离于 `TimelineState` 之外）、播放时钟（`timelinePlayheadFrame`/`seekEpoch`）、导出规格与内容版本哈希的统一对象；UI（`timelineEdit`）与 Agent（`timelineKernel`）并行维护编辑约束。
3. **导出慢与跨平台分叉**：`ffmpegFiltergraph.ts` 对带转场时间轴全时长走 `tpad` + `format=gbrp` + 单线程解释器 `blend=all_expr`，60s 1080p24 含 3 转场实测 `209.8s`（`0.29×` 实时），15s 12 转场历史实测 `421.8s`；叠加 Windows 随包 FFmpeg 4.1（2018）与 macOS 4.4 分叉（当前在途小 PR 仅先收窄统一 FFmpeg 6.1.1）。
4. **Agent 剪辑「骨架已通、闭环缺量具」**：内核操作、计划预览、撤销回执与单帧 Canvas JPEG 读回均已落地，但缺少「插入媒体」「最终 MP4 解码验收」「混音/节拍听审」能力，且**真实大模型在非空项目上的自主剪辑与导出成功率完全缺量具**。
5. **创作者高频操作与跨端实测缺口**：仓内无生产遥测聚合数（5 条高频工作流为 **`推断`**），夜跑无预览/导出像素一致度门岗，Windows 核显播放与 Windows 60s 导出基准均尚为 **`未验证`**。
