# 设计卡 · 换行规则只有一个主人：根上 `text-wrap: balance`，短末行进门岗

> 📋 方案待拍板 · 状态由 docs-autosync 自动登记，作者请按实修改

> **两步走（2026-12-14）**：本设计卡先只落第 1 步，范围是根上 `text-wrap: balance` 加短末行门岗，管「末行不剩 1–2 个真字」。按词断行（BudouX ∩ ICU、`PhraseText`、`<wbr>`、v2 判据）移到第 2 步，等第 1 步合入 main 以后再做，载体改用 C3。下面 ★0 的第 5–7 条、「第 2 轮补充」「第 3 轮补充」两段都留着当第 2 步的依据，已标「移至第 2 步」。为什么拆成两步，见 `docs/engineering/direction-checks/2026-12-14-cjk-phrase-break-source.md` 第 10 节。

```
改动名：文字换行唯一主人 + 短末行门岗     线/负责人：feat/text-wrap-balance-orphan（第 1 步；#1931 coord/text-wrap-owner 留作证据）     类别：[新界面]（全应用文字换行位置会变，无新控件）
```

目标：应用和官网（中英、最窄 / 默认 / 最宽）里，任何一段文字的最后一行都不只剩 1–2 个真字（标点不算）、英文不只剩一个短单词；这件事归排版的唯一主人，不逐处手调；以后新写的文字出现短末行就红。

### 功能分类
- [x] 新界面 / 改交互（换行位置）
- [ ] 花钱
- [ ] 长跑 / 可打断
- [ ] Agent 行为
- [x] 大数据量 / 画布 / 长列表（画布节点标签 ×N，见 ★7）
- [ ] 生成效果
- [ ] 数据格式
- [ ] 新增功能 / 性能

## ★0 先查别人

1. MDN `text-wrap-style` · <https://developer.mozilla.org/en-US/docs/Web/CSS/text-wrap-style> · `balance` 只作用于有限行数（Chromium ≤6 行、Firefox ≤10 行），超过不平衡、开销可忽略；`pretty` 慢、为正文设计、没有行数上限；页面不提 CJK · **改了**：不再把长段落交给 `pretty`——我们的量具实测中文 `pretty` 只避免剩 1 个字，剩 2 个字照样出现；**确认了**用 `balance` 做根默认（超 6 行的块引擎自己退回普通换行，不用另写规则）。
2. Chrome 开发者博客 · <https://developer.chrome.com/blog/css-text-wrap-pretty> · `pretty` 自 Chrome 117 起，目标是正文末行别剩一个单词（orphan），按页面描述聚焦英文孤词；`balance` 让标题更均匀 · **确认了**「pretty 对中文末行 2 字无保证」这条实测，是否用 pretty 不靠官方文字、靠量具。
3. Vercel、Linear 官网（2026-12-13 抓首页 CSS）· vercel.com 首页样式里 `text-wrap:balance` 与 `text-wrap:pretty` 都有，linear.app 同样两者都有，都是按组件选择器逐处写；github.com 首页样式没查到 · **改了**：我们之前也是逐选择器写（styles.mjs 4 处、nomiTheme 1 处、ProjectLibraryPage 1 处），同类做法正是「散」的来源，收成根上一条。这三家的页面只有英文为主，不能替中文做证。
4. 本仓协调实测（线上 4 页 × 3 宽度，强制套样式后的短末行：不加 70 / 全 pretty 41 / 全 balance 16 / balance+段落 pretty 36） · **改了**：默认 `balance`，不给中文段落 `pretty`。
5. 〔移至第 2 步〕Google BudouX · <https://github.com/google/budoux> · 简体中文短语切分模型（Apache-2.0，Chrome / Material 在用）· **接入**：作为词边界的一半；实测单用会拆「中断」「节点」「列表」。
6. 〔移至第 2 步〕MDN `Intl.Segmenter` · <https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/Segmenter> · 平台自带 ICU 词典分词 · **接入**：作为另一半；实测单用会拆碎「重启」「装好」，两家取交集最保守。
7. 〔移至第 2 步〕Chrome 开发者博客 CSS 国际化新特性 · <https://developer.chrome.com/blog/css-i18n-features> · `word-break: auto-phrase` · **没用**：当前 Chromium 对中文实测不生效（等同没开），等它生效后可以删 `<wbr>` 与 `PhraseText`。

