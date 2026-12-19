# Arch Wave W0-B：上游模型事实代码生成、下架模型编译期闭环与 VendorAuthType / tryModel 可用性收口（设计卡）

> 📋 方案待拍板 · 状态由 docs-autosync 自动登记，作者请按实修改

```
改动名：Arch Wave W0-B（上游模型事实生成 + 下架后继闭环 + VendorAuthType 与 tryModel 收口）
线/负责人：arch-w0-b-builder
类别：[其他]（关联 200-PR 复盘 Proposal #7；不改界面布局，不碰花钱确认语义，不覆盖 #1905 的定价规格投影）
```

### 功能分类
- [ ] 新界面 / 改交互
- [ ] 花钱
- [ ] 长跑 / 可打断
- [x] Agent 行为
- [ ] 大数据量 / 画布 / 长列表
- [ ] 生成效果
- [x] 数据格式
- [ ] 新增功能 / 性能

## ★0 先查别人

- `electron/catalog/piReasoningParity.test.ts:30-49` & `docs/plan/2026-12-05-builtin-reasoning-levels.md` · 仓内半成品已把 18 行内置文本模型按出品方映射到 `node_modules/@earendil-works/pi-ai/dist/providers/data/*.json`，但 `PI_OWNER` 藏在测试文件里、`apimartTexts.ts:112-116` 仍手抄 `ASTRA_SOL_META.thinkingLevelMap`；同时第一方厂商表与第三方中转站可能存在真实差异 · **改了**：把 `PI_OWNER` 升格为声明式真源 `electron/catalog/piOwnerMap.json`（保留必须附实测证据的 `relayOverrides` 槽位），由 `scripts/gen-model-facts.mjs` 确定性生成只读 `electron/shared/modelFacts.generated.ts` 并接 `check:model-facts` 进 `gates:contracts`。
- `node_modules/@earendil-works/pi-ai/dist/providers/model-schema.d.ts`（`1.10.0`，PR `#1901` 已合入 `origin/main`）· 上游已导出 `MODEL_THINKING_LEVELS`、`THINKING_LEVELS`、`MODEL_INPUT_MODALITIES` 常量与 `ThinkingLevelMap` 形状 · **确认了**：不再在 `electron/shared/agentLane/laneContracts.ts`、`src/devlab/`、UI 适配层手抄思考档位字面量数组，改为从 `modelFacts.generated.ts` 直接派生 `ThinkingLevel` / `CapabilityFlag` / `GENERATED_THINKING_LEVELS`。
- `electron/shared/modelRetirement.ts`、`electron/catalog/seedBuiltins.ts:388`、`electron/ai/textBrainResolver.ts:114-191` & PR `#1800 → #1806` 复盘 · 实查发现两张分裂的退役表（`RETIRED_MODELS` 11 行摘行 vs `seedBuiltins.ts:388` `RETIRED_APIMART_TEXT_MODEL_KEYS` 3 行留 `unlisted`）；且 `textBrainResolver.ts#unavailableReason` 在模型已被摘除但供应商启用时误报 `vendor_disabled` 而非后继真实不可用原因或 `model_missing`；且 PR `#1800` 与 `#1806` 拆单导致窗口期老偏好被清成自动 · **改了**：将两张退役表合并进唯一 `RETIRED_MODELS`（加 `disposition: "prune" | "keep_unlisted"`），用生成的 `ActiveBuiltinModelRefForKind<K>` 在 TypeScript 编译期锁死每个下架条目的 `successor` 必须为现役同类内置模型或显式 `null`，修复 `textBrainResolver.ts#unavailableReason`，并在单测里按模态（文本 vs 媒体）覆盖后继可用、后继停用/无 Key、无后继三种迁移场景。
- `electron/shared/contracts/modelAccessCapabilities.ts:105`、`tests/ux/model-access-journeys/inventory.mjs:145` & 11 处 `VendorAuthType` 副本（含已漂移漏掉 `'query'` 的 `src/ui/onboarding/onboardingAuth.ts:5`）· `inventory.mjs` 通过 AST 读取 `modelAccessCapabilities.ts` 的 `export const VENDOR_AUTH_TYPES`，其余 11 处重复声明字面量联合/数组/三元分支 · **确认并改了**：保留 `modelAccessCapabilities.ts` 作为 `VENDOR_AUTH_TYPES` 唯一字面量真源，新增 `electron/shared/catalog/vendorAuth.ts` 统一导出 `VendorAuthType`、`VENDOR_AUTH_TYPES` 及规范化/默认鉴权助手，清理全部重复声明并修掉 `onboardingAuth.ts` 漂移。
- `electron/capabilityCore/modelOnboarding/tryModel.ts:173` & `electron/shared/modelAvailability.ts` · `tryModel.ts` 直接查 `!catalog.apiKeysByVendor[vendorKey]?.apiKey`，绕过唯一可用性主人 `deriveModelAvailability`，导致免鉴权本地模型（`authType: "none"`）被误拒，且无法区分 `vendor_disabled` / `model_disabled` / `credential_needs_resave` / `credential_locked` · **改了**：改为消费 `catalogModelAvailability(catalog, model)`（即 `createCatalogAvailability` → `deriveModelAvailability`），并登记进 `scripts/model-status-one-home.mjs` 的 `READERS` 永久守卫。
- 边界保护（PR `#1905` & `R5.1`）· 不改动 `electron/ai/onboarding/vendorPricePreview.ts`（保留 `#1905` `/api/pricing/model` 规格投影）；保留 `scripts/model-capability-matrix.mjs`（`R5.1` 官方能力矩阵门岗）完整独立运行。
- 出口：不涉及：本改动为架构单源收口（代码生成、类型约束、枚举去重、统一可用性判据），不新增、扩大或挪动挡人确认/阻断保护；`tryModel` 改为同源 `deriveModelAvailability` 后，免鉴权本地模型从误拦变为放行，其余不可用原因均给出明确 `nextAction` 出口。

