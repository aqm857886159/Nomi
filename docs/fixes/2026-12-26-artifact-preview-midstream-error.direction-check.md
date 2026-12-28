# 制作产物本地 HTTP 预览中途读错与提前断连收尾

**这一处的全图在哪**：表外。全图见 [artifactPreviewHttpServer.ts](../../electron/productionRun/artifactPreviewHttpServer.ts) 与 [production.artifact-preview-http-stream.json](../engineering/concept-owners/production.artifact-preview-http-stream.json)。主回环 RPC 服务（`electron/capabilityCore/rpcServer.ts`）和独立预览服务（`startArtifactPreviewHttpServer`）均委托同一个 `handleArtifactPreviewHttpRequest` 处理 `/production-preview`。

### 0. 一句话根因

完整 GET 与 Range GET 分叉为两处裸 `fs.createReadStream(...).pipe(res)`，把发起 `.pipe()` 当成传输完成，缺少统一流生命周期边界来处理开读失败、发头后读错与客户端提前断连。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 制作产物完整 GET / Range GET 中途读错 | `artifactPreviewHttpServer.ts` 两处直接 `.pipe(res)` 未接错误监听与流销毁，外层 `catch` 也未检查 `res.headersSent` | 裸 `.pipe(res)` 无统一流收尾边界 |
| 客户端拖动进度条提前中断预览 | `.pipe(res)` 不监听目标 `close` 回收上游读流，文件句柄未及时销毁 | 读写两端生命周期脱钩 |
| 文件在 `statSync` 后、`open` 前失去可读性 | 在打开文件前就 `res.writeHead(200/206)`，无法按未发头规则回 404 | 响应头提交早于可读确认 |

### 2. 为什么这一类会一直出现

`electron/productionRun/` 近期高频演进导致目录触及 14 天变更热点；具体到预览 HTTP 传输，最初实现为了快速打通 200 与 206，分别在两个分支写了 `res.writeHead` + `fs.createReadStream(...).pipe(res)`，既未接入 Node.js 标准 `stream/promises.pipeline`，也没有覆盖中途读错和断连回归测试。对应体验铁律 ⑫（点了=以为的）：创作者点击或拖动预览时，中途读错必须明确终止本次传输而不悬挂，且不能拖垮并发或后续正常预览；⑩、⑪ 不适用于本地静态文件流传输层。

### 3. 不改结构的话，接下来会冒出什么（2–3 个可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 完整 GET 或 Range GET 在送出首块后读盘报错，连接悬挂或抛出未处理流错误，可能连带拖垮同进程其他预览 | 运行 `vitest run electron/productionRun/artifactPreviewHttpServer.test.ts` 中途读错用例 |
| 创作者拖动进度条快速取消旧 Range 请求，服务端读流句柄未销毁 | 运行同文件中客户端中途 `req.destroy()` 断连用例并断言 `readStream.destroyed === true` |
| 文件在 `statSync` 后不可读时，已发头后再次写 404 触发重复写头错误 | 运行同文件 `open` 前失败与 `writeHead` 调用次数断言用例 |

### 4. 靶子独立性检查

- 先在未修改生产代码前补齐 5 条回归用例（完整 GET / Range GET 中途读错、完整 GET / Range GET 客户端断连、开读前不可读），实测全部失败（挂起超时或读流未销毁）；改完生产代码后全部转绿。
- 正例同时验证 200、206、HEAD（完整与 Range）、416、404 与空文件边界，全拒绝或什么都不做的实现无法通过。
- 未见修对反而掉分的情况。

### 5. 这一整块归谁（P0）

这一整块：本地回环 HTTP 静态文件预览流传输（开读确认、Range/完整 GET 传输、背压与错误/断连销毁）。
归谁：Node.js 内置 [`node:stream/promises` `pipeline`](https://nodejs.org/api/stream.html#streampipelinesource-transforms-destination-options)（运行时 `node >= 22.19.0`）负责读写两端背压、错误传递与资源销毁；Nomi 令牌校验与协议入口唯一主人是 `electron/productionRun/artifactPreviewHttpServer.ts:116`（`handleArtifactPreviewHttpRequest`）。
我们哪里绕开了它：修前 `electron/productionRun/artifactPreviewHttpServer.ts:75` 与 `:80` 在 Range 与完整 GET 两处各自调用裸 `fs.createReadStream(...).pipe(res)`，绕开了 `stream/promises.pipeline`，并在外层 `catch` 无条件写 404。

**成熟实现对照（必填）**：
- **L1（标准库）**：Node.js 官方 [`stream/promises.pipeline`](https://nodejs.org/api/stream.html#streampipelinesource-transforms-destination-options) 与 [Node.js `lib/internal/streams/pipeline.js`](https://github.com/nodejs/node/blob/main/lib/internal/streams/pipeline.js) 在源流报错或目标提前 `close` 时统一销毁整条链路；本项目直接接入该标准库，不自写背压与流状态机。
- **L2（同类静态文件 HTTP 服务）**：[`pillarjs/send`](https://github.com/pillarjs/send/blob/master/index.js) 在 `open` 成功后才提交响应流并统一绑定 `onFinished` / `destroy` 回收读流；因本端点只需服务经 HMAC 令牌解析后的单个本地文件（含 `production` 与 `canvas-asset` 双令牌语义和最小依赖约束），直接用内置 `stream/promises.pipeline` + 单一 `streamPreviewFile` 边界即可收敛，无需引入额外 HTTP 框架依赖。
- **L3（应用内对照）**：本仓 `electron/assets/assetImportProgress.ts:29` 已用 `stream/promises.pipeline` 处理本地文件流拷贝，`electron/protocol/fileResponseStream.ts:33` 已做统一流关闭保护；预览 HTTP 传输本次对齐到同一标准。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在完整 GET 和 Range GET 两处 `.pipe(res)` 分别手补 `.on('error')` 与 `res.on('close')` | 两份手写事件状态机易漂移，容易漏微任务空档或背压边界 | 会：后续加新分支或改一处漏另一处 | 中 | 不推荐 |
| 换一种做法 | 接入 Node.js 内置 `stream/promises.pipeline`（[官方文档](https://nodejs.org/api/stream.html#streampipelinesource-transforms-destination-options)），合并完整 GET 与 Range GET 到唯一 `streamPreviewFile`，开读前护住 `error` 并在未发头前返回 404，已发头后仅销毁资源 | 仅约 60 行标准流编排，零新依赖 | 本端点不再存在双份裸 `.pipe(res)`；全仓非测试 `createReadStream` 均已逐一核对 | 低 | 推荐 |
| 删掉 | 删除独立 `/production-preview` HTTP 流传输 | 外部 MCP 宿主与跨上下文预览无法加载本地产物与画布素材 | 不适用，会破坏既有外部宿主预览能力 | 高 | 不推荐 |

### 7. 用户要权衡的核心

在完全保留现有令牌权限、Range 拖放和零额外依赖的前提下，用 Node.js 标准 `stream/promises.pipeline` 收口唯一流传输边界，让单次预览读错或取消只干净结束当前请求而不影响其他播放。

## 特征测试清单（动结构前先锁住）

- `electron/productionRun/artifactPreviewHttpServer.test.ts`：覆盖正常 200 / 206 / HEAD / 416 / 404 / 空文件 / `canvas-asset` 令牌、完整 GET 与 Range GET 首块送出后中途读错、完整 GET 与 Range GET 客户端中途断连、开读前不可读回 404、`writeHead` 仅调用一次、以及并发与后续健康请求持续可用。
