# Nomi 工程纪律 — 详细规则（L2 · 触发才查）

> 正本是 [`engineering/rules.json`](engineering/rules.json)（可读视图 [`engineering/rules.md`](engineering/rules.md)，旧案例 [`engineering/rule-evidence.md`](engineering/rule-evidence.md)）。本文件只放**触发某条规则后才查的细节**，不重抄正本里已有的句子。
> 改规则只改 `rules.json`，再 `node scripts/gen-rules-view.mjs`（一次生成视图、CLAUDE.md 常驻段、AGENTS.md）；`pnpm run check:rule-aliases` 守同步、编号、失效指路、字节上限和旧案重放。

## 规则的增、理、删

适用于一切写给 agent 的规矩：CLAUDE.md、rules.json、本文件、编排手册、交付与评审、设计卡、钩子提示、技能、codex 规矩。只改路径、错字、不改意思的不用走。（用户 2026-11-02：「不能说我们就随意的去改」；2026-12-20：「一直加入规则 但不做整体的梳理和分析 简化 导致规则越累越多 agent也不知道该听谁的」）

**增：加一句之前**
1. 先管眼前：用户当场纠正，先改这一刀的验收；当天在 `docs/lessons/` 记下毛病和纠正。一次性的问题到此为止。
2. 先提炼问题和判断逻辑，不抄原话：写成一句话，句子里没有这一次的名词；换几个不同的问题读一遍，看还对不对、会不会被读成两种做法。
3. 写明它防的那次真实失败（lessons 或旧案链接）和谁来查：能用脚本、钩子、类型拦的不写字（强弱见 P2）；机器判不了的写明谁判。
4. 先并后加：先找能接的旧规则；新句子在同一改动里删掉等量旧话。各规则文件的字节上限登记在 `docs/engineering/rule-homes.json`，只许往下调。
5. 只住一处：规则正文只写在 `rules.json`；CLAUDE.md、钩子、手册、技能里只写指路（`规则 编号「题目」`，题目由脚本同步）或由正本生成，第二份 `check:rule-aliases` 当场红。正本里加粗的词是这条规则独有的，每条至少一个，挑别处没有正常用法的。有编号的进正本，流程做法进编排手册，踩坑进 `docs/lessons/`；本机记忆只放个人偏好、敏感信息和本机细节，其余留指针。
6. 放回真实案例试跑：本例和一条真实旧案拦得住，一条不该拦的真实样本不误伤；门岗既验会红，也验不误伤。
7. 由协调会话定，定完告诉用户（用户 2026-11-27：「确认就不要由我确认」）；改产品方向的先给用户看一页。用户说「以后都这样」或类似的长期要求就是一条规则：走「增」，当天进正本。

**理：每次改规则文件时，以及每周复盘**
- `check:rule-aliases` 跑规则体检：超字节上限、过了 `review_on` 没复查、指到不存在的文件或命令、新出现没登记的基线 / 白名单 / 已知红文件，都红。
- 两处说法不一致是缺陷，不写「冲突时听谁的」：当天删掉一边，留一处正本。
- `docs/plan/`、`docs/research/`、`docs/engineering/direction-checks/`、`docs/lessons/` 是历史与证据，不是规矩；规矩只从正本和它指向的地方取。

**删：让规则越用越少**
- 被取代的规则同一提交删正文，旧号进新规则的 `aliases`。
- 到了 `review_on` 的规则，写复查结论（管住几次、误伤几次、留 / 改 / 删）才能续期，不许批量改日期；一个复查期一次都没管住的删。
- 删一句规则，写明它现在由哪一处管着；`scripts/fixtures/rule-replay.json` 里的旧案和钱 / 存盘 / 密钥 / 发版的句子少一条就红，要改字在同一提交里一起换。
- 发现的问题当下处理，不冻结存量（用户 2026-12-20）。分清三样：容量上限（字节、行数：保留，只许往下调）；登记表（合法名单，不是债）；已知问题清单（是债，登记在 `docs/engineering/debt-lists.json`，清零后同一提交删清单文件和读它的那段门岗代码）。
- 每周清理时机械删除走 PR，删功能交用户；清点出来的数只减不增。

## R1 加新必删旧（= P1 · 含旧 R10、R23）

引入新组件 / 新流程替代旧的，必须同一 commit 删除被替代的旧代码。

- **老用户（设计卡 ★1c）**：已经在用的人升级那一刻，手上的东西怎么办。默认迁不动就让旧的照常用，不因为证明不了就断供。

