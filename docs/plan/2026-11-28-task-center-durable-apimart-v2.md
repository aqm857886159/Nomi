# 任务中心持久化与 APIMart 原生全字段直连重构（v2）— 设计卡

> 📋 方案待拍板 · 状态由 docs-autosync 自动登记，作者请按实修改

> 档位：**严档**（触及花钱估价与实扣收据、异步任务长跑续查、任务中心界面行信息、节点持久化记录与目录查询契约）
> 根因合同：`docs/fixes/2026-11-28-task-center-durable-apimart-v2.root-cause.json`

### 功能分类

- [x] 新界面 / 改交互
- [x] 花钱
- [x] 长跑 / 可打断
- [x] 大数据量 / 画布 / 长列表
- [x] 数据格式
- [x] 新增功能 / 性能

---

### ★0 先查别人

| 出处 | 它怎么做 | 对哪个决定的影响 |
|---|---|---|
| APIMart 官方任务查询手册（https://docs.apimart.ai/en/api-reference/tasks/get-task-status · `electron/catalog/apimartVendor.ts:132`） | 查询请求只认两字母语言码 `zh` 或 `en`（不认区域码 `zh-CN`/`en-US`）；`data` 原生返回 `progress`（`0..100`）、`cost`（USD）、`credits_cost`（实扣积分，失败自动退回为 `0`）、`actual_time`、`estimated_time` 及 `result.{images,videos}[0].expires_at`（Unix 秒） | 决定查询模板统一注入两字母 `{{uiLanguage}}`（`zh`/`en`），不再本地猜测进度或仅用 `createdAt + ttlHours` 估算样片过期时间；`remoteExpiresAt` 统一归一为毫秒时间戳并优先驱动样片有效期判定 |
| APIMart 官方请求账单与折后价接口（https://docs.apimart.ai/en/api-reference/logs/get-request-logs · https://docs.apimart.ai/en/api-reference/pricing/get-model-pricing · `electron/ai/onboarding/vendorPricePreview.ts:1`） | `/v1/logs/requests/{task_id}` 在 Bearer 鉴权下（0 余额可查）返回 `data[]` 结算明细（`type: "consume" \| "error"`、`cost_credits`、`cost_usd`，失败退款后为 `0`）；`/v1/pricing/model`（Bearer 鉴权，60 rpm 上限，0 余额可查）返回账户折后单价与总价（`total_usd`、`estimated`、`price_source`） | 决定终态缺 `credits_cost` 时仅对官方 APIMart 按需轻量补查一次 `/v1/logs/requests/{task_id}`（404 静默忽略）；发单前估价在官方域已配有效 Bearer Key 时优先查 `/v1/pricing/model` 并按 `keyFingerprint + origin + model + spec` 做 5 分钟单飞缓存，失败或未配 Key 平滑回退公开价 |
| 桌面渲染队列合流模型与仓内运行记录正本（`docs/plan/2026-11-07-shot-result-ownership.md` · `src/workbench/taskCenter/taskCenterEntries.ts:1`） | 桌面创作工具的任务面板把「未发网的内存排队」与「已发网并落盘的项目运行账本」合流投影；重开软件或切回项目时，未完结远端作业在后台静默续查收尾，无需用户逐个翻画布点「重新拉取」 | 决定废除 `taskCenterEntries.ts`「只认纯内存 `generationQueueStore.entries`」的旧假设：未提交 `queued` 与连续失败刹车仍归内存队列，已发网的进行中 / 待找回 / 已完成 / 已失败统一与持久化 `node.runs[]` 合流去重，并在打开项目时自动后台续查可查询的未完结任务 |

- 出口：`src/workbench/generationCanvas/runner/recoverTaskActions.ts:52`（`recoverNodeResult` 查询通道） · 重开项目后对已有远端 `taskId` 的可找回任务自动走无状态只读续查（不重新提交、不铸令牌、不重传参考图），网络瞬断仍退回「等你处理」保留手动「重新拉取」按钮 · 确认了自动续查与手动找回共用同一条幂等安全出口、绝不二次扣费

---

### ★1 这是什么、给谁、成了怎么量

