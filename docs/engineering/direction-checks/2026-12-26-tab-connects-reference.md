# 方向检查：写到名字按 Tab 连参考图

日期：2026-12-26。分支：`feat/tab-connects-reference`。动手前写。

**这一处的全图在哪**：表外。27 处列在协作仓 `briefs/tab-405/全图.md`，对照表在同一目录。

### 0. 一句话根因

「这句话提到了哪张参考图」没有唯一主人：认字的函数是一份（`electron/shared/storyboard/promptMentions.ts` 的 `insertAutoMentions`），但拿什么当名字、满了怎么办、连过没有、什么时候连，画布和分镜表各写了一套，而且线、参考清单、字里的标签三份各记各的，谁也不是真源。

### 1. 归类表：bug → 直接原因 → 类

`node scripts/fix-churn.mjs` 在 12-26 报命中：`canvasAutoReference.ts` 14 天 3 次修补，这次是第 4 次；「提示词自动引用」这个概念 4 次，这次是第 5 次；`NodeGenerationComposer.tsx` 14 天 5 次、60 天 10 次。

| 提交 | 直接原因 | 类 |
|---|---|---|
| `ca529689b5`（12-15） | 起草连的线和自动连的线重复 | 同一件事两处各连一次 |
| `a234633468`（12-23，方案 B） | 自动连改成点了才连，加了 @ 按钮和带数字的连线按钮；认名字的规矩没动 | 换了入口，没换规矩 |
| `0cd515a320`、`162ac117c7`（12-23、12-24） | 上一条带出的门岗红灯 | 新加入口的连带 |
| `79b7f7a0e7`（12-23） | 底栏那个数字要一直算，拖动时变慢 | 新加入口的连带 |
| `dfd16c2138`（12-24） | 按提交标题：以前发过的图没了，对话也要往下走 | 标签指向的图不在了 |

另查到 `storyboardAutoReference.ts` 14 天内没有改动，方案 B 只改了画布，没改分镜表。两边从那天起不再是同一套行为。

### 2. 为什么这一类会一直出现

- 方案 B 改的是「什么时候连」，没动「怎么认」。真原因是名字对不上：卡叫「林夏 · 定妆」，字里写「林夏」，拿整个卡名去对，12 镜一处都认不出（README 用真片子数过）。按钮底下还是同一条认不出的规矩，这类卡名下数字只会是 0（按代码推断）。
- 登记文件 `docs/engineering/concept-owners/reference.auto-mention.json` 的使用者名单里没有 `storyboardActionGuard.ts` 和 `storyboardRowActions.ts`：它们经外面包的一层 `autoReferenceFromCanvas` 来用，按函数名数数不到。分镜批量生成就这样一直不在清单上。

#### 三条体验铁律

- ⑩ 说的=摆的：相关。字里写了「陈默」，参考里就该有陈默。
- ⑪ 能选到：不适用，不涉及模型参数清单。
- ⑫ 点了=以为的：相关。批量生成时，他点头的价必须就是发出去的那份；画布上删了标签，图就不该再发。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 只把名字规则改短，单独建的角色卡在画布上仍然认不出 | 角色分区一张「陈默」、镜头分区一张写着「陈默」的卡，`planCanvasAutoReference` 仍返回空 |
| 只把名字规则改短，老项目一打开分镜就多出参考 | 用「林夏 · 定妆」这类卡名的旧项目打开分镜，比较前后的存档 |
| 批量生成报的价比真发的低（读代码推断，没跑过） | 含一张没出图的参考卡和一镜提到它，比较卡上那份请求和发镜头那份请求的参考张数和方式 |
| 两张卡都取前半截后同名，会一起连上 | 已跑过：`insertAutoMentions` 对两张都叫「陈默」的卡插了两枚 |

### 4. 靶子独立性检查

- 断言从拍板图和 README 来，写在对照表里，不从现有代码推。
- 会变红、并且应该改的旧测试：`canvasAutoReference.test.ts`「不碰……分镜方案落出来的节点、别的分区」；`storyboardBatchScope.test.ts` 约 122 行（钉着已知问题：卡花钱生成了却没连到镜头）。逐条写明为什么改，不许只改到绿。
- 不许跟着改的：组字、⌘Z、老项目不变、报价等于真发这几条。
- 方案 B 是被这次推翻的旧拍板，用户 12-26 说「照新的做」。旧图清单同一个 PR 标明。

