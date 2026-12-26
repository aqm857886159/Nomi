# 设计卡：写到一半按 Tab，连上参考图、接上字（只做画布）

2026-12-26。用户原话：「照新的做」。样子见同目录 `PromptReferenceTab.board.json` 和 `preview/`；动手前的依据见 `docs/engineering/direction-checks/2026-12-26-tab-connects-reference.md`。

类别：[新界面] [大数据量 / 画布] [新增功能]

分两个 PR：先是写到名字按 Tab 连参考，后是空卡片的灰字、接本镜的字、点 N 直接写。同一个 Tab、同一套灰字，下面两张表各管一个。

## 第一个 PR：写到名字按 Tab 连参考

| 格 | 结论 | 证据 |
|---|---|---|
| ★0 先查别人 | L1：Tiptap 自带的 Decoration 只画不写，灰字不进正文、不进存档、不进撤销，直接用，不自写画法。小方格里找脸用系统自带的（Chromium 的 FaceDetector，Mac 走 Vision，Windows 走 FaceAnalysis），不带 9MB 的 MediaPipe：定妆图的脸常不在上部，光按位置裁认不出人。L2：LibTV 写到人名跟出那张图；FLORA 空框一句灰字带 tab 键帽。L3：VS Code 行内灰字，Tab 收下、Esc 收起、接着打就消失、没有建议时 Tab 归原来的用途，照它的键位，不照它「停手就问模型」 | `node_modules/@tiptap/core` 的 `addDecorations`；方向检查「成熟实现对照」；板清单 `priorArt` 的截图指纹 |
| ★1 用户怎么用 | 当我把「陈默」写进镜头的提示词，我想按一下就把他的参考图连上，以便不用停下来去画布上拖线。步骤：写到名字 → 停手 → 字后面出「头像 连上 tab」→ 按 Tab → 线、参考、头像一起来 → 接着写。写一句话提到三张：写完按一下 Shift+Tab 全连。不做：不认「他 / 她」、错别字；不碰分镜表、助手输入框；不自动连。真实任务：`tests/ux/reference-entry.walk.mjs`、`tests/ux/composer-overlap-and-fast-typing.walk.mjs`、`tests/ux/composer-b3-real.walk.mjs`。主指标：写到有图的名字以后，参考里有那张图的比例；量具：`evals/journeys/j4-reference.mjs`，基线未验证（这条旅程里切方式那一段早就过时） | `src/workbench/generationCanvas/nodes/nodePromptReferences.browser.test.ts` |
| ★1b 连带界面 | 列表视图里那张生成卡用的是同一个提示词框，标签跟着出。读屏：「按 Tab 连上 陈默」「参考已满 3 张」「已连上 陈默」，中英都有。助手消息和分镜表里的头像悬停大图共用一个组件，现在整张露得出来，别的不变 | `src/i18n/locales/assetLibrary.ts` |
| ★1c 老用户 | 没有新的存档字段，不迁移。0.24.1 真实存盘的项目，写过字的卡一张张点进去：字、线、每张卡一个字节不变。「他删过」的账沿用老项目那个字段，读法一样。退回上一版照常打开。用惯的两个入口：底栏的 @ 按钮去掉（直接打 @ 照旧），参考那一排的小鼠标并进 +，在列表底下「从画布点选」 | `nodePromptReferences.browser.test.ts`「老项目（0.24.1 真实存盘）」；夹具 `tests/fixtures/old-user-data/canvas/v0.24.1-mode-nodes/` |
| ★2 谁说了算 | 字里提到谁：只有 `electron/shared/storyboard/promptMentions.ts` 会认。编辑框拿到的是名单（`PromptCallSheet`），画布只交「有哪些图、放得下几张、怎么连」，拿不到「怎么认」。连上、断开、换一张都从 `commitWithReferences` / `swapReference` 过，字和线算一笔；画布上亲手断线只有 `disconnectByHand` 一个口。「他不要了」只认他亲手删的那一下，不从「头像不见了」去猜：助手换字、翻译、采纳改写都不断线 | `docs/engineering/concept-owners/reference.auto-mention.json`；`canvas.pick-mode.json` |
| ★3 源头无错与单源演进 | 换一种做法：2026-12-23 的 @ 按钮、带数字的连线按钮、名字下的虚线、参考那一排的小鼠标同一个改动里删掉，不留两套；旧板标明被替掉。线放不下时整笔放回，不会只有头像没有线。数目、上限、顺序都从模型档案来，没有写死张数 | `git diff --stat`；`docs/design/boards/2026-12-23-option-b-auto-reference/PromptAutoReference.board.json` |
| ★4 全状态 | 没写到名字：什么都不出，Tab 照旧去下一个控件。写到：「头像 连上 tab」。还有别的没连：再跟「全部 N 张 ⇧tab」。字早写好、刚贴进来：末尾「连上 N 张」，光标不在框里没有键帽。写到一半：灰字补全。「图2」：换成第二张的头像和名字。放满：「已满 N 张」，没有键帽，按 Tab 不连也不跳走。Esc：收起，同一处不再出。组字、列表开着、在排队、在跑：不出。同名几张：先用上一镜那张，点头像换。模型不收参考图：+ 点不了并写明换个模型。没有提示词框的卡：+ 开原来的挑图窗 | `promptReferenceOffer.test.ts`、`canvasAutoReference.test.ts` |
| 5 中途表 | 停手前接着打：不出。标签出来以后接着打、点走、切到别的卡：标签没，什么都没写进项目。按下 Tab 那一刻关窗：连上是同步的一笔，要么全有要么全没有。经列表上传那张图还没到手时关窗：字里先没有头像，图到了才一起落。连按、按住不放：只连一次。剪下一段还没贴：这几张先断开；贴回这张卡，线、先后、方式原样回来 | `nodePromptReferences.browser.test.ts` |
| 6 外部数据与失败 | 不发请求，不花钱。图来自画布和素材库；上传失败走原来的提示，字和线都不动 | `insertAssetMentionWhenReady.ts` |
| ★7 性能 | 新操作只有「停手那一下」。最坏规模 500 张卡、600 条线、约 1700 字提示词写到 20 个名字；预算一次 5ms。放着不动、每敲一下都不算；画布不因为打字整张重画（标签只挂在这一个编辑框里）。底栏那个一直在算的数字删掉了。小方格取脸：一张图 5 到 13 毫秒，在系统的另一个进程里算，不占这一帧，每次打开一张图只问一遍 | 场景 `canvas-prompt-name-pause-500`；`canvasAutoReference.test.ts`「500 张卡加长提示词」 |
| 8 真实条件 | 中英、亮暗、最窄 360 的截图和真窗口走查见 PR 正文。Windows、干净安装：unverified | PR 正文 `## 验收证据` |
| ★9 验收与回滚 | 回滚：revert 这个 PR，存档不用动。反例见下 | 反例逐条改坏必红、还原必绿 |

