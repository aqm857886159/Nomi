# 提示词联想与框内帮写：方案调研与设计卡（2026-12-20）

> 📋 方案待拍板 · 状态由 docs-autosync 自动登记，作者请按实修改

```
改动名：提示词框「按需联想」+「框内帮写」统一内核      线/负责人：协作线（调研 + 设计卡，待协调立项）
类别：[新界面][花钱]（帮写会调已配置的文本模型）
```

> 本文只交方案与设计卡，不改业务代码。所有现状判断带 `路径:行号`；查不到、被挡住、只看到摘要的，逐条写明，不拿它定任何决定。
> 公开仓卫生：不写金额、价格；同类产品按 `docs/design/peers.json` 的登记名写，登记表外的 AI 产品只写形态（「某 AI 建站产品」等），具体网址记在协作笔记里，不进仓。

## 0. 一句话结论

**不做「一打字就弹」的联想，做「一套浮层内核、两个触发键、一个帮写会话」**：

1. 输入框里 `@` 引参考（已有）和 `/` 插短语或调工具（新增）共用一个浮层内核，键盘规则统一。联想只读本地数据，不调模型，所以零延迟、不花钱。
2. 「帮写 / 扩写 / 润色 / 翻译」都走文稿区已有的改写会话（`creation.ai-rewrite-session`），把它从文稿区提升成提示词编辑器的公共能力。结果先以「删线 + 新增高亮」叠在原文上，✓ 接受是一笔编辑器事务（Cmd+Z 一步回到原文），✕ 或 Esc 丢弃。只有用户点一下才调一次模型。
3. 同一次改动删掉画布节点上自写的那套优化弹层和词级比较算法，把 @ 浮层的手写定位换成编辑器库新版自带的定位。

代价：要升级一族编辑器依赖（锁在 3.23.5，上游已到 3.35.3）；Agent 输入框的 Enter 防误发要改成认「任一浮层开着」；需要先出拍板图（P5 ⑤）再开工。

---

## 1. 背后要的结果（先读目的，不照抄做法）

用户原话是「输入框打字时下方浮现推荐提示词（自动补全）」和「提示词框内一键 Agent 帮写，减少用户输入」。拆开看，要解决的是两件事：

| 目的 | 用户真正卡在哪 | 原话里的具体做法要不要照做 |
|---|---|---|
| A. 少打字、少记术语 | 运镜、景别、光线、风格这些词记不全，角色名和参考图要一个个找 | **改**：「一打字就在下方弹」在提示词这种长句中文输入里是坏形态（理由见 §4 方案 B）。改成按 `/` 唤起，同一份本地词表 |
| B. 不会写或懒得写 | 只有一句想法，写不出模型爱吃的完整描述 | **留**：一键帮写。但要「先看改了什么再接受」，不能悄悄替换，也不能在打字时自动调模型 |

最底层的目标：**让创作者用更少的输入得到能直接生成的提示词，同时不丢控制权、不意外花钱**（`Design.md`「Keep creator control explicit; AI suggestions should not hide final user decisions」）。

---

## 2. 现状盘点（全部家）

### 2.1 提示词编辑器：已经是一个家

- 唯一编辑器 `src/workbench/assets/PromptEditor.tsx:92`，三个宿主（`node scripts/door-map.mjs PromptEditor`：3 扇读门）：
  - 画布生成框 `src/workbench/generationCanvas/nodes/NodeGenerationComposer.tsx:451`
  - 分镜镜头行 `src/workbench/creation/storyboard/shotRow/PromptSkeletonSegments.tsx:52`
  - Agent 输入框 `src/workbench/ai/v4/AgentPanelV4Composer.tsx:264`
- 值归各自 owner，编辑器只绑 owner：`src/workbench/common/useNomiRichTextEditor.ts:160-178`。

### 2.2 浮层：今天有三套，不是一套

| # | 是什么 | 在哪 | 问题 |
|---|---|---|---|
| ① | `@` 引参考（编辑器库的 Suggestion 插件） | `src/workbench/assets/AssetMentionSuggestion.ts:35-104`；列表 `AssetMentionSuggestionList.tsx:56-64`（↑↓ Enter）；Esc 在 `AssetMentionSuggestion.ts:89` | 手写定位 `AssetMentionSuggestion.ts:16-27`，手写 `zIndex = '60'`（`:79`），已登记为层级欠账 `scripts/overlay-z-baseline.json:14-17`：在顶栏带里弹不出来 |
| ② | Agent 的 `/` 技能 + 提示词菜单 | `src/workbench/ai/resident/agentSlashMenu.ts:16-19`（用正则看整段草稿 `^\/…$`，只认行首）；接线 `src/workbench/ai/ProjectAgentResidentShell.tsx:249`、`:644-646`；弹层挂在 `AgentPanelV4Composer.tsx:247`（`z-30`） | 和 ① 是两套键盘处理；只能在草稿开头打 `/` |
| ③ | 画布「效果 / 提示词库」弹层 | `src/workbench/generationCanvas/nodes/NodeEffectChips.tsx:19-40`（`AnchoredPopover` + `LibraryPicker`） | 是按钮点开的选择器，不是输入中唤起，可以保留 |

