# RW · 节点目录身份单源收口（2026-12-06）

**这一处的全图在哪**：表外（`docs/engineering/seams.json` 未单列「节点目录身份」交接处；仅有零散前缀落入 `archetype-panel-request` 与 `result-to-project`，概念登记在 `docs/engineering/concept-owners/generation.parameter-reference-contract.json`）。全链路：节点持久化身份唯一读口 `electron/shared/contracts/parameterReferenceContract.ts:46-52`（`parameterReferenceModelIdentity`）→ 连线与档案准入 `electron/shared/canvas/edgeAdmission.ts:122-132`（`archetypeForNode`）→ 图层分离生成框 `src/workbench/generationCanvas/nodes/layerSplitComposerState.ts:119-128`、参数面板与变体解析 `src/workbench/generationCanvas/nodes/controls/parameterControlModel.ts:231-249` / `archetypeMeta.ts:257-260` → 预估价格 `src/workbench/generationCanvas/spend/planCostEstimate.ts:67-73` → 花钱确认 `src/workbench/generationCanvas/spend/spendConfirm.ts:29-39,209-216` → 参考解析与目录派发 `src/workbench/generationCanvas/runner/generationReferenceResolver.ts:274`、`catalogTaskResolve.ts:100-146`。

## 触发

- `node scripts/fix-churn.mjs` 对当前改动集合报多处 14 天热点命中：`electron/shared/canvas/edgeAdmission.ts`（目录 14d 第 3 个 fix）、`src/workbench/generationCanvas/nodes/controls/archetypeMeta.ts` 与 `parameterControlModel.ts`（目录 14d 第 3 个 fix）、`src/workbench/generationCanvas/runner/catalogTaskResolve.ts`（文件 14d 第 4 个 fix）、`src/workbench/generationCanvas/spend/spendConfirm.ts`（目录 14d 第 5 个 fix），并命中 4 个 14 天概念计数；同源前案为 `docs/fixes/2026-10-27-first-gate-full-model-identity.root-cause.json`。未命中任何 `self-written.json` 监视条目。

## 动作

停止在下游继续打特例补丁 → 先用跨阶段对拍测试钉住「预估、准入、参考、花钱确认、实际出站」一致现状 → 按本复盘收口；**结论：换一种做法（源头同核单源收口 + 删掉多处并行字段读取）**（不沿原方向在单个下游补字段回落）。

### 0. 一句话根因

同一个已保存画布节点「此刻选了哪家、哪个目录模型」没有强制唯一的读取核，各下游消费者各自手写字段子集与优先级链，导致只带旧字段或旧字段与规范字段并存的节点在不同阶段解析出不同模型身份。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `2026-10-27`（`2026-10-27-first-gate-full-model-identity`） | 门禁手拼缩水版模型身份，丢掉后续扩展的能力契约字段 | 多处手拼身份、各自裁字段 |
| `b4b0f33f9` / `40f413bf6`（11-24） | `catalogTaskResolve.ts` 与 `spendConfirm.ts` 随付费恢复及图生视频交接连续局部修补 | 同一身份面多点分散补丁 |
| `c7449c9a4` / `de69d866d`（12-05 / 12-06） | 修模型类型错配与 Comfy 数组参考槽位，仅收口参数槽位契约、未收敛节点模型寻址读口 | 契约只收槽位、未收身份读口 |
| 本案（`2026-12-06-node-model-identity-parity`） | `edgeAdmission.ts:125-129` 只读 `modelKey`/`modelVendor`，`generationReferenceResolver.ts:274` 只读 `modelVendor`/`vendor`，`archetypeMeta.ts:259` 只传 `meta?.modelKey`，`layerSplitComposerState.ts:121-126` 自调 `resolveModelArchetype` 且漏旧字段，而 `catalogTaskResolve.ts:100-115` 识别旧字段 `videoModel`/`imageModel`；同一旧 Seedance 节点派发有档案、连线与参考却无档案/无模式 | 多处并行手写身份优先级 |

### 2. 为什么这一类会一直出现

