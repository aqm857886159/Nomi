# P0-M1 方向检查 · 谁能决定永久删除连接或模型

**这一处的全图在哪**　交接处表外。见 `docs/engineering/concept-owners/onboarding.provider-removal.json` 与 `docs/fixes/2026-12-20-p0-m1-remove-provider-confirm.root-cause.json` 的 doors。提交钩子计得 14 天内 dispatcher.ts、mcpCapabilityProjection.ts、mcpProtocol.ts、rpcServer.ts 分别有 2、5、9、2 次 fix，自写登记 `mcp-protocol` 30 天 18 次。计数触发复盘，不能据此认定全是删除事故。

### 0. 一句话根因

工具获准调用、目录仍然新鲜、本人同意删除这批目标是三个独立事实，旧写入口仅凭前两项就能永久删除。

### 1. 归类表

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 828739cc9 删除 | 省略 modelKeys 和 [null] 都落入整连接删除，["keep"] 触发子集删除。三次均无本人确认，写后才返回 user_sees_confirm_card | 目标与授权没有共同约束写入 |
| 第一轮 931a5ac39 | 外部客户端可以自行回答表单，省略 modelKeys 仍然代表整家删除 | 可信决定与删除范围分离 |
| 原 MCP 回包 | 删除失败只在内层写 ok:false | 调用方看不到领域失败 |
| 95f577c9a、8ed1cb0e3 旧案 | 前者收回手写表单协议，后者修复审批反馈与错误证据传递 | 传输层推断领域决定会丢失原意 |

### 2. 为什么反复出现

最早漏在接口设计。旧 removeProvider 接受普通参数，过滤空值抹掉了“非法子集”和“整连接”的区别，且能直接调用两个删除函数。按铁律 ⑫「点了=以为的」，应对照 Nomi 窗口所列目标与最终目录、密钥变化。第一轮测试由模拟客户端回答自己的问题，漏掉了信任边界。工具标注、指纹和事后文案均无法证明这一步。

### 3. 不改结构的预测

| 预测 | 量具与预期 |
|---|---|
| 宿主能自行同意 | 无窗口、伪造同意、目标缺失或有歧义、取消、拒绝均应写入 0 次。有效请求在等待时目录字节不变。MCP 领域失败须返回 `isError: true` |
| 等待期间换了密钥也能删，断开后仍能点 | 单改密钥、映射、名称或模型清单均须拒绝过期提案。请求中断后立即结束等待，迟到点击不得写入 |
| 只拦不删也能通过测试 | 本人在 Nomi 确认子集后仅指定模型和映射消失，确认整家后连接、模型与密钥一并删除 |

2027-01-19 按根因合同和下列测试复查，任何一项不符重开，追查是否还有绕过主进程的写入口。

### 4. 靶子独立性

目标来自用户原话，本复盘独立核对旧代码。修复线写测试，旧版 Node 复现以内存记录替代真实目录写入。尚无修对反降分的证据。有效确认必须能分别删整连接与模型子集，受信设置页仍可删除，全部拒绝也失败。

### 5. 这一整块归谁（P0）

这一整块：MCP 永久删除从本人决定到目录提交及工具结果的完整路径。
归谁：主进程 `removeProviderWithConfirmation` 负责范围与提交，electron/capabilityCore/rendererBridge.ts:250 的 requestRendererDecision 负责收发，src/design/confirmDialog.tsx:19 的 ConfirmDialogHost 负责展示与点击。
我们哪里绕开了它：原派发器直接调用删除函数，第一轮又另建收据和外部表单。两条路都没有经过现有的应用内确认框。

`mcp-protocol` 负责把提案送到主进程。SDK 无法证明 Nomi 窗口内的点击，沿用受信 Electron IPC。转发桥的退役条件仍见 `docs/engineering/self-written.json`，本轮不改运输协议。

### 6. 三条路对比

| 选项 | 做什么 | 代价 | 复发入口 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 只在工具提示中强调危险 | 依赖宿主配置 | 自动批准、直调 | 误删 | 否 |
| 换一种做法 | 明确目标，复用全局危险操作确认框，在目录事务内复核 | 每批须在 Nomi 里点一次 | 删除裸写与外部答复入口 | 无窗口时需先打开应用 | 是 |
| 删掉 | 仅下架删除工具，老用户转设置页受信 IPC，保留原目录 | 冲突替换流程中断 | 该工具入口消失 | 丢失合法能力 | 否 |

### 7. 用户要权衡的核心

每次永久删除多确认一次，创作者能核对是否连密钥一起删。客户端无需表单能力。未打开 Nomi 时须先打开应用再提案。

**特征测试清单**　`electron/capabilityCore/` 下的 `modelOnboarding/providerRemoval.test.ts`、`mcpLoopbackRpcCall.test.ts`、`modelOnboarding/routeConflictExit.test.ts`、`builtinWholeDeletionReconnect.test.ts`。另见 `src/workbench/capability/providerRemovalConfirm.test.ts` 和 `tests/ux/mcp-l2-journeys.e2e.mjs`。真实应用中英走查待验证。

**第二轮门岗复查**　旧目录升级夹具漏接窗口决定，向导和声明卡两条替换路径都停在 `approval_required`。现在两条都校验只为指定模型请求一次确认，并核对其他模型和密钥。删除草稿的变更移入 `electron/catalog/modelDeletion.ts`，提交仍归 `mutateCatalog`。错误码从 `errorTaxonomyDomains.ts` 派生，接入层按该类型逐项提供说明，确认按钮断言按语言和数量读取词典。
