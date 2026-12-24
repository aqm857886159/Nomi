# 方向检查：Agent 运行时模型可见边界（权限 / 错误 / 提示 / 焦点）

**这一处的全图在哪**：表外（覆盖 `laneApprovalGate.ts`、`laneHostRecovery.mts`、`laneToolInputBoundary.mts`、`laneFailureFromDecision.ts`、`toolInputIssues.ts`、`admissionRejectionHints.ts`、`generationProblem.ts`、`mcpToolErrorResults.ts`、`laneModelContext.ts`）。

### 0. 一句话根因

五处给模型看的边界各自手写投影、没有从同一份类型化真源（能力契约 `undoable` + 动词 `nextAction` + 桌面 locale + 传输通道 `lane`/`mcp` + `ContextSnapshot`）直接派生。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `generate` 权限描述说「直接生效并可撤销」且 `en` 界面吐中文 | `gate.describe` 未先看 `spec.nextAction`，三份契约漏标 `undoable: false`，文案写死中文 | 契约真源未投影 |
| 原生 pi 工具报错丢失 `ENOENT` / `stderr` / exit code | `settleLaneToolResult` 用 `laneFailureOfThrown(name, undefined)` 覆写 `result.content` | 错误原文被通用占位覆盖 |
| 熔断文案与尾部 `Next:` 自相矛盾 | `reject` / `settleLaneToolResult` 在已有 `Next: ... call again` 后再追加 `stop` | 单槽位字段被叠加成两句指令 |
| `generation_not_started` 丢弃 `message` / `issues` / `problem` | `laneFailureFromDecision` 命中 `taskAdvice` 直接早退 | 结构化失败投影早退丢失事实 |
| JSON Schema `out_of_range` 丢上下界 | `issuesFromJsonSchema` 不填 `min`/`max`，`renderToolInputIssue` 忽略 `expected` | 生产者与渲染器字段契约错位 |
| `lane` / `mcp` 提示串台（`allowedKeys` / `nomi_model_setup` / `look_at_media` / `list_models`） | `admissionRejectionHints` 与 `generationProblem` 未接收传输通道参数 | 双通道共享文本缺通道参数 |
| `formatLaneAmbientFocus` 与 `ContextSnapshot` 重复且静默 `.slice(0, 12)` | 用快照是否为空推断选区覆盖，未对照实际列出的实体 | 同一选择态双写 + 静默截断 |

### 2. 为什么这一类会一直出现

每一处都把「面向模型的一句话」当成独立字符串就近拼接，没有在类型/参数层面要求携带源头身份（契约的 `undoable`、`nextAction`、传输面 `transport`、`ContextSnapshot` 归属权）。

#### 三条体验铁律

| 铁律 | 类根因要回答的问题 | 最小证据 |
|---|---|---|
| ⑩ 说的=摆的 | 不适用（本单不改分镜/生成草稿参数抽取） | — |
| ⑪ 能选到 | 权限与报错提示里的工具/字段名是否只列该传输面真实存在的入口 | `agentRuntimeP0Inputs.test.ts` 对 `lane`/`mcp` 两面分别断言零串台 |
| ⑫ 点了=以为的 | `generate` 权限描述是否与默认 `request` 档实际弹出费用确认卡一致 | 已核 `laneExtendedDesktopPorts.ts:246` + `directGenerationBrakes.ts:223-231`（确认仍弹卡） |

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 新增 `nextAction` 动词在 `gate.describe` 里会继续被误标为「直接生效并可撤销」 | `agentRuntimeP0Inputs.test.ts` 断言 `generate` / `ask_user` / `start_model_setup` |
| 任何新的 `lane`/`mcp` 共用错误码会再次把内部动词漏给外部 MCP | `admissionRejectionHints.test.ts` 与 `agentRuntimeP0Inputs.test.ts` |

### 4. 靶子独立性检查

