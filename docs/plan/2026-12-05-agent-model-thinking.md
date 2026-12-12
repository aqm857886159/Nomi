# 设计卡 · Agent 输入栏：推理档位并进模型钮（方案 A）+ 英文底栏模型钮截断

> 📋 方案待拍板 · 状态由 docs-autosync 自动登记，作者请按实修改

```
改动名：推理档位并进模型钮     线/负责人：claude/agent-model-thinking-merge     类别：[新界面]（新增 AgentPanelV4ModelTrigger.tsx；改交互）
```

拍板：用户 2026-12-05「A 并进模型钮 (Recommended)」（决定 D-1205-reasoning-in-model-button；同轮 D-1205-reasoning-level-names、D-1205-reasoning-default-medium）。
探索稿：Claude Design 画布第 13 版 <https://claude.ai/artifact/97RfUDANUXMvo173P8ngdH>（exploration，不是实现合同）。
推导与量具（仓外）：`Nomi-coord/tmp/design-reasoning/derivation.md` §1–§5、`measure/`。
拍板图清单：[`docs/design/boards/2026-12-05-agent-model-thinking/AgentModelThinking.board.json`](../design/boards/2026-12-05-agent-model-thinking/AgentModelThinking.board.json)（取代 12-02 `UxU1AgentTopbar` 的 `agent.composer.thinking`）。

### 功能分类
- [x] 新界面 / 改交互
- [ ] 花钱
- [ ] 长跑 / 可打断
- [ ] Agent 行为
- [ ] 大数据量 / 画布 / 长列表
- [ ] 生成效果
- [ ] 数据格式
- [x] 新增功能 / 性能

## ★0 先查别人

调研全文：`Nomi-coord/tmp/agent-arch/C-agent-products.md`（12-05 只读公开页，15 家）。

1. Claude.ai · <https://support.claude.com/en/articles/8664678-change-the-model-effort-and-thinking-settings> · 点发送键旁的模型名，菜单里选 Effort（Low / Medium / High / Extra high / Max，随模型有无），所选模型和档位显示在发送键旁 · **确认了**「档位住模型同一个入口、钮上露模型 · 档」，**确认了**档名五档的英文对应。
2. OpenAI Codex · <https://learn.chatgpt.com/codex/models> · 输入框下方一个「模型与推理」控件；CLI 启动头回显「gpt-6.1-sol medium」 · **确认了**当前档常驻露出；**改了**英文钮上短写：菜单写 Extra high，钮上写 XHigh 省宽。
3. Kimi · <https://www.kimi.com/zh-cn/help/others/model-mode-selection> · 思考强度「随模型选择一起设置」，K2.6 只有两档 · **确认了**有几档出几档；只有一档的模型不出推理行（`reasoningRow` 对 ≤1 档返回空）。
4. TapNow（登记同类）· docs.tapnow.ai/zh/docs/agent/chat-with-agent · 档位在输入框旁的模型菜单里、只对支持思考的模型出现、每档无说明只一句「越高通常越花时间」；首句后锁模型 · **确认了**删每档说明、换一句共用提示；**改了**：不照搬它的 4 档（跟模型走），不锁模型（档位一直住模型菜单）。截图拿不到（帮助页图是别的功能、应用要登录），清单 `priorArt[0].absent` 写明。
5. Krea Agent（登记同类）· <https://www.krea.ai/docs/user-guide/agent/overview> · 提示框里模型与档位一个选择器 · **确认了** AI 视频创作同类也不另起一颗推理钮。
6. 反例 · 12-02 UX-U1 板对照的 Codex / Linear / Coda / Framer / Cursor 都不在 `peers.json` 同类登记里；Claude Code 的 `/effort`、Mistral 的 Fast/Think 是模型菜单之外多一条快捷路，不是取代 · **确认了**单独钮不是同类主流。

出口：不涉及：本次没有新增、扩大或挪动会挡住人的保护——推理档位只是一个选项，不拦发送、不加锁、不等待。

## ★1 用户怎么用

