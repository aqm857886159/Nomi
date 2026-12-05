# 【伙伴 · O-loop · G0】可观测闭环外部调研（错误分类、RFC 9457、指纹聚合、隐私遥测与指标框架）

- **日期**：2026-12-06
- **阶段**：O-loop · G0（严格只读外部先验调研，未修改任何工作树代码）
- **核对基线**：`r25-7-vmap-doc` 工作树中的 Nomi 现有遥测 / 反馈 / 错误分类 / 雷达实现与 `docs/engineering/self-written.json`
- **结论先行**：
  1. **不引入任何第三方遥测 / 分析 / 错误聚合运行时 SDK**（Sentry / PostHog / OTel Collector SDK），继续守住 `docs/engineering/self-written.json` 中 `telemetry-pipeline` 的领域底线（数据仅去自建 Cloudflare Worker → R2、全闭合白名单可肉眼/单测自证）。
  2. **接入 / 复用现成标准与原语**：延续复用 Electron 原生退出信号（`render-process-gone` / `unresponsive`）与仓库已安装的 `zod`，并将 RFC 9457 Problem Details 的五字段模型改造为跨 Electron IPC + 中英文 i18n + 付费恢复动作的唯一错误契约。
  3. **只学语义与分析口径**：对齐 OpenTelemetry `error.type` 的低基数 + 成功不写 + `_OTHER` 兜底规则、Sentry 的确定性指纹与三层防泄露（不采集 > 参数化 > 脱敏）、VS Code 的遥测分层与公开披露、PostHog 的漏斗口径与分维拆解、Google HEART/GSM 的以任务成功为中心的方法论。

---

## 1. Nomi 现有可观测栈盘点与 O-loop 缺口对照

基于只读检查现有代码，Nomi 已经具备扎实但尚未收口的底座：

| 现有模块 | 已有能力 | 距离 O-loop（S1–S8 / M1–M8）的关键缺口 |
|---|---|---|
| `electron/telemetry/telemetryEvents.ts`<br>`electron/shared/contracts/telemetry.ts` | 9 个闭合事件（`app.started`、`onboarding.step`、`generation.completed`、`timeline.adopted`、`export.completed`、`update.action`、`agent.tool.failed`、`agent.turn.completed`、`perf.session.summary`）；`hasExactKeys` + `isPrimitive` 物理白名单；`TELEMETRY_SCOPE_VERSION = 2`；按日截断防指纹；`systemProps.appPatch`；`NOMI_E2E === '1'` 打 `automated: true`。 | 1. 失败原因分散在多套局部字段：`errorType`（生成）、`faultCategory`（Agent 回合）、`failureReason`（导出）、`failReason`（引导）、`reason`（升级），未统一归口到闭合 `{ class, code }`（S1）；<br>2. `errorType` 仅校验正则形状 `TELEMETRY_ERROR_TYPE_PATTERN`，未与唯一分类枚举物理绑定；<br>3. 创作/分镜/高清/图层分离/深度拆片/导入/MCP/Skill/崩溃等主任务缺统一结算事件（S3 / M3）。 |
| `electron/shared/nomiErrorCodes.ts`<br>`electron/shared/generationFailure.ts`<br>`electron/shared/generationFailureKinds.ts`<br>`electron/shared/contracts/ipcInvokeFailure.ts` | `NOMI_ERR::<code>::` 标记穿透 Electron `ipcMain.handle` / `contextBridge` 剥离问题；`decideGenerationFailure()` 统一产出 `GenerationErrorKind`（33 类）与主/次动作；`readStructuredIpcFailure()` 统一解码 IPC 报错。 | 仓库内存在多处独立错误码/失败枚举注册表（S1 / M4），且尚无统一的 RFC 9457 问题对象载体把「机器码、人话标题、人话原因、下一步动作」四处拉齐（S2 / M2）。 |
| `src/ui/community/FeedbackReportCard.tsx`<br>`src/ui/community/feedbackDiagnostics.ts`<br>`electron/shared/contracts/feedback.ts`<br>`electron/shared/contracts/diagnostics.ts` | 零手填设计（只留可选留言与 `includeContent` 默认 `false` 开关）；诊断清单 `manifest` 可在发送前「查看」并写明 `excluded` 原因；`sanitizeProviderIdentity()` 把自建/ComfyUI 供应商折叠为 `'custom'` / `'comfyui-local'`。 | `errorCode` 仍是可选自由串（来自 `request?.errorKind`），未强制接收闭合 `{ class, code }`；并非所有失败卡片都已直连一键「反馈这个问题」并携带一致 `code` 与任务上下文（S6 / M6）。 |
| `electron/telemetry/telemetrySettings.ts`<br>`electron/telemetry/telemetryOutbox.ts`<br>`electron/telemetry/intakeQueue.ts`<br>`electron/telemetry/intakeClient.ts`<br>`electron/logging/redact.ts`<br>`infra/feedback-worker/src/worker.mjs` | 遥测默认关闭（`enabled: false`）；本地有界队列（遥测 `MAX_PENDING=100` / 7 天；反馈 `MAX_PENDING=50` / 30 天 + 60s→1h 指数退避）；HTTPS 强制（仅回环放行 HTTP）；两层脱敏（字段名黑名单 + 路径/URL/密钥正则）；Worker 仅写不读并回 `NF-MMDD-NNNN`。 | 队列读盘校验 `isTelemetryEnvelope` 需同步支持 O-loop 新结算事件并在老队列兼容升级时安全处理旧记录（T5），确保主流程零阻塞（S7 / M8）。 |
| `scripts/intake-radar.mjs`<br>`scripts/lib/intake-radar/aggregate.mjs`<br>`scripts/lib/intake-radar/render.mjs` | 增量拉取 R2、`splitAutomatedEvents()` 默认剔除 `automated === true`、反馈重复投递折叠、按补丁版 `failureByPatch`、`unknownShare` / `uncodedShare`、`lastExit`、`mainStall` 与产品漏斗聚合。 | 1. 失败原因排行只看 `generation.completed.props.errorType`，错误码排行只看反馈包 `errorCode`；<br>2. 尚未产出全任务口径的「任务 × 版本」成功率表与「class × code」排行及新 code 首次出现报警（S8）。 |

