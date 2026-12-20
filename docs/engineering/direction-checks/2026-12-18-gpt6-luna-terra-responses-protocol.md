# 方向检查：APIMart 文本模型协议声明收归上游事实单源派生（electron/catalog/apimartTexts.ts 14 天第 3 个 fix）

**这一处的全图在哪**：交接处 `docs/engineering/seams.json` 的 `archetype-panel-request`（全图 `docs/plan/2026-11-15-archetype-single-entry.md`，覆盖 `electron/catalog/apimart` 前缀）与概念真源 `docs/engineering/concept-owners/catalog.upstream-model-facts.json`（`UPSTREAM_TEXT_MODEL_FACTS` / `declaredTextModelMeta` / `resolveTextModelFact`）。链路：`electron/catalog/piOwnerMap.json` + `@earendil-works/pi-ai`（`1.10.0`）→ `scripts/gen-model-facts.mjs:77`（`resolveTextModelFact`）→ `electron/shared/modelFacts.generated.ts:437,450`（`UPSTREAM_TEXT_MODEL_FACTS` / `declaredTextModelMeta`）→ `electron/catalog/apimartTexts.ts:283`（`APIMART_TEXT_MODELS` 统一投影）→ `electron/catalog/seedBuiltins.ts:408`（`reconcileModels`）与 `electron/catalog/modelDeclarationDefaults.ts:35`（`metaForUpsert`）→ `electron/catalog/modelDeclaration.ts:57`（`readModelDeclaration`）→ `electron/ai/vendorModelConnection.ts:51,73`（`vendorModelConnection` / `nomiModelConfigFor`）→ `electron/agentLane/laneModelProvider.mts:75`（`protocols` 按 `kind` 分派）及 `electron/textTaskRunner.ts`、`electron/ai/textStreamIpc.ts`、`electron/providerAdapter/serviceLanguageModels.ts`。

### 0. 一句话根因

上游事实生成器允许 `electron/catalog/piOwnerMap.json` 在已填写 Responses 协议组 `piApi` 的同时另填一个独立可选的 `textProtocol` 字段，且种子目录 `electron/catalog/apimartTexts.ts` 只对个别行手调 `declaredTextModelMeta`，导致 `gpt-6-luna` 与 `gpt-6.1-terra` 虽已绑定上游 Responses 协议组却仍生成 `textProtocol: null` 并回落到供应商默认 Chat 接口，开启推理并带工具调用时请求发往 `/v1/chat/completions` 报 HTTP 400。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `1d0b549ee`（2026-12-05，#1787，`fix(catalog): 为 APIMart Astra 和 Sol 开放推理档位`） | 在 `electron/catalog/apimartTexts.ts` 手写 `ASTRA_SOL_META` 打开 `reasoning: true` 却未写 `thinkingLevelMap`，底栏多出上游不认的档位且缺高档；`gpt-6-luna` / `gpt-6.1-terra` 未纳管 | 手写目录声明与上游模型事实分叉，按行补洞 |
| `bf546b237`（2026-12-05，#1791） | 把 `thinkingLevelMap` 手抄进 `ASTRA_SOL_META` 并加 `piReasoningParity.test.ts` 对拍 `reasoning: true` 的行；协议与能力仍未从上游统一派生 | 仍按行手抄声明，只校验已开推理的行 |
| `0753ca60e`（2026-12-13，#1908，Arch Wave W0-B） | 建立 `piOwnerMap.json` → `gen-model-facts.mjs` → `modelFacts.generated.ts` 消掉手抄 `thinkingLevelMap`，但 `piOwnerMap.json` 保留独立手填 `textProtocol`，且 `apimartTexts.ts` 仅在 `gpt-6-astra` / `gpt-6.1-sol` 调用 `declaredTextModelMeta` | 双源半收敛：映射已认上游 `piApi`，传输协议仍允许第二份手填与逐行遗漏 |
| PR `#1924` 评论 `#7843048445`（`UX-20261218-gpt6-luna-terra-responses`） | 选 `gpt-6-luna` 或 `gpt-6.1-terra` 开推理带工具请求打向 `/v1/chat/completions` 报 HTTP 400（提示需要 Responses 接口），切 `/v1/responses` 返回 HTTP 200：`piOwnerMap.json` 已填 Responses `piApi` 却漏填 `textProtocol` 生成 `null`，`apimartTexts.ts` 漏调 `declaredTextModelMeta`，且 `gpt6Responses.test.ts` 用 `UNCHANGED_SIBLINGS` 把缺声明锁成基线 | 同类复发：协议手填双源 + 逐行选择性投影 + 错误靶子锁死旧 Chat 路径 |

