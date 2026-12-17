# MCP 连接检查如何证明宿主可用（G2、G12⑥）

全图在表外，见 [官方 SDK 接入方案](../../plan/2026-10-05-mcp-official-sdk.md)、[参考实现对照](../../research/2026-12-12-mcp-server-reference-conformance.md) 和 [mcp.host-connection-lifecycle](../concept-owners/mcp.host-connection-lifecycle.json)。涉及待替换登记 `mcp-protocol`。

### 0. 一句话根因

连接卡要告诉创作者助手能否用现有配置拿到工具，旧探针却把上游可达当成整条启动链已验证，还把桌面的环境和端口当成宿主可信的运行条件。

### 1. 归类

| 旧案或缺口 | 直接原因 | 缺失的判断 |
|---|---|---|
| 2026-09-14 旧目录仍报已接入 | 忽略读回的设置根 | 启动的是哪份资料 |
| G2 转发口损坏仍报成功 | 跳过 Helper 和脚本直连 HTTP | 助手实际跑哪条命令 |
| G12⑥ 父环境泄露、端口被接管 | 覆盖 SDK 默认继承范围，未核端点 PID | 哪个进程能收到什么 |

### 2. 漏在何处

设计阶段把转发口等同于它的目标地址，验收沿用了这个假设。旧 `mcpHostMigration.realHost.test.ts` 摆一个空程序就能通过。⑫「点了=以为的」要求点击测试后，按宿主配置完成初始化和工具枚举，且测试结束释放会话。⑩ 参数、⑪ 模型可选项不涉及。

### 3. 可证伪的预测

| 不改结构会发生什么 | 复查方式 |
|---|---|
| HTTP 正常，删掉转发脚本仍成功，进程崩溃或挂起也分不出来 | 跑 mcpHostMigration.realHost 与 mcpVerify，要求缺脚本、握手失败、超时各自命中 |
| 私有变量传给子进程，身份发往其他实例 | 跑 mcpVerify 与 mcpHttpPortConflict，要求子进程拿到显式变量、看不到父密值，PID 或地址冲突时零请求 |
| 只加拒绝会让正常宿主失效 | 跑 mcpHostReliability 及迁移正例，要求重复探测不挤占会话，正常转发口返回工具且 stale=false |

2027-01-17 复查，任一预测重现即重开并检查新的执行入口。

### 4. 靶子独立性

判据来自宿主流程和本次任务书。修前在可用 HTTP 服务上删除脚本仍得到 ok=true，父进程直接调用 fetch，冲突 PID 也触发请求。用生产转发口和真实 SDK 成功取回工具排除全部拒绝，用子进程退出、错误帧与挂起区分失败。Node 代行 Helper，未覆盖应用签名和外部 GUI。

### 5. 这一整块归谁

这一整块：宿主连接验证、探针环境、端点归属及会话回收。
归谁：@modelcontextprotocol/client 2.3.0 的 Client 与 StdioClientTransport（node_modules/@modelcontextprotocol/client/dist/stdio.cjs:43，https://modelcontextprotocol.io/specification/2025-11-25/basic/transports ）。Nomi 的签名、稳定地址和实例记录分别归 security.ts、mcpHostEntries.ts 和 mcpHttpEndpoint.ts。
我们哪里绕开了它：修前 electron/capabilityCore/mcpVerify.ts:82 把转发口送进直连分支，第 56 行透传父环境。electron/capabilityCore/mcpVerifyHttp.ts:27 只看监听错误，漏读端点文件。

SDK 不知道 Nomi 的资料目录和宿主签名。2027-01-17 复核 mcp-remote 与宿主原生 HTTP 支持，能保留后台启动、签名隔离、重连及会话清理后再退役桥。现有 SDK 已能执行实连，无须借升级重写协议。

### 6. 三条路

| 选项 | 做法和代价 | 复发风险 | 判断 |
|---|---|---|---|
| 沿原方向修 | 直连前检查文件，少启动一次进程 | 启动即崩、协议不通仍假绿 | 放弃 |
| 换一种做法 | 命令统一走已装 SDK，直连核对本进程，多一次真实启动 | 新入口若跳过共享探针需由回归拦截 | 采用 |
| 删掉 | 只去掉转发口测试入口，保留老配置 | 用户须自行在助手排障 | 放弃 |

### 7. 用户要权衡的核心

一次真实进程启动换来可用的诊断。沿用默认 15 秒握手预算，不改写用户配置。

特征测试位于 `electron/capabilityCore/` 下的 mcpVerify、mcpVerify.stdinError、mcpHostMigration、mcpHostMigration.realHost、mcpHttpPortConflict 和 mcpHostReliability 测试文件。

## 第 2 轮（12-17 夜跑，mcp-connection-status / truthfulness 红）

**一句话根因**：探针按上面第 1 轮只给 SDK 默认环境加条目 env，这一步做对了；但 Nomi 的实例位置（`NOMI_CAPABILITY_DIR`、`NOMI_PROJECTS_DIR`）一直只活在 Nomi 进程环境里，从没写进客户端条目。旧探针整份继承父环境，替条目把这个缺口遮住了。

| 旧案 | 直接原因 | 类 |
|---|---|---|
| 隔离实例「测试连接」报连不上，b6c0155f9 引入 | launcher 到默认目录读令牌，验签失败 | 启动的是哪份资料：定位不随条目走（同第 1 轮第 1 行） |
| 转发口自己补一份能力目录（`mcpHostEntries.forwarderEntry`） | 条目缺定位，各条路各自补 | 同一件事有两个家 |

**改法**：结构上做不出来。定位只由 `mcpConfig.instanceLocationEnv` 一处给出，写盘条目、转发口条目（改为从 launcher 条目继承）和探针（只给读回来的条目 env，由 SDK 垫默认环境）读的是同一份。默认位置只写设置根，条目形状不变。§5、§6 不变：归官方 SDK `StdioClientTransport`，我们只负责把定位写进条目。

**预测**：只要还有哪条路要从 Nomi 进程环境里读定位，隔离实例里的探针或真客户端就会握不上。复查方式：跑 `mcpEntryLocation.test.ts`（用官方 `StdioClientTransport` 只带条目 env 去握 launcher，覆盖四种实例位置），再跑夜跑里的两条 MCP 走查。复查日仍是 2027-01-17。

**特征测试**：新增 `electron/capabilityCore/mcpEntryLocation.test.ts`。去掉定位行时用例 1、2 变红；默认位置、在设置里换过项目目录这两条正例保持绿。
