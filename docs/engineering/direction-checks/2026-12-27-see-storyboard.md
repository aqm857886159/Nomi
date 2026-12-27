# 方向检查：助手写分镜时，左边要不要自己打开

**这一处的全图在哪**：表外。助手写分镜走 `add_shots` / `add_anchors`，主进程铸出方案身份，写进渲染层项目记录里的 `storyboardDesign`（唯一正本）；左边显示哪一份只由 `src/workbench/workbenchDocumentSlice.ts` 的 `activationAfterCreate` 决定。这里不碰工具参数，也不碰存盘格式。

## 0. 一句话根因

写分镜这一步只知道「谁发起的」，不知道「他这会儿左边有没有东西」，也不知道项目里已经有一份空的在等：于是一律不打开、一律另起一份，他看着一张白纸听完一大篇字。

## 1. 归类表

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 9-30 之前：助手一写方案，他正看着的东西就被换走 | 新建之后无条件变成「正在看的那份」 | 打开谁，没问他正在干什么 |
| 9-30 `initiator`：只有他亲手点的才打开 | 把「谁发起的」当成唯一输入 | 同上：左边是空的也照样不开 |
| 12-26 真对话：三镜写完左边仍是白纸，右边把三镜念了一遍 | 回执只有一句「存进列表了，请告诉他去左边点开」 | 结果不在他眼前，只好用字补 |
| 12-26 真对话：说「第二张改成夜景」，被「两份方案里都有第二镜」拒一次 | 新项目自带的空起手式没人用，助手另起一份 | 等着人写的那份，没人认它 |

## 2. 为什么这一类会一直出现

「要不要打开」被写成了一条固定的规矩（先是一律开，后来一律不开），而真正要守住的只有一件：**他正在做的事不被打断**。光标、滚动、正在看的那份都还在，就没有打断；左边本来就空着，打开也打断不了什么。规矩里没有「他正在做什么」这个输入，怎么定都会错一半。

铁律 ⑫ 点了=以为的：聊天里那条指向，点了必须真到那一份；「拆成镜头」说打开了，左边就得真是那一份。⑩ 适用于起手式：他说三镜，项目里就是这三镜，不多出两行空的。⑪ 不适用，没有参数入口。

## 3. 什么会证明这次判断错了

| 出现什么就算判断错了（含不改结构会冒出的下一个） | 谁来发现：哪条回归用例或日巡条件 |
|---|---|
| 他正在写字，光标、滚动或选区动了 | `tests/ux/see-storyboard.walk.mjs` 第二段；改成一律打开时必须红 |
| 左边是空的，写分镜时仍是白纸 | 同一条走查第一段；改成一律不打开时必须红 |
| 打开之后他点回原稿，又被拉走一次 | `agentStoryboardDesign.test.ts`「只判一次」 |
| 又出现两份方案抢同一镜 | `agentStoryboardDesign.test.ts`「项目里只有一份方案」 |

## 4. 靶子独立性检查

9-30 的用例断言的是「助手新建 → 视图不变」，起点用的恰好是一篇空原稿，所以把「空着也不开」也钉成了对的。这次把起点写全：空原稿、写了字的原稿、正看着别的方案、在画布页或剪辑页，四种各断一次；两种偷懒的做法（一律开、一律不开）都会红。真窗口那条走查不看状态，只读屏幕上那几行和光标位置。

## 5. 这一整块归谁（P0）

这一整块：助手在旁边写东西时，工作区跟不跟过去
归谁：我们唯一的主人 src/workbench/workbenchDocumentSlice.ts:52；判据的出处是 WCAG 2.2「3.2.5 Change on Request」（https://www.w3.org/WAI/WCAG22/Understanding/change-on-request.html）：换掉人正在看的东西，只能由人发起
我们哪里绕开了它：src/workbench/creation/DocumentListSidebar.tsx:187、src/workbench/creation/CreationDocumentSwitcher.tsx:51、src/workbench/generation/list/GenerationListSectionHeader.tsx:77、src/workbench/generationCanvas/components/batchPlacement.ts:50 各写了一遍「打开某份分镜」；这次收成一个动作

**成熟实现对照**
- L1：WCAG 2.2 3.2.5（见上）。原稿空着、没有东西在看时打开，换掉的是一张白纸。
- L2：[vercel/ai-chatbot `artifacts/text/client.tsx`](https://github.com/vercel/ai-chatbot/blob/main/artifacts/text/client.tsx)：写到四百来字时把右边面板打开一次，之后不再拉；人关掉就是关掉。
- L2：[Nutlope/llamacoder](https://github.com/Nutlope/llamacoder)：一开始写就打开右边，一行一行长出来；聊天里只留一张可点的卡，不复述。人关掉以后再说一句，它又自己打开：这一点不学。
- L2：[Zed 助手面板](https://zed.dev/docs/ai/agent-panel)：默认一点不动编辑器，要跟着看由人点一下。他正在写字时照这个来。
- L3：不涉及图标约定；聊天里的指向用现成的那一种。

## 6. 三条路

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 仍一律不打开，把聊天里那句「去左边点开」写得更显眼 | 新用户第一次还是对着白纸 | 会：结果不在眼前，助手就会用字补 | 低 | |
| 换一种做法 | 把「他正在做什么」交给同一个函数：左边空着就打开、边写边长；有东西就只在聊天里留一条能点的指向。只在开始写的那一刻判一次。空起手式就是给它写的 | 多一个输入，一处小的「正在写」显示 | 不会：打开的地方只有一处，输入缺了编译不过 | 低 | 是 |
| 删掉 | 新项目不再自带空起手式 | 他第一次点开分镜页看到的是空页，少一个起点；老项目里已经有的还在 | 会：老项目照旧两份 | 中 | |

## 7. 用户要权衡的核心

9-30 担心的是「我没点，它怎么自己开了」。这件事还守得住：只要左边有他的字、有他在看的东西，一格都不动。换来的是第一次用的人，一句话说完就看见自己的片子在长出来。

## 特征测试清单

`src/workbench/creation/storyboard/agentStoryboardDesign.test.ts`、`src/workbench/creation/storyboard/storyboardPlanLifecycle.test.ts`、`src/workbench/workbenchDocumentSlice.storyboardGuard.test.ts`、`src/workbench/generationCanvas/agent/applyCanvasToolCall.test.ts`、`tests/ux/see-storyboard.walk.mjs`。