当我在 Agent 面板里让它写脚本 / 拆分镜 / 改文稿时，我想一眼看到是哪个模型在答、它想多深，并在同一个地方换，以便难题想够、简单题不白等。

1. 打开项目，右侧 Agent 面板默认停靠（1100 窗，面板 340）。
2. 输入栏底排看到「GPT-6.1 Sol · 中」——模型和当前档一眼可见。
3. 点模型钮 → 模型菜单：对话 / 推理（细线）/ 图片默认 / 视频默认，四行左缘对齐。
4. 点「推理」下拉 → 顶上一句「越高想得越久，难题更稳」，下面一档一行只写档名。
5. 选「高」→ 钮上变成「GPT-6.1 Sol · 高」，下一次调模型起生效（lane：`electron/agentLane/laneHost.mts:478–481`）。
6. 换成不支持档位的模型（DeepSeek V4 Pro）→ 钮上只有模型名，菜单里没有推理行。

**不做什么**：不改档位语义（新对话从「中」起、只存亲手选的档，归 #1791 `laneThinkingStart.mts`）；不删设置里「按场景细分」；不把整个模型菜单改成 `WorkbenchMenu` 二级菜单（另一件事，进走查清单）。
**已知坑**：档数跟模型走（GPT-6 五档、有的模型七档能关）；英文档名比中文长；1060 窗面板最窄 300（行宽 274）。罕见边角记一行不写码：家族名整段让掉时（见 ★9 第 10 条），后半截相同的两个模型（如「Gemini 3.8 Flash」「Qwen 3.8 Flash」）会分不清——今天这两个都不带档、300 宽下名字全露；哪天它们带了档再在 sweep 里量。
**代价**：改档位从 2 次点击变 3 次（开模型菜单 → 开推理下拉 → 选）；频次没有数据（usage / telemetry / 轨迹都不记档位切换），推断低频。

真实任务（假 APIMart 目录 24 个对话模型，零花费）：
- T1：1100 窗默认停靠，中文，用 GPT-6.1 Sol 写脚本，把档调成「高」。
- T2：1060 窗面板最窄 300，用 GPT-6.1 Sol 拆分镜，钮上要和 Terra 分得清。（真目录里只有 Astra / Sol 声明档位；「Terra · 超高」这种带档的最窄形态只在设计实验室 `v4-composer-model-narrow(-en)` 和 `agent-panel-mechanics` 夹具里演。）
- T3：英文深色界面，默认 DeepSeek V4 Pro（不支持档位）改文稿，整排不溢出。

指标（目标 → 信号 → 指标）：
- 主指标：钮上模型名分得清——24 个对话模型里钮上露出的字互不相同的比例（340 / 300 两档，中英）。基线：旧排法 340 时四个 GPT-6 全是「GPT…」（derivation §1）；目标 100%。量具：真组件扫一遍（`ui.mjs` 逐个选模型读钮上实际露出的字）+ `tests/ux/agent-panel-mechanics.walk.mjs` 的 `readTrigger`（340 / 300）。
- 护栏：输入栏整排溢出像素 = 0、发送钮在框内（中英 × 340 / 300）。基线：旧排法英文 340 溢出 6px。量具同上。
- 质量：当前档看得见（钮上 `data-v4-model-level` 存在且整露）。量具：`agentPanelV4Blocks.test.ts`「推理档位并进模型钮」+ 走查 `readTrigger.level`。
- 新手 / 老手：新手只需认「模型 · 档」一个钮；老手改档多一步。每步「预期 → 实际」记在 PR 正文验收证据的截图索引里。

### ★1b 连带界面
- 模型菜单「图片默认 / 视频默认」两行：和设置 › AI 策略同一份（`agentPanelV4ModelRows.ts`），只改了分组细线，文案不动。
- 付费走查 `tests/ux/agent-gpt6-responses-real.paid.mjs` 选档改走模型菜单（`chooseThinkingLevel`），回执文案不变。
- 设计实验室 Agent v4 画板：输入栏格、B2C 模型弹层样本（B2C 样本档位关）。
- 悬停提示：模型钮 `title` = 完整标签 + 档名（例「GPT-6.1 Sol · APIMart · 高」）；旧推理钮的悬停原因「当前模型不支持」删除。
- Agent 回执 / 通知 / 错误卡：无（只改选择控件）。