另有一处会因为加第二个触发键而出错：Agent 输入框的 Enter 防误发只认库默认的那一个插件键：`AgentPanelV4Composer.tsx:271`（`SuggestionPluginKey.getState(...)?.active`）。加第二个 Suggestion 插件（库要求不同插件键）后，第二个浮层开着时按 Enter 会直接把消息发出去。

自动关联（出图后在名字后面补 `@` 并绑参考）有唯一 owner：`electron/shared/storyboard/promptMentions.ts:200` 的 `insertAutoMentions`（概念 `reference.auto-mention`）。它是生成后触发、不弹浮层，本方案不动它，只让 `/` 的候选不要和它抢同一个名字（§5 ★2）。

### 2.3 帮写：今天有三条实现，一个会话内核

| # | 是什么 | 在哪 | 写回方式 | 撤销 |
|---|---|---|---|---|
| a | 画布「AI 优化」弹层 | `src/workbench/generationCanvas/nodes/NodePromptOptimizer.tsx:42-213` | 弹层里比较，点「应用」走 store：`updateNode(node.id, { prompt: result })`（`:104-110`），编辑器再收外部写入 `setContent`（`useNomiRichTextEditor.ts:170`） | **未验证**：推断会作为整篇替换进编辑器撤销栈，但不是一笔有边界的事务；没找到对应测试 |
| b | 画布「翻译」 | `NodePromptTranslator.tsx:29-122` | 原地一笔编辑器事务（`:97`），等结果期间原文被改就不替换（`:91-96`）；`@` 引用先换占位再还原（`promptTranslate.ts:46`、`:64`） | 一步 Cmd+Z（文件头注释 `:3-4`） |
| c | 文稿区「选中 → AI 改写」 | 会话状态是编辑器插件 `src/workbench/creation/aiRewrite/rewriteSession.ts:48`；接受 `:153-189`；条 `AiRewriteBar.tsx:134-149`（Enter 接受 / Esc 丢弃） | 结果画成装饰叠在原文上，接受 = 一笔事务 + `closeHistory` 隔开（`:183-189`） | 有撤销测试 `aiRewrite.test.ts:187-202`、`:680-695` |

三条都走同一条文本管线 `runWorkbenchTextTaskStream`（`door-map`：5 扇门，含新手引导一处），用同一个文本大脑 `getTextBrain({ strict: true })`。重复的地方：

- 画布旧弹层曾自写 LCS。S2 已统一用 `creation/aiRewrite/rewriteDiff.ts`（现成文本比较库 + 系统分词）。
- 会话两份：a 用 React state 管「想法 → 运行 → 结果 → 应用」，c 用编辑器插件管同样的状态机。

**c 不能原样搬到提示词框**（读代码得出，未跑）：接受时按纯文字重建段落（`rewriteSession.ts:162-172`），读区间也只收文字节点（`:78-100`）。区间里如果有 `@` 参考胶囊，接受后胶囊会丢。所以要「提取并补上引用保护」，引用保护复用 b 已有的 `protectMentions` / `restoreMentions`。

### 2.4 联想数据：现成能用的与没有的

| 来源 | 现状 | 用法 |
|---|---|---|
| 当前参考 / 画布节点 / 素材库 | 已是 `@` 的候选（`nodes/mentionCandidates.ts`，概念 `canvas.mention-insert-plan`） | 不动 |
| 我的提示词 + 公共 / 内置提示词 | `useUserPrompts`（`src/workbench/promptLibrary/useUserPrompts.ts:46`）、`usePromptLibrary`；内置包 25 条表情预设 + 90 条种子（`electron/promptLibrary/builtinExpressionPack.json`、`promptLibrarySeed.json`），都是整段提示词，不是短语 | `/` 菜单里的「整段插入」组（Agent 的 `/` 今天已经在列它们） |
| 运镜、景别、光线、风格**短语表** | **没有**。B 簇「运镜」是导演台能力（`nodes/director/`），不是词表 | 新数据，要 owner；放到 S3 |
| 「历史高频词」 | **没有**持久化的来源 | 不新建存储：从当前项目已有提示词（节点 + 镜头）当场算，不落盘、不碰 ★1c（S3） |

### 2.5 花钱边界：今天的事实

- 文本流式调用的主进程入口 `electron/ai/textStreamIpc.ts:61` 没有令牌和确认环节；`electron/textTaskRunner.ts` 里也没有。花钱确认的判据 `spendConfirmationRequirement`（`src/workbench/generationCanvas/spend/spendConfirm.ts:236-241`）只认「Agent 发起或一下跑 ≥2 个」，管的是生成节点；`spendConfirmGrant` 是主进程「问人 + 铸令牌」的唯一链（`electron/spendConfirmGrant.ts:1-20`），今天不经过文本任务。
- 所以今天的翻译 / 优化 / 改写已经是「用户点一下 = 调一次文本模型、不弹确认」。本方案**不新增花钱入口的种类**，只守两条：①敲键、失焦、定时器永远不调模型；②一次点击只发一次调用（重试是另一次点击）。

### 2.6 依赖边界

