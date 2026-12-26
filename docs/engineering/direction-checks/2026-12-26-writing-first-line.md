# 写作页｜第一笔落在哪里，点一下拆哪段

**这一处的全图在哪**　`docs/engineering/seams.json` 表外。基线 `5cf0172d5b`，未标目录的组件均在 `src/workbench/creation/`。同一份正文 → 结构判空 → 首段提示。顶栏读全文、选区条读所选文字 → 同一分镜启动器。本文止于调用入参。既有热点记录显示 `WorkbenchEditor.tsx` 14 天内 13 个 fix，含 `4bd098ce5a`、`e57135d6d1`、`cbd126cb07`。引导写入与本次显示问题分开归因。

### 0. 一句话根因

创作者靠位置和名字判断操作对象，界面却分别按面板空位、通用动作名和视口边界来画，漏掉了正文的真实位置与范围。

### 1. 归类表

| 现场 | 直接原因 | 类 |
|---|---|---|
| 空稿点中央，光标落左上，说明仍在 | `WorkbenchEditor.tsx:376–384` 以滚动区高度的三分之一定位，未跟随首段和焦点 | 提示脱离输入点 |
| 只选 B，两处都叫「拆成镜头」或 “To shots” | `src/i18n/locales/creationAi.ts` 两键同值，分别对应全文与选区 | 标签丢了范围 |
| 短稿选 B 挡 A，长稿滚回开头选 B 挡 C | `SelectionGeneratePopover.tsx:49–59` 防止压住顶栏，却把可视区内的字也当作空白 | 定位漏了阅读对象 |

### 2. 为什么这一类会一直出现

铁律⑫「点了=以为的」。最早漏在设计。UX6（`4e8ed701bb`）补了全文入口与选区文字，12 月 5 日修了空稿卡拦点击和重复提示。两次都没把起笔点和作用范围列为同屏验收条件。验收 `tests/ux/design-lab-creation-ai-rewrite.walk.mjs:201–203,226` 取同一翻译自比、查卡片存在，`tests/ux/outside-press-and-text-format.walk.mjs:154–159` 只防盖顶栏。两处同名、首行错位、挡邻句都能过。本次不涉及⑩的模型参数与⑪的档案选项。

### 3. 不改结构的预测

| 预测 | 怎么证伪 |
|---|---|
| 只缩短卡片，首笔仍跳位 | 空稿分别在 700、1024 宽记录提示行盒，点击后输入首字，比较两次行盒的左缘与基线 |
| 只统一译名，范围写反也能过 | 三段异文只选 B，按可见名称分别点，两次独立记录启动器调用 |
| 只把浮条翻到下方会挡 C | 无空行 A/B/C，选 B，再接长稿滚回开头复选。核浮条与可见文字、选区和顶栏的交叠面积 |

### 4. 靶子独立性检查

独立复核 `b0ba057589` 的既有实窗原图及记录，以上组件与词条在基线无差异。1024 宽提示文字左缘 427.5、首字 230 CSS px。700 宽短稿和 1024 宽长稿各证一个遮挡方向。英文同名据源码。本次仅做方向检查，未运行新测试，未实测两种入参。`tests/ux/f3-f16b.walk.mjs:81` 硬找「拆成镜头」，改对名称也会红，未见实际掉分记录。先用独立预期核对名称、几何和结果。

### 5. 这一整块归谁（P0）

这一整块：写作页对当前稿、所选文字和原位操作的呈现。
归谁：`src/workbench/creation/WorkbenchEditor.tsx:69,105,151,194` 管整篇、判空与编辑器。选区沿 `src/workbench/common/useNomiRichTextEditor.ts:325` → `selectionActions.ts:34,67`，布局归 `SelectionGeneratePopover.tsx:32`。
我们哪里绕开了它：`WorkbenchEditor.tsx:379` 绕过了正文排版。两入口沿用各自的取文路径，`WorkbenchEditor.tsx:107` 与 `SelectionGeneratePopover.tsx:133–142` 用不同键显示同名，定位时又漏了正文。

