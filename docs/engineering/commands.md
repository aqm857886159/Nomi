# 常用命令与门岗（L2）

> 从 CLAUDE.md 搬来（规则体系瘦身，docs/plan/2026-10-01-rule-reminders-slimming.md）。CLAUDE.md 只留最常用的 7 条；这里是全表。
> **用到时怎么保证看到**：`self-check.sh` 在用户消息含「gates / check: / 门岗 / 命令」时注入指向本文件的【命令全表】块；CLAUDE.md 的「常用命令」一节也直接指向它；`package.json` 是真相源。

| 命令 | 用途 |
|---|---|
| `pnpm dev` | 开发模式启动（Vite + Electron） |
| `pnpm build` | Vite 构建 + electron tsc |
| `pnpm run test` | Vitest 单测 |
| `pnpm run gates` | 本机完整自检（按风险分档）：contracts 全部 + **改动相关**的测试 + build；碰测试基础设施/删改名/空 diff 自动升全量并打印原因。推送前不必跑（2026-10-24 起推送只过 git 钩子的快检，完整门岗以 CI 为准），想在推之前自己兜底时用 |
| `pnpm run check:design-lab` | 本机用同机渲染的 `git merge-base HEAD origin/main` 比现有视觉道覆盖的格，变化/新增/删除/本机不稳定格写入 `outputs/design-lab/relative.json`；变化不阻断，基础设施失败非零。缓存位于用户缓存目录 `~/.cache/nomi/design-lab/`（机器/浏览器/视口/基准提交分键，保留最近 4 份），不覆盖拍板基线。CI 仍硬比已拍板基线，合并以 CI 为准；`-- --screen <屏>` 限定当前比较，基准仍全量生成 |
| `pnpm run gates:full` | 本机完整自检的全量档（今天的全量测试）：测试基础设施改动、手动发布边界、想自己兜底时用 |
| `pnpm run test:core-smoke -- --fixture <empty\|used\|profile-copy>` | 核心流程冒烟（空节点 composer / 「2 版」托盘 / 编组框删除+⌘Z / 平移手势）：非纯文档 PR 与 main push 必跑，CI 两遍（空项目 / 用过的项目）；`profile-copy` 只在本机、深拷贝真实资料跑完即删。清单唯一 owner `tests/ux/core-smoke/scenarios.mjs` |
| `pnpm run test:system:focused` | 普通 PR 的 changed/sibling/related tests；仍须配合 contracts |
| `pnpm run test:system:full` | 测试基础设施或手动发布边界的显式全量本地验证 |
| `pnpm run merge:pr -- <PR 号>` | 协调会话唯一合并命令：先 `git fetch origin main`、核对本地扫描代码闭包与 `origin/main` 一致、调用 `merge-preflight.mjs` 扫合并树与检查（含 `selfWrittenCapacityCheckVerdict`）、复核 `headRefOid` 未移动且 `mergeStateStatus === 'CLEAN'` 后才执行 `gh pr merge --merge --match-head-commit <SHA>`（支持 `--dry-run`） |
| `node scripts/merge-preflight.mjs <PR 号>` | 协调会话只读合并前扫描（`merge:pr` 内部调用）：四类判定、设计卡格、独立验收、逃逸合同、合并树自写源码容量、规则与门岗改动范围（正文 `## 碰到的规则与门岗` 逐个点名，账本条目不许消失）；只打印结论，不合并 |
| `node scripts/line-capacity.mjs [--need N]` | 协调开写码线前看本机余量：磁盘扣掉留底、可用内存够不够，给出还能开几条；不设固定条数，只读线不受限 |
| `pnpm run delivery:preflight` | 任务开始前有界刷新远端基线并验证独立干净分支 |
| `node scripts/pre-push-contracts.mjs` | 推送前自动跑（pre-push 钩子，无需手动）：按 origin/main...HEAD 的改动选出本机 Contracts 门岗（filesize / self-written / boundary-owners / test-waits / mjs-parse / ipc-sender-binding / 改动文件 lint / prior-art / pr-judgement），并行跑、一次列出全部失败项，2026-12-24 实测 38–96 秒（看机器忙不忙）；一台电脑同时只跑一份，后来的自己排队（`scripts/lib/prePushTurn.mjs`），不用再套别的队列；PR 正文取 `gh pr view`，还没有 PR 就读仓库根 `.tmp-pr-body.md`。入口不接受任何缩小门岗集合的参数（只有 `--list`，其余报错）；单独重跑某道请直接 `pnpm run check:xxx` |
| `pnpm run delivery:verify-merged -- --expected-sha <SHA>` | 按合入 SHA 取 main 收据。运行被取消时可由第一父链首个全覆盖的绿色后继批验，不本地重跑 |
| `pnpm run test:e2e` | Playwright smoke（零额度，CI-ready） |
| `NOMI_PAID_REHEARSAL=no-key node tests/ux/<x>.paid.mjs` | 付费走查的免费演练（先 `pnpm build`；不设 `NOMI_SPEND_OK`，和它同时设会被拒）：同一份脚本，放行名单为空、假钥匙走可见接入页、APIMart 的源和 App 的托管上传中转各改道到一个本机替身（只答免费探测和上传、上传回本机假地址，别的请求记下方法 / 路径 / 脱敏请求体、从不转发）；收据记走到了哪一站（点击之前 / 上传中转 / 供应商读请求 / 供应商创建请求），真付费入口只认走到这份脚本终点的收据（缺省创建请求；不发创建请求的在 `_paidRun.mjs#REHEARSAL_ENDPOINTS` 声明），脚本或本地辅助模块改过、构建变了也拒跑。读账本判请求体的脚本演练时照样判（`readAllowedRequests()` 返回替身记下的请求）。只授权非 APIMart 模型的脚本在本机用 `NOMI_PAID_REHEARSAL=real-key`（装真凭据、出不了网）。批量：`node tests/ux/_paidRehearsalBatch.mjs [--only a.paid.mjs,…] [--nightly]` 出过 / 不过 / 跳过清单（缺参数 / 缺环境的记「跳过：要什么」）；夜间走查第 0 批带 `--nightly` 跑，按 `tests/ux/_paidRehearsalList.mjs` 里只减不增的「今天不过」名单判。唯一 owner `tests/ux/_paidRun.mjs` |
| `pnpm run radar:docs` | 已接入模型的官方文档有没有变（每日雷达第三段，开会话自动跑）：重抓档案 / 目录里全部来源地址 + APIMart 公开价目，和 `docs/research/model-radar/doc-fingerprints.json` 的指纹比；变了 / 没查成 / 新缺口都明着报，核对完 `-- --accept <verdicts.json>` 落表（只读公开文档，不用 Key）|
| `pnpm run lint:ci` | Lint + max-warnings=95 棘轮（新增 1 个 warning 即红）；存量错误冻结在 `eslint-suppressions.json`（ESLint 批量抑制，只减不增：修掉存量后跑 `pnpm exec eslint --prune-suppressions` 收紧再提交；冻结数要涨须协调确认 `node scripts/coord-approve.mjs --suppressions`，见 delivery-and-review.md「协调确认记录」）|
| `pnpm run typecheck` | TypeScript 双向类型检查 |
| `pnpm run check:filesize` | 格式化代码行巨壳门岗（650 黄牌、800 红牌、受检目录 `src` / `electron` / `scripts`；基于 `git merge-base` 源码现算棘轮只减不增、无共享基线 JSON，`--full-audit` 可输出全仓超限审计） |
| `pnpm run check:tokens` | 设计 token 门岗（禁任意 px 字号/圆角、hex 色、默认色板；棘轮只减不增）|
| `pnpm run check:heavy-path` | 重活门岗（同步图像编码 / base64 进 store / 尺寸双真相源；棘轮只减不增）|
| `pnpm run check:vocabularies` | 单一语义 owner 门岗（AST 扫状态/阶段词表；新增、复制、成员/位置漂移、陈旧登记或 debt 增长都会红）|
| `pnpm run check:i18n` | 可见文字国际化门岗（禁止新增硬编码 UI 文案；遗留基线只减不增）|
| `pnpm run check:framework-boundary` | 框架边界门岗（框架已提供的能力不许再长一份自研版本；债只减不增、绑方案、到期即红）|
| `node scripts/door-map.mjs <符号或文件>` | 数门（列出一份状态的全部写/读入口，输出直接粘进根因合同 `doors`）|
| `node scripts/goal-red-on-base.mjs -- <目标测试文件…>` / `--changed` | 目标测试在修前代码上红不红：生产文件退回合并基点、测试留分支版本，在临时副本里跑，逐条归「断言红 / 崩溃红 / 加载红 / 绿」；有加载红或全绿判不合格。实现线交回前跑，输出贴进交回报告 |
| `pnpm run measure:host-config-commit-window -- [--n 300] [--size-kb 80] [--host-interval-s 5] [--out <收据.json>]` | 手动测量（不进任何门岗）：宿主配置写盘门提交时「挂链接 → 换名」那段测不到的窗口，直接调生产 `hostConfigWrite.atomicWrite` 的测量缝；输出原始样本、p50/p95/p99/最大、平台 / Node / 文件系统、按宿主写入频率假设算的撞击概率与公式。[2026-10-10 的测量收据](https://github.com/aqm857886159/Nomi/blob/9b5f715cd952d6177ae90e793e37afce1691ed4e/docs/evidence/2026-10-10-host-config-commit-window/receipt.json)，新测量用 `--out` 指定收据路径；防烂测试 `scripts/measure-host-config-commit-window.test.mjs` |
| `pnpm run release:real-media-checklist` | [真素材演练发版门](../release-process.md#真素材演练发版门)。默认输出 Markdown，透传 `-- --json` 导出清单和夜跑移交路径，`-- --check` 核对移交、入口、运行要求和流程引用。均不执行演练。与[全功能走查](full-walk.md)配合核对当次证据。 |
| `pnpm run check:real-media-fixture` | 真实素材门岗同时校验发版清单。画布性能、导入、导出、走查各至少一条真素材测试，合成夹具只减不增。缺素材硬红不许 skip，CI 未就位期只能记带到期日的债。|
| `pnpm run check:rule-aliases` | 规则编号解析门岗（家规文件里任何 `R<数字>` 都要解析得到——合并规则不许留悬空引用）|
| `node scripts/fix-churn.mjs <路径>` / `--staged` / `--range <base>..HEAD --warn` | 方向检查计数器：文件 / 目录 / concept-owners 概念 14 天内、单文件 60 天内（第 10 个 fix 命中）、自写登记条目 30 天内（第 2 个就命中）的 fix 与 revert-fix 数，命中就改派类根因复盘（RW，编排手册 §20） |
| `node scripts/check-dispatch-brief.mjs <任务书.md>` | 派工书检查：有没有写范围、不碰清单、停点；第 3 轮修补必须引用复盘文档；模型可见工具改动必须引用 [`model-facing-tool-checklist.md`](model-facing-tool-checklist.md)；任务书点到的路径命中 [`seams.json`](seams.json) 的某个交接处、且这一处 14 天内已修过 ≥1 次，必须有一行「交接处：」（读了全图 / 不算同一处：理由） |
| `pnpm run check:self-written` | 自写登记门岗（P0：diff 里在 `src/`、`electron/` 新增、落在领域目录之外又没被登记表认领的代码文件就报；`enforceFrom` 之前警告、之后阻断；测试 / 类型声明 / 纯接线豁免）；另外：`under-review` 过了 `reviewBy` 且这次改动碰它的文件就红（改离 under-review 才算评估 / 替换），新登记 ≤30 天、最多续一次（`renewed` 记录），`to-replace` 的文件都没了就红「请删登记」|
| `node scripts/self-written-review.mjs`（`pnpm run audit:self-written`） | **排版本计划时跑一遍，把到期清单（待替换 / 评估到期 / 复查日已到）给用户看**，结论改回 `self-written.json`，不只写在计划里 |
| `pnpm run check:framework-surface` | 框架接触面门岗（登记框架公开的**每个字段**都要有一条裁决：派生/常量/不用/上游默认/带到期日的债；上游升级加字段即红）|
| `git ls-files '.agents/skills/*/SKILL.md'` | 列出仓库内全部技能文件（外部锁见 `skills-lock.json`） |

## 体系工具（2026-10-02）

| 命令 | 用途 |
|---|---|
| `pnpm run merge:pr -- <PR 号>` | 协调会话唯一合并命令：fetch 最新 `origin/main` → 核对本机扫描脚本闭包未过期 → 调 `merge-preflight.mjs` → 复核检查全绿且 `headRefOid` 未动 → `gh pr merge --merge --match-head-commit <SHA>`（禁裸 `gh pr merge`） |
| `node scripts/merge-preflight.mjs <PR 号>`（`pnpm run merge:preflight -- <PR 号>`）| 协调会话只读合并前扫描（`merge:pr` 内部调用）：四类判定、设计卡格、独立验收、逃逸合同、合并树自写源码容量、规则与门岗改动范围（正文 `## 碰到的规则与门岗` 逐个点名，账本条目不许消失）；只打印结论 |
| `pnpm run eng:metrics` | 工程三个数一行（逃逸率 · 30 天复发 · 门岗误报 · 到期合同）；SessionStart 也会打印；不作为任何通过条件 |
| `node scripts/gen-rules-view.mjs` | 由 `docs/engineering/rules.json` 覆写生成可读视图 `rules.md`（无 `--check` 参数；只读校验用 `pnpm run check:rule-aliases`） |
| `node scripts/generate-process-tiering-replay.mjs` | 重新生成流程分档的历史回放夹具 `scripts/fixtures/process-tiering-replay.json`（需要完整 git 历史；夹具只存输入，护栏的期望由 `scripts/process-tier.node-test.mjs` 现算；改了写理由） |
| `pnpm run handoff:report -- <branch>` | 交接体检报告（原 `check:handoff`，不是门岗） |
| `pnpm run check:escape-ledger` | 逃逸账本结账门岗（P2：账本格式不合法 → 红；条目改成 `fixed` 必须同时有根因合同、类级检查（铁律 ⑩ ⑪ ⑫ / inv:N 或矩阵 / 普查测试）、合入 PR 号；`candidate` 超 14 天警告。细则见 `docs/engineering/experience-system.md`） |
| `pnpm run perf:scenarios` | 性能场景统一跑法（需先 `pnpm run build`）：按 `tests/perf/scenarios/` 登记表逐个跑，每个 ≥5 次取中位数和 p95，对照预算和基线出表；`--id` / `--runs` / `--list` / `--smoke` / `--update-baseline [--noisy]` / `--out`。规矩与登记流程 `docs/engineering/perf-scenarios.md` |
| `pnpm run check:perf-scenarios` | 性能场景登记表结构门岗（id 唯一、script 存在且是现有量具、budget / baseline 齐全且是数字）；PR 里的 `perf-scenario` 证据行由 `check:pr-judgement` 判 |
| `pnpm run check:board-parity` | 校验元素清单、状态、责任人和功能去处；真窗按画板分镜在对应走查核对。 |
| `pnpm run check:pr-judgement` | PR 正文判据（CI Contracts + push 前）：按功能分类推路由——设计卡 `### 功能分类` 必须覆盖路径推出的类别、`## 验收证据` 逐项有证据或「未验证：原因」；并判规则与门岗改动范围（`## 碰到的规则与门岗` 逐个点名）。路由表 `docs/engineering/test-routing.json`；`--gaps` 列出工具缺口 |
| `rg --no-ignore-dot <pattern> docs/` | 检索被根 `.rgignore` 忽略的归档计划 / 审计 / 证据文档（**勿用 `--no-ignore`**，否则会同时绕过 `.gitignore` 去扫 `node_modules/`） |
`pnpm run test:mcp-real-client` builds the app, runs the unit contract, then uses the locally authenticated Codex CLI against isolated temporary Nomi directories; it may consume Codex quota. Use `node tests/system/mcp-real-client.mjs --client claude --dry-run` to inspect the manual Claude command without spending Claude quota.