- Agent 面板不许 import 节点编辑器那一组模块（`.dependency-cruiser.mjs:19-28` 的 `NODE_EDITOR_MODULES`，含 `NodePromptOptimizer` / `NodePromptTranslator` / `NodePromptToolCluster`）。公共内核必须放在名单之外：和 `PromptEditor` 同处的 `src/workbench/assets/`（Agent 输入框今天已经合法地 import 它）。
- 概念 `creation.ai-rewrite-session` 今天只允许一个消费者（`AiRewriteBar.tsx`）。提升后要同提交改登记（owner 路径 + 消费者）。

---

## 3. ★0 先查别人（一手出处优先）

第一条按 `docs/design/peers.json` 只认登记同类；代码编辑器在 `notPeers`，规范与组件库属中立来源，只作佐证。

| # | 出处 | 它怎么做 | 对我们哪个决定的影响 |
|---|---|---|---|
| 1 | **TapNow**（登记同类）· 帮助文档「生成和编辑图片 → 使用 Prompt 输入框的快捷指令」 https://docs.tapnow.ai/zh/docs/canvas/generate-and-edit-images （2026-12-20 读全文） | 图片节点的提示词框支持 `/`：输入 `/` 打开指令菜单；↑↓ 切换，**Enter 或 Tab 选择**，Esc 关闭，也可鼠标点；条件不满足（没连参考图）的指令显示为不可用；选中「多机位九宫格」后**直接开始生成并消耗积分** | **确认了**「在提示词框里用 `/` 唤起」和键位（↑↓ / Enter / Esc，不可用项照列但置灰）。**改了**选中后的动作：Nomi 的 `/` 只插字或打开工具，绝不直接生成扣费（`design-card.md`「一键 / 快捷类新动作默认只做准备，不自动扣费」）。它为什么是这里最好的一家：同是「画布节点 + 提示词框」形态，而且帮助文档把键位、不可用态、花不花钱都写明了 |
| 2 | **TapNow**（登记同类）· 更新日志 https://docs.tapnow.ai/zh/docs/changelog | Agent 输入框打 `@` 可加画布节点、素材库资产、主体、文件夹，「发送前仍可检查并移除不需要的引用」 | **确认了** Agent 输入框和节点提示词框共用一套 `@`（Nomi 已是同一个 `PromptEditor`），引用以可删的胶囊呈现 |
| 3 | **Runway**（登记同类）· 帮助中心「Enhancing your Prompts」 https://help.runwayml.com/hc/en-us/articles/50012632982163-Enhancing-your-Prompts （2026-12-20 在内置浏览器读全文；自动抓取被 403 挡） | 输入框右下角一颗 ✦，点了把文字改写得更详细（镜头角度、光线、质感、运动、情绪），**改写后的文字留在框里**，用户「review、adjust、generate」；建议拿它学写法。撤销、是否计费：公开文档未写 | **确认了**帮写是「显式点一下 + 结果放回框里可改」，不是生成时悄悄改。**改了**呈现：它直接替换，Nomi 先叠「删线 + 新增」再由用户 ✓（理由：§1.0 改动要看得见、Amershi 准则「支持高效纠错」；它的文档没有写怎么回到原文） |
| 4 | **Luma Dream Machine**（登记同类）· 学习中心「Ray 3.2 Prompting, Outputs & Controls」（自动抓取与内置浏览器均 404；只读到搜索摘要） | 摘要：提示词有 Enhance 开关，**默认开**，生成前会改写提示词；精心写好的提示词建议关掉 | **只看到摘要，不据此定决定**。作为反向参考记一条：默认开、在生成时改写的做法，用户看不到最终发出去的是什么；Nomi 不做「生成时隐式改写」 |
| 5 | **Google Flow**（登记同类）· 帮助「Create videos」 https://support.google.com/flow/answer/16894016 、「Use the Google Flow Agent」 https://support.google.com/labs/answer/17093911 | 提示词框里打 `@` + 名字引角色 / 素材 / 声音；拖入素材或点 Add 也能加；另有 Agent 模式在对话里「refine prompts」。官方帮助里**没找到**「扩写按钮」的说明（只有第三方报道提到 Prompt Expander 和预设，未采信） | **确认了**「`@` 引用 + 对话里让 Agent 改」两条路并存，Nomi 也是：框内帮写管「这一条提示词」，整批或跨镜头的改写交给 Agent 说一句（§1.0 两条路） |
| 6 | **LibTV**（登记同类）· 用户自制油猴脚本「LibTV Canvas Boost」（greasyfork 第 586841 号，2026-07-13 建，2026-11-21 更新，18 次安装） | 用户自己给画布加了：AI 提示词增强（自填接口地址、Key、模型）、提示词模板、4 级标签库（30+ 预设）、按 P 打开提示词面板、每个输入框右下角一个标签入口 | **确认了**需求真实存在，而且用户要的正是「插短语」和「帮写」两件事。也说明自填 Key 的做法有人在用但门槛高（安装量很小），Nomi 复用已配置的文本模型，不另要 Key |
| 7 | **即梦**（登记同类）· 国际版「AI prompt helper」落地页 https://dreamina.capcut.com/zh-tw/create/ai-prompt-helper | 帮写放在独立的 AI Agent 对话里：说一句粗略想法，Agent 重组输入并出多张候选图；页上列「可复制的提示词示例」。是否先给用户看改写后的提示词：页上没写 | **确认了**不把「对话式帮写」塞进提示词框：多轮的、要出图对比的，属于 Agent；框内只做单条提示词的一次改写 |
| 8 | W3C WAI-ARIA APG「Combobox Pattern」 https://www.w3.org/WAI/ARIA/apg/patterns/combobox/ 及其「list autocomplete」示例（中立规范） | DOM 焦点始终留在输入框，用 `aria-activedescendant` 指当前项；Down 进列表、Enter 接受、Esc 关闭；「手动选择」模式下第一项不自动选中，Tab 或点出去时保留用户打的字；文本编辑键归浏览器，脚本不许拦 | **确认了**：焦点不离开编辑器（不抢键盘焦点）、Enter 接受、Esc 关闭。**改了**：Nomi 的提示词框**不让 Tab 接受**（与 TapNow 不同）：提示词框在表单流里，Tab 要留给焦点移动；规范也没要求 Tab 接受 |
| 9 | 某开源代码编辑器的内联建议文档 https://code.visualstudio.com/docs/editing/ai-powered-suggestions 、编辑器内对话 https://code.visualstudio.com/docs/chat/inline-chat （`peers.json` notPeers：只作交互佐证） | 灰字建议「边打边出」，Tab 接受、Esc 关、可逐词接受；按流量计费的网络下**不自动发**建议请求，只能手动触发；可「暂停 5 分钟」。选中一段 + 说一句，结果以行内比较显示，「Keep / Undo」接受或回退 | **确认了**帮写的呈现：选区 + 一句话 + 行内比较 + 保留 / 撤回（与文稿区改写会话同形）。**确认了**「边打边调模型」需要计费保护和暂停开关，这些对创作者是额外负担，所以 Nomi 不做模型灰字补全（§4 方案 A） |
| 10 | 编辑器库官方文档「Suggestion utility」 https://github.com/ueberdosis/tiptap-docs/blob/main/content/docs/editor/api/utilities/suggestion.mdx | 一个编辑器里可挂多个 Suggestion，各给一个插件键；新版本提供 `props.mount` 由库负责挂载与定位（内部用 Floating UI 的 `autoUpdate`），另有 `debounce`、`minQueryLength`、`shouldResetDismissed` | **改了**：@ 浮层的手写定位和 `zIndex 60` 可以删掉，交给库的 `mount`。核对方式：对比本机 3.23.5 与 3.28.0 / 3.32.0 / 3.35.3 的发行包 `dist/index.js`（3.23.5 里没有 `mount`、`debounce`、`minQueryLength`，3.28.0 起有）；这是发行包比较，**没读逐版更新日志** |
| 11 | 某 AI 建站产品帮助中心「chat tools」「prompting effectively」两页（一手；网址含产品名，记在协作笔记来源索引 S11） | 「Enhance prompt」藏在输入框左下角 `+` 菜单里，先问几个引导问题再出推荐提示词，「可编辑」；`@` 打文件名过滤插入；构建后在输入框上方给几颗「后续提示」按钮，点了填进框里可改再发 | **确认了**「推荐」以**点了才进框、进框后可改**的形态出现，不自动发送。引导问题做法记入候选（§9），不进 MVP |
| 12 | 图像生成社区产品、通用对话产品 | 图像社区产品：官方「Creating on Web」和参数表摘要里**没找到**输入中联想（只看了搜索摘要，未逐页读）。通用对话产品：**没查到一手资料** | 不据此定任何决定 |

