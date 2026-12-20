# 生成浮框说明文字普查（P6，只读）

- 基于：`coord-main` HEAD `c3d84fdb9f`，2026-12-20。全程只读，没有改仓库、没有切分支、没有起应用窗口、没有跑付费。
- 表格和本文所有条数都由脚本生成：判决写在数据文件里，中英文从词典 `src/i18n/resources.ts` 取，引用处用 grep 查，条数和门岗量具由脚本算，再填进正文。数据和脚本在 `/private/tmp/claude-501/s/098721816668/scratchpad/P6/`（`census-data.mjs`、`gen.ts`、`numbers.json`、`assemble.py`）。

## 0. 结论

| 项 | 数 |
|---|---|
| 浮框主体的 i18n 键 | **197 个**（按「文件:行」算，约出现在 249 处） |
| 删 | **5** |
| 并到唯一一处 | **10** |
| 改成图标或状态 | **3** |
| 留 | **179**（其中 **21** 条要改短，删掉半句） |

按类分：控件名、值、拼句片段 62 个；禁用理由 18 个；花钱 49 个；报错 18 个；状态 16 个；占位符 7 个；说明 27 个。真正能删的集中在「说明」这一类：27 个里删 4 个、并 4 个。21 条「改短」里，说明 4 条、禁用理由 5 条、花钱 8 条、名字 3 条、报错 1 条。

- **推荐的门岗是方案 B：说明文字只有一个出口。** 说明只许放在词典的 `note` 子树里；自家组件的说明槽在类型上只收 note 键；每个面的 note 条数登记在案，只许减不许增。再加两道补充检查：同一个面上不许有两个值相同的键；名字类的键里出现句读或括号就判红。本面实测，要动的 18 个键（删 + 并 + 改状态）里，就算按人判的类豁免，方案 A 也只抓到 7 个；方案 B 抓到 14 个（note 出口 9、同面同值 4、兜底 1）。B 胜在源头：说明槽在类型上只收 note 键，归哪一家写在键名上（见 §7）。
- **误伤（照规则改写稿的原话会删掉、其实该留的）有 4 类**，详见 §8：
  1. 积分估价的「约」字。用户亲手点一次生成，不会弹确认卡；积分单位下，估价胶囊只印数字、不带 ≈（APIMart 默认就是积分单位，胶囊印「19.5」加一个硬币图标）。所以「预估」只出现在悬停句里，而改写稿保护的是「确认卡」。
  2. 普通的输入框占位符，共 5 个。
  3. 种子和审核开关旁 ⓘ 里的说明，共 2 个。
  4. 参考行行尾的报数（「参考图 N 张」「图 30 · 视频 10 · 音频 10」）。常见时缩略图就是数量，可放满时图在区内滚动、数不全。本线第一遍也这样误删过，后来改判留。
- **有 3 条判决推翻了用户在板上拍过的决定，要协调定**：
  - `help.returnLastFrame` 删 ⓘ：ComposerParams 板 D3，用户点头的 ⓘ 三项里有「返回尾帧」；
  - `refRow.allFull` 并掉「，都放满了」：ModeBar 板 K1，用户「按推荐做」；
  - F2 积分估价胶囊加 ≈：M4 原稿「积分印纯数字」。
- **其余动板只是照判决同步**：共涉及 5 块板，ComposerB3、ComposerParams、ModeBar、Onboarding、ModelSurfaces（具体元素见表里「动板」），`check:board-parity` 会检查。

## 1. 范围和计数方法

- **主体**指画布节点下面那张生成浮框上能直接看到的部分，以及悬停名和读屏名：
  - 提示词框、占位符、拖放遮罩；
  - 浮框顶上的状态行里，翻译之后的反馈；
  - 提示词工具那一簇按钮，以及在原地展开的「高级设置」（ⓘ 说明算在内）；
  - 参考行：缩略图的悬停、行尾小字、首帧和尾帧格、参考行下面的上传报错；
  - 底栏：模型、方式、参数摘要、数量，以及模型目录状态行、图层分离提示、换供应商提示；
  - 发送按钮：名字和禁用理由；
  - 花钱：价格胶囊、价格悬停、单位菜单、余额不足时的样子；
  - 刚连上 APIMart 后出现 4 秒的那条提示。
- **按任务书的停点**，子浮层只列清单、不逐条判，见 §5。
- **判决只按画布浮框这一处推理。** 有几个组件分镜行也在用（`AssetTile`、`ComposerSendButton`、`InlineParameterBar`），要动的行在表里用「跨面」标出来，分镜行那边没有逐个看。
- **计数单位**：每个 i18n 键算一行；复数的 `_one` 和 `_other` 合成一行；同一组变体（比如价格悬停的 30 个键）也是每个键一行。
- **排除在外的键**，每类都已 grep 确认不在本面：
  - `composer.append*`、`rewrite*`、`replace*`：属于文本节点浮框 `TextNodeComposer.tsx:49-57`；
  - `composer.attachmentImage` 和 `attachmentFile`：属于 Agent 输入框 `composerAttachmentTypes.ts:54,59`；
  - `sendCost.unknownShort.*`：属于设置页 `ModelSettingsWorkspacePages.tsx:443`。
- **不算文案的东西**：
  - 效果胶囊上的名字，来自提示词库条目；
  - 模型给的参数名和选项，经 `translateModelDisplayText` 显示，归 R5.1 管；
  - 用户自己起的名字。
- **判决分四档**：删、留、并（写明并到哪一个键）、改成图标或状态。「留（改短）」表示键留着，但要删掉半句。「同上」已全部展开成上一条的原话。
- **「类」那一列是人判的**。其中名字、禁用理由、花钱、报错这四类已经有别的规则管着：
  - 名字归 `check:icon-semantics` 规则三；
  - 禁用理由归 §1.6 C1；
  - 花钱归「必须写全」，并且有 `scripts/check-i18n-no-cost-claims.mjs` 里的精确值表；
  - 报错归 `check:error-surface`。

  门岗要豁免这四类。可门岗手里没有这一列，只能机械地判，能判准多少见 §7。

## 2. 判决表

### 一、提示词框

| # | i18n 键 | 中文 | 英文 | 位置（槽） | 什么时候出现 | 文件:行 | 类 | 判决 | 删掉会怎样（ifRemoved）/ 并到哪 / 理由 |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `runtime.nodeRegistry.image.placeholder` | 描述这一帧的画面... | Describe this frame... | 占位符 | image 节点提示词为空 | NodeGenerationComposer.tsx:454 → generationNodeKinds.ts:111（动态键） | 占位符 | 留 | 空框看不出这里写什么、写给哪种产物 |
| 2 | `runtime.nodeRegistry.video.placeholder` | 描述这一段视频的镜头、动作和节奏... | Describe the camera, action, and pacing... | 占位符 | video 节点提示词为空 | NodeGenerationComposer.tsx:454 → generationNodeKinds.ts:111（动态键） | 占位符 | 留 | 空框看不出这里写什么、写给哪种产物 |
| 3 | `runtime.nodeRegistry.audio.placeholder` | 输入台词或旁白... | Enter dialogue or narration... | 占位符 | audio 节点提示词为空 | NodeGenerationComposer.tsx:454 → generationNodeKinds.ts:111（动态键） | 占位符 | 留 | 空框看不出这里写什么、写给哪种产物 |
| 4 | `runtime.nodeRegistry.model3d.placeholder` | 描述要生成的 3D 模型（外形、材质、风格）... | Describe the 3D model, including shape, material, and style... | 占位符 | model3d 节点提示词为空 | NodeGenerationComposer.tsx:454 → generationNodeKinds.ts:111（动态键） | 占位符 | 留 | 空框看不出这里写什么、写给哪种产物 |
| 5 | `runtime.nodeRegistry.fallbackPlaceholder` | 描述节点内容... | Describe this node... | 占位符 | 其他节点提示词为空 | generationNodeKinds.ts:112 | 占位符 | 留 | 空框看不出这里写什么、写给哪种产物 |
| 6 | `generationCommon.layerSplitComposer.placeholder` | 描述希望拆分的图层，留空将自动识别并拆分 | Describe the layers to split, or leave it empty to split automatically | 占位符 | 图层分离方式 | NodeGenerationComposer.tsx:454 | 占位符 | 留 | 「留空自动拆」只有这里说；删了会以为必须写描述才能拆，多写一步或不敢发；动板：LayerSplit 板 layers.prompt-placeholder |
| 7 | `assetLibrary.mentionPlaceholderHint` | 打 @ 可引用参考图 | type @ to reference them | 占位符尾巴 | 放了参考图、框为空 | NodeGenerationComposer.tsx:284 | 占位符 | 留 | 多张参考图时不知道能 @ 指名，模型拿错图白花一次钱；@ 没有别的提示入口 |
| 8 | `generationCommon.composer.expandPrompt` | 展开提示词 | Expand prompt | 图标钮名 | 提示词长到可展开 | NodeGenerationComposer.tsx:470 | 名字 | 留 | 图标钮没名字（check:icon-semantics 规则三） |
| 9 | `generationCommon.composer.collapsePrompt` | 收起提示词 | Collapse prompt | 图标钮名 | 已展开 | NodeGenerationComposer.tsx:470 | 名字 | 留 | 图标钮没名字（check:icon-semantics 规则三） |
| 10 | `generationCommon.workflowPlugin.readOnly` | 只读画布 | Read-only canvas | 状态行 | 只读画布 | NodeGenerationComposer.tsx:415 | 状态 | 留 | 打字、点发送都没反应，以为坏了（卡住） |
| 11 | `generationCommon.composer.dropToAddReference` | 松手添加为参考 | Drop to add as a reference | 拖放遮罩 | 往卡上拖文件 | NodeGenerationComposer.tsx:568 | 说明 | 留 | 松手前不知道会变成参考还是在画布上新建节点，放错要删了重来 |
| 12 | `generationCommon.composer.uploadingEllipsis` | 上传中… | Uploading… | 拖放遮罩 | 上传中 | NodeGenerationComposer.tsx:568 | 状态 | 改状态 | 旁边已有品牌转圈（同文件注释「上传中统一品牌转圈，不再纯文字」），转圈本身就是状态 |
| 13 | `generationCommon.composer.uploading` | 上传中 | Uploading | 转圈读屏名 | 上传中 | NodeGenerationComposer.tsx:567 | 名字 | 删 | 外层遮罩 aria-hidden="true"（:563），这个读屏名永远读不到；看得见的已有转圈 |

### 二、提示词工具簇与高级设置

| # | i18n 键 | 中文 | 英文 | 位置（槽） | 什么时候出现 | 文件:行 | 类 | 判决 | 删掉会怎样（ifRemoved）/ 并到哪 / 理由 |
|---|---|---|---|---|---|---|---|---|---|
| 14 | `generationCommon.composerBarV1.promptTools` | 写提示词 | Prompt helpers | 读屏组名 | 常驻 | NodeGenerationComposer.tsx:503、InlineParameterBar.tsx:430 | 名字 | 留 | 读屏进组不知道这组是什么 |
| 15 | `generationCommon.composerBarV1.effects` | 提示词预设 | Prompt presets | 图标钮名、浮层名 | 常驻 | NodeEffectChips.tsx:69,75,78 | 名字 | 留 | 图标钮没名字 |
| 16 | `generationCommon.translator.aria` | 翻译提示词（中英互译，选中一段只翻那段） | Translate prompt (Chinese ↔ English; select text to translate only that part) | 图标钮名 | 常驻 | NodePromptTranslator.tsx:114 | 名字 | 留（改短） | 图标钮没名字；改短：删括号「（中英互译，选中一段只翻那段）」，只留「翻译提示词」；动板：ComposerB3 板 bar.tool.translate（标签里写了「选中一段只翻那段」） |
| 17 | `generationCommon.translator.running` | 翻译中…（再点取消） | Translating… (click to cancel) | 图标钮名（进行中） | 翻译中 | NodePromptTranslator.tsx:114 | 名字 | 留 | 进行中的钮名；「再点取消」是停下的唯一说法，删了只能干等（卡住） |
| 18 | `generationCommon.translator.emptyReason` | 先写点提示词再翻译 | Write a prompt first | 禁用理由 | 提示词为空 | NodePromptTranslator.tsx:117 | 理由 | 留 | 钮灰着不知道为什么（§1.6 C1） |
| 19 | `generationCommon.translator.nothingToTranslate` | 选中的内容里没有可翻译的文字 | The selection has no text to translate | 状态行（翻译后反馈） | 选中的一段里没有字 | NodePromptTranslator.tsx:57 → NodeGenerationComposer.tsx:393 状态行 | 报错 | 留 | 点了没反应，以为翻译坏了 |
| 20 | `generationCommon.translator.emptyResult` | 没拿到译文，提示词没改 | No translation came back. The prompt was not changed. | 状态行（翻译后反馈） | 没拿到译文 | NodePromptTranslator.tsx:83 → NodeGenerationComposer.tsx:393 状态行 | 报错 | 留 | 「提示词没改」管的是丢东西：不说就担心原文被冲掉 |
| 21 | `generationCommon.translator.placeholderMismatch` | 译文里的素材引用对不上，为免丢参考图，提示词没改 | Media references in the translation did not match, so the prompt was left unchanged to keep your references. | 状态行（翻译后反馈） | 译文里的 @ 引用对不上 | NodePromptTranslator.tsx:88 → NodeGenerationComposer.tsx:393 状态行 | 报错 | 留（改短） | 以为译文已经替换进去；改短：删「为免丢参考图，」——原因不改变下一步（提示词没动，自己再试） |
| 22 | `generationCommon.translator.promptChanged` | 翻译期间提示词被改动了，没替换 | The prompt changed during translation, so nothing was replaced. | 状态行（翻译后反馈） | 翻译期间改了提示词 | NodePromptTranslator.tsx:94 → NodeGenerationComposer.tsx:393 状态行 | 报错 | 留 | 以为译文已经替换进去 |
| 23 | `generationCommon.translator.failedWithReason` | 翻译失败（{{reason}}），提示词没改 | Translation failed ({{reason}}). The prompt was not changed. | 状态行（翻译后反馈） | 翻译失败且有原因 | NodePromptTranslator.tsx:102 → NodeGenerationComposer.tsx:393 状态行 | 报错 | 留 | 以为提示词已经换成译文；「提示词没改」管的是丢东西 |
| 24 | `generationCommon.translator.failed` | 翻译失败，提示词没改 | Translation failed. The prompt was not changed. | 状态行（翻译后反馈） | 翻译失败 | NodePromptTranslator.tsx:103 → NodeGenerationComposer.tsx:393 状态行 | 报错 | 留 | 以为提示词已经换成译文；「提示词没改」管的是丢东西 |
| 25 | `generationCommon.optimizer.configureTextModel` | 请先在「设置 → 模型」里启用一个文本模型 | Enable a text model in Model setup first | 状态行（翻译后反馈） | 没启用文本模型就点翻译 | NodePromptTranslator.tsx:69 → NodeGenerationComposer.tsx:393 状态行；优化浮层里也用（NodePromptOptimizer.tsx:73） | 报错 | 留 | 点了没反应，不知道翻译要先启用一个文本模型（卡住） |
| 26 | `generationCommon.optimizer.aria` | 用 Nomi 优化提示词 | Optimize prompt with Nomi | 图标钮名 | 常驻 | NodePromptOptimizer.tsx:205 | 名字 | 留 | 图标钮没名字 |
| 27 | `generationCommon.optimizer.running` | 优化中… | Optimizing… | 图标钮名（进行中） | 优化中 | NodePromptOptimizer.tsx:205 | 名字 | 留 | 进行中的钮名；删了钮名还写「优化提示词」，以为没点上 |
| 28 | `generationCommon.parameters.advanced` | 高级设置 | Advanced settings | 图标钮名、展开段小标题、组读屏名 | 模型有高级项 | AdvancedSettings.tsx:43,152,156 | 名字 | 留（改短） | 图标钮没名字；改短：只删 :156 展开段小标题那一处：段就长在刚点亮的图标下面，位置已说明 |
| 29 | `generationCommon.parameters.help.markLabel` | {{name}}是什么 | {{name}}: what is it | ⓘ 钮读屏名 | 展开高级设置 | AdvancedSettings.tsx:69 | 名字 | 留 | ⓘ 没名字 |
| 30 | `generationCommon.parameters.help.seed` | 同一个种子加上同样的提示词和参数，会得到几乎一样的结果。想在满意的那一版上小改时填它；留空就每次随机。 | The same seed with the same prompt and settings gives nearly the same result. Fill it in to make small changes to a version you like; leave it empty for a random result each time. | ⓘ 说明 | 模型有种子 | AdvancedSettings.tsx:26,137 | 说明 | 留（改短） | 名字「种子」说不清；不知道固定种子会每次出几乎同一版，连发几次白花钱；改短：删「想在满意的那一版上小改时填它」（用法建议）；动板：ComposerParams 板（2026-11-14）help.text |
| 31 | `generationCommon.parameters.help.returnLastFrame` | 生成后多给一张这段视频最后一帧的图，方便拿它当下一段的首帧接着生成。 | Also returns an image of the video's last frame, so you can use it as the first frame of the next clip. | ⓘ 说明 | 模型有返回尾帧开关 | AdvancedSettings.tsx:27,137 | 说明 | 删 | 开关名就是「返回尾帧」（happywan.ts:32），已说清；「方便当下一段首帧」是用法建议；动板：ComposerParams 板（2026-11-14）help.mark / D3（用户点头的 ⓘ 三项里有返回尾帧） |
| 32 | `generationCommon.parameters.help.moderation` | 提交任务前先由供应商审核一遍提示词和输入的图片。 | Before the task is submitted, the provider runs a moderation check on the prompt and input images. | ⓘ 说明 | 模型有审核开关 | AdvancedSettings.tsx:28,137 | 说明 | 留 | 开关名来自供应商键（moderation / nsfw_check），不说就不知道开着会先送供应商审、可能被拒单 |