- 不留「逃生口 / Collapse / 备选 fallback」；死代码（grep 不到外部引用）立刻物理删除；旧的有价值就把价值合并进新代码再删旧。
- **CSS**：新样式一律用 Tailwind utility 写在组件 `className` 上；不用 `@apply`；CSS 文件分工固定、只可减不可增：`src/theme/nomi-tokens.css`（设计 token）、`src/styles/index.css`（App 唯一 CSS 入口）、`src/workbench/generationCanvas/reactFlow/generationCanvasReactFlow.css`（React Flow 画布覆盖）、`tailwind.config.ts` 的 `workbenchBasePlugin` addBase（全局 reset / keyframes / 第三方 DOM 覆盖的唯一真相源）。
- **生成画布单内核（旧 R23）**：生产生成画布只许 `@xyflow/react` 一个内核，`GenerationCanvas` 是稳定入口；禁止第二 renderer、engine flag、fallback 或并行实现。Zustand / domain / 项目快照是唯一真相源，React Flow state 只是可丢弃的渲染投影，写入必须回到现有 graph actions。迁移或升级 React Flow 时，逐项保留旧画布的节点真实尺寸、fit/focus/虚拟化几何、连接入口与端点贴边、hover/selection、resize 命中区、边样式与菜单、动画、右键/键盘/触控协议；删旧实现前证明新内核覆盖对应能力；产品要改的另走样张流程。证据：纯映射写 adapter 测试，入口唯一写结构门禁，用户能看到的进真实 Electron 旅程，用计算样式、DOM 几何和截图共同验证。

## R2 用户视角 + 极简（建议档）

同面同核，用打通交互替代免责说明；禁借极简 / 边角放过可见坏结果。0 权重嫌疑犯：节点功能描述、重复 onboarding / 分组标签、掩盖自家未打通能力的『暂不支持…』常驻免责条、长 error stack 灌卡片（缩为图标 + tooltip）、双层 border、空 80px 信息区。好产品靠图标 / 形态 / 位置说话；问「删了它用户还懂吗」。**词汇用模型真名**，不自创意图词。

## R5 找对标与接现成（= P0、P5② 的执行 · 含旧 R6 / R29 / R31）

**查完默认是接入**，自写才是要登记的例外。`docs/engineering/self-written.json` 的 `domainRoots` 点名的文件和概念词干（通配前至少 3 个字符，禁整目录豁免）不用登记，其余新增自写都必须登记（查过哪些现成方案带出处、为什么不接入只认领域约束、何时重新评估）。

| 触发面 | 做什么 | 执行点 |
|---|---|---|
| 用第三方库 / 框架 / 模型的 API（R5.1） | Context7（或官方站）实查，照官方语义写 | `model-doc-check.sh` hook |
| 做方案（R5.2） | 照规则 P5「动手前想清楚怎么做到最好」的五步，结果写进设计卡 ★0 | `check:pr-judgement`「先查别人」（新增或改动自写登记） |
| 要写一段通用能力（旧 R20） | build-vs-buy 三问：通用吗？别人怎么做（实查，不凭记忆）？在不在护城河上（在就自研到底，不在就用标准实现或行为对齐标准）？ | `check:self-written` |
| 接框架 / SDK / 运行时（R5.4） | 规则 R5.4「接框架 / SDK」，细则见下 | `check:framework-boundary`、`check:framework-surface` |
| 外部也读写的格式 / 协议 / 契约（旧 R31，建议） | 先找规范或事实标准，写「规范链接 / 我们的偏差 / 偏差理由」；扩展只放标准留的扩展点，不另起平行文件；**偏好不是理由** | 无，收货抽查 |

判据速查：护城河（账本/预算/收据/幂等/锚/Proposal/能力核权限）自研到底；标准协议（MCP JSON-RPC、Electron IPC、schema、生命周期）对齐标准；通用交互先分瞬时与领域状态；成熟库（R3F/Tiptap/Leafer/TanStack Virtual）修用法不迁移。

### R5.1 接入模型：官方能力默认全接（绑定；三方库文档仍走同一条）

能力列全、默认全露、交矩阵照正本 R5.1。以下为执行细节。