## ★1 用户怎么用

当创作者使用内置文本模型调推理档位、升级到包含模型下架的新版本、或用接入/试跑工具验证新模型（含本地免鉴权模型）时，希望模型能力、退役过渡、认证方式与可用性判定在主进程与界面保持完全一致，以便不会出现「菜单显示关但上游照推理」「老偏好悄悄丢失或报错原因说谎」「本地免鉴权模型试跑被误报没填 Key」。

1. 升级 `@earendil-works/pi-ai` 或更新内置模型声明后，运行 `pnpm run gen:model-facts`，生成 `electron/shared/modelFacts.generated.ts`；未重生成时 `pnpm run check:model-facts`（进 `gates:contracts` 与推送前钩子）即刻报红。
2. `apimartTexts.ts`、`laneContracts.ts`、`laneModelProvider.mts`、`modelDeclaration.ts` 及 Agent UI 适配层消费生成的 `UPSTREAM_TEXT_MODEL_FACTS`、`GENERATED_THINKING_LEVELS`、`ThinkingLevel`、`CapabilityFlag`，不再手抄任何档位表。
3. 下架内置模型只在 `electron/shared/modelRetirement.ts` 登记一行，TypeScript 编译期强制 `successor` 指向现役同类内置模型或显式 `null`；文本偏好经 `textBrainResolver` + `assistantModelIdentity` 平滑过渡，媒体偏好经 `DefaultGenerationModelsSection` / `retiredModelChip` / `sameCapabilityAlternative` / `defaultNodeModelSelection` 如实呈现与一键切换或回退自动。
4. `electron/` 与 `src/` 所有认证方式统一从 `electron/shared/catalog/vendorAuth.ts`（转出 `modelAccessCapabilities.ts` 的唯一真源）导入；`onboardingAuth.ts` 恢复完整 4 种认证类型。
5. `tryModel` 通过 `catalogModelAvailability`（`deriveModelAvailability`）统一判定可用性，免鉴权模型正常试跑，停用/锁住/旧明文/缺 Key 返回精确可行动指引。

