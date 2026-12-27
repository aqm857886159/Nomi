# 方向检查：MCP 会话两个家（S1）与转发口冷启

> 复盘由非作者线 R-mcp-hotspot-retro 写（报告原文由协调落盘），验收判据经 Fable 盲审；本文由实现线 L-mcp-session-home-s1 按模板改写，结论与计数照搬研究线，没有改判。实现线只补了「甲′」与研究线推荐「甲」的差别（见 §6）。
> 设计卡：`docs/plan/2026-12-17-mcp-session-home.md`。

**这一处的全图在哪**：表外。拓扑在 `docs/plan/2026-10-05-mcp-official-sdk.md`；冷启规则在 `docs/engineering/concept-owners/mcp.passive-discovery.json`；自写登记是 `docs/engineering/self-written.json` 的 `mcp-protocol`（状态 to-replace）。

## 0. 一句话根因

两条拍板一个会话家满足不了：09-28 合同（#916）要「工具调用可以后台拉起 Nomi、被动发现不行」，10-05 拍板要「会话放进 Nomi 的 HTTP、宿主那边只留薄转发口」。Nomi 没开时薄转发口答不了 initialize，于是旧启动器一直留着完整 Server（第二个家），12-13 的 436a89453d 又给转发口加了「任何 POST 都冷启」，被动发现也把 Nomi 拉起来。缺的是「Nomi 关着时谁来答被动帧」这一层的唯一主人。

## 1. 归类表

研究线在 coord-main d580e1aba8 上用 `scripts/fix-churn.mjs` 计数：`mcp-protocol` 30 天 16 个 fix，概念「被动请求会不会冷启」14 天第 12 个，`mcpProtocol.ts` 14 天第 10 个。16 个分三类，本刀只管 S1：

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 436a89453d 12-13 | 转发口加冷启，被动请求也冷启 | S1 两个会话家 |
| 308d7e0636、969303363e 12-14 | 两个冷启入口各抄一份就绪判据 | S1 |
| 2798e58a8e、c26ad9ee66、c416a7019c、41e0ceb611 12-17 | 目录刷新、取消、会话淘汰、自检、技能变更通知，每条路各接一遍 | S1 |
| #2039 | 实例定位写进条目 env | S1 |
| 69fcf9b0ae、95f577c9a8、d4fd6677cc、f53751715f、dd8f3a1ef7 | 胖工具条件必填被宿主压平 | S2（不在本刀） |
| 8b65c48bf1、b9f5ba67ef、8ed1cb0e3c | 失败投影三份 | S3（已收成一个核） |

## 2. 为什么这一类会一直出现

落在铁律 ⑩「说的=摆的」：说的是「旧启动器改成转发器」「被动发现不冷启」，摆的是 `mcpNodeLauncher.ts:69` 仍是完整 Server、`mcpHttpForwarder.ts:34` 只要有 `NOMI_MCP_APP_COMMAND` 所有 POST 都冷启。测试矩阵（`mcpWireContract.test.ts`）的连接器和 Server 跑在同一进程，生产上「转发口子进程 + Nomi 关着」这条路不在矩阵里，`mcpHttpForwarder.test.ts` 的 cold 用例用 initialize 帧冷启，等于把违约写成了期望。

## 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| Nomi 关着时，转发口宿主一发 initialize 就后台拉起 Nomi（与 #916 登记相反） | 本刀判据 1 子进程测试在 27352a2b2d 上跑，拉起次数 > 0 |
| 用户手动退出 Nomi 后，宿主的 ping / 刷新列表把它唤回 | 本刀判据 5 子进程测试在 27352a2b2d 上跑，拉起次数 > 0 |
| 12-18 到 2027-01-16 `mcp-protocol` 再多 2 个以上 fix（G12 剩下的每一条都要改启动器和 HTTP 两处） | 01-16 跑 `node scripts/fix-churn.mjs electron/capabilityCore/mcpProtocol.ts --warn`，只数 12-18 以后的 |

