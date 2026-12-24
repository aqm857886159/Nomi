# 方向检查：`acp-host-process-supervision`（ACP 子进程监管、IPC 守卫与门岗收口）

> 触发：自写登记 `acp-host-process-supervision`（`status: "under-review"`，`reviewBy: "2027-01-21"`）在 30 天内出现第 2+ 个 `fix` 提交。

**这一处的全图在哪**：表外（`docs/plan/2026-10-02-acp-agent-host.md` §2.1、`docs/engineering/concept-owners/agent-host.external-session.json`）。

### 0. 一句话根因

官方 `@agentclientprotocol/sdk@2.16.0` 只管理单条 NDJSON 流上的 JSON-RPC 协议，把子进程生命周期、stdio 管道所有权、跨会话切换、适配器钉版本定位与授权回包选项白名单全部留给客户端；S2a/S2b 首次落笔时分别遗漏了 Node 可读流关闭所有权与门岗登记、可变 `activeHost` 身份守卫、未钉版本 `npx -y` 禁止及 `optionId` 白名单校验，导致评审与 pre-push 门岗暴露出同类薄层边界缺口。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `5b4212bca7`（REV-ACP-S2A-01） | 未排空 `proc.stderr`（>64 KB 死锁）；Windows 直接 spawn `.cmd` 触发 CVE-2024-27980 `EINVAL`；`close()` 后未拦重试循环 | 子进程/管道边界缺失 |
| `4ae71d0622`（S2a pre-push 门岗） | 用 `Readable.toWeb(proc.stdout)` 把 Node 流关闭权交出去（`check:heavy-path`）；新增 `AcpHostState` 未登记 `vocabularies-baseline.json`；新增 `child_process` 入口未登记 `offLedgerEgress.structure.test.ts` | 流所有权与仓库门岗漏登记 |
| `11846bf309`（REV-ACP-S2B-01） | 切换宿主后旧宿主延迟回调仍推送事件；`npx -y` 未钉版本；`respondPermission` 未校验 `optionId` | 会话身份守卫与 fail-closed 缺口 |

### 2. 为什么这一类会一直出现

`electron/agentHost/` 是独立新增目录：S2a 阶段既没复用仓内 `electron/protocol/fileResponseStream.ts` 的「同步 `closed` 闸」流封装，也没提前跑全量门岗；S2b 接入 IPC 时又未在回调边界绑定「宿主对象身份 + 请求选项白名单 + 显式适配器启动器」。没有结构性守卫时，每次增加宿主或切面都会漏出竞态与越界入口。

#### 三条体验铁律

| 铁律 | 适用性 |
|---|---|
| ⑩ 说的=摆的 | 不适用（主进程传输层与授权校验） |
| ⑪ 能选到 | 不适用（由 S2b 切换器菜单与 `localAgentDiscovery` 覆盖） |
| ⑫ 点了=以为的 | 与切换宿主相关：切换宿主后旧宿主延迟事件不得覆盖当前宿主状态 |

### 3. 不改结构的话，接下来会冒出什么（2–3 个可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 后续引入更多外部 CLI 适配器时若再写 `Readable.toWeb` 会再次被 `check:heavy-path` 拦红 | `pnpm run check:heavy-path` |
| 若新增适配器或切换流式桥接时未登记 `offLedgerEgress.structure.test.ts`，扫描门岗会红 | `pnpm exec vitest run electron/offLedgerEgress.structure.test.ts` |
| 切换外部宿主后旧进程延迟回调、`npx -y` 未钉版本启动或伪造 `optionId` 会再次破坏会话与授权边界 | `pnpm exec vitest run electron/agentHost/acpHostIpc.test.ts src/workbench/ai/acp/useAcpHostSession.test.tsx` |

### 4. 靶子独立性检查

- 门岗（`check:heavy-path`、`check:vocabularies`、`offLedgerEgress.structure.test.ts`）均来自 `origin/main`；S2a/S2b 缺陷均由独立评审线（`REV-ACP-S2A-01`、`REV-ACP-S2B-01`）发现，非实现线自评。
- 靶子准确：回归断言直接锁住 `ownedReadable`、出网口登记、`isCurrent()`、选项白名单与 fail-closed。

### 5. 这一整块归谁（P0）

这一整块：ACP 外部 Agent 子进程监管、stdio 流桥接与 IPC 会话桥（自写登记 id：`acp-host-process-supervision`）
归谁：协议层归官方 `@agentclientprotocol/sdk@2.16.0`（https://github.com/agentclientprotocol/typescript-sdk ，`node_modules/@agentclientprotocol/sdk/dist/v1/stable/acp.d.ts`）；可读流关闭所有权模式归 `electron/protocol/fileResponseStream.ts:33-76`；进程与 IPC 监管暂归 Nomi 唯一主人 `electron/agentHost/acpHost.ts`（`createAcpAgentHost`）及 `electron/agentHost/acpHostIpc.ts`（`registerAcpHostIpc`），登记于 `self-written.json`（`under-review`，`reviewBy: "2027-01-21"`）。
我们哪里绕开了它：S2a 曾直接调用 `Readable.toWeb(proc.stdout)`（已改为 `ownedReadable`）；S2b 曾临时使用 `npx -y` 兜底缺失适配器（已改为注入 `resolveAdapterLaunch` 并在缺失时 fail-closed 返回 `adapter-not-installed`）。

