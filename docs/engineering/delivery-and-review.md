# 交付与评审（L2）：推送前快检 · CI 分层 · 交付身份 · 合并前检查

> 推送、开请求、合并、报状态时读这一页。

## 推送前只过快检，完整门岗以 CI 为准（R11 / R22）

推送前把关的是 git 的 pre-push 钩子（`scripts/pre-push-contracts.mjs`）：按改动选门并行快检，列出全部失败项，不设缩减开关。草稿或未开请求时只查不可逆项（密钥和隐私、大文件和证据图）与真冲突（查不到 GitHub 状态按正式查；提前全查手动跑 `node scripts/pre-push-contracts.mjs`）；落后主干只拦真冲突。合并只认 CI 全绿（含 `PR Body`，2026-10-24 用户拍板，见 `docs/plan/2026-10-24-push-gate-ci.md`）。跳过 git 钩子的推送写法（`--no-verify` / `core.hooksPath`）照常放行，但记进被推那棵树的 `.claude/push-bypass.log`，没确认的绕口由 `check:push-bypass` 拦下一次推送。每轮一次推送，开改 PR 用 `pnpm run pr:open`，正文放 `--body-file`；改正文用 `pnpm run pr:open -- edit <号> --body-file <文件>`。草稿只跑 scope 和 PR Body，改到 50 个文件的再跑 Contracts 和单测；转待审触发完整分档。

CI 按风险面分层，选哪几档只看 `scripts/validation-policy.mjs`，本机 `pnpm run gates` 用同一份：contracts 始终跑（`package.json` 里每个 `check:` 都跑完再汇总；文档状态由作者核实，账本按需跑 `pnpm run gen:ledger`）；unit 选 focused / full；Electron、真实旅程、画布、性能和 macOS package 按路径触发，`main` 按上次绿点差异分类。删除、重命名、空 diff、认不出的路径、测试和 CI 分类器自身、手动发布跑全量。

**推不上去时**：同分支上一轮还在跑时，钩子印出已红和未完项，多数照推；只有改到 50 个文件以上、已有红、单测或静态检查未出完才等（有真冲突不等，见 `scripts/lib/pushRound.mjs` 的 `WORTH_WAITING`，无跳过开关）。一份请求连红三轮就换做法（同上脚本计数）：回一条「换做法：和前三轮哪里不一样」即可再推。CI 耗时和浪费跑 `pnpm run ci:waste -- --since 24h`。

**Quality Gate 里 job 被调度器以「排不上托管机」取消，由 `.github/workflows/capacity-requeue.yml` 在整轮跑完后自动补一次；仍没分到就自己跑 `gh run rerun <run> --failed`**（判定 `scripts/ci/capacityRequeue.mjs`：注解含 `not acquired by Runner of type hosted`、没跑过 step、同 run 无 failure / timed_out、head 仍是当前头、是第 1 次跑；步骤失败、像素差异、孤字、超时、被新推送顶掉的取消一律不重排）。合并扫描与收据按最新 attempt 判；看到 Quality Gate 红先看该 workflow 的 summary 有没有「已自动重排」。

## 交付身份只走统一命令（R11）

| 说法 | 必须给什么 |
|---|---|
| 已实现未推送 | 工作树、分支、提交 |
| 已推送待合入 | 分支、请求；目标分支里还没有 |
| 已合入待验证 | 目标分支里的提交；主干门禁或真实用户任务还没过，只能说「已合入」 |
| 已解决 | 在干净树跑过 `pnpm run delivery:verify-merged -- --expected-sha <merge SHA>`，并且真实用户任务走通 |

- 并发：同 PR 取消旧班；`main` push 同组排队（`cancel-in-progress: false`），不取消正在跑的主线班；队列和手动按 SHA 隔离。
- 基线：main 选档、focused Unit、Contracts 比第一父链最近绿点（Quality Gate 绿且 Mac Package 绿/跳过）；缺绿则全量，Contracts 增量用 `contracts_base_sha` 比 `HEAD^1`，仅查本次作业。
- 红灯：**立刻停合**，人工定修或回滚，冒烟红不自动回滚。按 `git bisect start --first-parent <失败> <上次绿>` 定位；`unknown-base` 人工查。

任务 commit、PR head、merge 与 tree 分开报，禁 REST compare 重建或误叫 `same-tree-different-commit`。

## 合并前

- **证据归档**：`docs/evidence/` 禁新增/复制/改名入二进制；截图录屏存 CI 产物或验收机，PR 附链接或哈希。`pre-commit` 查暂存区，推送前与 CI 查新增（不追溯存量）；`docs/design/boards/*/implemented/` 已批准实现快照照旧提交校验。
- **查历史证据**：#1888 清理前路径见[`9b5f715cd`](https://github.com/aqm857886159/Nomi/tree/9b5f715cd952d6177ae90e793e37afce1691ed4e/docs/evidence)（`TextFormatDismiss` 图见[该目录](https://github.com/aqm857886159/Nomi/tree/9b5f715cd952d6177ae90e793e37afce1691ed4e/docs/evidence/2026-10-23-rich-text-controls)）；清单、预览、账本与夹具保留原引用。
- **界面验收**沿用拍板图清单，按 `design-pipeline.md` 核对实现。正文写清创作者看到什么、怎样验过，并附截图。
- **样张合同与性能场景政策**由云端 PR Body 按 base 与 head 的实际差异核对。改动 `docs/design/boards/**/*.board.json` 的合同或 `tests/perf/scenarios/*.json` 的政策，须非作者核对后在正文写「通过 + 提交号」。可直接修改的字段由 `scripts/lib/governanceRatchets.mjs` 和样张合同判据定义，PR 自述不能缩小核对范围。
- **ESLint 批量抑制的冻结数上涨同样走云端 PR Body 把关（2026-10-22 协调定）**：`eslint-suppressions.json` 里任一文件 × 规则的冻结数或总数比 base 上涨（新开规则 / 扩大覆盖面把存量冻进来），须由非作者在 PR 正文附「通过 + 提交号」，由云端「PR Body」检查（`scripts/lib/governanceRatchets.mjs`）把关；只减少或改名搬家（总数不涨）零人工放行。
- **合并只走 `pnpm run merge:pr -- <PR>`**：检查全绿后按它当场合（`--match-head-commit` 锁准提交号），任何地方都不挂 GitHub Auto-Merge（它绿了就合，不看主线走到了哪）。绿了以后主线又动过，它先在临时目录试合到最新主线跑一遍类型检查，红了不合、列出报错和撞上的那几份；质量和底线判据全部归云端 Quality Gate + PR Body 检查。