- **场景与痛点**：创作者在画布批量生成图片 / 视频后关闭软件或切去别的项目再回来，右上角「任务」面板因只读内存 `generationQueueStore.entries` 而瞬间清空（「失忆」），想看刚才扣了多少积分、哪条失败退回了、或者把在途结果拉回来，只能自己满画布翻节点；同时 APIMart 上游早已原生返回真实 `progress`、`credits_cost`、`expires_at` 与会员折后价，客户端却丢弃了这些字段。
- **目标结果**：
  1. 轮询与终态结算原生接通上游标准字段（`progressPercent`、`settledCredits`、`settledUsd`、`actualDurationSec`、`estimatedDurationSec`、`remoteExpiresAt`），APIMart 查询固定带两字母 `language=zh|en`，终态缺账单时轻量补查一次 `/v1/logs/requests/{task_id}`。
  2. 发单前约价在官方 APIMart 已配有效 Key 时优先返回账户折后真价（带内存单飞缓存防撞 60 rpm），无 Key / 瞬断平滑回退公开标价，改过地址或中转站严守凭据隔离绝不发 Key。
  3. 任务中心合流内存排队与持久化 `node.runs[]`，关窗重开 / 切项目历史不丢；打开项目自动后台续查有远端 `taskId` 的 `recoverable` 任务；任务行干净展示真实进度百分比、实扣积分（含失败 `0 积分 · 已退回`）与样片剩余有效期。
- **量化判据与量具**：
  - 关窗重开或切项目后已落盘运行记录在任务中心保留率 = `100%`（量具：`src/workbench/taskCenter/taskCenterEntries.test.ts` 与 `tests/ux/ui.mjs` 实窗重开验证）。
  - 自动续查期间新增付费提交请求数 = `0`、参考图重传次数 = `0`（量具：`electron/tasks/pollDoesNotReuploadReferences.test.ts`、`src/workbench/generationCanvas/runner/recoverTaskActions.projectIdentity.test.ts`）。
  - 折后约价同参数重复查询出网次数（5 分钟窗口内）= `1`（远低于 60 rpm 上限；量具：`electron/ai/onboarding/vendorPricePreview.test.ts`）。
  - 任务中心列表展开与排队结算真实窗口交互响应耗时中位数与 p95 `≤ 100ms`、长任务数 `= 0`（量具：`tests/perf/scenarios/workbench-list-queue-settle.json`），且顶部常驻 `TaskCenterButton` 计数经 `summarizeTaskCenterGeneration` 保持零对象分配（量具：`src/workbench/taskCenter/taskCenterOldUser.upgrade.test.ts`）。

### ★1b 改动自洽

- **与既有拍板核对**：
  - 核对 `2026-08-02-task-center-queue.md`：原方案把「不另立第二份历史真相源」误写成了「任务中心只读内存 `entries`」，导致 `node.runs[]` 虽已持久化但任务中心失忆；本次直接从唯一持久化正本 `node.runs[]` 合流派生任务行，不新建第二套磁盘表，完全契合「历史正本唯一」初衷。
  - 核对 `2026-11-07-shot-result-ownership.md`：运行记录按 `run.id` 收账、节点显示由 `runs[]` 投影；任务中心与之同源，不再出现节点有记录而任务面板空白的分裂。
  - 核对「界面不谈钱」门岗（`scripts/check-i18n-no-cost-claims.mjs`）：仅展示上游已结算回执的客观积分事实（`{{amount}} 积分` 与上游确认退回的 `0 积分 · 已退回`），无回执时不编造 `0`，新词条精确登记进 `COST_LABEL_EXACT`。
  - 核对样片模式（`2026-11-26-sample-mode`）：样片过期判断统一经 `sampleExpiry` 优先消费真实 `remoteExpiresAt`，无该字段的老记录平滑回退 `createdAt + ttlHours`。

### ★1c 老用户怎么过