**成熟实现对照（必填）**

- [`zed-industries/zed`](https://github.com/zed-industries/zed/blob/c50266eb764b94ceef92e23f4bf52567f3e15ab/crates/agent_servers/src/acp.rs)：客户端自写子进程监管、取消与退出回收。
- [`iOfficeAI/AionUi`](https://github.com/iOfficeAI/AionUi/blob/e108b6b56b1a6eb99a0904878d0582f657b2908/docs/prds/conversations/acp/reliability.md)：Electron ACP 客户端同样在宿主侧控制 1 次重试、等待期禁超时与授权回包映射。
- [`farion1231/cc-switch`](https://github.com/farion1231/cc-switch/blob/2773c2fee01245384f3eafdd8cf0339f2baf7248/src-tauri/src/commands/tool_discovery.rs)：跨系统 CLI 定位与跳过 `WindowsApps`。
- [`pingdotgg/t3code`](https://github.com/pingdotgg/t3code/blob/952488d86121135b6dbf2b85d354d245a56aa2bc/apps/server/src/orchestration-v2/ProviderSessionTransitionPolicy.ts)：5 态会话切换策略。
- **为什么现在换不了、哪天换**：`@agentclientprotocol/sdk@2.16.0` 不提供子进程监管，也无可直接接进 Electron 主进程的成熟 ACP 宿主库；待 S2c `acpAdapterStore.ts` 接入钉版本 `ELECTRON_RUN_AS_NODE=1` 启动器后复核，`reviewBy: 2027-01-21` 到期评估上游 SDK 是否内置进程监管。
- **关联自写条目 `mcp-protocol`（零增厚说明）**：本次仅把 `electron/capabilityCore/mcpHttpServer.ts` 里的 `onClientDetected` 与 `onClientConnected` 合并为一行，使分支相对 `origin/main` 的净增行为 `0`（`+3/-3`），不引入新逻辑；官方替代方案为 MCP TypeScript SDK v2（`@modelcontextprotocol/server 2.3.0` / `@modelcontextprotocol/client 2.3.0` / `@modelcontextprotocol/node 2.1.1`，https://ts.sdk.modelcontextprotocol.io/v2/ ）与 `mcp-remote 0.15.1`（https://github.com/geelen/mcp-remote ）。现在换不了的原因与退出时间见 `docs/plan/2026-10-05-mcp-official-sdk.md` 与 `docs/plan/2026-12-17-mcp-session-home.md`：待 `mcpHttpServer.ts` 后续切片替换收口、`mcpHttpBridge.ts` 经 `mcp-remote` 实测替代或随 Claude Desktop 原生 Streamable HTTP 退役、3 行薄壳 `mcpNodeLauncher.ts` 随旧路径迁完退役，且 `scripts/mcp-jsonrpc-literal-cap.json` 清零后删除 `mcp-protocol`。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 保留 `Readable.toWeb`、`npx -y` 兜底或压掉门岗 | 违背 `check:heavy-path` 与 fail-closed 契约 | 会：管道异常、未钉版本漂移与旧宿主串扰 | 高 | 否 |
| 换一种做法（仓内标准 + 结构守卫） | 协议全交 `@agentclientprotocol/sdk@2.16.0`；流封装对齐 `fileResponseStream.ts` 同步 `closed` 闸；IPC 加 `isCurrent()` 身份守卫、`validOptionIds` 白名单与 `resolveAdapterLaunch` fail-closed；`reviewBy: 2027-01-21` 复核 | 保留极薄注册层（S2b 压实后 3 个胶水文件共 251 行） | 不会：管道、身份、选项与适配器缺失均由结构性守卫拦截 | 低 | **是** |
| 删掉 | 最小可删单位：删掉 `npx -y` 隐式启动分支，保留内置 Nomi 与已装直连 CLI | Codex 自动拉起需等 S2c `acpAdapterStore.ts` | 消除未钉版本拉取风险 | 低 | 已并入本刀 |

### 7. 用户要权衡的核心

在官方 ACP SDK 补齐子进程监管前，宁可保留薄层守卫并在适配器缺失时诚实提示「未安装」，也绝不静默拉取未钉版本包、让旧宿主事件覆盖当前会话或放任管道崩溃。

## 特征测试清单（动结构前先锁住）

- `electron/agentHost/acpHost.test.ts`（真实 Node stdio 子进程握手、128 KB stderr 排空、长工具无超时、1 次重试、`session/cancel` 回收）
- `electron/agentHost/localAgentDiscovery.test.ts`（零 spawn 定位、WindowsApps 跳过、`.exe` 优先、`resolveSpawnCommand` 包装 `.cmd`/`.bat`）
- `electron/offLedgerEgress.structure.test.ts`（全仓出网口登记）
- `electron/agentHost/acpHostIpc.test.ts`（4 tests：MCP 注入、缺失适配器 fail-closed、选项白名单校验、旧宿主事件丢弃）
- `src/workbench/ai/acp/useAcpHostSession.test.tsx`（1 test：切换前失败保留原宿主状态并透出错误）
- `src/workbench/ai/v4/AgentPanelV4HostSwitcher.test.tsx`（3 tests：安装/未装列表与复制、断线重连、品牌图标映射）
- `src/workbench/ai/v4/AgentPanelV4PermissionCard.test.tsx`（2 tests：授权按钮回传、碰撞时付费卡优先）
