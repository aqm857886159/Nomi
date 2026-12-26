# 交付与评审（L2）：推送前快检 · CI 分层 · 交付身份 · 合并前检查

> 从 CLAUDE.md 搬来（规则体系瘦身）。**用到时怎么保证看到**：`self-check.sh` 在用户消息含「合并 / merge / 收据 / verify-merged / preflight / 开 PR / 交工 / 推送」时注入【交付】块（带合并规矩要点与本文件指针）。
> 详解在 `docs/engineering-rules.md` 的 R11 / R22；编排侧见 `docs/engineering/agent-orchestration-playbook.md` §19。

## 推送前只过快检，完整门岗以 CI 为准（R11 / R22）

推送前把关的是 git 的 pre-push 钩子（`scripts/pre-push-contracts.mjs`）：按改动选门并行快检，列出全部失败项，不设缩减开关。合并只认 CI 全绿、合并前扫描和 main 收据（2026-10-24 用户拍板，见 `docs/plan/2026-10-24-push-gate-ci.md`）。跳过 git 钩子的推送写法（`--no-verify` / `core.hooksPath`）照常放行，但记进被推那棵树的 `.claude/push-bypass.log`，没确认的绕口由快检里的 `check:push-bypass` 拦下这棵树的下一次推送。每轮一次推送，开改 PR 用 `pnpm run pr:open`（编排手册 §2.1、§6）。草稿只跑 scope 和 PR Body，转待审触发下述完整分档。

CI 按风险面分层：contracts 始终跑（全跑完再汇总；`check:concept-owners` 阻断（2026-10-19 用户拍板改回挡合并，取代 10-02 的警告档）；`check:docs-index` / `check:doc-status` / `check:ledger` 合入 main 后由 `docs-autosync` 回写；`check:root-cause-contracts` 仅阻断非法 schema）；unit 选 focused/full（本机 `pnpm run gates` 共用 `scripts/validation-policy.mjs`，全量用 `pnpm run gates:full`）；Electron、真实旅程、画布、性能和 macOS package 按路径触发，`main` 按上次绿点差异分类，不因事件名自动全量。删除/重命名、空 diff、测试/CI 分类器自身和手动发布 fail-closed 全量。小修先本地收敛再一次性 push。

**Quality Gate 里 job 被调度器以「排不上托管机」取消，由 `.github/workflows/capacity-requeue.yml` 自动重排，不用再手动 `gh run rerun`**（判定 `scripts/ci/capacityRequeue.mjs`：注解含 `not acquired by Runner of type hosted`、没跑过 step、同 run 无 failure / timed_out、head 仍是当前头、离这轮第一次开跑不到 18 小时；步骤失败、像素差异、孤字、超时、被新推送顶掉的取消一律不重排）。合并扫描与收据按最新 attempt 判；看到 Quality Gate 红先看该 workflow 的 summary 有没有「已自动重排」。

## 交付身份只走统一命令（R11）

开工跑 `delivery:preflight`。谁来合见规则 COORD「多会话」；CI 绿且扫描干净即合（`strict=false`），待验上限见手册 §19.3。合完即在干净树跑 `pnpm run delivery:verify-merged -- --expected-sha <merge SHA>`。

- 并发：同 PR 取消旧班；`main` push 同组排队（`cancel-in-progress: false`），不取消正在跑的主线班；队列和手动按 SHA 隔离。
- 基线：main 选档、focused Unit、Contracts 比第一父链最近绿点（Quality Gate 绿且 Mac Package 绿/跳过）；缺绿则全量，Contracts 增量用 `contracts_base_sha` 比 `HEAD^1`，仅查本次作业。
- 收据：逐笔取证，仅取消可沿第一父链取首个全绿后继，须覆盖整批分片（需打包时必绿，非纯文档 `empty` 必绿、`used` 只记）。v4 记 `verifiedOnSha`，兼容 v3。
- 红灯：**立刻停合**，人工定修或回滚，冒烟红不自动回滚。按 `git bisect start --first-parent <失败> <上次绿>` 定位；`unknown-base` 人工查。

任务 commit、PR head、merge 与 tree 分开报，禁 REST compare 重建或误叫 `same-tree-different-commit`。

