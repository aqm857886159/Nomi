# 方向检查：参考图只有一个家，没档案的节点也由同一个投影摆（2026-12-15）

**这一处的全图在哪**：节点参考区「写口 → 存储 → 投影 → 参考行 / 请求」。写口唯一是 `src/workbench/generationCanvas/nodes/nodeAssetWrite.ts:34`（`addAssetUrlToNode`），存储唯一是 `meta.referenceImageUrls`（`src/workbench/generationCanvas/nodes/controls/referenceList.ts`），投影唯一是 `src/workbench/generationCanvas/runner/referenceSlots.ts:154`（`resolveReferencePlacement`）。`docs/engineering/seams.json` 里 `src/workbench/generationCanvas/runner/` 前缀挂在「生成结果 → 项目」（`result-to-project`），这一段「放图 → 参考行」不在交接处表里：表外。`node scripts/fix-churn.mjs src/workbench/generationCanvas/runner/referenceSlots.ts` 命中「发给供应商的参考图只能是当前方式声明、界面在用的那些」概念 14 天内第 3 个 fix。

### 0. 一句话根因

参考区的投影只给「有档案」的节点摆格子。没档案的节点（没选模型、自定义中转、ComfyUI）由三个写口各自假设「一个通用列表格」写进同一个列表，读的一方却从没声明过这个摆法，于是列表里有图、界面上看不见。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 10-22 Veo 3.1 文生，30 张参考一张都看不见 | 当前方式一个收图的槽都没有，投影给空，图既不在用也不算未用到 | 投影不完整，列表里的图没有去处 |
| 连线新建节点次次误报「该参考已满」 | `completeNodeConnection.ts:70-71` 无档案时问投影得到零格，加特例跳过报错 | 读口没档案返回空，写口靠特例绕开 |
| 11-24 起 `library-layout.walk.mjs:586` 红（首红 `af64c5688`，#1653 新装不再预置模型）：未连模型时「放上画布」参考图 0 张；@ 素材库的图写入又被撤回、报「已满」 | `referenceSlots.ts:153`（main）`if (!archetype) return { slots: [], … }`；`nodeAssetSlotValues.ts:58-66`（main）`archMode ? … : 空`；`promptReferenceImages.ts:21-27`（main）无模型分支走 `withUnplacedArrayReferences` 自写列表；`useNodeMentionSource.ts:100-106`（main）无档案自写列表后 `finalIndexOrUndo` 问投影得空，撤回 | 同上，第 3 次 |
| 本线真窗与对拍发现：中转视频节点设好首帧后再 @ 一个画布节点，发出去的首帧被悄悄换掉 | 发送侧通用兜底把「第一条参考边」排在 meta 首帧前面；显示侧的首尾帧兜底格按另一套规则（`parameterAssignments`）摆。12 格里 8 格两边对不上 | 显示和发送各问各的判据 |

### 2. 为什么这一类会一直出现

「参考图落在哪一格」的唯一主人是 `resolveReferencePlacement`，但它只在 `archetypeForNode(target)` 有结果时才工作。「没档案」不是投影的一种结果，而是投影外的空白。每个写口遇到空白都得自己想办法：先放一边的列表（`withUnplacedArrayReferences`）、@ 自己写列表、连线跳过「已满」、视图层补「未用到」淡显（`NodeParameterControls.tsx` 提前返回那段）。这些特例各自让局部测试变绿，但读的一方（参考行、@ 编号、「+」能放哪几类、拖入接不接）仍然只认档案。新增一个入口、或像 #1653 那样让「没选模型」成为新装的默认状态，就会再冒一次。

另外三处各自解析档案（`model/nodeAssetDrop.ts:64` 的 `archetypeOfNode`、`runner/referenceSlots.ts` 的 `archetypeForNode`、`NodeParameterControls.tsx:157` 的 `resolveArchetypeForOption`）。同一节点在三处可能得到不同的「有没有档案」。第三处按底栏选中的目录项解析：供应商没连上、目录还在加载时目录项是空的，参考行认成「没档案」而落格认成「有档案」，列表里的图既不显示也不算未用到（`nodes/referenceRowArmOwner.test.tsx` 在改前代码上实测：参考行整个不挂出来）。

