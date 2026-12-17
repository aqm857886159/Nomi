# 方向检查：生成底栏「放不下」从末尾省略换成整组折行（2026-12-17）

> 复盘由非作者线 R-bar-yield-class 写（只读；依据 origin/main 27352a2b2、夜跑 run 50026172241 / SHA 9b2989fd8），本文件由实现线 L-bar-wrap 按原文改写进仓，判断不改。
> 实现线后补的实测数据单独标「L-bar-wrap 实测」。

**这一处的全图在哪**：`docs/engineering/seams.json` 的 `composer-bar-yield`（画布生成框、列表详情、镜头行、参考卡四个宿主，生成钮 `ComposerSendButton`）。主人是 `src/workbench/generationCanvas/nodes/composerBarYield.ts`（挑选清单、尺子、算式）与 `InlineParameterBar.tsx:315-413`（量具）。自写登记 `composer-bar-yield-measurement`（`docs/engineering/self-written.json`）的复查条件「外框校准一个月改两次以上」已触发（12-16、12-17 各一次）。

### 0. 一句话根因

「不截字、不叠压」押在自写量具的像素预测上，单行放不下时唯一兜底是「模型名末尾省略」且零余量；每加一件、换一种字体、多开一条布局路径都落在边界上，只能再改量具。

### 1. 归类表：bug → 直接原因 → 类

甲 = 量具当守门员（量的和画的是两份）；乙 = 单行硬承诺没有合法出口、零余量；丙 = 多条布局路径或到不了的样张档；丁 = 靶子有问题。

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 11-17 面板开着时摘要冻结；手写 fitKey | 量的不是画的 | 甲 |
| 11-17 r2 钥匙漏语言；复制活组件量宽拖慢分镜 40%；判据由实现线自写（634448a01） | 没画出来的样子拿不到宽 | 甲 丁 |
| 11-21 r3 只往下让不回填，英文空 73.5px | 挑选算法 | 甲 |
| 12-16 高级设置图标不让位（72fb4ab1e）；放行名单盖住问题；两态读数差 0.5px 死循环 | 新件没进清单，固定件吃掉余量 | 甲 乙 丁 |
| 12-17 校准走查抄一份算式，#2002 一改就红 | 算式有第二份 | 甲 丁 |
| 新红 A：CI 上 GPT Image 2.6 Flare 在行宽 598 被省略，中英各 4 格；机制照设计跑完（不溢出、不折行、带 title） | 零余量承诺 + 平台字宽差 | 乙 丁 |
| 新红 B：E1a 320 英文方式格冲出卡片、生成钮压在方式格下半截（composer-b3 log:102） | wrap 分支身份行两颗 shrink-0（`InlineParameterBar.tsx:539-567`），且真窗到不了 | 丙 |
| Auto 模型挤了折行（a1dfe5016），其他模型省略 | 第三条路径、特例 | 丙 |

新红 B 正出在现在唯一交给浏览器 flex-wrap 的分支上：「换成原生布局就不会叠」不自动成立，必须同时满足「行里没有比行还宽的不可缩盒子」。修法是删掉到不了的分支，把三条路径收成一条。

### 2. 为什么这一类会一直出现

- 每轮只修量具，合同没动：「单行 + 名字完整 + 不叠压」放进 342px（Windows 约 325）里，碰上长名字加几颗固定件本来就是过约束，没有合法出口，只能省略名字或被 `:547` 的 200px 上限截掉。
- 新件进底栏时类型上不用声明怎么让（72fb4ab1e）；走查只在夜跑跑，PR 改了哪个文件不触发对应走查；三条布局路径各修各的。
- **L-bar-wrap 实测（字体）**：底栏文字算出的字栈是 `Inter, ui-sans-serif, system-ui, …`（`tailwind.config.ts:194/493`），而打包进来的字体名是 `"Inter Variable"`（`src/theme/nomi-tokens.css:96` 写了却没生效）。实验室里 `document.fonts.check('13px "Inter Variable"')` 为 false、各子集都没加载；本机没装 Inter。已验证：Mac 实验室在用系统回退字体。推断（未在那两边量）：CI Linux / Windows 同理各用各的回退字体，同一格字宽不同，可能是「本机 0 格、CI 4 格」的来源之一。它是另一类根因（字栈与打包字体名对不上），交协调另派；本方向不依赖它：折行之后，字宽差最多多折一行，不截字。

#### 三条体验铁律

| 铁律 | 本类是否适用 | 证据 |
|---|---|---|
| ⑩ 说的=摆的 | 不适用（不涉及意图抽取与草稿参数） | — |
| ⑪ 能选到 | 不适用（不改档案参数清单） | — |
| ⑫ 点了=以为的 | 适用：叠压时点方式格可能点到花钱的「生成」；名字被截时，「点生成用的就是我以为的那个模型」失去依据 | `tests/ux/composer-bar-wrap-goals.walk.mjs` ★9-2 / ★9-3（可点件两两不相交、全名可见） |

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| Windows 最小窗口常驻滚动条下行宽约 581、底栏约 325，名字照样被省略，Mac 本机看不到 | `node tests/ux/composer-bar-wrap-goals.walk.mjs`（甲段行宽 581 全目录逐格打印 + ★9-1） |
| 下一次给某模型补官方控件或接入更长的名字，③c 再红，出第 8 个 fix | `node scripts/fix-churn.mjs src/workbench/generationCanvas/nodes/InlineParameterBar.tsx`，复查日 2027-01-17 |
| 同一提交 CI 上中英各 4 格红、Mac 上 0 格，下一晚照旧 | 夜跑 composer-params.walk.mjs.log ③c 两行；本走查 `CELL` 行逐格打印尺子宽与余量 |

