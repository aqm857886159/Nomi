# 方向检查：零参数请求体静默跳过参考护栏（RW）

**这一处的全图在哪**：交接处见 `docs/engineering/concept-owners/generation.headless-reference-key-projection.json`（`electron/catalog/referenceReachability.ts`、`electron/catalog/taskParamsGuard.ts` 与 `electron/shared/generationLowering/`）。引擎 A（`electron/runtime.ts:331`）与引擎 B（`electron/capabilityCore/apimartGenerationProvider.ts:236`）在发请求前都经 `taskParamsGuard.ts` 的第三闸核「连上的参考到底发不发得出去」；渲染层参考槽收窄与门禁共用 `referenceReachability.ts` 的 `modeSlotReach`。

### 0. 一句话根因

第三闸和槽承载力判据把「没有可检请求体（`undefined` / `null`）」与「有可检请求体但没引用任何 `{{request.params.*}}`（如 `{ model: "{{model.modelKey}}", prompt: "{{request.prompt}}" }`）」混成同一个早退条件 `referencedKeys.length === 0`，导致明确不含任何参考位的模板静默放行、丢弃参考图并照常计费。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 自定义 / 极简中转模板 `{ model: "{{model.modelKey}}", prompt: "{{request.prompt}}" }` 附参考图仍成功发包计费 | `electron/catalog/taskParamsGuard.ts:32` 见 `referencedKeys.length === 0` 直接返回 `[]`，跳过所有携带参考的核对 | 把「不可检」与「确认零参数」混为一谈 |
| UI 参考槽收窄对纯静态 / 零参数模板放行成 `["full", "full"]` | `electron/catalog/referenceReachability.ts:66` 见 `referenced.size === 0` 返回全 `"full"`，与「确知没有任何参考位」相反 | 同一混用口径复制到UI收窄侧 |
| `imageEditGuardRefusal` 仅用 `typeof effectiveBody !== "undefined"` 判断是否进入第三闸 | 显式传入 `null` 时不会按「无请求体」跳过 | `undefined` 与 `null` 口径不一致 |

### 2. 为什么这一类会一直出现

历史代码为了避免误伤 `multipart` / `process` / `customCall` 这类没有 HTTP `body` 模板的接入方式，用了 `referencedKeys.length === 0` 作为「看不清就放行（fail-open）」的代理判据。但它同时命中了两件语义相反的事：
- `createBody === undefined || createBody === null`：真的没有可检请求体（无证据，应放行）；
- `createBody` 是对象/模板且 `referencedKeys.length === 0`：请求体白纸黑字没有引用任何 `{{request.params.*}}`（有确凿证据表明携带的参考一定进不了请求体，应拒发且零扣费）。

#### 三条体验铁律

落在 **⑫ 点了=以为的**：创作者连了参考图并点生成，以为这次生成会按参考图出结果（或发不出时明确拒发并说清原因）；旧代码静默把参考图丢掉并照常发包计费，直接违反「点了=以为的」。⑩、⑪ 在本缺陷中不适用（UI 层同时随 `modeSlotReach` 收口为 `"none"`，保持单判据一致）。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 任何仅含 `{{model.modelKey}}` 与 `{{request.prompt}}` 的自定义模板带参考图/首尾帧/视频/音频仍会静默退化成纯文生并计费 | 在 `electron/catalog/unreachableReferences.test.ts` 对 `{ model: "{{model.modelKey}}", prompt: "{{request.prompt}}" }` + 任意参考族运行断言，修复前返回 `[]` |
| 同一模板在 UI 中仍把所有参考槽误标为 `full`，引导用户连线后再在发送前或上游失败 | 在 `electron/catalog/referenceReachability.test.ts` 对 `{ model: "x" }` 跑 `modeSlotReach`，修复前返回 `["full", "full"]` |
| 含 `{{request.params.size}}` 的模板会拒发，不含它的更小模板却反而放行（单调性破缺） | 对比 `sizeOnlyBody` 与 `zeroParamBody`，修复前前者拦、后者漏 |

### 4. 靶子独立性检查

- 旧单测 `unreachableReferences.test.ts:59-61` 与 `referenceReachability.test.ts:78` 曾把 `{ model: "x" }` 钉成「放行 / 全 `full`」，那是把混用代理判据写进了旧期望，属于靶子本身错了。
- 本次同步翻转这两条旧期望，并新增「不可检请求体（`undefined` / `null`）仍放行」与「零参数可检模板带参考拒发、不带参考放行」正反对照，确保修复不会误伤 `multipart` / `process` / `customCall` 与纯文生请求。
- 已核全量内置目录审计（`ff44ca475f`）：346 条内置映射中 `noBody = 12`、`zeroRef = 0`，零条内置映射被误伤。`electron/catalog/antigravityCatalog.ts:22` 不在 `applyBuiltinSeeds` 中，按运行态动态生成：其 `text_to_image` 模板为 `{ prompt: "{{request.prompt}}" }`（带参考时应拒发），`image_edit` 模板含 `reference_images: "{{request.params.reference_images}}"`（不受影响）。