**三条体验铁律**：落在 ⑫ 点了=以为的。点「放上画布」，创作者以为条目带的图会在新节点上，实际 0 张。最小证据：`library-layout.walk.mjs` 新断言第 2 步，参考行 img 恰好 4 张，src 顺序等于节点上那一份 `meta.referenceImageUrls`。⑩ 也适用：通用臂「显示的首帧 = 发出去的首帧」，证据是 `runner/genericFrames.parity.test.ts` 12 格对拍。⑪ 不适用，本次不加模型参数入口。

### 3. 不改结构的话，接下来会冒出什么（2–3 个可验证预测）

| 预测 | 怎么验证 |
|---|---|
| 「有模型没档案」（自定义中转）的节点从档案模型换过去后，列表里的图同样看不见；中转节点 @ 一张素材库的图会被撤回 | 在 main 上跑 `src/workbench/generationCanvas/nodes/useNodeMentionSource.generic.test.ts`：「中转：@ 素材库的图」编号为 null |
| 再加一个放图入口（比如分镜条目带图上画布），会抄一份 `withUnplacedArrayReferences` 式的无模型分支 | `rg -n "withReferenceList\(|archetypeArrayWrite\(" src/workbench --glob '!*.test.*'`：写口外出现新调用即命中 |
| 通用臂首帧继续一边显示 meta、一边发参考边那张 | 在 main 上跑 `runner/genericFrames.parity.test.ts`：12 格里 8 格显示 ≠ 发送 |

### 4. 靶子独立性检查

- 走查 `library-layout.walk.mjs:586` 的旧断言是「img 数 > 0」，淡显的图也能让它变绿；587 断 `src` 以 `data:image/jpeg` 开头，和落盘的 `nomi-local://` 地址对不上。靶子本身就弱。本线先修靶子：恰好 4 张，src 顺序读节点真实存储，不许有 `[data-reference-unused]`，「+」必须在，行尾逐字比对，并先断「这个世界确实没连模型」（防「只给夹具加一个假模型」变绿）。
- 性质测试（`runner/referenceArms.property.test.ts`、`referenceSentWithinInUse.property.test.ts` 新增「未选模型」格）由本线写，同线写同线验。独立验收由协调另派。
- 发送侧金样 `runner/apimartRequestBytes.golden.json` 在改前代码上录制（800 格），新代码逐字节对照，不是同一份代码自己对自己。

### 5. 这一整块归谁（P0）