## ★1 用户怎么用
创作者看到的是：提示、卡片简介、标题、按钮、表头、段落的最后一行不再孤零零一两个字。用户原话（12-13）：「第三行只有一两个字的时候，整个的排版是非常丑」。真实例子：创作页空白提示「…要拆整篇，点右上「拆成镜头」。」在 13px、宽 300 时末行只剩「头」。」。
- 不做什么：不改任何文案、不删字加字；不碰模型页作品墙和首屏布局（留给模型页 v3）。
- 已知坑：超过 6 行的长段落引擎不平衡，量具只列表不判红；窄栏表格 / 窄格子里的短标签折行是布局问题，单列。
- ★1c 老用户：没有数据迁移；升级后只是换行位置变化，没有功能被收掉。

## ★2 谁说了算
`text-wrap` 会继承，主人就是根上的一条默认值：
- 应用：`tailwind.config.ts` 的 workbenchBasePlugin `addBase` 里 `body` 那条 `text-wrap: balance`；同处一条例外写 `text-wrap-style: auto`，只关平衡，保持普通换行。例外名单只有一份：`src/design/unbalancedText.json`（同 `electron/shared/mainWindowSize.json` 的做法：一份 JSON，tailwind.config.ts 直接 import，量具在 node 侧读成 `UNBALANCED_TEXT_SELECTOR` 再传进浏览器），CSS 和量具都读它。判据只有一条：还在变的文字不平衡——输入框、可编辑区（边打边整段重排），流式中的模型输出（按状态属性 `data-streaming="true"` 判，不按组件列名单）；另有等宽块（`pre` / `code` / `kbd`，原样换行才对齐）。流式那条是实测出来的：368px、逐字流入，平衡时第一行断点中文 29 帧挪 14 次、英文 18 帧挪 8 次，读着字来回跳；不平衡时 0 次。结束后属性消失，整段只重排一次。`text-wrap-style` 只对块级容器生效：例外管住的是输入框、可编辑区、`pre` 这类块；段落里的行内 `<code>`、链接、按钮跟着所在段落一起平衡（2026-12-14 盒子对比实测：设置页 `li` 里的行内 code 随段落重排，行数不变）。不写简写 `text-wrap: wrap`：简写会连「换不换行」一起改，nowrap / 截断父级里的行内 `<code>` 会折成多行。
- 官网：`scripts/marketing/styles.mjs` 的 `body`；教程站（Starlight）在 `marketing-docs/src/styles/nomi.css` 的 `:root`。
- 量具：`scripts/lib/orphanLineProbe.mjs`（唯一一份，「只列表不判红」的两类 `isListedOnly` 也在这里）。官网门岗 `scripts/check-site-orphan-lines.mjs`（并进 `check:site`），应用门岗 `tests/ux/design-lab/design-lab.orphan-lines.spec.mjs`（设计实验室每格，中英 × 默认 / 最窄）。
- 白名单：实验室没有（应用里没有换行规则救不了的结构，排不好就改文案或容器）。官网只收表格单元格（td / th），列宽由整张表的布局定；别的标签写进去门岗直接红，「全部写进白名单」走不通。现有 7 条全是技能 / 教程正文表格的窄栏。
- 同 commit 删掉的旧写法：`nomiTheme.ts` Mantine headings 的 `textWrap`、`ProjectLibraryPage.tsx` 的 `[text-wrap:pretty]`、`styles.mjs` 三处与 `changelog-page.mjs` 一处按选择器写的 balance、`nomi.css` 标题上的 balance。