### 三、参考行

| # | i18n 键 | 中文 | 英文 | 位置（槽） | 什么时候出现 | 文件:行 | 类 | 判决 | 删掉会怎样（ifRemoved）/ 并到哪 / 理由 |
|---|---|---|---|---|---|---|---|---|---|
| 33 | `assetLibrary.addReference` | 加参考 | Add reference | 钮名（悬停+读屏） | 常驻（画布点选钮） | AssetReferenceButton.tsx:17、AssetTile.tsx:250 | 名字 | 留 | 图标钮没名字；名字和旁边「+」撞名（见发现 F6）；跨面：Agent 输入框、列表详情、错误报告同用 |
| 34 | `assetLibrary.refRow.addMenu` | 添加参考：上传或从素材库选 | Add reference: upload or pick from library | 「+」读屏名+悬停 | 常驻 | AssetReference.tsx:177,178 | 名字 | 留（改短） | 和左边画布点选钮（也叫「加参考」）分不开；改短：删「：上传或从素材库选」——点开菜单就看到两项；区分两颗钮改由点选钮改名承担（F6） |
| 35 | `assetLibrary.refRow.addFull` | 已放满，先删一张再添加 | Full — remove one to add another | 禁用理由 | 「+」放满 | AssetReference.tsx:178 | 理由 | 留 | 「+」灰着不知道为什么、不知道要先删一张 |
| 36 | `generationCommon.parameters.referenceTotal` | 参考总数最多 {{max}} 个（图片、视频和音频合计） | Up to {{max}} references in total (images, videos and audio combined) | 禁用理由、满后状态行 | 参考总数到上限 | NodeParameterControls.tsx:633 → AssetReference.tsx:171,178,297 | 理由 | 留（改短） | 「+」灰了不知道上限是几；改短：删 AssetReference.tsx:297 满后多出的那行状态（同一句已在「+」悬停里） |
| 37 | `assetLibrary.refRow.allFull` | ，都放满了 | , all full | 行尾 | 每种都满 | referenceRowTail.tsx:28 | 说明 | 并 | 并到 generationCommon.parameters.referenceTotal / assetLibrary.refRow.addFull（「+」的禁用理由，满了只在要加的那一刻说）；动板：ModeBar 板 K1 ref.tail.kind-count |
| 38 | `assetLibrary.refRow.count` | 参考图 {{count}} 张 | {{count}} references | 行尾 | 有参考 | referenceRowTail.tsx:26,57,86 | 状态 | 留 | 最多放 50 个，图折到 3 行多（max-h-40）后在区内滚动，缩略图数不全；行尾数字钉在滚动区外，是唯一一眼看到放了几张的地方（ModeBar 板 D6，用户 2026-11-12「按推荐做」）；「N 张 · 不会发」里也靠它知道几张白放了；不滚动的常见情况下它和缩略图重复；更狠的做法是「只在一屏放不下时才显示」，但要重开 ModeBar D6，本线不判 |
| 39 | `assetLibrary.refRow.kindImage` | 图 {{count}} | {{count}} images | 行尾 | 混放两类以上 | referenceRowTail.tsx:27 | 状态 | 留 | 混放到上限（图 30 · 视频 10 · 音频 10）时缩略图在区内滚动、数不全；行尾按类型报数是唯一一眼看到每种放了几个的地方（上限另由「+」的悬停说；ModeBar 板 K1 / D6，用户拍板「按类型报数」） |
| 40 | `assetLibrary.refRow.kindVideo` | 视频 {{count}} | {{count}} videos | 行尾 | 混放两类以上 | referenceRowTail.tsx:27 | 状态 | 留 | 混放到上限（图 30 · 视频 10 · 音频 10）时缩略图在区内滚动、数不全；行尾按类型报数是唯一一眼看到每种放了几个的地方（上限另由「+」的悬停说；ModeBar 板 K1 / D6，用户拍板「按类型报数」） |
| 41 | `assetLibrary.refRow.kindAudio` | 音频 {{count}} | {{count}} audio | 行尾 | 混放两类以上 | referenceRowTail.tsx:27 | 状态 | 留 | 混放到上限（图 30 · 视频 10 · 音频 10）时缩略图在区内滚动、数不全；行尾按类型报数是唯一一眼看到每种放了几个的地方（上限另由「+」的悬停说；ModeBar 板 K1 / D6，用户拍板「按类型报数」） |
| 42 | `assetLibrary.refRow.unsupportedNote` | 这个模型用不上，不会发出去 | This model cannot use them — they will not be sent | 行尾 | 模型不收参考 | referenceRowTail.tsx:40 | 说明 | 留 | 以为参考图起作用，花钱出来跟参考无关 |
| 43 | `assetLibrary.refRow.workflowUnusedNote` | 这个工作流用不上 | This workflow does not use them | 行尾 | 工作流不收参考 | referenceRowTail.tsx:41 | 说明 | 留 | 以为参考图起作用，花钱出来跟参考无关 |
| 44 | `assetLibrary.refRow.modelLimitOne` | {{model}} 最多用 {{max}} 张，第 {{from}} 张不会发 | {{model}} takes up to {{max}}; image {{from}} won't be sent | 行尾 | 超过模型张数上限 | referenceRowTail.tsx:68 | 说明 | 留 | 以为多放的那张也会用上，结果不对白花钱 |
| 45 | `assetLibrary.refRow.modelLimitRange` | {{model}} 最多用 {{max}} 张，其余 {{rest}} 张不会发 | {{model}} takes up to {{max}}; the other {{rest}} won't be sent | 行尾 | 超过模型张数上限（多张超出） | referenceRowTail.tsx:69 | 说明 | 留 | 以为多放的那张也会用上，结果不对白花钱 |
| 46 | `assetLibrary.refRow.switchedTo` | 放了 {{count}} 张，已改成 | {{count}} images added, switched to  | 行尾 | 放图后方式被自动换 | referenceRowTail.tsx:76 | 状态 | 留 | 方式被悄悄换了，价和结果跟着变，用户不知道 |
| 47 | `assetLibrary.refRow.switchedToItems` | 放了 {{count}} 件，已改成 | {{count}} inputs added, switched to  | 行尾 | 放图后方式被自动换（放的不全是图） | referenceRowTail.tsx:76 | 状态 | 留 | 方式被悄悄换了，价和结果跟着变，用户不知道 |
| 48 | `assetLibrary.refRow.imageEdit` | 按图改 | edits from image | 行尾 | 图片节点放了图 | referenceRowTail.tsx:82 | 状态 | 留 | 不知道这次是在这张图上改、不是照着它新出，结果不对白花钱 |
| 49 | `assetLibrary.refRow.sourceCanvas` | 画布 | Canvas node | 缩略图悬停副行 | 连线来的参考 | AssetReference.tsx:150、NodeInputReferenceEntry.tsx:40 | 说明 | 留 | 看不出这张跟着上游节点走，改了上游这里也变 |
| 50 | `assetLibrary.refRow.sourceLibrary` | 素材库 | Library | 缩略图悬停副行 | 素材库来的参考 | AssetReference.tsx:150 | 说明 | 删 | 出处对下一步没有影响 |
| 51 | `assetLibrary.refRow.sourceUpload` | 上传 | Upload | 缩略图悬停副行 | 上传的参考 | AssetReference.tsx:150 | 说明 | 删 | 出处对下一步没有影响 |
| 52 | `assetLibrary.refRow.tipConnected` | 画布节点：{{name}} · 点 × 断开连线 | Canvas node: {{name}} · Click × to disconnect | 缩略图悬停 | 连线来的参考 | AssetReference.tsx:158、NodeInputReferenceEntry.tsx:41 | 说明 | 并 | 并到 assetLibrary.refRow.disconnect（× 自己补上悬停名；悬停回落到默认「名字 · 画布」） |
| 53 | `assetLibrary.refRow.disconnect` | 断开连线 | Disconnect | × 读屏名 | 连线来的参考 | AssetReference.tsx:158、ConnectedTextChips.tsx:48,49 | 名字 | 留 | × 没名字，分不清是断开连线还是删上游节点 |
| 54 | `assetLibrary.removeNamed` | 移除{{name}} | Remove {{name}} | × 读屏名 | 自己放的参考 | AssetTile.tsx:231 | 名字 | 留 | × 没名字 |
| 55 | `assetLibrary.refRow.notSentTip` | {{name}} · 不会发 | {{name}} · Not sent | 缩略图悬停 | 这张不会发 | AssetReference.tsx:287 | 说明 | 留 | 以为这张会发 |
| 56 | `assetLibrary.refRow.useParked` | {{name}} · 没在用，点一下用上 | {{name}} · Not in use — click to use | 缩略图悬停 | 这张停用中 | AssetReference.tsx:286 | 说明 | 留 | 不知道点一下就能用上，以为要重新上传 |
| 57 | `assetLibrary.refRow.lastFrameOptional` | 尾帧（可不填） | Last (optional) | 格名 | 首尾帧方式 | AssetReference.tsx:204 | 名字 | 并 | 并到 generationCommon.parameters.lastFrame（「可不填」：尾帧空着发送钮照样能点，状态已说明）；动板：ComposerB3 板 ref.slot.last |
| 58 | `generationCommon.parameters.firstFrame` | 首帧 | First frame | 格名 | 首尾帧方式 | NodeParameterControls.tsx:162、AssetReference.tsx:253 | 名字 | 留 | 两格分不清哪张是开头 |
| 59 | `generationCommon.parameters.lastFrame` | 尾帧 | Last frame | 格名 | 首尾帧方式 | NodeParameterControls.tsx:162 | 名字 | 留 | 两格分不清哪张是开头 |
| 60 | `assetLibrary.refRow.swapFrames` | 对调首帧和尾帧 | Swap first and last frame | 钮名 | 首尾帧方式 | AssetReference.tsx:211,212 | 名字 | 留 | 图标钮没名字 |
| 61 | `assetLibrary.refRow.swapFramesNeedsBoth` | 首帧必须放，放了两张才能对调 | The first frame is required. Add both frames to swap them | 禁用理由 | 只放了一帧 | NodeParameterControls.tsx:670 | 理由 | 留（改短） | 钮灰着不知道为什么；改短：删「首帧必须放，」：这件事发送钮的禁用理由（videoFirstFrameRequired）已说 |
| 62 | `assetLibrary.refRow.disabledReason` | 这个模型只能用文字生成，换个模型才能加参考图 | This model only works from text — pick another model to add references | 禁用理由 | 模型只收文字 | NodeParameterControls.tsx:671 | 理由 | 留 | 「+」灰着不知道为什么、该换模型 |
| 63 | `assetLibrary.addNamed` | 添加{{label}} | Add {{label}} | 格的读屏名 | 有命名槽 | AssetReference.tsx:224 | 名字 | 留 | 空格没名字 |
| 64 | `assetLibrary.referenceImage` | 参考图 | Reference image | 兜底名 | 参考没名字时 | NodeParameterControls.tsx:567、AssetReference.tsx:279、NodeGenerationComposer.tsx:255 | 名字 | 留 | 悬停和读屏没有名字可报 |
| 65 | `assetLibrary.referenceVideo` | 参考视频 | Reference video | 兜底名 | 参考没名字时 | NodeParameterControls.tsx:567、AssetReference.tsx:279、NodeGenerationComposer.tsx:255 | 名字 | 留 | 悬停和读屏没有名字可报 |
| 66 | `assetLibrary.referenceAudio` | 参考音频 | Reference audio | 兜底名 | 参考没名字时 | NodeParameterControls.tsx:567、AssetReference.tsx:279、NodeGenerationComposer.tsx:255 | 名字 | 留 | 悬停和读屏没有名字可报 |
| 67 | `assetLibrary.expiredReference` | 图已失效 | Image unavailable | 角标 | 参考图失效 | AssetTile.tsx:194 | 状态 | 留 | 发出去模型拿不到这张，白花钱 |
| 68 | `assetLibrary.expiredReferenceDetail` | 参考图已失效（源文件缺失或链接过期）：{{url}}。点「×」移除后重新添加，或重新生成源节点。 | This reference image is unavailable because its source file is missing or its link expired: {{url}}. Remove it with “×”, then add it again or regenerate the source node. | 角标悬停 | 参考图失效 | AssetTile.tsx:195 | 说明 | 留（改短） | 不知道为什么失效、该换哪张；改短：删「点「×」移除后重新添加」半句（× 就在角上），留原因、链接和「或重新生成源节点」；跨面：分镜行参考条 ShotReferenceStrip 同用 AssetTile |
| 69 | `generationCommon.parameters.referencesAria` | 参考素材 | Reference assets | 读屏组名 | 有参考区 | NodeParameterControls.tsx:620 | 名字 | 留 | 读屏进组不知道是什么 |
| 70 | `generationCommon.parameters.channelSingleReferenceOnly` | 这个接入方式一次只带得了 1 张参考图 | This connection can carry only one reference image at a time | （写进 caption，不渲染） | 接入方式只带 1 张 | NodeParameterControls.tsx:392 → composerAssetSlots.ts:48 | 说明 | 删 | 死文案：写进 AssetSlot.caption，AssetReference 从不渲染 caption（只在 :33 类型里出现） |
| 71 | `generationCommon.parameters.comfyNoPrompt` | 这条工作流无需提示词 | This workflow takes no prompt | 状态行 | ComfyUI 工作流无提示词输入 | NodeParameterControls.tsx:681 | 说明 | 留 | 写了提示词以为会用上，出来跟描述无关白花钱 |
| 72 | `generationCommon.node.assetDrop.full` | 最多 {{max}} 个{{label}} | Up to {{max}} {{label}} | 报错 | 拖入超上限 | NodeParameterControls.tsx:355 | 报错 | 留 | 拖了没反应不知道为什么 |
| 73 | `generationCommon.node.assetDrop.noSlot` | 当前模式没有可放该类型的参考 | The current mode has no reference slot for this asset type | 报错 | 拖入的类型没槽 | NodeParameterControls.tsx:356、slotFileUploads.ts:46 | 报错 | 留 | 拖了没反应不知道为什么 |
| 74 | `generationCommon.parameters.missingAssetUrl` | 服务器没有返回素材 URL | The server did not return an asset URL | 报错（参考行下） | 上传后服务器没回地址 | slotFileUploads.ts:60 → NodeParameterControls.tsx:685 | 报错 | 留 | 上传没成功不说，以为参考已放上，发出去少一张 |
| 75 | `generationCommon.parameters.missingVideoUrl` | 服务器没有返回视频 URL | The server did not return a video URL | 报错（参考行下） | 上传后服务器没回地址（视频） | slotFileUploads.ts:85,120 → NodeParameterControls.tsx:685 | 报错 | 留 | 上传没成功不说，以为参考已放上，发出去少一张 |
| 76 | `generationCommon.parameters.missingImageUrl` | 服务器没有返回图片 URL | The server did not return an image URL | 报错（参考行下） | 上传后服务器没回地址（图片） | slotFileUploads.ts:122 → NodeParameterControls.tsx:685 | 报错 | 留 | 上传没成功不说，以为参考已放上，发出去少一张 |
| 77 | `generationCommon.parameters.missingAudioUrl` | 服务器没有返回音频 URL | The server did not return an audio URL | 报错（参考行下） | 上传后服务器没回地址（音频） | slotFileUploads.ts:121 → NodeParameterControls.tsx:685 | 报错 | 留 | 上传没成功不说，以为参考已放上，发出去少一张 |
| 78 | `generationCommon.parameters.sourceVideo` | 源视频 | Source video | 兜底名 | 源视频没文件名 | slotFileUploads.ts:80 | 名字 | 留 | 源视频格上没字 |
| 79 | `assetLibrary.importFailed` | 素材导入失败，请重试 | Asset import failed. Try again. | 报错 | 连线导入失败 | NodeInputReferenceEntry.tsx:54 | 报错 | 留 | 以为导进来了 |
| 80 | `generationCommon.textProcess.refHint` | 生成时接在提示词后面 | Added after the prompt when generating | 悬停浮层小标题 | 连入文字节点 | ConnectedTextChips.tsx:62 | 说明 | 留 | 不知道连进来的文字会接到提示词后面，又手抄一遍，提示词重复 |
| 81 | `generationCommon.textProcess.refKind` | 连入文字 | Connected text | 胶囊类型字 | 连入文字节点 | ConnectedTextChips.tsx:43 | 名字 | 留 | 胶囊和参考图分不开 |
| 82 | `generationCommon.textProcess.refAria` | 引用文本节点「{{title}}」 | Referenced text node “{{title}}” | 读屏名 | 连入文字节点 | ConnectedTextChips.tsx:31 | 名字 | 留 | 读屏没名字 |
| 83 | `generationCommon.textProcess.refUntitled` | 文本 | Text | 兜底名 | 文字节点没标题 | ConnectedTextChips.tsx:23 | 名字 | 留 | 胶囊上没字 |