---

## 2. 外部依据逐条核实（6 条核心依据 + 3 条补充开源/桌面实现）

> 所有链接均于 **2026-12-06** 实测访问验证。原始官网中 `docs.sentry.io` 出现 TLS 握手错误、`posthog.com` 出现连接超时，均已如实记录并切换至其官方 GitHub 文档仓库镜像（HTTP 200）。

### 2.1 OpenTelemetry Semantic Conventions — `error.type` 与失败口径

- **核实来源**：
  - 官方规范页面：`https://opentelemetry.io/docs/specs/semconv/attributes-registry/error/`（HTTP `200`，2026-12-06 实测）
  - 规范源码真源：`https://github.com/open-telemetry/semantic-conventions/blob/main/docs/registry/attributes/error.md`（HTTP `200`，2026-12-06 实测）
- **外部做法**：
  1. **低基数与可预测（Low cardinality & predictable）**：`error.type` 必须是可预测、有文档清单的有限类别（如组件错误码、状态码或规范类名），防止指标/分析系统维度爆炸。
  2. **成功不写（Absent on success）**：规范明文要求 `If the operation has completed successfully, instrumentations SHOULD NOT set error.type.`。
  3. **`_OTHER` 兜底值**：定义了稳定常量 `_OTHER`，专门用于无法映射到已知错误枚举的兜底场景，避免把任意高基数异常消息塞进分类属性。
  4. **废弃自由错误文本属性**：`error.message` 已标为 `Deprecated`，规范明确反对将其用于指标或 Span，因为它具有无界基数（且易泄露原文）。
- **我们怎么用**：**只学**（语义命名、基数纪律与空值规则，不引入 OTel Collector 链路）。
- **影响哪些标准与指标**：`S1`、`S3`、`S8`、`M1`、`M4`。
  - 直接落地：`code` 采用低基数 `domain.reason`（如 `network.timeout`、`vendor.rate_limit`）；结算事件仅在 `result === 'failure'`（或约定失败场景）附带 `class` 与 `code`，`result === 'success'` 在类型与白名单校验上物理禁止出现错误字段；`class: 'unknown'` 对应 `_OTHER` 兜底并在 `intake:radar` 中单独报警。
- **自写部分的领域理由（`self-written.json`）**：`telemetry-pipeline` 必须保证全部上报字段在编译期和读盘门口即可被白名单穷举校验；若引入通用 OTel 属性容器，无法在类型和传输门口物理阻断提示词或路径误入。

---

### 2.2 RFC 9457 — Problem Details for HTTP APIs（替代 RFC 7807）

- **核实来源**：
  - IETF 标准全文：`https://www.rfc-editor.org/rfc/rfc9457.html`（HTTP `200`，2026-12-06 实测）
  - IETF 元信息页：`https://www.rfc-editor.org/info/rfc9457`（HTTP `200`，2026-12-06 实测）
- **外部做法**：
  - RFC 9457（2023 年 7 月发布，废止 RFC 7807）为跨系统错误传递定义统一的五元结构及扩展成员：
    - `type`：稳定标识错误类别的标识符（消费者必须以 `type` 作为主识别键，缺省为 `about:blank`）；
    - `title`：不随具体实例改变的简短人话标题；
    - `status`：状态码；
    - `detail`：面向本次具体发生的解释说明；
    - `instance`：指向本次具体发生实例的标识；
    - `Extension Members`：允许按业务领域附加扩展字段。
