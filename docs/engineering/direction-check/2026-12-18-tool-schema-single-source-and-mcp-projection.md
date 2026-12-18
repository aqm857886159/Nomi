# 方向检查：工具发布 Schema 保真、时间轴嵌套操作单源与 MCP 传输投影收敛（W0-2b）

**这一处的全图在哪**：部分命中已登记交接处 `agent-writes-params`（全图 `docs/plan/2026-11-16-agent-writes-params-seam.md`，覆盖 `electron/shared/agentCapabilities/` 与 `electron/agentLane/`）；其余 4 处热点（`electron/capabilityCore/mcpCapabilityProjection.ts`、`electron/capabilityCore/mcpTransportSchemaFromZod.ts` 与 `src/workbench/timeline/{agent,kernel}/`）在 `docs/engineering/seams.json` **表外**（跨内部工具发布、MCP 传输投影与时间轴编辑计划的「契约 → 发布 Schema → 执行校验」全链路，对应出站证据 `docs/research/2026-12-17-w0-2-outbound-wire-evidence.md`、协议迁移计划 `docs/plan/2026-10-05-mcp-official-sdk.md` 与概念登记 `docs/engineering/concept-owners/timeline.operation-schema.json`）。

### 0. 一句话根因

契约声明（Zod v3）、对外发布投影（内部工具与 MCP 传输）和执行期解析之间缺少统一的**保真编译与嵌套分支派生层**：字符串有序约束（`trim().min(1)` / `min(1)`）在转换与标准化时被静默降级为纯文本说明，数组内操作联合又被内部/外部各自拍平并在时间轴内核手抄分支类型，导致四类出站协议长期比执行边界宽松。

### 1. 归类表：bug → 直接原因 → 类

本次触及 6 处 RW 热点（`mcpCapabilityProjection.ts` 14d 第 5 次、`flatModelInput.ts` 第 3 次、`timelineCapabilityTarget.ts` / `timelinePlanPreview.ts` / `timelineKernel.ts` 及对应目录第 3 次、自写登记 `mcp-protocol` 30d 第 18 次），近 14/30 天真实 fix 归类如下：

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `69fcf9b0a`（2026-11-30，`mcp-protocol`） | 执行层拒收后缺少字段级明细，在 `mcpInputValidationDetails.ts` 事后补诊断渲染 | 发布宽松后的事后报错补救 |
| `436a89453`（2026-12-13，`mcpCapabilityProjection.ts`、`flatModelInput.ts`、`timelineCapabilityTarget.ts`、`timelineKernel.ts`、`mcp-protocol`） | 统一租约创作与冷启，同时在时间轴契约/渲染边界迁徙与 `nomi_timeline_edit` 扁平发布间调整接线（后于 `ca826383f` 回退时间轴搬迁） | 发布投影与运行契约双轨漂移 |
| `95f577c9a`（2026-12-13，覆盖全部 5 个源码热点与 `mcp-protocol`） | 在 `flatModelInput.ts` 增 `operationRequirements` 并把拍平丢失的操作必填外推到 MCP 发布面；联动修改时间轴类型导入 | 联合拍平失真后的补偿补丁 |
| `d4fd6677c`（2026-12-13，`mcpCapabilityProjection.ts`、`mcpTransportSchemaFromZod.ts`、`mcp-protocol`） | 外部聚合工具切换 `mcp` 标准配置以保留类型化外部宿主签名与 `if/then/else` 条件必填，规避根 `$ref` 隐藏参数 | 传输投影子集与宿主约束错位 |
| `f53751715` / `dd8f3a1ef`（2026-12-13，`mcpCapabilityProjection.ts`、`mcp-protocol`） | 外部客户端把条件必填压成可选后，向读结果和握手初始化说明里追加条件必填文字提示 | 结构约束流失改用散文补救 |
| `308d7e063`、`969303363`、`8b65c48bf`、`b9f5ba67e`、`8ed1cb0e3`、`2798e58a8`、`c26ad9ee6`、`c416a7019`、`41e0ceb61`、`f5b880384`、`1e72c58b4`（2026-12-14 至 12-17，`mcp-protocol` 其余 11 个 fix） | 集中收口会话生命周期、动态目录、取消信号与被动帧冷启（均未改 `mcpTransportSchemaFromZod.ts`） | `mcp-protocol` 登记捆绑 21 路径导致的聚合热点 |
| W0-2a 基线缺口（`eafea573d`，108 组冻结输入中 **55/108** 出站通但声明拒） | 14 例空串/纯空白绕过 `trim` 丢弃与 `minLength` 降级；11 例 `edit_timeline` 操作拍平丢失分支必填、动作枚举与互斥键；余 30 例为根级多动作（15）与运行时校验（15） | 发布 Schema 持续比执行契约宽松（核心类根因） |

