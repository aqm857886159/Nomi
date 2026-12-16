# 方向检查 · 画布参考从连入到发送（2026-12-16）

**这一处的全图在哪**　[档案 → 面板 → 请求体](../plan/2026-11-15-archetype-single-entry.md)（`seams.json` 的 `archetype-panel-request`）。表外的[连线与上传](direction-checks/2026-12-15-pending-refs-single-home.md)在这里汇合。节点种类与目录身份 → 可接的媒体及用途 → 加入后的模式与占位 → 菜单、参考行、断开 → 请求参数。生产代码行号取自 `690a43b13`，渲染端相对 `src/workbench/generationCanvas/`。14 天内 `edgeAdmission`、`parameterReferenceContract`、`nodeReferenceLayout`、`archetypeMeta` 第 3 次，`catalogTaskResolve` 第 5 次。

### 0. 一句话根因

各入口分头判断目标能收什么、已放几件、是否齐全，三图工作流有时连第一张都放不进，有时只放两张就报满。

### 1. 归类表

| 提交 / 现象 | 直接原因 | 类 |
|---|---|---|
| `947ba9700` 后图片连文本，两端菜单允许，容量为零 | 通用布局只查执行类型的模型，漏了文本、剪辑、导演台自己声明的输入 | 目标能力来源分叉 |
| 图片连角色卡，源端菜单拒绝。音频连无模型图片卡，准入放行 | 前者按卡名找模型，后者没找到档案就放行 | 同一目标被认成不同种类 |
| `de69d866d` 已保留数组请求，三图一视频仍无列表格。旧单参节点被认成 Seedance | 布局见 ComfyUI 就只认参数，连线却能按残留档案认内置模型 | 工作流身份分叉 |
| 混合模式明明能接住一图一视频，返回已占 0 格 | 选模式时排掉所有未满足最小数的候选，上传还要求可发送 | 编辑进度与发送条件混用 |
| 同一张红图先连线再从素材库选入，参考行两图一视频，模式却报 `ok / taken: 4` | 收集输入时丢了边上的 URL，重复上传又算一件，「+」提前报满 | 存储记录数与实际占位数混用 |

### 2. 为什么会复发

最早漏在设计。`runner/nodeReferenceLayout.ts:40` 只看元数据分流，无法回答固定输入卡收什么，也没有沿用发送侧对有效能力合同的判定。`runner/referenceArms.property.test.ts:56-57` 仅覆盖无声明和单格工作流，`runner/catalogTaskResolve.test.ts:57` 从已有素材验发送。既有走查 `tests/ux/comfy-workflow-multiref.walk.mjs:289-297` 核对了同图只显示一次、删除清掉两处来源，删除前没查还能否补第三张。结账挂下列矩阵。⑪ 对照可选媒体，⑫ 核对实际建边和断开，⑩ 对照各格顺序与请求键值。

### 3. 不改结构的预测

| 预测 | 验证 |
|---|---|
| 只补文本，剪辑仍接不住图片，角色卡源端仍灰 | 遍历全部节点 × 图、视频、音频，对照准入、落格、容量和两端菜单 |
| 只修工作流身份，第一张上传仍被拒 | 从空卡逐件加到三图一视频，每步核对占用 1、2、3、4，前三步仍缺输入，第四步可发，超额拒绝。断开重选再对拍请求 |
| 只在参考行去重，补图入口仍会提前关闭 | 断开绿图，保留红图连线、蓝图上传和视频。再从素材库选红图，应为 `needsInput / taken: 3`，菜单和连线仍能加绿图。删除红图应清两处来源，保留蓝图和视频 |

### 4. 靶子独立性

新矩阵由实现线编写，准入也可能错。独立依据是 `edgeAdmission.ts:21-22` 的文本卡决定、[参考区设计 §3](../design/2026-06-06-reference-v4-implementation-spec.md) 的分项限额及既有走查中三个 LoadImage 和一个视频输入的实际文件。全拒会丢图片正例，全收会误接音视频。未见修对反降分的证据。

### 5. 这一整块归谁（P0）

这一整块：目标参考能力、逐件占位与按声明发送。Nomi 的节点输入、边用途和工作流参数绑定属于画布领域规则。

归谁：节点输入归 `electron/shared/canvas/edgeAdmission.ts:19`，目录身份与声明归 `electron/shared/contracts/parameterReferenceContract.ts:47`，有效自定义档案优先级归 `electron/shared/modelArchetypes/entry.ts:308`，边与上传的有效输入归 `nodes/controls/archetypeMeta.ts:127`，模式与已占数归 `electron/shared/modelArchetypes/modeForInputs.ts:194`。

我们哪里绕开了它：`edgeAdmission.ts:180` 无档案即放行，`agent/referenceEdgeCapability.ts:91` 和 `runner/nodeReferenceLayout.ts:65` 分头按卡名、执行类型查表。布局第 41 行跳过 `runner/catalogTaskResolve.ts:106` 的有效合同判断。`modeForInputs.ts:245` 丢弃部分匹配，`model/nodeAssetDrop.ts:95` 又用发送状态判断容量。`archetypeMeta.ts:137-143` 分别累加边与上传，直到 `runner/referenceSlots.ts:232-237` 落格才排除边已占用的图片 URL，模式早已选完。

### 6. 三条路

| 选项 | 做什么 | 代价 | 复发入口 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 给文本补格，给三图工作流开例外 | 每个入口跟改 | 新卡、新槽数 | 菜单可选却连不上 | 否 |
| 换一种做法 | 本次由共享层按目标声明解析能力，选模式前按落格规则合并同图的边与上传，保留部分占用。菜单与发送共用结果，发送仍查必填 | 同步调整读写口 | 消除各入口重判，新增声明由矩阵复核 | 须保住待生成边占位、首尾帧用途、单参和分项上限 | 是 |
| 删掉 | 仅删上传的可发送条件，沿用旧槽与旧边 | 改动小 | 模式仍报零，目标判据仍分叉 | 已放的图下次仍可能被挤掉 | 否 |

老项目原样读取旧模型字段、参考列表和边，旧边可断开，不回写迁移。无有效能力合同的 ComfyUI 保留指定参数键，残留档案和无关列表不得混入请求。文字上下文照旧独立于媒体格。

### 7. 用户要权衡的核心

创作者可以先放一张再补齐，缺件时保留已放的素材，等必填项齐全才允许发送。

## 特征测试清单

修前 `electron/shared/canvas/edgeAdmission.test.ts`、`runner/referenceSlots.test.ts`、`runner/nodeReferenceLayout.test.ts` 合计 17 项失败。独立复核又查出单音频参数粘贴丢边、同图副本重复占位、缺件可提交和视频首帧接力无位置。补测在修正前有 5 项失败。把准入和添加同时改成全部拒绝时，文本卡接图和工作流逐件添加两条成功用例都报错。

本次 63 份 Vitest 文件共 2,936 项通过，包含生成按钮和请求校验逐项核对三图一视频的下限。HTTP 回环核验了请求内容，未启动 Electron，未向真实工作流提交。2026-12-30 复查同组矩阵应零差异，另用 `tests/ux/comfy-workflow-multiref.walk.mjs --with-video` 复查重开后的四个工作流输入，任一错位即重开。
