# 方向检查：严格采样关键字清单（STRICT_COMPILER_UNSUPPORTED_KEYS）按官方文档收口（RW）

**这一处的全图在哪**：前缀落入 `docs/engineering/seams.json` 的 `agent-writes-params`（全图 `docs/plan/2026-11-16-agent-writes-params-seam.md`）；其中 `electron/agentLane/laneTools.mts` 的严格语法采样关键字门控（`deriveConstrainedSampling` → `@earendil-works/pi-ai` 各协议出站转换）在 `seams.json` **表外**。

### 0. 一句话根因

Nomi 在工具装配宿主 `laneTools.mts` 用一张未按官方协议文档做语义分级的静态黑名单（`STRICT_COMPILER_UNSUPPORTED_KEYS`）对 JSON Schema 关键字一刀切禁用严格采样，既把双协议支持的 `pattern` 与值敏感关键字（`format`、`minItems`）和真正被拒绝的值级界限混为一谈，也未对齐 `pi-ai@1.10.0` 已提供的分协议裁剪钩子。

### 1. 归类表：bug → 直接原因 → 类

本次命中 `node scripts/fix-churn.mjs --files electron/agentLane/laneTools.mts` 三项 RW 热点（文件 14 天 5 fix、概念「工具执行与重放资格」14 天 6 fix、概念「Agent 工具失败的一个边界」14 天 9 fix）。**先把「同文件多职责耦合带来的 churn」与「本块自身缺陷」区分开**：

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `0cf62056e`（12-13）、`8b65c48bf` / `8ed1cb0e3`（12-17）、`964dcc825` / `d7a4d8b54`（12-18） | 近 14 天 `laneTools.mts` 的 5 个 fix 分别修改 `Promise.race` 悬空拒收、`throwLaneToolFailure` 失败边界、`laneExecutionFields` / `checkedExecutableTools` 执行策略，均**未改动** `STRICT_COMPILER_UNSUPPORTED_KEYS` | 多职责集中宿主导致的邻近热点（非本块反复补） |
| `49d8597b4`（2026-11-28，`pi-ai@0.85.1` 时期） | 为防严格编译器对数值/长度/正则关键字报 400，把 12 个关键字笼统写入静态黑名单 `STRICT_COMPILER_UNSUPPORTED_KEYS`（`laneTools.mts:122-125`），未按官方文档逐字区分支持语义与取值条件 | 未按协议文档分类的静态黑名单一刀切 |
| `#2058` / W0-2b（`641439ade`，12-18）后 9/11 内部工具退回 `constrainedSampling: false` | `modelVisibleJsonSchema.ts:38-43,213-219` 为 `z.string().trim().min(1)` / `min(1)` 补上标准 `pattern`（`\S` / `[\s\S]`）后，原本 `preferred` 的 11 个 `referenceFree` 内部工具中仅携带 `pattern` 的 9 个（`write_script`、`make_artifact`、`write_node_text`、`start_model_setup`、`check_job`、`search_library`、`undo`、`export_video`、`cancel_job`）被 `hasStrictCompilerUnsupportedKeywords` 误杀降级（外加只含 `pattern`+`minItems:1` 的 `ask_user` 与只含标准正则 `pattern` 的 `save_skill`） | 黑名单过宽反噬保真 Schema |

### 2. 为什么这一类会一直出现