### 四、底栏（模型、方式、参数摘要、数量、状态行）

| # | i18n 键 | 中文 | 英文 | 位置（槽） | 什么时候出现 | 文件:行 | 类 | 判决 | 删掉会怎样（ifRemoved）/ 并到哪 / 理由 |
|---|---|---|---|---|---|---|---|---|---|
| 84 | `generationCommon.parameters.model` | 模型 | Model | 读屏名 | 常驻 | InlineParameterBar.tsx:545、InlineParameterBarParts.tsx:73,103 | 名字 | 留 | 读屏没名字 |
| 85 | `generationCommon.parameters.selectModel` | 选择模型 | Select a model | 模型位文字 | 没选模型 | InlineParameterBar.tsx:546 | 名字 | 留 | 空位看不出能点 |
| 86 | `generationCommon.parameters.auto` | 自动 | Auto | 值 | 参数自动 | InlineParameterBar.tsx:307、composerBarSummary.tsx:52,71 | 名字 | 留 | 值位空白 |
| 87 | `generationCommon.parameters.retired` | 已下线 | Removed | 角标 | 模型已下线 | InlineParameterBar.tsx:263 | 状态 | 留 | 选着下线模型去发，失败 |
| 88 | `generationCommon.parameters.parameters` | 参数 | Parameters | 摘要文字 | 还没有参数值 | InlineParameterBar.tsx:319 | 名字 | 留 | 摘要钮上没字 |
| 89 | `generationCommon.parameters.generationParameters` | 生成参数 | Generation parameters | 读屏名、兜底悬停 | 常驻 | InlineParameterBar.tsx:601,603 | 名字 | 留 | 读屏没名字 |
| 90 | `generationCommon.parameters.panel` | 生成参数面板 | Generation parameters panel | 面板读屏名 | 参数面板打开 | InlineParameterBar.tsx:487 | 名字 | 并 | 并到 generationCommon.parameters.generationParameters（同一件东西两个名字）；跨面：分镜行参数 StoryboardComposerParams 同用 InlineParameterBar |
| 91 | `generationCommon.parameters.generationMode` | 生成方式 | Generation mode | 读屏名 | 模型有多种方式 | ModeBar.tsx:25、InlineParameterBar.tsx:506 | 名字 | 留 | 读屏没名字 |
| 92 | `common.select` | 选择 | Select | 方式位文字 | 方式还没选 | InlineParameterBar.tsx:357（测宽）→ 方式下拉触发钮 | 名字 | 留 | 方式位空白，看不出能点 |
| 93 | `generationCommon.modeMenu.heading` | 生成方式 | Mode | 菜单读屏名 | 方式菜单 | NodeParameterControls.tsx:522,523 | 名字 | 并 | 并到 generationCommon.parameters.generationMode（中文同字「生成方式」，英文 Mode / Generation mode 两种说法）；跨面：分镜行也直接引用：StoryboardComposerParams.tsx:192、StoryboardComposerParams.tsx:193 |
| 94 | `generationCommon.composerB3.quantity` | 数量 | Quantity | 读屏名 | 模型支持多张 | QuantitySelect.tsx:22 | 名字 | 留 | 读屏没名字 |
| 95 | `generationCommon.composerB3.quantityImage` | {{count}} 张 | ×{{count}} | 值 | 图片数量 | QuantitySelect.tsx:16 | 名字 | 留 | 值位空白 |
| 96 | `generationCommon.composerB3.quantityVideo` | {{count}} 个 | ×{{count}} | 值 | 视频数量 | QuantitySelect.tsx:16 | 名字 | 留 | 值位空白 |
| 97 | `generationCommon.composerBarV1.seconds` | {{value}}s | {{value}}s | 值 | 时长 | composerBarSummary.tsx:70 | 名字 | 留 | 值位空白 |
| 98 | `generationCommon.parameters.workflowParams` | 工作流参数 · {{count}} 项 | Workflow params · {{count}} | 摘要文字 | 工作流节点 | composerBarSummary.tsx:44 | 名字 | 留 | 值位空白 |
| 99 | `generationCommon.quickActions.actions.layerSplit` | 图层分离 | Split layers | 摘要文字 | 图层分离 | composerBarSummary.tsx:46 | 名字 | 留 | 值位空白 |
| 100 | `generationCommon.layerSplitComposer.cellLayers` | {{count}} 层 | {{count}} | 摘要值 | 图层分离 | composerBarSummary.tsx:50 | 名字 | 留 | 值位空白 |
| 101 | `generationCommon.layerSplitComposer.cellUpTo` | 最多 {{count}} 层 | up to {{count}} | 摘要值 | 图层分离 | composerBarSummary.tsx:51 | 钱 | 留 | 「最多」是层数上限，也是花钱上限 |
| 102 | `onboardingProviders.entries.modelChipEmpty` | 未连模型 | No model | 模型位状态 | 没连模型 | InlineParameterBarParts.tsx:74,104 | 状态 | 留 | 空位看不出为什么发不了 |
| 103 | `onboardingProviders.entries.connectModel` | 连接模型 | Connect | 钮名 | 没连模型 | InlineParameterBarParts.tsx:35,94 | 名字 | 留 | 钮上没字 |
| 104 | `onboardingProviders.entries.composerTooltipGeneric` | 生成要先连一个 APIMart 账户（通常几分钟），这段草稿会留着 | Generating needs an APIMart account (usually a few minutes). Your draft stays here. | 悬停 | 没连模型、指着连接钮 | NodeGenerationComposer.tsx:551、InlineParameterBarParts.tsx:39 | 说明 | 留（改短） | 怕离开去连账户会丢掉写好的提示词（「草稿会留着」管的是丢东西）；改短：删「（通常几分钟）」——Onboarding 板自己记着这句没有量具（unverified）；动板：Onboarding 板（2026-11-07） |
| 105 | `onboardingProviders.entries.composerTooltipImage` | 出图要先连一个 APIMart 账户（通常几分钟），这段草稿会留着 | Generating images needs an APIMart account (usually a few minutes). Your draft stays here. | 悬停 | 图片节点没连模型 | NodeGenerationComposer.tsx:548 | 说明 | 并 | 并到 onboardingProviders.entries.composerTooltipGeneric（三句只差「出图 / 出视频 / 生成」，节点本身已说明是哪种）；跨面：分镜行也直接引用：StoryboardComposerParams.tsx:201 |
| 106 | `onboardingProviders.entries.composerTooltipVideo` | 出视频要先连一个 APIMart 账户（通常几分钟），这段草稿会留着 | Generating video needs an APIMart account (usually a few minutes). Your draft stays here. | 悬停 | 视频节点没连模型 | NodeGenerationComposer.tsx:550 | 说明 | 并 | 并到 onboardingProviders.entries.composerTooltipGeneric；跨面：分镜行也直接引用：StoryboardComposerParams.tsx:202 |
| 107 | `runtime.modelCatalog.staleKept` | 模型目录这次没读到，仍显示上一次的清单：{{message}} | Couldn't refresh the model catalog; showing the last list: {{message}} | 状态行 | 模型目录没刷新到 | modelCatalogStatus.ts:134 → InlineParameterBar.tsx:47 | 状态 | 留 | 列表是旧的，以为新模型没上；同一句又写进 title（:47），title 删 |
| 108 | `runtime.modelCatalog.loadFailedWithMessage` | 模型目录加载失败：{{message}} | Failed to load model catalog: {{message}} | 状态行 | 模型目录读取失败 | modelCatalogStatus.ts:141 → InlineParameterBar.tsx:59 | 报错 | 留 | 没模型可选不知道为什么（卡住）；同一句又写进 title（:59），title 删 |
| 109 | `runtime.modelCatalog.healthFailed` | 模型目录健康检查失败：{{message}} | Model catalog health check failed: {{message}} | 状态行 | 目录健康检查失败 | modelCatalogStatus.ts:145 → InlineParameterBar.tsx:59 | 报错 | 留 | 没模型可选不知道为什么（卡住） |
| 110 | `runtime.modelCatalog.incomplete` | 模型目录配置不完整 | The model catalog configuration is incomplete | 状态行 | 目录配置不全 | modelCatalogStatus.ts:165 → InlineParameterBar.tsx:59 | 报错 | 留 | 没模型可选不知道为什么（卡住） |
| 111 | `generationCommon.layerSplitComposer.onlyFirstOne` | 图层分离一次只拆 1 张：拆第 1 张，第 2 张这次不用。 | Split layers takes 1 image at a time: the 1st is split, the 2nd is not used this time. | 状态行 | 图层分离放了 2 张 | LayerSplitComposerNote.tsx:16 | 说明 | 留 | 以为两张都会拆 |
| 112 | `generationCommon.layerSplitComposer.onlyFirstRest` | 图层分离一次只拆 1 张：拆第 1 张，其余 {{rest}} 张这次不用。 | Split layers takes 1 image at a time: the 1st is split, the other {{rest}} are not used this time. | 状态行 | 图层分离放了 3 张以上 | LayerSplitComposerNote.tsx:17 | 说明 | 留 | 以为两张都会拆 |
| 113 | `generationCommon.layerSplitComposer.fixedModel` | {{model}}：一张底图 + 最多 {{layers}} 张透明层，层数不能选，也不识别文字。 | {{model}} gives one base image plus up to {{layers}} transparent layers. You can't pick the layer count, and it doesn't read text. | 状态行 | 图层分离 | LayerSplitComposerNote.tsx:18 | 说明 | 留（改短） | 指望拆出文字层，白花一次钱（「不识别文字」）；改短：删「层数不能选，」——没有层数控件本身已说明 |
| 114 | `generationCommon.parameters.narrowedModeSwitch` | {{vendor}} 上没有{{modes}}—— {{targetVendor}} 上有 | {{vendor}} does not offer {{modes}} — {{targetVendor}} does | 提示条 | 这家没有要的方式、别家有 | NarrowedModeGuidanceNote.tsx:36 | 说明 | 留 | 不知道换哪家能做（卡住） |
| 115 | `generationCommon.parameters.narrowedModeSwitchAction` | 换到 {{targetVendor}} | Switch to {{targetVendor}} | 钮名 | 这家没有要的方式、别家有 | NarrowedModeGuidanceNote.tsx:46 | 名字 | 留 | 钮上没字 |
| 116 | `generationCommon.parameters.narrowedModeNone` | 你接入的这条中转发不出{{modes}}—— 已接入的模型里也没有能做的 | The relay you connected cannot send {{modes}} — none of your connected models can either | 提示条 | 哪家都没有 | NarrowedModeGuidanceNote.tsx:52 | 说明 | 留 | 以为是自己没选对，反复找 |
| 117 | `generationCommon.parameters.narrowedModeName` | 「{{mode}}」 | “{{mode}}” | 片段 | 哪家都没有 | NarrowedModeGuidanceNote.tsx:28 | 名字 | 留 | 拼句片段 |
| 118 | `generationCommon.parameters.narrowedModeSeparator` |  | ,  | 片段 | 哪家都没有 | NarrowedModeGuidanceNote.tsx:29 | 名字 | 留 | 拼句片段 |
| 119 | `generationCommon.parameters.narrowedModeGuidanceDismiss` | 关闭模式提示 | Dismiss mode availability hint | × 读屏名 | 哪家都没有 | NarrowedModeGuidanceNote.tsx:58 | 名字 | 留 | × 没名字 |