- **我们怎么用**：**改造**（借用其「稳定类型键 + 短标题 + 具体原因 + 实例上下文 + 领域扩展」五槽位形状，改造为 Electron 主进程/渲染层/Agent 共用的 i18n 问题契约）。
  - 具体映射：`{ class, code }` 承担 `type` 主键（不再使用 HTTP URL）；`titleKey` / `detailKey`（加安全参数）经由 `src/i18n/` 在渲染层翻译成中英文人话标题与原因；扩展成员承载 Nomi 领域动作 `actions`（如「免费重新取回」vs「重试」、绝不在已付费提交后引导重扣）和 `task`；`instance` 对应会话/报告编号（如反馈回执 `NF-MMDD-NNNN`）。
- **影响哪些标准与指标**：`S2`、`S6`、`M2`、`M5`。
  - 确保界面错误卡、遥测事件、一键反馈包、Agent 工具结果四处只认同一个 `code`，消灭「界面一套词、遥测一套码、反馈没有码」。
- **自写部分的领域理由（`self-written.json`）**：Electron IPC（`ipcMain.handle` 与 `contextBridge`）在跨世界抛错时会剥除 `Error` 对象的自定义字段（`self-written.json` IPC 边界记录），且 Nomi 错误卡需绑定中英文 i18n 键与「按镜头花钱/可找回状态」领域动作语义，通用 HTTP `application/problem+json` 解析库无法直接覆盖 Electron 跨进程与付费安全约束。

---

### 2.3 Sentry — 错误指纹分组、离线退避与三层防泄露（含 `sentry-electron`）

- **核实来源**：
  - 官网阻断实录：`https://docs.sentry.io/concepts/data-management/event-grouping/fingerprint-rules/`、`https://docs.sentry.io/platforms/javascript/guides/electron/usage/data-scrubbing/` 在本机测试环境下均返回 `curl: (35) LibreSSL SSL_connect: SSL_ERROR_SYSCALL`（2026-12-06 实测）。
  - 官方 GitHub 文档与源码镜像（均 HTTP `200`，2026-12-06 实测）：
    - 分组指纹规范：`https://github.com/getsentry/sentry-docs/blob/master/docs/concepts/data-management/event-grouping/fingerprint-rules.mdx`（HTTP `200`）
    - 数据防泄露规范：`https://github.com/getsentry/sentry-docs/blob/master/develop-docs/sdk/foundations/data-scrubbing.mdx`（HTTP `200`）
    - Electron SDK 仓库：`https://github.com/getsentry/sentry-electron`（HTTP `200`；`262` stars，MIT 协议，最近推送 `2026-12-04`）
    - JS 核心 SDK 仓库：`https://github.com/getsentry/sentry-javascript`（HTTP `200`；`8,793` stars，MIT 协议，最近推送 `2026-12-05`）
- **外部做法**：
  1. **指纹分组（Fingerprinting）**：默认按堆栈聚合并不可靠（尤其 Electron 跨主进程/渲染进程时容易把同类问题拆碎），因此提供 `error.type` / 规则匹配覆写指纹（如 `error.type:ConnectionError -> connection-error`），用稳定的业务错误类型而非易变的文案或行号做聚合主键。
  2. **三档隐私防线（`data-scrubbing.mdx`）**：明确区分 **Not collecting（根本不读）**、**Parameterization（用占位符替换变量以保低基数可分组）**、**Scrubbing（将敏感值替换为 `[Filtered]` 但保留键名便于排查）**。
  3. **Electron 多进程 + 离线重传**：`@sentry/electron` 同时覆盖主进程 Node、渲染进程 JS 与原生 Minidump，离线传输队列（`offline.ts`）采用失败入队 + 翻倍退避（封顶 1 小时）。
- **我们怎么用**：**只学**（借鉴指纹分组主键、三档防泄露分级与离线退避策略，不接入 Sentry SDK）。
  - Nomi 用闭合 `{ class, code }` 直接充当确定性分组指纹（S1 / S8）；遥测通道只用最高级别的「Not collecting + 白名单 Parameterization（分档桶/枚举）」，日志与一键反馈包使用 `redact.ts` 的「Scrubbing（`<omitted:key>` / `<path>` / `<redacted>`）」；本地队列延续 `intakeQueue.ts` 的有界队列与指数退避（S7）。