**出口**：`出口：VS Code 编辑器内对话 https://code.visualstudio.com/docs/chat/inline-chat · 结果以行内比较呈现，用户用 Keep 接受、Undo 回退，随时可再说一句重来 · 确认了我们的出口：帮写结果在原文改动后不能接受（rewriteSession.ts:157 原文不一致就不给事务），此时结果条保留并提示「原文改过了」，给「重来」一步可走；Esc / ✕ 随时丢弃；接受后 Cmd+Z 一步回到原文。`

**框架核对（`src/` 属登记的核心依赖区）**：(a) 已装 `@tiptap/suggestion` 3.23.5，npm 最新 3.35.3（`npm view`，2026-12-20）；`@tiptap/*` 一族都锁在 3.23.5 附近（`package.json:345-353`），升级要整族一起。(b) 官方文档见第 10 条；同类做法见第 1、2、5 条。(c) 升级后可删：`AssetMentionSuggestion.ts:13-27` 的手写定位、`:77-80` 的手写挂载与层级，以及 `overlay-z-baseline.json` 里那一条欠账。

逐层对照（R5.4，编辑器库的 Suggestion 与编辑器历史）：

| 它提供 | 我们用了 | 我们另写了 | 我们拆散了 |
|---|---|---|---|
| 触发字符、查询、`items`、`command`、`render` 生命周期 | `@` 全部用它（`AssetMentionSuggestion.ts:45-99`） | Agent 的 `/` 没用它，自写整段正则 + 独立弹层（`agentSlashMenu.ts:16-19`）——**S3 收回** | 无 |
| 多实例各自插件键 | 没用（只一个实例，用默认键） | Agent 的 Enter 防误发直接读默认键（`AgentPanelV4Composer.tsx:271`）——**S1 改认内核查询** | 无 |
| `mount` 挂载 + 定位（3.28+） | 版本太旧没有 | 手写定位与层级（`AssetMentionSuggestion.ts:16-27`、`:77-80`）——**S1 删** | 无 |
| `allowedPrefixes: null` | 用了，中文不打空格也能触发（`AssetMentionSuggestion.ts:58`，理由写在 `:50-57`） | 无 | 无 |
| 编辑器历史（`closeHistory`、一笔事务一步撤销） | 文稿区改写、翻译用了 | 画布「AI 优化」绕开编辑器、走 store 整篇写回（`NodePromptOptimizer.tsx:106`）——**S2 收回** | 无 |