- REV-AGENT-P0-INPUTS-01 复验前，11 条定向用例在原实现上失败。原验收误把导演节点当成选中的镜头，只验证了 MCP 提示没有内部动词，还漏掉凭据、原生多行诊断、付款安全指引及工具说明与审批提示的对照。
- 复查日 2027-01-24。预期同类错例为零。以真实入参校验和媒体查询路由、第二次同参生成失败的结果、模型可见选区及工具说明为准。旧案仍要求参数熔断去掉重试建议，正常的文稿编辑保留可撤销说明。任一不符重开。
- 已知约束：`laneApprovalGate.undo.test.ts` 以 `not.toContain('可撤销')` 校验不可撤销动作，因此中文文案统一用「无法撤销」避免子串误伤。
- REV-AGENT-P0-INPUTS-02 复现了原生 Pi 的 stderr 泄漏。旧用例只覆盖 Bearer 和等号赋值，漏掉了 `Authorization: ApiKey …`、自定义认证方案和 `--api-key …`。
- REV-AGENT-P0-INPUTS-03 尝试用自写词法分析器统一解释命令行、赋值和嵌套 JSON。REV-04、REV-05、REV-06 连续发现回归。验收只对照了新增样例，没把 `origin/main` 已遮盖的内容和必须保留的诊断锁住。`66889e4a8e` 会漏出相邻请求头和引号内 URL 的凭据，还会吞掉 `-v;exit 1`。
- REV-AGENT-P0-INPUTS-07 的验收目标是让 Agent 和排障人员看到原生 Pi 的报错和退出码，同时看不到凭据。此前验收要求保留凭据之后的同一行命令，遇到截断引号、转义分号和多段值时，无法可靠区分参数和密钥尾部。仅靠共享内核，`PASSWORD=a}demo987` 和 `--token Bearer --password demo987` 仍会露出 `demo987`。
- REV-AGENT-P0-INPUTS-08 在 `a9f2cce8c3` 复现了逐行截断的漏洞。未闭合的引号、租约句柄、逗号、转义分号和续行都可能把密钥留在截断范围外。旧验收只看返回值，还把保留含凭据的命令片段当成成功，没查传给 `logWarn` 的原始参数。
- 原生 Pi 的 stderr 来自外部进程，没有可信的值边界。`settleLaneToolResult` 合并全部文本块后先用纯布尔谓词 `hasCredentialBearingDiagnostic` 检查原文。命中密钥赋值、请求头、JSON 键、带值或续行的密钥选项、Bearer 或 Basic 凭据时，整段舍弃，模型只收到 `renderLaneToolFailure(decision, stop)`，日志只取该通用错误的首行。代价是同段内的正常行和退出码也会丢弃。未命中时保留 `redactKernel` 的输出，熔断提示只加一次。规则只能识别已覆盖的形态。
- #2312 的 `redactKernel.ts` 和 `redactKernel.test.ts` 与 `origin/main` 一致。`agentRuntimeP0Inputs.test.ts` 从结算入口逐项核对 REV-01 至 REV-08 的整段、逐字符分块和二次结算结果，严格比对返回值和整次 `logWarn` 调用。正常诊断、布尔短选项、换行和退出码须保留，邮箱、路径、URL 和不透明密钥须按共享内核脱敏。2027-01-24 复查，任一泄漏、误删或二次变化均重开。

### 5. 这一整块归谁（P0）

这一整块：Agent 运行时模型可见的权限、工具错误、失败提示与工作面焦点投影
归谁：Nomi 能力契约注册表与共享投影函数（`electron/shared/agentCapabilities/registry.ts:184`、`electron/shared/agentLane/laneFailureFromDecision.ts:56`、`electron/shared/agentCapabilities/admissionRejectionHints.ts:94`、`electron/shared/generationProblem.ts:230`、`electron/agentLane/laneModelContext.ts:177`）
我们哪里绕开了它：各下游点位未传入 `nextAction`/`locale`/`transport`/`contextSnapshot` 列出的实体，或在结算/早退处直接覆写/丢弃原始错误正文。

**成熟实现对照**：
- **L1（标准/库）**：RFC 9457 Problem Details（`type`/`detail`/扩展成员分离，由 `electron/shared/generationProblem.ts` 借鉴）与 JSON Schema 校验错误结构化投影（`ajv` `keyword`/`params`）。
- **L2（同类业务）**：Claude Code / Pi 编码代理（`@earendil-works/pi-coding-agent` `dist/core/compaction/compaction.js` 与原生工具错误直传策略）：原生 `read`/`bash` 错误原样返回 `ENOENT`/`stderr`/exit code，不替换为泛化包装句。
- **L3（组件原语）**：无独立 UI 变更；所有修改都在主进程/共享契约层。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在每个调用点加字符串过滤/替换 | 低但双轨扩散 | 会；新工具/新传输面继续漏 | 高 | 否 |
| 换一种做法 | 在唯一共享边界按类型化源头（`nextAction`/`undoable`/`locale`/`transport`/`listedHandles`）一次性投影 | 需改动 12 个共享文件并等 Mac1「放镜头」PR 合并后合入 | 同一入口家族不会再出现；新增 `nextAction` 与传输面需走同一函数 | 低（已过 Vitest、`tsc`、`check:model-schema`、`check:mcp-payload`） | 是 |
| 删掉 | 删除 `renderLaneAuthoritySection` 或 `formatLaneAmbientFocus` | 丢失模型对当前工作面与权限的可见性 | 导致新的盲操作 | 高 | 否 |

### 7. 用户要权衡的核心

模型在 `en`/`zh-CN` 双语、原生工具失败、熔断止损和双传输（`lane`/`mcp`）下必须看到与事实一致的单源指令，不能再依赖被截断或互相矛盾的文本。

## 特征测试清单（动结构前先锁住）

- `electron/agentLane/agentRuntimeP0Inputs.test.ts`（新建：覆盖第 2–5 项红转绿）
- `electron/agentLane/agentSameKernelPokaYoke.test.ts`
- `electron/agentLane/laneApprovalGate.undo.test.ts`
- `electron/agentLane/laneHostRecovery.test.ts`
- `electron/agentLane/laneToolInputBoundary.test.ts`
- `electron/shared/agentCapabilities/admissionRejectionHints.test.ts`
- `electron/shared/agentLane/laneFailureFromDecision.test.ts`
- `electron/shared/generationProblem.test.ts`
- `electron/capabilityCore/unknownParameterKeys.class.test.ts`