### ★1c 老用户
档位存储与默认归 lane（#1791：只存用户亲手选的档），本 PR 不碰。升级后：之前亲手选过的档照旧在钮上显示、照旧生效；没选过的从「中」起（#1791 语义）。不碰项目 / 模型 / 设置数据；用惯的「推理」钮入口没了，档位在钮上直接可见、点模型钮就在第二行。退回上一版：lane 数据格式不变，照常打开。

## ★2 谁说了算

- 推理档位（可选档、当前档、能不能关）→ 唯一主人 lane：`electron/agentLane/laneThinkingStart.mts` / `laneHost.mts`；界面只读投影 `projection.thinking`（`LaneThinking`）。
- 写口一处：`useAgentPanelV4Actions.ts:287 setThinkingLevel` → 主进程 `laneHost.mts:480`；界面里只有 `ProjectAgentResidentShell.tsx` 把它交给 `buildV4ModelRows`（`node scripts/door-map.mjs setThinkingLevel`：写 2 扇 = 渲染端一扇 + 主进程一扇，同一条链；读 1 扇）。
- 模型菜单的行 → 唯一行主人 `agentPanelV4ModelRows.ts buildV4ModelRows`（推理行 `reasoningRow`）；模型钮 → 唯一宿主 `AgentPanelV4ModelTrigger.tsx`。
- 档名文案一处：`src/i18n/locales/agentPanelV4.ts` 的 `thinkingLevels`（菜单）/ `thinkingShort`（钮上）。
- 「1」靠什么保持：别处拿不到原料——旧的 `V4ThinkingControl` / `V4ThinkingPopover` / 弹层枚举 `'thinking'` 同提交删除，`ComposerPopover` 类型里不再有它，第二个入口写不出来。
- 不靠「东西不见了」猜意图：选档走显式 `onChange`，只认 `supportedLevels` 里的值。

## ★3 源头无错与单源演进

①源头无错：
- 推理行只能由 `reasoningRow(thinking)` 从 lane 投影的 `supportedLevels` 生成 → 菜单里不可能出现模型没有的档；≤1 档返回空 → 不可能画出点不动的灰下拉；`onChange` 只认 `supportedLevels` 里的值。
- 钮上档位只由 `visibleThinkingLevel(thinking)` 决定（≥2 档且不是「关」）→ 不可能出现「不支持却露档」。
- 推理钮、它的弹层、分隔线、`'thinking'` 弹层枚举整个删掉 → 不存在第二个改档入口。
- 几何复用现成组件：菜单行 `V4Row` + `NomiSelect`（`heading` 放共用提示），不再手写 `<aside w-[240px] p-2>`；四行左缘用 CSS subgrid 对齐，不写死列宽。

②单源演进：12-02 UX-U1 板「单独推理钮 + 不支持时灰钮加原因」（#1769）被 12-05 拍板取代：该元素在 `UxU1AgentTopbar.board.json` 改 `dropped` 并指向新板，旧实现同提交删除；D-1122-reasoning-control-a「模型弹层对话行下出一行」仍算数（本次正是这一形态）。选「换一种做法」：沿原方向修（保留单独钮只修菜单 = 方案 B）在常用宽度下模型名仍分不清、英文仍溢出（derivation §1）。

证据：`git grep -n "V4ThinkingControl\|V4ThinkingPopover\|thinkingLevelDesc\|thinkingUnsupported"` 产品代码无命中（只剩本卡与拍板清单里描述删除的文字）；单测另断言旧钮 `data-v4-control="thinking"` 不再出现；`pnpm run check:board-parity`。

## ★4 全状态

