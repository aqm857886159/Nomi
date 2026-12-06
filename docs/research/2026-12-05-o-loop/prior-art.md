# 【伙伴 · O-loop · G0】可观测闭环外部调研（错误分类、RFC 9457、指纹聚合、地区合规与告知基准）

- **日期**：`2026-12-06`
- **阶段**：O-loop · G0（严格只读外部先验调研，对应正本 `docs/plan/2026-12-05-o-loop-observability-standard.md` `S1–S10`、`M1–M11`、`T1–T8`）
- **结论先行**：
  1. **不引入任何第三方遥测 / 分析 / 错误聚合运行时 SDK**（Sentry / PostHog / OTel Collector SDK），守住 `docs/engineering/self-written.json` 中 `telemetry-pipeline` 的领域底线（数据仅去自建 Cloudflare Worker → R2、全闭合白名单可单测自证）。
  2. **接入 / 复用现成标准与原语**：延续 Electron 原生退出信号（`render-process-gone` / `unresponsive`）与仓库已安装的 `zod`，并将 **RFC 9457 Problem Details 的五字段模型**（`type`、`title`、`status`、`detail`、`instance`）改造为跨 Electron IPC + 中英文 i18n + 恢复动作的唯一错误契约。
  3. **只学语义与分析口径**：对齐 OpenTelemetry `error.type` 的低基数 + 成功不写 + `_OTHER` 兜底规则、Sentry 的确定性指纹与三层防泄露（不采集 > 参数化 > 脱敏）、VS Code 的遥测分层与公开披露、Go Telemetry 的非阻塞询问与 `telemetry-wins` 正面回馈、PostHog 的漏斗口径与分维拆解、Google HEART/GSM 的以任务成功为中心的方法论。

---

## 1. 外部依据逐条核实（全部外链已于 `2026-12-06` 实测访问验证）

