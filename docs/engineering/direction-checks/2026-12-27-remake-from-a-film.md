# 方向检查：照着一条片子给自己的产品拍一条，为什么不新做一套复刻页面

**这一处的全图在哪**：表外。这条路从头到尾走的都是已有的几块：片子拆成表（`src/workbench/generationCanvas/nodes/shotTable/factBridge.ts:96`）、新剧本写进分镜表（`electron/shared/storyboard/storyboardPlan.ts:100`）、每一镜发什么由 `compileShotOutbound` 决定（`electron/shared/storyboard/storyboardPromptCompiler.ts:119`）、剪和配走时间轴。缺的是中间三根线，不是缺一块新地方。

## 0. 一句话根因

四块各自做成了给人点的按钮，没有一块能让助手接过去，也没有一块记得「新的这一镜学的是原片哪一镜」。人在中间当搬运工，断一处就停。

## 1. 归类表：断在哪 → 直接原因 → 类

| 断在哪 | 直接原因 | 类 |
|---|---|---|
| 说「照这个拍」，助手让他先去点拆解 | 拆片只有界面上的入口，助手的动作单子里没有 | 能力只长在按钮上 |
| 拆完了，助手把原片每一镜的提示词当起草稿，新片长得像原片 | 读表时写死了一句「以那一镜的 imagePrompt 起草」 | 骨架和血肉混在一起给 |
| 一分钟以上的片子，助手读到后半截只剩镜号，转折和产品出场恰好在那儿 | 一张表最多给 60 行，先到先得，前面写细后面就没地方 | 截断时不知道什么最要紧 |
| 读到一半关掉软件，重开整条再买一遍 | 读一镜的结果只在内存里，全部读完才存 | 花过钱的东西没当场存 |
| 新剧本写好了，看不出哪一镜学了哪一镜 | 新镜头没有「学自哪一镜」这一格 | 来处没跟着走 |
| 拆完一条片子，助手找不到他放的产品图 | 切出来对照的画面每张都存成素材，近两百张把产品图挤出那一页 | 中间产物和他的东西混在一个库里 |
| 产品先建了一张卡再挂给每一镜，整批发不出去 | 卡上只有照片、没出过图，软件当它是还没出完的上游 | 他已经给了照片，又多绕了一道 |

## 2. 为什么这一类会一直出现

每接一段新流程，最顺手的做法是再开一页，把四步串成一个向导。开了以后，分镜表里能改的在向导里改不了，报价算两份，助手又得另学一套。产品里已经有拆解表和分镜表两张表，再加一张「复刻表」就是第三份同样的镜头单子，三份迟早对不上。

#### 三条体验铁律

| 铁律 | 怎么落 | 证据 |
|---|---|---|
| ⑩ 说的=摆的 | 助手说「学原片第 9 镜」，拆解表第 9 镜那一行右边真是这一镜，点得到 | 新镜头那一格存的是表节点号加行号，走查里读回来对 |
| ⑪ 能选到 | 助手拆片和人点「拆解」是同一条路，长片一样先报价 | 助手那个动作直接叫 `deconstructToShotTable`，没有第二个实现 |
| ⑫ 点了=以为的 | 划掉一镜，就只少这一镜；没划的一个字不动 | 走查里划一镜，前后两份分镜逐字比 |

## 3. 什么会证明这次判断错了

| 出现什么就算判断错了 | 谁来发现 |
|---|---|
| 拆解表多了「新的这一镜」一列以后，只拆不拍的人也看见一列空的 | 界面测试：没有新镜头的拆解表，列数和现在一样 |
| 60 镜的片子在拆解表里挨着看要来回滚，找不到哪镜没写好 | 60 镜那张图，再加三个没参与的人试 |
| 原片的画面被当参考发给了出片的模型 | 切出来的画面不进素材库，点不到；真被带上了，所有任务都要经过的那一处拦下（`electron/tasks/referenceResidueGuard.test.ts` 照任务种类表逐种查） |
| 拆一条长片，前面几镜的画面被后面的清掉 | `electron/video/projectCacheReuse.test.ts`：66 镜拆完，每一镜的画面都还打得开 |
| 接手的人要改「照着拍」，得改两个地方 | 全仓只有一处调 `deconstructToShotTable` 的主体，读表的说法只有 `canvasReadShotTable.ts` 一处 |