- 碰第三方库：`resolve-library-id` → `query-docs`，照官方推荐实现，官方没有才自定义并注释理由。Context7 没加载就退回官方站。
- **只吃近期**：搜资料 / 开源项目必须看发布 / 更新时间，默认近 6–12 个月，每条结论标来源日期，写「最新 / SOTA」前先确认它现在还是。
- **实查对象是「现役」不是「本机」**：本机已装版本的 `-h` / 行为不算实查（栽过：拿旧版 CLI 断言「不支持某模型」，官方新版早已支持）。
- **列能力**还包括鉴权、全部变体，参数写到名字 / 类型 / 枚举 / 默认 / 上下限。文档明确拒绝或只能省略的字段标「文档不支持」，不要造控件。
- **三段标准作业管的是验证，不是范围**：① 文档给依据（出处 URL + 日期落库；报错信息只是线索）；② 零额度给覆盖，覆盖本次声称交付的每一项能力，不是兄弟型号已经有的那一层；没交付的能力不能靠「测试里没有这条」算做完；③ 付费给封印（每条已交付的模型一发最小真实生成，带参考输入的模式优先，产物亲眼双验：提示词特征 + 参考特征；余额不足或没排上封印写 unverified，不把能力从范围里拿掉）。验收类测试默认走回环假供应商，需要真实生成时显式声明额度（每模型 1 次、最低档、事后如实报花了多少）。
- **封印怎么跑**：真机驱动 + 主进程埋点（vendor HTTP 在 Electron 主进程发，Playwright 渲染层抓不到）→ 分层暴露问题 → 逐个挖根因 → 补可观测 + 锁回归断言。缺 archetype 的模型先补 archetype 再配 mapping，别手配。
- 选型 / 引入新框架时，实查当前现役框架与技术栈，不凭记忆判断新旧或是否被取代，再给用户对比表。

### R5.4 接框架：三份交付物

**触发**：引入 / 接入 / 升级任何框架 SDK 运行时，**或用它一个此前没用过的层**。动手前在 `docs/research/` 或 `docs/plan/` 出三份交付物，每格带 `file:line` 或文档 URL：

1. **四列表**（模板 [`framework-research-must-become-gates.md`](lessons/framework-research-must-become-gates.md)）。派工 brief 必须附这张表。结论翻译成 `docs/engineering/framework-boundaries.json` 的规则，跑 `pnpm run check:framework-boundary`；存量按债登记（绑收敛方案和到期日，到期不清零就红）。
2. **参考实现逐层对照**（`docs/research/<日期>-<框架>-reference-implementation-conformance.md`，模板 `docs/research/TEMPLATE-reference-conformance.md`）：框架自带的参考实现按九层（工具 / 转录渲染 / 会话 / 上下文 / 模型与花费 / 控制流 / 扩展 API / 观测与测试 / 安全）逐层摆在我们旁边，每层判「一致 / 有意不同（理由须是领域约束）/ 没想到」；全是「一致」说明抄了，全是「有意不同」说明没看。「没想到」清单是实施阶段的前置门。
3. **framework-surface 逐字段裁决**：框架公开的每个字段都有一条裁决：`derived` / `constant`（值 + 领域约束理由）/ `unused` / `upstream-default` / `debt`（到期日 + owner）。字段由机器从 `.d.ts` 抽，`check:framework-surface` 校验；抽到 0 个字段也红。门岗和抽取器框架无关。

教训（接 pi SDK 只接了最底层 loop、逐工具可选字段被一刀切硬写）见 [`lessons/framework-and-external-contract-lessons.md`](lessons/framework-and-external-contract-lessons.md)。

## R8 先出可视样张

**触发**：任何用户会看到的东西。设计卡见 [`engineering/design-card.md`](engineering/design-card.md)；怎么画、怎么算过照 `docs/engineering/design-pipeline.md`，另外：