### 5. 这一整块归谁（P0）

这一整块：发送前与 UI 收窄共用的「这条映射的请求体到底带不带得动本次参考素材」可达性判据。
归谁：我们自己的唯一判据主人——发送前拦截归 `electron/catalog/taskParamsGuard.ts:26`（`unreachableReferenceLabels` / `imageEditGuardRefusal`），UI 与门禁承载力归 `electron/catalog/referenceReachability.ts:63`（`modeSlotReach`）。
我们哪里绕开了它：`electron/catalog/taskParamsGuard.ts:32` 与 `electron/catalog/referenceReachability.ts:66` 用 `referencedKeys.length === 0` / `referenced.size === 0` 代替 `createBody === undefined || createBody === null` 做 fail-open，把「确定零参数」漏出了唯一判据。

**成熟实现对照（必填）**

- **L1（通用参数与模板校验）**：与 RFC 9457（https://www.rfc-editor.org/rfc/rfc9457.html ）及 axios 错误传递（https://github.com/axios/axios/blob/v1.x/lib/core/AxiosError.js ）一致，结构化区分「缺失/不可检（absent/unknown）」与「存在但空集（present-empty）」，禁止用派生数组长度 0 充当「未提供」信号。
- **L2（多供应商 AI 网关）**：Vercel AI SDK 的错误与能力契约（https://github.com/vercel/ai/blob/main/packages/provider/src/errors/ai-sdk-error.ts ）只在能力显式未声明时报错，不会在模板明知不消费输入时静默丢弃用户媒体附件并计费。
- **L3（UI 能力收窄）**：UI 槽位与发送闸门共用同一个 `modeSlotReach` 判据，不在渲染层另写一套特判。
- 领域约束：Nomi 独有「创作者连线参考图 + 渠道自定义 JSON 模板 + 按镜头扣费」的组合，通用 HTTP 客户端不理解「丢参考后静默成功扣费」这一业务语义，因此在领域唯一判据处收口。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在 `runtime.ts` / 引擎 B 外层再补一层「零参数模板检查」 | 双份判据，UI 收窄仍漂移 | 会：新入口或 `modeSlotReach` 仍按 `size === 0` 放行 | 漂移加剧 | 否 |
| 换一种做法 | 在唯一判据 `taskParamsGuard.ts` 与 `referenceReachability.ts` 把 fail-open 精确收窄为 `createBody === undefined \|\| createBody === null`，并将 `referenced.size === 0` 明确归为拒发 / `none` | 需翻转 2 条钉住旧漏洞的单测并补齐反例 | 不会：可检体零参数与可检体仅 `size` 走同一条集合包含判定，无第二口径 | 已核内置 346 条映射 0 误伤；`multipart`/`process`/`customCall`（`undefined`/`null`）仍放行 | 是 |
| 删掉 | 删除 fail-open 分支（连 `undefined` / `null` 也拒发） | 较小 | 会误伤全部无 `body` 的 `multipart`、`process` 与 `customCall` 渠道 | 高：破坏已知真机跑通通道 | 否 |

### 7. 用户要权衡的核心

宁可在明确没有参考位的模板上零扣费拒发并说清原因，也绝不把创作者连上的参考图静默丢掉还照常花钱。

## 特征测试清单（动结构前先锁住）

- `electron/catalog/unreachableReferences.test.ts`（已翻转旧漏洞断言，新增零参数模板 × 5 种参考族、`sizeOnly` 对照、`undefined`/`null` 放行）
- `electron/catalog/referenceReachability.test.ts`（已翻转 `{ model: "x" }` 为 `["none", "none"]`，新增 `undefined`/`null` → `["full", "full"]`）
- `electron/runtime.referenceSelection.test.ts`（引擎 A：零参数模板带参考拒发且 0 HTTP 请求，纯文生照常发 1 次）
- `electron/capabilityCore/apimartGenerationProvider.test.ts`（引擎 B：零参数模板带参考发送前拒发且 0 HTTP 请求，纯文生照常发 1 次）
- `electron/providerAdapter/relayConformanceShapes.integration.test.ts`（`multipart` / `process` 形状不误伤）
