# 方向检查：引导示例项目绕开产品真路径（RW）

触发：`node scripts/fix-churn.mjs src/workbench/onboarding/demoProject.ts` —— 文件 14 天内第 3 个 fix（前两个是 `a0d093236c`、本分支 `f3bf75c7a4`），目录 `src/workbench/onboarding/` 第 4 个。独立复盘，作者没参与这几轮。

**这一处的全图在哪**：表外（`docs/engineering/seams.json` 没有引导示例这一条；本文只许改一个文件，登记留给修复线）。现画如下：

- 数据：`src/workbench/onboarding/demoProject.ts`（中英两份方案：3 个锚 + 8 镜，镜头只带 `anchorIds`，没有 `modelKey` / `shotKind` / `referenceBindings`）
- 成图：离线脚本 `scripts/onboarding/generate-demo-stills.mjs` → `resources/onboarding-demo/*.jpg`（模型 gemini-nano-banana-3，见 `docs/evidence/2026-12-21-onboarding-robot-consistency/generation-receipt.json`）
- 落盘与落画布：`seedDemoNodeImages`（demoProject.ts:150）→ `demoCanvasLanding.ts` 登记 / 落画布 / `attachDemoImages` 直接塞成图
- 调用方：新手引导 `journeyTourStore.ts:98-133`；官网演示台 `src/siteDemo/kit/stage.ts`（另一个工作树）
- 卖点文案：`src/i18n/locales/onboardingProviders.ts:123-124`「同一个人，每镜长一样 / 靠这张身份卡锁住脸」
- 排片：引导最后一步 `arrange_storyboard_to_timeline`
- **被绕开的真路径**：锚出图 → `StoryboardPlanEditor.tsx:178` `autoReferenceFromCanvas` → `autoReferencePlan`（storyboardAutoReference.ts:105）→ `insertAutoMentions`（electron/shared/storyboard/promptMentions.ts:200，提示词里得有锚名）→ 镜头 `referenceBindings` → 方案写回后投影进已落节点的 meta（`applyStoryboardPlanProjection` → `projectStoryboardDesign`，storyboardProjection.ts:109）；整方案落画布后的投影 `projectPlanShotsOntoCreatedNodes`（capabilityApplyHandler.ts:604 调，示例落画布不调）。分镜这条路**本来就不连锚边**（storyboardPlan.ts:251），参考图只在节点 meta 和镜头的参考格里

### 0. 一句话根因

示例项目是「手写方案数据 + 离线烤好的成图」直接灌进画布，不经过真实用户的分镜从锚出图到绑参考、再到镜头出图这条路；产品路径每改一次，示例就悄悄跟它岔开，而且没有任何检查拿「示例 = 真实用户会得到的东西」来比。

### 1. 归类表

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `a0d093236c`（#2157）8 镜全进「未分组」 | 引导落画布时没带 `storyboardDesignId`，用户自己的分镜会带 | 示例手抄产品路径，漏一步 |
| `f3bf75c7a4` 机器人每镜都不一样 | 离线脚本只在 2/8 镜写了机器人外观、没给背面参考；分镜文字自相矛盾（「巴掌大」又被抱在怀里） | 示例成图在产品外手搓，产品的「身份卡当参考」管不到它 |
| 同上，方图压住下一排；英文版项目名是中文 | 产品把镜头落成 16:9 视频卡，示例图是方的；`NomiStudioApp.tsx` 传了中文名 | 同上：示例资产 / 参数没从产品同一来源取 |
| 新发现（未修）镜头参考格为空，节点 meta 里没有参考图 | 镜头只带 `anchorIds`，落画布这条路已不读它（storyboardAnchorPolicy.ts:16、storyboardPlan.ts:251）；`attachDemoImages` 让每镜「已有结果」，自动引用整镜跳过。修复线报的「0 条参考边」对真实用户的分镜也成立，不算症状 | 同上：绕开绑定的唯一主人 |
| 新发现（未修）引导最后一步排进时间轴的是锚的片段，不是 8 个镜头 | **原因未查实，和代码对不上**：锚卡带 `referenceSheet: true`，按 shotNumbering.ts:22-25 不该进排片计划。要先在真窗复现 | 待定：可能是产品排片的 bug，那就不属于本类 |
| `955c99bfd2` 遥测同意状态读缓存 | `onboardingState.ts` 读了旧迁移结果，已有自己的复盘 `2026-12-11-telemetry-refresh-single-source.md` | **不同类**。目录 `onboarding/` 混放「引导状态」和「示例项目」两个概念，目录计数是混放的结果 |