0. **先看这个 UI 真实当前长什么样**（改 / 扩现有界面必做）：读完整渲染外壳组件，或看 `docs/design/app-screenshots-*` 真实截图。样张 = 真实布局 + 你的改动，不准从零散片段在脑子里拼整体。
1. 先读 `docs/design/nomi-design-system.md` 与 `src/design/` 现有组件；token-only（禁非 token 的 px / hex / 圆角）；Nomi 品牌用真品牌（`NomiWordmark` / `NomiLogoMark`）。
2. 谁批照 `rules.json` 的 P5⑤ 与 AUTO；设计实验室屏是生产组件 + 真实宿主数据照稿搭出来核对的，不是样张本身。新组件还没有时，先在生产目录写组件本体，实验室只给数据，不在 devlab 另画 JSX。
3. 拍板后才实现；拍板后的生产代码就是那张实验室屏，不再另起一套复刻实现。
4. 实现后做**整张对账表**：样张每个区域各占一行，状态只能是「一致」「差异 + 原因」或「推迟到某阶段」，不许只挑几条；实验室屏的 `data-mockup-region` 每个都必须有对应行。截图并排比，每处差异当场补齐或说明暂缓原因。样张是验收合同，不是参考图。
5. 任何新功能 / 新对象，讲它在用户旅程哪一步出现、在界面哪几处露出、怎么被用到时，出一张可视路径图，别让用户靠文字拼。
6. 设计落地 = 规范驱动 + computed style 核对：改完跑 `tests/ux/design-fidelity.e2e.mjs`；加自定义 Tailwind token 同步进 `cn()` 的 `extendTailwindMerge`。新验收合同必须登记 `labScreen`（屏、状态、宿主、生产组件、`data-mockup-region` 对账表），并跑 `pnpm run check:mockup-contracts`。

## R9 模块化 + 防巨壳（含旧 R12）

先定分层：这块逻辑该放哪一层（UI / 状态 / 领域 / runtime / 持久化）、新东西和现有内核的边界、会不会引入第二份真相源（→ R1）。行数线照正本 R9，门岗 `pnpm run check:filesize`（非测试 `.ts` / `.tsx`）。

## R11 交付与状态（含旧 R19）

**推送**：任务书写了就推任务分支、开 PR。`pnpm run delivery:preflight` 做一次有超时的非交互 fetch，拒绝受保护分支、脏工作树和未含最新远端基线的分支。连续小修先本地收敛，定向验证通过后只推一次。一个逻辑改动一个 commit，message 写做了什么 + 为什么 + 验证结果。例外先问：改动未验证、破坏性操作（删历史 / force push / 发版 tag）、用户说先别提交、混入多个不相关改动。

**四档状态词各要给什么**：

1. **已实现、未推送**：只在本地。必须给工作树、分支、提交。
2. **已推送、待合入**：远端侧分支有提交，目标分支没有。必须给分支 / PR。
3. **已合入、待验证**：目标分支包含提交，但目标分支门禁或真实用户任务未通过。只能称「已合入」。
4. **已解决**：修复在用户指定的远端目标分支，且该分支上必需门禁与真实用户任务都通过。

**机械证据**：报「已解决」前在干净工作树跑 `pnpm run delivery:verify-merged -- --expected-sha <sha>`，要求在远端 main 第一父链上并记录目标及验证提交的 commit / tree 身份；失败即降级。禁止伪造远端身份；未推送提交不算现状；删分支前逐提交审计；完成报告列目标分支、远端 commit 与验证结果；需先验收的仅报「待验收修复」。

## R13 完成标准（= P3 · 含旧 R16 / R30 / R32）

P3「全绿不等于完成」的量化门，按触发做：

| 触发 | 必做 |
|---|---|
| 用户可见改动 / 把任何可看的东西交给用户 | 和获批样张逐项对账 + 眼见链四问 + 位置断言 + zh/en 双语真截图 + 真人乱输路径（R13.1） |
| 功能交付（尤其用户可见 / 体感） | 建几条「真实用户任务」端到端测试系统（设计卡 ★1 的 2–3 条），带着真实任务跑通整个使用闭环、把过程中冒出的体验/设计/UI/UX/产品感/功能问题全修掉，重跑到干净（2026-08-01 用户拍板：不留半成品） |
| 修用户报的问题 | 真实复现和确认，判据见下。假服务商走查过了不算这一条过 |
| Agent / 工具定义 / 工具契约 / 系统提示词 / 模型档案改动 | 规则 R13.1「走查与 Agent 真任务」，细则见下 |

**真实复现和确认**（用户 2026-11-02：「这是我们最核心的逻辑」「不能死板」）。每个问题自己推，不套清单：先从用户的原话、截图、日志写出用户当时怎么走的，再照着走，最后判四件事。