### 2. 为什么这一类会一直出现

1. **字符串下界在两道环节被接力抹平**：`zod@3.25.76` 的 `.trim().min(1)` 经 `zod-to-json-schema@3.25.1` 转换时丢弃 `trim` 只留 `minLength: 1`；随后的 `toStandardModelSchema` 为满足跨协议通用子集把 `minLength` 全部降级进 `description` 文本，未把最小非空/非空白语义编码为通用子集支持的 `pattern`（`[\s\S]` / `\S`）。全仓所有带非空标识的工具字段因此在四类出站协议上全部退化为无约束字符串。
2. **嵌套联合拍平与双转换管线制造多份真相源**：根级 `anyOf` 受跨协议限制必须扁平化，但此前把数组元素级的 `timelineOperationSchema` 也通过 `flattenDiscriminatedUnion` 拍平进 `timelineEditPlanModelSchema`，并把 `transition`/`text` 的 `action` 枚举合并，丢失 10 类操作（含 6 种 `text` 子动作）的分支必填与禁带字段；同时 `timelineKernel.ts` 被迫手抄 6 条 `text` 联合类型、`timelineCapabilityTarget.ts` 与 `timelinePlanPreview.ts` 靠 `as TimelineOperation[]` 强转过编译；MCP 侧 `mcpTransportSchemaFromZod.ts` 又绕开 `toRuntimeJsonSchema` 另调 `zodToJsonSchema` 并重复过滤 JSON 文本容错分支，导致同一契约在内部与 MCP 两侧漂移。
3. **字节/token 预算与旧门岗共同诱发「散文打补丁」**：直接展开时间轴分支曾把常驻声明推高至 10,594 token（超 10,000 上限），在缺少通用 `$defs`/`$ref` 净收益提取前，只能不断往描述、读结果与握手文案塞条件说明（`95f577c9a`、`f53751715`、`dd8f3a1ef`）；同时 `mcp-protocol` 把协议层与领域投影捆在同一条 `to-replace` 登记内，放大了热点噪声。

#### 三条体验铁律

| 铁律 | 本类根因回答与适用判定 | 最小证据 |
|---|---|---|
| ⑩ 说的=摆的 | **部分适用（间接）**：出站 Schema 放行空标识或缺字段时间轴操作，会让 Agent 发出看似合法却被执行层拒收的调用、放大重试失败，但不属模型参数意图抽取偏差 | 四类出站协议 108 组冻结输入重放（`electron/agentLane/laneOutboundWireEvidence.test.ts`，差额 55/108 → 30/108）+ 6 场景闭环实测（`docs/evidence/2026-12-18-w0-2b-schema-r13/eval-batch.json`，6/6 写对） |
| ⑪ 能选到 | **适用（同构类）**：工具声明即 Agent「能选到并合法填写」的动作与字段清单；此前时间轴拍平、内核手抄 6 条 `text` 类型与 MCP 第二条转换管线均属「多入口手抄/分叉清单」 | 概念唯一主人 `docs/engineering/concept-owners/timeline.operation-schema.json` + `check:mcp-operation-constructible`（19 操作全可构造、30 必填字段有源）+ `electron/agentLane/laneToolSchema.test.ts` |
| ⑫ 点了=以为的 | **不适用**：不涉及渲染层可点击界面目标或点击前后视觉/状态预期 | 无界面改动，不适用 |