### 2. 为什么这一类会一直出现

1. **表示层双源**：`electron/catalog/piOwnerMap.json` 已经指明出品方文件与上游协议组 `api`（例如 `gpt-6-astra`、`gpt-6.1-sol`、`gpt-6.1-terra`、`gpt-6-luna` 全都在同一个出品方 Responses 协议组内），却又允许写第二份手填的 `textProtocol`。同一行在映射里归属 Responses 协议组、生成结果里 `textProtocol` 却是 `null`，非法组合在格式上造得出来。
2. **消费层按行手工接入**：`electron/catalog/apimartTexts.ts` 没有对 `textModels` 全表统一合入 `declaredTextModelMeta`，而是只在头部两行手动写 `meta: declaredTextModelMeta(...)`；同时 `piReasoningParity.test.ts` 只检查 `reasoning === true` 的行，不校验 `UPSTREAM_TEXT_MODEL_FACTS` 的协议声明是否逐行落入种子。
3. **存量目录升级与编辑滞后**：若不经 `seedBuiltins.ts:408` `reconcileModels` 把 `curatedMeta` 对账回盘并经 `modelDeclarationDefaults.ts:35` `metaForUpsert` 在设置保存时按键保留 `MODEL_DECLARATION_KEYS`，老用户目录和已修改过的行就会停在缺 `textProtocol` 的状态。

体验铁律落点：
- **⑩ 说的=摆的**：不适用（本处不涉及对话意图抽取到草稿参数同步）。
- **⑪ 能选到**：直接命中生成真源环节——`electron/shared/modelFacts.generated.ts` 负责自动生成上游模型能力与协议清单并经 `nomiModelConfigFor` 覆盖 Agent、单发文本任务、流式与适配器入口，但生成物未从 `(file, api)` 自动派生 `textProtocol` 且种子层未全表自动投影，导致入口「能选到」模型并开推理，路由却没跟上真源。
- **⑫ 点了=以为的**：直接适用——创作者点选 `gpt-6-luna` / `gpt-6.1-terra`、启用推理并调工具，预期正常响应，实际因打向 `/v1/chat/completions` 返回 HTTP 400（逃逸账本 `tests/ux/full-walk/escapeLedger/UX-20261218-gpt6-luna-terra-responses.json`，结账挂 `electron/agentLane/gpt6Responses.test.ts`）。

### 3. 不改结构的话，接下来会冒出什么（2–3 个可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 1. 后续新接入同出品方 Responses 协议组模型（或上游版本升级将既有行切入该协议组）时，只要 `piOwnerMap.json` 漏填 `textProtocol` 或 `apimartTexts.ts` 漏调 `declaredTextModelMeta`，新行带工具请求仍静默落回 `/v1/chat/completions` 报 400 | `node --import=tsx --test scripts/gen-model-facts.node-test.mjs` 与 `pnpm exec vitest run electron/catalog/piReasoningParity.test.ts`（检查全表映射与种子协议一致性） |
| 2. 存量目录中已手动开启 `gpt-6-luna` / `gpt-6.1-terra` 推理与 `thinkingLevelMap`、或设置页带部分 `meta` 保存过的记录，若缺少统一投影与 `reconcileModels` / `metaForUpsert` 补齐保留，仍继续走 Chat 接口失败 | `pnpm exec vitest run electron/catalog/gpt6ResponsesUpgrade.test.ts`（「老目录显式启用推理，升级后带档位调用工具」与「设置页改这一行后仍走 Responses」） |
| 3. 边界提醒：当前 `resolveTextModelFact` 只对 `entry.api === \`${piProvider}-responses\`` 派生非空 `textProtocol`（保持跨出品方借用同格式接口的 `grok-4.7` 沿用连接默认）；若日后某非 Responses 家族在中转站也强制原生端点，未在 `resolveTextModelFact` 或 `relayOverrides` 扩充规则前仍会沿用连接默认 `providerKind` | 检查 `scripts/gen-model-facts.mjs:214` 派生判据及 `pnpm exec vitest run electron/agentLane/modelRequestParity.test.ts` |

### 4. 靶子独立性检查