## ★3 源头无错与单源演进
- 源头无错：根上一条默认，之后任何新文字（含未来新组件）自动带上，不需要有人记得加 class；门岗把「忘了」「被覆盖」变成红。
- 「全部拦下」也过不去：根上换成 `nowrap` 时没有多行文字，短末行量具量到 0 条；所以官网门岗同一遍里再量页面横向溢出（`scrollWidth - clientWidth > 1` 就红；修后与 nowrap 时各多少处见 PR 正文）。应用一侧没有页面级溢出门岗，nowrap 反证靠盒子对比量出的新增溢出（数见 PR 正文）。
- 带强制断行（`<br>`）的块 Chromium 不做 balance（实测同一句 `<br>` 隔开高 60px、拆成两块 40px），所以官网首页标题的手动分行从 `<br />` 改成块级 `<span class="title-line">`（同样一行一块，视觉不变）。
- 供应商名单用不换行空格连名字内部（「Runway Dev」不再被拆出孤零零的「Dev」）。
- 以前定过：`nomiTheme.ts` 里 Mantine 标题的 balance、官网标题的 balance——依据（标题好看）还在，换成根上一条后效果被覆盖得更广；删旧，不留双轨。
- 全局 CSS：应用净增 1 条例外规则（输入类不平衡）、减 0；官网净减（4 处声明并成 body 上 1 处，加 `.title-line` 1 条）。这是因为 balance 对输入框是错的，不是第二套排版规则。

## ★4 全状态
空 / 加载 / 成功 / 失败：只改换行位置，所有状态同一规则。取消中、过期、能力不可用：不适用（无状态机）。输入框与可编辑区保持普通换行，打字不重排。流式中（Agent 回复、思考块）保持普通换行，断点不随新字挪；流式结束那一刻整段平衡一次，之后的样子由「完成」格的短末行门岗判（流式中的格不判短末行，`src/design/textWrap.browser.test.ts` 判「流式中断点不挪、结束只重排一次」）。

## ★7 性能（画布节点标签 ×N）
`balance` 对 ≤6 行的块做多次试排，节点标签是画布上 ×N 的文字。改前改后各跑一次画布性能场景，结果见 PR 正文；超预算就把画布节点标签排除（在节点标签上设 `text-wrap: wrap`）并写明。

## ★9 验收与回滚
- 验收：`npx vitest run src/design/textWrap.browser.test.ts`（真 CSS + 真 `MessageResponse`，368px 中英各一句逐字流入：流式中第一行断点变化 0，结束后只重排一次；反证：不带流式属性时断点会挪）；`node --test scripts/check-site-orphan-lines.node-test.mjs`（反例：MiniMax H3 页关掉规则红、同页根上改 nowrap 时页面横向溢出红、用户那句 300px 红、正文段落进白名单红；正例：规则开着不红且无横向溢出、排得好的段落不红、表格单元格带理由能进白名单）；`node scripts/check-site-orphan-lines.mjs`；`NOMI_DESIGN_LAB_SCREEN=<屏> npx playwright test -c tests/ux/design-lab/playwright.orphan-lines.config.mjs`（CI 在 `check:design-lab` 里跑全部）。
- 回滚：删根上两条声明（应用 body、官网 body）即回到修前；门岗会立刻红，需同时删门岗。

