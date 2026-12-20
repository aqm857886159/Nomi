# 方向检查：底栏让位的校准走查抄了一份量具，产品一改就整页红

**这一处的全图在哪**：交接处表 `composer-bar-yield`（生成底栏让位），全图见 `docs/engineering/direction-checks/2026-11-21-bar-yield-r3.md`。这次只管量具的两样东西：尺子上格的先后，以及「某个样子整条要多宽」的算式。

### 0. 一句话根因

校准走查 `tests/ux/composer-bar-yield-calibration.walk.mjs` 自己抄了一份量具：按位置数尺子（`slice(0, -2)` / `at(-2)` / `at(-1)`），算式也是自己写的。#2002（684856c82）在尺子末尾加了模型名，方式格收起时还多省下一个下拉箭头和一道缝；产品这两处都改了，走查里那份没跟着改，夜跑 8 组宿主 × 语言全红。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 2856a972b（11-21） | 让位从「级数梯子」换成「重要性清单」，同一提交手改了 calibration / history / transitions / cycle / composer-params 五条走查 | 走查各存一份产品的量法，只能靠改产品的人记得一起改 |
| 684856c82 #2002（12-16） | 尺子末尾加模型名格；`modeCollapseDelta` 多算下拉箭头（12px）和一道缝；图片方式改用只在收起时画的图标（`collapsedGlyph`）。calibration 走查按位置读到的「钮上的字」其实是模型名，「方式名」其实是钮上的字，判方式格能不能收的办法也看不到 `collapsedGlyph` | 同上，这一次没人记得一起改 |

### 2. 为什么这一类会一直出现

走查要拿「算出来的宽」和「真画出来的宽」对照，所以它需要量具的算式。之前的写法是把算式在走查里再写一遍，尺子也按位置拆。这样产品里的量具一动，走查就过时；PR 上又不跑这条走查（PR 门岗只按类别跑花钱 / 披露两组走查，没有「改了哪个源文件就跑哪条走查」的路由），所以要到夜跑才红。量具这一块 14 天里已经改到第 7 刀，下一刀照样会碰上。

三条体验铁律：不适用（走查内部的对照方式，创作者看到的底栏没变）。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 量具再加一格（比如状态小标的文字也进尺子）或再改一次收起省宽，calibration 走查又整页红 | `node tests/ux/composer-bar-yield-calibration.walk.mjs`；改动后它应当照样绿，真画宽对不上才红 |
| 有人在走查里重新按位置拆尺子、再抄一份算式 | `grep -n "at(-2)\|slice(0, -2)\|frames.label" tests/ux/composer-bar-yield-calibration.walk.mjs` 应当为空 |
| 产品算式真算错了（和画出来的不一致），走查却跟着产品一起错 | 变异回放：把 `COMPOSER_SEND_FRAME.label` 从 36 改成 30，走查必须红（本次实测：shot/en 误差 6px，退出码 1） |

**复查日 2027-01-17**：这一个月里改到 `composerBarYield.ts` / `InlineParameterBar.tsx` 量具的 PR 合入后，夜跑上 calibration 没有因为「走查过时」转红。如果转红了，就重新打开这份复盘，改成按源文件路由走查。

**2026-12-20 更新**：校准走查已整条删除（D-1220-bar-wrap-full-name：模型名不再省略，底栏放不下就整组折行）。量具对不对改由两头夹住：量具偏乐观（浏览器真折了、底栏却说没折）→ `tests/ux/composer-bar-wrap-goals.walk.mjs`「折行都由底栏自己挑」红；偏保守（放得下却收着）→ `composer-bar-fit-goals` G6 / `composer-bar-yield-goals` G3 红。量层结构（闭根、只有纯文字 span）的检查搬进了 wrap-goals。上面的复查日随之作废。

### 4. 靶子独立性检查

- 「算出来的宽」现在从主人取：走查调 `composerRulerSlots` 拆尺子、`modeCollapseDelta` 算方式省宽、`composerBarWidth` 算整条宽。「真画出来的宽」（`drawn`）仍由走查逐件量 DOM 自己加起来，不经过主人。两者差超过 0.5px 就红。判据（`≤ .5`、「最省地方的样子」、「模型名只在别的都收完才省略」、两侧到达形状一致、三帧不抖）一条没松。
- 什么都不做：main 上原走查退出码 1（见 PR 正文）。
- 全部拦下 / 跟着产品一起错：送钮外框改错 6px 的变异版退出码 1；方式省宽去掉下拉箭头的变异版退出码 1（产品自己在边界来回翻，实验室页面丢了）。
- 新覆盖：参考卡宿主（`collapsedGlyph` 图片方式）以前被判成「方式格不能收」，从没测过收起那一支，现在 9 个样子逐个对照。状态小标 ⑤ 这四处实验室宿主都不画，走查改成见到小标就红，明说没覆盖，不靠沉默跳过。

### 5. 这一整块归谁（P0）

这一整块：生成底栏量具，包括尺子上格的先后和「某个样子整条要多宽」的算式。
归谁：我们唯一的主人 `src/workbench/generationCanvas/nodes/composerBarYield.ts:108`（`composerRulerOrder` / `composerRulerSlots`）与 `src/workbench/generationCanvas/nodes/composerBarYield.ts:139`（`composerBarWidth`）；做法对照 Playwright 官方最佳实践「测用户看得到的行为，不复刻实现细节」（https://playwright.dev/docs/best-practices#test-user-visible-behavior ）。
我们哪里绕开了它：`tests/ux/composer-bar-yield-calibration.walk.mjs` 原第 77–81 行按位置拆尺子并另写算式；`InlineParameterBar.tsx` 的 `fits` 也是把算式写在闭包里，别处拿不到。本次同一提交两边都改成调主人，走查里那份删掉。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 同一类还会不会出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 走查改成 `slice(0, -3)`，算式手动补上箭头和缝 | 小 | 会，下一刀量具改动照样过时 | 继续两份算式 | 否 |
| 换一种做法 | 尺子先后和整条宽算式收进 `composerBarYield`，产品 `fits` 和走查都调它；走查只保留独立量出来的真画宽 | 产品里一处纯搬移（不改行为，调用方表见 PR） | 不会因为量具改动而过时；只有算式和画出来的不一致才红 | 走查与产品共用算式，算式本身错了要靠真画宽来抓（已用变异回放证明能抓） | 是 |
| 删掉 | 不做校准走查，只留「不溢出 / 不多让」的目标走查 | 无 | 不会 | 失去 0.5px 级的量具精度保护（11-18 出过边界来回翻） | 否 |

另一个还没做的环节：PR 上没有「改了哪个源文件就跑哪条走查」的路由。这次没加：用「删掉副本」已经让这一类在这条走查上做不出来了；路由是更大的门岗改动，记在报告里交协调定。

### 7. 用户要权衡的核心

无：创作者看到的底栏一个像素不变（产品侧只搬移算式，行为不变），只改走查怎么对照。

## 特征测试清单

- `src/workbench/generationCanvas/nodes/composerBarYield.test.ts`：尺子先后排出去再拆回来名字对得上；格数不够就报错；`composerBarWidth` 全展开等于各项之和，每一件收起各自省下自己那份，钮上没字按本来的宽算。
- 原有 `composerYieldPick` 清单顺序测试、`ComposerSendButton.test.tsx`、`InlineParameterBar.test.ts`、`composerBarYield.layerSplit.test.ts` 全保留，65/65 绿。
- 走查：calibration（修前红、修后绿、两种变异红）、yield-goals、fit-goals、yield-history、send-hover 修后各跑一次。
