# P0-U1 设计卡 · 回复尾状态行 + 顶栏 46 + 可拖 52 球

状态：探索稿（exploration），待 Mac 协调当轮拍板（PR #1924，小界面由协调定）。本目录只有样张与清单草案，不改业务代码。
画布：Claude Design「Nomi P0-U1 · 回复尾状态行 + 顶栏 46 + 可拖 52 球」（私有）；源码原样在 `source/`，`preview/` 是本机 Chromium 对 `source/` 的静帧渲染。
清单：本目录 3 张 `*.board.json`（P0U1WindowNarrow / P0U1JumpToLatest / P0U1FailureYield），`pnpm run check:board-parity` 通过。
2026-12-27 作废：顶栏 46（板 01）、52 圆球（板 06）、外壳安全区（板 07）、窄窗生成框（板 08）四张从没做进产品，已被 #125 / #387 点过头的纸人替掉，连图和清单一起删了。下面凡是说到顶栏头像、球和安全区的段落，只当当时为什么这么想的记录读，不再照着做。

## 需协调裁的一处

「320 宽窗口」造不出来：`electron/shared/mainWindowSize.json` 最小 700×720。320 是 Agent 浮窗最窄宽（`agentFormStore.ts` `FLOAT_MIN.width`）。所以：
- 文案按 320 面板量（板 03 / P0U1WindowNarrow）；
- 外壳安全区与窄窗生成框按真实最窄 700×720 和 1100×720 画（板 07 / 08）；
- 面板打开时球不存在：`src/ui/app-shell/shell/ShellAgentHost.tsx:366` `showCollapsedCapsule = form === 'collapsed' && surface !== 'storyboard'`，球只在收起态渲染，所以「320 面板 + 球」不会同屏。板 07 第三张画的就是 700×720 窗里开着 320 浮窗、没有球。

推荐按此定。若协调要的「320」另有所指，告诉我改哪张。

## 6 态定稿文案（逐条在 320 面板实测）

320 面板可用宽 290 = 320 − 2×14（对话流内边距）− 2×1（边框）。整行 = 三柱 14 + 8 + 状态词 + 6 + 秒数。状态词用 Inter 12 / PingFang SC，秒数用 SF Mono 11，取最宽值「59m 59s」。量具是本机 Chromium（Playwright）+ 仓库内 `@fontsource-variable/inter` 字体。

| 主进程 activity | 中文 | English | 整行 px（中） | 整行 px（英） | 词条 | 三柱 |
|---|---|---|---|---|---|---|
| thinking | 正在想 | Thinking | 111.2 | 123.6 | 复用 `agentPanelV4.thinkingLabel`，去掉「…」（三柱已在动） | accent · 律动 |
| tool | {工具显示名}；没有显示名时「正在用工具」 | {tool label}; else "Using a tool" | 172.4（最长实名「永久删除模型连接」）/ 兜底 135.7 | **304.7 → 截工具名**（最长「Permanently delete a model connection」）/ 兜底 144.9 | 新 `agentPanelV4.tailStatus.toolFallback`；名字取 `residentToolDisplay` | accent · 律动 |
| synthesizing | 正在看结果 | Reading results | 135.7 | 164.7 | 新 `agentPanelV4.tailStatus.synthesizing` | accent · 律动 |
| streaming | 正在回复 | Replying | 123.4 | 123.9 | 新 `agentPanelV4.tailStatus.streaming` | accent · 律动 |
| retrying | 正在重试 {a}/{n} | Retrying {a}/{n} | 158.3（按 10/10） | 157.6（按 10/10） | 复用 `agentPanelV4.retrying` | warning · 律动 |
| stopped | 已停止 · 继续 › | Stopped · Continue › | 150.4 | 189.6 | 复用 `stoppedNotice` + `continue` | ink-40 · 静止 |
| awaiting-user | 不画（Ask / Spend 卡就是状态） | — | — | — | — | — |

