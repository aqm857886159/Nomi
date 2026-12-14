# 方向检查：MCP 启动器在 Nomi 被杀或退出窗口把未就绪 / 拒连实例交给调用方（L-mcplauncher）

**这一处的全图在哪**：表外。MCP 外部宿主入口 `electron/capabilityCore/mcpNodeLauncher.ts`（stdio）与 `electron/capabilityCore/mcpHttpForwarder.ts`（HTTP 转发口）→ 共享实例启动/获取核 `electron/capabilityCore/mcpInstanceBoot.ts`（`ensureLiveInstance` / `runWithLiveInstance`）→ 回环 RPC `electron/capabilityCore/mcpLoopbackRpcCall.ts`（`outboundDispatchEvidence.outboundRequestWasNeverWritten`）→ 实例广告写入 `electron/capabilityCore/lockfile.ts`（`writeInstanceAdvertisement`）。关联自写登记 id：`mcp-protocol`（`docs/engineering/self-written.json`，`status: "to-replace"`）。

### 0. 一句话根因

`ensureLiveInstance` 只看文件系统的 `kill(pid, 0)` 与心跳时间戳就把实例交给调用方，既不探测回环端口是否真正受理连接，又在两处入口各自抄写只认 `ECONNREFUSED` 的单次 `catch` 重试，结果 Nomi 被 `SIGKILL` 后在内核套接字 teardown 窗口触发 `ECONNRESET`（`syscall: "connect"`）或并发踩上同一僵死广告时直接裸抛 `fetch failed`。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `#887`（`cc6add140`）调用白等 60 秒 | 只拉起一次，不重判子进程存活 | 拉起状态与实例就绪分离 |
| `d929ceabf` 僵尸 `kill(pid,0)` 报 `fetch failed` | 仅在调用方外补 `attempt === 0 && isConnectionRefused` | 就绪探测缺失 + 事后特例补丁 |
| PR `#1921` 后 CI `Unit (2)` 间歇 `fetch failed` | `isConnectionRefused` 漏判 `connect` 阶段 `ECONNRESET`、不全局退役已证伪实例、未做端口受理探测，且广告 `writeFileSync` 非原子 | 同一类的第二次复发：未在获取边界验证就绪并共用唯一未写入判据 |

### 2. 为什么这一类会一直出现

`mcpNodeLauncher.ts` 与 `mcpHttpForwarder.ts` 在两处各自维护「拿实例 + catch `isConnectionRefused` 重试」的双轨胶水，`mcpInstanceBoot.ts` 把 `ready` 缺省设成 `() => true` 而放行未探测监听的实例，且 `isConnectionRefused` 又在 `outboundDispatchEvidence.outboundRequestWasNeverWritten` 之外另写了一套更窄的错误判断。三条体验铁律：不适用（本机进程生命周期与传输调度，不涉参数/档案/画布点击）。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 任一启动器再遇 `connect` 阶段 `ECONNRESET`/`ECONNABORTED` 或并发 3 路同时拿死实例时继续直接抛出 `fetch failed` | `electron/capabilityCore/mcpInstanceBoot.test.ts`：`rejects a non-listening advertised port...` 与 `recovers pre-dispatch ECONNRESET on connect...` |
| 若业务 RPC 返回的 `RpcTransportError.code` 恰好是 `ECONNREFUSED`，外层重试循环会误重发已执行的请求 | `electron/capabilityCore/mcpInstanceBoot.test.ts`：`does not retry RpcTransportError` 断言 `rpcAttempts === 1` |
| 心跳 `fs.writeFileSync` 与读者并发撞车导致读到半截 JSON 误判退出 | `electron/capabilityCore/mcpLoopbackRpcCall.test.ts` 结构守卫断言 `lockfile.ts` 走 `writeJsonFileAtomic(` |

### 4. 靶子独立性检查

- 尺子是真子进程信号竞态测试 `electron/capabilityCore/mcpNodeLauncherRelaunch.test.ts` 与 CI `Unit (2)` 实报红灯，加上 `mcpInstanceBoot.test.ts` 真实关闭/监听回环端口与 `ECONNRESET (syscall: "connect")` 注入，与实现独立。
- 没有「修对了反而掉分」的先例。

### 5. 这一整块归谁（P0）

