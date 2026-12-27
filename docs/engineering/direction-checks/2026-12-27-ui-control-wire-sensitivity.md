# 方向检查：界面能选的每个模型参数，发出去的请求必须真跟着变（U018–U023）

**这一处的全图在哪**：`docs/plan/2026-06-24-model-param-consistency-invariant.md`（交接处表外；`LAW11-EMPTY-INPUT` 结账挂铁律 ⑪ `tests/experience-laws/parameterReachability.test.mjs`，全目录灵敏度挂 `electron/parity/uiControlWireSensitivity.contract.test.ts`）。涉及自写登记条目：`send-cost-public-estimate`。

### 0. 一句话根因

UI 控件可见性（`isEmptyInputControl`）靠启发式乱隐藏无默认值输入框，而 `paramConsistency.test.ts` 把 `paramMap.drops` 当成「已覆盖」，导致大量档案控件要么在界面消失，要么改了参数却在 wire 层被静默丢弃或错发（含 Fal Kling V3 Pro 关声效仍按带声效扣 150% 费用）。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| U023 Fal Kling V3 Pro 关声效多扣 50% | `falOfficial.ts` `drops: ["sound"]` 丢弃声效参数，Fal 默认 `generate_audio: true` | `paramMap.drops` 静默丢弃 UI 控件 |
| U018 32 个无默认值/占位符控件消失 | `parameterControlModel.ts` `isEmptyInputControl` 误杀歌词/种子/BPM 等真实输入框 | 启发式藏控件 |
| U019 Fal Seedream / U020 Fal GPT Image 2 / U022 KIE 可灵 | 转换器忽略 `resolution` 或 `drops` 丢弃 `size`/`resolution`/`mode` | 控件与 wire 映射脱节 |
| U021 Fal Seedance 2.5 默认 `adaptive` | 档案默认 `adaptive`，Fal 只认 `auto` | 跨渠道未用 `vendorParams` 分化 |
| 契约新抓 Fal Gemini Omni `seed`、Fal Hi3D `requestType`/`face` + `cfg_scale` 被覆写 | `paramMap.drops` 遮盖死控件、`taskParams.ts` 覆写 `extras.cfg_scale`、清空可选数字透传 JSON `null` | 缺少「全目录改控件→报文必变」守卫 |

### 2. 为什么这一类会一直出现

- 旧测试只查「键有没有被 body、paramMap 或 `drops` 提到」，把 `drops` 视作合法覆盖，等于允许「界面摆着选项、发出去永远扔掉」。
- 落在铁律 ⑪（能选到）与 ⑩（说的 = 摆的）：既要每个非 plumbing 控件真能在 UI 选到，也要每次切换选项后编译出的真实 HTTP 报文确实跟着变且不含非法词或 `null`。

### 3. 什么会证明这次判断错了

| 出现什么就算判断错了（含不改结构会冒出的下一个） | 谁来发现：哪条回归用例或日巡条件 |
|---|---|
| 以后新接模型或渠道再靠 `paramMap.drops` 留死控件、或转换器漏读某个输入键 | `electron/parity/uiControlWireSensitivity.contract.test.ts` 全目录遍历每个内置 HTTP 模型每个 UI 控件，当场红 |
| 新增无默认值输入框被 UI 藏掉 | `tests/experience-laws/parameterReachability.test.mjs` 棘轮 `knownGaps: []` 当场红 |

### 4. 靶子独立性检查

- 新守卫不写死单条模型样例，而是直接从 `applyBuiltinSeeds` + `MODEL_ARCHETYPES` + `buildDynamicControls` + `buildProfileHttpRequest` 端到端枚举全目录全部内置 HTTP 模型与全部 UI 控件，实测即抓出除 U018–U023 外的 5 个未知死控件（Fal Gemini Omni 1.1 `seed` ×3、Fal Hi3D v3.0 `requestType`/`face`）。
- 盲区：离线契约测试不直接向供应商实发付费请求，付费端点字段以官方文档核对为准。

### 5. 这一整块归谁（P0）