- 中文最长定稿态：「正在重试 10/10」，158.3px。英文最长定稿态：「Reading results」，164.7px。都远小于 290，不截断、不换行。
- 唯一会超的是工具显示名（不可控动态内容），只截工具名，三柱和秒数保持 `flex:none`。
- 秒数是本轮用时，起点由主进程给。60 秒以内写 `42s`，满 60 秒写 `3m 05s`，满 1 小时写 `1h 02m`。stopped 冻结在停下那一秒。秒数加 `aria-hidden`；状态词所在行加 `role=status`，状态变化时礼貌播报一次。
- **未验证**：Windows 回退字体（微软雅黑 / Segoe UI）没量过。实现线要在 Windows 构建上用同一脚本补一遍。

## ★0 先查别人

1. TapNow（`peers.json` 里离 Nomi 最近、带 Agent 面的同类）· 2026-12-20 读了 docs.tapnow.ai 起始页、`/zh/docs/agent/tapnow-agent`、`/zh/docs/agent/chat-with-agent`：Agent 用 ⌘J / Ctrl J 或「画布右下角的 Agent 图标」打开，追问「集中显示在输入框上方」。状态行、动效、停止键、图标能不能拖，文档都没写，应用内要登录，没截到图（缺口）。· **确认了**：右下角入口和 ⌘J 跟同类一致。LibTV 的更新日志正文没渲染出来，没读到。
2. MDN `role=status`（官方规则）· 礼貌播报的 live region，隐含 `aria-live=polite`。· **确认了**尾行用 status，秒数不播报。
3. AI Elements `shimmer.tsx`（开源代码，https://github.com/vercel/ai-elements/blob/main/packages/elements/src/shimmer.tsx）· 只有渐变扫字，没有专门的 thinking 组件，项目已声明 2026-11 底起弃用。· **改了**：不沿用今天思考行的扫字，换成只动 transform / opacity 的三柱。三柱几何取自我们自己的 `NomiMarkShapes`。
4. web.dev animations guide（教程，https://web.dev/articles/animations-guide）· 只动 transform / opacity，就走合成层。· **确认了** ★7 的判据。
5. WCAG 2.2 SC 2.5.7（官方规则）· 用拖动做的事必须也能单指针、不拖动完成。· **改了**：球加右键菜单「放回右下角」。
6. Apple AssistiveTouch（官方文档）· 浮钮能拖到任一边并停在那里。· **确认了**「可拖 + 记位置」。它的吸边做法没采用（产品负责人要自由拖），已登记为 `prior-art-candidates.json` 的 `agent-ball-snap-to-edge`。
7. 仓内 `workspaceBottomDocks.ts`（开源代码，本仓）· 底部停靠区有唯一主人，并已有单向让位声明 `data-bottom-dock-avoids`。· **改了**：安全区不另写，球接这份名单做让位者，生成框整框也算障碍。

出口：不涉及——没有新增、扩大或挪动挡人的保护。球找不到合法点时不画，顶栏开关和 ⌘J 仍能打开。

## ★1 用户怎么用

当我让 Nomi 改镜头、它调了工具还没开口时，我想一眼看出它还在干活、干到哪一步，免得以为它已经做完、去点别处或重发一遍。

步骤：发话 → 尾行出现「正在想」→ 换成工具名 → 工具返回变成「正在看结果」（今天这里是空白）→「正在回复」→ 跑完整行消失。中途：上翻看旧话时，「回到最新」上有呼吸点；想补一句就打草稿，■ 和 ↑ 并排，可以点 ↑ 排进队列，也可以点 ■ 停下；停下后整行变成「已停止 · 继续 ›」。

不做：不在输入栏上方另放长条（已否决）；不在尾行放失败按钮（归 FailureActionsOneTable 那张表）；不在尾行说钱。

真实任务（P0-U1b 实测）：
- ① 真项目改第 3 镜并重出两张图：工具后空档 ≥2 秒的回合；
- ② 拆镜 20 镜的长回合，中途上翻再回到底；
- ③ 回合中打草稿，再停止。

