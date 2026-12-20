# P0-U1 设计卡 · 回复尾状态行 + 顶栏 46 + 可拖 52 球

状态：探索稿（exploration），待 Mac 协调当轮拍板（PR #1924，小界面由协调定）。本目录只有样张与清单草案，不改业务代码。
画布：Claude Design「Nomi P0-U1 · 回复尾状态行 + 顶栏 46 + 可拖 52 球」（私有）；源码原样在 `source/`，`preview/` 是本机 Chromium 对 `source/` 的静帧渲染。
清单：本目录 7 张 `*.board.json`（P0U1AgentTopbar / P0U1WindowNarrow / P0U1JumpToLatest / P0U1FailureYield / P0U1CornerBall / P0U1ShellSafeArea / P0U1NarrowComposer），`pnpm run check:board-parity` 通过。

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
- 收起态右下球、外壳底部停靠区名单的 8 个读者（调用方表交 P0-U1b 列）。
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
- 生成页的时间轴条在球的容器（画布格）外面，结构上就够不到。非生成页必须由工作区给一层不含底栏的宿主，没给的页面不放球。这条连带创作页和预览页，实现前要列调用方表。
- 以前定过的、这次替换的，实现 PR 要在同一提交改旧板对应元素：
  - 12-02 顶栏头像 38 / 顶栏 h-12 → 46 / 52；
  - 12-16 方案 A（36×36 小方）→ 52 球可拖，协调原话「替代 12-16 我自批的 36×36 方案 A」；
  - 09-22「一颗钮有字发送、空着停止」→ ■ / ↑ 两颗钮。它防的问题仍然防住了，见 P0U1WindowNarrow 的 `priorDecisions`。
- 拖动不自写：实现前用 Context7 查 framer-motion（已装 ^12.39）的 drag 和点 / 拖判定阈值能不能设成 5px；能就接它，不能就只自写 5px 判定。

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

回滚：revert P0-U1b 的提交即可，没有数据迁移。