## 用户可见改动的验收交付：测试表 + 真截图（2026-09-29 用户拍板）

- PR 正文照 `.github/pull_request_template.md` 写做了什么、创作者感受、验证、钱和老项目、删了什么。**去掉或挡住已有能力必须用户点头**。改存盘格式附老项目打开或迁移实证。用户验收步骤按新装与升级、中文与英文分开，写用户能照做的动作和预期结果。
- 我们先把表**逐条真跑完**：截图必须来自要发的那个包、自己亲眼看过每一张，至少一次真实调用，不能全是本机模拟。
- 表和截图谁批照规则 P5「动手前想清楚怎么做到最好」，不让用户逐行打勾。新页面和大改的页给他看一张图，他一句话就行；单个改动不要求他装测试版。**发版前用户亲手用候选版 30 分钟那一关保留**：截图只能验我们想到的路，没想到的路只有亲手用才碰得到。
- 删内置的老模型：**上游已经下线的直接删，不迁移、不做退役清单**（用户 2026-11-08 拍板）；**上游还在、只是我们想收掉的**，才出「建议删除」清单（写明证据：上游还在不在、是否被同家新版取代、用户项目里用过没有），用户逐个勾选后才删，PR 正文列勾选记录。旧项目里用过的节点要照常能打开（显示「模型已下架」，不报错）。

## 花钱路径的真实验收

- **花钱路径（生成、派发、认领、授权、下载落盘）的 PR，合并前必须有真 App 按用户动作走一遍的收据**。零额度夹具 + 离屏真 App 只是前一步，真实测试 = 真 App + 真模型 + 真实任务闭环（结果落到节点，请求次数与预期对得上）；不能拿「pending-real-app」一直挂着。
- **绕过真实边界的测试不算证据**：直接往仓库写数据、跳过 IPC / 校验层、前提状态和真实调用顺序不符。2026-09-29 的真额度验收就查出测试直接写 detach 绕过了 IPC 校验，全绿但功能是坏的。查到吞错（空 `catch {}`）当同类问题扫全仓并用门岗拦新增（渲染层空 catch 曾把主进程的拒收吞了一个多月）。
- **花钱路径合并前，由协调会话亲自用真模型做最小量验收**：动手前先写清要证什么、最少几次请求、为什么少了不够，能用零额度夹具证明的就不花钱、同一条路径不重复花；跑完核对实际请求次数与预期一致，并如实报告（不知道就写「未知」，不估数）。子 agent 不认转述的同意，所以不由它们跑；隔离纪律照旧：不碰用户真实资料，跑前跑后核对，跑完清理。
- **付费凭据**由 `scripts/lib/prBodyBlockers.mjs` 的 `checkPaidRunId` 核对。正文声明真付费实跑时，在同一段写具体运行号、厂商任务号或 `actions/runs/<数字>`。占位词和其他段落的编号无效。
- **真付费只跑一次（2026-10-17，规则 P3）**。前置三关缺一不跑：①同一脚本、同一构建的免费本地演练（loopback 夹具）先过；②构建成功，且产物含被验修复的标记——标记用**会原样进产物的字面量**（界面文案、错误码、日志前缀），函数名 / 变量名会被压缩，不能当标记；③在无人改动的专用工作树里跑（别的线在同一工作树改文件会让构建失败、走查跑在旧产物上）。②已由入口强制：`tests/ux/_paidRun.mjs` 的 `openPaidWalk` 开跑前调 `assertPaidBuildReady`，核两件事——构建戳（`scripts/package-build-stamp.mjs` 的 `verifyBuild`，戳 = 构建当时的源码树指纹，源码之后又变过、构建失败或没构建都对不上）、调用方传的 `buildMarkers` 逐个在 `dist/`、`dist-electron/` 里找得到；不满足抛错拒跑，在建隔离副本、拷凭据之前，一分钱不花（`--packaged` 跑安装包自带产物，不适用）。验某个修复的付费走查必须传 `buildMarkers`。另：**产品规则一改，同一个 PR 必须同步改对应的付费走查**（不然走查按旧预期判失败，白花一次）。必红测试 `tests/ux/_paidRun.test.mjs`。
- 用真实资料副本测试前必须断开副本与真实项目的联系，见教训 [资料副本里的项目登记会指回用户的真实项目](../lessons/profile-copy-registry-points-at-real-projects.md)。