- **影响哪些标准与指标**：`S1`、`S4`、`S7`、`S8`、`M1`、`M7`。
- **自写部分的领域理由（`self-written.json`）**：`telemetry-pipeline` 明确记载：第三方遥测 SDK 一旦进进程，「不收提示词、文件名与 Key」就只能靠第三方承诺而无法靠仓库白名单自证；此外 Nomi 一键反馈需绑定创作者当次失败的诊断清单与自建 Worker 编号回执。

---

### 2.4 VS Code — 遥测分级与隐私公开披露

- **核实来源**：
  - 官方文档：`https://code.visualstudio.com/docs/configure/telemetry`（HTTP `200`，2026-12-06 实测）
  - 开源仓库参考：`https://github.com/microsoft/vscode`（HTTP `200`；`195,423` stars，MIT 协议，最近推送 `2026-12-05`）
- **外部做法**：
  1. **三类切分与分级开关**：把客户端数据清晰分为 **Crash Reports**、**Error Telemetry**、**Usage Data** 三类，由设置项控制级别（`all` / `error` / `crash` / `off`），文档对每档传什么、不传什么给出逐格对照表。
  2. **端侧透明可查**：提供 `Developer: Show Telemetry` 输出通道，让用户或开发者本机直接看到实际发出了哪些事件，并明确区分「后台产品遥测」与「用户主动请求的在线服务」。
- **我们怎么用**：**只学**（类型拆分、告知透明与通道隔离，但比 VS Code 更严格地守住默认关闭）。
  - Nomi 坚持默认 `off`（opt-in），并保持 `telemetryOutbox.ts`（受开关与 `TELEMETRY_SCOPE_VERSION` 管、设置页可看待发/已发摘要与一键清空）与 `intakeQueue.ts`（用户显式点击一键反馈发送、附带可展开「查看」的 `manifest` 明细清单）物理分离，不把两者的同意门槛混为一谈。
- **影响哪些标准与指标**：`S4`、`S6`、`M7`。
- **自写部分的领域理由（`self-written.json`）**：Nomi 的本地工作区与对话轨迹承载创作者未公开脚本和私有中转密钥，默认开启遥测或模糊「被动遥测 vs 主动反馈」边界会直接破坏产品信任，必须与 `telemetrySettings.ts` 的范围版本门及 `FeedbackReportCard` 清单强绑定。

---

### 2.5 PostHog — 漏斗完成率、流失点与分维拆解

- **核实来源**：
  - 官网超时实录：`https://posthog.com/docs/product-analytics/funnels` 在本机测试环境下连接超时（`curl: (28) Connection timed out`，2026-12-06 实测）。
  - 官方 GitHub 文档与源码镜像（均 HTTP `200`，2026-12-06 实测）：
    - 漏斗官方手册：`https://github.com/PostHog/posthog.com/blob/master/contents/docs/product-analytics/funnels.mdx`（HTTP `200`；`PostHog/posthog.com` `1,193` stars）
    - 主产品仓库：`https://github.com/PostHog/posthog`（HTTP `200`；`41,382` stars，最近推送 `2026-12-05`）
- **外部做法**：
  1. **双口径转化率**：同时看 **Overall conversion（相对入口步）** 判断端到端完成率，与 **Relative to previous step（相对上一步）** 精确定位摩擦最大的卡点。
  2. **按会话去重与时间窗归因**：用同一会话/主体串起漏斗步骤并定义窗口，避免重复重试把单步转化率刷超 100%。
  3. **多维拆解（Breakdown）**：按操作系统、版本等属性切片对比同一漏斗在不同环境下的掉队差异。
- **我们怎么用**：**只学**（漏斗计算模型与版本/维度拆解方式，不接入 PostHog SDK）。
  - 在 S3 中坚持「只记任务结束结算、不加点击噪声事件」，在 S5 + S8 中由 `scripts/lib/intake-radar/aggregate.mjs` 本地纯函数输出「任务 × 补丁版本」成功率表与「class × code」失败分布排行，并保持 `automated === true` 隔离。
- **影响哪些标准与指标**：`S3`、`S5`、`S8`、`M1`、`M3`。
- **自写部分的领域理由（`self-written.json`）**：`telemetry-pipeline` 不接第三方分析 SDK；且 Nomi 雷达需要本机离线对 R2 数据做确定性汇总（含新 `code` 首次出现预警、旧版 `?` 补丁隔离、创作上轴采纳率与 `tests/ux/` 自动化剔除），纯 Node 脚本最简单且可 100% 离线单测。

---

### 2.6 Google HEART / GSM — 以任务成功为中心的指标推导框架

- **核实来源**：
  - 官方论文页面：`https://research.google/pubs/measuring-the-user-experience-on-a-large-scale-user-centered-metrics-for-web-applications/`（HTTP `200`，2026-12-06 实测；Rodden, Hutchinson & Fu, Google, ACM CHI 2010）