## 合并前检查：设计卡 + 独立验收（取代旧的交工前评审，R24 由 PR #223 保留）

2026-10-02 起，原来的交工前评审（适配器、收据、延后账本、`review:branch`、PR 正文评审小节）整套删除，用两个暂停点代替：

- **暂停点①设计卡**：碰花钱 / 长跑 / 可打断 / 新界面，动手前写一页卡（`docs/engineering/design-card.md`），PR 正文 `## 设计卡` 放链接或全文；其余改动只填 ★ 格。
- **暂停点②独立验收**：四类改动合并前由另一条线验收，PR 正文 `## 独立验收` 带报告链接和验收线编号，编号不得与实现线相同。
  - **2026-10-22 起开的 PR 判「对不对」**（旧：只看链接在不在）：验收任务书写明「报告第一行以『通过』或『不通过』开头」。报告本体第一行写 `通过：<一句话>`、`通过（复验）：<一句话>` 或 `不通过：<一句话>`。在 PR 正文的 `报告首行` 字段原样粘贴这一行，仅通过且无未解除阻断时放行。待合并 PR 如用了旧格式，须同步更新报告与摘录；已合 PR 不重判。正文另写 `验收 HEAD：<提交号>`（等于 PR 当前 head；或是它的祖先、且之后只有「干净自动合并 main」的合并提交——树等于 `git merge-tree --write-tree <M^1> <M^2>`，人工解过冲突算不干净——和只改 `docs/evidence/**` 下文本数据（json md txt csv log，不许可执行类型和符号链接）的提交；分支自己别的新提交要重验。CI 浅克隆算不了历史时只核正文并提示本机核，merge-preflight 在本机算，读不到历史就红）、`验收线：<编号>`（验收线编号规范化后精确相等，不用子串）。CI 读不到协调目录的报告，只核正文这几项；协调会话本机跑 `merge-preflight` 时读报告本体，核首行一致、报告里的验收 HEAD、验收线，读不到就红。报告放仓库里则 CI 也能读。拍板图清单由合并前扫描从 PR head 读（PR 自己新增的板也认得），规则与判据仍取 base。
  - **证据归档**：`docs/evidence/` 禁新增/复制/改名入二进制；截图录屏存 CI 产物或验收机，PR 附链接或哈希。`pre-commit` 查暂存区，推送前与 CI 查新增（不追溯存量）；`docs/design/boards/*/implemented/` 已批准实现快照照旧提交校验。
  - **查历史证据**：#1888 清理前路径见[`9b5f715cd`](https://github.com/aqm857886159/Nomi/tree/9b5f715cd952d6177ae90e793e37afce1691ed4e/docs/evidence)（`TextFormatDismiss` 图见[该目录](https://github.com/aqm857886159/Nomi/tree/9b5f715cd952d6177ae90e793e37afce1691ed4e/docs/evidence/2026-10-23-rich-text-controls)）；清单、预览、账本与夹具保留原引用。
  - **改界面的 PR 认领拍板图清单**：路径推出「新界面 / 改交互」的 PR，`## 拍板图` 要么认领 `- <板名>: <元素 id>`，要么写 `- 不适用：<例外 id>：<具体理由>`；例外只认 `test-routing.json` 的 `evidenceJudgement.boardClaimExceptions` 里登记的（纯 bug 修复、只改单个元素的样子、纯内部改动），新增界面文件不许用例外。生效日同上，回滚也同上（删 `evidenceJudgement` 一节）。性能证据的新口径见 `perf-scenarios.md`。
  - **协调确认记录：合同文件默认全拦（合同类数据不能由 PR 自己批准，2026-10-22 用户拍板）**：合同文件——拍板板文件 `docs/design/boards/**/*.board.json` 和性能场景文件 `tests/perf/scenarios/*.json`——按 base 与 head 的**整份规范化内容**对比；先剥掉白名单字段，剩下的**任何差异**（新增、删除、板级字段如 decor / functionCensus / 设计来源 / stage、以后新加的任何字段、整个文件被删）都要协调确认，哈希绑整份规范化后的内容。白名单（PR 可以自己改、不用确认）：板 = 元素的 `status` / `assertion` / `owner`，加板级 `stage` 的**一种**前进（base 是已拍板阶段 approved / explored、head 是 built；其余 stage 变化都要确认，尤其是改成 approved——那代表用户拍板，只能来自确认记录）；场景 = `feature` / `scale` / `group` 描述字段 + `baseline` 的 `machine` / `date` / `commit`（含 baseline 的 median / p95 / runs / noisy 在内的其余全算政策）。**要确认的集合由真实 diff 构造，不看 PR 认领了什么、也不看是不是界面改动、有没有写 `## 拍板图` 一节**；认领只用来关联实现验收。判定一律用 base 的值，PR 要用自己的值，协调会话看过 PR head 上的内容后在本机跑 `node scripts/coord-approve.mjs --pr <号> --board <板名>` 或 `--perf <场景 id> [--note 说明]`（整张板 / 整个场景被删也是一条确认），往 `NOMI_COORD_APPROVALS` 指向的本机 JSONL 追加 `{pr, kind, name, sha256, at, note}`（sha256 是 PR head 上整份规范化内容的哈希，内容之后又改了一个字就对不上）。`merge-preflight` 没有匹配记录、环境变量没设、文件读不到都红，并打出该跑的命令；CI 读不到本机文件，只提示「待协调确认」。认领还要求每条至少一个合法元素 id；新增的生产 `.tsx`（文件状态 A，含 `src/design/`）不许用例外，只改令牌 / 样式可以。CI 读报告 / 原始结果 / 清单统一用 PR head（`git show <headSha>:路径`，headSha 取事件里的 `pull_request.head.sha`）。跟进（不在本 PR）：「可信运行收据自动绑定的正常基线刷新」批量确认。
  - **ESLint 批量抑制的冻结数上涨同样要协调确认（2026-10-22 协调定）**：`eslint-suppressions.json` 里任一规则的冻结总数比 base 多（新开规则 / 扩大覆盖面把存量冻进来），协调看过 diff 后跑 `node scripts/coord-approve.mjs [--pr <号>] --suppressions`（还没开 PR 时不带 `--pr`，按本地 HEAD 算），哈希绑**上涨的那部分 diff**（每个文件 × 规则冻结数比 base 多的条目），之后再多冻一处就对不上；只减少、改名搬家（总数不变）不用确认。推送前 `lint:changed` 与 `merge-preflight` 读本机记录，没有就红；CI 只提示「待协调确认」。