---

## 4. 方案对比

| | A. 模型灰字补全（边打边出） | B. 本地词「一打字就在下方弹」 | **C. 按需唤起 + 框内帮写（推荐）** |
|---|---|---|---|
| 做法 | 停顿后调文本模型，光标后出灰字，Tab 接受 | 每打一个词就在框下弹候选列表 | `@` 引参考、`/` 插短语或调工具，共用一个浮层内核；帮写是一颗按钮（和 `/帮写`），出行内比较，✓ / ✕ |
| 花钱 | 每次停顿一笔调用，用户没点也在花 | 不花 | 只在点了以后花，一次点击一次调用 |
| 延迟 | 文本模型首字通常要数百毫秒到数秒，比打字慢，灰字常常过期（推断，未量） | 本地，帧内 | `/` 本地帧内；帮写有加载态，可取消 |
| 中文输入 | 和输入法候选框打架：拼音组字时出灰字会遮挡或误接受 | 同样打架；而且中文不分词，「词」的边界难判 | 只在 `/`、`@` 后唤起；组字期间（`isComposing`）不开不关 |
| 抢键 | Tab 被占，焦点移动坏掉 | Enter / ↑↓ 被占，长句里频繁误选 | 浮层开着才占 ↑↓ Enter Esc；关着时键盘全归编辑器 |
| 同类 | 同类里没找到（第 1–7 条都没有）；代码编辑器有，但自带计费保护和暂停开关（第 9 条） | 同类里没找到 | TapNow `/`、Runway ✦、Flow `@`（第 1、3、5 条） |
| 结论 | 不做 | 不做 | **推荐** |

**推荐 C 的代价**：

- 用户要知道 `/` 能唤起。对策：空框占位提示写一句（今天 `@` 已有同类占位，`PromptEditor.tsx:104-108`），起步建议行（`NodeEffectRecommendations`）可放一颗 `/` 提示。
- 要升级编辑器依赖一族，S1 必须跑全部提示词框走查。
- 文稿区的改写会话要搬家和改登记，S2 会碰到已收敛的概念。

---

## 5. 设计卡（四类：新界面 + 花钱，九格全填）