### 2. 为什么这一类会一直出现

示例被当成「一包数据」，不是「一次真实使用的回放」。它的每个字段都是照着产品当时的样子手抄的：哪个字段决定分组、哪个字段决定参考、图多宽多高。产品改了这些规则（`anchorIds` → `referenceBindings`、镜头卡变 16:9、落画布要带 design id），类型照样过：`PlanShot.anchorIds` 还在类型里，注释（storyboardPlan.ts:124）还写着「视觉锚连参考边」，示例写它能编译，但这个字段在分镜落画布这条路上已经不起作用（MCP / capability 等其他路还在读，所以不是整个字段都没用）。示例还故意一次塞进全部成图，等于在真路径动手之前就把它关掉了：自动引用只改「还没出结果」的镜（storyboardAutoReference.ts:114）。

铁律 ⑩「说的=摆的」：气泡说「靠这张身份卡锁住脸」，画布上镜头却没摆任何参考，每镜长一样只是因为图是离线一张张挑出来的。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 示例里没有任何参考绑定，「身份锁」只靠图片演 | `rg -c referenceBindings src/workbench/onboarding/demoProject.ts` 今天 0 命中（已跑）；真窗走完引导后点开镜头看参考格，修复线报为空（本文只读代码印证，**未亲跑**） |
| 就算改走真路径，绑定也补不全：`insertAutoMentions` 只在提示词里找到锚名时才补（`indexOf`，区分大小写，promptMentions.ts:171） | 逐镜逐锚查名字（已跑）：英文 0/19（锚名 `Child` / `Little robot`，提示词写 `the child`）；中文 13/16，第 7 镜缺「黄昏屋顶」，第 8 镜三个锚名都没有（「两个小小身影」）。复查：`rg -n "prompt: '.*(Child\|Little robot\|Rooftop at dusk)" src/workbench/onboarding/demoProject.ts` 今天 0 命中 |
| 下一次产品改参考 / 排片 / 节点尺寸，示例照样过全部现有测试 | `node --test scripts/onboarding/generate-demo-stills.node-test.mjs` 今天 4/4 绿（已跑），同时上一行绑定为 0；`demoCanvasLanding.test.ts` 只断言分组，不看绑定和排片 |

### 4. 靶子独立性检查

- 两把尺都是修复线自己写的：`generate-demo-stills.node-test.mjs` 把出场角色钉在 `demoProject.ts` 的 `anchorIds` 上（用正则读源码），而这个字段产品落画布已经不看，**零绑定时它照样绿**；`demoCanvasLanding.test.ts` 只看分组。
- 逃逸账本 `tests/ux/full-walk/escapeLedger/onboarding-sample-robot-consistency.json`：结账挂的类检查是 `matrix` → 生成器测试，`ironLaws: []`。它管住了「离线出图漏写外观」，没管住「示例和产品不是一回事」。应改挂铁律 ⑩，类检查换成「落画布后每镜的 image_ref 绑定 = 它的出场锚」那条断言。
- 先修靶子：在 `demoCanvasLanding.test.ts` 用真 store 跑完落画布后断言「每镜出场锚的成图都在这一镜节点的参考图里」（meta / 参考格，不数边），今天应当红。

### 5. 这一整块归谁（P0）