## 4. 靶子独立性检查

- 复盘由没参与 #2027/#2028/#2030/#2034/#2039 的研究线写；判据由 Fable 盲审出，实现线不写判据。
- 旧 cold 用例（`mcpHttpForwarder.test.ts:155`）就是错靶子：它把 initialize 冷启当期望。本刀先改靶子（判据 1/5 子进程测试，主线上红），再改实现。
- 合并前由协调另派线独立验收。

## 5. 这一整块归谁（P0）

这一整块：MCP 会话由谁持有、Nomi 关着时被动发现由谁答、真调用怎么冷启并补握手。
归谁：官方 @modelcontextprotocol/server 2.3.0 的 `Server`（握手与版本协商 `node_modules/@modelcontextprotocol/server/dist/mcp-DIH4cS6P.mjs:1338`，无状态每请求新实例的做法见 https://ts.sdk.modelcontextprotocol.io/v2/ 的 legacyStatelessFallback）+ 规范 https://modelcontextprotocol.io/specification/2025-06-18/basic/lifecycle ；Nomi 一侧唯一主人改为 `electron/capabilityCore/mcpPassiveDiscovery.ts`（自写登记 `mcp-protocol`）。
我们哪里绕开了它：`electron/capabilityCore/mcpHttpForwarder.ts:34` 在 fetch 层对所有 POST 冷启（绕开了 lifecycle：被动帧本可由 SDK Server 在本地答）；`electron/capabilityCore/mcpNodeLauncher.ts:69` 在宿主进程另起第二个 Server；mcp-remote（https://github.com/geelen/mcp-remote）没接，因为它不会冷启 Nomi、带 OAuth、没有 Nomi 的身份头（`docs/plan/2026-10-05-mcp-official-sdk.md:73`）。

自写登记 `mcp-protocol` 现在换不了：stdio→HTTP 桥要冷启 Nomi、带 HMAC 身份头，mcp-remote 与官方 SDK 都没有这一层；12-26 复查时对照 mcp-remote 的 `--protocol auto`（代理自答握手）再评估。

## 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 留四个装配点，矩阵补跨进程连接器 | 每个语义乘以 4 | 会，从启动器与 HTTP 两处各接一遍 | 低 | 否 |
| 换一种做法（甲′） | 会话只放 Nomi 的 HTTP；Nomi 关着时转发口用同一个核、每帧新起 SDK `Server` 本地答被动帧；首个真调用才冷启、补握手、发 list_changed；分三刀，第一刀只动转发口与核 | 转发口多一个本地应答；Codex 条目第二刀才改 | 被动帧只有一个主人，不再冒「被动也冷启」；剩余 S1 随第二、三刀删启动器 Server 与回环 RPC 一跳 | 中：冷启后补握手要单飞、只在请求没发出时重放 | **是** |
| 删掉 | 删冷启，Nomi 没开就报连不上 | 收掉 #916 的后台写入能力 | 不会，但能力没了 | 单向门，删功能 | 否 |

甲′ 与研究线推荐的「甲」只差一处：甲接受「被动请求在后台冷启」并要改登记规则；甲′ 用本地答保住 #916 原规则，登记不改，故不需要用户改规则。

## 7. 用户要权衡的核心

Nomi 关着时，外部 AI 只是打开或刷新列表就不该把 Nomi 拉起；真叫它干活才拉起一次。

## 特征测试清单（动结构前先锁住）

- `electron/capabilityCore/mcpWireContract.test.ts`（tools/list 逐字节）
- `electron/capabilityCore/mcpHttpForwarder.test.ts`（判据 1/2/5 子进程测试，先在主线上红）
- `electron/capabilityCore/mcpHttpBridge.test.ts`、`mcpHostReliability.test.ts`、`mcpSelfHealing.test.ts`（桥的转发与 404 恢复）
- `electron/capabilityCore/mcpHostMigration.test.ts`（0.25.0 条目形状的启动修复，备份一直都在）