| 判什么 | 怎么判 |
|---|---|
| 完不完整 | 用户那条路每一步都走了吗，包括中途做的事（比如放着去忙、重启）；同一个状态还在哪些地方看得到、点得到（从用户流程和 `door-map` 推），都走了吗；没走的写为什么 |
| 准不准确 | 条件和用户那次一样真实。什么算真实看问题本身：比如生成要真模型（真钱只跑一次），升级要旧版本真数据，安装要真 Windows，发送要真发到线上；这些是例子，不是清单。和用户那次的差别逐条写（版本、系统、连接、规模），模拟了什么、会不会改变结论。缺真实资源就只模拟缺的那一处，完全做不到记 `unverified` |
| 是不是按用户的流程 | 从用户开始的地方开始，顺序和操作都一样；不直接写状态，不从中间状态开始 |
| 有没有复现成功 | 修前真看到了用户说的那个症状（和用户报的对得上）；修后同样的步骤走通。修前优先用同一脚本的免费演练，症状只有真实条件才出得来时修前也真跑。修前复现不出来就是还没找到原因，不许说修好了：继续找，或者记 `unverified` |

跑的人照实写进 PR 正文 `## 真实场景复现`（五行：用户的流程 / 我走的 / 差别 / 修前 / 修后，修前修后带凭据或 `未验证：原因`）。用户发现的问题转 fixed 时门岗（`check:pr-judgement`）查这一节，只查答没答；对不对由另一条线对照用户原话判，没有独立验收的 PR 由协调判。没进逃逸账本的用户问题门岗看不到，靠发版前对账（`docs/release-process.md`）。

**四件真实**（缺一件，这条测试不成立；起因：第一次拿用户真实素材跑，导入和 S 规模进画布当场炸，而合成夹具的画布基准跑了几十轮从没红）：

| # | 必备件 | 什么不算 | 判据 |
|---|---|---|---|
| ① | 真实应用 | 组件夹具 / 设计实验室 / dev server 一页 / vitest mount 的树 | 走查报告有构建戳且与被验证 commit 对得上 |
| ② | 真实页面输入 | 往 store 灌状态、E2E 桥、夹具 JSON、`page.evaluate` 改状态、直接写快照绕过导入 | 输入只有 `mouse` / `keyboard` / `locator.click\|fill\|hover\|dragTo`；`evaluate` 只许出现在标注的准备阶段 |
| ③ | 真实工具轨迹 | 手写合法参数喂单测 | 真模型跑出的调用序列 |
| ④ | 真实素材 | `testsrc2` 色块、1px 占位图、2 秒 crf-35 的 720p | 登记在 `tests/ux/real-media-fixtures.json`，路径走 `NOMI_REAL_MEDIA_DIR`，门岗 `check:real-media-fixture` |

缺素材时红不是跳；CI 素材未就位期间登记为 `docs/engineering/real-media-debt.json` 里带到期日（≤30 天）的债。没有真实资源（供应商 key、ComfyUI、外部宿主、跨版本升级）记 `unverified`。单元测试与设计实验室基线不能当验收结论。执行版：[`engineering/acceptance-walkthrough-doctrine.md`](engineering/acceptance-walkthrough-doctrine.md)。

### R13.1 穿透式体验走查与 Agent 真任务（含旧 R13.3 / R30）

**走查**：Playwright `_electron` 驱动真实 app，按真实用户旅程逐步截图，以真实用户视角判断顺不顺、美不美。触发：用户可见改动报完成前、把任何可运行 / 可看的东西交给用户前（交付 = 报完成）、整条功能链实现完成、用户反馈用不顺、重构后确认主链路、≥25 commit 或发版前。

**眼见链四问，缺一环 = 没走查**：① 截图存在吗；② 我 Read 过吗（产出 ≠ 消费，Stop hook `completion-check.sh` 查眼不查嘴）；③ 它来自用户所见物吗（同构建、生产构建非 dev、同平台分支）；④ 它拍得到改动区吗（`capturePage` 拍不到子 view；打开态 / 弹层逐个打开拍）。

**走查三升级**：位置断言（对照样张断言控件的位置 / 归属，不只断言存在）；zh/en 两轨真截图都亲眼 Read（英文串比中文长 1.5–2 倍，只有眼睛看得出截断）；真人乱输路径（瞎写的 API key 必须诚实报错、空态、关不掉的弹层、断供应商）。有打开态的 UI 交付前逐个打开截图，几何实测（`getBoundingClientRect` 对照祖先 overflow 与视口），落成可复跑断言。

**旅程是创作目标不是功能探索**，格式「我有 [输入]，我想得到 [输出]，成功标准是 [可验证结果]」。标准旅程 J1 产品宣传视频、J2 故事到漫画短片、J3 新用户 30 秒上手、J4 参考图驱动生成、J5 修改旧节点并导出；发布前全过一遍。