这一整块：示例项目怎么变成「一个做完了的真实项目」——分组、参考绑定、成图、排片都应该是产品真路径的产物，不是手抄的结果
归谁：参考绑定的唯一主人 src/workbench/creation/storyboard/exec/storyboardAutoReference.ts:105（`autoReferencePlan` → electron/shared/storyboard/promptMentions.ts:200 `insertAutoMentions`）；示例落画布的唯一入口 src/workbench/onboarding/demoCanvasLanding.ts:32
我们哪里绕开了它：src/workbench/onboarding/demoCanvasLanding.ts:46 `attachDemoImages` 一次塞进全部成图，镜头都算「已出结果」，被 storyboardAutoReference.ts:114 整镜跳过；demoProject.ts:77-84 / 114-121 镜头没有 `modelKey`，storyboardAutoReference.ts:71 直接返回；提示词缺锚名（英文全缺，中文第 7、8 镜缺）；demoCanvasLanding.ts:32 落画布后不做投影（真实整方案落地在 capabilityApplyHandler.ts:604 做）

### 6. 三条路对比表 + 推荐

没有现成库可接，这是领域内部的路径，主人已经存在。推荐「同一类不会再出现」那一行。

| 选项 | 做什么 | 代价 | 同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在 `demoProject.ts` 手写 `referenceBindings`，落盘后再换成真地址，补 `modelKey` | 小：只改 `demoProject.ts` 和落画布一处 | **会**：又多手抄一份绑定格式，产品下次改槽位或投影规则时再次岔开 | 中 | 否 |
| 换一种做法 | 示例按真实用户的顺序**回放**：方案声明真出图模型（`gemini-nano-banana-3`，与收据一致，nanoBanana3.ts:160 有档案、i2i 模式收参考图）和 `shotKind: 'image'`；中英提示词改到每个出场锚的名字都出现；`demoCanvasLanding` 改成「落画布 → 先挂锚的成图 → 调同一个 `autoReferenceFromCanvas` 写回方案（写回会投影进已落节点）→ 再挂镜头成图」；引导和官网共用这一份。靶子：`demoCanvasLanding.test.ts` 断言每镜出场锚的成图都在该镜参考图里（不数边）；真窗走查点开镜头看参考格（zh/en） | 中。改 `demoProject.ts`（中英 16 条提示词、模型字段）、`demoCanvasLanding.ts`、引导和官网两个调用方的顺序，加一条测试和一段走查；不花钱（沿用已出的图）。真 owner 会给提示词补 @、把镜头切到图生图，这正是真实用户看到的样子。**未验证**：写回投影这一步（只读了 applyStoryboardPlanProjection.ts:11 的代码）；没连模型的新用户看到这张卡上的模型是什么样子 | **基本不会**：示例的绑定和排片都由产品自己的 owner 算出，产品改了示例跟着变；还岔开的话，新断言和走查会红 | 中：先挂锚图、再挂镜头图的时序要等 store 写回，回放时可能闪一下 | **是** |
| 删掉 | 最小单位：删掉 `character` 那一个气泡（onboardingProviders.ts:123-124），不再声称示例演示了身份锁 | 最小 | 卖点不再撒谎，但示例仍是手抄数据，下一个手抄字段照样岔开 | 引导丢掉招牌能力的演示，属于删功能，要交用户拍板 | 否（换做法做不成时的兜底） |

### 7. 用户要权衡的核心

要的是一个「真用 Nomi 走一遍就会得到这样」的示例：多花一个 PR，以后产品怎么变示例都跟着变；不想花这个 PR，就得删掉「身份卡锁脸」那句话。

## 特征测试清单（动结构前先锁住）

- 已钉：`src/workbench/onboarding/demoCanvasLanding.test.ts`（真 store，8 镜 + 3 锚落在同一份分镜下，丢 design id 就红）；`scripts/onboarding/generate-demo-stills.node-test.mjs`（离线出图的外观和参考，16:9）。
- 没钉，动结构前先补：落画布后每镜出场锚的成图都在该镜参考图里（今天应红）；每个出场锚的名字出现在该镜中英提示词里（今天应红：英文 0/19，中文 13/16）。
- 没钉，原因未查实：引导排片放进了锚的片段而不是 8 个镜头。先在真窗复现，再决定是示例的问题还是产品排片的问题。