这一整块：模型参数从档案声明、UI 控件投影到各供应商 HTTP 报文与数量计价（含 `send-cost-public-estimate`）。
归谁：档案与渠道分化归 `electron/shared/modelArchetypes/` 与 `electron/shared/videoCapabilities/`，UI 投影归 `src/workbench/generationCanvas/nodes/controls/parameterControlModel.ts:506`，报文编译归 `electron/catalog/paramTranslate.ts:360` 与 `electron/catalog/taskParams.ts:421`，数量计价归 `electron/ai/onboarding/vendorPriceRequest.ts:285`（`send-cost-public-estimate`）。
我们哪里绕开了它：`falOfficial.ts` 与 `kieKling.ts` 用 `paramMap.drops` 绕开 `vendorParams`；`parameterControlModel.ts:506` 用 `isEmptyInputControl` 启发式吞控件；`taskParams.ts:426` 用 `request.cfgScale` 覆写 `extras.cfg_scale`；`vendorPriceRequest.ts:288,357` 只认 `n`/`count` 漏了 `num_images`。

**成熟实现对照（必填）**

| 层 | 谁 | 怎么避免 | 我们用上的 |
|---|---|---|---|
| L1 标准 | JSON Schema / OpenAPI (`https://spec.openapis.org/oas/v3.1.0`) | 表单控件与请求体校验共用同一 schema，不声明无法发送的字段 | 各渠道差异直接用 `vendorParams` 声明，删除 `paramMap.drops` 遮丑 |
| L2 开源客户端 | fal-js (`https://github.com/fal-ai/fal-js/blob/main/libs/client/src/request.ts`)、ComfyUI_frontend (`https://github.com/Comfy-Org/ComfyUI_frontend/blob/main/src/composables/node/useNodePricing.ts`) | 节点控件直接映射到 `input`，价签直接读取节点实际输出数 | 控件与 wire 1:1 对齐，`num_images` 统一接入确认卡与 `send-cost-public-estimate` |

`send-cost-public-estimate` 保留自写的领域约束：Nomi 按创作者选中镜头、渠道与批量输出张数在发请求前做离线估算（含本地自定义单价与多供应商计费规则），无现成通用库覆盖全部视频/图片模型计价表；预计 2027-03 价格快照与计价器重构时统一收口为单一声明式计价规格。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 只补 U023 一条 `generate_audio`，其余继续留 `drops` | 改动小 | 会：每个新渠道继续靠 `drops` 制造死控件 | 反复漏修多扣钱 | 否 |
| 换一种做法 | 删 `isEmptyInputControl` 与死 `drops`，按渠道用 `vendorParams` 单源对齐，并加全目录「改 UI 控件→请求体必变」契约测试 + `num_images` 统一计价 | 改动 40 余文件含站点/快照刷新 | 不会再从死控件/静默丢弃冒出；剩余风险是供应商线上改字段，需对照官方文档 | 改动面中等，已全套单测和门岗验绿 | **推荐** |
| 删掉 | 删掉 Fal/KIE 渠道高级参数控件 | 创作者无法调画质/声效/尺寸 | 不会，但违背 R5.1 官方能力全露 | 体验倒退 | 否 |

### 7. 用户要权衡的核心

无负面权衡：Fal Kling V3 Pro 默认关声效立即省下 33% 费用，界面上每个可见参数改了都真实生效。

## 特征测试清单（动结构前先锁住）

- `electron/parity/uiControlWireSensitivity.contract.test.ts`（新增全目录红转绿守卫）
- `tests/experience-laws/parameterReachability.test.mjs`（铁律 ⑪ 棘轮 0 缺口）
- `electron/parity/klingSoundOldNode.test.ts`（老项目里可灵 3.0 的声音开关 `sound`：KIE、fal 两家 × 文生、图生 × 开、关，看真发出去的那个字段）
- `electron/catalog/vendorWireDriftFixes.test.ts`、`electron/catalog/paramConsistency.test.ts`、`electron/catalog/falLoopback.integration.test.ts`、`electron/parity/paramValueType.parity.test.ts`、`src/workbench/generationCanvas/runner/referenceSentWithinInUse.property.test.ts`