- **历史表示叠加**：早期节点持久化 `imageModel` / `videoModel` / `imageModelVendor` / `videoModelVendor` / `vendor`，规范化后新增 `modelKey` / `modelVendor` 与别名 `modelAlias`，且老项目不重写原样打开。
- **读口未收成单源**：`parameterReferenceModelIdentity`（`electron/shared/contracts/parameterReferenceContract.ts:46-52`）此前仅被参数参考槽与合同读口使用，控制面板、连线准入、图层分离状态、参考解析、估价、付费确认、目录派发各自复制四键优先级或只取其中两个键；每次遇到老存档或切模型残留旧字段，就在撞墙处补一两个键。
- **体验铁律落点**：**⑩ 说的=摆的**（节点面板/估价/参考模式展示的模型与实际提交的必须是同一目录身份，不能派发认出 Seedance 2.5 而参考/连线却失配）；**⑪ 能选到**（各入口解析同一老节点必须得到同一目录地址）；**⑫ 点了=以为的**（点击生成时的付费提示与真正扣费/出网的供应商和模型必须一致）。

### 3. 不改结构的话，接下来会冒出什么（2–3 个可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 1. 若只在 `edgeAdmission.ts` 补读取 `videoModel`，`generationReferenceResolver.ts:274` 仍漏读 `videoModelVendor`/`imageModelVendor`，旧 ComfyUI 节点在残留 `archetype` 时会被误走内置档案上传分支 | `pnpm vitest run electron/ai/onboarding/pricePreviewMatchesSubmittedWire.test.ts`（`keeps flat upload references for a legacy ComfyUI vendor` 用例） |
| 2. 若保留 `catalogTaskResolve.ts` 本地 `metaVendor`/`metaModelKey` 与 `parameterControlModel.ts` 本地四键链，后续一旦调整优先级或增加字段，估价预览与实际派发将再次分裂 | `pnpm vitest run electron/ai/onboarding/pricePreviewMatchesSubmittedWire.test.ts src/workbench/generationCanvas/runner/catalogTaskResolve.test.ts` |
| 3. 仓库内 `src/workbench/generationCanvas/agent/canvasWriteTarget.ts:84-85,230-231` 仍手写四键数组；若不纳入同一单源读口，Agent 写画布前置证据会在旧节点上与画布/运行时分叉 | 检查 `grep -rn "imageModelVendor\|videoModelVendor" src/ electron/ --include="*.ts"`，核对剩余直接读取点 |

### 4. 靶子独立性检查

- 此前各测试分片独立：`edgeAdmission.test.ts` 只测节点 `kind` 矩阵，`parameterControlModel.test.ts` 只测控件解析，`spendConfirm.test.ts` 只测 ETA 与确认文案，没有锁住「同一节点从估价预览到真实出站 HTTP body」的全链路身份一致。
- 本次新增独立跨层靶子 `electron/ai/onboarding/pricePreviewMatchesSubmittedWire.test.ts`，沿真实 `optionForNode → estimateNodePrice → priceRequest → priceQueryFromRequest → archetypeForNode → resolveGenerationReferences → buildCatalogTaskRequest → mintSpendGrant → runTask` 链路断言出网 HTTP body 与积分支出一致，覆盖纯旧字段、规范字段与冲突旧字段并存、以及旧 ComfyUI 供应商残留档案三种形状，不存在「改测试凑修补」的问题。

### 5. 这一整块归谁（P0）