- **存盘旧项目升级**：老项目 `project.json` 中的 `node.runs[]` 与 `node.result` 没有 `settledCredits`、`remoteExpiresAt` 等新增可选字段；加载后任务中心照常把旧 `runs[]` 投影为已完成 / 已失败历史行（缺积分回执则不印积分小标，绝不印假 `0`；样片无 `remoteExpiresAt` 时按 `createdAt + ttlHours` 计算剩余有效期）。
- **内置目录映射升级**：老用户本机 `model-catalog.json` 中的内置 APIMart 映射经 `seedBuiltins.ts` 的 `reconcileMappings` 自动补齐 `query.language = "{{uiLanguage}}"` 与扩展 `response_mapping` 字段；即使升级前已封存的在途 `PaidSubmissionReceipt` 仍持旧 `response_mapping`，`readTaskResponse` 的标准字段兜底读法照样能读出 `progress`、`credits_cost` 与 `expires_at`。

---

### ★2 概念归属与门表

| 概念 | 唯一主人（Owner） | 消费方 | 本次变化 |
|---|---|---|---|
| 异步任务响应与原生遥测字段读取 | `electron/tasks/taskResultReading.ts#readTaskResponse` | `electron/runtime.ts`、`electron/tasks/taskResultQuery.ts`、`electron/capabilityCore/apimartGenerationOutputs.ts` | 在唯一读点统一提取 `progressPercent`、`settledCredits`、`settledUsd`、`actualDurationSec`、`estimatedDurationSec`、`remoteExpiresAt`（秒转毫秒） |
| 供应商实扣成本与 APIMart 账单补查 | `electron/vendor/cost.ts#extractProviderCostActual` / `readApimartRequestLogSettlement` | `electron/runtime.ts`、`electron/tasks/taskResultQuery.ts` | 支持 `0` 积分退款事实提取，并在官方 APIMart 终态缺 `credits_cost` 时单次补查 `/v1/logs/requests/{task_id}` |
| 发单前供应商约价（公开价 + 账户折后价） | `electron/ai/onboarding/vendorPricePreview.ts#readPublicPriceListing` | `electron/ai/onboarding/onboardingIpc.ts` | 官方 APIMart 已配有效 Bearer Key 时优先查 `/v1/pricing/model`（单飞缓存），失败平滑回退公开价 |
| 样片事实与过期时间计算 | `src/workbench/generationCanvas/model/sampleFacts.ts#sampleFactsOf` / `sampleExpiry` | `NodeSampleRow.tsx`、`taskCenterEntries.ts` | `SampleFacts` 携带 `remoteExpiresAt`，`sampleExpiry` 优先读真实 `remoteExpiresAt` |
| 生成任务中心合流投影 | `src/workbench/taskCenter/taskCenterEntries.ts#buildTaskCenterView` | `TaskCenterButton.tsx`、`TaskCenterPanel.tsx`、`processFeedbackLabKit.tsx` | 按 `projectId` 隔离内存批次，将未提交队列与持久化 `node.runs[]` 合流去重，投出实扣积分与样片有效期 |
| 项目打开后的可找回任务自动续查 | `src/workbench/generationCanvas/runner/recoverTaskActions.ts#recoverNodeResult` / `resumeRecoverableProjectTasks` | `ProductionCanvasLandingHost.tsx`、`TaskCenterPanel.tsx`、`NodeErrorReport.tsx`、`StoryboardPlanEditor.tsx` | `recoverNodeResult` 内置按运行身份的单飞去重锁；项目打开同步完 `canvasOpenRuns` 后对具备有效远端 `taskId` 的 `recoverable` 节点自动后台续查 |

---

### ★3 演进与防错（Poka-Yoke）

- **选路对比**：
  - 路线 A（拒绝）：给 `generationQueueStore` 加 `localStorage` / 独立 JSON 持久化——制造与 `project.json` `node.runs[]` 平行的第二份历史账本，必出跨项目漂移与撤销不同步。
  - 路线 B（采用，P1 加新删旧）：保持 `generationQueueStore` 只管当前会话的波次排队与连续失败刹车，删除 `taskCenterEntries.ts` 只遍历 `entries` 的单源限制，改为「当前项目的内存排队条目 + 画布节点持久化 `node.runs[]`」按 `run.id` / 时间窗口确定性合流去重。