**工具栈**：`tests/ux/ui.mjs`（常驻交互式驱动，验证首选，用法全在 `.agents/skills/verify-nomi/SKILL.md`）；`tests/ux/walkthrough.mjs`（一次性走查）；`tests/ux/smoke.e2e.mjs`（`pnpm run test:e2e`）。一次性走查的 finally 必须 `app.close()` 竞速 8s 后 SIGKILL，迭代结束 `pnpm run kill:zombies`。

**Agent 真任务**：任务用创作者真会说的话，PR 正文写：任务做成没有、哪一步要人接手、读完原始记录后哪里还不顺。手上有现成考题就顺手跑，没有考题不耽误开工和合入。采集方法见 doctrine §二.2、§二.6。

## R15 可见文字国际化

所有用户能看到或辅助技术能读到的产品文字（正文、按钮、菜单、标签、占位符、`title`、`aria-label`、toast、确认框、空 / 加载 / 错误态）：

1. 放进 `src/i18n/resources.ts`，组件用 `useTranslation()`，非 React 用共享 `i18n.t()`；禁止新增硬编码中文或英文 UI 文案。
2. 默认 `zh-CN`，仅支持 `zh-CN` 与 `en`，不按系统语言切换；用户选择持久化并同步 `document.documentElement.lang`。
3. 两种语言同一个改动内补齐，同名 key 结构一致；插值用命名参数，不拼接可翻译句子。
4. 不翻译用户内容、模型原始输出、AI / 系统提示词、协议字段、事件名、官方名称、路径与日志诊断。
5. 门岗两条。`pnpm run check:i18n-visible-text`：`src/` 界面文字零遗留；`electron/` 原生界面还有一份存量清单，只减不增。`pnpm run check:i18n`：两种语言的键对齐、单复数、`src/` 的翻译引用都解析得到。协议 / 提示词 / 稳定元数据只用脚本内带原因的窄豁免，新文字不许往清单里加。
6. 验收：`zh-CN` 与 `en` 各走查一次并验证刷新后语言保持；全 App 双语扫查见 `tests/ux/i18n-sweep.walk.mjs`。

## R17 加门岗、门岗红了（含旧 R18 / R26 / R28）

**安全关键依赖不许写成 optional 成员再配欠账登记**——登记只是备忘录，不阻止下一个人合法地漏传；能力确实可能不存在时用显式 `unsupported` 返回值，不用 `undefined`。自检：写下 `foo?:` 或往基线加一条时问「漏了它会怎样」，答案是「运行时静默降级」且碰钱 / 权限 / 数据完整性，就不该可选。（起因：打包态确认门恒拒——可选成员漏传是合法 TypeScript，开发态 43/43 全绿、打包态 15/43。）

**门岗族的共同规矩**（新加任何门岗照办）：

1. 新门岗跑出的旧违规在同一个 PR 里修完，修不完先拆出修复 PR、门岗最后落；不建新基线、不登记新清单（用户 2026-12-20）。
2. 加规则必须先验它会红：临时塞一处违规 → 跑门岗确认报红且 `file:line` 对 → 删掉。有「合法例外」的规则再补一发反向控制。只验过绿的门岗不算门岗。
3. 先问存量是债还是本来就对：是债就当下清掉，本来就对的在扫描器里判合规。
4. 被忽略的门岗等于不存在：误报多的门岗要改判据或自动修，别让人习惯性跳过。

全部门岗和各自红在什么上见 [`engineering/commands.md`](engineering/commands.md)。

**重活门岗（旧 R17.1，用户体感「卡死」的一族）** `scripts/check-heavy-path.mjs` + `scripts/heavy-path-baseline.json`，每条规则各自棘轮，只有图片同步编码还有存量：`sync-image-encode`（`toDataURL()` 同步编码冻界面，改用 `convertToBlob()` / `toBlob()`）；`base64-into-store`（base64 进 store 被深拷贝 / 撤销日志 / IPC / 每次保存全量序列化，改用 `persistNodeImageBlob()` 落盘换 `nomi-local://`）；`duplicate-node-size-bounds`（在 `nodeSizing` 外重声明尺寸常量，布局与渲染错位，尺寸只有一个真相源）；`node-stream-into-response`（Node 流交给 undici，大视频拖进度条抛 `ERR_INVALID_STATE`，改用 `createOwnedFileStream()`）；`unguarded-fsync`（`electron/durability.ts` 之外直接 `fs.fsyncSync`，CI 磁盘队列深时才红，文件 fd 用 `fsyncIfDurable(fd)`；判据是「有没有过闸」不是「在哪个文件」）。`stripComments()` 必须逐行等高，否则 `file:line` 点开是别处。加新规则：修完 bug → 判断通用 → 全仓实扫 → 加进 `RULES`（hint 必须给替代写法）→ 存量当场清零。