## 动手前写好的反例

| 反例 | 钉在哪 |
|---|---|
| 没建议时按 Tab，焦点不跳走 | `nodePromptReferences.browser.test.ts` |
| 组字时标签冒出来，或抢了输入法的 Tab | 同上 |
| 收满了还连上，或按 Tab 跳走 | 同上 |
| 他删过的那张又提出来 | `canvasAutoReference.test.ts`、`nodePromptReferences.browser.test.ts` |
| ⌘Z 只退字不退线，或要按两次 | `nodePromptReferences.browser.test.ts` |
| 叉掉参考、删了线，回框里 ⌘Z 只回来头像，线没回来 | 同上 |
| 剪下一段贴到后面，头像还在，线和参考没了 | 同上 |
| 读屏念的不是眼前这颗标签 | 同上 |
| 一次全连，参考那一排的先后和字里的不一样 | 同上 |
| 没起名的卡，列表和确认卡上露出一串内部地址 | `nodeFallbackName.test.ts` |
| 同名两张一起连上，或悄悄挑了不是上一镜的那张 | `canvasAutoReference.test.ts` |
| 老项目一打开就被写了东西 | `nodePromptReferences.browser.test.ts` |
| 报的价和发出去的不是同一份 | `canvasAutoReference.test.ts` |
| 删了线或头像，那张图还在发 | 同上 |
| 助手换掉提示词，线跟着断 | `nodePromptReferences.browser.test.ts` |
| 画布改了认名字的规矩，分镜表跟着变 | `storyboardAutoReference.test.ts` |

等 `Nomi#2417`（报价那份）合了再接、再验：分镜批量生成时先算好连上的参考再报价，他点头的价等于发出去的那份；分镜表换成同一套短名字，画布和分镜表认出的名单逐项相同（现在分镜表照老规矩，两边本来就不同）。

## 第二个 PR：空卡片的灰字、接本镜的字、点 N 直接写

样子见 `PromptWriteTab.board.json`。

