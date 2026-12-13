# 取证 F：隐私说明卡什么时候冒出来

协调问的是触发时机。源码 + 同一台机器上的对照实验一起给结论，**顺带订正上一轮「整块盖住 Agent 面板」的说法**。

## 触发条件（源码）

- 卡只在 Agent 面板的**空态**里渲染（`src/workbench/ai/v4/AgentPanelV4Empty.tsx`，挂在 `V4EmptyState` 的 action 区），对话流里有一条消息之后就不再出现。
- 是否渲染由 `resolveConsentCardMode()` 决定（`src/workbench/onboarding/onboardingState.ts`），三个前提：
  1. 主进程 `settings.decidedAt === null`（这台机器上还没答过这张卡）；
  2. `hasReachedFirstConsentMilestone()` 为真 —— 它等于「有过一次生成成功」或「首轮 Agent 对话完成」或「已有历史线程」；
  3. 没有处在「已同意旧范围」的老用户分支。
- 本机 `regionMode` 是 `cn`，所以形态是**告知**而不是询问：`data-v4-consent-mode="cn"`，标题 `Usage data is on`，按钮 `Open Settings` / `Got it`。

## 对照实验（同一台机器、同一构建）

| 时点 | 面板状态 | 卡在不在 | 截图 |
|---|---|---|---|
| 还没做过任何生成 | 面板空态（`Nomi can read the canvas…`） | **不在**（正文里搜不到 `Usage data is on`） | `f1-before-first-generation` |
| 做完第一笔生成之后，再打开面板 | 面板空态 | **在** | `f2-after-first-generation` |
| 点 `Got it` 之后 | — | 消失（`stillThere=false`），收起面板再打开也不再出现 | `f3-after-got-it` |

所以答案是：**不是启动时弹，也不是切语言/切主题触发的，是「第一件成功的事做完之后」才出现**，并且只出现在空态面板里。上一轮那条「同一次会话里只出现在英文暗色这一遍」是错觉——中文那几遍之所以没看到，是因为面板里已经有消息，空态不在了，不是语言条件。

## 位置与代价（订正上一轮）

实测：`position: static`，在空态流内，314×366，而空态区 362×558；**底部输入框没有被遮挡，仍然可以输入和发送**（`f2` 里 `Tell Nomi what to change…` 就在卡片下方）。

上一轮写「整块盖住 Agent 面板、必须点掉才能继续」——**不成立**，撤回。它确实占掉面板的主要垂直空间，把两个起手 chip 挤到顶部，但没有盖住输入框、也没有盖住别的东西。

仍然值得改的是**时机**：它出现在「刚成功做完第一件事」之后，那正是用户想接着往下做的时候，而此时面板唯一能点的两处（起手 chip）被压到顶部一小条。卡片内容本身写得好（收集什么 / 不收集什么 / 30 天本机删 / 关掉不影响功能）。

## 另外两条

- 文案键名叫 `titleCn`，但 `cn` 与 `us` 两种形态都用它（`AgentPanelV4Consent.tsx` 第 120 行）。英文用户看到的标题就是这条键的英文值 `Usage data is on`——一句陈述，不是问句，和「要不要开」这个动作不对齐。**需要确认**这是有意（告知不询问）还是漏了英文的询问标题。
- 本机 `regionMode=cn`，所以 **EU / UK / CH / KR 的 opt-in 形态走不到**（那会是 `Share usage data with Nomi?` + `Turn on` / `Keep off`），也没测到「关掉后是否影响功能」。**需要确认**。

## 一串数字

- 起实例到可驱动：10.2 s
- 点 `Got it` → 卡消失：首反馈 18 ms，落定 21 ms，DOM 变更 2 处
- 卡片 314×366，空态区 362×558（竖向占掉约 2/3）

## 相关截图

`forensic-F/f1-before-first-generation.png`、`f2-after-first-generation.png`、`f3-after-got-it.png`、`f5-consent-after-task4.png`（任务 4 出图后打开面板，同一张卡）。