### 3. 不改结构的话，接下来会冒出什么（2–3 个可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 1. 任何新增带 `.trim().min(1)` / `.min(1)` 的字段（含 `optional`/`nullable`/`default` 包装），在四类出站协议与 MCP 传输中仍放行 `""` 与 `" "`，直到执行期 Zod 才拒收 | `pnpm exec vitest run electron/agentLane/laneToolSchema.test.ts electron/agentLane/laneOutboundWireEvidence.test.ts`（撤掉 `preserveTrimmedMinimum` 或剥离 `pattern`，14 例空白样本立刻放行） |
| 2. 时间轴每新增一种操作 `kind` 或 `text.action`，内部 `edit_timeline`、MCP `nomi_timeline_edit`、`timelineKernel.ts` 与 `timelinePlanPreview.ts` 四处继续失步，重新出现缺必填放行或 `as` 强转掩盖类型错误 | `pnpm exec vitest run electron/shared/agentCapabilities/timelineRead.test.ts electron/capabilityCore/mcpParity.test.ts` 与 `pnpm run check:mcp-operation-constructible` |
| 3. 后续在 `draft_shots`/`stage_shot`/`arrange_canvas`/`look_at_media` 等多动作工具继续收紧约束时，若无共用 `$defs` 净收益提取与指针解析，常驻声明将突破 10,000 token 或 MCP 列表突破 48,000 B，倒逼回退拍平副本 | `pnpm run check:tool-face && pnpm run check:mcp-payload && pnpm run check:model-schema` |

**复查日 `2027-01-18`**（与 `docs/fixes/2026-12-18-tool-string-timeline-schema.root-cause.json` 一致）：复核四类出站协议 108 例重放仍 ≤30/108、空串与时间轴分支缺项零放行、19 项操作可构造全绿，未达则重开升档。

### 4. 靶子独立性检查

- **旧靶子存在盲区**：原有 `laneToolSchema.mts` 仅核对字段名与说明是否出现，原有 `check-mcp-operation-constructible.mjs` 未沿 `anyOf`/`$ref` 解析嵌套操作，导致静态门岗全绿下实测仍存在 **55/108** 出站与执行背离。
- **新靶子独立性核查**：`electron/agentLane/laneOutboundWireEvidence.test.ts` 锁定 W0-2a（`eafea573d`）108 组不可变冻结输入，经真实 `pi-ai@1.10.0` 四类出站序列化（内存拦截 `new Request`，不用 `onPayload`）独立复跑，55/108 → 30/108 精确对应 14 例空白 + 11 例时间轴分支。**独立性局限**：`scripts/eval-w02b-schema-r13.ts` 由本轮实现线编写，6 例均为直接点名工具与参数的正向提示，只能证明远端网关接受 `$defs`/`pattern`/`anyOf` 形态，**不能**充当独立能力评测尺子。
- **「修对了反而掉分」的先例**：① 补齐 `pattern` 后 9 个原严格采样工具按既有兼容规则退出 `prefer`（严格偏好内部工具由 11 降至 2，仅 `look_at_canvas`、`read_script` 保留）；② 展开时间轴 17 分支后常驻 token 一度由 9,798 升至 10,594 触碰 10,000 红线，经共用 `$defs` 净收益去重才收敛至 9,930。结论：保留不可变 108 组双边对照并升级指针解析，不因严格采样计数回退 `pattern`。

### 5. 这一整块归谁（P0）