指标：「工具返回到模型首字之间，尾行有状态的帧占比」= 100%。量具是新走查 `tests/ux/agent-tail-status.walk.mjs`，由 P0-U1b 建；现在未验证：缺量具。

新界面 brief：一行、无框、读一眼就够。新手看懂「它还在忙」，老手看到工具名和用时。

### ★1b 连带界面

- 顶栏头像姿态（running / needs-confirm）和「正在做…」保留，读同一份状态。
- 「回到最新」圆钮加呼吸点。
- 输入栏停止 / 发送键。
- 思考行去掉闪字与秒表，只留「思考过程」折叠。
- 助手消息的 `data-v4-stopped` 行并入尾行。
- 收起态右下球：哪一页放、宿主是哪个元素，见下文「球宿主调用方表」。
- 外壳底部停靠区名单的 8 个读者是否跳过让位者：这是生成页内的另一张表，仍交 P0-U1b 核。
- 回执、通知、任务中心不变。

### ★1c 老用户

- 不碰存量数据。
- 球的记忆位置是新增的机器级偏好（与 `agentFormStore` 同处）。老用户没有这项，就落默认角，跟今天位置相同。
- 退回上一版时多出的这个字段会被忽略。

## ★2 谁说了算

- 执行状态唯一主人是主进程每轮一份 activity：`thinking | tool | synthesizing | streaming | retrying | stopped | awaiting-user | idle`，判别联合，渲染端只读。概念名待 P0-U1a 在 `concept-owners/` 登记，例如 `agent.turn-activity`。
- 消费者有三处：尾行、顶栏头像、「回到最新」的点。
- 要删掉的渲染端推断：`useAgentPanelV4Data.ts` 补假思考行、`V4Thinking` 自带秒表、`agentPanelV4Collapse.ts` 的 `inLiveTail` 猜测。
- 球的可放区唯一主人是 `workspaceBottomDocks.ts`。球是让位者，不进别人的障碍物名单。
- 球的记忆位置归 `agentFormStore`（机器级）。显示位置是派生值，不落盘。

## ★3 源头无错与单源演进

- activity 用判别联合，渲染用 `switch` 穷举，漏一态编译不过。Ask / Spend 礼让是 activity 的一种取值，不是另一个开关，所以「卡在等你、尾行还说正在想」这种状态写不出来。
- 球的位置写成函数：显示位 = nearestLegal(记忆位, 当前障碍物)。缩窗、生成框推过来、拖完松手都走这一个函数，记忆位只在用户松手时写。
- 生成页的时间轴条在球的容器（画布格）外面，结构上就够不到。非生成页必须由工作区给一层不含底栏的宿主，没给的页面不放球。这条连带创作页和预览页，逐页结论见下文「球宿主调用方表」。
- 以前定过的、这次替换的，实现 PR 要在同一提交改旧板对应元素：
  - 12-02 顶栏头像 38 / 顶栏 h-12 → 46 / 52；
  - 12-16 方案 A（36×36 小方）→ 52 球可拖，协调原话「替代 12-16 我自批的 36×36 方案 A」；
  - 09-22「一颗钮有字发送、空着停止」→ ■ / ↑ 两颗钮。它防的问题仍然防住了，见 P0U1WindowNarrow 的 `priorDecisions`。
- 拖动不自写：实现前用 Context7 查 framer-motion（已装 ^12.39）的 drag 和点 / 拖判定阈值能不能设成 5px；能就接它，不能就只自写 5px 判定。

## 球宿主调用方表（P0-U1b 动码前）

来由：协调在 #2079 的裁决第 3 条——P0-U1b 先出调用方表（每个页面有没有不含底栏的宿主、放不放球），再动码；没给宿主的页面不放球。

本表全部读自 `origin/main` `39b79a08c` 的代码，没有开真窗截图。标「推断」的格是从代码推出来的，P0-U1b 要在真窗里核。

### 先说清四件事

