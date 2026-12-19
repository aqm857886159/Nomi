# MCP 会话只放在 Nomi 的 HTTP：转发口关着时本地答被动请求、真调用才冷启

> 📋 方案待拍板 · 状态由 docs-autosync 自动登记，作者请按实修改

改动名：MCP 会话归一（第一刀）　线：L-mcp-session-home-s1　类别：[其他]（碰 `framework-boundaries.json` 的 `mcp-server` 区，先填 ★0）
方向：`甲′`（Fable 盲审，研究线 R-mcp-hotspot-retro 的复盘；方向检查 [2026-12-17-mcp-session-home](../engineering/direction-checks/2026-12-17-mcp-session-home.md)）

### 功能分类
- [ ] 新界面 / 改交互
- [ ] 花钱
- [x] 长跑 / 可打断（冷启等待随宿主断开中止、取消按等待者管；路径推出）
- [ ] Agent 行为（外部 AI 经 MCP 调 Nomi 不是 Nomi 自己的 Agent；那一类的证据是 Nomi Agent 的意图评测）
- [ ] 大数据量 / 画布 / 长列表
- [ ] 生成效果
- [ ] 数据格式
- [x] 新增功能 / 性能（路径推出；创作者看不到新东西，性能场景不适用）

本 PR 无界面改动，不涉及 `docs/design/nomi-design-system.md`。

## 先查别人

只写本线真打开看过的。Context7 在本会话不可用，SDK 与规范一律以官方网页和本机 `node_modules` 源码为准。