这一整块：领域 Zod 契约到多协议模型可见 JSON Schema（含字符串下界保真、嵌套分支联合、`$defs` 净收益提取与 MCP 聚合传输扁平超集投影）及时间轴操作契约的单一编译发布链路（触及自写登记 `mcp-protocol`，状态 `to-replace`）。
归谁：基础规范与转换/校验引擎归 JSON Schema Draft 2020-12（https://json-schema.org/draft/2020-12/json-schema-core）、`zod@3.25.76` + `zod-to-json-schema@3.25.1`（`postProcess` / `override` 逐节点钩子，https://github.com/StefanTerdell/zod-to-json-schema/blob/master/src/parseDef.ts）、官方 MCP TypeScript SDK v2（`@modelcontextprotocol/server@2.3.0`、`@modelcontextprotocol/client@2.3.0`、`@modelcontextprotocol/node@2.1.1`，https://ts.sdk.modelcontextprotocol.io/v2/；旧 v1 `@modelcontextprotocol/sdk@1.29.0` 仅作为 `pi-ai@1.10.0` 传递依赖留在锁文件，生产代码不直接调用）及 `ajv@8.20.0` 预编译 2020-12 元校验器；仓库唯一发布、标准与时间轴契约主人归 `electron/shared/agentCapabilities/modelVisibleJsonSchema.ts:113`（`toRuntimeJsonSchema` / `toPublishedJsonSchema` / `toStandardModelSchema`）、`electron/capabilityCore/modelSchemaStandardCheck.ts:33`（`collectStandardSchemaFailures`）与 `electron/shared/agentCapabilities/timelineRead.ts:124`（`timelineOperationSchema` / `timelineEditPlanSchema`）。
我们哪里绕开了它：改造前基线中，`electron/shared/agentCapabilities/modelVisibleJsonSchema.ts:53-58` 与 `:127-130` 缺少 `postProcess` 保留 `trim().min(1)` 并将 `minLength: 1` 直接降为纯文本说明；`electron/shared/agentCapabilities/timelineRead.ts:173-175` 对 `timelineOperationSchema` 套 `flattenDiscriminatedUnion` 拍平数组内分支并合并 `action` 枚举；`electron/capabilityCore/mcpTransportSchemaFromZod.ts:35,55-56,192-198` 绕开 `toRuntimeJsonSchema` 另调 `zodToJsonSchema`、重复过滤 JSON 文本容错分支且在 `mergeSchema` 遗漏 `pattern`；`src/workbench/timeline/kernel/timelineKernel.ts:14-47` 手抄 6 条 `text` 分支类型迫使 `src/workbench/timeline/agent/timelineCapabilityTarget.ts:172,285` 与 `src/workbench/timeline/agent/timelinePlanPreview.ts:28` 使用 `as TimelineOperation[]` 强转；`electron/capabilityCore/mcpCapabilityProjection.ts:245-247` 与 `:328-333` 消费拍平版计划并靠散文补偿条件必填。

**`mcp-protocol` 为什么现在换不了、哪天换**：① `mcpTransportSchemaFromZod.ts` 属领域投影而非协议实现：官方 SDK v2（`@modelcontextprotocol/server@2.3.0`）内置转换器只认 Zod v4（仓库契约在 `zod@3.25.76`，锁文件 `zod@4.4.3` 仅为 SDK 传递依赖），且外部聚合工具需在 48,000 B `tools/list` 线缆上限内发布扁平超集 + 2020-12 `if/then/else` 以避免根 `$ref`/`anyOf` 在部分外部客户端丢失签名；本轮已让其完全复用 `toRuntimeJsonSchema` / `toStandardModelSchema` 消除双管线。② 退出条件与时间点：`mcpTransportSchemaFromZod.ts` 与 `preserveTrimmedMinimum` 回调待全仓契约升至 Zod v4（或原生支持有序字符串约束、元组与递归引用的转换器）并通过 48,000 B 线缆与四类协议 108 例回放后退役（首次复查 `2027-01-18`）；`mcp-protocol` 整条 `to-replace` 登记按 `docs/plan/2026-10-05-mcp-official-sdk.md` 与 `docs/plan/2026-12-17-mcp-session-home.md`，待仅存手写桥 `mcpHttpBridge.ts` 经 `mcp-remote`（https://github.com/geelen/mcp-remote）实测替代或随仅支持 stdio 的外部桌面宿主原生支持 Streamable HTTP 下线，且两个旧 stdio 启动器退役后转为 `justified` 并剥离非协议路径。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 逐工具手写正则与分支校验，继续在 `mcpCapabilityProjection.ts` 读结果/握手说明追加散文条件，在时间轴内核继续维护手抄类型与 `as` 强转 | 短期改面小，但每次加字段/加操作都重复返工 | **会**：任何新增包装字符串、嵌套操作或新聚合工具都会再次制造出站放行/执行拒收缺口 | 持续触发 14d/30d 热点、token 与文案膨胀失控 | 否 |
| 换一种做法 | 在唯一编译边界 `modelVisibleJsonSchema.ts` 借助 `zod-to-json-schema@3.25.1`（https://github.com/StefanTerdell/zod-to-json-schema/blob/master/src/parseDef.ts）`postProcess` + JSON Schema 2020-12 `$defs`/`$ref`（https://json-schema.org/draft/2020-12/json-schema-core）按工具机械生成保真 Schema；`mcpTransportSchemaFromZod.ts` 只复用该唯一入口做外部扁平超集投影（运行校验归 `@modelcontextprotocol/server@2.3.0`，https://ts.sdk.modelcontextprotocol.io/v2/）；`timelineOperationSchema` 成为内部、MCP、内核、预览唯一真源并同步升级 3 道门岗共用 `resolveSchemaPointer` | 需同步更新快照基线、指针解析门岗与根因合同；暂因 `zod@3.25.76` 与 48,000 B 线缆约束保留轻量 `postProcess` 与对外扁平超集投影，登记 `2027-01-18` 退出复查 | **字符串非空/非空白与时间轴嵌套操作类不再重现**；剩余缺口收敛至明确可见的两类：根级多动作互斥（15 例，受跨协议禁根 `anyOf` 约束）与运行时关系/补丁校验（15 例） | 9 个原严格采样工具因新增 `pattern` 退回普通采样；常驻 token 接近 10,000 上限（9,930） | **是** |
| 删掉 | 最小可删单位：直接删除 `timelineEditPlanModelSchema` 的嵌套拍平层、`mcpTransportSchemaFromZod.ts` 的第二套 `zodToJsonSchema` 直调与重复分支过滤、`timelineKernel.ts` 手抄的 6 条 `text` 类型（**不删**时间轴编辑/MCP 聚合功能本身）；保住既有工具名、合法调用形状与存量时间轴零迁移 | 需配合上方唯一边界与 `$defs` 去重，否则单删拍平会把内部常驻推到 10,594 token 超限 | 单独删除而不建共用 `$defs` 与 `postProcess` 保真，会立刻撞预算或仍漏 14 例空白串 | 不可脱离「换一种做法」单独执行；已作为推荐方案同 commit 的删旧部分落地（P1） | 否（并入推荐项同 commit 删旧） |