**测试等待门岗（旧 R17.2）** `check:test-waits`：测试里的私有 `waitFor` 定义与 `Date.now()` 截止轮询判红（零存量），直接写死 ≥5000ms 同判；等 detached driver 一律用 `productionRunTestHelpers.waitForProduction`（全仓唯一等待实现）；站点等待、`vi.waitFor` 写死的超时、按墙钟断言预算这三样还有登记的存量，只减不增。

**分层边界门岗（旧 R17.3）** `check:boundaries`（`dependency-cruiser`，规则 `.dependency-cruiser.mjs`，基线 `scripts/boundaries-baseline.json`）：`src/` → `electron/` 存量冻结只减不增（走 `src/desktop/bridge.ts` 或 `electron/shared/contracts/`）；`electron/` → `src/` 与 `src/` → `scripts/` 硬零；新增完全静态循环（非 dynamic-import、非 type-only）判红，存量冻结。归属地图 `docs/architecture/module-ownership-map.md`。

## RW 方向检查（旧 R21.2「重写判据」升级）

触发、动作和谁定都在正本 RW 条，模板 [`direction-check-template.md`](engineering/direction-check-template.md)。这里只写执行点怎么工作：

- **数次数**：`node scripts/fix-churn.mjs` 算文件 / 目录 / 概念 / revert 几种（含 `scripts/` 源码，目录不设文件数上限，同一提交只计一次），派工前先跑；评测掉分回滚、第 N 轮、第三个特例分支靠任务书和人看。
- **提交时拦**：git commit-msg `scripts/check-direction-trailer.mjs` 查 fix 提交碰热点时带没带 `Direction-Check: <复盘路径>`，文档须在 `docs/` 下、存在、不是空壳；按内容判，没有环境变量开关；revert 与 merge 不拦。CI 不再重复查。
- **只提醒**：`edit-time-reminder`（同一个计数器）；用户消息出现「第 N 轮 / 再修 / 又坏了 / 还是不对」时 `self-check` 注入提示块。把 fix 写成 feat 绕开没有门岗，靠评审退回。
- 选重写时范围限一个模块。根因合同可带 `rewrite_decision: { decision, characterization_test }`，写了就必须成立。起因与限制见编排手册 §20。

## P2 修复走根因流程（旧 R21 / R21.1 / R21.3）

**触发**不按目录或改动大小豁免。这一次怎么修，步骤和合同字段只住在 `.agents/skills/root-cause-remediation/SKILL.md`。

**哪一步本该拦住**：从派工、设计、实现、验收、门岗、合并、发版、交接、值守里选最早能拦的一步。没拦住的原因只有四种：没这一关；只查写没写；判据漏了这种形状；没人跑。

**谁在拦**：`pnpm run check:root-cause-contracts` 对 schema 不合法、`poka_yoke_tier`、纯文字防线硬红，其余警告；修的是逃逸 bug 时由合并前扫描（`scripts/merge-preflight.mjs`）要求带合同；「第二次修同一类问题」目前**没有门岗**，靠协调会话人工。`recurrence_check_on`（默认合并日 + 30 天）与 `detected_by`（user / post-release / walkthrough / ci / review）：recurring、高风险或逃逸 bug（`detected_by` 为 user 或 post-release）的新合同必填，老合同按日期前缀豁免。

**`invariant_owner_layer`（2026-09-07 起）**：这条不变量从此归哪层管、那一层有没有测试？填 `layer`（确实没人管填 `none`）、`tests`、`structural_ticket`（`none` 或无测试时必填且必须存在）。填 `none` 是诚实答案，代价是一份结构工单。

**先数门（`doors`，2026-09-11 起）**：连着三簇 bug 都是「不变量只在一扇门上实现，另一个入口绕过去」。门表用 `node scripts/door-map.mjs <符号或文件>` 生成不手写，字段见技能第 5 步；合同检查自己调 door-map 核对（path 存在、符号对得上、`after` 等于 `doors.length`、`before ≥ 2` 而没减时 `why_not` 必填、改动里属 `scope_paths` 的生产文件 ⊆ 门表）。只数直接调用点不做传递闭包。复发类修复先派数门工人，任务书引用门表。