- **评审方的合并条件**：发成被评审 PR 上的评论，以该评论为准。交接文档和决策记录只留痕、不是第二份规则，改规则要落仓库真源。
- **合并只走 `pnpm run merge:pr -- <PR>`**（fetch `origin/main`、核 `merge-preflight` 导入闭包与守护数据未过期、扫并按 `--merge --match-head-commit` 合）。单独排查跑 `node scripts/merge-preflight.mjs <PR>`：判四类、卡格、独立验收、逃逸合同；碰规则/门岗须点名（删写理由）、账本条目不删；花钱查真付费。只打印。

## 用户可见改动的验收交付：一页体验成绩单 + 真截图（2026-09-29 用户拍板；2026-10-21 起入口改为成绩单）

- **入口是一页体验成绩单**（路由证据 `ui-task-scorecard`，生效日见 `test-routing.json`）：场景 id、完成 n/d（失败保留）、主指标现状 → 当前（带单位、样本数、设备窗口语言、实测还是估算）、护栏、最大摩擦与决定、没验证的、证据路径。机器测的和真人给的分开记；真人 SEQ（1–7）和误点 / 回退 / 求助 / 首次尝试没有就写 null，AI 不代填；不出总分。记录格式和渲染在 `tests/ux/experience/scorecard.mjs`，场景来自 `tests/ux/journeys/catalog.json` 的 `scenarios`，样例见 `docs/evidence/2026-10-21-ux-scorecard/`。成绩单取代下面测试表 / 验收页里重复的结果抄写：完整测试表和截图仍是后面的原始证据，不再另抄一份摘要。