- **结构防错（`impossible-by-construction` / `shared-core`）**：
  - `uiLanguage` 由 `desktopLocale.ts#getDesktopTwoLetterLanguage` 封闭返回 `'zh' | 'en'`，从源头杜绝向 APIMart 发送 `'zh-CN'`/`'en-US'`。
  - `/v1/pricing/model` 与 `/v1/logs/requests/{id}` 均强制通过官方 origin 白名单 + `authorizeSubmitDestination({ carriesCredential: true })`，结构上不可能把用户 Key 发往第三方中转站或篡改地址。
  - 自动续查直接调用带内存单飞锁的 `recoverNodeResult`（纯 GET 查询通道，无 `submitCanvasShotRun` / `runWorkbenchTaskByVendor` 引用），且显式跳过 `submission-unknown`（`needs_reconcile`）与 `isNodeSubmitInFlight` 节点，结构上不可能触发重复扣费。

---

### ★4 全态与界面契约

- **任务中心面板（右上浮卡 `380px`，不新开侧栏、不加配置开关）**：
  1. **进行中（`running`）**：有真实 `percent`（`0..100`）时，副行显示阶段文案与精确百分比（如 `正在生成画面 · 42%` / `Generating · 42%`），下方渲染 `3px` 品牌色真实进度条；无上游百分比的供应商照旧只显示阶段与耗时，不画假进度条。
  2. **已完成 - 成功（`done` + `outcome === 'success'`）**：副行展示完成状态、实扣积分（有回执时显示 `1.5 积分` / `1.5 credits`）及样片剩余有效期提示（若该次产物为样片，复用 `generationCommon.sample.expiry.*` 显示如 `样片 · 剩 2 天` / `Draft · 2d left` 或 `样片 · 已过期`，剩不足 2 小时转提醒色）。
  3. **已完成 - 失败（`done` + `outcome === 'error'`）**：副行展示归因后的失败原因；若上游确认结算积分为 `0`（`settledCredits === 0`），同列清晰拼入 `0 积分 · 已退回` / `0 credits · refunded`；无结算回执（如网络未发出或未知第三方）不编造积分数字。
  4. **等你处理（`attention` + `recoverable`）**：打开项目后若具备有效 `taskId` 自动转后台续查（行平滑切入 `running` 显示真进度）；若离线或轮询超时退回 `attention`，保留「重新拉取」按钮供稍后重试。
  5. **空态 / 排队中 / 刹车横幅**：保持既有交互与免费取消能力不变，且按 `projectId` 严格过滤，切项目绝不串行。

---

### 5 打断与并发矩阵

| 时刻 / 动作 | 发生什么 | 钱与数据后果 |
|---|---|---|
| 生成进行中关闭软件再重开项目 | 节点经 `convergeStuckMidFlightNodes` + `synchronizeCanvasOpenRuns` 标为 `recoverable` → `resumeRecoverableProjectTasks` 自动拉起后台 `recoverNodeResult` 续查 | 零重发、零二次扣费；上游仍在跑则实时刷真 `progress%`，已完成则落盘成片并记 `settledCredits` |
| 自动后台续查进行中，用户又手动点「重新拉取」 | 命中 `recoverNodeResult` 内的 `activeNodeRecoveries` 单飞 Map，复用同一个查询 Promise | 不并发双倍轮询，不撞上游限流 |
| 自动续查进行中，用户切去项目 B | `deliverRunOutcome` 按签发的原项目 `RunProjectTarget` 把成片或终态写回项目 A 的盘上副本，项目 B 画布与任务面板零污染 | 项目 A 资产与积分账单完整落盘，再切回项目 A 时任务中心直接看到已完成记录 |
| 上游 `submission_unknown`（请求已发出但未拿到回执）重开项目 | `canvasOpenRuns` 返回 `needs_reconcile`，`synchronizeCanvasOpenRuns` 挂 `submission-unknown`，自动续查显式跳过 | 留在人工核对出口，绝不擅自重发或误判无扣费 |
| 切换参数狂拖时长滑杆触发估价请求 | 100ms 防抖 + 主进程 `accountPricingCache`（按 `sha256(key)+origin+model+spec` 单飞缓存 5 分钟） | 同规格只发 1 次 GET，不撞 APIMart 60 rpm 限流；若偶发 429/5xx 当场回退公开标价 |