1. **扁平集合抹平了三态语义**：官方结构化输出规范对关键字并非「全支持 / 全禁用」二元关系，而是三态：① **无条件支持**（如标准正则 `pattern`）；② **值敏感支持**（`format` 仅白名单 9 种日期/网络/UUID 格式；`minItems` 在 Anthropic Messages API 仅支持 `0 | 1` 而拒绝 `> 1`）；③ **严格编译器拒绝**（数值上下界、`minLength`/`maxLength`、`maxItems`/`uniqueItems` 等）。把三类压进同一个 `Set<string>`，必然在「保守误杀」与「放行后撞 400」之间来回摆动。
2. **装配期最严交集与 `pi-ai@1.10.0` 上游裁剪脱节**：`createLaneTools`（`laneTools.mts:156`）在不知道当前会话将走哪个协议时静态计算 `constrainedSampling`。升级到 `pi-ai@1.10.0` 后，`anthropic-messages.js:1381-1421` 已自带 `isAnthropicStrictUnsupportedKeyword`（显式区分 `minItems !== 0 && minItems !== 1` 与 10 种 `format`），但 `openai-responses-shared.js:382`、`openai-completions.js:1110`、`google-shared.js:438`、`bedrock-converse-stream.js:969` 均未传 `isUnsupportedKeyword` 钩子，且 `anthropic-messages.js` 仍缺 `minLength`/`maxLength` 与正则特性校验，导致 Nomi 侧既不能直接删光守卫，又因沿用粗暴黑名单错杀全协议共支持的字段。
3. **单文件职责过载**：`laneTools.mts` 同时承担严格采样派生、执行策略准入、超时死锁守卫、失败信封投影与输出截断，使跨概念 fix 持续叠加在同一热点文件上。

#### 三条体验铁律

| 铁律 | 类根因要回答的问题 | 最小证据 |
|---|---|---|
| ⑩ 说的=摆的 | **部分适用（间接）**：工具入参 Schema 能否在采样期保留语法约束，决定模型能否在生成阶段就被约束住非空与必填字段；但不改草稿参数映射 | `electron/agentLane/laneOutboundWireEvidence.test.ts` 四协议出站重放 + 恢复 9 个内部工具 `strict: 'prefer'` 后的 wire 对比 |
| ⑪ 能选到 | **不适用**：不涉及模型档案参数清单在各入口的生成与可选性 | 仅改动工具采样期 `constrainedSampling` 关键字判定 |
| ⑫ 点了=以为的 | **不适用**：纯主进程 Agent 工具装配逻辑，不涉及 UI 可点击目标 | 无前端或交互组件改动 |

### 3. 不改结构的话，接下来会冒出什么（2–3 个可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 1. 任何工具只要包含 `pattern`（如非空串 `\S` / `[\s\S]`、`save_skill` 标识正则）、白名单 `format`（`uuid`/`date-time`）或 `minItems: 1`（`ask_user`），都会继续被降级为 `constrainedSampling: false`，丢失采样期字段/必填硬约束 | `pnpm exec vitest run electron/agentLane/agentSameKernelPokaYoke.test.ts electron/agentLane/laneOutboundWireEvidence.test.ts`（现行下仅 `look_at_canvas`、`read_script` 开启） |
| 2. 若仅按「删一个键」把 `format` 或 `minItems` 从黑名单整键移出而不做值级校验，一旦 Schema 出现 `minItems: 2`（如 `[start, end]` 二元组）或非白名单 `format`（如 `regex`/`uri-template`），严格请求会在无上游值钩子的网关（如 Bedrock Claude）触发 HTTP 400 | 构造含 `minItems: 2` 与 `format: "regex"` 的工具 Schema 送入 `deriveConstrainedSampling` 及 `anthropic-messages.js` / `bedrock-converse-stream.js` 请求构建单测 |
| 3. 每次在 `modelVisibleJsonSchema.ts` 补齐保真约束（如 W0-2b 补 `pattern`），测试基线就被迫把更多工具从 `preferred` 列表挪出以迁就误杀 | 对照 `electron/agentLane/laneOutboundWireEvidence.test.ts:88-96` 中 `preferred` 缩水为 2 项而拆出 `referenceFree` 11 项的现状 |

### 4. 靶子独立性检查

- `electron/agentLane/laneOutboundWireEvidence.test.ts` 通过真实 `pi-ai@1.10.0` 四协议序列化捕获 `new Request` 验证出站请求体，结构上独立于 `laneTools.mts`；但其中的 `preferred` 数组记录的是实现输出快照。
- **「修对了反而掉分 / 靶子退化」的先例**：W0-2b（`641439ade`）把四协议出站缺口从 `55/108` 压至 `30/108` 是正确修复，但因 `laneTools.mts` 静态黑名单误杀 `pattern`，导致 `agentSameKernelPokaYoke.test.ts:725` 从 `>= 10` 跌至只剩 `["look_at_canvas", "read_script"]`，`laneOutboundWireEvidence.test.ts:88-96` 也把 `preferred` 从 11 个内部工具缩成 2 个。靶子随错误黑名单退化了，这次按官方文档重构分类矩阵后，应同步恢复被误杀的 9 个 `referenceFree` 内部工具（以及实际满足条件、仅含 `pattern` 和 `minItems: 1` 的 `ask_user` 与 `save_skill`）的 `strict: 'prefer'` 预期，不可继续迁就缩水靶子。