### 五、发送钮（名字与禁用理由）

| # | i18n 键 | 中文 | 英文 | 位置（槽） | 什么时候出现 | 文件:行 | 类 | 判决 | 删掉会怎样（ifRemoved）/ 并到哪 / 理由 |
|---|---|---|---|---|---|---|---|---|---|
| 120 | `generationCommon.composerB3.generateTip` | 生成 | Generate | 悬停名 | 没有价可印、能点 | NodeGenerationComposer.tsx:372 | 名字 | 留 | 箭头图标钮没名字 |
| 121 | `generationCommon.composer.generateAsset` | 生成素材 | Generate asset | 读屏名 | 还没出过结果 | NodeGenerationComposer.tsx:529 | 名字 | 并 | 并到 generationCommon.composerB3.generateTip（同一颗钮悬停叫「生成」、读屏叫「生成素材」） |
| 122 | `generationCommon.composer.regenerate` | 重新生成 | Regenerate | 悬停名、读屏名 | 已有结果 | NodeGenerationComposer.tsx:371,529、composerRun.ts:16 | 名字 | 留 | 不知道会再生成一次（再花一次钱） |
| 123 | `generationCommon.composer.generating` | 生成中… | Generating… | 禁用理由 | 生成中 | NodeGenerationComposer.tsx:367 | 理由 | 留 | 钮灰着不知道为什么 |
| 124 | `storyboardEditor.frame.generating` | 生成中 | Generating | 带字钮忙碌字 | 生成中（带字钮宿主） | ComposerSendButton.tsx:194、InlineParameterBar.tsx:358 | 状态 | 并 | 并到 generationCommon.composer.generating（同一状态两把键；画布浮框忙碌时印「···」，这把只在带字钮宿主出现）；跨面：分镜行底栏 ShotComposerBar；分镜行底栏 ShotComposerBar 同用 ComposerSendButton；分镜行参数 StoryboardComposerParams 同用 InlineParameterBar；分镜行也直接引用：StoryboardFrameActions.tsx:200、StoryboardAnchorStrip.tsx:41、StoryboardAnchorRow.tsx:369 |
| 125 | `generationCommon.composer.generateReferencesFirst` | 先生成参考，再生成本镜 | Generate references before this shot | 悬停 | 有参考还没生成 | NodeGenerationComposer.tsx:369 | 钱 | 留 | 点一下其实会先花钱生成上游参考，以为只生成这一张 |
| 126 | `generationCommon.composer.referenceCompanionRequired` | {{slot}}不能单独使用，还需要{{companions}} | {{slot}} cannot be used on its own — add {{companions}} as well | 禁用理由 | 槽位缺搭档 | NodeGenerationComposer.tsx:341 | 理由 | 留 | 钮灰着不知道缺什么 |
| 127 | `generationCommon.composer.companionOr` | 或 |  or  | 片段 | 槽位缺搭档 | NodeGenerationComposer.tsx:343 | 名字 | 留 | 拼句片段 |
| 128 | `generationCommon.observability.error.shotClaimed.generic.reason` | 这一镜由制作流程持有 | This shot is owned by the production workflow | 禁用理由 | 这一镜被制作流程占着（generic） | NodeGenerationComposer.tsx:347,348（动态键） | 理由 | 留 | 钮灰着不知道为什么 |
| 129 | `generationCommon.observability.error.shotClaimed.queued.reason` | 这一镜已在制作流程中排队 | This shot is queued in the production workflow | 禁用理由 | 这一镜被制作流程占着（queued） | NodeGenerationComposer.tsx:347,348（动态键） | 理由 | 留 | 钮灰着不知道为什么 |
| 130 | `generationCommon.observability.error.shotClaimed.awaitingConfirmation.reason` | 这一镜在等待生成确认 | This shot is waiting for generation confirmation | 禁用理由 | 这一镜被制作流程占着（awaitingConfirmation） | NodeGenerationComposer.tsx:347,348（动态键） | 理由 | 留 | 钮灰着不知道为什么 |
| 131 | `generationCommon.observability.error.shotClaimed.inFlight.reason` | 这一镜制作流程已经在生成了 | This shot is already being generated by production | 禁用理由 | 这一镜被制作流程占着（inFlight） | NodeGenerationComposer.tsx:347,348（动态键） | 理由 | 留 | 钮灰着不知道为什么 |
| 132 | `generationCommon.observability.error.shotClaimed.needsReconcile.reason` | 上一次没等到结果，可能已经扣费 | The last request got no result and may have been charged. | 禁用理由 | 上次没等到结果 | NodeGenerationComposer.tsx:347（动态键） | 钱 | 留 | 「可能已经扣费」：不知道就再发一次，可能扣两次 |
| 133 | `generationCommon.layerSplitComposer.needImage` | 先放一张要拆的图 | Add one image to split first | 禁用理由 | 图层分离没放图 | NodeGenerationComposer.tsx:351 | 理由 | 留 | 钮灰着不知道缺什么 |
| 134 | `generationCommon.composer.videoReferenceRequired` | 需要先添加参考素材（拖入 / 连线 / 点 +） | Add a reference first (drag, connect, or click +) | 禁用理由 | 视频缺参考 | NodeGenerationComposer.tsx:354 | 理由 | 留（改短） | 钮灰着不知道缺什么；改短：删括号「（拖入 / 连线 / 点 +）」——「+」就在旁边 |
| 135 | `generationCommon.composer.videoFirstFrameRequired` | 需要先连接一个图片节点作为首帧 | Connect an image node as the first frame | 禁用理由 | 视频缺首帧 | NodeGenerationComposer.tsx:355 | 理由 | 留 | 钮灰着不知道缺什么 |
| 136 | `generationCommon.composer.imageReferenceRequired` | 图生图需要参考图（拖入 / 连线 / 点 +），或切回「文生图」 | Image-to-image requires a reference image (drag, connect, or click +), or switch back to text-to-image | 禁用理由 | 图生图缺参考 | NodeGenerationComposer.tsx:358 | 理由 | 留（改短） | 钮灰着不知道缺什么；改短：删括号「（拖入 / 连线 / 点 +）」 |
| 137 | `generationCommon.composer.imageConnectionRequired` | 图生图需要参考图：请连接图片节点或添加参考，或切回「文生图」 | Image-to-image requires a reference image. Connect an image node, add a reference, or switch back to text-to-image | 禁用理由 | 图生图缺参考（不收拖放） | NodeGenerationComposer.tsx:359 | 理由 | 并 | 并到 generationCommon.composer.imageReferenceRequired（两句只差加图的办法）；跨面：electron/shared/observability/errorTaxonomy.ts:181 发前护栏报错也用它 |
| 138 | `generationCommon.composer.model3dReferenceRequired` | 图生 3D 需要一张参考图：连接图片节点或在参考槽添加，或切回「文生 3D」 | Image-to-3D requires a reference image. Connect an image node or add one to the reference slot, or switch back to text-to-3D | 禁用理由 | 图生 3D 缺参考 | NodeGenerationComposer.tsx:362 | 理由 | 留（改短） | 钮灰着不知道缺什么；改短：删「：连接图片节点或在参考槽添加」 |
| 139 | `generationCommon.composer.unsupportedKind` | 「{{kind}}」类型暂不支持直接生成 | The “{{kind}}” type cannot be generated directly yet | 禁用理由 | 这类节点不能直接生成 | NodeGenerationComposer.tsx:363 | 理由 | 留 | 钮灰着不知道缺什么 |
| 140 | `director.agent.spendBlockedRendering` | 这一镜的 3D-BOX 预演还在渲染，渲染完再生成 | This shot's 3D-BOX preview is still rendering. Generate once it is attached. | 禁用理由 | 导演预演挡住花钱（Rendering） | NodeGenerationComposer.tsx:339 → directorPreviewState.ts:275-281 | 钱 | 留 | 花钱闸为什么关着、要先做什么；不说就卡住 |
| 141 | `director.agent.spendBlockedFailed` | 这一镜的 3D-BOX 预演失败了，先重试预演再生成 | This shot's 3D-BOX preview failed. Retry the preview before generating. | 禁用理由 | 导演预演挡住花钱（Failed） | NodeGenerationComposer.tsx:339 → directorPreviewState.ts:275-281 | 钱 | 留 | 花钱闸为什么关着、要先做什么；不说就卡住 |
| 142 | `director.agent.spendBlockedStale` | 预演挂上之后导演台又改过，先重渲预演再生成 | The 3D-BOX scene changed after this preview was attached. Re-render the preview before generating. | 禁用理由 | 导演预演挡住花钱（Stale） | NodeGenerationComposer.tsx:339 → directorPreviewState.ts:275-281 | 钱 | 留 | 花钱闸为什么关着、要先做什么；不说就卡住 |
| 143 | `director.agent.spendBlockedNotAttached` | 这一镜的预演还没挂上，先在导演台点「出成片」 | This shot's preview is not attached yet. Click ‘Produce’ in the director first. | 禁用理由 | 导演预演挡住花钱（NotAttached） | NodeGenerationComposer.tsx:339 → directorPreviewState.ts:275-281 | 钱 | 留 | 花钱闸为什么关着、要先做什么；不说就卡住 |
| 144 | `director.agent.spendBlockedTooLong` | 这一镜的 3D-BOX 预演超过时长上限，先在导演台改短再生成 | This shot's 3D-BOX scene is longer than the preview limit. Shorten it in the director before generating. | 禁用理由 | 导演预演挡住花钱（TooLong） | NodeGenerationComposer.tsx:339 → directorPreviewState.ts:275-281 | 钱 | 留 | 花钱闸为什么关着、要先做什么；不说就卡住 |
| 145 | `director.agent.previewRerender` | 重渲预演 | Re-render preview | 钮名 | 导演预演 | NodeGenerationComposer.tsx:519 | 名字 | 留 | 钮上没字 |
| 146 | `generationCommon.batchPlan.authorizationFailed` | 生成授权失败 | Generation authorization failed | 报错 | 生成授权失败 | NodeGenerationComposer.tsx:310 | 报错 | 留 | 点了没反应不知道为什么 |
| 147 | `libraries.gallery.appended` | 已追加到节点 | Appended to node | 撤销提示 | 点预设追加到提示词 | NodeGenerationComposer.tsx:296 | 状态 | 留 | 撤销入口跟着没了，误点要手删 |

### 六、花钱（价格胶囊、悬停、单位菜单、余额不足）