| 格 | 结论 | 证据 |
|---|---|---|
| ★0 先查别人 | L1：「/帮写 …」用 Tiptap 自带的 Mark 和 InputRule，它就是框里的字，光标、撤销、输入法都用编辑器自己的，不叠第二个输入框。L2：FLORA 空框一句灰字，和片子没关系，写到一半不猜。L3：VS Code 停手就问模型，每条提示词要问十来次，没点头就花钱，这一条不照 | 板清单 `priorArt`；`node_modules/@tiptap/core` 的 `Mark`、`InputRule` |
| ★1 用户怎么用 | 当我点开分镜落下来的一张空卡，我想按一下就把这一镜写好的字填上，以便只改不同的地方。写到一半停手，正在写的这一小句和本镜某一句开头一字不差时，灰着接到下一个标点。字不够时点 N，写出来的灰着接在后面，按 Tab 收下。想改就在同一个框里打「/帮写 换成黄昏」，回车才跑。不做：停手就问模型；从首帧图另起的视频卡认不认得是哪一镜；分镜表和助手输入框 | `tests/ux/prompt-tab-write.walk.mjs` |
| ★1b 连带界面 | 文稿区的改写条还是原来那一条，去掉只有画布用的那半套（小输入框的画布分支、再来一次）。翻译照旧红删绿增，改用框下面同一行话报没成。列表视图里那张生成卡跟着有灰字。读屏：N 念「Nomi 帮写」，在写时念「正在写，再点一下停」 | `AiRewriteBar.tsx`、`NodePromptAssistNotice.tsx` |
| ★1c 老用户 | 没有新的存档字段。灰字和「/帮写 …」都不进存盘、不进报价、不进发送。用惯的：点 N 以前先开一条、再点 ↑ 才写，现在点一下就写，要留意的是这一下就会调文字模型；「再来一次」改成再点一次 N | `nodePromptReferences.browser.test.ts` |
| ★2 谁说了算 | 这里该给什么：`promptReferenceOffer.ts` 一处，名字、灰字、满了都从它出，一次只给一样。按 N 写出来的也交给它画和收，会话只管跑模型。这张卡是哪一镜：`storyboardNodeBinding.ts` 的 `shotOfNode`，「重出这一镜」用的也是它 | `docs/engineering/concept-owners/prompt.rewrite-session.json` |
| ★3 源头无错与单源演进 | 要求那段字带记号，往外交字的两处（`contentToPrompt`、`promptTextBetween`）整段跳过：存盘、报价、发送拿到的字里本来就没有它，不靠发之前再去删。画布那条小输入框、预设、「再来一次」、底栏 N 变 X 在同一个改动里删掉 | `promptCommand.ts`；`2026-12-20-prompt-slash-assist` 的清单 |
| ★4 全状态 | 空卡查得到是哪一镜：立刻灰着整段字；查不到：原来那句提示。写到一半只对得上一处：接到下一个标点；对得上两处、太短、光标后面还有字：不出。组字、列表开着、卡在排队或在跑：不出。N：没有文本模型、没写成、正在写时字又改了、写出来和原来一样，各一句，右边 × 收起；成了什么都不说。没字也查不到是哪一镜时点 N：填上「/帮写 」等他说，不调模型 | `promptReferenceOffer.test.ts`、`nodePromptReferences.browser.test.ts` |
| 5 中途表 | 灰着没按就关窗：什么都没写。正在写时关窗、切卡：这一次作废，字不动。正在写时再点 N：停。写完灰着时去改前面的字：灰字还在，收下时接在末尾；改写结果没收下时原文变了：作废并说一句。连按两下 Tab：第二下没有可收的，照旧跳走 | `nodePromptReferences.browser.test.ts` |
| 6 外部数据与失败 | 模型只在按 N、或「/帮写 …」回车时调，每次一回。写回来少了他的参考：按没写成算，原文不动。写法要求里原来有一句「不要出现角色名」，会把名字写没，参考就连不上，已改掉 | `promptRewrite.test.ts` |
| ★7 性能 | 还是「停手那一下」，多比一遍本镜的字；预算不变，一次 5ms，同一个场景量。空卡的灰字只在这张卡点开时算 | 场景 `canvas-prompt-name-pause-500` |
| 8 真实条件 | 走查中英各走一遍，用本机夹具，不花钱。系统里真的拼音输入法、Windows、干净安装：unverified | PR 正文 `## 验收证据` |
| ★9 验收与回滚 | 回滚：revert 这个 PR，存档不用动 | 反例见下 |

| 反例 | 钉在哪 |
|---|---|
| 没按 Tab，灰字已经写进项目或发了出去 | `nodePromptReferences.browser.test.ts`、走查 |
| 没点 N 就调了模型 | 同上 |
| 按 Tab 填上整段，⌘Z 要按几次，或字退了线没退 | 同上 |
| 「/帮写 …」这段字被存盘、报价或发出去 | 同上 |
| 网址、路径里的「/write 」被当成要求 | `nodePromptReferences.browser.test.ts` |
| 只对得上最后两三个字，接出胡话 | `promptReferenceOffer.test.ts` |
| 改写回来少了一张参考还让他收 | `promptRewrite.test.ts` |