- **外部做法**：
  - 反对仅盯技术流水指标 **PULSE**（访问量、在线率、延迟），提出 **HEART** 五维（Happiness / Engagement / Adoption / Retention / **Task Success**）与 **Goals → Signals → Metrics（GSM）** 自顶向下推导流程：先明确用户要做成什么（Goal），再找行为/反馈信号（Signal），最后才落到可采集指标（Metric）。
- **我们怎么用**：**只学**（指标治理方法论）。
  - `o-loop-standard.md` §4 的 `M1–M8` 正是 GSM 的直接落地：围绕 **Task Success**（17 项主任务结算覆盖 `M3`、失败归因率 `M1`）与 **Happiness / 排障摩擦**（人话零裸码 `M5`、一键反馈 ≤2 次点击且带 `code` `M6`），辅以性能守门（`M8` ≤ 2%）。
- **影响哪些标准与指标**：`S3`、`S8`、`M1–M8`。
- **自写部分的领域理由（`self-written.json`）**：方法论本身无运行时代码；Nomi 的 17 项创作任务表与 0.25 发版卡点门槛属于创作工作台独有发布契约。

---

### 2.7 补充开源实现 #1：Electron 原生 `crashReporter` 与进程终止信号

- **核实来源**：
  - 官方 API 文档：`https://www.electronjs.org/docs/latest/api/crash-reporter`（HTTP `200`，2026-12-06 实测）
  - 开源仓库：`https://github.com/electron/electron`（HTTP `200`；`124,327` stars，MIT 协议，最近推送 `2026-12-05`）
- **外部做法**：
  - `crashReporter` 基于 Crashpad 监听主进程与渲染进程原生崩溃，支持 `uploadToServer: false` 仅写本地 `crashDumps` 而不外传；同时主进程提供 `render-process-gone`（携带标准 `details.reason`，如 `crashed`、`oom`、`killed`、`abnormal-exit`）与窗口 `unresponsive` 生命周期事件。
- **我们怎么用**：**接入 + 改造**（已接入 `render-process-gone` / `unresponsive` 到 `sessionExit.ts`，O-loop 需补齐任务 #17「崩溃与无响应」的标准化 `{ class, code }` 结算上报；**不启用** `crashReporter` 远端 minidump 上传）。
- **影响哪些标准与指标**：`S1`、`S3`、`S4`、`M3`。
- **自写部分的领域理由（`self-written.json`）**：进程崩溃与无响应信号直接接入 Electron 原生事件；但原生 minidump 包含内存快照，可能意外带出用户提示词或解密后的 API Key，违反 S4 与 `M7`，因此必须改造为仅由 `sessionExit.ts` 记下闭合 `LastExit` 枚举、下次启动以闭合同源 `{ class: 'ours', code: 'app.crash_*' }` 结算。

---

### 2.8 补充开源实现 #2：`open-telemetry/opentelemetry-js`（JS 运行时 SDK 与纯语义常量包）

- **核实来源**：
  - 官方仓库：`https://github.com/open-telemetry/opentelemetry-js`（HTTP `200`；`3,550` stars，Apache-2.0 协议，最近推送 `2026-12-03`）
- **外部做法**：
  - 拆分为轻量的标准常量包 `@opentelemetry/semantic-conventions` 与完整的 Traces/Metrics/Logs SDK（`sdk-node`、`sdk-logs`、`BatchLogRecordProcessor`、`OTLPExporter`），支持通过 Context 传播与插件化导出器把结构化日志/事件发往任意 OTel 后端。
- **我们怎么用**：**只学**（不接入运行时 SDK，保留现有极简 `telemetryOutbox.ts` 旁路文件队列；可作为 `error.type` 等命名对照参考）。
- **影响哪些标准与指标**：`S1`、`S4`、`S7`、`M8`。
- **自写部分的领域理由（`self-written.json`）**：`telemetry-pipeline` 仅需覆盖少数核心结算事件与自建 R2 接口，引入 OTel 全套异步 Context 传播与 OTLP 序列化不仅增加打包体积与启动开销（威胁 M8 性能预算），其通用 `Attributes` 字典接口也不如 Nomi 静态 `hasExactKeys` 白名单在结构上防错彻底。

---

### 2.9 补充开源实现 #3：`colinhacks/zod` + `standard-schema/standard-schema`（Schema-First 闭合契约）

- **核实来源**：
  - Zod 官网：`https://zod.dev/`（HTTP `200`，2026-12-06 实测）
  - Zod 仓库：`https://github.com/colinhacks/zod`（HTTP `200`；`44,628` stars，MIT 协议，最近推送 `2026-12-02`）
  - Standard Schema 规范：`https://github.com/standard-schema/standard-schema`（HTTP `200`；`3,679` stars，MIT 协议，最近推送 `2026-12-03`）