**不做 + 已知坑**：
- 不在本 PR 打开尚未付费低/高对照的 16 行对话模型推理菜单（仅保持 `gpt-6-astra` / `gpt-6.1-sol` `declareReasoning: true`，确保现有出网金样零漂移）；
- 不修改 `electron/ai/onboarding/vendorPricePreview.ts`（保留 `#1905` `/api/pricing/model` 规格投影）；
- 不修改 `R5.1` 官方能力矩阵门岗（`scripts/model-capability-matrix.mjs`）；
- 不改动 `electron/shared/videoCapabilities/` 目录布局（按复盘 Wave 1 决策避免低 ROI 搬家）。

**真实任务（2–3 条）**：
1. 真实旧版本目录升级（`tests/fixtures/old-user-data/curated/v0.24.1-apimart/model-catalog.json`）：跑 `applyBuiltinSeeds` + `selectTextModelCandidates` + 媒体节点旧数据（`retiredModelNodes.oldUser.test.ts`），确认老偏好与退役节点无损迁移。
2. 上游事实生成与漂移拦截：在仓库真实 `node_modules/@earendil-works/pi-ai@1.10.0` + 212 条现役内置模型上运行 `pnpm run check:model-facts`，验证零漂移与篡改必红。
3. 真实接入试跑回环（`acceptanceLoopback.test.ts`、`declaredProviderProduction.test.ts` + 新增 `tryModel` 可用性单测）：含 Bearer Key、免鉴权 `authType: "none"`、停用/锁定/旧明文凭据。

| 维度 | 目标 → 信号 → 指标 | 基线 → 目标 | 量具 |
|---|---|---|---|
| 主指标 | 上游事实/下架/认证/试跑可用性多源漂移 → 源码副本与门岗红灯 → 手写 `thinkingLevelMap` 副本、重复 `VendorAuthType` 副本、分裂退役表数量 | `1` / `11` / `2` → **`0` / `0` / `1`** | `pnpm run check:model-facts` + ESLint `model-facts-single-source` + `typecheck` |
| 质量指标 | 下架后继类型闭环与按模态迁移覆盖 → `tsc` + 模态矩阵单测 → 覆盖率 | 无编译期约束 / 未按模态覆全 3 场景 → **100% 编译期校验 + 文本/媒体 3 场景全覆** | `electron/catalog/modelRetirement.test.ts` + `electron/ai/textBrainResolver.test.ts` + `check:test-types` |
| 护栏指标 | 既有出网请求金样、老用户升级、R5.1 矩阵与 `model-access-journeys` 零回归 | 100% 绿 → **100% 绿** | `modelRequestParity.test.ts`、`apimartLatestContracts.test.ts`、`apimartTextMigration.test.ts`、`model-capability-matrix.node-test.mjs`、`tests/ux/model-access-journeys/inventory.test.mjs` |