- **靶子与实现是否同线**：旧靶子 `electron/agentLane/gpt6Responses.test.ts` 与 `electron/catalog/gpt6ResponsesUpgrade.test.ts` 在 2026-11-22 按「仅 Astra / Sol 走 Responses」写成，并把 `UNCHANGED_SIBLINGS = ["gpt-6.1-terra", "gpt-6-luna"]` 钉死为走 Chat 接口；`tests/fixtures/model-request-parity/requests.json` 与 `electron/catalog/apimartLatestContracts.test.ts` 同步把这两行锁在 `/v1/chat/completions`。
- **「修对了反而掉分」先例**：**有**——把 `gpt-6-luna` / `gpt-6.1-terra` 修去 `/v1/responses` 后，上述 4 组旧断言会立即报红，说明旧靶子把错误路径当成了正确基线。
- **独立外部尺子**：① PR `#1924` `#7843048445` 真实报错与切 `/v1/responses` HTTP 200 对照；② `@earendil-works/pi-ai` `1.10.0` 上游出品方数据表已将四行归入 Responses 协议组并给出各自 `thinkingLevelMap`；③ 独立单轮真上游实测回执 `docs/evidence/2026-12-18-gpt6-luna-terra-responses-r13/eval-single.json`（`scripts/eval-gpt6-luna-terra-responses-r13.ts --tier single`：`gpt-6-luna` 与 `gpt-6.1-terra` 各 1 次带 `reasoning.effort: "medium"` + `read_script` 工具调用直打 `/v1/responses` 返回 HTTP 200，`countsAsR13RealModel: true`）。因单次探针未做低高档效果对照，靶子不要求顺手打开这两行的多档推理菜单（`declareReasoning` 维持 `false`）。

### 5. 这一整块归谁（P0）

这一整块：内置文本模型的传输协议与推理能力从上游模型事实单源派生、全表统一投影进目录种子，并在升级与设置编辑时只读单源而不丢失声明。
归谁：上游能力与协议族归 `@earendil-works/pi-ai` `1.10.0` 出品方目录与接口组（`scripts/gen-model-facts.mjs:77` `resolveTextModelFact` 读取 `node_modules/@earendil-works/pi-ai/dist/providers/data/` + `electron/catalog/piOwnerMap.json:5`），生成真源归 `electron/shared/modelFacts.generated.ts:437,450`（`UPSTREAM_TEXT_MODEL_FACTS` / `declaredTextModelMeta`），种子投影归 `electron/catalog/apimartTexts.ts:283`（`APIMART_TEXT_MODELS`），存量修复与按键保留归 `electron/catalog/seedBuiltins.ts:408`（`reconcileModels`）与 `electron/catalog/modelDeclarationDefaults.ts:35`（`metaForUpsert`），请求解析归 `electron/ai/vendorModelConnection.ts:51,73`（`vendorModelConnection` / `nomiModelConfigFor`；APIMart 通用文本接口参考 `https://docs.apimart.ai/en/api-reference/texts/general/chat-completions`）。
我们哪里绕开了它：修前 `electron/catalog/piOwnerMap.json:5-24` 允许在 `api` 之外独立手填 `textProtocol`（只填 Astra / Sol、漏填 Terra / Luna），`scripts/gen-model-facts.mjs:102`（修前）未按 `(file, api)` 自动派生也未拒绝重复手填；`electron/catalog/apimartTexts.ts:150-170`（修前）仅对两行手调 `declaredTextModelMeta`，绕过了全表投影；`electron/agentLane/gpt6Responses.test.ts:41`（修前）用 `UNCHANGED_SIBLINGS` 把缺声明的错误路由固定为预期。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 保留 `piOwnerMap.json` 独立可选 `textProtocol`，只补填 `gpt-6-luna` / `gpt-6.1-terra` 的 `textProtocol` 并在 `apimartTexts.ts` 这两行补调 `declaredTextModelMeta`，把这两行从 `UNCHANGED_SIBLINGS` 移出 | 极小（改几行配置与测试数组） | **会继续出现**：`piOwnerMap.json` 仍允许 `piApi` 与 `textProtocol` 脱节，新增同组模型或同步上游升级时仍可能再次漏填、漏调 | 高（双源分叉与逐行遗漏照旧） | 不推荐 |
| 换一种做法 | **即分支 `fix/gpt6-luna-terra-responses-protocol` 的结构改造**：① 在 `scripts/gen-model-facts.mjs:77` `resolveTextModelFact` 按 `(file, api)` 单源派生 `textProtocol`（`piApi === \`${piProvider}-responses\`` 时派生 Responses 协议，跨出品方借用同协议组的 `grok-4.7` 仍为 `null`），并**物理拒绝** `piOwnerMap.json` 出现重复 `textProtocol`；② 同提交删净 `piOwnerMap.json` 手填 `textProtocol`；③ 在 `electron/catalog/apimartTexts.ts:283` 对 `textModels` 全表统一投影 `declaredTextModelMeta`；④ 删掉 `gpt6Responses.test.ts` 的 `UNCHANGED_SIBLINGS` 错误靶子，重录 `requests.json`（仅 Terra / Luna 10 条变更，其余 385 条逐字节不变），补齐 `piReasoningParity.test.ts` 全表协议检查与 Luna 剥声明反例 | 中（改生成器规则、清映射与测试基线、补单轮真上游实测） | **源头消灭此类分叉**：映射层面无法写出 `piApi` 与 `textProtocol` 矛盾的数据，种子层不再按行手接 `declaredTextModelMeta`；自建中转同名行不走内置种子，保持各自 `providerKind` | 低（唯一留白是未做低高档对照故维持 `declareReasoning: false`，不臆开多档推理菜单；经 `reconcileModels` 与 `metaForUpsert` 保留老用户已有推理设置） | **推荐（协调裁决：换一种做法收敛单源）** |
| 删掉 | 最小可删单位：从 `APIMART_TEXT_MODELS` 与 `piOwnerMap.json` 下架 `gpt-6-luna` 与 `gpt-6.1-terra`（老用户按 `modelRetirement.ts` 迁移或置为 `unlisted`） | 删两行配置与相关测试 | 不改生成器的话，`piOwnerMap.json` 双源与 `apimartTexts.ts` 逐行遗漏仍留在其余行上 | 高（损失创作者常用的低成本推理文本模型且未修根因） | 不推荐 |

