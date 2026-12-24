# 方向检查：`acp-host-process-supervision`（ACP 子进程监管与门岗收口）

> 触发：自写登记 `acp-host-process-supervision`（`status: "under-review"`，`reviewBy: "2027-01-21"`）在 30 天内出现第 2 个 `fix` 提交。

**这一处的全图在哪**：表外（S2a 为纯新增后端基座，尚未接入 UI / `seams.json`）。

### 0. 一句话根因

官方 `@agentclientprotocol/sdk@2.16.0` 只管理流上的 JSON-RPC 协议，把子进程生命周期、stdio 管道所有权与 Windows `.cmd` shim 启动全部留给客户端；S2a 首次落笔时直接用了 `Readable.toWeb`、`spawn` 与未登记状态词表，导致在评审与 pre-push 门岗分两轮暴露出 Node 流/管道与仓库登记约束。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `5b4212bca7`（REV-ACP-S2A-01） | 未排空 `proc.stderr`（>64 KB 死锁）；Windows 直接 spawn `.cmd` 触发 CVE-2024-27980 `EINVAL`；`close()` 后未拦重试循环 | 子进程/管道边界缺失 |
| 本次提交（pre-push 门岗） | 用 `Readable.toWeb(proc.stdout)` 把 Node 流关闭权交出去（`check:heavy-path`）；新增 `AcpHostState` 未登记 `vocabularies-baseline.json`；新增 `child_process` 入口未登记 `offLedgerEgress.structure.test.ts` | 流所有权与仓库门岗漏登记 |

### 2. 为什么这一类会一直出现

首次写 `electron/agentHost/` 时，因为它是独立新目录，既没先跑全量 pre-push 门岗，也没直接照搬仓内已有模板 `electron/protocol/fileResponseStream.ts` 的「同步 `closed` 闸」流封装。

#### 三条体验铁律

| 铁律 | 适用性 |
|---|---|
| ⑩ 说的=摆的 | 不适用（纯主进程传输层） |
| ⑪ 能选到 | 不适用（S2b 才接 UI 选择器） |
| ⑫ 点了=以为的 | 不适用（S2b 才接 UI 交互） |

### 3. 不改结构的话，接下来会冒出什么（2–3 个可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 后续引入更多外部 CLI 适配器时若再写 `Readable.toWeb` 会再次被 `check:heavy-path` 拦红 | `pnpm run check:heavy-path` |
| 若以后新增适配器或切换流式桥接时未登记 `offLedgerEgress.structure.test.ts`，`test:scan-guards` 会红 | `node node_modules/vitest/vitest.mjs run electron/offLedgerEgress.structure.test.ts` |

### 4. 靶子独立性检查

- 门岗（`check:heavy-path`、`check:vocabularies`、`offLedgerEgress.structure.test.ts`）均来自 `origin/main`，非本线所写。
- 靶子本身准确：真抓住了 `Readable.toWeb` 取消态 `ERR_INVALID_STATE` 与未登记子进程/词表。

### 5. 这一整块归谁（P0）

这一整块：ACP 外部 Agent 子进程监管与 stdio 流桥接（登记 id：`acp-host-process-supervision`）
归谁：协议层归 `@agentclientprotocol/sdk@2.16.0`（`node_modules/@agentclientprotocol/sdk/dist/v1/stable/acp.d.ts`）；可读流关闭所有权模式归 `electron/protocol/fileResponseStream.ts:33-76`；仓库内无现成的 Electron 通用 ACP 子进程监管库，薄层暂留 `electron/agentHost/acpHost.ts`（`self-written.json` `under-review`，`reviewBy: 2027-01-21`）。
我们哪里绕开了它：原 `electron/agentHost/acpHost.ts:57` 调用了 `Readable.toWeb(proc.stdout)`，绕开了 `fileResponseStream.ts` 的同步 `closed` 闸；现已替换为本地 `ownedReadable(proc.stdout)`。

**成熟实现对照（必填）**

- [`zed-industries/zed`](https://github.com/zed-industries/zed/blob/c50266eb764b94ceef92e23f4bf52567f3e15ab/crates/agent_servers/src/acp.rs)：Zed 也在客户端自写子进程监管、取消与退出回收。
- [`iOfficeAI/AionUi`](https://github.com/iOfficeAI/AionUi/blob/e108b6b56b1a6eb99a00904878d0582f657b2908/docs/prds/conversations/acp/reliability.md)：Electron ACP 客户端同样在宿主侧控制 1 次重试与等待期禁超时。
- [`farion1231/cc-switch`](https://github.com/farion1231/cc-switch/blob/2773c2fee01245384f3eafdd8cf0339f2baf7248/src-tauri/src/commands/tool_discovery.rs)：跨系统 CLI 定位与跳过 `WindowsApps`。
- **为什么现在换不了、哪天换**：`@agentclientprotocol/sdk@2.16.0` 不提供子进程监管，也无可直接接进 Electron 主进程的成熟 ACP 宿主库；`reviewBy: 2027-01-21` 到期复核上游 SDK 是否内置进程监管或 Node/Electron 辅助库，届时优先接入删旧。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在 `acpHost.ts` 保留 `Readable.toWeb` 或压掉门岗 | 违背 `check:heavy-path` 与 `offLedgerEgress` 契约 | 会：取消/退出时抛未捕获 `ERR_INVALID_STATE` | 高 | 否 |
| 换一种做法（接入现成方案 / 仓内标准） | 协议继续全交 `@agentclientprotocol/sdk@2.16.0`；流封装对齐仓内 `fileResponseStream.ts` 同步 `closed` 闸；词表与出网口按仓库唯一登记表入账；2027-01-21 复核上游 SDK | 增加 ~15 行 `ownedReadable` 与两处登记行 | 不会：新流由同步闸持有，门岗全程守卫 | 低 | **是** |
| 删掉 | 删掉 S2a `acpHost.ts` | 无法推进 S2b 外部 Agent 宿主 | — | 阻塞计划 | 否 |

### 7. 用户要权衡的核心

在官方 ACP SDK 补齐子进程监管前，保留约 200 行薄层并严格遵守仓内流所有权与出网登记约束，换取 S2b 立即落地外部 Agent 宿主而不引入未捕获崩溃或管道死锁。

## 特征测试清单（动结构前先锁住）

- `electron/agentHost/acpHost.test.ts`（真实 Node stdio 子进程握手、128 KB stderr 排空、长工具无超时、1 次重试、`session/cancel` 回收）
- `electron/agentHost/localAgentDiscovery.test.ts`（零 spawn 定位、WindowsApps 跳过、`.exe` 优先、`resolveSpawnCommand` 包装 `.cmd`/`.bat`）
- `electron/offLedgerEgress.structure.test.ts`（全仓出网口登记）