| 状态 | 钮上 | 菜单 |
|---|---|---|
| 没选模型 | 「模型」两个字，不拆不带档 | 对话行照出 |
| lane 投影还没到（加载） | 只有模型名（`thinking` 为空 → 不带档） | 没有推理行 |
| 模型不支持档位（能力不可用） | 只有模型名，不留灰钮 | 没有推理行；**下一步**：同一菜单「对话」行换一个支持推理的模型（GPT-6 Astra / 6.1 Sol） |
| 档为「关」 | 只有模型名（和不支持档位的模型同样子：两者此刻都不推理，钮上说的是此刻的事实；要区分打开菜单看推理行） | 推理行照出，值「关」 |
| 五档（GPT-6） | 「GPT-6.1 Sol · 中」 | 推理下拉 5 行 + 顶上一句提示 |
| 七档能关（最多） | 同上 | 7 行，NomiSelect ≤8 行整露不滚 |
| 最长文字 | 「Claude Sonnet 5.5 · 超高」/「… · XHigh」（整露约 169.8）；面板宽时最宽 176，默认停靠时家族名先让，让到连「两个字 + …」都放不下就整段不画：「Sonnet 5.5 · XHigh」 | — |
| 最窄面板 300 | 档位去「·」只留档名，Skill 只留图标，家族名先让（至少「两个字 + …」，否则整段不画） | — |
| 写档失败 / 取消中 / 过期 | 不适用：选档是本机一次写入，界面照 lane 投影显示（写不成就仍显示旧档，状态照实） | — |

文案走 i18n（zh / en）：新增 `thinkingHint`、`modelReasoning`；删 `thinkingButton` / `thinkingGroup` / `thinkingEffortAria` / `thinkingUnsupported` / `thinkingLevelDesc`；英文 `thinkingShort.xhigh` = XHigh。

## 5 中途表

| 状态 | 停（Agent 正在答时改档） | 关窗 | 断网 | 重启 | 连点 |
|---|---|---|---|---|---|
| 推理下拉开着 | 选了就写，下一次调模型起生效 · 不涉及花费 · 钮上即变 | 下拉随窗关，未选不写 · 无花费 · — | 不受影响（本机写） | 已选的档由 lane 记住（#1791） | 单选，最后一次为准 |
| 已选档 | 同上 | lane 已记 · 无花费 | 不受影响 | 钮上显示记住的档 | — |

## 6 外部数据与失败
- 可选档来自 pi 内置目录 `getSupportedThinkingLevels`（经 lane，#1791）；我们的偏差：无，界面原样露出。拿不到时 `thinking` 为空 → 不出档位，不编造。
- 模型标签来自模型目录；末尾「 · 供应商」只在菜单里有用，钮上去掉（`compactModelLabel`）。

## ★7 性能
- 新增 / 改动的操作：点开模型菜单（3 行 → 4 行）、点开推理下拉（≤7 档，现成 NomiSelect）；删掉推理钮和它的弹层（少一个弹层）。
- 最坏规模：对话模型 24 个 + 图片 / 视频目录；推理 7 档。
- 预算：操作到可见反馈 ≤100ms（p95 ≤150ms），长任务 0。
- 量具：仓库没有 Agent 面板模型菜单的性能场景；本次只是在既有菜单里多一行现成下拉、并删掉一个弹层，不新增登记场景，PR 正文交真组件上的点开计时（原始结果路径见 PR）。

## 8 真实条件
- 中文浅色 / 英文深色：已跑（真 Electron 构建，假 APIMart）。
- 最小窗口：1060 窗面板拖到 300 已跑。
- 真规模：24 个对话模型逐个选过。
- Windows：unverified。真付费：unverified（不跑付费；`agent-gpt6-responses-real.paid.mjs` 只跑免费演练）。键盘全程：unverified。

## ★9 验收与回滚

