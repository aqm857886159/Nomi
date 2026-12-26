# #170 长剧本拟镜如何保住末段

**这一处的全图在哪**　`docs/engineering/seams.json` 的 `agent-writes-params` 覆盖工具入口，段落进度在表外。基线 `3e0ec42322` 中，`generationDispatcher` → `mcpGenerationTools` → `generationDraftAdmission` → `mcpGenerationMultiShot` → `mcpStoryboardPlanner`，返回的镜头经准入写入草稿。

### 0. 一句话根因

拟镜结果只记本批镜头，丢了它们对应的原文范围，外部助手无法区分首批成功和全稿完成。

### 1. 归类表

| 现场 | 直接原因 | 类 |
|---|---|---|
| #170 换行超一段，末段消失 | 分段后只取前 `MAX_SHOTS` 项 | 单批上限截断全稿 |
| 百段、中文标点、无标点长文 | 两级拆分共用同一截取点 | 同上 |

### 2. 为什么这一类会一直出现

铁律⑩「说的=摆的」。补时可把一段扩成多镜，镜头数无法反推段数。设计时 `mcpGenerationMultiShot.ts:85` 只要求镜头和可选时长，验收时 `mcpStoryboardPlanner.test.ts:39` 又只查非空和上限，漏掉整段也能过。⑪、⑫不涉及本次工具调用。

### 3. 不改结构的预测

| 预测 | 验证 |
|---|---|
| 刚好满批和多一段的回执无法区分 | 给同一满批剧本追加唯一尾句，比较两次回执并回读草稿 |
| 只补游标，长视频尾批仍可能被拒 | 让长 `prompt` 最后一批仅剩一镜，检查 `mcpGenerationMultiShot.ts:374` 和 `:382` 是否仍按全片镜数、时长验单批 |

### 4. 靶子独立性检查

判据来自报告，修复线据此写测试，本页独立核对基线。用输入时预置的段落序列逐项核对落盘结果。原样返回和一律拒绝均已在 MCP 复现中失败。未见修对后掉分的证据。

### 5. 这一整块归谁（P0）

这一整块：长剧本分段、时长分配与分批起草的进度。
归谁：`electron/capabilityCore/mcpStoryboardPlanner.ts:10` 的 `planStoryboardFromScript`，显式剧本与长视频请求共用。
我们哪里绕开了它：入口没有绕开。主人自己在 `electron/capabilityCore/mcpStoryboardPlanner.ts:50` 截掉后文，返回时已无法从镜头还原余量。

**成熟实现对照**　L1 复用 [MCP 工具协议](https://modelcontextprotocol.io/specification/2025-11-25/server/tools) 的输入声明和结构化结果，[列表分页](https://modelcontextprotocol.io/specification/2025-11-25/server/utilities/pagination) 不覆盖工具执行。L2 [Amazon Transcribe](https://docs.aws.amazon.com/transcribe/latest/APIReference/API_ListTranscriptionJobs.html) 让调用方沿回执续取。L3 [TanStack Query 源码](https://github.com/TanStack/query/blob/main/packages/query-core/src/infiniteQueryBehavior.ts#L174-L180) 用下一页参数派生可继续状态。仅拟镜器知道补时镜与原文段的对应关系，段号由它提供。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 复发点 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 满批加提示 | 助手猜断点 | 补时镜混入段数 | 漏段或重段 | 否 |
| 换一种做法 | 本次用现有 MCP SDK 2.5.0（`package.json:292`）公开可选 `startSegment`，拟镜器按原文段返回起止、总段数及 `nextStartSegment`，据此派生 `hasMore` | 助手带原稿续调 | 两入口共用，须防回执漏传 | 续调时改稿会错位 | 是 |
| 删掉 | 只删截取，旧调用一次拿全稿 | 无需迁移 | 不再截尾 | 突破单批上限 | 否 |

### 7. 用户要权衡的核心

让助手多调用几次，创作者无需手拆剧本，单批仍有上限。

## 特征测试清单

- 结账挂铁律⑩，类检查为 `electron/capabilityCore/nomiMcpGenerationPlanning.test.ts` 的 MCP 旅程矩阵。核对工具发现、满批、超一段、带时长跨批的落盘原文与总秒数。
- `electron/capabilityCore/mcpStoryboardPlanner.test.ts` 覆盖不同切法和补时镜。2027-01-24 复查两组测试，预期顺次续调零漏段、零重段，任一偏差重开。
