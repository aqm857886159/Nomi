# 把生成方式、来源和停止结果带到最后一步

交接处用 [模型档案 → 面板 → 请求体](../../plan/2026-11-15-archetype-single-entry.md) 的全图。工具检查走 scripts/pre-push-gate-inputs.mjs 的登记。

### 0. 一句话根因

同一个模型有几种任务，过去只看了型号或最后一条消息。切换方式后，来源、报价或助手说的结果会跟着上一轮走。

### 1. 同类问题

| 现象 | 中间丢了什么 | 分类 |
|---|---|---|
| 续写时还带着改片参数 | 本次来源的槽位和限制 | 输入 |
| 草稿转成片按默认档计价 | 原任务、连接和所选清晰度 | 报价 |
| 停下看成片后显示做完或失败 | 发起停止的一方及工具是否已经写入 | 结果 |
| 改工具说明后本地没提示超限 | 组装说明所读的文件 | 选测 |

### 2. 丢失发生在哪

⑩ 说的和摆的一致，要到最终请求核对来源和尺寸。⑪ 能选到，要用档案同时确定哪些素材能放、能出哪几档。⑫ 点了和以为的一致，要分清主动停止、真实失败、可能已经写入三种回执。停止时重试写入可能使同一任务执行两次。

### 3. 可以复现的预测

- 把本地任务号当作供应商样片号，原样发给上游会失败。见 electron/capabilityCore/sampleModeRecovery.test.ts 和 electron/shared/videoCapabilities/sampleMode.test.ts。
- 修改工具引用的文案但不改工具目录的入口脚本，按入口名选测会漏掉字节上限。见 scripts/pre-push-structure.node-test.mjs。
- 模型资料提到某个参数，不代表该参数适用于所有方式。见 electron/shared/modelArchetypes/capabilityTables.contract.test.ts 的字段归属和建议用语反例。

### 4. 对照依据

以 APIMart 原始字段为准。[Kling](https://docs.apimart.ai/en/api-reference/videos/kling-v4/generation) 和 [Muse](https://docs.apimart.ai/en/api-reference/videos/muse-video-ext/generation) 的字段约束分别保存在 tests/fixtures/vendor-official/apimart/request-fields 下。对照最终发出的字段、来源与本地报价。离线夹具只能证明组装结果，真实服务接收、扣费与出片需另验。旧测试误把普通选图当作预览的输入方式，修正夹具并保留原有通道的兼容用例。

### 5. 这一整块归谁

这一整块：一笔生成任务从选择素材、确认清晰度到显示结果。

归谁：electron/shared/modelArchetypes/modeForInputs.ts:78 按本次输入找方式，electron/shared/videoCapabilities/sampleMode.ts:100 还原报价请求。工具主动停止以 electron/agentLane/laneHostDrive.mts:525 收到的原因及工具回执为准。

我们哪里绕开了它：electron/shared/videoCapabilities/sampleMode.ts:19 原来把第一档当作成片固定值。electron/agentLane/laneHostDrive.mts:525 过去只记一个取消标志，界面无法还原单个工具的结果。

通用输入校验沿用 [Zod](https://github.com/colinhacks/zod/blob/main/packages/zod/src/v4/core/checks.ts)。APIMart 定义任务号与档位的关系。交互沿用 React 已有状态和 [AbortSignal](https://developer.mozilla.org/en-US/docs/Web/API/AbortSignal) 的停止机制。只有宿主知道任务属于哪个连接、写入进行到哪一步、用户这次点的是哪一档。把这些事实放回已有档案和回执，不再给每个面板另做一份映射。

### 6. 取舍

| 方案 | 结果 |
|---|---|
| 每个入口分别清掉旧字段 | 报价、重试和助手还可以选错 |
| 只按通用格式校验 | 能认出字段类型，判断不了任务和连接是否配套 |
| 共用档案和工具回执 | 保留通用校验，按具体任务限制来源、报价和重试。采用这条 |