### 7. 用户要权衡的核心

是否接受以 9 个原严格采样工具因补齐非空/非空白 `pattern` 按既有兼容规则退出 `prefer`（严格偏好内部工具由 11 降至 2、常驻声明 9,798 → 9,930 token）为代价，在不改工具名与既有调用形状、严守 10,000 token 与 48,000 B（实测 47,265 B）预算的前提下，通过唯一编译发布边界把四类出站协议与执行校验的缺口从 55/108 压至 30/108 并删除双转换管线与内核手抄类型。

## 特征测试清单（动结构前先锁住）

- `electron/agentLane/laneOutboundWireEvidence.test.ts`：钉住四类出站协议（普通/严格共 8 组）× 108 组不可变冻结输入与 25 项 MCP `tools/list`，核验 55/108 → 30/108、`edit_timeline`/`stage_shot` `$defs` 引用计数与原 A 组 11 工具无 `$defs`/`$ref` 泄漏。
- `electron/agentLane/laneToolSchema.test.ts` & `tests/agent-runtime/lane-tool-schema.test.mts`：钉住 `min(1)` / `trim().min(1)` / `min(1).trim()` 与 `optional`/`nullable`/`default` 包装在内部与 `transportSchemaFromZod` 两侧的 `pattern` 一致性、剥离 `pattern` 必抛 `minLength=1` 反例、以及 `$defs` 去重幂等与编译校验。
- `electron/shared/agentCapabilities/timelineRead.test.ts`：钉住 `timelineOperationSchema` 全部 10 类操作与 6 种 `text` 子动作的正例与缺必填/串支反例。
- `electron/capabilityCore/mcpParity.test.ts` & `electron/capabilityCore/mcpWireContract.test.ts`：钉住 MCP `tools/list` 聚合发布与执行解析一致性及跨传输线缆契约。
- `scripts/check-tool-face.node-test.mjs`、`scripts/check-walkthrough-tool-args.node-test.mjs`、`scripts/check-mcp-operation-constructible.mjs`：钉住共用 `resolveSchemaPointer` 指针解析、19 操作可构造与 30 必填字段有源、10,000 token 与 48,000 B 线缆上限。
- **未钉住项**：① 剩余 30/108 中 15 例根级多动作互斥受跨协议禁根 `anyOf` 约束暂未在 Schema 层消除；② 15 例跨字段数值关系/引用/非空补丁校验属运行时语义，由规范 Zod 与内核兜底；③ 远端真实模型对 `$defs`/`pattern` 的抗混淆表现仅有本轮 6 例正向冒烟（`scripts/eval-w02b-schema-r13.ts`），尚缺独立负例评测。