| # | i18n 键 | 中文 | 英文 | 位置（槽） | 什么时候出现 | 文件:行 | 类 | 判决 | 删掉会怎样（ifRemoved）/ 并到哪 / 理由 |
|---|---|---|---|---|---|---|---|---|---|
| 148 | `generationCommon.composer.sendCost.creditsPill` | {{value}} 点 | {{value}} credits | 价格胶囊 | 积分口径有价 | sendCostFormat.ts:207 | 钱 | 留 | 金额（不误伤清单）；估价口径（estimate）不带 ≈（F2）；「点」只用于别家供应商自己的点数，APIMart 叫「积分」，是有意区分（F3，已核）；动板：ModelSurfaces 板 cost.send-pill |
| 149 | `generationCommon.composer.sendCost.unknownPill` | 价未知 | No estimate | 价格胶囊 | 估不出价 | sendCostFormat.ts:286 | 钱 | 留 | 不知道这次花多少，以为不花钱 |
| 150 | `generationCommon.composer.sendCost.estimate` | 这次约 {{value}} 积分（{{usd}}）。按{{vendor}}公开价估，出完按{{vendor}}实际扣费记。 | About {{value}} credits ({{usd}}) this time. Estimated at the {{vendor}} public rate. Recorded at the actual {{vendor}} charge once done. | 价格悬停 | 有价、指着发送钮 | sendCostFormat.ts:302-305 | 钱 | 留 | 积分单位下估价胶囊只印数字、不带 ≈（APIMart 默认单位就是积分，胶囊印「19.5」加硬币图标；别家点数印「153 点」），这句的「约」是不悬停、不展开菜单就看不到的唯一「预估」；动板：ModelSurfaces 板 cost.hover；跨面：Agent 花钱卡（agentPanelSpendCard.ts）共用格式 |
| 151 | `generationCommon.composer.sendCost.estimateCny` | 这次约 {{cny}}（{{value}} 积分）。按{{vendor}}公开价与人民银行中间价（{{date}}，{{pair}}）估。出完按{{vendor}}实际扣费记。 | About {{cny}} ({{value}} credits). Converted at PBOC midpoint ({{date}}, {{pair}}) from the {{vendor}} public rate. Recorded at the actual {{vendor}} charge once done. | 价格悬停 | 有价、指着发送钮 | sendCostFormat.ts:302-305 | 钱 | 留 | 金额 + 「约 / 至少 / 按 token」口径，单次点击没有确认卡，这里就是花钱那一刻；动板：ModelSurfaces 板 cost.hover；跨面：Agent 花钱卡（agentPanelSpendCard.ts）共用格式 |
| 152 | `generationCommon.composer.sendCost.estimateUsd` | 这次约 {{usd}}（{{value}} 积分）。按{{vendor}}公开价估，出完按{{vendor}}实际扣费记。 | About {{usd}} ({{value}} credits). Estimated at the {{vendor}} public rate. Recorded at the actual {{vendor}} charge once done. | 价格悬停 | 有价、指着发送钮 | sendCostFormat.ts:302-305 | 钱 | 留 | 金额 + 「约 / 至少 / 按 token」口径，单次点击没有确认卡，这里就是花钱那一刻；动板：ModelSurfaces 板 cost.hover；跨面：Agent 花钱卡（agentPanelSpendCard.ts）共用格式 |
| 153 | `generationCommon.composer.sendCost.outputEstimate` | 仅输出约 {{value}} 积分（{{usd}}）· 实际按 token 结算 | Output estimate {{value}} credits ({{usd}}) · billed by actual tokens | 价格悬停 | 有价、指着发送钮 | sendCostFormat.ts:302-305 | 钱 | 留 | 金额 + 「约 / 至少 / 按 token」口径，单次点击没有确认卡，这里就是花钱那一刻；动板：ModelSurfaces 板 cost.hover；跨面：Agent 花钱卡（agentPanelSpendCard.ts）共用格式 |
| 154 | `generationCommon.composer.sendCost.outputEstimateCny` | 仅输出约 {{cny}}（{{value}} 积分）。按人民银行中间价（{{date}}，{{pair}}）估，实际按 token 结算。 | Output estimate {{cny}} ({{value}} credits). Converted at PBOC midpoint ({{date}}, {{pair}}), billed by actual tokens. | 价格悬停 | 有价、指着发送钮 | sendCostFormat.ts:302-305 | 钱 | 留 | 金额 + 「约 / 至少 / 按 token」口径，单次点击没有确认卡，这里就是花钱那一刻；动板：ModelSurfaces 板 cost.hover；跨面：Agent 花钱卡（agentPanelSpendCard.ts）共用格式 |
| 155 | `generationCommon.composer.sendCost.outputEstimateUsd` | 仅输出约 {{usd}}（{{value}} 积分）。按{{vendor}}公开价估，实际按 token 结算。 | Output estimate {{usd}} ({{value}} credits). Estimated at the {{vendor}} public rate, billed by actual tokens. | 价格悬停 | 有价、指着发送钮 | sendCostFormat.ts:302-305 | 钱 | 留 | 金额 + 「约 / 至少 / 按 token」口径，单次点击没有确认卡，这里就是花钱那一刻；动板：ModelSurfaces 板 cost.hover；跨面：Agent 花钱卡（agentPanelSpendCard.ts）共用格式 |
| 156 | `generationCommon.composer.sendCost.lowerBound` | 至少约 {{value}} 积分（{{usd}}）。价目只公开了输出部分，参考素材另计，出完按{{vendor}}实际扣费记。 | At least about {{value}} credits ({{usd}}). The price list covers the output only; reference media are billed on top. Recorded at the actual {{vendor}} charge once done. | 价格悬停 | 有价、指着发送钮 | sendCostFormat.ts:302-305 | 钱 | 留 | 金额 + 「约 / 至少 / 按 token」口径，单次点击没有确认卡，这里就是花钱那一刻；动板：ModelSurfaces 板 cost.hover；跨面：Agent 花钱卡（agentPanelSpendCard.ts）共用格式 |
| 157 | `generationCommon.composer.sendCost.lowerBoundCny` | 至少约 {{cny}}（{{value}} 积分）。价目只公开了输出部分，参考素材另计；按人民银行中间价（{{date}}，{{pair}}）估，出完按{{vendor}}实际扣费记。 | At least about {{cny}} ({{value}} credits). The price list covers the output only; reference media are billed on top. Converted at PBOC midpoint ({{date}}, {{pair}}); recorded at the actual {{vendor}} charge once done. | 价格悬停 | 有价、指着发送钮 | sendCostFormat.ts:302-305 | 钱 | 留 | 金额 + 「约 / 至少 / 按 token」口径，单次点击没有确认卡，这里就是花钱那一刻；动板：ModelSurfaces 板 cost.hover；跨面：Agent 花钱卡（agentPanelSpendCard.ts）共用格式 |
| 158 | `generationCommon.composer.sendCost.lowerBoundUsd` | 至少约 {{usd}}（{{value}} 积分）。价目只公开了输出部分，参考素材另计，出完按{{vendor}}实际扣费记。 | At least about {{usd}} ({{value}} credits). The price list covers the output only; reference media are billed on top. Recorded at the actual {{vendor}} charge once done. | 价格悬停 | 有价、指着发送钮 | sendCostFormat.ts:302-305 | 钱 | 留 | 金额 + 「约 / 至少 / 按 token」口径，单次点击没有确认卡，这里就是花钱那一刻；动板：ModelSurfaces 板 cost.hover；跨面：Agent 花钱卡（agentPanelSpendCard.ts）共用格式 |
| 159 | `generationCommon.composer.sendCost.usdOnlyEstimate` | 这次约 {{usd}}。按{{vendor}}公开价估，出完按{{vendor}}实际扣费记。 | About {{usd}} this time. Estimated at the {{vendor}} public rate. Recorded at the actual {{vendor}} charge once done. | 价格悬停 | 有价、指着发送钮 | sendCostFormat.ts:309-312 | 钱 | 留 | 金额 + 「约 / 至少 / 按 token」口径，单次点击没有确认卡，这里就是花钱那一刻；动板：ModelSurfaces 板 cost.hover；跨面：Agent 花钱卡（agentPanelSpendCard.ts）共用格式 |
| 160 | `generationCommon.composer.sendCost.usdOnlyEstimateCny` | 这次约 {{cny}}（{{usd}}）。按{{vendor}}公开价与人民银行中间价（{{date}}，{{pair}}）估。出完按{{vendor}}实际扣费记。 | About {{cny}} ({{usd}}). Converted at PBOC midpoint ({{date}}, {{pair}}) from the {{vendor}} public rate. Recorded at the actual {{vendor}} charge once done. | 价格悬停 | 有价、指着发送钮 | sendCostFormat.ts:309-312 | 钱 | 留 | 金额 + 「约 / 至少 / 按 token」口径，单次点击没有确认卡，这里就是花钱那一刻；动板：ModelSurfaces 板 cost.hover；跨面：Agent 花钱卡（agentPanelSpendCard.ts）共用格式 |
| 161 | `generationCommon.composer.sendCost.usdOnlyOutputEstimateCny` | 仅输出约 {{cny}}（{{usd}}）。按人民银行中间价（{{date}}，{{pair}}）估，实际按 token 结算。 | Output estimate {{cny}} ({{usd}}). Converted at PBOC midpoint ({{date}}, {{pair}}), billed by actual tokens. | 价格悬停 | 有价、指着发送钮 | sendCostFormat.ts:309-312 | 钱 | 留 | 金额 + 「约 / 至少 / 按 token」口径，单次点击没有确认卡，这里就是花钱那一刻；动板：ModelSurfaces 板 cost.hover；跨面：Agent 花钱卡（agentPanelSpendCard.ts）共用格式 |
| 162 | `generationCommon.composer.sendCost.usdOnlyLowerBound` | 至少约 {{usd}}。价目只公开了输出部分，参考素材另计，出完按{{vendor}}实际扣费记。 | At least about {{usd}}. The price list covers the output only; reference media are billed on top. Recorded at the actual {{vendor}} charge once done. | 价格悬停 | 有价、指着发送钮 | sendCostFormat.ts:309-312 | 钱 | 留 | 金额 + 「约 / 至少 / 按 token」口径，单次点击没有确认卡，这里就是花钱那一刻；动板：ModelSurfaces 板 cost.hover；跨面：Agent 花钱卡（agentPanelSpendCard.ts）共用格式 |
| 163 | `generationCommon.composer.sendCost.usdOnlyLowerBoundCny` | 至少约 {{cny}}（{{usd}}）。价目只公开了输出部分，参考素材另计；按人民银行中间价（{{date}}，{{pair}}）估，出完按{{vendor}}实际扣费记。 | At least about {{cny}} ({{usd}}). The price list covers the output only; reference media are billed on top. Converted at PBOC midpoint ({{date}}, {{pair}}); recorded at the actual {{vendor}} charge once done. | 价格悬停 | 有价、指着发送钮 | sendCostFormat.ts:309-312 | 钱 | 留 | 金额 + 「约 / 至少 / 按 token」口径，单次点击没有确认卡，这里就是花钱那一刻；动板：ModelSurfaces 板 cost.hover；跨面：Agent 花钱卡（agentPanelSpendCard.ts）共用格式 |
| 164 | `generationCommon.composer.sendCost.creditsEstimate` | 这次约 {{value}} 点。按{{vendor}}公开价目估，出完按{{vendor}}实际扣费记。 | About {{value}} credits this time. Estimated at the {{vendor}} public rate. Recorded at the actual {{vendor}} charge once done. | 价格悬停 | 有价、指着发送钮 | sendCostFormat.ts:316-319 | 钱 | 留 | 积分单位下估价胶囊只印数字、不带 ≈（APIMart 默认单位就是积分，胶囊印「19.5」加硬币图标；别家点数印「153 点」），这句的「约」是不悬停、不展开菜单就看不到的唯一「预估」；动板：ModelSurfaces 板 cost.hover；跨面：Agent 花钱卡（agentPanelSpendCard.ts）共用格式 |
| 165 | `generationCommon.composer.sendCost.creditsUpperBound` | 最多约 {{value}} 点。按{{vendor}}公开价目和上限估，出完按{{vendor}}实际扣费记。 | At most about {{value}} credits. Estimated at the {{vendor}} public rate for the upper limit. Recorded at the actual {{vendor}} charge once done. | 价格悬停 | 有价、指着发送钮 | sendCostFormat.ts:316-319 | 钱 | 留 | 金额 + 「约 / 至少 / 按 token」口径，单次点击没有确认卡，这里就是花钱那一刻；动板：ModelSurfaces 板 cost.hover；跨面：Agent 花钱卡（agentPanelSpendCard.ts）共用格式 |
| 166 | `generationCommon.composer.sendCost.creditsLowerBound` | 至少约 {{value}} 点。价目只公开了输出部分，参考素材另计，出完按{{vendor}}实际扣费记。 | At least about {{value}} credits. The price list covers the output only; reference media are billed on top. Recorded at the actual {{vendor}} charge once done. | 价格悬停 | 有价、指着发送钮 | sendCostFormat.ts:316-319 | 钱 | 留 | 金额 + 「约 / 至少 / 按 token」口径，单次点击没有确认卡，这里就是花钱那一刻；动板：ModelSurfaces 板 cost.hover；跨面：Agent 花钱卡（agentPanelSpendCard.ts）共用格式 |
| 167 | `generationCommon.composer.sendCost.upperBound` | 最多约 {{value}} 积分（{{usd}}）。按{{vendor}}公开价和层数上限估，实际按拆出的层数结算，出完按{{vendor}}实际扣费记。 | At most about {{value}} credits ({{usd}}). Estimated at the {{vendor}} public rate for the layer limit; billed by the layers actually split out, recorded at the actual {{vendor}} charge once done. | 价格悬停 | 图层分离（有上限） | sendCostFormat.ts:304,311 | 钱 | 留（改短） | 「最多」是花钱上限；改短：「实际按拆出的层数结算」和「出完按X实际扣费记」都在说以实际为准，并成一句；值钉在 scripts/check-i18n-no-cost-claims.mjs:70 起的精确值表，改短同改；动板：ModelSurfaces 板 cost.hover；跨面：Agent 花钱卡（agentPanelSpendCard.ts）共用格式 |
| 168 | `generationCommon.composer.sendCost.upperBoundCny` | 最多约 {{cny}}（{{value}} 积分）。按{{vendor}}公开价、层数上限与人民银行中间价（{{date}}，{{pair}}）估，实际按拆出的层数结算，出完按{{vendor}}实际扣费记。 | At most about {{cny}} ({{value}} credits). Converted at PBOC midpoint ({{date}}, {{pair}}) from the {{vendor}} public rate for the layer limit; billed by the layers actually split out, recorded at the actual {{vendor}} charge once done. | 价格悬停 | 图层分离（有上限） | sendCostFormat.ts:304,311 | 钱 | 留（改短） | 「最多」是花钱上限；改短：「实际按拆出的层数结算」和「出完按X实际扣费记」都在说以实际为准，并成一句；值钉在 scripts/check-i18n-no-cost-claims.mjs:70 起的精确值表，改短同改；动板：ModelSurfaces 板 cost.hover；跨面：Agent 花钱卡（agentPanelSpendCard.ts）共用格式 |
| 169 | `generationCommon.composer.sendCost.upperBoundUsd` | 最多约 {{usd}}（{{value}} 积分）。按{{vendor}}公开价和层数上限估，实际按拆出的层数结算，出完按{{vendor}}实际扣费记。 | At most about {{usd}} ({{value}} credits). Estimated at the {{vendor}} public rate for the layer limit; billed by the layers actually split out, recorded at the actual {{vendor}} charge once done. | 价格悬停 | 图层分离（有上限） | sendCostFormat.ts:304,311 | 钱 | 留（改短） | 「最多」是花钱上限；改短：「实际按拆出的层数结算」和「出完按X实际扣费记」都在说以实际为准，并成一句；值钉在 scripts/check-i18n-no-cost-claims.mjs:70 起的精确值表，改短同改；动板：ModelSurfaces 板 cost.hover；跨面：Agent 花钱卡（agentPanelSpendCard.ts）共用格式 |
| 170 | `generationCommon.composer.sendCost.usdOnlyUpperBound` | 最多约 {{usd}}。按{{vendor}}公开价和层数上限估，实际按拆出的层数结算，出完按{{vendor}}实际扣费记。 | At most about {{usd}}. Estimated at the {{vendor}} public rate for the layer limit; billed by the layers actually split out, recorded at the actual {{vendor}} charge once done. | 价格悬停 | 图层分离（有上限） | sendCostFormat.ts:304,311 | 钱 | 留（改短） | 「最多」是花钱上限；改短：「实际按拆出的层数结算」和「出完按X实际扣费记」都在说以实际为准，并成一句；值钉在 scripts/check-i18n-no-cost-claims.mjs:70 起的精确值表，改短同改；动板：ModelSurfaces 板 cost.hover；跨面：Agent 花钱卡（agentPanelSpendCard.ts）共用格式 |
| 171 | `generationCommon.composer.sendCost.usdOnlyUpperBoundCny` | 最多约 {{cny}}（{{usd}}）。按{{vendor}}公开价、层数上限与人民银行中间价（{{date}}，{{pair}}）估，实际按拆出的层数结算，出完按{{vendor}}实际扣费记。 | At most about {{cny}} ({{usd}}). Converted at PBOC midpoint ({{date}}, {{pair}}) from the {{vendor}} public rate for the layer limit; billed by the layers actually split out, recorded at the actual {{vendor}} charge once done. | 价格悬停 | 图层分离（有上限） | sendCostFormat.ts:304,311 | 钱 | 留（改短） | 「最多」是花钱上限；改短：「实际按拆出的层数结算」和「出完按X实际扣费记」都在说以实际为准，并成一句；值钉在 scripts/check-i18n-no-cost-claims.mjs:70 起的精确值表，改短同改；动板：ModelSurfaces 板 cost.hover；跨面：Agent 花钱卡（agentPanelSpendCard.ts）共用格式 |
| 172 | `generationCommon.composer.sendCost.usdOnlyOutputEstimate` | 仅输出约 {{usd}} · 实际按 token 结算，出完按{{vendor}}实际扣费记。 | Output estimate {{usd}} · billed by actual tokens. Recorded at the actual {{vendor}} charge once done. | 价格悬停 | 按 token 计价 | sendCostFormat.ts:310,317 | 钱 | 留（改短） | 只估了输出部分，不说就以为是全价；改短：「实际按 token 结算」和「出完按X实际扣费记」并成一句；值钉在 scripts/check-i18n-no-cost-claims.mjs:70 起的精确值表，改短同改；动板：ModelSurfaces 板 cost.hover；跨面：Agent 花钱卡（agentPanelSpendCard.ts）共用格式 |
| 173 | `generationCommon.composer.sendCost.creditsOutputEstimate` | 仅输出约 {{value}} 点 · 实际按 token 结算，出完按{{vendor}}实际扣费记。 | Output estimate {{value}} credits · billed by actual tokens. Recorded at the actual {{vendor}} charge once done. | 价格悬停 | 按 token 计价 | sendCostFormat.ts:310,317 | 钱 | 留（改短） | 只估了输出部分，不说就以为是全价；改短：「实际按 token 结算」和「出完按X实际扣费记」并成一句；值钉在 scripts/check-i18n-no-cost-claims.mjs:70 起的精确值表，改短同改；动板：ModelSurfaces 板 cost.hover；跨面：Agent 花钱卡（agentPanelSpendCard.ts）共用格式 |
| 174 | `generationCommon.composer.sendCost.catalogEstimate` | 这次约 {{value}} 积分。按你在模型目录里填的价算，出完按实际扣费记。 | About {{value}} credits this time, from the price you set in the model catalog. Recorded at the actual charge once done. | 价格悬停 | 用户自填目录价 | sendCostFormat.ts:336 | 钱 | 留 | 不知道这价是自己填的、不是供应商的 |
| 175 | `generationCommon.composer.sendCost.catalogPartialSelection` | 参数还没选全，按已选的参数估。 | Not every option is chosen yet; estimated from the ones you picked. | 价格悬停尾句 | 参数没选全 | sendCostFormat.ts:337 | 钱 | 留 | 没选全时价偏低，以为就这么多 |
| 176 | `generationCommon.composer.sendCost.durationDouble` | 超过 {{after}} 秒整条按双倍计。 | Clips over {{after}} s are billed at 2× for the entire clip. | 价格悬停尾句 | 超时长翻倍 | sendCostFormat.ts:342 | 钱 | 留 | 拉长几秒整条翻倍不知道 |
| 177 | `generationCommon.composer.sendCost.durationMultiplier` | 超过 {{after}} 秒整条按 {{multiplier}} 倍计。 | Clips over {{after}} s are billed at {{multiplier}}× for the entire clip. | 价格悬停尾句 | 超时长加倍 | sendCostFormat.ts:343 | 钱 | 留 | 拉长几秒整条翻倍不知道 |
| 178 | `generationCommon.composer.sendCost.asOf` | 价目日期 {{date}}。 | Price list dated {{date}}. | 价格悬停尾句 | 有价目日期 | sendCostFormat.ts:297 | 钱 | 留 | 估价的依据日期；供应商改价后用户无从判断估价旧不旧；人民币句里另有中间价日期，同一悬停两个日期（§8 第二处打架） |
| 179 | `generationCommon.composer.sendCost.creditsUsdConversion` | 按换算口径（{{date}}）约 {{usd}}。 | About {{usd}} at the {{date}} conversion rate. | 价格悬停尾句 | 积分口径 | sendCostFormat.ts:353 | 钱 | 留 | 不知道这些积分折多少钱 |
| 180 | `generationCommon.composer.sendCost.unknown.inputMedia` | 带参考素材的价目没公开，出完按{{vendor}}实际扣费记。 | The price list does not cover reference media. Recorded at the actual {{vendor}} charge once done. | 价格悬停 | 估不出价（inputMedia） | sendCostFormat.ts:268-272 | 钱 | 留 | 只见「价未知」，不知道为什么、怎样才能估出来；动板：ModelSurfaces 板 cost.hover；跨面：Agent 花钱卡（agentPanelSpendCard.ts）共用格式 |
| 181 | `generationCommon.composer.sendCost.unknown.token` | 这个模型按 token 计费，出完才知道用量。 | This model is billed by tokens; usage is known only after it finishes. | 价格悬停 | 估不出价（token） | sendCostFormat.ts:268-272 | 钱 | 留 | 只见「价未知」，不知道为什么、怎样才能估出来；动板：ModelSurfaces 板 cost.hover；跨面：Agent 花钱卡（agentPanelSpendCard.ts）共用格式 |
| 182 | `generationCommon.composer.sendCost.unknown.tiered` | 这个模型按档位计费，出完才定档。 | This model is billed in tiers; the tier is set once it finishes. | 价格悬停 | 估不出价（tiered） | sendCostFormat.ts:268-272 | 钱 | 留 | 只见「价未知」，不知道为什么、怎样才能估出来；动板：ModelSurfaces 板 cost.hover；跨面：Agent 花钱卡（agentPanelSpendCard.ts）共用格式 |
| 183 | `generationCommon.composer.sendCost.unknown.autoParam` | 有选项还是「自动」或没选定，选定后能估。 | An option is still on Auto or unset; pick one to get an estimate. | 价格悬停 | 估不出价（autoParam） | sendCostFormat.ts:268-272 | 钱 | 留 | 只见「价未知」，不知道为什么、怎样才能估出来；动板：ModelSurfaces 板 cost.hover；跨面：Agent 花钱卡（agentPanelSpendCard.ts）共用格式 |
| 184 | `generationCommon.composer.sendCost.unknown.notListed` | 价目里还没有这个模型的这组选项，出完按{{vendor}}实际扣费记。 | The price list has no entry for this model with these options. Recorded at the actual {{vendor}} charge once done. | 价格悬停 | 估不出价（notListed） | sendCostFormat.ts:268-272 | 钱 | 留 | 只见「价未知」，不知道为什么、怎样才能估出来；动板：ModelSurfaces 板 cost.hover；跨面：Agent 花钱卡（agentPanelSpendCard.ts）共用格式 |
| 185 | `generationCommon.composer.sendCost.vendorFallback` | 当前供应商 | the vendor | 片段 | 供应商没名字 | sendCostFormat.ts:78 | 名字 | 留 | 拼句片段 |
| 186 | `generationCommon.composer.sendCost.unitMenuHeading` | 预计 | Estimated | 菜单组标题 | 展开单位菜单 | sendCostFormat.ts:245 | 钱 | 留 | 菜单里三项金额的「预估」标记 |
| 187 | `generationCommon.composer.sendCost.unitMenuAria` | 切换约价显示单位 | Switch estimate unit | 菜单读屏名 | 有单位菜单 | sendCostFormat.ts:249 | 名字 | 留 | 读屏没名字 |
| 188 | `generationCommon.composer.sendCost.unitSwitchAria` | 当前约价 {{amount}}，点击切换显示单位 | Estimate {{amount}}; click to switch display unit | 读屏名 | 有单位菜单 | sendCostFormat.ts:255 | 名字 | 留 | 读屏没名字（含当前金额） |
| 189 | `generationCommon.composer.sendCost.unitCredits` | 积分 | Credits | 菜单项 | 展开单位菜单 | sendCostFormat.ts:228-238 | 名字 | 留 | 菜单项没字 |
| 190 | `generationCommon.composer.sendCost.unitCny` | 人民币 | CNY | 菜单项 | 展开单位菜单 | sendCostFormat.ts:228-238 | 名字 | 留 | 菜单项没字 |
| 191 | `generationCommon.composer.sendCost.unitUsd` | 美元 | USD | 菜单项 | 展开单位菜单 | sendCostFormat.ts:228-238 | 名字 | 留 | 菜单项没字 |
| 192 | `generationCommon.composer.sendCostLowBalance.shortfall` | 还差 {{value}} 积分 | Short {{value}} credits | 价格胶囊 | 余额不够这次 | sendCostLowBalance.ts:39 | 钱 | 留 | 不知道钱不够，发出去失败 |
| 193 | `generationCommon.composer.sendCostLowBalance.topUp` | 去充值 | Top up | 钮 | 余额不够这次 | sendCostLowBalance.ts:40 | 名字 | 留 | 钮上没字 |
| 194 | `generationCommon.composer.sendCostLowBalance.topUpAria` | 去{{vendor}}充值（还差 {{value}} 积分） | Top up on {{vendor}} (short {{value}} credits) | 读屏名 | 余额不够这次 | sendCostLowBalance.ts:41 | 名字 | 留 | 读屏没名字 |
| 195 | `generationCommon.composer.sendCostLowBalance.description` | 当前余额约 {{balance}} 积分，这次约需 {{need}} 积分，还差 {{shortfall}} 积分。充值后返回即可继续生成。 | Current balance is about {{balance}} credits; this run needs about {{need}} credits ({{shortfall}} short). Return after topping up to continue. | 悬停 | 余额不够这次 | sendCostLowBalance.ts:42 | 钱 | 留（改短） | 看不到余额和这次约要多少；改短：删「还差 {{shortfall}} 积分」（胶囊上已写）和「充值后返回即可继续生成」（钮名「去充值」已说）；中英文值钉在 scripts/check-i18n-no-cost-claims.mjs:120 的精确值表，改短同 commit 改 |
| 196 | `modelSetup.apimartVerification.connected` | 已连接 APIMart | Connected to APIMart | 4 秒提示 | 刚连上 APIMart 回到浮框 | ApimartConnectedHint.tsx:26 | 状态 | 改状态 | 模型位从「未连模型」变成模型名就是连上了；动板：Onboarding 板（「成功只写已连接」） |
| 197 | `modelSetup.apimartVerification.connectedBalance` |  · 余额 {{value}} 积分 |  · Balance {{value}} credits | 4 秒提示尾巴 | 刚连上 APIMart 回到浮框 | ApimartConnectedHint.tsx:27 | 钱 | 改状态 | 余额只在钱不够时才要紧，那时余额不足态（sendCostLowBalance）会说；动板：Onboarding 板 |