1. **有哪些页面**
   - 项目库和项目内是两个视图：`src/workbench/NomiStudioApp.tsx:85` `AppView = 'library' | 'studio'`。只有项目内挂外壳 `WorkbenchShell`（同文件 `:706`）。
   - 项目内有 4 个工作区，即 `WORKSPACE_MODES`（`src/workbench/workbenchStore.ts:69`）。它们和 `AgentFormSurface`（`src/ui/app-shell/shell/agentFormStore.ts:41`）一一对应，映射写在 `src/workbench/WorkbenchShell.tsx:223-229`。
   - `ShellAgentHost` 全仓只有一个产品挂载点：`WorkbenchShell.tsx:356`。设计实验室 `src/devlab/designLab/creationColumns/CreationColumnsStage.tsx:42` 也挂了外壳，但它不是产品路由，不进表。
   - 「时间轴」不是一页，是两页里的面板：生成页底部是 compact 版（`src/workbench/generation/GenerationWorkspace.tsx:187`），预览页底部是 full 版（`src/workbench/preview/PreviewWorkspace.tsx:332`）。
   - 设置是叠在任一页上的整窗弹窗，不是 surface。
2. **球什么时候出现**
   - 只在这一页显示形态是 `collapsed` 时出现（`ShellAgentHost.tsx:366`）。
   - 生成页默认收起。创作、分镜、预览默认停靠（`agentFormStore.ts:50-55`），要人点收起，或者窗口进了窄窗档、停靠放不下时才收起（`agentFormStore.ts:147`）。窄窗档 = 窗宽 < 1060（`agentFormViewStore.ts:18-19`：`ASSISTANT_CONTENT_FLOOR` 760 + `ASSISTANT_WIDTH_MIN` 300）。所以窗宽 700–1059 时这三页默认就是收起态；1100 宽不在窄窗档，默认停靠、没有球。
3. **今天球画在哪**
   - `ShellAgentHost.tsx:242` `layer = layerTarget ?? ownLayer`。只有生成页传了 `layerTarget`（`WorkbenchShell.tsx:359`）。
   - 其余页没传，球画在外壳自己那一层（`ShellAgentHost.tsx:401`）。这一层 `absolute inset-0`，盖住整块内容区 `data-shell-content`（`WorkbenchShell.tsx:354`），球在 `right-5 bottom-5`（`ShellAgentHost.tsx:381`）。
4. **停靠区名单只在生成页存在**
   - `src/workbench/generation/workspaceBottomDocks.ts:42` 把查找范围钉在 `.workbench-generation`。别的页找不到这个祖先，就退回宿主自己（`:48`），障碍物名单是空的。
   - 所以非生成页不能靠名单避让，只能靠「宿主本身不含底栏」。这正是裁决要宿主的原因。

### 逐页表