## R22 验证分层与测试预算

| 风险面 | 触发 | 验证 |
|---|---|---|
| contracts | 所有 PR 与 main push | 静态合同、lint、typecheck、结构门岗 |
| unit | 普通隔离改动 focused；Electron、模型执行、画布、基础设施 full | changed / sibling / related 或全量 Vitest |
| desktop | Electron 与桌面运行边界 | 一次 build + Electron smoke |
| journeys | Agent、模型执行、真实工作流边界 | CI-safe J3/J5 真实用户旅程 |
| canvas | 生成画布 critical；React Flow 内核 full | 功能画布验收，不含性能 benchmark |
| performance | React Flow viewport、节点媒体渲染 / 调度、性能基准自身 | 独立性能预算，`pass:false` 必须非零退出 |
| package | 依赖 / 构建配置、Electron main / preload identity、release 边界 | macOS build、目录打包、codesign |

权威实现是 `scripts/validation-policy.mjs`；`scripts/select-quality-gate-profile.mjs` 只从 Git diff / 事件取输入，CI workflow 与本机 `pnpm run gates` 只消费输出。**必须保留的测试**：凭据不出主进程、SSRF / 重定向 / 私网边界、认证与发布状态机、幂等 / 并发 / 取消、崩溃恢复与升级持久化、迁移与 unknown reconcile、媒体验真、真实入口 round-trip、安装包身份与签名。可 focused 的是同目录 sibling test 与 import graph 的 related tests；可简化的是重复 fixture / helper，先证行为覆盖等价再合并，不用删测试换速度。一个逻辑批次完成后跑一次定向验证再统一推送，只有测试基础设施自身、删除 / 重命名、无法分类或手动 release 才跑显式全维度。

**分支定性先算 merge-base**：评审、对账或打捞前先 `git merge-base origin/main <branch>`，真实 delta = `MB..branch`。合入后跑 `pnpm run delivery:verify-merged`，仅取消时沿第一父链取首个全覆盖绿后继批验；失败即停，不本地重跑第三遍。

## R27 多智能体编排

派工、收货、省 token 的规矩在正本 R27，正文 [`engineering/agent-orchestration-playbook.md`](engineering/agent-orchestration-playbook.md)（省 token 见 §20）。

## R33 概念的 owner 先于目录（含 R33.2 – R33.5）

派工切的是概念不是文件夹：两条 lane 改的文件一个都不重叠，也能各长出一份同一概念的实现，`git merge` 看不见，两份测试都绿。

- **设计卡 ★2 格怎么写**：概念 → 唯一 owner（`concept-owners/` 的 id）→ 允许的消费者；owner 落到文件 + 符号，owner 未定标 `pending` 并写清由哪份任务书收口。
- **占用**（R33.2）：编排者维护全局占用表；跨概念改动只能由持有者做或等它合并；目录不冲突不是理由。
- **验收多一问**（R33.3）：这一刀有没有让任何概念多出第二个 owner（第二份状态 / 规则 / 判据，或渲染层替主进程做决定的补偿逻辑）？有就打回，测试绿不作放行理由。
- **概念登记表** `docs/engineering/concept-owners/`（R33.4；一个概念一个文件 `<subject>.json`，顶层字段在 `_meta.json`，只经 `scripts/concept-registry-lib.mjs` 的 `loadConceptRegistry` 读）与 `check:concept-owners`（**阻断**，用户 2026-10-19 拍板；判据 `scripts/concept-owners-lib.mjs`）：只登记碰到的概念，当场登记；同一概念出现第二个写口即违规；`pending` 条目必须写 `migration_strategy`；owner 只写真实存在的文件。字段：`name` / `subject` / `lifecycle` / `authority_kind` / `trust_domain` / `fact_kind` / `migration_status` / `owner` / `write_api` / `forbidden_derivations` / `allowed_consumers` / `identity_fields`（身份比对必填）/ `parity_test` / `since` / `notes`。带 `places` 的是一件事的全部地方（`scripts/whole-map.mjs`）。换名字再写一份门岗看不见，归对拍测试和收货那一问。
- **对等矩阵**（R33.5）：多入口（Agent 面板 / 画布 / 外部 MCP / 批量）共享同一概念时，要有一条会红的判据证明同源——同一输入 → 各入口出站报文逐字节相同；新入口必须登记。