| 格 | 结论 | 证据 |
|---|---|---|
| ★1 用户怎么用 | 当我在画布节点或镜头行写提示词，又想不起专业词、或只有一句想法时，我想不离开这个框就补全或改好它，以便直接生成。**步骤**：①在框里打 `/`，浮层出现（分组：插入短语 / 我的提示词 / 工具）；②接着打字过滤，↑↓ 选，Enter 插入，Esc 关；③选「帮写」（或点框角 ✦），可补一句要求；④结果以删线 + 新增叠在原文上，下面写「帮写中…」并可取消；⑤Enter 或 ✓ 接受（一笔事务），Esc 或 ✕ 丢弃；⑥后悔了 Cmd+Z 一步回到原文。**不做什么**：不在打字时调模型；`/` 不直接生成；帮写不碰参数和参考。**已知坑**：区间里的 `@` 胶囊会被纯文字重建吞掉（§2.3），必须引用保护；中文组字期间浮层不许开关。**真实任务**：T1 画布视频节点里「她回头」→ 帮写成带景别、运镜、光线的一条，保留 `@图1`；T2 分镜第 3 镜从空框用 `/` 插「中景 · 缓推」+ 角色名；T3 Agent 输入框里 `@` 一张参考后打 `/` 选一条我的提示词，按 Enter 不会误发消息。**指标**：主指标 = 帮写结果被接受的比例（接受 ÷ 出结果）；质量 = 接受后 5 分钟内又整段撤回的比例（越低越好）；护栏 = 浮层开着时误发消息次数应为 0、帮写后丢失的 `@` 引用数应为 0。**量具**：未验证：缺量具（S2 落地时在 `tests/ux/` 加走查，接受 / 撤回比例需新加本地事件，S2 定名） | 人工 + §6 切片验收 |
| ★1b 连带界面 | ①框角 ✦ 的悬停名与禁用原因：空框时写「先写一句想法」（现有翻译按钮同一处理 `NodePromptTranslator.tsx:116-117`）；②失败：结果条里一句人话原因（`textTaskFailureText`），原文不动；③没配文本模型：结果条写「先在设置里选一个文本模型」并给一步跳转（沿用 `generationCommon.optimizer.configureTextModel`）；④撤销：不弹撤销提示，靠编辑器 Cmd+Z；⑤Agent 回执：不涉及（框内帮写不经过 Agent 对话） | 走查截图（实现时交） |
| ★1c 老用户 | 不迁数据：提示词仍是同一个字符串，`@[asset:url]` 标记不变。用惯的入口：画布 B 簇「AI 优化」那颗按钮原位换成新的帮写（同一位置、同一图标），旧弹层里的「说一句想法」变成结果条里的输入框；「翻译」改走同一会话，行为不变（仍一步撤销）。Agent 的 `/` 菜单内容不变，只换内核，行首以外也能唤起。退回上一版：提示词数据格式没变，打得开 | 不适用存量迁移：不碰持久化格式 |
| ★2 谁说了算 | 三个概念：①**浮层内核**（新概念 `prompt.suggestion-menu`，owner 放 `src/workbench/assets/`，管触发键、键盘、定位、「任一浮层开着」查询）；②**帮写会话**（由 `creation.ai-rewrite-session` 改名提升为 `prompt.rewrite-session`，owner 迁到 `src/workbench/assets/`，`supersedes` 旧条目；消费者 = 文稿区条、提示词框结果条）；③**本地联想来源**（每组一个纯函数，同步返回）。同一事实各几处：输入中唤起的浮层 2 → 1（效果选择器是按钮点开的，保留），帮写会话 2 → 1，比较算法 2 → 1。「1」靠什么保持：别处拿不到原料——Suggestion 插件只能经内核工厂创建（插件键在内核里私有），Agent 的 Enter 防误发只认内核导出的 `isAnySuggestionOpen(state)`。到点以后谁跟：帮写请求归会话，会话关了或换了文档，结果回来就地丢弃（沿用 `rewriteSession.ts:13-15` 的会话 id 规则）。意图走显式事件，不靠「东西不见了」猜 | `door-map PromptEditor`（3 扇）、`door-map runWorkbenchTextTaskStream`（5 扇）、`door-map diffPromptWords` / `diffRewrite`（各 1 扇） |
| ★3 源头无错与单源演进 | ①**源头无错**：本地联想来源的类型是 `(query, ctx) => SuggestionItem[]`（同步、不收 signal、不返回 Promise），在类型上写不出网络调用；再加一条依赖规则：联想来源目录不许 import `taskApi` / `promptLibraryApi.getTextBrain`。模型调用只在会话控制器里，入口只有显式命令（按钮 / Enter 选中「帮写」）。接受只有一个入口（沿用 `acceptRewrite`），原文变了就不给事务。`@` 胶囊在送模型前换占位、回来还原，对不上就不接受（复用 `protectMentions` / `restoreMentions`）。②**单源演进**：旧定过的「优化结果用户确认再应用」（`NodePromptOptimizer.tsx:1-6`，creator control）今天仍服务长期价值，保留语义、换实现；「翻译不弹预览、原地替换」（`NodePromptTranslator.tsx:1-4`）保留：翻译走同一会话但跳过预览直接接受，仍是一笔事务。**同提交删**：`NodePromptOptimizer.tsx` 的 React 状态机与弹层、画布自写 LCS（含测试）、`AssetMentionSuggestion.ts` 的手写定位与层级、`agentSlashMenu.ts` 的整段正则触发、`overlay-z-baseline.json` 那一条 | `check:self-written`、`check:concept-owners`、`check:boundaries`、比较逻辑由 `creation/aiRewrite/aiRewrite.test.ts` 覆盖 |
| ★4 全状态 | **浮层**：空（打 `/` 没匹配：一行「没有匹配的短语」，保留「帮写」一项）；加载（本地来源同步，无加载态；素材库组沿用现有异步）；能力不可用（「帮写」项置灰并写「先选一个文本模型」，带一步跳转设置）。**帮写**：空框（按钮禁用 + 原因）；运行中（原文淡底 + 「帮写中…」 + 取消）；**取消中**（按下取消即撤掉淡底，结果回来丢弃，不留半截）；成功（删线 + 新增 + ✓ ✕）；结果与原文一样（「没有可改的」，不给 ✓）；失败（原因一句 + 重来，原文不动）；过期（原文被改过：「原文改过了」+ 重来，不给 ✓）；能力不可用（没配文本模型：一步跳设置）。会被撑开的地方：长提示词（按 2000 字）结果条内滚动，✓ ✕ 跟在段尾不随内容推出可视区；英文文案按最长一行排。文案不写任何花不花钱的断言 | 样张待出（拍板图清单一行） |
| 5 中途表 | 见下表 | 人工 / 随机打断走查（S2） |
| 6 外部数据与失败 | 外部来源只有已配置的文本模型（经 `runWorkbenchTextTaskStream`）。偏差：模型可能吐引号、前后缀解释、丢占位符。处理：沿用 `cleanRewriteOutput` / `cleanTranslationOutput` 清洗，占位符还原失败 = 不接受并说「引用对不上，没有替换」；空结果 = 「没有可改的」。未知失败经 `textTaskFailureText` 给人话，不说「你的 Key 有问题」 | `rewritePrompt.ts`、`promptTranslate.ts` |
| ★7 性能 | ①新增操作：打 `/` 开浮层、浮层里打字过滤、↑↓ 移动、帮写结果出来时画比较、接受。②最坏规模：我的提示词 500 条 + 内置 115 条 + 项目名词 200 个；提示词 2000 字、含 10 个 `@` 胶囊；画布 200 节点。③预算：打 `/` 到浮层可见 ≤100ms（p95 ≤150ms）；浮层内每次按键到列表更新 ≤16ms，交互期间 >50ms 的长任务 0 个；2000 字比较装饰生成 ≤50ms。④量具：未验证：缺量具。S1 把场景加进 `tests/ux/perf.e2e.mjs`（新场景 id 拟 `prompt-suggest-filter`、`prompt-rewrite-diff`），基线等场景落地再填，不先写数 | `pnpm run perf:scenarios -- --id prompt-suggest-filter`（待建） |
| 8 真实条件 | 待实现时逐项勾：Windows / 英文界面 / 最小窗口 1100×720 / Agent 浮窗 320px / 中文与日文输入法组字 / 键盘全程 / 真文本模型（免费演练 → 小批量）。本 PR 全部 `unverified` | — |
| 拍板图清单 | **待出板**（P5 ⑤）：要画三处——画布节点框（`/` 浮层 + 结果条）、镜头行、320px Agent 浮窗（`@` 与 `/` 同一浮层外观）。清单路径待定 `docs/design/boards/<日期>/PromptAssist.board.json`，`priorArt` 收第 3 节同样条目 | `pnpm run check:board-parity`（出板后） |
| ★9 验收与回滚 | **验收清单（动手前冻结）**：①浮层开着时按 Enter 不发消息（Agent 输入框，`@` 与 `/` 各测一次）；②组字中按 Enter 只上屏不选候选；③`/` 选中任何一项都不产生生成任务（查任务队列为空）；④打字 60 秒不发出任何文本任务（数 `nomi:tasks:text:stream` 调用 = 0）；⑤帮写区间含 2 个 `@` 胶囊，接受后胶囊和参考槽都在；⑥接受后 Cmd+Z 一步回到原文、再 Cmd+Y 回来；⑦等结果期间改原文一个字，结果不能接受、出「原文改过了」；⑧翻译仍一步撤销；⑨顶栏带下方打 `@` 浮层不被顶栏盖住。**反例**（必须红）：把联想来源改成 async 调模型 → 类型与依赖规则红；把「帮写」做成选中即接受 → ⑥⑦红；删掉引用保护 → ⑤红。「什么都不做」版本：①③④⑤会红（新浮层与会话不存在）；「全部拦下」版本：⑥红（接受永远不发生）。**回滚**：按切片 revert 各自提交；S1 的依赖升级单独一个提交，可单独回退。**独立验收**：四类强制，验收线编号 ≠ 实现线 | `## 独立验收`（实现 PR） |