### 1.1 OpenTelemetry Semantic Conventions — `error.type`
- **核实来源**：[`error.type` 规范](https://opentelemetry.io/docs/specs/semconv/attributes-registry/error/)（`200 GET`）、[GitHub 规范源码](https://github.com/open-telemetry/semantic-conventions/blob/main/docs/registry/attributes/error.md)（`200 GET`）。
- **外部做法**：① 低基数与可预测（有限闭合枚举）；② **成功不写**（`If the operation has completed successfully, instrumentations SHOULD NOT set error.type.`）；③ **`_OTHER` 兜底**；④ 废弃高基数 `error.message`。
- **我们怎么用**：**接入做法（不引 OTel 运行包，已在 O-loop Slice 1/5 接入）**。`S1`/`S3` 收口为低基数 `{ class, code }`，`task.settled` 成功态在类型与运行时白名单上物理禁止带 `class`/`code`，`unknown` 作 `_OTHER` 兜底并在 `intake:radar` 单列报警。
- **自写领域理由（`self-written.json`）**：`telemetry-pipeline` 必须保证全部出站字段在编译期和读盘门口即可被白名单穷举校验，通用属性字典无法物理阻断提示词/路径误入。

### 1.2 RFC 9457 — Problem Details for HTTP APIs
- **核实来源**：[RFC 9457 全文](https://www.rfc-editor.org/rfc/rfc9457.html)（`200 GET`）、[RFC 9457 元信息](https://www.rfc-editor.org/info/rfc9457)（`200 GET`）。
- **外部做法**：定义统一的 **5 个标准成员**：`type`（主识别键）、`title`（稳定短标题）、`status`（状态码）、`detail`（本次具体说明）、`instance`（本次实例标识），另支持领域 `Extension Members`。
- **我们怎么用**：**改造**。映射为唯一错误载体 `NomiProblemDetails` 的 **5 个核心字段**（`code` 对应 `type`、`class` 对应归因分类、`titleKey` 对应 `title`、`reasonKey` 对应 `detail`、`hintAction` 对应扩展恢复指引，外加实例回执 `NF-MMDD-NNNN`）。
- **影响标准**：`S2`、`S6`、`M2`、`M5`。消除界面、遥测、反馈、Agent 工具结果四处各说各话。

### 1.3 Sentry — 指纹分组、离线退避与三层防泄露
- **核实来源**：官网 `docs.sentry.io` 本机实测 TLS 握手异常（`SSL_ERROR_SYSCALL`），已核实官方 GitHub 文档仓库：[指纹规则](https://github.com/getsentry/sentry-docs/blob/master/docs/concepts/data-management/event-grouping/fingerprint-rules.mdx)（`200 GET`）、[数据脱敏](https://github.com/getsentry/sentry-docs/blob/master/develop-docs/sdk/foundations/data-scrubbing.mdx)（`200 GET`）、[sentry-electron](https://github.com/getsentry/sentry-electron)（`200 GET`）。
- **外部做法**：① 按稳定 `error.type`/业务规则覆写分组指纹；② 三层防线：**Not collecting（不采集） > Parameterization（参数化） > Scrubbing（脱敏）**；③ 离线失败队列指数退避。
- **我们怎么用**：**接入做法（不引 Sentry SDK，已在 O-loop Slice 2/5 接入）**。遥测走 Not collecting + 闭合白名单 Parameterization；S9 对话正文/日志/反馈包走唯一本机 `redactKernel` Scrubbing；继续使用 `telemetryOutbox` / `intakeQueue`。

### 1.4 VS Code — 遥测分级与本机自查
- **核实来源**：[Configure Telemetry](https://code.visualstudio.com/docs/configure/telemetry)（`200 GET`）、[microsoft/vscode](https://github.com/microsoft/vscode)（`200 GET`）。
- **外部做法**：清晰划分 `all` / `error` / `crash` / `off` 四档，文档说明剥离本机路径，提供 `Developer: Show Telemetry` 本机输出频道，区分后台遥测与在线主动服务。
- **我们怎么用**：**接入做法（已在 O-loop Slice 2/4 接入）**。拆开「基础产品遥测」与「脱敏 Agent 对话内容」两个独立开关（`S9.1`），设置页可见待发/已发清单与一键删除（`S4`/`S10`），与主动一键反馈（`intakeQueue`）物理分流。

### 1.5 Go Telemetry (`gopls`) — 非阻塞询问与 `telemetry-wins` 回馈闭环
- **核实来源**：[Go Telemetry 博客](https://go.dev/blog/gotelemetry)（`200 GET`）、[Go Telemetry 文档](https://go.dev/doc/telemetry)（`200 GET`）、[telemetry.go.dev](https://telemetry.go.dev/)（`200 GET`）。
- **外部做法**：本机先聚合计数器；博客分别记录了两处不同口径的参与数据——**v0.14 仅靠发布说明与社区讨论时，约 100 名用户开启上传**（累计开启人数）；**在 VS Code 对 5% Go 扩展用户弹出 IDE 询问后，每周参与样本达约 1,800 名用户**（周参与样本数）。同时维护 `gopls/telemetry-wins` 标签把靠遥测修好的真实 bug 公开回馈用户。
- **我们怎么用**：**接入想法（不引 Go 包）**。`gopls/telemetry-wins` 的做法将作为 `S4` 不挡操作告知与 `S10` `UpdatedCard`「靠数据修好的问题」独立专节在 O-loop **Slice 4 落地**（本次即接入方案，非搁置候选）。

### 1.6 PostHog Funnels & Google HEART / GSM
- **核实来源**：`posthog.com` 本机实测连接超时，已核实官方 GitHub 文档 [funnels.mdx](https://github.com/PostHog/posthog.com/blob/master/contents/docs/product-analytics/funnels.mdx)（`200 GET`）与 [Google HEART/GSM 论文](https://research.google/pubs/measuring-the-user-experience-on-a-large-scale-user-centered-metrics-for-web-applications/)（`200 GET`）。
- **外部做法**：GSM「Goal → Signal → Metric」以 Task Success 为中心；PostHog `funnels.mdx` 说明漏斗可按版本/属性分维拆解（其默认转换口径按独立用户统计，并支持同一用户在重复转化时多次计入）。
- **我们怎么用**：**接入拆解做法（不引 PostHog 运行包，已在 O-loop Slice 2/5 接入）**。`S3` 只记任务结束结算不记点击噪声，`S8` 由 `intake:radar` 输出「任务 × 补丁版本」与「class × code」两张表；**按单次启动/会话去重是 Nomi 自身结合本地无跨启动 ID 约束定出的统计口径**，不归因于 PostHog。

### 1.7 补充开源实现：Electron 进程信号、`zod`、`Cloudflare R2 Object Lifecycles`、`Anthropic` / 同行隐私披露
- **Electron `crashReporter` / 进程信号**（[文档](https://www.electronjs.org/docs/latest/api/crash-reporter) `200 GET`）：**接入 + 改造**——复用 `render-process-gone` / `unresponsive` 到 `sessionExit.ts`；禁用 minidump 自动外传（防内存残余密钥/提示词泄露）。
- **`zod`**（[zod.dev](https://zod.dev/) `200 GET`）：已装 `zod ^3.25.76`，同构于纯叶子白名单校验。
- **Cloudflare R2 Object Lifecycles**（[官方文档](https://developers.cloudflare.com/r2/buckets/object-lifecycles/) `200 GET`）：对 S9 轨迹正文独立前缀 `trajectories/<YYYY-MM-DD>/<uuid>.json` 配置 **30 天自动删除**，覆盖每周 `intake:radar` 聚类与发版后 1–2 个补丁周期（14–21 天）复核闭环。
- **Anthropic Consumer Privacy**（[How long do you store my data?](https://privacy.claude.com/en/articles/10023548-how-long-do-you-store-my-data) `200 GET`、[Is my data used for model training?](https://privacy.claude.com/en/articles/10023580-is-my-data-used-for-model-training) `200 GET`、[Privacy Policy](https://www.anthropic.com/legal/privacy) `200 GET`）：明确区分删除后 30 天清除期（§4）、开启改进保留最长 5 年、关闭不再用于未来训练、一般保留按 Privacy Policy §6；对比明确 Nomi **不做云端历史漫游、不做任何模型训练**，因此 S10 写死「五条绝不做」并以 `T8` 逐句自动对账。
- **Raycast / Homebrew / Obsidian 告知写法**（`raycast.com/privacy`、`manual.raycast.com/ai`、`docs.brew.sh/Analytics`、`obsidian.md/privacy`，均 `200 GET`）：负向清单大白话直接建立「收什么 / 不收什么 / 不做什么」边界。

---

## 2. 地区合规原文核查（`2026-12-06` 实测）

| 区域 | 核实来源与实测状态 | R5 档位 | 核实口径与 G2 落地规则 |
|---|---|---|---|
| **欧盟 EEA + 英国 + 瑞士** | [`ePrivacy 2002/58/EC Art.5(3)`](https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX%3A02002L0058-20091219)（`200 GET`）、[`EDPB 2/2023 v2.0`](https://www.edpb.europa.eu/system/files/documents/2024-10/edpb_guidelines_202302_technical_scope_art_53_eprivacydirective_v2_en_0.pdf)（`200 GET`）、[`GDPR Art.6`](https://gdpr-info.eu/art-6-gdpr/)（`200 GET`）& [`GDPR Art.7`](https://gdpr-info.eu/art-7-gdpr/)、[`ICO PECR 例外指引`](https://ico.org.uk/for-organisations/direct-marketing-and-privacy-and-electronic-communications/guidance-on-the-use-of-storage-and-access-technologies/what-are-the-exceptions/)（`200 GET`）、[`CNIL 指引`](https://www.cnil.fr/en/cookies-and-other-tracking-devices-cnil-publishes-new-guidelines)（`200 GET`） | `[3-官方规则]` + `[4-产品收严]` | EEA 一般要求非严格必需终端存取须**事前明确同意（Opt-in）**；**英国 ICO 指引列有附条件的统计用途例外**，但 `S9` 对话正文明显不属纯统计豁免，且产品层面为统一保守边界，`S4` 与 `S9` 在 EEA + UK + CH 统一实行**默认关闭 + 首次不挡操作询问（产品收严，非声称英国无任何例外）**。 |
| **韩国** | [`pipc.go.kr 条文页`](https://pipc.go.kr/eng/user/ltn/new/privacyActList.do)（**`404 GET`**） | `[3-官方规则（未核实原文页）]` | 未能直接核实原文页，照 `#1804`「查不清就默认关 + 询问」归入 **Fail-Closed Opt-in**。 |
| **中国大陆** | [`PIPL 全文`](http://www.npc.gov.cn/npc/c2/c30834/202108/t20210820_313088.html)（`200 GET`）、[`2024 跨境流动规定`](https://www.cac.gov.cn/2024-03/22/c_1712776611775634.htm)（`200 GET`） | `[3-官方规则]`（结构去标识化免同意属 `[5-观点推演]`） | ① `S9` 对话正文可能夹带敏感个人信息（PIPL 第 28 条），2024 规定第 5 条(四)「不满 10 万人豁免」不含敏感信息，且依 PIPL 第 29/38/39 条及 2024 规定第 10 条不可免除告知与单独同意；② **G2 先按选项 A 设计**（结构遥测默认开+首次告知；`S9` 对话正文单独问且默认不勾），同时保留选项 D 作开关值待用户定。 |
| **美国** | [`oag.ca.gov/privacy/ccpa`](https://oag.ca.gov/privacy/ccpa)（`200 GET`） | `[5-观点推演]` | 页内 FAQ A–I 无 `telemetry`/`diagnostic`/`crash` 明文豁免，仅载明 Notice at Collection、Opt-out of Sale/Sharing、Right to Limit、16 岁以下出售 Opt-in。当前 G2 定为：**结构数据与对话正文均「告知 + 一键关」**。 |
| **不明地区 / 离线识别异常** | 纯离线 `Intl.DateTimeFormat` + `app.getLocale()`（零 GeoIP 请求） | `[3-官方规则（项目正本）]` | 照 `#1804` 归入 **Fail-Closed 默认关 + 询问**。 |