- PR 正文有「用户能力变化：新增 / 改变 / 去掉」三栏，**去掉或挡住已有能力必须用户点头**；再附测试表（编号 ｜ 在哪、做什么 ｜ 应该看到什么 ｜ 我们的结果 ｜ 用户的结果），新装机 / 老装机升级、中文 / 英文分开列，每行是用户能照着做的动作，不写代码术语（五层体系见 `docs/plan/2026-09-29-quality-system.md`）。
- 我们先把表**逐条真跑完**：截图必须来自要发的那个包、自己亲眼看过每一张，至少一次真实调用，不能全是本机模拟。
- 交一个**验收页**（每行测试表配截图，不通过的排最前，带勾选框），用户扫一遍打勾就算验收；单个改动不要求用户装测试版亲手试。**发版前用户亲手用候选版 30 分钟那一关保留**：截图只能验我们想到的路，没想到的路只有亲手用才碰得到。
- 门岗、文档、测试基础设施这类内部改动不需要验收页。
- 删内置的老模型：**上游已经下线的直接删，不迁移、不做退役清单**（见 `design-card.md` ★1c，用户 2026-11-08 拍板）；**上游还在、只是我们想收掉的**，才出「建议删除」清单（写明证据：上游还在不在、是否被同家新版取代、用户项目里用过没有），用户逐个勾选后才删，PR 正文列勾选记录。旧项目里用过的节点要照常能打开（显示「模型已下架」，不报错）。

## 花钱路径的真实验收

- **花钱路径（生成、派发、认领、授权、下载落盘）的 PR，合并前必须有真 App 按用户动作走一遍的收据**。零额度夹具 + 离屏真 App 只是前一步，真实测试 = 真 App + 真模型 + 真实任务闭环（结果落到节点，请求次数与预期对得上）；不能拿「pending-real-app」一直挂着。
- **绕过真实边界的测试不算证据**：直接往仓库写数据、跳过 IPC / 校验层、前提状态和真实调用顺序不符。2026-09-29 的真额度验收就查出测试直接写 detach 绕过了 IPC 校验，全绿但功能是坏的。查到吞错（空 `catch {}`）当同类问题扫全仓并用门岗拦新增（渲染层空 catch 曾把主进程的拒收吞了一个多月）。
- **花钱路径合并前，由协调会话亲自用真模型做最小量验收**：动手前先写清要证什么、最少几次请求、为什么少了不够，能用零额度夹具证明的就不花钱、同一条路径不重复花；跑完核对实际请求次数与预期一致，并如实报告（不知道就写「未知」，不估数）。子 agent 不认转述的同意，所以不由它们跑；隔离纪律照旧：不碰用户真实资料，跑前跑后核对，跑完清理。
- **这条有门岗了（2026-10-16）**：花钱类 PR（或设计卡「功能分类」勾了花钱）的 `spend-paid-sample` 在 CI（`check:pr-judgement`）和 `scripts/merge-preflight.mjs` 共用 `paidSampleVerdict`。两档只认 `spend-paid-sample：` 开头行（不认别名行「真付费：…」），接受 `<运行号 / 报告链接 / 报告路径>` 和 `协调豁免：<理由>`（至少 3 字，扫描会醒目打印），拒收裸 PR 号（`#1203`）。「未验证：<原因>」仅 CI 档（`paidStrict: false`）接受，合并档（`paidStrict: true`）拒收。起因：#1203 仅写「未验证」绕过真付费验收。
- **真付费只跑一次（2026-10-17，规则 P3）**。前置三关缺一不跑：①同一脚本、同一构建的免费本地演练（loopback 夹具）先过；②构建成功，且产物含被验修复的标记——标记用**会原样进产物的字面量**（界面文案、错误码、日志前缀），函数名 / 变量名会被压缩，不能当标记；③在无人改动的专用工作树里跑（别的线在同一工作树改文件会让构建失败、走查跑在旧产物上）。②已由入口强制：`tests/ux/_paidRun.mjs` 的 `openPaidWalk` 开跑前调 `assertPaidBuildReady`，核两件事——构建戳（`scripts/package-build-stamp.mjs` 的 `verifyBuild`，戳 = 构建当时的源码树指纹，源码之后又变过、构建失败或没构建都对不上）、调用方传的 `buildMarkers` 逐个在 `dist/`、`dist-electron/` 里找得到；不满足抛错拒跑，在建隔离副本、拷凭据之前，一分钱不花（`--packaged` 跑安装包自带产物，不适用）。验某个修复的付费走查必须传 `buildMarkers`。另：**产品规则一改，同一个 PR 必须同步改对应的付费走查**（不然走查按旧预期判失败，白花一次）。必红测试 `tests/ux/_paidRun.test.mjs`。
- 用真实资料副本测试前必须断开副本与真实项目的联系，见教训 [资料副本里的项目登记会指回用户的真实项目](../lessons/profile-copy-registry-points-at-real-projects.md)。
- **变异校验（「改回旧行为必红」）**：先做 WIP 提交或只备份被变异的那一个文件，用备份还原并核 SHA，**绝不 `git checkout -- <目录>`**，见教训 [变异校验用单文件备份还原](../lessons/mutation-check-restore-one-file-not-the-directory.md)。