### 4. 靶子独立性检查

- G1–G7（fit-goals、goals）是不做实现的线先写的，可信；③c 的「常见模型名完整」和校准走查是实现线在同一 PR 自写、只在一个平台按零余量卡像素；E1a 320 断言一个真窗到不了的宽度。
- 有过「修对了反而掉分」：#2002 第 1 轮把名字修完整，1280 默认窗口里生成钮的「生成」字却没了。
- 先修靶子：硬判据改成全目录、真实行宽 581 / 598 / 650、中英，0 截字、0 叠压；「一行放得下的比例」只报数，不判红。★9 四条反例由复盘线定，本线照写成 `tests/ux/composer-bar-wrap-goals.walk.mjs`。

### 5. 这一整块归谁（P0）

这一整块：一条单行工具条宽度不够时，谁让、怎么让还合法（priority+ / overflow 布局）。
归谁：合法性（不截字、不叠压）归浏览器 flex 布局 CSS `flex-wrap`（https://developer.mozilla.org/en-US/docs/Web/CSS/flex-wrap），自家先例 DecisionBar 放不下整组掉下一行靠右（`docs/design/nomi-design-system.md:329`）；按领域顺序挑样子归唯一主人 `src/workbench/generationCanvas/nodes/composerBarYield.ts:42`（`composerYieldPick`，自写登记 `composer-bar-yield-measurement`）。
我们哪里绕开了它：`InlineParameterBar.tsx:427/641` 把行写成 flex-nowrap，再用 `:380/411/542` 的名字末尾省略和 `:547` 的 200/260px 上限顶替折行（依据 11-14 裁决甲，不是领域约束；Auto 模型已在折行 `:336`）；最窄档另开 wrap 分支（依据 E1a 样张档，真窗到不了）。

真正的领域约束只有两条：跨件按领域顺序让、放不下跳过、空出来回填；摘要按整值让。MDN flex-shrink 按比例分负空间、容器查询断点写死在容器宽上，都表达不了这两条，所以挑选清单留着自写（`composer-bar-yield-measurement` 现在换不了的理由；登记的 revisitWhen 改成「清单再加一步，或再出一条布局路径」）。

先查别人：MDN flex-shrink（无优先级 → 清单自写成立）；MDN 容器查询（变的是内容不是容器）；css-tricks priority+（JS 累加宽、整件藏进「更多」，纯 CSS 版靠固定高度 + overflow:hidden 且作者自标警告 → 兜底改用整组折行）；自家 DecisionBar 与 Auto 模型（flex-wrap 整组掉下一行、不量宽 → 定为底栏最后一步的唯一规则）；VS Code StatusBarItem.priority、Radix Toolbar、Fluent priority-overflow（无可直接接入的现成件）。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 同类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 高级设置图标进清单，或抠常数给 Flare 挤几 px；删 320 断言 | 1 个小 PR | 会：下一颗固定件、下一个长名、325 宽 Windows、换字体都再截名字 | 第 8 刀；最后一步仍是不在设计系统三种让法里的省略 | 否 |
| 换一种做法 | 四宿主同一路径：行改 `flex-wrap`；最后一步不省略模型名，改成后半组（摘要、高级设置、状态小标、生成钮）整组掉下一行靠右、生成钮永远在最后一行最右；名字比整条还宽时格内折行，删 `:547` 上限；Auto 特例并入；两行各按自己的宽度跑同一份清单。一条实现线：先出样（最坏格）→ 用户拍板 → 铺四宿主 → 删旧 | 窄窗里全收仍放不下的镜头底栏多一行，推翻 11-14 裁决甲，交用户；折行比例出样时数 | 截字、叠压结构上不再有；还会有的只有空位没放回（G6 守）与本可一行却折了（只报比例） | 虚拟列表行高估算（`StoryboardShotTable.tsx:75/206`）；画布生成框 600 定宽多一行浮框变高；行高不齐观感 | 是 |
| 删掉 | 最小单位：只删到不了的最窄档、wrap 分支和 E1a 400/320，让位不动 | 最小 | 新红 B 没了，Flare 照旧红 | 只解一半 | 作为换做法第一步，同一 PR |

老用户怎么过：让位结果只在组件状态里、不落盘，升级不用迁移；升级那一刻今天被省略（含被 200px 上限截掉）的格名字变完整，后半组落到第二行靠右；Auto 模型照旧。

### 7. 用户要权衡的核心

窄窗里全部收起仍放不下时，丢「名字完整」还是丢「行高一致」——推荐丢行高（只在全收仍放不下时发生，Auto 模型已经如此）；这推翻 11-14 裁决甲，按 P5 交用户拍板。

## 特征测试清单（动结构前先锁住）

- 已钉住：`composerBarYield.test.ts`、`composerBarYield.layerSplit.test.ts`、`InlineParameterBar.test.ts`、`ComposerSendButton.test.tsx`；走查 fit-goals（G6）、yield-goals（G2–G4）、yield-cycle、yield-history、yield-transitions；composer-params ③b / ③c（598 / 650 / 716 / 900）；composer-b3 E1a 640。
- 本线补上：`tests/ux/composer-bar-wrap-goals.walk.mjs`（行宽 581、逐格尺子宽 / 余量 / 字体探针、★9 四条）；行高不齐的观感由实验室样张 `sbl-wrap-table-581/598`（`src/devlab/designLab/storyboardReuse/states/05-wrap-sample.tsx`）给出，画布多一行由 `cp-wrap-canvas-*`（`src/devlab/designLab/nodeComposerBar/states/07-bar-wrap.tsx`）给出。