- **外部做法**：
  - 通过声明式 Schema（如 `z.strictObject` / `z.discriminatedUnion` / `z.enum`）在**同一个真源**上同时派生 TypeScript 静态类型与运行期边界校验器，确保「类型里不许传的字段，运行期反序列化也物理拒收」。`zod ^3.25.76` 已在仓库 `package.json` 中。
- **我们怎么用**：**接入**（复用仓库已有的 `zod` 或与 `telemetryEvents.ts` 现有的严格闭合枚举 + `hasExactKeys` 保持同构，用于 S1 错误分类单源、S2 问题详情契约与 T1 契约测试/读盘兼容边界）。
- **影响哪些标准与指标**：`S1`、`S2`、`S4`、`M2`、`M4`。
- **自写部分的领域理由（`self-written.json`）**：通用运行期校验无需重复造轮子（直接用已装 `zod` 或现有纯共享叶子校验原语）；而其中的闭合枚举集合（6 个 `class`、17 项任务、Nomi 错误码与动作）属于 Nomi 独有领域模型。

---

## 3. 总账对照表（现成 vs 自建 / 现有代码 vs O-loop 目标态）

| 工具 / 标准 | 它提供 | 我们用了 | 我们另写了 | 我们拆散了 |
|---|---|---|---|---|
| **OpenTelemetry `error.type` 规范** | 低基数 `error.type` 命名规则、成功不写错误属性、`_OTHER` 兜底、废弃高基数 `error.message` | **只学（已有+O-loop）**：`generation.completed` 已用 `errorType` 且成功不写；O-loop 把 S1 `code` 与 S3 全任务成功不带 `{ class, code }`、`unknown` 兜底对齐该规范 | **只写闭合注册表**：`{ class, code }` 枚举（6 个 `class` + Nomi `domain.reason`）与静态键校验，不接 OTel Collector | 按任务拆散在 5 处局部枚举的做法（`errorType` / `faultCategory` / `failureReason` / `failReason` / `reason`）将在 G2/G3 **收拢回**唯一 `{ class, code }` 主人 |
| **RFC 9457 Problem Details** | `type` / `title` / `status` / `detail` / `instance` + 扩展成员的统一问题对象格式 | **改造（O-loop 核心）**：G2/G3 落地 S2 问题载体，用闭合 `{ class, code }` 替代 `type` URI，以 i18n 键生成 `title`/`detail`，扩展 `nextAction` 与 `task` | 跨 Electron IPC 的序列化穿透封装（沿用/重构 `NOMI_ERR::` 与 `IpcResult`）及 i18n 文案映射 | 仓库现有 19 处各自定义错误码与文案入口的碎片结构，在 G1 逐一裁决并收口为单源 |
| **Sentry 分组规则 / 脱敏 / `sentry-electron`** | 规则指纹聚合、三层防泄露（不采集/参数化/脱敏）、Electron 跨进程捕获、离线指数退避队列 | **只学（已有+O-loop）**：`intakeQueue.ts` 复用「入队+翻倍退避封顶 1 小时」；`redact.ts` 吸收「保留字段名占位 `<omitted:key>`」；O-loop 用 `{ class, code }` 作确定性指纹 | 全部出站白名单校验（`telemetryEvents.ts`）、自建 Cloudflare Worker 接收端与 R2 存储，不接入 Sentry SDK | **刻意拆开**两条出站队列：`telemetryOutbox.ts`（被动匿名遥测、受开关与范围版本管）vs `intakeQueue.ts`（用户主动一键反馈，不受开关管），防止开关逻辑长出例外分支 |
| **VS Code Telemetry 分级与披露** | Crash / Error / Usage 三分法、`all/error/crash/off` 分档、本地事件透视与在线服务分离说明 | **只学（已有+O-loop）**：沿用并强化「默认 `off`」「范围版本 `TELEMETRY_SCOPE_VERSION`」「设置页可见待发/已发与清空」「反馈前可点开 `manifest` 查看明细」 | Nomi 自己的中英文同意卡文案、`telemetryClaims.test.ts` 文案对账测试与隐私承诺自检 | **明确拆开**「产品匿名遥测」与「创作者主动点发送的一键反馈」，两者用不同端点路径（`/v1/events` vs `/v1/feedback`）与不同清单契约 |
| **PostHog Funnels** | Overall / Relative 双口径转化、时间窗、按会话去重、多维 Breakdown | **只学（已有+O-loop）**：`aggregate.mjs` 已做按 `sessionId` 去重的新手漏斗与版本健康；O-loop 在 S8 新增全任务「任务 × 版本」成功率表与「class × code」排行 | 纯 Node 离线脚本 `scripts/intake-radar.mjs`、`automated: true` 过滤及新 `code` 首次出现预警 | 把「确定性抓包与计数（`aggregate.mjs` / `render.mjs`）」与「异常研判与分诊（skill / 人工）」物理拆开，脚本不做猜测性结论 |
| **Google HEART / GSM** | User-centered 五维框架与 Goals → Signals → Metrics 推导法 | **只学（O-loop 设计）**：直接形成 `o-loop-standard.md` §4 的 `M1–M8` 指标与发版卡点门槛，聚焦 Task Success 与排障摩擦 | 17 项创作主任务清单、诱发失败走查 `T2` 与发版门岗指标 | 把技术健康（`mainStall` / `lastExit`）与创作任务成功（生成、导出、上轴、Agent 一次做对）分离计量、统一汇入同一份雷达报告 |
| **Electron `crashReporter` & 进程信号** | 原生 Crashpad minidump + `render-process-gone` / `unresponsive` 事件 | **接入+改造（已有+O-loop）**：`sessionExit.ts` 已接入 `render-process-gone` 与 `unresponsive` 并归一为 `LAST_EXIT_VALUES`；O-loop 将其纳入任务 #17 的 `{ class: 'ours', code }` 结算 | 退出标记落盘（下次启动读回）与纯枚举映射，**禁用**原生 minidump 自动外传 | 将「崩溃诊断文件留本机（仅诊断导出/人工核查）」与「匿名结构化崩溃计数上报」彻底拆开，守住 S4 零内容泄露底线 |
| **`opentelemetry-js`** | `@opentelemetry/semantic-conventions` 常量与全套 OTel JS 运行时 SDK | **仅作语义参考（未接运行时 SDK）**：不接 `@opentelemetry/sdk-*`，避免运行时体积与任意属性字典逃逸风险 | 极简零外部传输依赖的 `telemetryOutbox.ts` 与 `intakeClient.ts` | 将「标准字段语义（对齐 OTel）」与「运行时传输管线（自建闭环）」解耦 |
| **`zod` & Standard Schema** | 单源 Schema 推导 TS 类型 + 严格运行时校验（`.strict()` / `discriminatedUnion`） | **接入（仓库已装 `zod ^3.25.76`）**：已在主配置与契约验证中使用；O-loop 可在 `{ class, code }`、问题对象与 `T1` 契约校验中复用其严格模式或同构纯叶子守卫 | 跨 `electron/shared` 零重依赖叶子结构与 `telemetryEvents.ts` 兼容老队列的按条过滤（单条坏数据不拖垮整包） | 将「Schema 形状验证」与「旧版本队列兼容降级（T5：兼容 `x.y.?` 与旧事件丢弃而不崩）」分清边界 |