1. **mcp-remote（stdio 宿主接远端 Streamable HTTP 的社区标准代理）**，[README](https://raw.githubusercontent.com/geelen/mcp-remote/main/README.md)。它是这件事用得最多的现成做法：Claude Desktop 一类只认 stdio 的宿主靠它接 HTTP 服务端。默认 `--protocol legacy` 把宿主的 initialize 原样透传；`--protocol auto` 遇到 2026-07-28 服务端时「mcp-remote answers the local client's handshake itself」，之后每个请求带按请求的 `_meta`。`--keep-alive` 每 30 秒 ping 一次。README 没写懒连接、上游没起时怎么答、重连后通知宿主。**确认了**：代理自己答宿主握手是有先例的做法；**改了**：空闲钟不能被被动帧续命（否则 30 秒一次的 ping 让后台拉起的 Nomi 永不退出），见 ★3 空闲钟。**没接它的理由**仍是 10-05 那条（它带 OAuth、不会冷启 Nomi、没有 Nomi 的身份头，见 `docs/plan/2026-10-05-mcp-official-sdk.md:73`）。
2. **官方 TypeScript SDK v2 的无状态服务**：[sessions-state-scaling](https://ts.sdk.modelcontextprotocol.io/v2/serving/sessions-state-scaling.html)「the 2026-07-28 revision is per-request and has no Mcp-Session-Id」、「a v2 server is stateless」；[legacy-clients](https://ts.sdk.modelcontextprotocol.io/v2/serving/legacy-clients.html)「legacy: 'stateless' serves each legacy request from a fresh instance out of your factory, with no sessions」（`legacyStatelessFallback(factory)`，本机 `node_modules/@modelcontextprotocol/server/dist/index.d.cts` 已导出）。**改了**：转发口本地答被动帧不自己拼结果，而是照这个做法每帧用同一个工厂起一个新的 SDK `Server`、经 `InMemoryTransport` 问一次就丢，不持任何按连接的状态；**确认了**：会话层是 2025 年协议的遗留，2026-07-28 起按请求处理、没有会话，到时这一层整层删掉，不当资产往新地方搬。
3. **SDK `Server` 的 initialize**：`node_modules/@modelcontextprotocol/server/dist/mcp-DIH4cS6P.mjs:1338-1350` `_oninitialize` 记下客户端能力和版本，再按 `legacyProtocolVersions(this._supportedProtocolVersions)`（`src-Cqbh3MYc.mjs:580`，滤掉 2026-07-28 以后的版本；我们的四个版本全留）协商：支持就回原版本，否则回列表第一个。**改了**：本地答 initialize 也交给 SDK 的这段代码，不在仓里另写一份协商（`framework-boundaries.json` 的 `mcp-server` 区把版本协商归 SDK）；活着的 Server 也不能覆盖 initialize，否则丢掉客户端能力（elicitation、list_changed 都靠它）。
4. **MCP 规范 2025-06-18 lifecycle**，[链接](https://modelcontextprotocol.io/specification/2025-06-18/basic/lifecycle)：「The initialization phase MUST be the first interaction」「client SHOULD NOT send requests other than pings before the server has responded to initialize」；版本协商「支持就回同一个，否则回自己支持的另一个」；`listChanged` 是 tools / resources / prompts 的子能力。规范不谈代理。**确认了**：转发口对宿主是一个完整的服务端，本地答完 initialize 再补给上游一次，宿主看不出两段；冷启后靠服务端已声明的 `listChanged` 让宿主重拉目录。
5. **MCP Apps 规范（SEP-1865）**，[apps.mdx](https://raw.githubusercontent.com/modelcontextprotocol/ext-apps/main/specification/2026-01-26/apps.mdx)：「Host MAY prefetch and cache UI resource content for performance optimization」「Hosts receive UI templates during connection setup, before tool execution」。**改了**：静态 `ui://` 面板的 `resources/read` 也可能在「只是打开外部 AI」时到来，任务书六种被动帧没有它，见下「交协调拍板」第 1 条。

上游三项核对（`mcp-server` 区）：(a) 本机 `@modelcontextprotocol/server` / `client` 2.3.0、`node` 2.1.1；npm 最新 2.5.0 / 2.5.0 / 2.1.2（`npm view`，2026-12-17）。[发布记录](https://github.com/modelcontextprotocol/typescript-sdk/releases) 2.4.0–2.5.0 没有 stdio 代理、懒连接、客户端传输的改动。(b) 官方做法见第 2、3、4 条，同类代理见第 1 条。(c) 升级删不掉转发口：SDK 没有「stdio 进、HTTP 出、上游没起时本地答」的现成件；能删的是自写的协商和目录拼装，本刀改由 SDK `Server` 自己答。

出口：不涉及：本刀不新增、不扩大挡人的保护；把「Nomi 关着就冷启」收窄为「真调用才冷启」，被动帧从「等冷启」变成立刻有答复。

## 交协调拍板（停点）

**协调 12-17 拍板：过。** ① 算第七种被动帧，但判定不写死 URI：由共用核从同一份目录（`MCP_APP_STATIC_RESOURCES`）导出静态资源 URI 集合，`isPassiveRequest` 查集合；反例「目录加一项、不改判定也算被动」写成单测（`mcpPassiveDiscovery.addedPanel.test.ts`）。② 启动修复改写老条目保留，前提是备份一直都在；★1c 形状表钉成单测（`mcpHostMigration.test.ts`「v0.25.0 老条目升级」）。判据 4 本刀只交一半，启动器那批用户第二刀交。`verifiedCodexWrites` 没有生产读者，第二刀删。下面是拍板前的原文。


1. **静态面板 `ui://` 的 `resources/read` 算不算被动帧。** 启动器今天对它是静态回答、不冷启（`mcpProtocolResources.ts:68-69`），MCP Apps 宿主可以在连接时预取（上面第 5 条）。只按任务书六种做，转发口遇到预取会冷启，比启动器倒退。**推荐**：算第七种被动帧，只认这一个 URI，回答和启动器共用同一个核；代价是被动判定要看 `params.uri`，不只看 method。
2. **启动修复会在没同意时改写老条目（已实测，见 ★1c 表）。** 已迁移的直连和 Claude Desktop 转发口被改成带冷启命令的转发口，有备份。**推荐**：保留。改写本身和甲′「所有宿主写转发口」同向；本刀让被动帧不冷启以后，这次改写不再把人带进「打开外部 AI 就拉起 Nomi」的回归。代价：v0.25.0 的直连用户升级后，宿主配置里那一条换了形状（有 `.nomi-backup`）。

## ★1 用户怎么用

当我只是打开 Claude Code / Cursor / Claude Desktop，Nomi 关着，我不想 Nomi 被拉起来；当我让外部 AI 真叫 Nomi 干活（列项目、读文稿、发起草稿），我想它在后台起来并且这次就成功；当我手动退出 Nomi，宿主再怎么 ping、刷新列表都不该把它唤回。

1. 宿主启动，拉起转发口子进程，发 initialize。Nomi 关着：转发口本地答（版本协商、能力、说明都和活着的 Nomi 一致）。
2. 宿主发 `notifications/initialized`、`tools/list`、`resources/list`、`resources/templates/list`、`prompts/list`、`ping`：本地答，工具目录和活着时逐字节一致；技能资源和技能 prompt 为空（Nomi 不开读不到技能库）。拉起 0 次。
3. 用户让 AI 调 `nomi_*` 工具：转发口冷启 Nomi（后台、不出窗口），把存下的宿主 initialize 在上游补一次握手，再把这次调用转过去，结果原路返回；随后给宿主发 tools / resources / prompts 三条 `list_changed`，宿主重拉后看到动态技能。
4. Nomi 在后台空闲 10 分钟（窗口从没显示过、没有在途任务）自己退出；之后宿主的被动帧回到本地答，下一次真调用再冷启一次。
5. 用户手动退出 Nomi：同 4，被动帧不唤回；下一次真调用照常冷启（用户让 AI 干活就是要 Nomi）。

**不做什么**：不改 Codex 的条目形状、`security.ts`、回环 RPC；不删启动器里的 Server（第二刀）；不碰 rendererBridge（#2041）、`electron/shared/mcpClientRegistry.ts`（#2040）。

**已知坑**：Nomi 开着时被动帧照旧转发上游，`resources/list` / `prompts/list` 在 Nomi 里经回环 RPC 读 `skills.list`，回环 RPC 自己会续空闲钟（`rpcServer.ts:191`）；本刀不动回环 RPC，这条缺口第三刀删掉那一跳时一起消失（见 ★3）。

**真实任务**（真子进程，不读本机宿主配置，隔离 HOME / capability 目录）：
- T1 只打开：转发口子进程 + 带 `NOMI_MCP_APP_COMMAND` 的条目 env，依次收七种被动帧（含静态面板 `ui://` 读）。
- T2 真调用：同一连接接着发 `tools/call`。
- T3 手动退出后：先有活会话，再杀掉假 Nomi，宿主继续 ping / 刷新列表；之后一次真调用。

**指标与量具**：主指标「被动帧拉起次数 / 被动帧数」目标 0（量具：判据 1、5 的子进程测试 `mcpHttpForwarder.test.ts`，数假 Nomi 的拉起标记）；质量指标「真调用成功 / 真调用」目标 1，且「一次真调用拉起次数」恰为 1（判据 2 测试）；护栏「本地答与活着的 Server 逐字节相等」（`mcpPassiveDiscovery.test.ts`：七种被动帧 × 每个握手版本含不支持版本的回落 × zh / en）。

## ★1b 连带界面

- 宿主里的 Nomi 工具列表：Nomi 关着时也完整可见（以前 v0.25.0 直连是「连不上」，主线是一开就冷启）。
- 宿主里的技能资源 / 技能 prompt：Nomi 关着时为空；第一次真调用后经 `list_changed` 出现。
- Nomi 设置页的 MCP 连接状态卡：不改。走查 `mcp-connection-status`、`mcp-connection-truthfulness` 照跑。
- 错误文案：冷启失败沿用 `mcpInstanceBoot.ts` 现有中英文案；条目没有冷启命令（未经修复的老转发口）时真调用沿用 `NOMI_UNREACHABLE_MESSAGE`。不新增文案。
- 条目地址指到一个没有活 Nomi 的端口（端口和地址一致、只是 Nomi 不在那儿）：对转发口来说就是 Nomi 没开——握手和列表本地答、一个请求都不连出去，真调用按有无冷启命令走冷启或回「请先打开 Nomi」。`tests/ux/mcp-http-direct.e2e.mjs` H3b 原断言「握手就失败」随之改成这三条（身份不出门由「那个端口零请求」证明）。地址和端口对不上、签名不对的条目仍是一帧都不本地答、一次都不拉起。
- 未改 data-* 元素。

## ★1c 老用户

升级那一刻宿主配置按下表走，**全部由启动修复（`appIntegration.ts:163` → `repairStaleMcpConfigs`，`mcpConfig.ts:489-508`）完成，写前留 `.nomi-backup`，不用点任何按钮**。形状用 v0.25.0 源码的条目生成函数算出（`git show v0.25.0:electron/capabilityCore/mcpConfig.ts:259` `mcpServerEntry`、`mcpHostEntries.ts:47/62/69` `forwarderEntry` / `httpJsonEntry` / `codexHttpBlock`），stdio 形状由当前生成函数按逐行 diff 还原成 v0.25.0（版本 `3`、`NOMI_SETTINGS_DIR` = `SETTINGS_ROOT_ENV` 字面值、Codex 无写权印记、`writes` 审批档），在临时 HOME 里实测主线 27352a2b2d（探针日志 `/Users/aoqimin/Nomi-coord/tmp/mcp-session-home/L-mcp-session-home-s1/repair-probe.log`）：

| v0.25.0 形状 | 启动修复后 | 有没有经过同意 | 走哪条路 | 第一刀覆盖判据 1、2 吗 |
|---|---|---|---|---|
| claude / cursor 没点同意的 stdio 启动器 v3 | 改写成 v4 stdio 启动器（仍是 stdio，带冷启命令） | 没有，有备份 | 启动器里的 Server | 否：启动器本来就被动不冷启；第二刀换内容后才走本刀的转发口 |
| claude / cursor 已迁移直连（`type:http` / `url+headers`） | **改写成带冷启命令的转发口** | 没有，有备份 | 转发口 | 是 |
| Claude Desktop 已迁移转发口（不带冷启命令） | **补上冷启命令** | 没有，有备份 | 转发口 | 是 |
| Codex toml stdio v3（`writes`） | 改写成 v4 启动器（`auto` + 写权印记） | 没有，有备份 | 启动器里的 Server | 否：同第一行 |
| Codex toml 已迁移直连（`codexHttpBlock`） | **改写回 stdio 启动器** | 没有，有备份 | 启动器里的 Server | 否：同第一行 |

每种第二次启动修复都不再改（幂等，日志 `second-run-stable=true`）。结论：启动修复确实在没同意时改写老条目，属判据 4 允许的「带备份的启动修复」，处理见上「交协调拍板」第 2 条。**判据 4 的「每种都过判据 1、2」本刀只交转发口两行**；启动器那三行在第二刀（`mcpNodeLauncher.js` 路径保留、只换内容）交，本刀只交「不改条目」那一半：本刀不改任何条目生成函数和启动修复。

退回上一版：转发口文件内容回到旧版，条目形状没变，照常能用。

## ★2 谁说了算

**一句话**：被动目录（initialize 结果、工具目录、资源 / 模板 / prompt 列表、ping）只有一个主人——新的共用核 `mcpPassiveDiscovery.ts`；Nomi 关着时由转发口每帧临时起一个 SDK `Server` 调它答，Nomi 开着时由 Nomi 里的会话 Server 调它答，启动器调它答。三处拿到的是同一个工厂、同一份目录。

| 概念 | 主人 | 改动 |
|---|---|---|
| `mcp.passive-discovery` | 原 `mcpProtocol.ts createNomiMcpServer` → **改为 `mcpPassiveDiscovery.ts`**（Server 选项 + 四个被动 handler 的注册 + 被动帧判定） | 登记更新：消费者加 `mcpHttpForwarder.ts`、`mcpHttpBridge.ts`、`mcpHttpServer.ts`（空闲钟过滤） |
| `mcp.live-instance-forwarding` | `callMcpLoopbackRpc` / `ensureLiveInstance` | 不变；转发口调 `ensureLiveInstance` 的时机从「任何 POST」收窄为「非被动请求」 |
| 空闲退出 | `backgroundIdleExit.ts`（`main.ts:183` 接 `touchBackgroundActivity`） | `mcpHttpServer.ts:189` 只对非被动帧续钟 |

**调用方表**（数法 `git grep -lE "mcpHttpForwarder|mcpHttpBridge" -- electron scripts tests src package.json`，最新 origin/main 27352a2b2d 上 22 个文件，清单 `/Users/aoqimin/Nomi-coord/tmp/mcp-session-home/L-mcp-session-home-s1/callers.txt`；行为变化只落在转发口一个入口，`productionRunDesktopLifecycle.ts:131` 的 `import("../capabilityCore/mcpHttpForwarder")` 起法不变）：

| 路径 | 谁走 | 哪一刀处理 |
|---|---|---|
| 转发口（`mcpHttpForwarder.ts` + `mcpHttpBridge.ts`） | 已迁移的 claude / cursor / Claude Desktop（经启动修复都是它）；测试 `mcpHttpForwarder.test.ts`、`mcpWireContract.test.ts` 的 desktopForwarder、`tests/ux/mcp-http-direct.e2e.mjs` | **第一刀** |
| 启动器里的 Server（`mcpNodeLauncher.ts:69`） | 条目脚本是 `mcpNodeLauncher.js` 的：没同意的 stdio（claude / cursor / Claude Desktop / WorkBuddy）、Codex toml、自定义 profile | 第二刀：路径保留、内容换成转发口；删启动器里的 Server 和 `McpHost.invokeIfOpen` / `isAppOpen` |
| Electron 的 stdio 装配点（`mcpStdioServer.ts:205`，由 `productionRunDesktopLifecycle.ts:135` 起） | 宿主直接拉 Nomi 二进制 + `NOMI_MCP_STDIO=1` 的历史形状 | 第二刀删；这些形状会不会先被启动修复改成启动器，第二刀卡里核（本线未核） |
| 回环 RPC（`mcpLoopbackRpcCall.ts`） | Nomi 内每条 HTTP 会话的 invoke / invokeIfOpen（`mcpHttpServer.ts` `createLoopbackMcpHttpSession`）、启动器、Electron stdio 装配点（Nomi 开着时） | 第三刀单独开卡删这一跳 |

工具：`node scripts/door-map.mjs readDiscovery runWithLiveInstance`、概念登记、上表 grep。同一事实「被动目录长什么样」几处：改后 1 处（共用核）；靠「别处拿不到做这件事要用的原料」保持——Server 选项和被动 handler 只从核导出，`mcpProtocol.ts` 不再自己写这四个 handler。

## ★3 源头无错与单源演进

**① 源头无错**

- **被动回答一个核**：`mcpPassiveDiscovery.ts` 导出 `catalogServerOptions(locale)`（serverInfo、capabilities、instructions、supportedProtocolVersions）和 `installPassiveDiscovery(server, { locale, readSkills })`。活着的 Server（`createNomiMcpServer`）和转发口的临时 Server 都只用它建，两边答案不可能分叉；initialize 交给 SDK `_oninitialize`，仓里没有第二份协商。
- **关着时不持连接状态**：转发口的本地回答是「每帧新起一个 Server → 问一次 → 丢」，和 SDK `legacyStatelessFallback` 同法；信任、确认去重、在途计数无处可放（临时 Server 不装这些 handler）。桥里只留传输层状态：存下的宿主 initialize、上游是否握过手（已有的 `hostInitialize` / `recovering`）。
- **冷启只有一个判定**：`isPassiveRequest(message)` 由核导出；冷启的定义写成「带 id 和 method、且 method 不在被动集合里的请求」。通知（`notifications/initialized`、`notifications/cancelled`、`roots/list_changed` 等）和宿主回的 response 一律不冷启；本地态下 `initialized` 吞掉，其余通知和 response 丢弃（上游没有会话，没有可送的对象）。转发口 fetch 包装里「任何 POST 都冷启」的分支删掉，冷启只在桥里按这个判定触发。
- **状态转移**（桥内，一张表管全）：

| 现在 | 来了什么 | 做什么 |
|---|---|---|
| 本地（上游没活实例） | 被动请求 | 共用核本地答 |
| 本地 | 非被动请求，有冷启命令 | `ensureLiveInstance` 冷启 → `recoverSession` 补握手（存下的宿主 initialize + initialized，单飞）→ 转发这次调用 → 发三条 `list_changed` |
| 本地 | 非被动请求，没有冷启命令 | 回现有 `NOMI_UNREACHABLE_MESSAGE` |
| 本地 | 发现上游活了（用户手动打开 Nomi） | 下一帧按「上游」处理：先补握手、发 `list_changed`，再转发 |
| 上游 | 任何请求 | 照旧转发；404 会话丢失沿用现有 `recoverSession` 重握手，成功后同样发 `list_changed` |
| 上游 | 被动请求，上游连不上（Nomi 退出 / 空闲自退） | 回落本地答，不冒错误给宿主；桥内部的探活 ping 不对宿主出错 |
| 上游 | 非被动请求，上游连不上 | 按「本地」那一行冷启或回错 |

  `ensureLiveInstance` 允许同一转发口进程多次拉起：`mcpInstanceBoot.ts:225` 只在自己拉起的子进程还活着时不再拉，空闲自退（退出码 0）不计失败、不熔断，所以「冷启 → 空闲自退 → 再冷启」走得通。

- **空闲钟**：只有「真叫 Nomi 干活」才续钟——非被动请求，或宿主回答 Nomi 发出的请求（确认弹框的应答）；被动帧（被动集合里的请求）、通知（`notifications/*`，宿主取消、initialized 之类不是干活）、GET 流、DELETE 都不续（实现后收紧：原稿写「其余照旧续」会让通知也续钟）。理由：mcp-remote 一类代理每 30 秒 ping 一次、宿主会周期刷新列表，被动续钟让后台拉起、从没出过窗口的 Nomi 永不退出；09-28 合同「只有真实工作可以拉起 Nomi」对称地落到「只有真实工作让后台 Nomi 继续活」。实现：`mcpHttpServer.ts` 的 `keepsNomiAwake` 用核导出的同一个 `isPassiveRequest` 过滤（批量帧逐帧看，有一帧是真活就续）。**缺口**：Nomi 开着时 `resources/list` / `prompts/list` 在 Nomi 内经回环 RPC 读 `skills.list`，`rpcServer.ts:191` 的 `onRpcActivity` 仍会续钟；本刀不碰回环 RPC，第三刀删掉这一跳后缺口随之消失。判据 5 不受影响（那时 Nomi 关着，被动帧根本不到 Nomi）。
- **这一处为什么还留事后测试**：本地答和活着的 Server 用同一个工厂，结构上就相等；仍写 `mcpPassiveDiscovery.test.ts` 的逐字节对照（zh / en），防的是有人绕开工厂单独给某一边加 handler。

**② 单源演进**

- 旧决定：09-28 #916「被动发现不冷启」（`docs/fixes/2026-09-28-mcp-passive-request-cold-launch.root-cause.json`）今天仍服务长期价值，不改；12-13 436a89453d 给转发口加冷启时没守住它（「任何 POST 都冷启」），本刀把转发口拉回这条规则。
- 10-05 拍板「HTTP 直连 + 薄转发口」（`docs/plan/2026-10-05-mcp-official-sdk.md`）不变；转发口仍不含领域逻辑，被动目录来自共用核。
- 选「换一种做法」：本地答从「自己拼结果」换成「SDK Server 按帧无状态答」，删掉自写协商的可能。
- 自写登记 `mcp-protocol` 补 `mcpPassiveDiscovery.ts`、`mcpVerify.ts`、`mcpConfig.ts`。
- **会话层是 2025 年协议的遗留**：SDK v2 对 2026-07-28 版本按请求处理、没有会话；到时 `mcpHttpBridge.ts` 的会话恢复、`mcpHttpServer.ts` 的会话表整层删掉，不当资产往新地方搬。

**切片顺序**

1. 第一刀（本卡）：共用核；转发口被动本地答、真调用才冷启、补握手、`list_changed`；空闲钟过滤；删「任何 POST 都冷启」分支，改写「initialize 就冷启」的测试。
2. 第二刀：`mcpNodeLauncher.js` 路径保留、内容换成转发口；删启动器里的 Server、Electron 的 stdio 装配点、`McpHost` 的 `invokeIfOpen` / `isAppOpen`。
3. 第三刀：回环 RPC 一跳，单独开卡。

**Codex 写权为什么曾经非得是进程作用域，第二刀怎么走**

- 当初：436a89453d（12-13）加 `signCodexWrites` / `verifiedCodexWrites`，读 `process.env` 并要求 `NOMI_MCP_STDIO === '1'`。它给 `delegatedLocalApproval` 用：只对 Codex 生成的 `writes` 配置，免确认放行可逆的本地编辑（被删设计卡 `git show ca826383f9^:docs/plan/2026-12-12-mcp-project-authoring.md` §7「仅对已核验的本地可逆编辑委托宿主」）。印记只活在 Codex 按条目 env 拉起的那个进程里，HTTP 会话只带身份头、没有第二个印记的位置，所以 Codex 留在 stdio（`mcpHostMigration.ts:45` `STAYS_STDIO`、`mcpConfig.ts:449`）。
- 现在：同日 ca826383f9 撤掉了 `delegatedLocalApproval`，`verifiedCodexWrites` 只剩 `mcpLoopbackRpcCall.test.ts:169` 一个测试在调，没有生产读者。还读这个印记的只有：`mcpConfig.ts:679` 条目分类（Codex 条目要带对的印记才算 current）和 `mcpInstanceBoot.ts:97` 日志脱敏。
- 第二刀：理由已不在。Codex toml 条目形状不动（脚本仍是 `mcpNodeLauncher.js`），内容换成转发口后进程照样拿到这个 env，只是没人用它做授权；`verifiedCodexWrites` 是死代码，删它要动 `security.ts`，放第二刀并先报协调。

## ★4 全状态

| 状态 | 宿主看到什么 | 下一步 |
|---|---|---|
| 空（Nomi 关着、没技能） | 工具全在；资源只有活面板 UI 资源和两个模板；prompt 为空 | 真调用后经 `list_changed` 出现技能 |
| 加载（冷启中） | 这次调用等冷启（上限沿用 `BOOT_TIMEOUT_MS` 60 秒）；被动帧仍立刻本地答 | 等 |
| 成功 | 调用结果 + 三条 `list_changed` | 宿主重拉目录 |
| 失败（冷启失败 / 熔断） | 沿用 `mcpInstanceBoot.ts` 中英文案（「请手动打开 Nomi 后重试」等） | 手动打开 Nomi 再调 |
| 部分成功 | 不适用：单次调用要么转发成功要么失败，冷启成功但调用失败时回上游原错误 | — |
| 取消中 | 宿主取消冷启中的调用：`ensureLiveInstance` 收到 signal 立即停等，已拉起的 Nomi 按空闲规则自退 | — |
| 过期（上游会话 404） | 沿用 `recoverSession` 重握手，成功后发 `list_changed` | — |
| 能力不可用（条目没有冷启命令） | 被动帧照常本地答；真调用回 `NOMI_UNREACHABLE_MESSAGE`（请先打开 Nomi） | 打开 Nomi，或重启一次 Nomi 让启动修复补上冷启命令 |

文案无新增，zh / en 走现有常量。

## 5 中途表

外部 AI 关着 Nomi 时调用，Nomi 是后台冷启，没有 Nomi 界面里的回执；「回执」都是宿主那一侧的 JSON-RPC 回帧。本刀不花钱，「花费怎样」一栏换成「会不会重复执行」。证据 `B` = `electron/capabilityCore/mcpHttpBridge.test.ts`，`F` = `mcpHttpForwarder.test.ts`，`I` = `mcpInstanceBoot.test.ts`。「断网」：转发口到 Nomi 全是本机回环，不走外网，没有专测的格一律 unverified。

| 状态 \ 打断 | 停（宿主取消） | 关窗（宿主关掉 / 走了） | 断网 | 重启（Nomi 退出再开 / 宿主重连） | 连点 |
|---|---|---|---|---|---|
| 被动帧本地答（Nomi 关着） | 本地即答，没有等待可取消 · 被动帧无副作用，不存在重复执行 · 回帧在宿主 · unverified（无专测取消被动帧） | Nomi 关着没有窗口；宿主走了，桥随宿主连接结束 · 无副作用 · 无回执 · unverified | 不经外网 · unverified | 本地握手后用户自己打开 Nomi：第一个被动帧补握手再转发，之后直接转发（B:472）；Nomi 换了实例：被动帧先补握手再转发，不冷启（B:459） · 无副作用 · 回帧在宿主 | 七种被动帧连发，各自本地答，拉起 0 次（B:302、F:317）；退出后连续 ping / 刷新列表若干轮拉起 0 次（B:432、F:374） · 无副作用 |
| 冷启等待中（第一个真调用在等 Nomi 起来） | 宿主取消：这一次不回帧、不往上游发、不重放；冷启照常完成，下一次真调用直接走（B:377） · 不重复执行 · 回执：被取消的请求不回帧 | 宿主走了：正在等的冷启被中止（B:405）；已拉起的 Nomi 按后台空闲 10 分钟自退（★4「取消中」） · 调用没发出，不执行 · 无回执 | 不经外网 · unverified | 冷启失败：调用拿到「Nomi 在 60 秒内未能启动，请手动打开后重试。」，不往上游发（B:394）；连续 3 次拉起即退出进入熔断，30 秒后可再试一次（I:63） · 调用没执行 · 回帧在宿主；冷启中用户自己打开 Nomi：unverified | 并发两个真调用：只冷启一次、只补一次握手、只发一轮 list_changed，两个都成功（B:360） · 两个调用各执行一次 |
| 已受理转发中（调用已发给 Nomi） | 宿主取消已转发的调用：unverified（B:377 只覆盖等冷启阶段） | 宿主走了：unverified | 断流且 Nomi 走了：宿主只收到错误，不冷启、不重放，上游只见过这一次调用（B:492、F:392） · 不重复执行 · 回帧在宿主 | 同左一格（Nomi 退出即断流）：不重放（B:492、F:392）；同端口重启的可重复请求才重握手重试一次（B:236，限被动 / 读类帧） · 真调用不重复 | 转发中连点：unverified（等冷启阶段的并发见上） |
| Nomi 已在跑 | 取消：unverified | 宿主走了：unverified | 不经外网 · unverified | 用户手动退出 Nomi：被动帧本地答、通知丢掉、不冷启，之后真调用冷启一次（B:432、F:374）；握手时 Nomi 刚走：本地答不回错（B:485） · 无重复 | Nomi 开着时握手与之后的帧照常转发，不冷启、不本地答（B:417）；转发中的连点仍 unverified |

## 6 外部数据与失败

| 外部来源 | 规范链接 | 我们的偏差 | 失败时用户看到什么 |
|---|---|---|---|
| MCP 宿主发来的帧（stdio JSON-RPC） | [MCP 2025-06-18 lifecycle](https://modelcontextprotocol.io/specification/2025-06-18/basic/lifecycle)；静态面板 [MCP Apps SEP-1865](https://raw.githubusercontent.com/modelcontextprotocol/ext-apps/main/specification/2026-01-26/apps.mdx)（链接见 ★0） | ①Nomi 关着时转发口自己做服务端本地答 initialize 与六类被动帧，等真调用冷启后再用宿主当初那条 initialize 给上游补一次握手（规范不谈代理，B:343）；②本地握手时宿主的 `notifications/initialized` 不转上游（B:302）；③不强制「initialize 前只许 ping」；④版本协商交 SDK：支持就回原版本，否则回列表第一个 | 条目没带冷启命令的真调用：回「请先打开 Nomi」（`NOMI_UNREACHABLE_MESSAGE`，B:318）；冷启失败：回冷启核的那句人话（B:394）；被动帧不会因 Nomi 关着而出错 |
| 宿主配置文件（Claude / Cursor / Claude Desktop 的 JSON、Codex 的 toml 里的 Nomi 条目） | 各宿主自家格式，没有统一规范；本卡未逐家核官方链接：unverified | 条目里多带冷启命令与身份签名 env（宿主不认识的字段由宿主原样透传）；老条目由启动修复改写并留 `.nomi-backup`（★1c） | 条目地址被改成别的端口 / 签名不对：一帧不本地答、一次不拉起，每个请求回「请先打开 Nomi」，身份不出门（F:404、F:435、F:445）；老条目没冷启命令：被动帧照答，真调用回「请先打开 Nomi」，重启 Nomi 由启动修复补上（★4「能力不可用」、B:318） |
| Nomi 冷启命令（`NOMI_MCP_APP_COMMAND` / `NOMI_MCP_APP_ARGS` 拉起 Nomi 主进程） | 无外部规范，是我们自己的约定，进程拉起走操作系统 | 沿用 `mcpInstanceBoot.ts`：后台拉起、等广告与端口就绪上限 60 秒，连续失败熔断 | 冷启超时或进程退出：「Nomi 在 60 秒内未能启动，请手动打开后重试。」或「Nomi 在 60 秒内未就绪，请稍后重试。」（`mcpInstanceBoot.ts:413-415`，中英各一份）；熔断期内直接回同类错误，30 秒后允许再试一次（I:63）；不会说成密钥问题 |

## 8 真实条件

- [ ] Windows：unverified（本刀无 Windows 运行记录；转发口拉起子进程的路径只在 macOS 本机跑过）
- [x] 英文界面：本刀无界面；本地答的被动帧 zh / en 与活着的 Server 逐字节对照（`mcpPassiveDiscovery.test.ts`，见 ★1 指标）；错误文案走现有 zh / en 常量
- [ ] 干净安装：unverified（老条目升级探针用临时 HOME，不等于真干净安装，见 ★1c）
- [ ] 真宿主（Claude Desktop / Cursor / Codex）：unverified（判据 1、2、5 用真转发口子进程 + 假 Nomi，宿主一侧是官方 SDK 客户端，不是真宿主）
- [ ] 真 Electron 冷启：本卡的子进程测试用假 Nomi；真 Electron 冷启另有一条 e2e（分支 `test/mcp-forwarder-cold-start`），本机已跑通，未合入，当前仍 unverified
- 最小窗口 / 真规模 / 真付费 / 键盘全程：不适用（无界面、不花钱、只读 + 草稿调用）

## ★7 性能

功能分类由路径推出「新增功能 / 性能」（diff 新增 AbortController），按卡填四项：
1. 新增的用户操作：Nomi 界面里没有。宿主一侧，Nomi 关着时七种被动帧从「等冷启（秒级）」变成本地即答；真调用在冷启后多一次上游补握手。
2. 最坏规模：一条连接连发七种被动帧，或多条请求同时撞上冷启；冷启单飞，只拉起一次。
3. 预算：不适用：性能场景登记表量的是 Nomi 界面交互，这里没有。数（12-17 本机量）：以前被动帧要等 Nomi 冷启到 HTTP 广告就绪，隔离起真 Electron（开发构建、空资料）量 3 次为 3.57 / 1.76 / 1.73 秒，资料多的打包版只会更久；现在本地答，七种被动帧各 30 轮，中位 0.02–0.04 毫秒、p95 不超过 0.14 毫秒（首帧预热最大 5 毫秒）。只快不慢。真调用的冷启走主线同一条路（`mcpInstanceBoot.ts`），只多一次上游补握手。
4. 场景 id：无。以后重跑：`npx vitest run electron/capabilityCore/mcpHttpForwarder.test.ts`（判据 1、2、5 带耗时）。

## ★9 验收与回滚

**判据**（Fable 盲审 `/Users/aoqimin/Nomi-coord/tmp/mcp-retro/blind-review.md`，本线交 1、2、5，判据 4 交「不改条目」一半）：

1. 关着时不拉起：真转发口子进程、条目带 `NOMI_MCP_APP_COMMAND`，依次收七种被动帧（含静态面板 `ui://` 读）：每帧有效结果，tools/list 和目录逐字节一致，拉起 0 次。
2. 真调用只拉起一次：同一连接接着一次 `tools/call`：拉起 1 次、调用成功；上游先收到重放的 initialize；宿主随后收到 `list_changed`，重拉 `resources/list` 能列出假 Nomi 的动态技能。
5. 手动退出后不被唤回：先有活会话，杀掉假 Nomi（模拟手动退出），宿主继续 ping / 刷新列表（测试里压成若干轮，覆盖 15 分钟内的帧种类），拉起 0 次；之后一次真调用，拉起 1 次。
4（一半）：本刀不改条目生成函数和启动修复；★1c 表的形状写成单测钉住「除带备份的启动修复外无改动」。

**反例 → 期望**（动手前冻结；每条「改坏 → 红、还原 → 绿」，日志进报告）：

| 反例 | 期望 |
|---|---|
| 当前主线代码（不改） | 判据 1、5 红（主线一收 POST 就冷启） |
| 全部拦下：被动帧回错误 | 判据 1 红 |
| 删掉冷启 | 判据 2、5 后半红 |
| 冷启后不补握手（直接转发调用） | 判据 2 红（上游回 400 无会话） |
| 冷启后不发 `list_changed` | 判据 2 红 |
| 本地 tools/list 另拼一份（不经共用核）且字段有差 | 逐字节对照红 |
| 被动帧续空闲钟 | `mcpHttpServer` 空闲钟单测红 |

**自验命令**：`npx vitest run electron/capabilityCore/mcpHttpForwarder.test.ts electron/capabilityCore/mcpHttpBridge.test.ts electron/capabilityCore/mcpPassiveDiscovery.test.ts electron/capabilityCore/mcpPassiveDiscovery.addedPanel.test.ts electron/capabilityCore/mcpWireContract.test.ts electron/capabilityCore/mcpHttpServer.test.ts electron/capabilityCore/mcpHostMigration.test.ts electron/capabilityCore/mcpLauncherClosure.test.ts`；走查 `mcp-connection-status`、`mcp-connection-truthfulness` 各一次（套 `exclusive.sh`）；推送前 `env NOMI_PR_BODY_FILE=.tmp-pr-body.md node scripts/pre-push-contracts.mjs`；PR 判据 `check-pr-judgement.mjs --pr`；新增 eslint 警告 0。

**回滚**：revert 本 PR 的合并提交。条目形状本刀不变，回滚不需要动用户配置。
