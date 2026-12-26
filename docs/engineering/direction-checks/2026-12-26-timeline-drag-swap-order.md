# 时间轴多选拖入、字幕对调与换镜撤销

**这一处的全图在哪**　勾选 → 有序序列 → 时间轴提交（表外）；[生成结果](2026-12-23-web-media-landing.md) → 主版本 → 引用片段 → [存盘](2026-12-23-draft-save-seam.md)；门表见[根因合同](../../fixes/2026-12-26-timeline-drag-swap-order.root-cause.json)。

### 0. 一句话根因

拖入、字幕重排、媒体测长与换镜各自绕开了时间轴内核的有序插入、实测准入和成对历史边界，导致多选丢项、字幕对调偏位、未知时长被伪造、换镜拉长且无法一步撤销。

### 1. 归类表

| 问题 | 直接原因 | 类 |
|---|---|---|
| 多选拖入只落首项且抓手改顺序，未知时长仍按 5s/10s 落轨 | 拖放只读首项、选区重排、探测失败回落默认时长、`inspect_source_range` 未知标 `valid: true` | 绕开有序采纳与实测准入 |
| 同一批对调两条或轮换三条字幕落错位置 | `timelineOperationRules.ts` 的字幕移动走 `freeTextSpan` 而不是与镜头、配音共用的 `insertInOrder` | 字幕重排与片段双轨分叉 |
| 字幕挪到最后一条之后的空处，落不到说的那一帧，前面的字幕还被往前拉（2026-12-27 补修，正是上一行那次收口带出来的） | `insertInOrder` 把镜头「拖到片尾就接上前一段」的规矩也用在字幕上：末尾之后不算空位，走了换次序去收旧洞 | 镜头与字幕共用一个入口，但「要不要首尾相接」没有按两类内容分开 |
| 裁过的镜头或末镜换源变长、残留旧缩略图、重生成无法撤销、设为主图不同步轴 | `replace` 放开尾端扩长、旧 `thumbnailUrl` 被展开带回、更新跳过撤销、手选主版本未联动 | 换源脱离剪辑事务与历史 |

### 2. 为什么这一类会一直出现

⑫ 点了=以为的。既有入口与旧测试分别认可「只取首项」「探测失败回落默认」「字幕滑到最近空位」「换长素材填空」和「换源不进撤销」，没有从创作者单次编辑的完整结果（整批落点、实测区间、逐帧窗口、清旧图、一次撤销）收口到唯一内核边界。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 换抓手拖动多选或未测通视频会继续丢项或伪造 150/300 帧 | 运行 `src/workbench/timeline/addAssetToTimeline.test.ts` 与 `src/workbench/timeline/buildGenerationNodeTimelineClip.test.ts` |
| 同一批里对调或轮换字幕会继续落到相邻空位而不是目标位置 | 运行 `src/workbench/timeline/kernel/timelineTextClips.test.ts` 与 `src/workbench/timeline/agent/timelineCapabilityTarget.test.ts` |
| 字幕挪到片尾空处时，说第 300 帧却落在第 150 帧附近，别的字幕跟着跑 | 运行 `src/workbench/timeline/kernel/timelineTextClips.test.ts`（「挪到最后一条字幕后面的空处」）与 `evals/agent-editing/score.node-test.mjs` 的 T20 |
| 换短再换长或切主版本会拉长已裁镜头、残留旧图或需要多次撤销 | 运行 `src/workbench/timeline/kernel/timelineReplace.test.ts` 与 `src/workbench/generationCanvas/runner/multiResultOwnership.test.ts` |

### 4. 靶子独立性检查

目标由创作者实际编辑意图定出，旧测试里认可「抓手优先」「滑到空位」「换源扩长填空」的旧断言已替换为按真实顺序、目标区间、预览图清理和单步撤销核对。未见评测掉分回滚先例。

### 5. 这一整块归谁（P0）

