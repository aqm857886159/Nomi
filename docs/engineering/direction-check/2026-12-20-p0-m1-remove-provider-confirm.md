# P0-M1 方向检查 · 谁能决定永久删除连接或模型

**这一处的全图在哪**　交接处表外。见 `docs/engineering/concept-owners/onboarding.provider-removal.json` 与 `docs/fixes/2026-12-20-p0-m1-remove-provider-confirm.root-cause.json` 的 doors。提交钩子计得 14 天内 dispatcher.ts、mcpCapabilityProjection.ts、mcpProtocol.ts、rpcServer.ts 分别有 2、5、9、2 次 fix，自写登记 `mcp-protocol` 30 天 18 次。计数触发复盘，不能据此认定全是删除事故。

### 0. 一句话根因

工具获准调用、目录仍然新鲜、本人同意删除这批目标是三个独立事实，旧写入口仅凭前两项就能永久删除。

### 1. 归类表

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 828739cc9 删除 | 省略 modelKeys 和 [null] 都落入整连接删除，["keep"] 触发子集删除。三次均无本人确认，写后才返回 user_sees_confirm_card | 目标与授权没有共同约束写入 |
| 本次 MCP 回包 | 删除失败只在内层写 ok:false | 调用方看不到领域失败 |
| 95f577c9a、8ed1cb0e3 旧案 | 前者收回手写表单协议，后者修复审批反馈与错误证据传递 | 传输层推断领域决定会丢失原意 |

### 2. 为什么反复出现

最早漏在接口设计。旧 removeProvider 接受普通参数，过滤空值抹掉了“非法子集”和“整连接”的区别，且能直接调用两个删除函数。按铁律 ⑫「点了=以为的」，应对照表单所列目标与最终目录、密钥变化。工具标注、指纹和事后文案均无法证明这一步。

### 3. 不改结构的预测

| 预测 | 量具与预期 |
|---|---|
| 宿主自动放行或绕开表单直调仍能删 | 用新指纹直调、缺表单、拒绝、取消、超时分别试，实际删除均为 0。直调返回 `ok: false`，经 MCP 调用还须返回 `isError: true` |
| 一次同意会被挪给别的目标或执行两次 | 改范围、改指纹、跨会话、过期均为 0 次。并发兑换同一有效收据只能成功一次，子集以外及密钥不变 |

2027-01-19 按根因合同和下列测试复查，任何一项不符重开，追查是否还有绕过主进程的写入口。

### 4. 靶子独立性

目标来自用户原话，本复盘独立核对旧代码。修复线写测试，旧版 Node 复现以内存记录替代真实目录写入。尚无修对反降分的证据。有效确认必须能分别删整连接与模型子集，受信设置页仍可删除，全部拒绝也失败。

### 5. 这一整块归谁（P0）

这一整块：MCP 永久删除从本人决定到目录提交及工具结果的完整路径。
归谁：官方 @modelcontextprotocol/server 2.3.0（package.json:284、electron/capabilityCore/mcpElicitation.ts:48）负责表单，主进程 electron/capabilityCore/modelOnboarding/providerRemoval.ts:141 独占工具删除决策。
我们哪里绕开了它：828739cc9 的 electron/capabilityCore/modelOnboarding/dispatch.ts:340 直接从工具参数走到写入，跳过原生表单，未要求一次性授权。

`mcp-protocol` 的删除确认在 2026-12-20 接入现有 SDK。SDK 不掌握本机目录、密钥变更与事务，这些检查由 Nomi 负责。转发桥的替换沿用 `docs/engineering/self-written.json:1575` 的条件，待 mcp-remote 通过会话恢复与冷启动实测或 Claude Desktop 原生支持 Streamable HTTP 后退役。

### 6. 三条路对比

| 选项 | 做什么 | 代价 | 复发入口 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 只在工具提示中强调危险 | 依赖宿主配置 | 自动批准、直调 | 误删 | 否 |
| 换一种做法 | 本次按每次删除用 §5 SDK 独立询问，主进程绑定会话、目标、指纹与期限，消费一次并在事务内复核 | 每批多一次本人确认 | 旧裸写入口删除，伪造工具参数不能授权 | 仍依赖宿主如实转交本人答复 | 是 |
| 删掉 | 仅下架删除工具，老用户转设置页受信 IPC，保留原目录 | 冲突替换流程中断 | 该工具入口消失 | 丢失合法能力 | 否 |

### 7. 用户要权衡的核心

每次永久删除多确认一次，创作者能核对是否连密钥一起删。缺少表单的客户端明确报错并引导到设置页。

**特征测试清单**　`electron/capabilityCore/` 下的 `modelOnboarding/providerRemoval.test.ts`、`mcpProviderRemovalConfirmation.test.ts`、`modelOnboarding/routeConflictExit.test.ts`、`builtinWholeDeletionReconnect.test.ts`。复盘时因共享锁未跑，真实设置页路径亦待验证。
