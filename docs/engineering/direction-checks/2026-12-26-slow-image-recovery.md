# 慢图生成与找回的运行归属

全图见 `docs/engineering/seams.json` 的「生成结果 → 项目」，以及 `docs/engineering/concept-owners/generation.scope-plan.json`。

### 0. 一句话根因

等待多久、有没有拿到图片、哪次运行占着节点是三个独立事实，丢掉其中一个再从界面反推就会误导创作者。

### 1. 归类表

| 审计 | 直接原因 | 类 |
|---|---|---|
| 131 ③ | 调度停顿计入脚本连续计算 | 时间预算 |
| 131 ④ | 项目查询遗漏待取回的作业，节点查询又滤掉它 | 准入信息丢失 |
| 255 ①A | 迟到结果只尊重新成功记录 | 运行归属 |
| 255 ② | 睡眠跨过期限后又发查询 | 时间预算 |
| 255 ⑤ | 交接只传外层错误码 | 准入信息丢失 |

### 2. 为什么反复出现

⑫ 点了等于以为的。现有单发测试验证再次提交前要问人，却把查询返回空列表当成正确行为。批量规划依赖同一读面，空列表会允许勾选。旧结果只测了新成功，没有覆盖新任务还可以找回的组合。⑩ 和 ⑪ 不涉及本次运行状态。

### 3. 可验证预测

在 2027-01-09 复查下面的测试。重开项目和按节点查应给出同一未取回作业，批量只提交旁边的正常节点。旧单连续回两张图应保留两个历史版本，新单仍可找回。轮询间隔跨过截止时间后应多发零次查询。任何偏差重开。

### 4. 靶子独立性

预期来自静态审计和原有单镜准入约束。本次由实现者补测试，未做独立运行验证。旧测试对空列表的要求改为验证未取回身份，同时保留重发决定中在途和可释放列表为空的断言。

### 5. 整块归属

这一整块：同一镜多次生成的结果归属、等待预算和重新提交资格。
归谁：electron/capabilityCore/canvasShotAdmission.ts:16 读取任务事实，src/workbench/generationCanvas/store/nodeRunOutcome.ts:142 按运行号投递，electron/shared/agentCapabilities/generationShotScope.ts:251 决定选择范围。
我们哪里绕开了它：electron/capabilityCore/canvasShotAdmission.ts:47 旧查询过滤未取回作业，src/workbench/generationCanvas/store/nodeRunOutcome.ts:202 旧逻辑只保护更新的成功记录。

L1 沿用 [QuickJS 0.32.0 中断回调](https://github.com/justjake/quickjs-emscripten/blob/main/packages/quickjs-emscripten-core/src/runtime.ts) 的隔离实例逐片活跃计时（移除跨线程的进程级 `process.cpuUsage()`），保留每轮硬上限。自写条目 `catalog-task-result-wait`（`src/workbench/generationCanvas/runner/catalogTaskPolling.ts`）现在不换用 `p-retry`（仓库已装 4.6.2）或 TanStack Query，因为这里等的是已付费任务终态、连续失败或硬截止只能落可找回回执且绝不可触发重发，并需按后端分档与区分心跳/供应商进度栏；计划在 2027-01-31 复查并在查结果统一迁入主进程观察者时整段删除。L2 由 Nomi 的账本区分作业与重发授权。L3 复用现有禁选行、批次提示和 Agent 卡片。通用计时器无法决定哪个镜头的哪次付费结果应当显示。

### 6. 三条路

| 方案 | 代价与风险 | 判断 |
|---|---|---|
| 接入现成轮询重试库（`p-retry` / TanStack Query）替代 `catalog-task-result-wait` | 无法原生表达已付费终态等待、零重发与可找回回执，迁入主进程观察者前切换反而增加桥接壳 | 延后至 2027-01-31 复查 |
| 只延长等待、替换提示 | 读面仍丢身份，批量仍会选中 | 放弃 |
| 传递原作业状态，在共用选择和落地处判定 | 需要同步主进程、桥与渲染端类型 | 采用 |
| 删除迟到结果投递 | 老项目会失去已付费版本 | 放弃 |

### 7. 用户取舍

等待调度的脚本最多允许连续占用主进程 20 秒。未取回的付费作业从批量中跳过，用户仍能在画布核对后确认重发。

## 特征测试

- `electron/catalog/customCallSubmitDeadline.test.ts`
- `electron/tasks/acceptedScriptStall.resend.test.ts`
- `src/workbench/generationCanvas/runner/generationScopeEntries.test.ts`
- `src/workbench/generationCanvas/runner/recoverTaskActions.projectIdentity.test.ts`
- `src/workbench/generationCanvas/store/nodeRunOutcome.test.ts`
- `src/workbench/generationCanvas/runner/catalogTaskActions.test.ts`
- `src/workbench/generationCanvas/nodes/NodeGenerationComposer.focusAfterGenerate.test.tsx`
- `src/workbench/generationCanvas/components/batchPlanPreview.test.ts`

已运行定向 Vitest、ESLint 与 TypeScript 校验；付费提交外层时限为 15 分钟，画布续查窗口为 10 分钟，单次传输有独立预算。