### 5. 这一整块归谁（P0）

这一整块：Agent 工具发布 Schema 的严格语法约束采样（`constrainedSampling`）关键字准入判定与跨协议语义分类。
归谁：协议规范归 OpenAI Structured Outputs 支持列表（https://developers.openai.com/api/docs/guides/structured-outputs#supported-schemas ）与 Anthropic Claude Structured Outputs JSON Schema 限制文档（https://platform.claude.com/docs/en/build-with-claude/structured-outputs#json-schema-limitations ）；结构裁剪与协议钩子机制归 `@earendil-works/pi-ai@1.10.0`（`node_modules/@earendil-works/pi-ai/dist/api/constrained-sampling.js:111` 的 `makeStrictJsonSchema`、`:198` 的 `resolveJsonSchemaStrictSampling` 与 `node_modules/@earendil-works/pi-ai/dist/api/anthropic-messages.js:1381-1414` 的 `isAnthropicStrictUnsupportedKeyword`）；仓库内通用标准格式/关键字白名单归 `electron/capabilityCore/modelSchemaStandardCheck.ts:15-27`，Nomi 工具装配期采样资格派生唯一宿主归 `electron/agentLane/laneTools.mts:122-154`。
我们哪里绕开了它：`electron/agentLane/laneTools.mts:122-125` 自 `49d8597b4` 起手写了一张扁平 12 关键字黑名单 `STRICT_COMPILER_UNSUPPORTED_KEYS`，未对照上述官方规范拆出「无条件允许 / 值敏感校验 / 无条件阻止」三态规则，也未在升级 `pi-ai@1.10.0` 后与上游 `isAnthropicStrictUnsupportedKeyword` 及分协议裁剪语义对齐。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 仅从 `STRICT_COMPILER_UNSUPPORTED_KEYS` 删除 `'pattern'`，保留其余 11 个键的扁平黑名单 | 极低（改 1 行代码与对应测试列表） | **会**：`format`（9 种共支持格式 vs 其余值）、`minItems`（`0\|1` vs `>1`）与带环视/反向引用的正则仍未分级，下次加 `format` 或 `minItems: 1` 照样误杀或漏放 | 高（继续积累未经文档核对的静态黑名单猜测债） | 否 |
| 换一种做法 | 在唯一宿主 `electron/agentLane/laneTools.mts:122-154` 按官方文档建立**逐关键字语义分类矩阵**：① **无条件允许（并守正则子集）**：`pattern`（合法 ECMA 正则且不含反向引用/环视/词边界 `\b`，对齐 `https://developers.openai.com/api/docs/guides/structured-outputs#supported-schemas` 与 `https://platform.claude.com/docs/en/build-with-claude/structured-outputs#json-schema-limitations`）；② **值敏感校验**：`format` 仅允许双协议共支持的 9 种（`date-time`、`time`、`date`、`duration`、`email`、`hostname`、`ipv4`、`ipv6`、`uuid`，对齐 `modelSchemaStandardCheck.ts:27`），`minItems` 仅允许 `0 \| 1`（Anthropic `0 \| 1`、OpenAI 非负整数），超集均拦截；③ **无条件阻止（保守交集）**：`minimum`、`maximum`、`exclusiveMinimum`、`exclusiveMaximum`、`multipleOf`、`minLength`、`maxLength`、`maxItems`、`uniqueItems` 及 `minProperties`/`maxProperties`/`minContains`/`maxContains` 等，逐条注明官方文档出处与拒绝原因。同步恢复 `laneOutboundWireEvidence.test.ts` 与 `agentSameKernelPokaYoke.test.ts` 中被误杀工具（9 个 `referenceFree` 工具及满足条件的 `ask_user`、`save_skill`）的 `strict: 'prefer'`。**长期演进**：考察把公共关键字语义进一步下沉交由 `@earendil-works/pi-ai` 各协议适配器独立裁剪（如 `anthropic-messages.js:1421` 已有 `isAnthropicStrictUnsupportedKeyword`，待补全 `bedrock-converse-stream.js:969` 与 `minLength`/`maxLength` 检查，同时 `openai-responses-shared.js:382` / `openai-completions.js:1110` 按 OpenAI 支持集放行），避免 Nomi 侧在工具装配期按最严交集错杀单协议或与上游重复 | 低—中（重构检查函数、补充逐条文档注释与值边界单测、更新测试基线） | **关键字误分类与整键误杀类不再出现**；唯一残留退让是装配期未知最终路由协议时对单协议差异关键字（如 OpenAI 支持而 Anthropic 拒绝的 `minimum`/`maxItems`）取保守交集，已明确指明向 `pi-ai` 协议适配器收口的后续路径 | 低（`makeStrictJsonSchema` 兜底结构规则，四协议出站单测全量锁死请求体） | **推荐** |
| 删掉 | 最小可删单位：直接删掉 `electron/agentLane/laneTools.mts:122-140` 的 `STRICT_COMPILER_UNSUPPORTED_KEYS` 与 `hasStrictCompilerUnsupportedKeywords`，让 `deriveConstrainedSampling` 仅依赖 `makeStrictJsonSchema`；保住所有工具名与 Zod 运行时执行校验，无数据迁移负担 | 极低（删约 25 行） | **会立即引发更严重回归**：核查 `pi-ai@1.10.0` 可见 `bedrock-converse-stream.js:969` 与 `google-shared.js:438` 均未传 `isUnsupportedKeyword` 钩子，且 `anthropic-messages.js:1381-1393` 漏掉 `minLength`/`maxLength`；直接删除守卫会让含 `minimum`/`maxItems`/`minItems: 2` 的工具（如 `read_timeline`、`preview_timeline`）对 Bedrock/部分网关发 `strict: true` 触发 HTTP 400 | 高（直接导致线上协议 400；须等上游全协议适配器补齐后再考虑退役） | 否 |