这一整块：节点参考区的投影：一份有序参考列表按「当前摆法」算出在用 / 未用到 / 先放一边，参考行、@ 编号、「+」、拖入、发送都问它。
归谁：我们唯一的主人 `src/workbench/generationCanvas/runner/referenceSlots.ts:154`（`resolveReferencePlacement`），摆法由 `src/workbench/generationCanvas/runner/nodeReferenceLayout.ts:40`（`nodeReferenceArm`，档案 / 通用 / 只认声明槽三选一）给出；写口唯一 `src/workbench/generationCanvas/nodes/nodeAssetWrite.ts:34`（`addAssetUrlToNode`）。领域逻辑（按模型档案和方式摆参考图），`docs/engineering/self-written.json` 的分镜 / 画布领域，无现成库可接。
我们哪里绕开了它：以下几处本 PR 全部收回。main 上 `runner/referenceSlots.ts:153` 没档案早退返回空；`nodes/controls/nodeAssetSlotValues.ts:58-66` 没档案不问投影；`nodes/promptReferenceImages.ts:21-27` 无模型走 `withUnplacedArrayReferences`（`controls/archetypeMeta.ts:473-483`）自写列表；`nodes/useNodeMentionSource.ts:100-106` 无档案自写列表；`nodes/completeNodeConnection.ts:70-71` 无档案跳过「已满」；`model/nodeAssetDrop.ts:64` 与 `NodeParameterControls.tsx:157` 各自解析档案（改后参考行的槽、写口上下文、容量都由 `nodes/controls/referenceRowSlots.ts` 的 `resolveReferenceRowSlots` 问 `nodeReferenceArm`；底栏方式格、参数、渠道收窄仍按目录项，因为参数要按目录层算好的型号名来源收窄，两边认同一个档案时是同一个方式）；`runner/generationReferenceResolver.ts` 通用兜底的首帧顺序与显示侧不是同一个判据。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在 `NodeInputReferenceEntry` 里未连模型时额外画出列表里的图 | 约 20 行 | 会。@ 照样报「已满」，「+」连线来的图照样淡显，写口分叉还在；下一个入口再补 | 低 | 不选 |
| 换一种做法 | 投影收成三臂（`nodeReferenceLayout.ts`）：档案 / 通用（没选模型或中转，每种媒体一个不设上限的列表格；三个格的定义和档案槽放在一起，`modelArchetypes/anchorPolicy.ts` 的 `GENERIC_REFERENCE_SLOTS`，标签同走档案翻译契约）/ 只认声明槽（ComfyUI，零格，列表全算未用到）。所有读口、写口问同一个臂；通用臂首尾帧由纯函数 `pickGenericFrames` 一处决定，发送和显示都问它 | 约 25 个调用方语义变（PR 调用方表逐条列）；发送侧放宽一处（首帧顺序）、另一处收紧（尾帧边不兜底成首帧），APIMart 请求 800 格逐字节不变 | 不会从这条路出现：「没档案 → 空」在类型上写不出来（`NodeReferenceArm` 三选一，`resolveReferencePlacement` 没有早退）；新入口只能经 `addAssetUrlToNode` 写，读到的就是投影 | 中：调用方多，靠性质测试（三臂 × 列表 ⊆ 在用 ∪ 未用到 ∪ 先放一边）、12 格对拍、APIMart 金样兜住 | **推荐** |
| 删掉 | 没连模型时禁用「放上画布」或不带参考图 | 小 | 不会，但这就是「全部拦下」：违反 D-1123「总是新建对应类型的节点、带参考图」，按合同判红 | 丢创作者意图 | 不选 |

同 commit 删旧：`withUnplacedArrayReferences` 及唯一调用、`promptReferenceImages` 的无模型分支和丢图分支、`nodeAssetSlotValues` 的空分支、`referenceSlots` 的早退、`useNodeMentionSource` 的无档案自写分支、两条「不支持」中英文案。

### 7. 用户要权衡的核心

没连模型时参考行和连上以后长得一样（图正常亮度、「+」在），代价是中转模型的首尾帧兜底规则要和显示收成一份：两条普通参考边时第二张进参考列表、不再猜成尾帧（档案臂的 ⑪ 不变）。

## 特征测试清单（动结构前先锁住）

- `src/workbench/generationCanvas/runner/apimartRequestBytes.golden.test.ts`：APIMart 档案 × 方式 × 5 种摆放，800 格请求 JSON 的 sha256，改前录制。
- `src/workbench/generationCanvas/runner/genericFrames.parity.test.ts`：通用臂 12 格「改前」列是在改前代码上用探针实测的；改后 0 格对不上。
- `src/workbench/generationCanvas/runner/referenceSentWithinInUse.property.test.ts`：发出 ⊆ 在用，全档案 × 每个方式（原有），新增「未选模型」格（主进程也挑不出行）与 ComfyUI 没声明格（显示四张全「用不上」= 请求体 0 张）。
- `src/workbench/generationCanvas/runner/referenceArms.property.test.ts`：三臂 × 列表 ⊆ 在用 ∪ 未用到 ∪ 先放一边。
- `src/workbench/generationCanvas/nodes/referenceRowArmOwner.test.tsx`：真挂生成框，目录里没有这一行时四张仍在格子里；没选模型时四张正常亮度、「+」在；ComfyUI 没声明时四张全淡显、行尾「这个工作流用不上」。
- `tests/ux/library-layout.walk.mjs`：放上画布新断言第 1–4 步与「换上收参考图的模型仍 4 张」。