这一整块：MCP 外部启动器与转发口对本机 Nomi 实例的存活探测、回环就绪验收与「未写出去」建连失败恢复（自写登记 `mcp-protocol`）。
归谁：协议传输本身归官方 `@modelcontextprotocol/server` v2（`2.3.0`）与 `@modelcontextprotocol/node`（`2.1.1`），https://modelcontextprotocol.io/specification/2025-06-18/ ；未写出去的出站判据归我们唯一的主人 `electron/outboundDispatchEvidence.ts`（`outboundRequestWasNeverWritten`）；原子写盘归 `electron/jsonFile.ts`（`writeJsonFileAtomic`）；实例拉起与就绪验收归 `electron/capabilityCore/mcpInstanceBoot.ts`（`ensureLiveInstance` + `runWithLiveInstance`）。
我们哪里绕开了它：`electron/capabilityCore/mcpNodeLauncher.ts` 与 `electron/capabilityCore/mcpHttpForwarder.ts` 各自绕开 `outboundRequestWasNeverWritten` 重复写 `isConnectionRefused` 重试环，`ensureLiveInstance` 对 `mcpNodeLauncher` 绕开套接字探测直接返回只凭 `kill(pid, 0)` 判活的实例，`electron/capabilityCore/lockfile.ts` 绕开 `writeJsonFileAtomic` 直接用 `fs.writeFileSync` 覆盖广告文件。自写登记 `mcp-protocol` 目前无法整包删除的原因：Electron 单实例后台拉起、库指纹隔离（`instanceAdvert`）与桌面确认门是 Nomi 本地进程模型独有的领域约束，官方 SDK 只提供 stdio/StreamableHTTP 传输而不负责拉起宿主桌面进程；将在 `docs/plan/2026-10-05-mcp-official-sdk.md` 第 3 段全量切到 Streamable HTTP 直连且旧 stdio 配置退场后重新评估删减启动器胶水。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在 `mcpNodeLauncher.ts` 加重试次数或放宽测试超时 | 极小 | 会：未就绪实例仍照样被放行，且重试覆盖写操作或掩盖竞态 | 高（违背禁用重试糊弄原则） | 否 |
| 换一种做法 | 在共享核 `mcpInstanceBoot.ts` 让 `ensureLiveInstance` 默认用 `probeLoopbackConnect` 探测回环受理就绪并全局退役已证伪实例；用共享 `runWithLiveInstance` + `isPreDispatchConnectFailure`（基于 `outboundRequestWasNeverWritten`，排除 `RpcTransportError`）替换两处各自的重试环；`lockfile.ts` / `mcpHttpEndpoint.ts` 换用 `writeJsonFileAtomic`，`appIntegration.ts` 固定 `startedAt` | 小 | 不会：未受理连接的实例在返回前被结构性拦下，所有调用方共享唯一退役集与唯一未写入判据 | 低（已用 `mcpLauncherClosure`、`offLedgerEgress` 与 20 轮真实子进程重拉验证） | 是 |
| 删掉 | 删掉 `mcpNodeLauncher.ts` 冷启动重拉能力 | 需所有宿主先升级到直连 HTTP | Nomi 退出后外部 Agent 直接报错无法唤起 Nomi，破坏既有用户体验 | 高 | 否 |

### 7. 用户要权衡的核心

在保留既有外部 Agent「Nomi 退出后自动唤起」能力的前提下，把端口受理探测、已证伪实例全局退役与 `outboundRequestWasNeverWritten` 收成 `mcpInstanceBoot.ts` 单一边界即可，无需牺牲功能或引入新依赖。

## 特征测试清单

- `electron/capabilityCore/mcpNodeLauncherRelaunch.test.ts`：真子进程 `SIGKILL` 立即重调、退出中等待、并发单飞重拉、僵尸 PID 拒连重拉（4 条）。
- `electron/capabilityCore/mcpInstanceBoot.test.ts`：不监听端口被确定性拦截并对比绕过护栏复现 `fetch failed`、建连 `ECONNRESET (syscall: "connect")` 恢复、不误重试 `RpcTransportError` 与已写出 `read ECONNRESET`。
- `electron/capabilityCore/mcpLoopbackRpcCall.test.ts`：共享 `runWithLiveInstance` 与 `writeJsonFileAtomic` 结构守卫（含旧版 `isConnectionRefused` / `writeFileSync` 必红反例）。