### 中途表（格 5）

| 状态 \ 打断 | 停（Esc / ✕） | 关窗 | 断网 | 重启 | 连点 |
|---|---|---|---|---|---|
| `/` 浮层开着 | 关浮层，已打的字留着 · 不花 · 无回执 | 浮层随窗口消失，草稿按 owner 原样保存 · 不花 | 本地来源不受影响 · 不花 | 草稿在，浮层不恢复 · 不花 | 连按 Enter：第一次插入并关浮层，后面的 Enter 按编辑器默认换行 / 发送 · 不花 |
| 帮写运行中 | 取消请求，淡底撤掉，原文不动 · 已发出的那次调用照常计在供应商侧（与今天的翻译、优化相同）· 无回执 | 请求随窗口取消，原文不动 · 同左 | 失败条「网络断了」+ 重来，原文不动 · 同左 | 会话不跨重启，原文不动 · 同左 | 运行中再点 = 取消（沿用翻译按钮「再点即取消」`NodePromptTranslator.tsx:45-49`），不会并发两次 |
| 结果待接受 | 丢弃，原文不动 · 不再花 | 结果不保存，原文不动 · 不再花 | 不影响，可接受 · 不再花 | 结果丢失，原文不动 · 不再花 | 连按 ✓：第一次接受，会话已关，后面的点击无效 · 不再花 |
| 已接受 | Cmd+Z 回原文 | 已写进 owner，按 owner 保存 | 不影响 | 新提示词在；撤销栈不跨重启（镜头行另有 `storyboard.prompt-history-carry` 跨卸载） | 不涉及 |

---

## 6. 分期 MVP 切片