### 7. 用户要权衡的核心

在保持 `laneTools.mts` 作为唯一装配宿主且不修改上游 `node_modules/@earendil-works/pi-ai` 的前提下，用「按官方文档分三态的值敏感关键字矩阵」替代一刀切黑名单，立刻救回被 W0-2b `pattern` 误杀的 9 个内部工具（以及符合值规则的 `ask_user`、`save_skill`）的严格采样能力，并保留把分协议关键字裁剪长期交回 `pi-ai` 适配器的单源演进路径。

## 特征测试清单（动结构前先锁住）

- `electron/agentLane/laneOutboundWireEvidence.test.ts`：钉住四协议（`enabled: false/true` 共 8 组）出站请求体、24+1 个内部工具与 25 个 MCP 工具清点、108 组冻结输入双边对照及 `preferred` 工具列表。
- `electron/agentLane/agentSameKernelPokaYoke.test.ts`：钉住 `createLaneTools` 的 `constrainedSampling` 派生、`makeStrictJsonSchema` 无损检查、以及第三方 `openai-compatible` 中转站零 `strict: true` 逃逸。
- **当前待补覆盖（需在实现中补齐正反例）**：`hasStrictCompilerUnsupportedKeywords` 对 `format`（白名单 9 项通过 vs 非白名单值如 `uri`/`regex` 拦截）、`minItems`（`0`/`1` 通过 vs `2` 拦截）、`pattern`（`\S`/`[\s\S]`/`^[a-zA-Z0-9][a-zA-Z0-9._-]*$` 通过 vs 含反向引用 `\1` 或环视 `(?=...)` 拦截）以及 `properties` 同名业务字段（如属性名叫 `format` 或 `pattern`）的边界矩阵。