**成熟实现对照**　L1 沿用 Tiptap 3.35.2（`package.json:353–360`）的编辑器状态与选区，布局交 CSS Grid。L2 [CapCut](https://www.capcut.com/resource/script-to-video-ai) 支持写或粘贴脚本，[TapNow](https://docs.tapnow.ai/en/docs/canvas/create-text-and-3d) 就地写和选字，确认提示只教起笔、选段动作就近出现。L3 [tldraw 源码](https://github.com/tldraw/tldraw/blob/main/packages/tldraw/src/lib/utils/text/richText.ts) 共用富文本定义。这里复用现有正文与按钮，Nomi 只决定分镜范围和分组。避让方案是本页推论。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 复发点 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 卡片上移、悬停解释、浮条固定向下 | 少改布局 | 换宽度又偏、换方向又挡 | 误拆整篇 | 否 |
| 换一种做法 | 本次由写作页复用首段排版、两键明示范围，原选区条就近或独占编辑器底行 | 密稿少一条工具区的高度 | 共用范围与排版，仍须守住换行和滚动 | 末行可能被挤出 | 是 |
| 删掉 | 只删居中卡，老稿照写、两入口照用，无迁移 | 新稿没有提示 | 同名、遮挡仍在 | 起笔难找 | 否 |

**推荐落法**　保留唯一穿透层 `u3.creation.empty-starter`，共用 `src/workbench/workbench.css:56` 的正文排版。仅结构空且未聚焦时显示「写下或粘贴你的故事…」，不写入文档。顶栏与选区分别写「拆整篇」「拆选段」，配分镜语义图标，悬停写清拆为镜头。英文可用 “Split draft into shots” 和 “Split selection into shots”。只保留一个强调按钮，名称随同一范围翻译，点击路径不变。

有可见、去空白后有字的选区且未在 AI 编辑中时，按原顺序试上、下两个位置。仅接受整条在正文视口内、与选区及正文行均无交叠的位置。两处都占用时，在正文视口内沿两端的顶层块向外找，优先放进最近的完整空位。没有净空时，把同一条放进编辑器网格的独立末行，按实际高度让正文缩短。仅在选区将被挤出时最小滚动，选区整段滚出即隐，收起时释放空间，常驻栏不移位。不碰消息、保存或页面切换。

### 6.1 独验后的距离反例 · 0b963ab7ad

三段连排选 B，上面压 A，下面压 C。独验记录选区下沿到「拆选段」上沿约 491 CSS px。C 下方能容下整条。只查紧邻一句就认定「密稿」，漏了有空位却让人跑到窗口底部的情况。原判据只要求不压字和单句就近，远处停靠也过了。

沿用 TextFormatDismiss 的正文边界、SelectionStoryboard 的图标和分组。[Tiptap BubbleMenu](https://tiptap.dev/docs/editor/extensions/functionality/bubble-menu) 将动作放在选区附近，[Floating UI flip](https://floating-ui.com/docs/flip) 在方向受限时尝试其他位置。Nomi 还要保留邻句可读。优先用原来紧邻选区的上下空位，否则比较两侧首个能完整放下浮条的空位。顶层块一律当作不可遮挡，按实高和原间距排位，遇到视口边缘即止。密稿留独立底行。禁止写死段数、移走选区或遍历全稿。

停止条件见 nearby 用例。三段选 B 应在 C 后，折行按实际块底边算，上边更近时用上方，长稿无空位仍能点「拆选段」且只提交 B。任一处挡正文、挡顶栏、失去选区、滚出不隐、停靠来回切换或越过视口继续扫描都要重开。位置最终按中英宽窄实窗复核，不以单测估计操作耗时。

### 7. 用户要权衡的核心

空白够就近点，正文密时多移一点鼠标，换来上下文可读、整篇和选段都能一步点到。

## 特征测试清单

- 既有 `WorkbenchEditor.emptyStarter.test.tsx` 守结构判空、点击穿透和撤销，`selectionActions.test.ts` 守分派，`WorkbenchEditorToolbar.structure.test.ts` 守窄窗工具。新判据待实现前补，以上旧测未锁住几何及两处真实入参。
- 挂铁律⑫。沿用上述走查与 `tests/ux/window-narrow-pages.walk.mjs`，在 `tests/ux/creation-selection-actions.walk.mjs` 增加范围对照，要求提示与首字横差 ≤2 CSS px、首行行盒一致、聚焦即可写。独立记录整篇 A/B/C 和选段 B 各交一次，邻句零覆盖。旧版和全隐藏版都应红。2027-01-25 按同一组中英、亮暗、宽窄样本复查，任一错位、误拆、遮挡或入口丢失即重开。