## 3. 判为删、并、改成状态的键：源码里的全部引用

搜索范围：`src electron tests scripts docs/design/boards`，排除 `src/i18n/locales`，按整键匹配（复数后缀也算）。动态拼出来的键（`shotClaimed.${…}.reason`、`nodeRegistry.${kind}.placeholder`）搜不到不代表没人用，这类键都判为留，不在这张清单里。

- `generationCommon.composer.uploadingEllipsis`（改状态）：src/workbench/generationCanvas/nodes/NodeGenerationComposer.tsx:568
- `generationCommon.composer.uploading`（删）：src/workbench/generationCanvas/nodes/NodeGenerationComposer.tsx:567
- `generationCommon.parameters.help.returnLastFrame`（删）：src/workbench/generationCanvas/nodes/controls/AdvancedSettings.tsx:27
- `assetLibrary.refRow.allFull`（并）：src/workbench/generationCanvas/nodes/controls/referenceRowTail.tsx:28、tests/ux/mode-bar.walk.mjs:280
- `assetLibrary.refRow.sourceLibrary`（删）：src/workbench/assets/AssetReference.tsx:150
- `assetLibrary.refRow.sourceUpload`（删）：src/workbench/assets/AssetReference.tsx:150
- `assetLibrary.refRow.tipConnected`（并）：src/workbench/generationCanvas/nodes/NodeInputReferenceEntry.tsx:41、src/workbench/assets/AssetReference.tsx:158
- `assetLibrary.refRow.lastFrameOptional`（并）：src/workbench/assets/AssetReference.tsx:204、tests/ux/composer-b3.walk.mjs:233、tests/ux/_composerReferenceRow.test.mjs:63、tests/ux/_composerReferenceRow.test.mjs:114、tests/ux/_composerReferenceRow.test.mjs:121
- `generationCommon.parameters.channelSingleReferenceOnly`（删）：src/workbench/generationCanvas/nodes/NodeParameterControls.tsx:392
- `generationCommon.parameters.panel`（并）：src/workbench/generationCanvas/nodes/InlineParameterBar.tsx:487
- `generationCommon.modeMenu.heading`（并）：src/workbench/generationCanvas/nodes/NodeParameterControls.tsx:522、src/workbench/generationCanvas/nodes/NodeParameterControls.tsx:523、src/workbench/creation/storyboard/shotRow/StoryboardComposerParams.tsx:192、src/workbench/creation/storyboard/shotRow/StoryboardComposerParams.tsx:193、src/workbench/creation/storyboard/shotRow/ShotComposerBar.imageMode.test.ts:41、src/workbench/generation/list/threeSurfacesParity.goal.test.tsx:444、src/devlab/designLab/nodeComposerBar/nodeComposerB3LabKit.tsx:390、tests/ux/relay-capability-projection.walk.mjs:85、tests/ux/relay-capability-projection.walk.mjs:123、tests/ux/_catalogMediaRestSamples.mjs:105、tests/ux/composer-b3.walk.mjs:77、tests/ux/mode-bar.walk.mjs:73、tests/ux/mode-bar.walk.mjs:144、tests/ux/mode-bar.walk.mjs:185、tests/ux/mode-bar-replay.walk.mjs:46、tests/ux/composer-params.walk.mjs:137、tests/ux/composer-params.walk.mjs:323、tests/ux/composer-params.walk.mjs:375、tests/ux/_modeMenu.mjs:25
- `onboardingProviders.entries.composerTooltipImage`（并）：src/ui/onboarding/onboardingS7aEntries.test.tsx:135、src/ui/onboarding/onboardingS7aEntries.test.tsx:155、src/workbench/generationCanvas/nodes/NodeGenerationComposer.tsx:548、src/workbench/creation/storyboard/shotRow/StoryboardComposerParams.tsx:201、tests/ux/t5-onboarding-s7a.walk.mjs:285、tests/ux/t5-onboarding-s7a.walk.mjs:321
- `onboardingProviders.entries.composerTooltipVideo`（并）：src/workbench/generationCanvas/nodes/NodeGenerationComposer.tsx:550、src/workbench/creation/storyboard/shotRow/StoryboardComposerParams.tsx:202
- `generationCommon.composer.generateAsset`（并）：src/workbench/generationCanvas/nodes/NodeGenerationComposer.tsx:529、src/workbench/generationCanvas/nodes/nodeComposerModelIdentity.test.tsx:14、tests/ux/layer-split.walk.mjs:30、tests/ux/sample-mode.walk.mjs:166、tests/ux/fullcheck/judge.node-test.mjs:140、tests/ux/telemetry-failure-reason.walk.mjs:140、tests/ux/vendor-rejected-honest-reason.walk.mjs:99、tests/ux/vendor-rejected-honest-reason.walk.mjs:119、tests/ux/canvas-batch-production.walk.mjs:383、tests/ux/canvas-batch-production.walk.mjs:393、tests/ux/canvas-batch-production.walk.mjs:399、tests/ux/canvas-batch-production.walk.mjs:406、tests/ux/canvas-batch-production.walk.mjs:597、tests/perf/gen-landing-bench.mjs:114、tests/perf/canvas-scale/workbenchScenarios.mjs:1166
- `storyboardEditor.frame.generating`（并）：src/workbench/generationCanvas/nodes/ComposerSendButton.tsx:194、src/workbench/generationCanvas/nodes/InlineParameterBar.tsx:358、src/workbench/creation/storyboard/shotRow/ShotBusyStates.test.ts:34、src/workbench/creation/storyboard/shotRow/StoryboardFrameActions.tsx:200、src/workbench/creation/storyboard/anchorZone/StoryboardAnchorStrip.tsx:41、src/workbench/creation/storyboard/anchorZone/StoryboardAnchorRow.tsx:369
- `generationCommon.composer.imageConnectionRequired`（并）：src/workbench/generationCanvas/nodes/NodeGenerationComposer.tsx:359、electron/shared/observability/errorTaxonomy.ts:181
- `modelSetup.apimartVerification.connected`（改状态）：src/ui/onboarding/ApimartConnectedHint.tsx:26
- `modelSetup.apimartVerification.connectedBalance`（改状态）：src/ui/onboarding/ApimartConnectedHint.tsx:27、tests/ux/t5-onboarding-s6.walk.mjs:203、scripts/check-i18n-no-cost-claims.mjs:127