## 一次做好，不反复验证（2026-10-17 用户：「不能反复出现问题 反复验证 反复测试 最好一次性做好」）

**实证**：一次视频取回修复验了 6 轮，每轮验收线找到一类新反例，实现线才去修；一项权限两档的真付费验收跑了 5 次，其中 2 次是流程失误白跑（见上文「真付费只跑一次」）。共同点：该想的类没在动手前想全，检查项是验收线边验边想出来的。

1. **验收清单前移**（规则 DC，设计卡 ★9）：派活时，把验收线会用的全部检查项与反例写进任务书 / 设计卡 ★9；实现线按同一份清单自验，交付附「反例 → 结果 → 证据」表才算交付；验收线**只核这份清单**，不临时扩范围。验收中新发现的先记后续，除非属于「本 PR 引入 + 丢数据 / 花错钱 / 崩溃 / 安全」——这一类必须当场拦。
2. **真付费只跑一次**（规则 P3）：前置三关，见上文「花钱路径的真实验收」。
3. **二次不过先找根因**（规则 RW，与「同一条线第 3 轮修补」合并）：同一 PR 的验收第二次不通过就停下，先答「为什么前面没想到」，把漏掉的那一类补进验收清单与门岗，再继续修。

代码审查道使用[对抗评审模板](codex/templates/adversarial-review.md)中的差异命令阅读实现。清单由门岗核查，批准稿与真窗截图按证据索引走独立设计验收。

## 减少评审返工（2026-10-09 用户问「为什么不能一次审完」）

**实证**：同一天 #1135 三轮都是同一类判忙与安装不同刻（第三轮才收成唯一安装入口）；#1133 三轮都是「出处边能被伪造」；#1128 拍板写死的「逐项勾选」实现线没做，推送前也没对出来；4 个 PR 本机检查全绿、CI 却各红几处。每轮修复产生新代码、要再审；一轮 CI 40 分钟。返工的主因不是评审漏，而是：修了实例没修类、设计阶段没人问「怎么被绕过」、交货不对合同、本机检查和 CI 不一致。目标：每个 PR 从 3–4 轮降到 1–2 轮。

1. **先审设计再写码**：花钱、数据、安全边界类改动，动手前先让独立线对设计卡 + `door-map` 做一次「怎么被绕过」审查，审过再写。
2. **第一次就修一类**：每个评审发现先归类，修法覆盖整类入口；协调会话出修法时也按这条把关，不等到第三轮。
3. **交货前自审 + 合同对账**：实现线用对抗评审模板（`codex/templates/adversarial-review.md`）自审；PR 正文「## 合同对账」逐条列用户拍板及证据，缺一条不推。
4. **本机检查和 CI 对齐**；修 CI 红和修评审意见合在同一轮。
5. **复审只核改动**：改完只核改动，由原来那条线补认新头。
6. **任务书列全连带界面**：凡是新能力，合同要逐个写出它在现有界面露出的每处文字（回执 / 通知 / 任务列表 / 错误卡），验收逐行核对「说的 = 做的」。2026-10-09 「给 Agent 加写正文的工具」看着是后台改动，其实会在回执上露一行字；任务书没写这行字该说什么，面板按工具名片段猜，显示成「创建或修改镜头卡」，验收只核了工具名没核面板上的字。