## 第 2 轮补充（移至第 2 步，本 PR 不落）：只在词边界断行（协调验收：balance 把词拆进两行）
- 要做成什么：中文、英文都只在词或短语的边界断行，在这个前提下再求均衡、没有孤字。第 1 轮只查「末行太短」，查不出「断在词中间」（更新提醒的「中｜断」、导演台的「导演｜台」、模型卡的「可｜接」「火山｜方舟」）。
- 同一件事谁做得最好：Google BudouX（Apache-2.0，简体中文模型，Chrome / Material 官方在用）做短语切分；平台自带的 `Intl.Segmenter('zh')` 是 ICU 词典。实测两家各有错：BudouX 把「中断」「节点」「列表」切成两半，ICU 把「重启」「装好」切碎。**取交集**（两家都同意才算断点）后，9 组验收原句里的词都不再被拆。`word-break: auto-phrase` 在当前 Chromium 对中文不生效（实测等同没开），不能用。不自写分词。
- 唯一主人：`electron/shared/phraseBoundaries.mjs`（官网生成、App 的 `PhraseText`、换行量具三处同一份，「生成时说能断的」与「量具认的词边界」不会分叉）。
- 官网：生成阶段给每个块的文字（行内 `<strong>` `<a>` 不切断上下文）在词边界插 `<wbr>`（`scripts/marketing/phrase-breaks.mjs`，运行时零成本，复制不带多余字符），`body` 加 `word-break: keep-all; overflow-wrap: break-word`（不用 `anywhere`：它会把表格最小宽度压成一个字）。不碰 script / style / pre / code / title / textarea / 属性。
- 「·」分隔的元数据行：每一项内部空格换不换行空格、「·」贴前一项末尾，只剩分隔符后能断（结构上做不出「可｜接」）；标题里的「 · 」不算元数据。
- App（第 2 轮口径，已被第 3 轮取代）：`PhraseText` 只接在少数提示类文字上。
- 量具：`probeOrphanLines('breaks')` 交出每个多行中文块的渲染文字与断点偏移，node 侧 `scripts/lib/phraseBreakJudge.mjs` 判断断点是否落在词边界（空白旁的断点合法；带 `<br>` 的块不判；行内 `<code>` 用占位符，与生成阶段一致）。表格单元格（列宽由表格定）与「·」行里完整的一项另列、不判红。
- 删旧：官网白名单从 12 条减到 5 条（只剩 Starlight 分页）；不再有按单元格写的白名单。

## 第 3 轮补充（移至第 2 步，本 PR 不落）：主人上移到宿主组件，门岗改成判全部（协调验收：第 2 轮要靠每处记得包、门岗只判包了的）
- 要做成什么：以后任何一段提示文字，只要走设计系统宿主就自动在词边界断行；没走宿主的新文字，门岗直接红。不靠每处调用点记得。
- 宿主（`PhraseText` 接进去的地方）：`SettingsRow` 说明（设置页所有说明）、`DesignCheckbox` / `DesignSwitch` 的标签与说明（`src/design/forms.tsx`）、`DesignEmptyState` 说明、图片加载失败标签（`src/design/media.tsx`）、`NomiMarkdown` 的段落与列表项（Agent 面板所有回复、固定文案卡里的 markdown）、`AssistantStatusBox` 正文、`McpMigrationPrompt`、手册 / 帮助 / 手机连接 / 旅程弹窗正文。只有没有宿主的零散点才单独包。
- Agent 面板：模型流式输出中不切（边流边切不现实），整条完成后每个段落、每个列表项切一次；流式中的块在量具里按 `streaming` 豁免。单次长回复切词耗时见 `tests/ux/perf-results/text-wrap-r3/long-reply-phrase-split.json`（60 段最大 4.5 ms，预算 16 ms）。
- 创作页「空文档提示」：实际是叠在编辑器上的普通元素（不是 ProseMirror 的 placeholder 属性），直接走 `PhraseText`，不需要装饰 / widget。
- 门岗：`design-lab.orphan-lines.spec.mjs` 判全部多行中文块；`scripts/lib/phraseBreakJudge.mjs` 的 `PHRASE_EXEMPT_KINDS` 是唯一豁免清单，只有两类（宿主元素写 `data-phrase-exempt="<类>"`）：`streaming` 模型流式输出中、`lab-note` 设计实验室自己的标注；用户可编辑区（contenteditable / pre / code）由量具选块时按选择器排除，不靠宿主自己标。清单只减不增。