---

### 6 外部数据与故障退化

- **APIMart `GET /v1/tasks/{id}?language=zh|en`**：
  - `progress` 非数字或越界时夹紧/忽略（`<0` 或 `>100` 不渲染坏进度条）；
  - `expires_at` 兼容秒（`< 1e12` 乘 `1000`）与毫秒时间戳；
  - `credits_cost` 缺失时，仅对官方 APIMart 异步终态补查一次 `GET /v1/logs/requests/{task_id}`（5s 超时，404 / 5xx / 断网静默返回 `undefined`，绝不把已出片的生成判成失败）。
- **APIMart `GET /v1/pricing/model`**：
  - 校验 `total_usd > 0` 且有限，`credits = total_usd * 10`；`estimated === true` 映射为 `basis: 'output-estimate'`；
  - 未配置 Key、Key 失效（401/403）、超时或返回结构不含固定正数总价时，平滑回退 `publicPrices`（`/api/pricing/model` + `/api/pricing/models/all`）。

---

### ★7 性能

- **最坏规模分析**：单项目 200 个画布节点 × 每节点 20 条历史运行记录 = **4,000 条 `GenerationNodeRunRecord`**，且批量运行期每拍更新进度。
- **算法与复杂度保证**：
  - `buildTaskCenterView` 对每个节点的 `runs[]` 仅做一次线性扫描合流（节点版本表按 `result.id` 预建局部 `Map` O(1) 查结果与样片有效期，不做嵌套全表扫描），总时间复杂度 `O(N + R)`（4,000 条记录纯计算 `< 2ms`）。
  - `TaskCenterButton` 在面板关闭时走零数组/零行对象分配的 `summarizeTaskCenterGeneration` 快路径；`productionGenerationSubmission.poll` 在上游仍处于 `pending` 时沿用既有 `unchanged` 免写盘短路，仅把当拍内存 `observation.raw`（含最新 `progressPercent`）透传给渲染层，**零额外磁盘写入**。
  - `/v1/pricing/model` 使用有界 `createSingleFlightCache`（上限 256 条、TTL 5 分钟），参数来回切换命中内存 `O(1)`。
- **回归性能场景**：`workbench-list-queue-settle`（真实 Electron 实窗列表与任务队列结算交互响应预算 `≤ 100ms`，通过 `node scripts/perf-scenarios.mjs --id workbench-list-queue-settle --measure-only --out docs/evidence/2026-11-28-task-center-v2/perf-workbench-list-queue-settle.json` 产出 5 轮实测原始 JSON，实测响应中位数约 `50ms`、p95 `< 55ms`、`longTasks = 0`）。

---

### 8 真实条件演练

- 在隔离 Electron 实窗（`1440×900`，`tests/ux/ui.mjs` + 本机回环 `fake-apimart` 服务，真实走主进程 IPC、目录种子、落盘 `project.json`、真实 HTTP 报文 `?language=zh|en`、`/v1/pricing/model` 与 `/v1/logs/requests/{id}`）完整跑通：
  1. 进行中任务实时推进真实 `progress%` 进度条与百分比文案；
  2. 完成任务落盘并展示实扣积分（如 `1.5 积分`）与样片剩余有效期；
  3. 失败任务落盘并展示 `0 积分 · 已退回`；
  4. 切换项目 / 重新打开项目后，任务中心完整保留该项目历史记录，且未完结任务自动后台续查收尾；
  5. 覆盖 `zh-CN` / `en` × `light` / `dark` 四组 `1440×900` 真截图并逐张目检。

### 拍板图清单

- `SampleMode`: `sample.expiry-chip`（复用既有样片到期信息元素，升级为优先读取上游 `remoteExpiresAt` 并在任务中心已完成样片行同步展示剩余有效期；右上任务浮卡 `TaskCenterPanel.tsx` 壳体与设计 token 不变、无新增 `.tsx` 组件文件）。