这一整块：已保存画布节点在连线准入、档案/变体/参考解析、参数控件、估价预览、花钱确认与目录派发全链路中的目录模型与供应商身份解析。
归谁：electron/shared/contracts/parameterReferenceContract.ts:46-52（`parameterReferenceModelIdentity` 唯一读口；概念登记在 `docs/engineering/concept-owners/generation.parameter-reference-contract.json`，仅针对 Nomi 节点持久化模型身份，无第三方库可代劳）。
我们哪里绕开了它：修改前 6 处入口各自绕开 `parameterReferenceModelIdentity`——`electron/shared/canvas/edgeAdmission.ts:125-129` 只读 `modelKey`/`modelVendor`；`src/workbench/generationCanvas/nodes/controls/archetypeMeta.ts:259` 直读 `meta?.modelKey`；`src/workbench/generationCanvas/nodes/controls/parameterControlModel.ts:238-249`（`nodeSelectedModelAddress`）与 `src/workbench/generationCanvas/runner/catalogTaskResolve.ts:100-115`（`metaVendor`/`metaModelKey`）各自复制四键优先级链；`src/workbench/generationCanvas/nodes/layerSplitComposerState.ts:121-126` 自调 `resolveModelArchetype` 且漏旧字段；`src/workbench/generationCanvas/runner/generationReferenceResolver.ts:274` 只读 `modelVendor`/`vendor`；`src/workbench/generationCanvas/spend/spendConfirm.ts:32-36,210-214` 重复手写供应商回落链（此外 `src/workbench/generationCanvas/agent/canvasWriteTarget.ts:84-85,230-231` 仍残余未收口的四键列表）。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 只在 `edgeAdmission.ts` 和 `generationReferenceResolver.ts` 局部补读 `videoModel`/`videoModelVendor` | 改几行，最小 | 会。6 处分散优先级继续各自演进，下一次改字段顺序或加入口仍会分叉 | 同类第 5 次复发 | 否 |
| **换一种做法（推荐）** | **源头同核单源收口 + 删掉并行字段读取**：由当前交付线在本 PR 一次性将 `edgeAdmission.ts`、`archetypeMeta.ts`、`parameterControlModel.ts`、`catalogTaskResolve.ts`、`generationReferenceResolver.ts`、`spendConfirm.ts` 全部收口到 `electron/shared/contracts/parameterReferenceContract.ts:46-52` 的 `parameterReferenceModelIdentity`（`layerSplitComposerState.ts` 直接复用 `archetypeForNode`），删掉 `metaVendor`/`metaModelKey` 与重复手写链；后续将 `canvasWriteTarget.ts` 两处同收。属 Nomi 领域契约，无现成库可接 | 改 7 个消费文件 + 1 个契约默认参数 + 补全链路对拍测试 | 在已收口链路不会再现；唯一剩余口子在未改的 `canvasWriteTarget.ts:84-85,230-231`（已列入第 3 节预测） | `spendConfirm.ts` 保留 `modelAlias` 对 ETA 历史匹配的既定优先语义，不能误改为 `modelKey` 优先 | **是** |
| 删掉 | 最小单位：删掉 `catalogTaskResolve.ts:100-115` 的 `metaVendor`/`metaModelKey` 与各处手写四键回落链；但**不能**删掉 `parameterReferenceModelIdentity` 内对 `imageModel`/`videoModel` 等旧字段的只读兼容，否则老用户项目打不开或无法生成（保住老节点原样可用、无需写盘迁移） | 仅删重复手写函数，零功能损失 | 单独删兼容读法会破坏老项目；与单源收口配合删除重复链则不再出现 | 若误删旧字段兼容会回归老项目 | 否（只随「换一种做法」删重复读取） |

### 7. 用户要权衡的核心

不需要新产品方向拍板：按推荐的「源头同核单源收口」在不迁移重写老项目存档的前提下，用 `parameterReferenceModelIdentity` 统一画布、准入、估价、花钱确认与派发的模型身份，并把仅剩的 `canvasWriteTarget.ts` 独立四键读取纳入后续清零清单。

## 特征测试清单（动结构前先锁住）

- `electron/ai/onboarding/pricePreviewMatchesSubmittedWire.test.ts`：新增跨层对拍测试，钉住纯旧字段、规范字段与冲突旧字段、以及旧 ComfyUI 供应商残留档案三条路径下，预估额度/模型、边准入、参考解析与出网 HTTP body 完全一致。
- `src/workbench/generationCanvas/runner/catalogTaskResolve.test.ts`：已锁住 `legacyPinned`（`videoModel`/`videoModelVendor`）任务类型解析与 `parameterReferenceSlots` 边界。
- `electron/shared/canvas/edgeAdmission.test.ts`：已锁住 `validateReferenceEdge` 与 `admitNewEdges` 边准入规则基线。
- `src/workbench/generationCanvas/nodes/controls/parameterControlModel.test.ts`：已锁住节点参数控件与图像槽位派生基线。
- `src/workbench/generationCanvas/spend/spendConfirm.test.ts`：已锁住 `generationCostContextForNode` 的 `modelAlias` ETA 历史身份优先逻辑及本地/远端花费判据。