验收清单（动手前写全，验收线只核这份）：
1. 底排没有单独的推理钮、弹层和分隔线（DOM 无 `data-v4-control="thinking"`）。
2. 支持档位的模型：钮上「模型名 · 档」，档位普通字色（无 `text-nomi-accent`）；不支持 / 档为关：钮上只有名字。
3. 模型菜单四行：对话 / 推理 / 图片默认 / 视频默认，左缘对齐；上两行和下两行之间一条细线；不支持档位的模型没有推理行。
4. 推理下拉：一档一行只写档名，顶上一句共用提示，有几档出几档（5 档、7 档各一张）。
5. 档名：菜单里 低 / 中 / 高 / 超高 / 最高（Low / Medium / High / Extra high / Max）；英文钮上用短名 Low / Med / High / XHigh / Max（用户 12-05「改短档名」；极简档写 Min 是实现线照同一规则补的，只有七档能关的模型才有），中文钮上同全名；钮上和菜单各用各的词典键（`thinkingShort` / `thinkingLevels`），不在组件里写死。
6. 340 停靠：中英 24 个模型钮上露出的字互不相同；四个 GPT-6 互不相同；整排溢出 0、发送钮在框内。
7. 300 最窄：Sol / Terra 分得清，「·」去掉、档名留着，整排溢出 0。
8. 三处历史排版问题各一张图：整排宽过面板裁正文 / 1100 停靠发送钮压框边 / 300 时模型钮保底宽。
9. 英文深色、340 停靠、GPT-6.1 Sol、中档：钮上完整露出「GPT-6.1 Sol · Med」，不出省略号；最长名「Claude Sonnet 5.5 · XHigh」（设计实验室 `v4-composer-model-level-longest-en`）和最窄 300 各一张，整排不溢出；英文 24 个模型 340 / 300 重扫，正文写明露出完整名的个数（改前对照）。
10. 家族名不留残字（协调 12-05：钮上读成「C Sonnet 5.5 · XHigh」，一个光秃秃的 C 像另一个模型）：家族名要么整段露、要么至少「两个字 + …」，都放不下就整段不画，只留后半截（「Sonnet 5.5 · XHigh」/「Sonnet 5.5 · 超高」）。判定在 `agentPanelV4ModelLabel.showModelFamily`（纯函数，单测：刚好放不下「两个字 + …」时不画、宽一步就画）；能分到多宽用 `familyRoom` 算，家族名藏前藏后算出同一个数（单测钉住），不会来回翻。最长名中英实验室各一张；`agent-panel-mechanics` 走查用 DOM 量（不是组件里的画布尺子）核 340 / 300 两档 `familyNoStub`；中英 340 / 300 重扫没有残字、24 个仍互不相同。

反例 → 应得结果：
- 什么都不做（保留旧推理钮）→ 1、6（英文溢出 6px、GPT-6 全成「GPT…」）红。
- 全部拦下（钮上永远不带档）→ 2 红。
- 模型只有一档却画出推理行 → `agentPanelV4ModelRows.test.ts`「模型只有一档就没有这一行」红。
- 下拉回一个模型没有的档 → `reasoningRow` 不写（单测「选中只认模型真有的档」）。
- 按末尾一个词拆名字 → 300 时「DeepSeek V4.1 Flash」「DeepSeek V4 Flash」都成「DeepSee… Flash」（12-05 真组件量过，已改成家族名先让）。
- 后半截用 flex-shrink 小权重（1 : 0.001）排先后 → 300 时后半截也被挤掉零点几像素，画成「V4.1 Fla…」；`scrollWidth` 取整量不出。量具改成「排出来的宽 ≥ 不受限时的宽 − 0.01」（`agent-panel-mechanics.walk.mjs readTrigger`），旧构建上读出 `tailWhole=false`；实现改成后半截 `shrink-0 max-w-full`。

- 只拿家族名自己的宽来判（不算推开的空档）→ 一藏钮就缩、家族名宽成了 0，面板拉宽也叫不回来；`familyRoom` 单测「藏前藏后同一个数」红。
- 靠 CSS 省略号碰运气（只有 `truncate`）→ 340 英文最长名画成「C Sonnet 5.5 · XHigh」（12-05 实验室截图），第 10 条红。
- 量空档用 ref → 空档排在钮后面，钮的 layout effect 跑时 ref 还没挂上，判定根本没跑（12-05 实验室量到家族名仍 shown、宽 5.77）；改成按 `data-v4-composer-spare` 找 DOM 节点。

回滚：revert 本 PR 的合并提交（只改界面与走查，lane 数据格式不变）。
独立验收：另一条没参与实现的线对着本清单核截图与代码，报告链接写进 PR 正文 `## 独立验收`。