### 顺带：不在本面、`src` 里静态引用为 0 的疑似死键（只报告，不判；列出的是测试和走查里的引用）

- `generationCommon.composer.generate`：tests/ux/model-access-journeys/ui-driver.mjs:54、tests/ux/model-access-journeys/ui-driver.mjs:65、tests/ux/canvas-mode-reopen.walk.mjs:20、tests/ux/video-mode-revert.walk.mjs:22（中文：生成）
- `generationCommon.composer.generationMode`：0 处静态引用（中文：生成模式）
- `assetLibrary.refRow.firstFrame`：0 处静态引用（中文：首帧）

## 4. 普查中的发现（判决之外，要交协调定的已标出）

- **F1 死文案。** `generationCommon.parameters.channelSingleReferenceOnly` 在 `NodeParameterControls.tsx:392` 算出来，写进 `AssetSlot.caption`（`composerAssetSlots.ts:48`）。可 `AssetReference.tsx` 从来不渲染 caption，caption 只在 `:33` 的类型里出现。死键门岗只查「有没有人引用」，查不出这种有人引用、却从来不上屏的。
- **F2 积分单位下的估价不带「约」（交协调）。** 胶囊上印什么，按 `sendCostPillText`（`sendCostFormat.ts:199-221`）和测试 `sendCostFormat.test.ts:145-160` 核过：

  | 报价来源 | 单位 | 估价（estimate） | 按输出估（output-estimate） | 有上限 / 有下限 |
  |---|---|---|---|---|
  | APIMart（美元价，带换算积分） | 积分（默认单位，`sendCostUnitStore.ts:10`） | **「19.5」加硬币图标，不带 ≈** | ≈19.5 | ≤ / ≥ |
  | 同上 | 人民币 / 美元 | ≈¥… / ≈$… | 同左 | ≤ / ≥ |
  | 别家供应商自己的点数 | 只有点数（`creditsPill`） | **「153 点」，不带 ≈** | ≈153 点 | ≤ / ≥ |
  | 只有美元价的供应商 | 人民币 / 美元 | ≈¥… / ≈$… | 同左 | ≤ / ≥ |

  测试里写明「积分胶囊恢复纯数字」，是有意的（M4 原稿）。可用户亲手点单个节点生成时不弹确认卡（`spendConfirm.ts:236`：只有 Agent 发起或一次生成 2 个以上才弹），这颗胶囊加悬停就是花钱的那一刻。默认单位下，不悬停、不点开单位菜单，就看不到「预估」二字。
  - **推荐**：两处加粗的格子也印 ≈，跟人民币、美元一个样。
  - **代价**：推翻 M4 原稿「积分印纯数字」，同步改上面那条测试和 ModelSurfaces 板 `cost.send-pill`。好处是「预估」不再只靠悬停，以后精简悬停不会误删。
- **F3 「点」和「积分」：核过，是有意区分，不改。** 价目快照 `electron/catalog/priceSnapshot.json` 里，APIMart 是美元价加 `creditsPerUsd`（每美元 10 积分），界面上叫「积分」（`estimate` 悬停、单位菜单、余额不足、连接提示）；metaso 是供应商自己的点数（`unit: credits`），走 `creditsPill` 和 `credits*` 悬停，叫「点」。两种单位不是一回事，分开叫是对的。
- **F4 悬停和看得见的字重复。** 模型目录状态行把同一句话又写进了 `title`（`InlineParameterBar.tsx:47,59`）；参数摘要不挤的时候，`title` 和看得见的字一模一样（`:603`）。这两处删掉 `title` 属性就行，不涉及改键。
- **F5 读屏名永远读不到。** 上传遮罩外层是 `aria-hidden="true"`（`NodeGenerationComposer.tsx:563`），里面转圈图标的读屏名 `composer.uploading`（`:567`）读屏永远读不出来。
- **F6 两个「加参考」撞名。** 画布点选按钮（`AssetReferenceButton`，IconPointer）叫「加参考」，紧挨着的「+」叫「添加参考：上传或从素材库选」，两颗按钮全靠这半句来分。
  - **推荐**：点选按钮改叫「从画布选」，「+」只留「添加参考」。
  - 点选按钮也用在 Agent 输入框、列表详情和错误报告里，要一起改。
- **F7 「×」没有悬停名。** `ThumbCornerX.tsx` 只有 `aria-label`，没有 `title`，所以连线参考的悬停里才要多写一句「点 × 断开连线」。给 × 补上悬停名，这半句就能并掉（见表里 `tipConnected`）。
- **F8 疑似死键（不在本面，只报告）。** `composer.generate` 在 `src` 里 0 处引用，只有 4 处走查拿它的值找按钮；`composer.generationMode` 和 `refRow.firstFrame` 都是 0 处。死键门岗为什么没抓到，本线没查。
- **F9 「随机」写死在代码里。** 种子占位符「随机」写死在 `AdvancedSettings.tsx:126`，经 `translateModelDisplayText` 显示，没走 i18n 键。
- **F10 价格悬停的句尾在源码里重复，但用户看不到重复。** 本面有 22 个键各自写了一遍「出完按{{vendor}}实际扣费记」，可用户每次只看到其中一句，所以不算界面上的重复。这些句子中英文都钉在 `scripts/check-i18n-no-cost-claims.mjs:70` 起的精确值表里（`sendCostLowBalance.description` 在 `:120`），表里判「改短」的花钱句要在同一个 commit 里改这张表。
- **F11 有一处并键牵到后端。** `imageConnectionRequired` 也被 `electron/shared/observability/errorTaxonomy.ts:181` 用作发送前护栏的报错，并的时候一起改。
- **同面同值**（脚本按值比对，句尾省略号不算差别）：「上传中」×2（composer.uploadingEllipsis·改状态、composer.uploading·删）；「生成方式」×2（parameters.generationMode·留、modeMenu.heading·并）；「生成中」×2（composer.generating·留、frame.generating·并）。

## 5. 子浮层清单（按停点只列，不逐条判）

翻译之后的反馈（含翻译钮用到的 `optimizer.configureTextModel`）、参考行下的上传报错、方式位的「选择」都印在浮框主体上，已经在 §2 里逐条判过，不在这张清单里。

| 子浮层 | 入口 | 文案来源 | 要注意的类 |
|---|---|---|---|
| 模型下拉（含「自动」、连接入口） | 底栏模型位 | `InlineParameterBar.tsx`、`nodeAutoModelPicker.ts` | 名字 |
| 方式菜单的各行 | 底栏方式位 | `generationCommon.modeMenu.*` | 名字、说明 |
| 参数面板 | 参数摘要 | `controlNotices`：`layerSplitComposer.costReminder` / `costReminderEstimate` / `creditsAmount`、`limitTip`、`parameters.provider`；模型自己的参数名（R5.1） | **花钱**（层数多就贵） |
| 单位菜单 | 价格胶囊 | 菜单标题和三项单位已在主体判过 | 花钱 |
| @ 提及浮层 | 提示词里打 @ | 提及候选 | 名字 |
| 提示词预设（效果库）浮层 | 效果图标 | `libraries.layout.*`、`libraries.prompt.searchAria` / `fetchFailed` / `noMatch`、`common.loading` / `retry` | 报错 |
| 优化浮层 | 优化图标 | `optimizer.optimizedTitle` / `ideaTitle` / `apply` / `retry` / `optimizing` / `placeholder`（「如：换成黄昏…（留空也能优化）」）/ `ideaAria` / `optimizePrompt` / `configureTextModel`（浮层里的报错，主体那一处已判）/ `emptyResult` / `failed` | 说明（占位符里的括号） |
| 素材选择器（「+」菜单、从素材库选） | 参考行「+」 | `assetLibrary.*` | 名字 |
| 发送后的确认卡 `SpendConfirmDialog` | Agent 发起、一次 2 个以上、第一次托管告知 | `spend.*` | **花钱、第一次把文件交给第三方**：规则明写这里必须写全，本线不判 |
| 生成过程的反馈 | 生成中、失败 | `NodeGenerationComposer.tsx:393` 状态行，字由 runner 动态给 | 报错 |
| 文本节点浮框（另一种浮框） | 文本节点 | `TextNodeComposer.tsx`、`textProcess.*` | 另一个面 |
| 分镜行底栏（另一个面） | 分镜 | `ShotComposerBar.tsx`，和本面共用 `ComposerSendButton`、`AssetTile`、`InlineParameterBar` | 跨面 |

## 6. 同类产品：生成框上有几句说明、花费怎么标

指定的四家，公开页面都没能看到生成框上的原文。下面写清查了哪里、看到什么。

