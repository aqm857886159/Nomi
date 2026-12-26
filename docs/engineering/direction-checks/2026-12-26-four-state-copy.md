# #80 停止等待以后，生成回执仍跟随原运行

全图见 [生成链路](../../plan/2026-11-22-gen-chain-s4.md)，交接处 upstream-error-reason。聊天回放还要经过 laneProjection、laneViewModel、receiptShots 和画布运行记录。

### 0. 一句话根因

工具结束、请求写出和图片完成各有自己的时钟。原实现拿第一件事的结局替后两件事下结论。

### 1. 归类表

| 现象 | 直接原因 | 类 |
| --- | --- | --- |
| 停止后失败且不更新 | 失败工具丢失操作号 | 结果身份断开 |
| 断线一律重试 | 传输层丢掉写出证据 | 未知当作未提交 |
| 等了几十秒却是零分钟 | 提前向下取整 | 显示精度不足 |

### 2. 为什么会重复

铁律 ⑩。原有 laneViewModel.test.ts 对失败统一要求不挂回执，漏掉了用户停下但供应商已接单的情况。验收需要同时比较聊天、画布和重开后的同一笔运行。⑪ 和参数选择无关。

### 3. 可验证预测

不保留运行号时，同一节点下一次重试会改写旧回执。不保留提交类别时，查询断线也会被说成可能扣费。2027-01-09 复查下面的反例与正常生成用例，任一串用即重开。

### 4. 靶子独立性

按 Win-Codex #80 的时间线，42 秒停下仍应能看到已提交的图片在出，200 秒出图后无需点击，重开后仍显示完成。永远显示停止、全部重试、直接显示成功都会失败。真机复现本轮未跑。

### 5. 这一整块归谁

这一整块：生成请求的交接证据和结果回放。
归谁：electron/shared/productionGenerationPresentation.ts:335 记录交接结局，electron/outboundDispatchEvidence.ts:89 识别写出前失败，画布 runs 保存每次运行的结果。
我们哪里绕开了它：src/workbench/ai/lane/laneViewModel.ts:422 只为成功工具保留操作号，electron/vendor/vendorHttp.ts:319 包装错误时丢失写出证据。

L1 复用 AbortSignal 表达本地等待取消。L2 沿用 pi 的 toolCallId 和持久化 toolResult。L3 复用 [Zustand 4 的订阅](https://github.com/pmndrs/zustand/blob/v4.5.4/src/react.ts) 与 React 19 的外部状态订阅。lane-host-seams 和 telemetry-pipeline 保留宿主映射，因为通用库不知道哪次交接对应哪张图、能否付费重发。2027-01-09 检查上游是否已能携带这组事实，具备时删除对应适配。

自写登记 `send-cost-public-estimate`：多镜批量确认卡的合计与逐镜单价复用单一 `formatMoney`（`sendCostFormat.formatContractAmount` + `PriceTotalsEstimate.ContractEstimateTotal` / `ContractShotPrice`），不另建并行币种格式化；因价目按 Nomi 按镜花钱语义与中转商公开价快照组织，现阶段无现成通用库可替代，2027-01-09 复查时再评估是否收口或替换。

### 6. 三条路

| 选择 | 代价与风险 | 判断 |
| --- | --- | --- |
| 只改停止提示 | 回执仍冻结，无法辨别后到的图 | 不选 |
| 沿用持久化操作、交接和画布记录 | 旧记录缺证据时只能保守显示停止 | 本次采用 |
| 删除停止后的收据 | 用户必须离开对话找结果 | 不选 |

### 7. 用户要权衡的核心

停下聊天后，创作者仍需要知道原图是否在出，再决定要不要重新生成。

## 特征测试清单

- src/workbench/ai/lane/laneViewModel.test.ts 覆盖转录回放和普通失败。
- src/workbench/ai/pointer/GenerationReceiptPointers.test.tsx 覆盖实时更新、重载以及后续运行。
- electron/vendor/vendorHttp.test.ts 覆盖未写出、写出不明和查询。
- src/workbench/observability/processFeedback.test.ts 覆盖双语秒与分边界。