| 切片 | 做什么 | 删什么 | 完成判据 |
|---|---|---|---|
| **S1 浮层同核**（不花钱，先做） | 升级编辑器依赖一族到上游最新稳定版；建 `prompt.suggestion-menu` 内核（工厂 + 私有插件键 + `isAnySuggestionOpen`），`@` 迁进来，定位交给 `mount`，层级走 `z-popover`；Agent 的 Enter 防误发改认内核查询 | 手写定位与层级、`overlay-z-baseline.json` 一条 | ★9 ①②⑨；三个宿主的 `@` 走查不回退 |
| **S2 帮写同核**（花钱：只在点击时） | 改写会话提升到 `src/workbench/assets/`，补引用保护；画布 B 簇「优化」与「翻译」改走它；结果条放在提示词框下方，复用文稿区改写条的形制 | `NodePromptOptimizer` 的状态机与弹层、画布自写 LCS 及测试 | ★9 ④⑤⑥⑦⑧；T1 真文本模型跑通（免费演练 → 小批量） |
| **S3 `/` 短语**（不花钱） | `/` 第二触发键接内核；分组：工具（帮写、翻译）/ 我的提示词 / 内置提示词 / 项目里用过的词（当场算，不落盘）；Agent 的 `/` 换到同一内核（行首以外也能唤起） | `agentSlashMenu.ts` 的整段正则触发 | ★9 ③；T2、T3 |
| S4 镜头行帮写 | 分镜镜头行挂同一结果条 | — | T2 镜头行版本 |
| 后续（不在本卡） | 运镜 / 景别 / 光线短语表（新数据，要 owner 与来源）；引导问题式帮写（第 11 条） | — | 另开卡 |

---

## 7. 不做清单

- 不做打字时调模型的灰字补全，也不做「生成时悄悄改写」的默认开关（第 4、9 条）。
- `/` 不直接生成、不扣费（第 1 条的反面）。
- 帮写不改参数、不改参考、不建节点；要动参数或改一批镜头，交给 Agent 说一句（§1.0）。
- 不在聊天里放提示词的小编辑器或预览（§1.0、`check:boundaries` R-B6）。
- 不新建「历史高频词」存储；不新建第二条文本模型通道或新的任务类型。
- 不让 Tab 接受候选。

---

## 8. 待拍板（带推荐与代价）

| # | 问题 | 推荐 | 代价 / 另一选项 |
|---|---|---|---|
| 1 | 「打字即弹」改成「按 `/` 唤起」，可以吗？ | 可以（§4 方案 C）。中文长句里一打字就弹会抢 Enter、和输入法打架，同类里也没找到这样做的 | 照原话做 B：要自己判中文词边界、处理组字，误选风险高 |
| 2 | Agent 320px 浮窗里要不要放「帮写」？ | MVP 只给它同一浮层（`@` + `/`），不放帮写：给 Agent 的话本来就由 Agent 理解，帮写的价值在生成框和镜头行（§1.0「一物一家」：提示词的家在节点和镜头） | 放的话技术上可行（同一个 `PromptEditor`、内核在边界允许的目录），多一处结果条要在 320px 下排版 |
| 3 | 画布「AI 优化」按钮原位换成新帮写、旧弹层删掉 | 换（P1 加新必删旧） | 老用户少了「先写想法再点优化」的独立弹层，改成结果条里一个输入框 |
| 4 | 升级编辑器依赖一族（3.23.5 → 最新） | S1 单独一个提交升级 | 不升就得保留手写定位与层级欠账 |

---

## 9. 学到但本卡不接的做法（候选清单条目，待登记）

本 PR 按任务约束只改这一个文件，以下条目原样可贴进 `docs/engineering/prior-art-candidates.json`，请协调线决定是否登记：

```json
[
  {
    "id": "prompt-enhance-guided-questions",
    "practice": "帮写前先问 2–3 个引导问题（主体 / 镜头 / 情绪），再出推荐提示词，用户可改后再用",
    "evidence_tier": "real-product",
    "source": "某 AI 建站产品帮助中心 chat tools 页（来源索引 S11，网址含产品名未入仓）",
    "how_to_trial": "S2 落地后，在画布视频节点帮写结果条加一个『先问我几个问题』入口，对 T1 同一句想法各跑 5 次，比较接受比例与接受后撤回比例",
    "target_area": "src/workbench/assets/",
    "added_on": "2026-12-20",
    "status": "candidate"
  },
  {
    "id": "suggestion-metered-autopause",
    "practice": "自动建议请求在计费网络下停发、提供暂停 N 分钟开关",
    "evidence_tier": "official-docs",
    "source": "https://code.visualstudio.com/docs/editing/ai-powered-suggestions",
    "how_to_trial": "仅当以后重新考虑模型补全时评估；当前方案不发自动请求，不适用",
    "target_area": "src/workbench/assets/",
    "added_on": "2026-12-20",
    "status": "candidate"
  }
]
```

---

## 10. 已验证 / 未验证 / 推断 / 跳过

- **已验证（读代码 / 跑命令）**：§2 所有路径行号；`door-map` 三组输出；编辑器库 3.23.5 与 3.28.0+ 发行包比较；npm 最新版 3.35.3；`delivery:preflight` 通过。
- **已验证（读一手文档全文）**：第 1、2、3、5、6、7、8、9、10、11 条。
- **只看到摘要 / 被挡住**：第 4 条（404）；某创意套件的「Enhance prompt」帮助页（403，未列入）；第 12 条。
- **推断，未验证**：画布「AI 优化」应用后的撤销行为（§2.3 a）；方案 A 的延迟量级；改写会话的纯文字重建会吞 `@` 胶囊（读代码得出，未跑）。
- **跳过**：拍板图（待出板）；性能基线（缺量具）；真文本模型走查（本 PR 不改代码）。