- **★1b 连带界面**：不改动界面布局与文案键。Agent 模型菜单与钮上档位继续从 `LANE_THINKING_LEVELS` / `LaneThinkingLevel`（现直接指向生成的 `ThinkingLevel`）派生；默认生成模型设置区、画布退役芯片与失败卡继续只读唯一 `RETIRED_MODELS`；`tryModel` 在 `credential_missing` 场景保持原提示文案，新增 `vendor_disabled` / `model_disabled` / `credential_locked` / `credential_needs_resave` / `capability_incomplete` 的诚实可行动英文工具回执。
- **★1c 老用户**：
  - 真实旧数据 `tests/fixtures/old-user-data/curated/v0.24.1-apimart/model-catalog.json` 与 `apimartTextMigration.test.ts` 的 `deepseek-v3.1-250821` / `deepseek-v3.2-think` / `deepseek-v3.2` 升级行为逐字不变（`disposition: "keep_unlisted"` 仍只落 `unlisted: true` + `catalogLifecycle: "legacy"`，不删行、不覆写用户的 `enabled` 开关；`disposition: "prune"` 仍摘行及 `seed-` 路由、不动用户自建路由）。
  - 老用户存过的已下架文本偏好（如 `deepseek-v4-flash` / `gemini-3.5-flash`）在后继可用时落到后继，后继停用/无 Key 时 `textBrainResolver` 现在给出真实的 `model_disabled` / `credential_missing` 而非误报 `vendor_disabled`；老节点与默认媒体设置保持「展示已下线 + 一键换后继或走自动」，不静默改写用户节点。退回上一版仍可正常打开目录 JSON（未改落盘格式）。证据：`electron/catalog/apimartLatestContracts.test.ts`、`electron/catalog/apimartTextMigration.test.ts`、`electron/catalog/modelRetirement.test.ts`、`src/workbench/generationCanvas/store/retiredModelNodes.oldUser.test.ts`。

## ★2 谁说了算

- **上游模型事实（推理档位、`offToken`、输入模态、`relayOverrides`、现役内置模型表）**：唯一声明源 `electron/catalog/piOwnerMap.json` + `@earendil-works/pi-ai` + `applyBuiltinSeeds` → 生成唯一只读消费源 `electron/shared/modelFacts.generated.ts`（`scripts/gen-model-facts.mjs --check` 守漂移，ESLint `scripts/eslint-rules/model-facts-single-source.mjs` 禁手写 `thinkingLevelMap` 与档位数组）。
- **内置模型下架与后继**：唯一主人 `electron/shared/modelRetirement.ts`（`RETIRED_MODELS`、`retiredModelFor`，合并并删除 `seedBuiltins.ts` 的 `RETIRED_APIMART_TEXT_MODEL_KEYS`；后继类型受 `modelFacts.generated.ts` 的 `ActiveBuiltinModelRefForKind<K>` 编译期锁死）。
- **供应商认证方式枚举与默认推导**：唯一字面量真源 `electron/shared/contracts/modelAccessCapabilities.ts`（`VENDOR_AUTH_TYPES`），唯一跨进程消费入口 `electron/shared/catalog/vendorAuth.ts`（`VendorAuthType`、`isVendorAuthType`、`normalizeVendorAuthType`、`defaultVendorAuthTypeForProviderKind`；ESLint 禁外部重声明认证字面量联合）。
- **模型可用性（含 `tryModel`）**：唯一主人 `electron/shared/modelAvailability.ts#deriveModelAvailability`（主进程绑定 `electron/catalog/catalogModelAvailability.ts#catalogModelAvailability`；`tryModel.ts` 接入并纳入 `scripts/model-status-one-home.mjs` `READERS`）。
- **到点/未知与原则 2**：`offToken === undefined`（上游未声明如何关思考）在生成校验期视为「不知道怎么真关」，禁止 `declareReasoning: true`；`textBrainResolver#unavailableReason` 不再把缺失模型谎报为 `vendor_disabled`；`tryModel` 不再把免鉴权 `authType: "none"` 当作缺 Key。
- **门表证据**：`node scripts/door-map.mjs retiredModelFor`（5 扇消费门，全读同一 `RETIRED_MODELS`）、`node scripts/door-map.mjs deriveModelAvailability`（1 扇主绑定 `catalogModelAvailability.ts`）、`node scripts/door-map.mjs VENDOR_AUTH_TYPES`（3 扇读口）、`node scripts/door-map.mjs LANE_THINKING_LEVELS`（4 扇读口）。

## ★3 源头无错与单源演进