---

### ★9 验收清单与反例

| 编号 | 判据（正例 + 反例） | 验证方式 |
|---|---|---|
| C1 | **正例**：APIMart 图片/视频/异步音乐与文本增强轮询请求 URL 携带两字母 `language=zh`（中文界面）或 `language=en`（英文界面）。**反例**：绝不出现 `language=zh-CN` 或 `language=en-US`。 | 单测 + 回环抓包断言 |
| C2 | **正例**：`/v1/tasks/{id}` 返回的 `progress`、`credits_cost`、`cost`、`actual_time`、`estimated_time`、`expires_at` 映射进通用 `TaskResult` 并落入 `node.runs[]` / `node.result`。**反例**：非数字或越界进度（如 `-5`、`150`）不污染 UI。 | 单测 |
| C3 | **正例**：终态响应未带 `credits_cost` 时，官方 APIMart 异步任务按需补查一次 `/v1/logs/requests/{task_id}`，成功落 `cost_credits`，失败退款落 `0`。**反例**：补查返回 `404` 或超时静默忽略，绝不把已成功的生成打成失败；非官方域/中转站绝不发补查请求。 | 单测 |
| C4 | **正例**：样片结果含真实 `remoteExpiresAt` 时，`sampleExpiry` 与出高清重试可否判定优先按 `remoteExpiresAt` 计算剩余时间与过期态。**反例**：老项目样片无 `remoteExpiresAt` 时照常回退 `createdAt + ttlHours`，不丢有效期提示。 | 单测 |
| C5 | **正例**：官方 APIMart 已配有效 Bearer Key 时，`readVendorPricePreview` 优先请求带鉴权的 `GET /v1/pricing/model` 返回账户折后价，同规格并发/重复查询命中内存缓存只发 1 次请求。**反例**：未配 Key、Key 401/500、图层分离或改过 `baseUrl`/中转站时，不泄 Key 且平滑回退公开标价。 | 单测 |
| C6 | **正例**：内存 `generationQueueStore.entries` 为空（模拟重启或切回项目）时，`buildTaskCenterView` 从 `node.runs[]` 完整恢复该项目的进行中、待找回、已完成、已失败任务行与实扣积分。**反例**：项目 A 的内存排队条目绝不混入项目 B 的任务中心；制作多镜 `ProductionRun` 记录不在生成行重复出现。 | 单测 + 实窗重开验证 |
| C7 | **正例**：会话内活跃队列条目与节点最新 `node.runs[]` 合流时零重复行，且能拿到持久化记录上的 `settledCredits` 与样片有效期。 | 单测 |
| C8 | **正例**：打开项目时发现具有有效远端 `taskId` 的 `recoverable` 节点，自动触发非阻塞后台续查，远端 `processing` 刷真 `progress%`，`completed` 静默落盘标成功，`failed` 落失败带 `0 积分 · 已退回`。**反例**：`submission-unknown`（`needs_reconcile`）节点绝不自动动作；并发调用同一节点续查只跑一轮查询，零重复扣费、零重传参考图。 | 单测 + 实窗验证 |
| C9 | **正例**：任务面板行在 `zh-CN`/`en` × `light`/`dark` 1440×900 实窗下清晰展示进度百分比、实扣积分、`0 积分 · 已退回` 与样片剩余有效期，无文字截断挤压、无违反「界面不谈钱」门岗的未授权词条。 | `check:i18n` + 4 张实窗真截图 Read 核验 |
| C10 | **正例**：真实窗口性能场景 `workbench-list-queue-settle` 响应中位数与 p95 在 100ms 预算内（`longTasks = 0`），且 200 节点 × 20 条运行记录合流与真实旧版本用户目录及项目夹具升级测试全绿。 | `perf:scenarios` + 旧数据升级单测 |

- **回滚方案**：新增持久化字段（`settledCredits`、`settledUsd`、`remoteExpiresAt`、`estimatedDurationSeconds`）均为向后兼容可选属性，不改写既有存盘结构版本号；若需回滚，单 commit revert 本 PR 即可无损恢复旧版行为，已落盘项目文件无需逆向迁移。