### 5. 这一整块归谁（P0）

这一整块：字里提到的参考图，怎么认出来、怎么连上、怎么断开、连过没有
归谁：我们唯一的主人 `electron/shared/storyboard/promptMentions.ts`（`insertAutoMentions` 所在，认名字和「连过没有」都收进来）；灰字的画法归现成库 `@tiptap/core` 3.35.2 的 `addDecorations`（https://tiptap.dev/docs/editor/extensions/custom-extensions）
我们哪里绕开了它：`src/workbench/generationCanvas/store/canvasAutoReference.ts:42` 的 `promptMatches` 自己从 `node.title` 取名字、自己定两个字的下限、自己滤默认标题、自己限同一分区、自己记 `meta.autoReferenced`；`src/workbench/creation/storyboard/exec/storyboardAutoReference.ts:68` 的 `autoReferenceShot` 从 `anchor.name` 取名字，没有下限也不滤，满了另有一套处理，自己记 `shot.autoReferenced`；`src/workbench/creation/storyboard/StoryboardPlanEditor.tsx:178` 和 `src/workbench/creation/storyboard/exec/storyboardRowActions.ts:516` 又各自决定什么时候连

**成熟实现对照（必填）**

- **L1 现成标准和库**：Tiptap 的 Decoration 只画不写，灰字不进正文，也就不进存档和撤销。Tiptap Suggestion（https://github.com/ueberdosis/tiptap/blob/develop/packages/suggestion/src/suggestion.ts）管 @ 列表，仓里已经在用，继续用。
- **L2 同类取舍**：LibTV 写到人名跟出那张图；FLORA 空框一句灰字带 tab 键帽。材料在协作仓 `peers/LibTV/打字时推荐和空框帮写/`、`peers/FLORA/打字时推荐和空框帮写/`。
- **L3 界面做法**：VS Code 的行内灰字（https://github.com/microsoft/vscode/tree/main/src/vs/editor/contrib/inlineCompletions）：Tab 收下、Esc 收起、接着打就消失，没有建议时 Tab 归原来的用途。照它的键位，不照它「停手就问模型」。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 留着按钮和数字，只把名字规则改短 | 最小 | 会。两套各改一遍，下次改规矩还是漏一边；数字还得一直算 | 老项目打开就多参考 | 否 |
| 换做法 | 认名字、同名、「删过」只在 `promptMentions.ts` 一处；两个宿主只交「有哪些卡、还剩几个位置、怎么写进去」；有标签的那几张，标签出现就连、他删掉就断；没有标签的线和参考（拖线、挑图、起草、老项目）一律不碰；删掉按钮、数字、虚线和打开就写的那段 | 要动画布和分镜表两个宿主，还有分镜的 `exec/` | 认名字这一类做不出第二套：宿主拿不到「怎么认」的参数。仍可能从「不经过标签直接连线」的入口出现，如拖线、起草，那些按编号连，不会认错人 | ⌘Z 要先证明一步能退 | **是** |
| 删掉 | 不做自动连，只留 @ 和 + | 一镜三张图要打三次 @ 再选 | 不会 | 用户点名要的，删了退步 | 否 |

**这次为什么不是再加一层**：同一个 PR 删掉 @ 按钮、连线按钮和它的计数、名字下的虚线、两处箭头、打开分镜就写的那段，画布和分镜表各自取名字的代码也删；加进来的只有一个标签扩展和一条共用的取名规则。交回时用删了几处、加了几处的行数核这句话。

### 7. 用户要权衡的核心

不用再问用户，样子他已经点头。有五件写了建议，在全图「写代码前先定」里：看不看分区、从分镜落下来的卡给不给、打开分镜还写不写、批量生成先算图再报价、「他删过」怎么算。其中批量生成那件动到付钱确认，要等协调点头才能写。

## 我们哪里绕开了它（写完代码后核）

第 5 节列的几处，画布这一半已经收掉，分镜表那一半留给第二个 PR：