1. **源头无错（Impossible by Construction）**：
   - **T2 编译期代码生成 + 类型封口**：`electron/shared/modelFacts.generated.ts` 从 `pi-ai` 1.10.0 与 `applyBuiltinSeeds` 确定性生成 `ThinkingLevel`、`CapabilityFlag`、`UPSTREAM_TEXT_MODEL_FACTS` 与 `ACTIVE_BUILTIN_MODELS_BY_VENDOR_AND_KIND`。`RetiredModel` 使用按 `kind` 判别的联合类型 `RetiredModelOfKind<K>`，要求 `successor: ActiveBuiltinModelRefForKind<K> | null`，让「后继拼错 / 跨类 / 指向空气 / 指向另一个已下架模型 / 忘记填后继」在 `tsc` 编译期物理造不出来。
   - **T1 物理删旧**：删除 `apimartTexts.ts` 的手写 `ASTRA_SOL_META`、删除 `seedBuiltins.ts` 的第二张退役表 `RETIRED_APIMART_TEXT_MODEL_KEYS`、删除 `piReasoningParity.test.ts` 的私有 `PI_OWNER` 副本、删除 11 处重复 `VendorAuthType` 字面量声明与重复判断、删除 `tryModel.ts:173` 的手写 `apiKeysByVendor` 检查。
   - **T3 编码期静态拦截**：独立模块化 ESLint 规则 `scripts/eslint-rules/model-facts-single-source.mjs`（`eslint.config.mjs` 仅 1 行导入 + 1 行展开）在编辑期和 `lint:changed` 拦截非生成文件手写 `thinkingLevelMap` 对象字面量、重复 `VendorAuthType` 字面量联合/数组、以及重复思考档位数组。
2. **仓库内单源演进**：
   - 延续 `docs/plan/2026-12-05-builtin-reasoning-levels.md` 与 `docs/engineering/direction-checks/2026-12-13-pr-200-retro.md` Proposal #7 方向，直接将测试期比对升级为编译期单一生成源并删除旧副本，不留双轨 fallback。

## ★4 全状态

- **空 / 未配置**：未在 `piOwnerMap.json` 启用 `declareReasoning` 的对话行不声明推理，菜单不出现「推理」行；`tryModel` 遇到无 Key 返回 `needs_input` 并指引 `connect_provider` / `set_key`；媒体默认设置无可用模型时展示去接入供应商。
- **加载**：纯编译期生成静态常量与同步纯函数，无新增异步加载态。
- **成功**：`gpt-6-astra` / `gpt-6.1-sol` 推理档位与 `pi-ai` 逐档一致；退役偏好有可用后继时文本平滑切到后继、媒体提供一键切换按钮；免鉴权模型通过 `tryModel` 可用性闸正常试跑。
- **失败 / 能力不可用**：
  - 上游 `pi-ai` 变更或手改 `piOwnerMap.json` 未重生成 → `check:model-facts` 红灯并打印 `pnpm run gen:model-facts` 修复命令；
  - `relayOverrides` 缺实测证据或日期 → `gen-model-facts` 立即拒生成；
  - 下架模型后继停用/无 Key/无后继 → 文本返回真实 `TextModelUnavailableReason`（`model_disabled` / `credential_missing` / `model_missing`）且 UI 清除无效偏好；媒体展示退役提示并回退自动或「换个模型」；
  - `tryModel` 遇到 `vendor_disabled` / `model_disabled` / `capability_incomplete` / `model_unpublished` / `credential_missing` / `credential_needs_resave` / `credential_locked` → 均返回 `ok: false, code: "needs_input"` 与对应下一步动作。
- **取消中 / 过期**：不涉及新异步任务或会话过期状态，维持现状。

## 5 中途表 · 6 外部数据 · ★7 性能 · 8 真实条件

