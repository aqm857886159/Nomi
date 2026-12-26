# Agent 续改时保住创作者刚写的内容

**这一处的全图在哪**　相邻的 `agent-writes-params` 见 [参数交接图](../../plan/2026-11-16-agent-writes-params-seam.md)。本问题跨分镜、画布和时间轴，核对可见范围属于表外。全图为选中内容或工具返回 → 模型实际收到的字段 → 当前对话 → 真实对象的修改和依赖 → 落笔前比较 → 写成后只接续确定的字段。

### 0. 一句话根因

同一份创作内容留下任务原稿、展示摘要和最新成品。宿主欠缺一份记录，无法区分模型最后看全了哪几格、哪些格子仅在内部读过。

### 1. 问题归类

| 现场 | 直接原因 | 类 |
| --- | --- | --- |
| 改天色后手写的纱布消失 | `agentStoryboardDesign.ts:152–157` 只比本次内部读取到的时间戳 | 写前自证，时间相同仍丢字 |
| 同名节点和旧操作镜像掩盖真实手改 | 候选、绑定节点各有一份当前值 | 操作和镜号联合定位，核对冲突两端 |
| 看过 60 字能盖掉 800 字 | `canvasReadCompact.ts:138` 给摘要，`canvasWriteTransportAdapters.ts:137–150` 到准备写时才取证 | 截断内容被当成全文 |
| 只读远处字幕也能改掉手写标题 | `laneEditMemory.ts:24,42–45` 把局部读和刚发出的反馈都登记为全轴已读 | 对象范围和时序都放宽了 |

### 2. 为什么反复发生

文稿记发话时的版本，站位记修订号，画布防审批期间的变化，分镜防内部检查期间的变化，时间轴由宿主补版本。各自处理提交冲突，缺少共享的对话依据。⑩ 用动作后的成品和回执逐格对照。⑪、⑫ 不涉及模型清单或可点控件变化。

### 3. 能证伪的预测

- 第一条旧写失败时若立刻更新已读，模型同一条消息中预写的第二条会越过保护。用本地替身同时发两条旧标题修改。
- 以 `details` 或选中状态代表看全，画布 4,200 字的尾句和时间轴区间外的标题会消失。
- 以整份方案或全轴版本代替格子，手改别镜或远处字幕就会挡住本可一次完成的操作。

### 4. 靶子独立性

先用真实工具和保存恢复重现，再实现比较函数。成品由实际 store 和下一次模型请求判断。手改不能丢，正常连写、追加和跨行修改也必须成功。既有时间轴用例把移除、裁剪等结构变化视作全轴依赖，本次先用互不关联的两段文字判定误拦。

### 5. 这一整块归谁

这一整块：Agent 写入所依赖的对象、字段和模型可见时序。

归谁：`electron/agentLane/laneEditMemory.ts:13` 负责对话记忆，三端复用一份纯比较，其余真值和提交仍归各领域。

我们哪里绕开了它：`electron/agentLane/laneExtendedDesktopPorts.ts:202` 可取最新版本冒充已读，`src/workbench/creation/storyboard/agentStoryboardDesign.ts:156` 和 `src/workbench/generationCanvas/agent/canvasWriteTarget.ts:313` 只看此次执行期。

L1 [Docs API v1](https://developers.google.com/workspace/docs/api/reference/rest/v1/documents/batchUpdate#WriteControl) 区分严格版本写与可映射的并发变更。L2 [Claude Code Edit](https://code.claude.com/docs/en/tools-reference#edit-tool-behavior) 以精确、唯一的原文判断，允许其他位置变化。L3 [ProseMirror 协作源码](https://github.com/ProseMirror/prosemirror-collab/blob/master/src/collab.ts#L12-L29) 用有位置映射的原始步骤变基。Nomi 收整段新文，缺少可映射步骤，沿用现有提交核对，额外比较已见字段。

**本次字幕核对（2026-12-26）。** 自写登记 `timeline-text-overlay` 只涉及已有默认值的归属。旧字幕可能未写字体和坐标，画面仍会按默认值显示。Agent 判断创作者刚改过哪一项时也要看到相同结果。删掉 `textFonts.ts` 和 `textLayout.ts` 的第二份定义，沿用 `electron/shared/agentCapabilities/timelineVisuals.ts` 的字体与位置，保留原导出名。旧字幕没位置时与显式写相同坐标应判等。创作者把标题移走才应阻止陈旧的更改。

[FFmpeg drawtext](https://ffmpeg.org/ffmpeg-filters.html#drawtext) 可以接收字体和坐标并更新参数，[MLT 的服务与滤镜](https://www.mltframework.org/docs/framework/) 可以组织帧处理。两者都需要 Nomi 先给出项目缺省字段的含义。此处只收回重复常量，不换字幕排版和叠图，避免改变旧片的断行与屏幕位置。按现有登记在 2027-01-19 复查，取同一旧片的中英文、长行、横竖版，对拍预览与导出的字形、断行、位置和边界帧。对拍一致再评估替换绘制路径，默认值仍只在项目领域定义。关联已有[字幕回执复盘](2026-12-23-timeline-receipt-landing.md)。

### 6. 三条路

| 做法 | 代价与剩余风险 | 建议 |
| --- | --- | --- |
| 各入口加版本 | 改动小，同轴异处互挡、摘要和重开仍漏 | 放弃 |
| 共享字段比较，保留领域原子提交 | 接三处读写和最终模型可见边界，新增动词漏接要在类型和反例中失败 | 采用 |
| 删掉内部补最新版本的捷径 | 旧对话自动重读目标，无需迁移；单删此处仍漏另外两端 | 作为推荐方案的一部分 |

### 7. 用户要权衡的核心

正常一次写成。只在可能覆盖未知内容时让 Agent 先看到那一格的现文，按原要求接着写，不再请创作者确认。

**特征测试清单**　`src/workbench/creation/storyboard/storyboardPlanSingleOwner.loopback.test.ts`、`src/workbench/generationCanvas/agent/textNodeWrite.integration.test.ts`、`electron/agentLane/laneEditMemory.test.ts` 与生产操作库的用例分别覆盖 S01–20、C01–15、T01–11。S15–18 检查最终提交、旧画布和旧项目代际。异步投影在提交后等待模型资料时发生的新手改仍需另行处理。
