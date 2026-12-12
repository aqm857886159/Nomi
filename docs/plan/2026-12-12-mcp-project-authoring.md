# MCP 项目创作修复设计卡

## ★0 先查别人
- electron/capabilityCore/mcpInstanceBoot.ts:241 · 启动期间可取消，活实例重新登记后可重试 · 确认连续失败只计一次，提示用户手动打开后再试。
- [MCP elicitation](https://modelcontextprotocol.io/specification/2025-11-25/client/elicitation) 区分拒绝、取消和接受。无表单就没有用户决定。
- electron/capabilityCore/canvasReadPortResolver.ts:113 已按绑定选读口，确认沿用。
- electron/workspace/workspaceRepository.ts:462 已在锁内备份，确认沿用。

## ★1 用户怎么用
外部创作者在应用未开时列项目、创建、领取租约、写回剧本、落节点、查看并预览时间轴、修正误参。两次真实 Codex 探测完成率 0/2，目标按 v3 launcher 与 headless 回读 2/2。L2 核对取消后供应商提交数为零。无 UI 改版，错误回执中英各自说明字段、下一步。旧库只在首次写入缺省文档时初始化，保留现有多文档。旧已签名配置按归属和备份迁移，不改自定义条目。

## ★2 谁说了算
door-map dispatchAndEnrich 找到 RPC / stdio 两个出口。主进程按租约决定项目、权限与收据，活动项目读写会话，其他用仓库。启动由 ensureLiveInstance 管，用户决定由 MCP 协议层取证，工具诊断由 buildToolErrorOutcome 统一给出。

## ★3 源头无错与单源演进
删除 RPC 对项目数据的专属分派。沿用窗口闸会错拒后台，删除能力则无法完成创作。共用项目分派、时间轴内核、媒体查询和文稿转换，保留仅创作区能做的操作。付费收据及 spendConfirmGrant 不接受本地编辑信号。

## ★4 全状态
空项目可写，启动中可取消，成功后回读。局部失败显示被拒字段，过期提示重领租约。无法确认时提示使用支持表单的客户端。取消、拒绝、超时分开，未获授权不写入。

## 5 中途
启动时停止或断线取消等待，重开重新核对实例，连点复用启动进程。写入中切窗按绑定拒绝串台，保存失败留收据，重启先回读。预览不落盘。

## 6 外部数据
SDK 校验工具入参，Zod 追加语义约束，错误只投影安全字段。既有客户端签名只证明身份，写入策略另验。系统无法确认的授权不得猜测。

## 7 性能
修复已有流程，复跑真实探测记录耗时，不新增界面交互。

## 8 真实条件
按隔离配置验证 macOS、双传输和模拟供应商。Windows 和真实付费未验证。

## ★9 验收与回滚
复现 v2 两路报告中的无文稿、未知方法、窗口阻断、错误生成建议及原始数组。重跑指定 Vitest、契约检查、类型、构建、L1/L2 和真实 Codex，以独立回读和成功预览为准。反例包含错租约、只读越权、伪造身份、真实拒绝、重复启动失败和无付费收据。回滚可撤销本次提交，旧项目格式不变。

## 方向检查

这一处的全图在哪：表外。接入全图见 docs/plan/2026-10-05-mcp-official-sdk.md。本轮从宿主启动，经工具校验和授权到项目写回，按同一条调用链复查。

### 0. 一句话根因

传输层分别解释了宿主能力、用户决定和租约权限，把窗口状态当成项目身份。

### 1. 归类表

| 现场 | 直接原因 | 类别 |
|---|---|---|
| v2 两次文稿未写就报拒绝 | 不支持确认也返回 declined | 能力与决定混淆 |
| v2a 要求打开时间轴，v2b 未知方法 | RPC 另做分派，读取用了导出权限 | 租约与窗口混淆 |
| 缺 summary 或 plan 冒出数组，读取提示生成 | 发布时丢了分支必填信息，语义层绕开字段投影 | 契约分叉 |

### 2. 为什么反复

旧测试把无法询问断言为拒绝，把未知方法当作正确阻断。⑩ 说的=摆的，按每个操作核对工具表和拒绝字段。⑪ 无模型档案变化。⑫ 点了=以为的，按工具动作读回持久内容，不能只看握手。

### 3. 预测与复查

2026-12-26 复查。两条路径都能从空项目写回文稿和节点，预览不改盘。伪造身份、过期租约及无付费收据均失败。缺少分支字段、非法目标均得到准确字段和下一步。任一预测落空即重开。

### 4. 靶子独立性

外部 Codex v2 记录与实现方测试独立。v3 的首次调用与纠错重试分开统计，再从隔离磁盘核对文稿和节点。初次 v3 两端均漏填 summary，重试才通过，因此补充由分支派生的操作说明。

### 5. 这一整块归谁

这一整块：mcp-protocol 的协议协商、参数验证、宿主配置和授权交接。
归谁：官方 @modelcontextprotocol/server 和 client 2.3.0、@modelcontextprotocol/node 2.1.1（https://ts.sdk.modelcontextprotocol.io/v2/）。Nomi 的项目租约、委托和写回由 electron/capabilityCore/dispatcher.ts:200 和 electron/capabilityCore/projectAuthoring.ts:34 负责。
我们哪里绕开了它：旧 electron/capabilityCore/rpcServer.ts:288 另设编辑分派，旧 mcpDocumentConfirmation.ts:26 把无法确认当成拒绝。协议已经换用官方 SDK，SDK 不负责判定项目和开销。mcpHttpBridge 的会话失效后重新握手、协议版本透传和重启恢复尚未在 mcp-remote 0.15.1 证明等价，2026-12-26 复查，实证等价后按宿主替换。

### 6. 三条路

| 选择 | 后果与风险 | 判断 |
|---|---|---|
| 逐宿主豁免 | 每新增一个入口都可能误授权 | 排除 |
| 沿用官方 SDK v2，项目操作只在租约校验后进入共享内核 | 需要迁移旧断言。新操作沿用相同边界 | 采用 |
| 删除独立 RPC 编辑分支 | 保留已有宿主入口和项目，历史配置备份后升级。单独删除仍会误报拒绝 | 与上项并用 |

### 7. 核心取舍

仅对已核验的本地可逆编辑委托宿主。无法询问时明确告知原因。付费仍逐批校验 spendConfirmGrant 和主进程收据。

特征测试清单见 electron/capabilityCore/ 下 mcpDocumentConfirmation.test.ts、mcpPlanConfirm.test.ts、mcpProtocol.test.ts、mcpToolResults.test.ts、rpcServer.test.ts 及 tests/ux/ 下的 MCP L1 和 L2。

### 终审补验

Codex 首次调用应能凭 tools/list 直接构造请求。上轮只核对描述，不能阻止字段在扁平化时变成无条件可选。保留供应商所需的对象根和公开字段，用 JSON Schema 2020-12 的 if / then / else 发布由原 Zod 分支派生的必填规则。实测根级引用让 Codex 只看到 args: unknown，故在 MCP 门岗拒绝根级引用并递归检查条件分支，供应商的通用子集不变。SDK 校验实际广播内容，漏 summary、plan、undoToken 均应失败，整理画布和撤销无需其他分支的参数。两种冷启动实测撤去额外字段提示，单独计主动坏输入。协议询问交给仓库锁定的 Server.elicitInput 和 getClientCapabilities，区分拒绝、未勾选、客户端异常与真正超时，保留付费主进程收据。时间轴调用点直接导入共享内核，删除旧路径。


Codex 将条件必填压成可选的 TypeScript 字段。读取结果第一块与 structuredContent 继续保持原始数据，第二块复用同一领域公开编辑工具的输入说明。门岗核对纯读目录不提示编辑、画布和时间轴互不串提示，真实客户端不再需要先错一次才知道分支约束。