---

## 4. 对 G1 / G2 方案设计的直接建议（基于外部调研）

1. **S1 的 `code` 命名与唯一归口（G1/G2 重点）**：
   - 借鉴 OpenTelemetry `error.type` 与 Sentry Fingerprinting：所有跨边界 `{ class, code }` 必须由单一注册表导出（`class ∈ { ours, vendor, account, network, content, user, unknown }`，`code` 为低基数 `domain.reason`）；G1 盘点 19 处注册表时，凡跨入 UI 报错/遥测/反馈的，必须在 G3 同 PR 收编或删除，只允许纯底层协议内部状态（不越过模块边界展示或上报）作为局部枚举保留。
2. **S2 的 Electron IPC 穿透策略**：
   - 结合 RFC 9457 与 `self-written.json` 记录的 Electron IPC 限制（`#24427` / `#25596`），G2 应明确「结构化返回通道优先返回携带 `{ class, code, titleKey, detailParams, actions }` 的 Problem 对象，通用 `invoke` reject 通道通过唯一的 `NOMI_ERR::` / `IpcInvokeFailure` 编码还原出同一个 `{ class, code }`」，确保渲染层 UI 卡、遥测、一键反馈三处读取同一份决定。
3. **S3 / S8 的统一结算事件与雷达双表**：
   - 借鉴 PostHog Funnels 与 OTel `error.type`：与其给剩余 10 个主任务各自发明一套不同字段名的事件（重蹈 `failureReason` vs `faultCategory` vs `errorType` 的分裂），不如在 G2 评估用**统一任务结算事件**（或强同构的 `task.completed` 契约：`{ task, result, durationBucket, class?, code? }`）与原有 9 个事件的关系——成功/取消物理不带 `class`/`code`，让 `intake:radar` 用同一段分组逻辑直接吐出 S8 要求的「任务 × 版本」成功率表与「class × code」排行表。