| 绕开的地方 | 现在 |
|---|---|
| `canvasAutoReference.ts` 的 `promptMatches` 自己取名字、自己定下限、自己滤默认标题、自己限同一分区 | 删掉。取名字、下限、同名、补全都在 `promptMentions.ts`；宿主只交有哪些图、还剩几个位置、怎么写进去 |
| 参考那一排的箭头按钮自己有一套「去画布点选」（`nodeSlotReferencePick.ts`） | 整个文件删掉，点选只剩 @ 列表底部那一个入口 |
| 删线有三处各删各的（线上的 ×、键盘删、参考格的 ×） | 收成 `disconnectByHand` 一个口：断线、去头像、记账一起做 |
| `storyboardAutoReference.ts` 的 `autoReferenceShot` 自己取名字、自己记账 | 没动。画布这一刀不碰分镜表，行为用测试钉住，第二个 PR 收 |

## 特征测试清单（动结构前先锁住）

- `src/workbench/assets/promptAutoMention.test.ts`：插在第一次出现、英文整词、「林」不进「林薇」、删过不补
- `src/workbench/generationCanvas/store/canvasAutoReference.test.ts`：只连选中的、一步撤销、第二条线落不下去就整体退回、无关拖动不重算
- `src/workbench/creation/storyboard/exec/storyboardAutoReference.test.ts`：换方式、满了、已出图的整镜不动
- `src/workbench/creation/storyboard/exec/storyboardActionGuard.test.ts`：他改了参数要重新确认
- 动手前要补的四条，先看它红：老项目打开分镜前后存档相同；画布删标签后不再发那张图；批量生成报价那份和发出去那份张数、方式相同；助手换字不断线

## 先试的一步（不超过一小时，结论补在这里）

让 Tab 归框里那份撤销管，线和参考跟着标签走，⌘Z 一次能不能连方式一起全退、重做能不能全回来。

结论：能，2026-12-26 试通。做法是一颗跟着字走的记号：按 Tab 时先连线、放参考、换方式，再把头像写进字里，把「改了哪些线、哪些参考、什么方式」装进写头像的那一笔。⌘Z 退掉那一笔，编辑框就把记号交还，画布照着退；重做同理。

- 代码：`src/workbench/assets/promptReferenceHistory.ts`（`commitWithReferences`、`ReferenceStep`）和 `src/workbench/generationCanvas/store/referenceChange.ts`。Tab、Shift+Tab、点标签、从 + 选、打 @ 选、换同名那张，全走同一个口。
- 证明：`src/workbench/generationCanvas/nodes/nodePromptReferences.browser.test.ts` 在真浏览器里按 Tab、⌘Z、⇧⌘Z，查字、参考、线、方式、「连过没有」的账一起退、一起回。
- 顺带改了一处：头像后面的编号（第几张图）自己会重排，这种重排不再占一次撤销，否则第一下 ⌘Z 看着像没反应。
- 没法一起退的：按完 Tab 走到框外用画布的 ⌘Z 退，再回框里按 ⌘Z，会先带回一枚没有线的头像。发出去的和报的价按真的参考算，不受影响。

## 第二个 PR 之前再看一眼：接词和帮写（2026-12-27）

这一整块：框里给他的字（名字、这一镜的字、按 N 写出来的字），谁来给、谁来收
归谁：`src/workbench/assets/promptReferenceOffer.ts` 说「这里该给什么」，`referenceTagExtension.ts` 画它、收它；模型会话 `rewriteSession.ts` 只管跑

| 原来各走各的 | 现在 |
|---|---|
| 帮写结果自己画绿字、自己收，收下时不连参考 | 没说要求时，写出来的就是灰字，和这一镜的字同一个画法、同一个 Tab，写到的参考一起连 |
| 帮写另有一个小输入框，自己管光标、回车、Esc | 删掉。要求就是框里的一段字，带记号；往外交字的地方整段跳过 |
| 「这张卡是哪一镜」只有「重出这一镜」里会查，别处没得用 | 收成 `storyboardNodeBinding.ts` 的 `shotOfNode`，两边都用它 |

没有另开一条路：帮写要是再留着自己那套画法，写出来的「陈默」就是字，图连不上，和这份检查开头说的是同一个毛病。
