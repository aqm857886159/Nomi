# 方向检查：ACP 外部宿主会话生命周期与授权校验（`acp-host-process-supervision`）

**这一处的全图在哪**：表外（`docs/plan/2026-10-02-acp-agent-host.md` §2.1、`docs/engineering/concept-owners/agent-host.external-session.json`）。

### 0. 一句话根因

`acp-host-process-supervision` 首次接入 IPC 桥时，把子进程回调直接绑定到可变 `activeHost` 全局引用、用未钉版本的 `npx -y` 兜底缺失适配器，且权限回包未校验 `optionId` 是否属于待决请求，导致切换宿主、缺失适配器、伪造选项三类边界缺少结构性守卫。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `5b4212bca7`（S2a） | stderr 未排水、Windows `.cmd`/`.bat` 触发 EINVAL、close 重试竞态 | 进程生命周期守卫缺口 |
| `REV-ACP-S2B-01`（S2b） | 切换宿主后旧宿主延迟回调仍推送事件；`npx -y` 未钉版本；`respondPermission` 未校验 `optionId` | 会话身份守卫与 fail-closed 缺口 |

### 2. 为什么这一类会一直出现

`@agentclientprotocol/sdk@2.16.0` 只管理单条 NDJSON 流上的协议帧，不提供跨会话切换、子进程生命周期、适配器钉版本定位或 IPC 层的请求/选项绑定。客户端胶水层若只转发回调而不绑定「宿主对象身份 + 请求选项白名单 + 显式适配器启动器」，就会在每次增加宿主或切面时漏出竞态与越界入口。

#### 三条体验铁律

不适用（本刀修的是外部 CLI 子进程生命周期与授权回包校验，不涉及模型参数档案映射或画布目录点击语义；但与「点了=以为的」一致：切换宿主后旧宿主事件不得覆盖当前宿主状态）。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 切换外部宿主后，旧进程退出发出的 `disconnected`/`closed` 覆盖新宿主状态 | `pnpm exec vitest run electron/agentHost/acpHostIpc.test.ts` |
| 未装适配器时 `npx -y` 在 Windows 或离线环境拉取未钉版本导致启动失败或漂移 | `acpHostIpc.test.ts` 断言返回 `adapter-not-installed` 且不调用 `createHost` |
| 伪造或过期 `optionId` 被透传给外部 CLI 的 `session/request_permission` | `acpHostIpc.test.ts` 断言拒绝未知 `optionId` 且保留待决请求 |

### 4. 靶子独立性检查

- 评审来自独立评审线 `REV-ACP-S2B-01`，非实现线自评。
- 回归断言直接覆盖上述 3 条边界，不存在「修对掉分」。

### 5. 这一整块归谁（P0）

这一整块：ACP 外部 Agent 子进程监管与 IPC 会话桥（自写登记 id：`acp-host-process-supervision`）
归谁：官方 `@agentclientprotocol/sdk@2.16.0`（https://github.com/agentclientprotocol/typescript-sdk ，`node_modules/@agentclientprotocol/sdk/dist/v1/stable/acp.d.ts`）管理协议层；进程与 IPC 监管归 Nomi 唯一主人 `electron/agentHost/acpHost.ts:34`（`createAcpAgentHost`）及 `electron/agentHost/acpHostIpc.ts:62`（`registerAcpHostIpc`）
我们哪里绕开了它：未绕开 SDK 协议层；此前绕开了「适配器必须由钉版本存储提供」约束（`electron/agentHost/acpHostIpc.ts:126` 曾临时用 `npx -y`），本次改为注入 `resolveAdapterLaunch` 并在缺失时 fail-closed 返回 `adapter-not-installed`。

**成熟实现对照（必填）**：对照 `zed-industries/zed`（https://github.com/zed-industries/zed/blob/c50266eb764b94ceef92e23f4bf52567f3e15ab/crates/agent_servers/src/acp.rs ）、`pingdotgg/t3code`（https://github.com/pingdotgg/t3code/blob/952488d86121135b6dbf2b85d354d245a56aa2bc/apps/server/src/orchestration-v2/ProviderSessionTransitionPolicy.ts ）与 `iOfficeAI/AionUi`（https://github.com/iOfficeAI/AionUi ）：三家都由客户端自持子进程生命周期与授权回包映射，无现成 Electron 通用库可直接替换。保留薄自写并维持 `status: "under-review"`、`reviewBy: "2027-01-21"`；待 S2c `acpAdapterStore.ts` 接入钉版本 `ELECTRON_RUN_AS_NODE=1` 启动器后复核，若官方 SDK 或成熟 Electron 辅助库内置子进程监管则替换。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 仅在当前 IPC 加 `isCurrent()` 守卫、移除 `npx -y`、校验 `optionId`，并把非领域胶水诚实移出 `domainRoots` | `check-self-written` 在 `#2246` 合入前暂报超 489 行 | 通过 `isCurrent()`、选项白名单与 fail-closed 消除本次 3 类；待 S2c 接钉版本适配器启动器 | 低 | 推荐（在现成库覆盖协议层的前提下，目前无成熟 Electron 进程监管库可接） |
| 换一种做法 | 接入现成方案：等待或评估 `@agentclientprotocol/sdk`（https://github.com/agentclientprotocol/typescript-sdk ）内置子进程监管；当前 SDK v1（`2.16.0`）仅提供流上协议连接，不负责子进程生命周期 | 当下无法落地 S2b | 若未来官方内置可整层删自写 | 阻塞 S2 | 暂缓，设 `reviewBy: 2027-01-21` 复核 |
| 删掉 | 最小可删单位：删掉 `npx -y` 隐式启动分支，保留内置 Nomi 与已装直连 CLI | 需等 S2c 才能自动拉起 Codex 适配器 | 消除未钉版本拉取风险 | 低 | 已并入本刀 |

### 7. 用户要权衡的核心

切外部 CLI 时宁可诚实提示「适配器未安装」，也绝不静默拉取未钉版本包或让旧宿主事件覆盖当前会话。

## 特征测试清单（动结构前先锁住）

- `electron/agentHost/acpHostIpc.test.ts`（4 tests：MCP 注入、缺失适配器 fail-closed、选项白名单校验、旧宿主事件丢弃）
- `src/workbench/ai/v4/AgentPanelV4HostSwitcher.test.tsx`（3 tests：安装/未装列表与复制、断线重连、品牌图标映射）
- `src/workbench/ai/v4/AgentPanelV4PermissionCard.test.tsx`（2 tests：授权按钮回传、碰撞时付费卡优先）