### 7. 用户要权衡的核心

不需要产品方向取舍，直接按「换一种做法」把协议派生与种子投影收归单源并删除旧手填与错误基线测试；唯一诚实保留的边界是因真上游仅跑了单次工具回合而未做低高档对比，暂不默认打开 `gpt-6-luna` / `gpt-6.1-terra` 的多档推理菜单（已有推理设置的老目录升级后原样保留并切到 `/v1/responses`）。

## 特征测试清单（动结构前先锁住）

- `electron/agentLane/gpt6Responses.test.ts`（逃逸账本 `UX-20261218-gpt6-luna-terra-responses` 结账挂接的类检查：锁住四行在 `openLane` 多步推理+工具回放与 `callModelOnce` 单发都走 `/v1/responses`、未声明行不变、自建中转同名行不被名字劫持，以及「剥掉 `gpt-6-luna` 行声明后工具请求回退 `/v1/chat/completions` 时断言必红」的独立反例）
- `electron/catalog/gpt6ResponsesUpgrade.test.ts`（锁住存量行修复、设置页 `metaForUpsert` 按键保留、老目录已开推理但缺 `textProtocol` 经 `reconcileModels` 自愈并保留用户设置，以及真实 `v0.24.0` / `v0.24.1` 目录升级）
- `scripts/gen-model-facts.node-test.mjs`（锁住 `resolveTextModelFact` 按 `(file, api)` 派生 `textProtocol`、拒绝 `piOwnerMap.json` 重复手填 `textProtocol`，以及跨出品方借用协议组的 `grok-4.7` 维持 `null`）
- `electron/catalog/piReasoningParity.test.ts`（锁住 `UPSTREAM_TEXT_MODEL_FACTS` 与 `APIMART_TEXT_MODELS` 逐行协议与 `declareReasoning` 一致性）
- `electron/catalog/apimartLatestContracts.test.ts` 与 `docs/evidence/2026-12-18-gpt6-luna-terra-responses-r13/eval-single.json`（锁住四行 `protocolDoc` 与真实上游带推理和工具的 `/v1/responses` HTTP 200 回执）
- `electron/agentLane/modelRequestParity.test.ts` 与 `tests/fixtures/model-request-parity/requests.json`（锁住全表对拍：仅 `gpt-6-luna` / `gpt-6.1-terra` 10 条请求切到 `/v1/responses`，其余 385 条请求逐字节不变）