## 4. 靶子独立性检查

- 走查的「成片了」看导出的文件在不在、中间停了几次，不看助手说了什么话。
- 什么都不做（助手只会说「请先点拆解」）必须红；每一步都弹卡、走不到出片也必须红。
- 假供应商只演「读得出、画得出、拍得出」。真片子拆得准不准，靠付费的那条样片，由协调来跑，不算在这份走查里。

## 5. 这一整块归谁（P0）

这一整块：看完一条片子，把它的骨架用到自己的东西上
归谁：我们自己的三处，一处一个主人——拆片 `src/workbench/generationCanvas/nodes/shotTable/factBridge.ts:96`；新剧本 `electron/shared/storyboard/storyboardPlan.ts:100`；每镜发什么 `electron/shared/storyboard/storyboardPromptCompiler.ts:119`。这三样是镜头和制作流程，属于我们的领域，没有现成的库
我们哪里绕开了它：读表时那句照抄原片的话绕开了「新剧本由分镜表说了算」（`electron/shared/agentCapabilities/canvasReadShotTable.ts` 的 `formatShotTableForAgent`，这次删掉）；读过的镜头没有存（`electron/video/deconstructVideo.ts`，这次补上）

**成熟实现对照（必填）**

- Pontoon（Mozilla 的翻译台，开源）：几千上万条原句和译句一一对着，天天在解「旧的和新的挨着看不乱」。它没有给对照另开一页，也没有把原句抄进译句里：译句只记住自己对的是哪一条原句，[`Translation.entity`](https://github.com/mozilla/pontoon/blob/a4098d35cb469b6e88eb1dd2a451cded11bdead2/pontoon/base/models/translation.py#L129)；显示时一行里原句和译句上下两句，[`Entity.tsx`](https://github.com/mozilla/pontoon/blob/a4098d35cb469b6e88eb1dd2a451cded11bdead2/translate/src/modules/entitieslist/components/Entity.tsx)。照学：新镜头只记号，不抄原片的画面和地址；挨着看就在原来那一行里。
- 音乐里的和弦级数：一首歌的骨架写成数字，换了调数字不动、音全变。照学：给助手的读法把「第几镜、多长、话怎么递进」和「它长什么样」分开，放不下时先丢后者。

直接接进来用不了：它们管的是文字和音符，不是镜头。能接的是「来处只记号」和「放不下先丢什么」这两条做法。

## 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 不动结构，只在技能里写「先去拆、再写剧本」 | 小 | 会。助手没有拆片的动作，写了也做不到；来处没地方记，新旧还是对不上 | 看着做了，走不通 | |
| 新做一套复刻页面 | 上传、拆、改稿、出片四步一页到底 | 大：新页面、第三份镜头单子、第二份报价 | 会。以后分镜表每加一样，复刻页都要补一次 | 两边改出两个样 | |
| 接上已有的三块 | 助手多一个「去拆」的动作，叫的就是按钮背后那条路；新镜头多记一格「学自哪一镜」；拆解表里同一行右边就是新的这一镜；读过的镜头当场存 | 中 | 不会从这里再出现：没有第二张表，也没有第二条拆片的路可以分叉 | 60 镜时那一列会挤，先出图再搭 | 推荐 |
| 删掉 | 删读表时那句「以原片的 imagePrompt 起草」 | 很小；老用户的表和分镜都不动，只是助手以后不再照抄 | 不会 | 无 | 一起做 |

## 7. 用户要权衡的核心

多出的那一列只在照着片子拍的时候出现，换来不多一个页面、不多一份镜头单子。

## 特征测试清单（动结构前先锁住）

- `electron/shared/agentCapabilities/canvasReadShotTable.test.ts`：读表给助手的字数上限、勾选的镜先给、没列出的镜明说。
- `electron/video/deconstructVideo.test.ts`、`electron/video/deconstructCancellation.test.ts`、`electron/video/deconstructSpend.test.ts`：拆一条片子报几行、停了怎么算。
- `src/workbench/creation/storyboard/exec/outboundContract.test.ts`、`src/workbench/creation/storyboard/exec/shotOutbound.parity.test.ts`：每一镜发出去的是什么。
- `tests/ux/deconstruction-interrupted-recovery.walk.mjs`：拆到一半关掉，重开不停在「拆解中」。