这一整块：时间轴编辑操作、媒体测长与画布联动撤销（自写登记 `timeline-edit-operations`、`timeline-media-read`、`canvas-undo-journal-write-boundary`）。
归谁：`src/workbench/timeline/kernel/timelineOperationRules.ts:394` 与 `src/workbench/timeline/kernel/timelineOrder.ts:99` 统一承担有序插入与定长换源，`src/workbench/generationCanvas/store/canvasTimelineBridge.ts:28` 承担画布与时间轴换镜历史配对。
我们哪里绕开了它：修前 `src/workbench/timeline/addAssetToTimeline.ts:113` 只读第一项并在探测空时继续建片，`src/workbench/timeline/kernel/timelineOperationRules.ts:157` 让字幕走 `freeTextSpan` 并在 `382` 行放开尾端扩长，`src/workbench/workbenchStore.ts:517` 跳过撤销。

**成熟实现对照**　优先接入现成方案。L1 [OpenTimelineIO](https://github.com/AcademySoftwareFoundation/OpenTimelineIO/blob/main/src/opentimelineio/mediaReference.h) 将可用媒体区间显式挂在引用上、区分缺失范围，不拿硬编码默认值顶替实测时长。L2 [MLT 7.30.0](https://github.com/mltframework/mlt/blob/v7.30.0/src/framework/mlt_playlist.c) 对轨内片段逐项记录入出点，换源不擅自扩展既有剪辑长度。L3 工作台两面板继续沿用 `zundo` 2.3.0（`package.json:426`）维护时间轴撤销栈，仅在两侧栈顶指向同一次换镜时配对联动。按 `docs/engineering/self-written.json`，`timeline-edit-operations`、`timeline-media-read` 与 `canvas-undo-journal-write-boundary` 需承接旧项目容错、跨画布版本归属及媒体读取策略，现有通用库 `timeline-ts` 0.19.1 无法直接承接；计划在 2027-01-19 复查能否以现成库替换通用轨道数据结构。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 换一种做法 | 接入现成 `zundo` 2.3.0 与内核现成的 `placeInOrder` / `insertInOrder`，删除单选解析与 `freeTextSpan` 字幕移位分叉，统一在 `buildAssetTimelineClip` / `measureClip` / `reconcilePrimaryChange` 收口 | 需在栈顶精确配对画布与时间轴换镜步 | 新入口绕过 `applyAdoption`、`insertInOrder` 或 `reconcilePrimaryChange` 时仍会出现，已由合同与矩阵锁住 | 若栈顶校验遗漏会误撤独立编辑，已以单步密封加测试覆盖 | 是 |
| 沿原方向修 | 在拖放循环里逐条插入、对字幕对调单独做批量特判、只给末镜裁头打补丁 | 每条入口各维护一套顺序与撤销逻辑 | 会在三路轮换、带空位拖入、版本卡设主图等入口反复复发 | 补丁叠加、历史碎成多步 | 否 |
| 删掉 | 仅删掉自动回填与多选拖入、改成手工逐项操作 | 牺牲创作者批量落轨和画布换镜同步体验 | 创作者切主图后导出仍会用到旧片 | 体验退化且无法保护旧流程 | 否 |

### 7. 用户要权衡的核心

换长素材时严守已剪好的镜头长度与一步撤销，想露更多画面由创作者主动拉长镜尾；测不出实长的音视频宁可拒绝也不伪造 5 秒或 10 秒。

## 特征测试清单

- `src/workbench/assets/AssetLibraryPanel.classify.test.ts`
- `src/workbench/timeline/addAssetToTimeline.test.ts`
- `src/workbench/timeline/buildGenerationNodeTimelineClip.test.ts`
- `src/workbench/timeline/agent/mediaToolCall.test.ts`
- `src/workbench/timeline/kernel/timelineTextClips.test.ts`
- `src/workbench/timeline/agent/timelineCapabilityTarget.test.ts`
- `src/workbench/timeline/agent/timelineReceipt.test.ts`
- `src/workbench/timeline/kernel/timelineReplace.test.ts`
- `src/workbench/timeline/kernel/timelineFollow.test.ts`
- `src/workbench/generationCanvas/runner/multiResultOwnership.test.ts`