- **5 中途表**：不涉及长跑/可打断/付费确认状态机变更，维持现状。
- **6 外部数据与失败**：唯一外部来源为上游 `@earendil-works/pi-ai` 包内 provider JSON 与 schema 导出；若中转站实际行为与第一方表偏差，仅允许通过 `piOwnerMap.json` 的 `relayOverrides`（必填 `evidence` + `checkedAt`）显式声明覆盖，禁止绕开生成源手写。
- **★7 性能**：不适用：纯编译期代码生成（< 1s）与静态类型/常量去重，零新增运行时计算或 UI 渲染路径。
- **8 真实条件**：本机 macOS 实跑真 `node_modules/@earendil-works/pi-ai@1.10.0` 生成检查、真实 `v0.24.1-apimart` 老用户夹具升级、真实 loopback 试跑测试；Windows / 真付费：`unverified`（无 UI 布局变更、不新增收费路径）。
- **拍板图清单**：不适用：本次不新增或改动任何用户可见界面元素与布局。

## ★9 验收与回滚

实现自验清单（动手前定，反例 → 预期结果 → 证据）：

| 项 | 反例 | 预期结果 | 证据 |
|---|---|---|---|
| 1. 生成漂移守卫 | 改动 `piOwnerMap.json` / `relayOverrides` 缺证据 / 篡改生成文件 | `check:model-facts` 必红；合法重生成全绿 | `scripts/gen-model-facts.node-test.mjs` + `pnpm run check:model-facts` |
| 2. 禁手写 ESLint 规则 | 在生产文件手写 `thinkingLevelMap: { ... }`、重声明 `'none' \| 'bearer' \| 'x-api-key'`、手抄 7 档思考数组 | `model-facts-single-source` 必红；合法生成源与合法消费者全绿 | `scripts/eslint-rules/model-facts-single-source.node-test.mjs` |
| 3. 下架后继编译期闭环 | `@ts-expect-error` 指向不存在模型 / 错 vendor / 错 kind / 已下架模型 / 省略 `successor` | `tsc` 编译报错；全部现役下架表编译通过 | `electron/catalog/modelRetirement.test.ts` + `check:test-types` |
| 4. 按模态下架迁移闭环 | 文本（`textBrainResolver` + `assistantModelIdentity`）与媒体（`DefaultGenerationModelsSection` / `retiredModelChip` / `sameCapabilityAlternative` / `defaultNodeModelSelection`）分别覆全：后继可用、后继停用/无 Key、无后继（`successor: null`）；另核 `keep_unlisted` 3 行不删行 | 文本后继停用/无 Key 报真因不谎报 `vendor_disabled`；媒体各路径不崩溃不静默改节点；`keep_unlisted` 保留用户启用态 | `electron/catalog/modelRetirement.test.ts`、`electron/ai/textBrainResolver.test.ts`、`electron/catalog/apimartTextMigration.test.ts`、`src/workbench/settings/retiredMediaModelMigration.test.tsx` |
| 5. `VendorAuthType` 单源 | `onboardingAuth.ts` 恢复支持 `'query'` 完整 4 值；所有 11 处副本清除 | 0 重复字面量声明；`inventory.test.mjs` 与 `onboardingAuth.test.ts` 全绿 | `electron/shared/catalog/vendorAuth.test.ts`、`src/ui/onboarding/onboardingAuth.test.ts`、`test:model-access:inventory` |
| 6. `tryModel` 同源可用性 | 免鉴权 `authType: "none"` 模型试跑；停用 vendor/model、旧明文 key、锁定 key、缺 key | 免鉴权放行；其余按 `deriveModelAvailability` 精准返回 `needs_input` 与对应 `nextAction` | `electron/capabilityCore/modelOnboarding/tryModelAvailability.test.ts` + 既有 `tryModel*.test.ts` |
| 7. 保留边界 | 不碰 `vendorPricePreview.ts`；`R5.1` 矩阵独立通过；出网金样零漂移 | 全绿 | `modelRequestParity.test.ts`、`scripts/model-capability-matrix.node-test.mjs` |

回滚：`git revert` 本 PR 的合并提交即可完整回退生成文件、单源封装、ESLint 规则与单测，不涉及持久化数据结构变更。