| 产品 | 查了哪里 | 看到什么 | 结论 |
|---|---|---|---|
| Runway | [help.runwayml.com/…/15124877443219](https://help.runwayml.com/hc/en-us/articles/15124877443219-How-do-credits-work)（返回 403）；[旧帮助页 37327109429011](https://help.runwayml.com/hc/en-us/articles/37327109429011) | 积分按模型和时长算（Gen-4 每秒 12 积分）；没写生成按钮上怎么标 | 未核实；应用内要登录 |
| Kling（可灵） | [kling.ai/docs/point-policy](https://kling.ai/docs/point-policy)（只抓到导航）；[kling.ai/blog/kling-video-3-0-credit-cost-guide](https://kling.ai/blog/kling-video-3-0-credit-cost-guide?tab=all) | 只说「生成前看实时生成面板」，没写按钮上怎么标 | 未核实；第三方评测说按钮上有花费，也没核实 |
| Krea | [docs.krea.ai/…/compute-units](https://docs.krea.ai/user-guide/help-and-support/compute-units)；[krea.ai/blog/seedance-2-5-pricing-cost-per-video](https://www.krea.ai/blog/seedance-2-5-pricing-cost-per-video) | 文档只说花费看模型和设置、用量 1–2 分钟内更新。搜索摘要说「生成前显示 CU，带视频参考时是预估」，可抓原文没找到这句 | **未核实**（摘要和原文对不上） |
| LibTV | [libtv.com/feature-updates](https://www.libtv.com/feature-updates)（liblib.tv 308 跳到这里）；`docs/design/peers.json` 记着「应用内要登录」 | 只有版本标题和促销横幅，没有生成框上积分怎么显示 | 未核实 |
| TapNow（不在指定四家；peers.json 记它「生成前显示预估积分」） | docs.tapnow.ai（抓取时连接断开） | 没抓到 | 未核实 |
| Flowith（参照，不在指定四家） | [flowith.io/docs/zh/help/credits](https://flowith.io/docs/zh/help/credits/) | 发送钮旁印「约 1.8k」或「约 N 起」；悬停是余额卡，不解释这一次怎么算；「以账号记录和任务状态为准」写在帮助页，不在生成框上 | 能看到的只有这一家 |

这次没查 Mobbin。能看到的那一家，是在按钮旁写一个「约 N」，计价口径放到帮助页，Nomi 的悬停句明显更长。这算一个佐证：悬停里只留金额和口径那一句，价目日期、汇率出处这类依据只出现一处。但证据很弱：Flowith 不在指定四家里，指定四家都没看到原文。

## 7. 产品侧门岗：两个方案

两个方案都得**豁免**四类有别的规则管着的字，否则「只减不增」会把必须写的字一起压下去：控件名（`check:icon-semantics` 规则三）、禁用理由（§1.6 C1）、花钱（`check-i18n-no-cost-claims.mjs`）、报错（`check:error-surface`）。模型给的文字（R5.1）也不计。

问题在于：§2 表里的「类」是人判的，门岗手里没有这一列。所以下面每个方案都按**门岗真能拿到的东西**重算一遍。

本面 197 个键里，长得像说明句（去掉插值和句尾省略号后不少于 10 个字，或者带句读、括号、破折号）的有 110 个，其中按人判属于四类豁免的有 81 个。

### 方案 A：每个面数说明句，只减不增（事后计数）

- **量什么**：每个文件引用的 i18n 键里，中文值像说明句、又不属于豁免类的有几个。按文件登记基线，只许减不许增。
- **豁免靠什么判（机械）**：
  - 花钱：键是不是逐字登记在 `check-i18n-no-cost-claims.mjs` 或 `tests/ux/full-walk/outcomeText.mjs` 里。本面 49 个花钱键里登记了 41 个，有 8 个没登记：`cellUpTo`、`generateReferencesFirst`、5 个 `spendBlocked*`、`unitMenuHeading`。
  - 名字、禁用理由、报错：只能看源码里引用这个键的那一行，有没有 `aria-label` / `label` / `disabledReason` / `error` 之类的属性名或变量名。
- **放在哪**：在 `check:i18n` 链里加一步。复用 `scripts/check-i18n-key-refs.ts` 的 AST 提取（每个 `t('…')` 都能定位到文件:行）和 `scripts/lib/i18nDynamicKeyPrefixes.ts` 的动态前缀。基线 JSON 和 `--write-baseline` 收紧的做法，照搬 `scripts/lib/designBypassScan.mjs` 加 `scripts/design-bypass-baseline.json`。
- **本面实测**：
  - **先按人判的类豁免**（对 A 最有利的情况）：要动的 18 个键（删 + 并 + 改状态）里只抓到 **7 个**，漏 11 个。漏的分四种：
    - 短字：「上传中」「素材库」「上传」；
    - 同一样东西两个键：「生成方式」「生成中」「生成素材」「生成参数面板」；
    - 名字里夹着说明：「尾帧（可不填）」，被算成名字豁免掉了；
    - 落进豁免类：`imageConnectionRequired`、`connectedBalance`。
  - **再看门岗真能拿到的机械豁免**。下面这组数用的是本线写的单行正则近似，只说明「靠引用行猜类」不可靠，不代表 A 的上限。机械豁免和人判对不上的有 **52 个**：
    - 9 个该数的被豁免了，比如 `sourceCanvas`、`tipConnected`、`fixedModel`，因为引用行上恰好有 `label`；
    - 43 个该豁免的被数进去了。大多是键先存进变量或返回值，再传给 `disabledReason`，引用行上看不出来；还有 `shotClaimed.*` 这种动态键，根本没有静态引用。
  - 这样计数 41 个，其中 15 个其实是必须写的字，会被「只减不增」压着，比如禁用理由 `videoReferenceRequired`、`referenceTotal`，报错 `translator.failed`；要动的键抓到 6 个，`tipConnected` 也因为引用行上有 `label` 被豁免漏掉。
- **怎么被绕过**：
  - 把一句拆成两个不到 10 个字的键；
  - 先存进变量再传给 `disabledReason`，让门岗认成豁免类；
  - 用动态键，又不登记前缀；
  - 写进模型目录文本。

  换个键名绕不过，因为是按值数的。直接在 JSX 里写中文，`check:i18n-visible-text` 已经会拦。
- **源头能不能做到**：**不能。** 它只在事后数，说明仍然能写进任何键、任何组件。

### 方案 B：说明只有一个出口（推荐）

- **源头做法**：
  1. **一次性定好每个键归哪一家。** 搬家时按本表把每个键放进一家：`note`（说明、占位符、成句的状态）、名字（含短状态）、禁用理由、报错、花钱，家写在键名上。之后门岗只看键名，不再猜。
  2. **说明只能放在 `note` 子树**（`<所属组件>.note.*`），按印它的组件分；跨面共用的组件只有一份。
  3. **只有一组组件能把 note 印上屏**：状态行 `<Note>`、`TooltipContent` 的说明槽、ⓘ、占位符尾巴。它们的 props 在类型上只收 `NoteKey`，也就是 `` `${string}.note.${string}` ``；其他组件的 `title` / `hint` / `description` 只收名字键。
  4. **每个面的 note 叶子数登记在案**，只许减不许增。
- **量什么**：
  - note 叶子数，按命名空间精确数，不用猜；
  - **同面同值**：同一个面上两个键的值一样（句尾省略号不算差别）就判红；
  - **兜底**：名字类的键里出现句读或括号就判红。名字可以长，不能夹解释。
- **放在哪**：
  - 词典结构和同值检查，进 `check:i18n`，和 `check-i18n-key-parity.ts` 读同一棵词典树；
  - props 类型收窄，由 `typecheck` 管；
  - 原生 DOM 属性，复用 `scripts/check-i18n-visible-text.mjs` 的 `VISIBLE_ATTRIBUTES` 清单（`title`、`placeholder`、`aria-label`、`description`、`hint`、`tooltip`…），只认名字键或 note 键；
  - 计数基线和官网 `check:site` 同一种格式，产品和官网用同一把尺；
  - 花钱那 8 个没登记的键，搬家时一并登记进花钱门岗的清单。
- **本面实测**：
  - 归进 note 的有 38 个；删和并做完以后剩 **29 个**，这就是本面的初始基线。其中 7 个短到方案 A 抓不到，比如「松手添加为参考」「这个工作流用不上」「{{name}} · 不会发」；方案 B 按归属照样数进去。
  - 要动的 18 个键里**抓到 14 个**：note 计数 9 个，同面同值 4 个，兜底 1 个（「尾帧（可不填）」）。同面同值和兜底这两道其实也能加到 A 上，所以只比出口那一道，是 B 的 9 对 A 的 7；B 真正赢在下面的源头一条。
  - 漏掉 4 个：
    - `parameters.panel`（生成参数面板）和 `generateAsset`（生成素材）：同一样东西起了两个**不同**的名字，值不一样，比对不出来；
    - `imageConnectionRequired`：禁用理由，在豁免类里；
    - `connectedBalance`：花钱，在豁免类里。
  - **第一天兜底就红 5 个。** 其中 2 个本表已判改短（`translator.aria`、`addMenu`）。剩下 3 个要在搬家时逐个定，是进 note 还是登记成例外：`translator.running`「翻译中…（再点取消）」、`unitSwitchAria`、`topUpAria`。后两个夹着金额。
- **怎么被绕过**：
  - 把说明伪装成名字键，并且不带句读、括号；
  - 运行时拼句，比如 `narrowedMode*` 那种片段拼接；
  - 原生 DOM 属性漏在 `VISIBLE_ATTRIBUTES` 之外。
- **源头能不能做到**：**大半能。**
  - 能做到的部分：自家组件的说明槽在类型上只收 note 键，不经 note 就写不进去。
  - 做不到的部分：原生 DOM 属性和运行时拼句，类型管不住，只能靠兜底。
- **代价**：
  - 本面 29 个键要搬家：改键名、改两份 locales、改走查里拿值找元素的引用。比如光 `modeMenu.heading` 一个键就有 14 处测试和走查引用。
  - 价格悬停那一族同时被花钱门岗的精确值表和 Agent 花钱卡（`agentPanelSpendCard.ts`）共用，要在同一个 commit 里改。
  - 全仓推广要一个面一个面地搬。

**推荐 B。** 理由有三：

1. **源头上做得到。** 说明槽在类型上只收 note 键，「归哪一家」写在键名上，不经 note 就写不进说明槽。A 怎么加检查都还是事后数。这是 P0「源头无错」：先结构，门岗只兜底。
2. **A 的豁免没有可靠的依据。** 门岗手里没有「类」这一列，只能靠引用行去猜，本线的近似就猜错 52 个；就算给 A 人判的类，要动的 18 个也只抓到 7 个。
3. **B 抓到 14 / 18，漏的 4 个原因都写得出来**，和官网「说明小字只从一处生成、每页登记条数」是同一个形状，两边能用同一把尺。

**落地顺序**：先上「note 计数 + 同面同值 + 兜底」三件；组件类型收窄，跟着一个面一个面搬家时一起做。

## 8. 用规则改写稿回放本面，以及误伤清单

拿 `rule-draft.md` 的原话判本面的真实文字。大部分结论和 §2 的表一致：
- 禁用理由：删了按钮灰着，用户卡住；
- 「不会发」一类：删了会白花钱；
- `needsReconcile`「可能已经扣费」：花钱；
- 「草稿会留着」「提示词没改」：管的是丢东西；
- 「（通常几分钟）」「点 × 断开连线」「（拖入 / 连线 / 点 +）」：位置或按钮名已经说清，删。

**误伤清单（照改写稿原话会删掉、其实该留）：**

1. **积分估价的「约」。**
   - 改写稿的「不误伤清单」只写了「花钱确认卡的金额与预估」。可用户亲手点一次生成，没有确认卡，浮框的价格胶囊加悬停就是花钱那一刻。
   - 积分单位下，估价胶囊不带 ≈（F2 的表）。默认单位下，「预估」只出现在悬停句「这次约…」里（`estimate`、`creditsEstimate` 这两个键），以及要点开菜单才看得到的「预计」。
   - 价格悬停有 30 个键，句式几乎一样。照「重复的说明必须删 / 对每一行都成立的事只说一次」，很容易被当成重复删掉，一删「预估」就没了。
   - **改法**：不误伤清单改成「花钱那一刻的金额与预估：有确认卡就是确认卡；没有确认卡，就是发送钮上的价格和它的悬停」。
2. **普通占位符**（`runtime.nodeRegistry.*.placeholder`，5 个）。
   - 照字面问「删掉会做错一步、白花钱、丢东西或卡住吗」，答案是不会，于是判删。可删掉以后，空框上没有任何字告诉用户这里写什么。
   - 改写稿没提占位符。
   - **改法**：在「控件同理」里写明，输入框的占位符算它的名字，只要短、不解释，就留。
3. **ⓘ 里的说明**（`help.seed`、`help.moderation`）。
   - 名字本身说不清，删了又不一定做错，照改写稿判，可删可留。
   - 本表判留：固定种子后连发几次，出来的几乎是同一版，等于白花钱；审核开关的名字来自供应商的键名，不说就不知道开着会先送审、可能被拒单。
   - **改法**：写明「名字说不清、用错会花钱，就留」。

4. **参考行行尾的报数**（`refRow.count`「参考图 N 张」、`kindImage/Video/Audio`「图 30 · 视频 10 · 音频 10」）。
   - 照「能用位置、分组、状态、图标或按钮名说清的，不写字」，常见情况下缩略图就是数量，判删。本线第一遍就这样判了。
   - 可最多能放 50 个，图折到 3 行多以后在区内滚动，数不全；行尾数字钉在滚动区外，是唯一一眼看到放了几个的地方（ModeBar 板 D6，用户拍板「按类型报数」）。所以改判留。
   - **改法**：写明「已经看得见」要在最多条数、滚动后、最窄宽度下判，不按常见情况判。

**改写稿自己前后打架的地方（同一条字能判出两种结果）：**

- **图标按钮名里夹着解释**，比如 `translator.aria` 的括号。按改写稿「能用按钮名说清的不写字」，括号该删；按 §1.8 规则 3「解释进 tooltip」，括号本来就在 tooltip 里，可以留。建议写明：tooltip 里只放名字，解释另按这把尺判。
- **价目日期和汇率出处。** 按「花钱要写全原因和后果」该留；按「只说一次」，人民币那几句里一个悬停有两个日期。建议写清「写全」指的是：金额、口径（约 / 至少 / 最多 / 按 token / 超时长加倍）、以实际扣费为准；日期和汇率出处只是依据，每次只出现一处。
- **动作之后的反馈和一闪而过的状态**，比如「翻译失败，提示词没改」「上传中…」、4 秒的「已连接」。改写稿列的那几类名词没覆盖到它们。按判据，「提示词没改」管丢东西，该留；可按面计数的门岗会把它们算进说明数。门岗要豁免报错，或者改写稿写明。

**改写稿没误伤的类**：禁用理由、「不会发」、扣费风险、丢东西的提示、控件名。


## 用户拍板（12-20「按推荐办」，D-1220-p6-three-board-changes）
- 积分估价胶囊加「≈」：做。
- 「，都放满了」并进「+」的禁用理由，行尾报数保留：做。
- 「返回尾帧」旁 ⓘ：保留，不删。