| 页面 | surface | 入口（文件:行） | 今天：有没有球、落在哪 | 底栏 / 停靠物 | 不含底栏的宿主（候选元素） | 放不放球 | 不放时 |
|---|---|---|---|---|---|---|---|
| 项目库 | 无（`workspaceMode` 为空） | `NomiStudioApp.tsx:688` `ProjectLibraryPage` | 没有。不挂 `WorkbenchShell`，也就没有 `ShellAgentHost`；顶栏不挂 Nomi 入口（`ShellTopBar.tsx:471`，测试锁在 `ShellNomiEntry.wiring.test.tsx:875`） | — | — | **不放**：这页本来没有 Agent | 不适用。顶栏入口和 ⌘J 这页都没有：⌘J 的监听住在 `ShellAgentHost.tsx:279-296`，这页没挂。这是「没有 Agent」，不是「缺宿主」 |
| 创作页 | `creation` | `WorkbenchShell.tsx:302-303` → `src/workbench/creation/CreationWorkspace.tsx:34` | 有：在外壳层，压在编辑器正文右下角 | 没有常驻底栏。编辑器只有两行：工具条和正文滚动区（`WorkbenchEditor.tsx:353`、`:365`）。划词浮条 `SelectionGeneratePopover`（`:354`）跟着选区浮（推断，没读它的定位）；改写条 `AiRewriteBar`（`:363`）插在正文里那一段后面的空位（`AiRewriteBar.tsx:24-42`），随正文滚动。两者都不常驻。外壳级右下角也没有常驻浮层（推断：按 `fixed … bottom-` 一类写法 grep，产品路径只命中整窗弹层和新手导览） | 有：`data-creation-surface="source"` 那一格（`CreationWorkspace.tsx:34`）。今天不是工作区给的宿主，是外壳兜底层碰巧没有底栏 | **放**（协调 2026-12-20 裁定，[#2107 评论](https://github.com/aqm857886159/Nomi/pull/2107#issuecomment-7879797716)）：由创作页显式给这一格当宿主（同生成页 `agentLayerRef`） | — |
| 分镜页 · 有方案 | `storyboard` | `WorkbenchShell.tsx:307-308` → `src/workbench/creation/storyboard/StoryboardWorkspace.tsx:39` | 没有。`ShellAgentHost.tsx:366` 特判 `surface !== 'storyboard'`，由 #1773（`0b4901265`）加入，提交说明原话「prevent storyboard/timeline capsule overlap」。测试锁在 `shellCanvasChrome.structure.test.ts:71`、`ShellNomiEntry.wiring.test.tsx:861` | 底栏 `StoryboardPlanEditorFooter`（`StoryboardPlanEditor.tsx:98`，挂在 `:631`），右侧是「加一镜」和主按钮「生成剩余 N 镜」 | 有候选：底栏上方的滚动区 `data-storyboard-scroll`（`StoryboardPlanEditor.tsx:525`，自带 `pb-20`）。但每个镜头行底部都有一条生成条（`ShotComposerBar.tsx:87`），滚到中段时球会压在可见的最后一行上（推断） | **不放**（维持今天） | 顶栏头像开关与 ⌘J。两者只认 surface，不看有没有球（`ShellAgentHost.tsx:279-296`） |
| 分镜页 · 无方案空态 | `storyboard` | `StoryboardWorkspace.tsx:55-73` | 没有（同上特判） | 无底栏；正中一张空态卡，带「回到创作」按钮（`:60-61`） | 有：空态卡容器（`StoryboardWorkspace.tsx:60`） | **不放**：同一个 surface 按 surface 判，不按有没有方案分两种行为 | 同上 |
| 生成页 · 画布（参照） | `generation` | `WorkbenchShell.tsx:313` → `GenerationWorkspace.tsx:161` | 有：`data-generation-agent-layer`（画布格内），`right-4 bottom-4` | 时间轴展开（`:187`）或收起条（`:167`）都在画布格外，结构上够不到。格内障碍 = 停靠区名单 ∪ 生成框 ∪ `NodePointerReturnDock`（`:163`） | 已有：`GenerationWorkspace.tsx:161` | **放**（按板 07 的规则） | — |
| 生成页 · 列表视图 | `generation`（同一层） | `GenerationWorkspace.tsx:151-156` | 有：同一个 `data-generation-agent-layer`，盖在列表上 | 列表详情底部有一排右对齐的操作（`GenerationListDetail.tsx:225`），它不在停靠区名单里。画布藏起来时只是 `invisible`，名单只跳过宽高为 0 的元素，所以隐藏的画布工具条可能仍被量成障碍（推断） | 同画布 | **放**，但列进 P0-U1b 验收（见 ★9 第 8 条） | — |
| 预览页 | `preview` | `WorkbenchShell.tsx:317-318` → `PreviewWorkspace.tsx:263` | 有：在外壳层，落在全宽时间轴面板（`PreviewWorkspace.tsx:332`）的右下角，也就是轨道区 | 底部是全宽时间轴面板；它上沿是播放控制条 `PreviewControlBar`（`TimelinePreview.tsx:555`），贴着舞台列底边；左右是可收起的素材栏和检查器 | 只有舞台区 `workbench-preview-player__stage-area`（`TimelinePreview.tsx:345`）不含底栏。但它只留 `p-6`（24px）内边距，画面按比例居中：只有紧的那一边是 24px。球内缩 12 后离角 64px，所以只有松的那一边留白也不到约 40px 时，球才压住画面一角（推断，最坏情况）。舞台列平时最窄 480，侧栏放不下时最多让到 400（`panelLayout.ts:55`） | **不放**（协调 2026-12-20 裁定，[#2107 评论](https://github.com/aqm857886159/Nomi/pull/2107#issuecomment-7879797716)） | 顶栏固定位的头像开关（D-1122：三页同一处、一直看得见）与 ⌘J。今天收起后右下有入口，以后没有，这是可见行为变化 |
| 设置弹窗 | 不是 surface，叠在任一页上 | `NomiStudioApp.tsx:674-681`（导演台里的 `SettingsDialog` 是导演台自己的另一个组件，不在此列） | 开着时球被整窗模态盖住：`src/workbench/settings/SettingsDialog.tsx:246` 用 `DesignModal`，层级 `applicationModal` = 9000（`src/design/overlayLayers.ts:20`）；球层是 `z-[60]` | — | — | **不放**：不是一页 | 弹窗开着时，点球和 ⌘J 都不响应：两处都先查 `modalInputLayerCovers(document.body)`（`ShellAgentHost.tsx:233`、`:283`），`DesignModal` 自带登记（`src/design/overlays.tsx:101`）。关掉弹窗后回到底下那页的规则 |

补一条生成页的情况：灯箱只盖画布格（导演台是否同理，推断）。这时包着球层的那一层会变 `inert`（`GenerationWorkspace.tsx:146`），球点不了；⌘J 和顶栏照常能用，因为只盖一格的层不算整窗模态（`ShellAgentHost.tsx:282` 的注释写明了）。

### 结论

- **放球**：
  - 生成页（画布、列表视图）；
  - 创作页：P0-U1b 让创作页显式给宿主（多一个同 `agentLayerRef` 的 ref）。
- **不放球**：
  - 项目库：没有 Agent；
  - 分镜页：维持今天的特判；
  - 设置弹窗：不是一页；
  - 预览页：今天的球压在时间轴轨道上；唯一不含底栏的舞台区留白窄，最坏情况会压住画面一角（推断）。入口靠顶栏固定位（D-1122）与 ⌘J。
- 创作、预览两页由协调 2026-12-20 裁定（[#2107 评论](https://github.com/aqm857886159/Nomi/pull/2107#issuecomment-7879797716)）：创作页今天右下已有球、写稿时常叫 Agent，拿掉等于收掉在用的入口，所以放；预览页按上面的理由不放。
- **待办（不挡 P0-U1b）**：预览页进来时 Agent 面板要不要默认展开、怎么停靠，归剪辑主线 A2 的样张一起定（同一条裁决）。

### 给 P0-U1b 的实现提示（推断，未实现）

- 把「放不放球」从 `surface !== 'storyboard'` 特判，改成「工作区给没给球宿主」：球只 portal 进工作区给的宿主，外壳兜底层不再画球。没给宿主的页面在结构上就画不出球，不必再按页写特判。锁这条特判的两处测试断言在同一个 PR 里改写。
- 连带：今天 `layerTarget` 一个参数同时决定两件事：球挂在哪（`ShellAgentHost.tsx:418`），以及浮窗的坐标系（`:242`、`:423`）。给创作页传宿主时如果直接复用它，创作页浮窗的可拖范围也会跟着变成那一格。要分开，就拆成两个参数。

## ★4 全状态

6 态加礼让态见上表。另外：

- 空：没有回合时无尾行。
- 取消中：点 ■ 后到主进程确认之前，尾行保持原态，■ 显示禁用；确认后变成 stopped。
- 能力不可用（没接模型）：回合起不来，走现有面板级失败条，尾行不出现。
- 球的各态：空闲 / 新消息 / 在跑 / 等确认 9+ / 拖动中 / 键盘聚焦。见板 06。

## 5 中途表（尾行 / 球）

- 停止：尾行变 stopped，冻结用时。
- 关窗：回合按现有逻辑；下次打开时不恢复尾行，因为历史回合只显示「已停止 · 继续」。
- 断网：retrying，次数来自主进程；重试用完走失败条。
- 重启：同关窗。
- 连点 ■：主进程幂等。
- 拖球时缩窗：松手按新障碍物重算。

这些都不涉及花钱。

## 6 外部数据与失败

工具显示名来自 `residentToolDisplay`。没有显示名时用兜底文案，绝不显示原始工具 ID。

## ★7 性能（核显机验收）

1. **新增操作**：
   - 尾行状态切换；
   - 拖球（pointermove）；
   - 生成框随平移推球；
   - 缩窗重算。
2. **最坏规模**：
   - 200 节点画布；
   - 回合 60 分钟、状态切换 500 次；
   - 障碍物 8 个；
   - 生成框同时一个。
3. **预算与判据**：
   - 空闲、stopped、减弱动效、`document.hidden`、面板收起时，`document.getAnimations()` 里本组件的动画是 **0 条**（不是暂停，是不挂动画 class）；
   - 在跑时只有 **3 条** transform/opacity 动画（另加「回到最新」的点 1 条），Performance 面板 60s 录制中本组件**没有 Layout / Paint**，只有 Composite；
   - Intel 核显机（Iris Xe 或同档）跑 60s：渲染进程 CPU 增量 **≤ 1%**，对照组是关掉尾行；
   - 拖球和推球时帧间隔 p95 ≤ 33ms，交互期间没有 >50ms 的长任务；pointermove 只写 transform，矩形计算每帧一次，障碍物 ≤ 8 个；
   - 状态切换到可见 ≤ 100ms。
4. **场景 id（P0-U1b 登记到 `tests/perf/scenarios/`）**：
   - `agent-tail-status-idle-zero-anim`；
   - `agent-tail-status-running-composite-only`；
   - `agent-ball-drag-200-nodes`。

**未验证**：没有核显机实测，也还没有场景基线。样张阶段做不了，排进 P0-U1b 的验收；协调要求「样张阶段附一次核显机实测」，这条现在做不到，需要协调安排一台核显机，或者同意改到 P0-U1b 做。

## 8 真实条件

| 条件 | 情况 |
|---|---|
| 英文界面 | 已画（样张） |
| 最小窗口 700×720 | 已画（样张） |
| 暗色 | 已画（样张） |
| Windows | unverified |
| 真规模 | unverified |
| 键盘全程 | unverified，样张写了规则 |
| 真付费 | 不涉及 |

## ★9 验收与回滚

动手前就冻结的验收清单如下，由独立线核：

1. 6 态逐态真窗截图（中 / 英 × 亮 / 暗 × 320 / 384；320 = 浮窗最窄 `FLOAT_MIN.width`，384 = 浮窗默认宽 `FLOAT_DEFAULT.width`，均见 `agentFormStore.ts`），和板 02 / 03 / 05 并排；
2. 工具返回后到首字之间，逐帧有尾行（反例：渲染端自己判「在跑」的旧代码还在 → `git grep inLiveTail`、`thinkingLabel` 补行的那段要删光）；
3. Ask / Spend 卡打开时 DOM 里没有尾行节点（反例：只是 `visibility:hidden`）；
4. 在跑 + 草稿：■ 停下、草稿留着；↑ 排队、回合不停；
5. 球：≤5px 轻点打开、>5px 拖动；Tab 加 Enter 打开；⌘J 打开；右键「放回右下角」；
6. 1100×720 与 700×720 把球拖到生成框、发送键、工具条上松手，`elementFromPoint` 命中的仍是原控件（反例：只测「球的位置变了」）；缩到 700 再拉回，记忆位不变；
7. ★7 三项量具数字。
8. 按「球宿主调用方表」逐页核，含生成页列表视图：放球的页收起后有球；不放球的页收起后 DOM 里没有 `data-shell-agent-collapsed-capsule`，顶栏头像开关与 ⌘J 仍能打开。反例：只查球看不见，节点其实还在。

回滚：revert P0-U1b 的提交即可，没有数据迁移。