4. **S4 / T5 的边界守卫**：
   - 借鉴 Sentry Data Scrubbing 的「Not collecting > Parameterization > Scrubbing」优先级：遥测结算事件严禁进入 `redact.ts` 事后救火区，必须在 Schema 入口用闭合枚举物理拦死；仅在「用户主动一键反馈」的日志尾巴与可选轨迹里依赖 `redact.ts` 做第二道网兜底。同时 `isTelemetryEnvelope` 和 `aggregate.mjs` 对升级前旧队列记录做静默兼容/隔离（`x.y.?`），满足 T5。

---

## 5. 外部链接实时核实清单（2026-12-06）

| # | 引用对象 | 核实 URL | 实测 HTTP 状态 | 备注（2026-12-06） |
|---|---|---|---|---|
| 1a | OpenTelemetry `error.type` 规范 | `https://opentelemetry.io/docs/specs/semconv/attributes-registry/error/` | `200` | 官方文档直链 |
| 1b | OpenTelemetry 语义规范源码 | `https://github.com/open-telemetry/semantic-conventions/blob/main/docs/registry/attributes/error.md` | `200` | 官方 GitHub 真源 |
| 2a | RFC 9457 全文 | `https://www.rfc-editor.org/rfc/rfc9457.html` | `200` | IETF 官方标准 |
| 2b | RFC 9457 信息页 | `https://www.rfc-editor.org/info/rfc9457` | `200` | IETF 官方元信息 |
| 3a | Sentry 官方站（异常记录） | `https://docs.sentry.io/concepts/data-management/event-grouping/fingerprint-rules/` | `000 (SSL_ERROR_SYSCALL)` | 本机 TLS 握手失败，已切换至官方 GitHub 文档镜像 |
| 3b | Sentry 指纹规则文档（官方镜像） | `https://github.com/getsentry/sentry-docs/blob/master/docs/concepts/data-management/event-grouping/fingerprint-rules.mdx` | `200` | `getsentry/sentry-docs` 官方仓库 |
| 3c | Sentry 数据脱敏规范（官方镜像） | `https://github.com/getsentry/sentry-docs/blob/master/develop-docs/sdk/foundations/data-scrubbing.mdx` | `200` | `getsentry/sentry-docs` 官方仓库 |
| 3d | Sentry Electron SDK | `https://github.com/getsentry/sentry-electron` | `200` | `262` stars，MIT，最后推送 `2026-12-04` |
| 3e | Sentry JavaScript SDK | `https://github.com/getsentry/sentry-javascript` | `200` | `8,793` stars，MIT，最后推送 `2026-12-05` |
| 4a | VS Code 遥测文档 | `https://code.visualstudio.com/docs/configure/telemetry` | `200` | 官方文档直链 |
| 4b | VS Code 开源仓库 | `https://github.com/microsoft/vscode` | `200` | `195,423` stars，MIT，最后推送 `2026-12-05` |
| 5a | PostHog 官网漏斗文档（异常记录） | `https://posthog.com/docs/product-analytics/funnels` | `000 (Timeout 15s)` | 本机连接超时，已切换至官方 GitHub 文档镜像 |
| 5b | PostHog 漏斗文档（官方镜像） | `https://github.com/PostHog/posthog.com/blob/master/contents/docs/product-analytics/funnels.mdx` | `200` | `PostHog/posthog.com` 官方仓库（`1,193` stars） |
| 5c | PostHog 主仓库 | `https://github.com/PostHog/posthog` | `200` | `41,382` stars，最后推送 `2026-12-05` |
| 6 | Google HEART / GSM 论文 | `https://research.google/pubs/measuring-the-user-experience-on-a-large-scale-user-centered-metrics-for-web-applications/` | `200` | Google Research 官方发布页 |
| 7a | Electron `crashReporter` 文档 | `https://www.electronjs.org/docs/latest/api/crash-reporter` | `200` | Electron 官方文档 |
| 7b | Electron 主仓库 | `https://github.com/electron/electron` | `200` | `124,327` stars，MIT，最后推送 `2026-12-05` |
| 8 | OpenTelemetry JS SDK | `https://github.com/open-telemetry/opentelemetry-js` | `200` | `3,550` stars，Apache-2.0，最后推送 `2026-12-03` |
| 9a | Zod 官网 | `https://zod.dev/` | `200` | 官方文档 |
| 9b | Zod 仓库 | `https://github.com/colinhacks/zod` | `200` | `44,628` stars，MIT，最后推送 `2026-12-02` |
| 9c | Standard Schema 规范 | `https://github.com/standard-schema/standard-schema` | `200` | `3,679` stars，MIT，最后推送 `2026-12-03` |
