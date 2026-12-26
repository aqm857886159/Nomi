# 设计卡：写到名字按 Tab 就连上参考图（第一刀，只做画布）

2026-12-26。用户原话：「照新的做」。样子见同目录 `PromptReferenceTab.board.json` 和 `preview/`；动手前的依据见 `docs/engineering/direction-checks/2026-12-26-tab-connects-reference.md`。

类别：[新界面] [大数据量 / 画布] [新增功能]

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

第二个 PR 才验：分镜批量生成时他点头的价等于发出去的那份；画布和分镜表认出的名单逐项相同（这一刀分镜表照老规矩，两边本来就不同）。
