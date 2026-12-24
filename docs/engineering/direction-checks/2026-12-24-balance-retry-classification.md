# 方向检查 · 余额耗尽与瞬时故障的重试

全图见 [上游错误归一](../../plan/2026-11-22-gen-chain-s4.md) 的 G-12 和 S7，交接处为 `upstream-error-reason`。

### 0. 一句话根因

上游有 HTTP 或 SSE 信封时，结构化分类只读标识和状态，原话却在重发后才参与展示。

### 1. 归类表

| 现场 | 直接原因 | 类 |
|---|---|---|
| 500 余额不足 | 单次调用先按状态重试，Agent 也认 500 | 重试时没有读完失败原因 |
| 200 流内积分不足 | 11 月 28 日起流内错误也有诊断，跳过了旧文字规则 | 有诊断不能保证有业务码 |
| 429 已带余额码 | 单次调用在生成诊断前已经发了三次 | 分类晚于重试 |
| 付费走查把余额拒绝判成产品失败或限流 | 403 遮住充值要求，业务码信封漏传原话，流内错误绕过模型分类 | 同一响应在产品与走查丢失不同证据 |
| 403 和 1620 把画面文字当成欠费，走查漏掉顶层错误码 | 只剥带引号的提示词，按行读 data 时丢掉了 event | 分类前没分清用户输入和服务商的错误证据 |
| 503 配额超限被判欠费 | 用模型、时间窗口等限定词猜测配额类型，连账户配额也可能只是限流 | 验收缺少同一句 `Quota exceeded` 有无余额码的对照 |

### 2. 为什么会复发

最早缺口在设计。11 月 22 日方案把所有有结构的失败交给标识表，G-12 还要求无码 500 重试。上传没读嵌套消息，生成侧和 Agent 又各维护一份词表。对应铁律 ⑫，用户发一次，确定无法完成时应该立即知道原因，瞬时故障仍应自动恢复。

### 3. 可验证预测

- 沿用旧路，在 `lane-resilience.test.mts` 给积分不足加上服务器故障前缀，会看到第二次请求。
- 只改 Agent 标记，`laneModelCall.test.ts` 的 429 仍发三次。只禁 5xx 重试，500、502、503 后的成功正文都拿不到。
- 仅有 `Quota exceeded` 时，503 保留可重试的 server。429 带 `code: "insufficient_quota"` 时，三个入口都应归为 balance 并停止重试。

### 4. 靶子独立性检查

评审先给出了请求次数与中英文案目标。本次实现者改测试，按回环服务器收到的请求数、回合重试事件和已有词典验收。修前 HTTP 与 SSE 两条 Agent 用例都发到第二次，单次 HTTP 发了三次。2027-01-07 重跑下列用例，余额多发一次或瞬时故障没恢复即重开。

### 5. 这一整块归谁

这一整块：模型、媒体和上传失败的重试与原因。
归谁：`electron/shared/vendorFailure.ts` 的 categorizeVendorFailure 决定类别，pi-ai 1.10.0 执行退避。
我们哪里绕开了它：修前 `electron/agentLane/laneModelProvider.mts:139` 只在流终止时归类，`electron/agentLane/laneProviderGuard.mts:118` 与生成侧分开认余额。

L1 和 L2 对照本机源码。OpenAI 7.59.0 的 [client.ts](https://github.com/openai/openai-node/blob/master/src/client.ts) 和 Anthropic 0.129.0 的 client.js:723 支持重试响应头，但 Google 适配在 pi-ai 的 google-shared.js:544 不保留响应头。四条协议都在 [pi 的请求重试](https://github.com/earendil-works/pi/blob/main/packages/ai/src/utils/provider-retry.ts) 判定前等待 onResponse。这里接入原有分类，沿用 pi 的中断与退避。L3 复用 errorTaxonomy.decideProblem 和已有余额词条。自写登记 lane-provider-watchdog 与 model-call-boundary 只需衔接业务语义，pi 提供共用分类钩子后可删适配。

### 6. 三条路对比表 + 推荐

| 路线 | 做法 | 代价与风险 | 推荐 |
|---|---|---|---|
| 沿原方向修 | 只改 Agent 的文字规则 | 请求重试早已发生 | 否 |
| 换一种做法 | 同一分类供 pi 请求和回合、上传、生成侧使用 | 需要在 pi 升级时验证回调时序 | 是 |
| 删掉 | 只关闭 5xx 自动重发 | 老项目瞬时错误也要手动恢复 | 否 |

### 7. 用户要权衡的核心

采用方案 B。结构化余额码和 HTTP 402 由 `categorizeVendorFailure` 处理。`detectBalance` 剥离提示词回显后，只认明确的余额或积分耗尽、付款或计费拒绝，以及归一化前的完整标识 `insufficient_quota`。单凭 quota 或配额原话（含账户配额）不判欠费，按原状态和错误码决定重试。

## 特征测试清单

- `tests/ux/_paidRun.test.mjs` 核对 403 和业务码 1620 的真实余额拒绝及无引号提示词回显，区分顶层 code/message 相同的 SSE 错误与普通消息。此前只覆盖嵌套错误，丢弃事件名仍能通过。
- `tests/agent-runtime/lane-resilience.test.mts`
- `electron/agentLane/fcAgentScenarios.test.ts`
- `electron/agentLane/laneModelCall.test.ts`
- `electron/vendor/vendorFailureCorpus.test.ts`
- `electron/assets/localAssetFile.retry.test.ts`
- `src/workbench/generationCanvas/runner/classifyGenerationError.test.ts`
