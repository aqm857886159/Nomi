# Pi 1.10.0 与 Nomi Agent 参考实现逐层对照

2026-12-17 按 [上游发布记录](https://github.com/earendil-works/pi/releases/tag/v1.10.0) 和两个版本的发布包复核。对照范围为 1.7.0 缓存包与工作树 1.10.0 的 `dist/**/*.js` 和 `dist/**/*.d.ts`。下表记录当前源码边界。[旧版对照](2026-10-01-pi-coding-agent-reference-conformance/report.md) 只适用于当时版本。未做全平台端到端复验。

| 层 | 它怎么做 | 我们怎么做 | 判定 | 若没想到补在哪个阶段前 |
|---|---|---|---|---|
| 工具 | pi-agent-core 公开 `runToolCall`，先查工具、准备并校验参数，后调前置钩子 | Nomi 宿主（`laneTools.mts` / `laneHostRecovery.mts`）负责工具执行策略、审批与重启恢复，不直接委托 `runToolCall`。具体策略和恢复顺序随对应契约演进，始终禁止无保护的自动重放 | 有意不同，原生单次调用不检查 replay，缺失工具和参数错误会跳过钩子 | — |
| 转录渲染 | Agent 事件与会话分支提供次序，pi-tui 改进长文本渲染 | `laneHostDrive.mts` 订阅事件，`laneHistory.mts` 用 projectLaneSnapshot 投影 | 桌面端有自己的视图 | — |
| 会话 | 两版都公开 inMemory。1.8 起省略目录的 open 改用工作目录对应的默认位置，新增 getCustomSessionDir | `laneSession.mts` 在 create 和 open 时显式给项目目录。空预览传 ID，V4 预览传解析后的条目 | 公开工厂，冷开仍按需定位内部模块文件 | 上游导出轻量入口时复核 |
| 上下文 | 主压缩模块未变，分支摘要目标允许 null 表示根 | `laneContextBudget.mts` 使用原生压缩与 context_edit，`laneSession.mts` 恢复叶节点 | 未引入第二套预算或摘要 | — |
| 模型与花费 | pi-ai 更新图像接口与部分请求体过大错误识别 | `laneModelProvider.mts` 从模型配置派生单价和输入能力 | 不能据此承诺任意图片错误自动恢复 | — |
| 控制流 | pi-ai 更新重试分类，pi-agent-core 的队列及循环实现未变 | `laneHostDrive.mts` 保留逐条排队和串行执行 | 执行策略不变 | — |
| 扩展 API | pi-codemode 支持待连接命名空间查找，pi-mcp 增加无状态协议与订阅 | `laneSkillCatalog.mts` 负责发现技能，外部工具协议仍归 capabilityCore | 间接依赖的变化不代表桌面端接入了新协议 | — |
| 观测与测试 | pi-telemetry 声明与实现未变 | `laneTrace.mts` 派生轨迹，`lane-open-graph.test.mts` 检查冷开依赖 | 本地测试不代表线上遥测验证 | — |
| 安全 | pi-schema 声明与实现未变，工具参数校验不判断重启前的授权 | `laneApprovalGate.ts` 消费待批 ID 并返回取消，`laneHostRecovery.mts` 记录结果 | 宿主持有重启与授权状态 | — |

## 发布文件差异

逐文件对比同路径内容，新增和删除分开计数。每格依次列出修改、新增、删除的文件数。未计入映射文件、文档及包清单。会话包的打包分块含哈希文件名，换名也会计入增删。

| 包 | JS | 类型声明 | 与本次取舍有关的证据 |
|---|---|---|---|
| pi-agent-core | 0 / 0 / 0 | 0 / 0 / 0 | 两版包入口都重导出 agent-loop。runToolCall 需要 tools、assistantMessage 和 context，工具失败以 isError 返回。 |
| pi-ai | 27 / 9 / 0 | 19 / 9 / 0 | utils/retry 区分临时流错误和额度耗尽，utils/overflow 增加特定 400 请求体字节上限识别。 |
| pi-coding-agent | 64 / 49 / 42 | 30 / 3 / 0 | core/session-manager 的目录与建目录时机调整，core/compaction/branch-summarization 的新叶可为空。 |
| pi-schema | 0 / 0 / 0 | 0 / 0 / 0 | 未发现声明和执行代码变化。 |
| pi-codemode | 6 / 3 / 1 | 6 / 3 / 1 | 新增 findToolNamed、pendingNamespaceOf 和 describeToolOutput。宿主扩展的 reachesTools 行为见上游 1.10.0 变更说明。 |
| pi-mcp | 10 / 3 / 0 | 8 / 3 / 0 | 增加 STATELESS_PROTOCOL_VERSION、McpSubscription 和扩展结果处理。 |
| pi-telemetry | 0 / 0 / 0 | 0 / 0 / 0 | 未发现声明和执行代码变化。 |
| pi-tui | 12 / 0 / 0 | 7 / 0 / 0 | 导出 decodePrintableKey，更新按键处理与主屏渲染。 |
