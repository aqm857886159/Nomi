# 常用命令与门岗（L2）

> 全部常用命令和门岗的唯一一张表；真源是 `package.json` 和脚本自己。消息里提到 gates、`check:`、门岗、命令时，`self-check.sh` 会指过来。

| 命令 | 用途 |
|---|---|
| `pnpm dev` | 开发模式启动（Vite + Electron） |
| `pnpm build` | Vite 构建 + electron tsc |
| `pnpm run test` | Vitest 单测 |
| `pnpm run gates` | 本机完整自检（按风险分档）：contracts 全部 + **改动相关**的测试 + build；碰测试基础设施 / 认不出的路径 / 空 diff 自动升全量并打印原因。推送前不必跑（推送只过快检，完整门岗以 CI 为准），想先自己兜底时用 |
| `pnpm run check:design-lab` | 查设计实验室的类型、登记结构、`mirrors` 行号和「生产包里没有它」。画面由合并请求上的「Design Lab changes」改前改后各拍一遍来比，图变了就在正文写 `图看过 <图号>`。想先在本机看，加 `-- --screen <屏>`：和 `git merge-base HEAD origin/main` 同机对比，结果在 `outputs/design-lab/relative.json`（缓存在 `~/.cache/nomi/design-lab/`，留最近 4 份） |
| `pnpm run gates:full` | 同上的全量档（全量测试）：改测试基础设施、手动发布边界时用 |
| `pnpm run test:core-smoke -- --fixture <empty\|used\|profile-copy>` | 核心流程冒烟（空节点 composer / 「2 版」托盘 / 编组框删除+⌘Z / 平移手势）：非纯文档 PR 与 main push 必跑，CI 两遍（空项目 / 用过的项目）；`profile-copy` 只在本机、深拷贝真实资料跑完即删。清单唯一 owner `tests/ux/core-smoke/scenarios.mjs` |
| `pnpm run test:system:focused` | 普通 PR 的 changed/sibling/related tests；仍须配合 contracts |
| `pnpm run test:system:full` | 测试基础设施或手动发布边界的显式全量本地验证 |
| `node scripts/line-capacity.mjs [--need N]` | 协调开写码线前看本机余量：磁盘扣掉留底、可用内存够不够，给出还能开几条；不设固定条数，只读线不受限 |
| `pnpm run delivery:preflight` | 任务开始前有界刷新远端基线并验证独立干净分支 |
| `node scripts/pre-push-contracts.mjs` | 推送前自动跑（pre-push 钩子，无需手动）：按 origin/main...HEAD 的改动选出该跑的门岗（`--list` 看清单），并行跑、一次列出全部失败项；PR 正文取 `gh pr view`，还没有 PR 就读仓库根 `.tmp-pr-body.md`。不接受缩小门岗集合的参数；单独重跑某道就 `pnpm run` 加那道门岗的名字 |
| `pnpm run delivery:verify-merged -- --expected-sha <SHA>` | 按合入 SHA 取 main 收据。运行被取消时可由第一父链首个全覆盖的绿色后继批验，不本地重跑 |
| `pnpm run test:e2e` | Playwright smoke（零额度，CI-ready） |
| `NOMI_PAID_REHEARSAL=no-key node tests/ux/<x>.paid.mjs` | 付费走查的免费演练（先 `pnpm build`；和 `NOMI_SPEND_OK` 同时设会被拒）：同一份脚本，放行名单为空，用假钥匙，APIMart 和上传中转改道到本机替身（只答免费探测和上传，别的请求只记录、从不转发）。收据记走到了哪一站，真付费入口只认走到这份脚本终点的收据（缺省到创建请求；不发创建请求的在 `_paidRun.mjs#REHEARSAL_ENDPOINTS` 声明），脚本、辅助模块或构建变了也拒跑；读账本判请求体的脚本演练时照样判。只授权非 APIMart 模型的脚本在本机用 `NOMI_PAID_REHEARSAL=real-key`（装真凭据、出不了网）。批量：`node tests/ux/_paidRehearsalBatch.mjs [--only a.paid.mjs,…] [--nightly]` 出过 / 不过 / 跳过清单；夜间第 0 批按 `tests/ux/_paidRehearsalList.mjs` 只减不增的「今天不过」名单判。唯一 owner `tests/ux/_paidRun.mjs` |
| `pnpm run radar:docs` | 已接入模型的官方文档有没有变（每日雷达第三段，开会话自动跑）：重抓档案 / 目录里全部来源地址 + APIMart 公开价目，和 `docs/research/model-radar/doc-fingerprints.json` 的指纹比；变了 / 没查成 / 新缺口都明着报，核对完 `-- --accept <verdicts.json>` 落表（只读公开文档，不用 Key）|
| `pnpm run lint:ci` | 全仓 lint，警告总数上限 95。推送前快检另跑 `pnpm run lint:changed`：改动文件的警告比基线多就红。存量错误冻结在 `eslint-suppressions.json`，只减不增：修掉后跑 `pnpm exec eslint --prune-suppressions` 收紧再提交（没收紧由 `lint:changed` 在推送前拦，`lint:ci` 不为它红）；要涨须协调确认 `node scripts/coord-approve.mjs --suppressions` |
| `pnpm run typecheck` | TypeScript 双向类型检查 |
| `pnpm run check:filesize` | 格式化代码行巨壳门岗（650 黄牌、800 红牌、受检目录 `src` / `electron` / `scripts`；基于 `git merge-base` 源码现算棘轮只减不增、无共享基线 JSON，`--full-audit` 可输出全仓超限审计） |
| `pnpm run check:tokens` | 设计 token 门岗（禁任意 px 字号/圆角、hex 色、默认色板；棘轮只减不增）|
| `pnpm run check:heavy-path` | 重活门岗（同步图像编码 / base64 进 store / 尺寸双真相源；棘轮只减不增）|
| `pnpm run check:vocabularies` | 状态 / 阶段词表只有一个主人（AST 扫）：新增、复制、成员或位置漂移、陈旧登记、存量增长都会红 |
| `pnpm run check:i18n` | 中英两边的键对得齐、单复数对、引用的键存在；按中文文案判错误类别的存量只减不增；不许写免费 / 没扣费这类断言 |
| `pnpm run check:i18n-visible-text` | 用户看得见的字不许写死：`src/` 一处都不许有；`electron/` 还有存量清单，只减不增 |
| `pnpm run check:framework-boundary` | 框架已经提供的能力不许再长一份自写版本；存量只减不增、绑方案、到期即红 |
| `pnpm run check:concept-owners` / `check:boundary-owners` | 一个概念只有一个主人、第二个写口即红 / 合同里声明过的主人今天还在不在 |
| `pnpm run check:test-waits` | 测试里不许手写墙钟等待（截止时间轮询、写死的超时）；登记过的存量只减不增 |
| `node scripts/door-map.mjs <符号或文件>` | 数门（列出一份状态的全部写/读入口，输出直接粘进根因合同 `doors`）|
| `node scripts/goal-red-on-base.mjs -- <目标测试文件…>` / `--changed` | 目标测试在修前代码上红不红：生产文件退回合并基点、测试留分支版本，在临时副本里跑，逐条归「断言红 / 崩溃红 / 加载红 / 绿」；有加载红或全绿判不合格。实现线交回前跑，输出贴进交回报告 |
| `pnpm run measure:host-config-commit-window -- [--n 300] [--size-kb 80] [--host-interval-s 5] [--out <收据.json>]` | 手动测量（不进门岗）：宿主配置写盘提交时「挂链接 → 换名」那段窗口有多长、按宿主写入频率撞上的概率，直接调生产的 `hostConfigWrite.atomicWrite` |
| `pnpm run release:real-media-checklist` | [真素材演练发版门](../release-process.md#真素材演练发版门)的清单（默认 Markdown；`-- --json` 导出，`-- --check` 核对移交、入口和引用），不执行演练。与[全功能走查](full-walk.md)配合核对当次证据 |
| `pnpm run check:real-media-fixture` | 画布性能、导入、导出、走查各至少一条真素材测试，合成夹具只减不增；缺素材硬红，不许 skip；同时校验发版清单 |
| `pnpm run check:rule-aliases` | 规矩自检：编号解析得到、执行点和写到的文件命令真的在、`rules.md` 和 CLAUDE.md 常驻段与正本一致、拿旧案重放每条都还有规则拦、字节只减不增 |
| `node scripts/fix-churn.mjs <路径>` / `--staged` / `--range <base>..HEAD --warn` | 方向检查计数器：文件 / 目录 / concept-owners 概念 的 fix 与 revert-fix 数，命中就改派类根因复盘（几天几次算命中见规则 RW「反复修先停下看类根因」） |
| `node scripts/check-dispatch-brief.mjs <任务书.md>` | 派工书检查：范围、不碰清单、停点（只读线只要范围和停点）；第 3 轮修补要引用复盘文档；改模型可见工具要引用 [`model-facing-tool-checklist.md`](model-facing-tool-checklist.md)；命中 [`seams.json`](seams.json) 14 天内修过的交接处，要有一行「交接处：」 |
| `pnpm run check:self-written` | 自写登记门岗（P0）：`src/`、`electron/` 里新增、在领域目录之外又没登记的代码文件就红（测试 / 类型声明 / 纯接线豁免）；`under-review` 过了 `reviewBy` 且这次改动碰它的文件就红，新登记 ≤30 天、最多续一次（`renewed` 记录），`to-replace` 的文件都没了就红「请删登记」|
| `node scripts/self-written-review.mjs`（`pnpm run audit:self-written`） | 排版本计划时跑一遍，把到期清单（待替换 / 评估到期 / 复查日已到）给用户看，结论改回 `self-written.json` |
| `pnpm run check:framework-surface` | 框架接触面门岗（登记框架公开的**每个字段**都要有一条裁决：派生/常量/不用/上游默认/带到期日的债；上游升级加字段即红）|
| `git ls-files '.agents/skills/*/SKILL.md'` | 列出仓库内全部技能文件（外部锁见 `skills-lock.json`） |

## 体系工具

| 命令 | 用途 |
|---|---|
| `pnpm run merge:pr -- <PR 号>` | 协调会话唯一合并命令：fetch 最新 `origin/main` → 核对本机扫描脚本闭包未过期 → 调 `merge-preflight.mjs` → 复核检查全绿且 `headRefOid` 未动 → `gh pr merge --merge --match-head-commit <SHA>`（禁裸 `gh pr merge`） |
| `node scripts/merge-preflight.mjs <PR 号>`（`pnpm run merge:preflight -- <PR 号>`）| 协调会话只读合并前扫描（`merge:pr` 内部也调）：四类判定、设计卡格、独立验收、逃逸合同、合并树自写源码容量、规则与门岗改动范围（账本条目不许消失）；只打印结论 |
| `pnpm run eng:metrics` | 工程三个数一行（逃逸率 · 30 天复发 · 门岗误报 · 到期合同）；SessionStart 也会打印；不作为任何通过条件 |
| `node scripts/gen-rules-view.mjs` | 改完 `rules.json` 跑这一条：同时重写 `rules.md`、CLAUDE.md 常驻段和 `AGENTS.md`（只读校验用 `check:rule-aliases`、`check:agents-sync`） |
| `node scripts/generate-process-tiering-replay.mjs` | 重新生成流程分档的历史回放夹具（要完整 git 历史；期望由 `scripts/process-tier.node-test.mjs` 现算） |
| `pnpm run handoff:report -- <branch>` | 交接体检报告（不是门岗） |
| `pnpm run check:escape-ledger` | 逃逸账本结账门岗（P2）：账本格式不合法 → 红；条目改成 `fixed` 必须同时有根因合同、类级检查（铁律 ⑩ ⑪ ⑫ / inv:N 或矩阵 / 普查测试）、合入 PR 号；`candidate` 超 14 天警告。细则见 `docs/engineering/experience-system.md` |
| `pnpm run perf:scenarios` | 性能场景统一跑法（需先 `pnpm run build`）：按 `tests/perf/scenarios/` 登记表逐个跑，每个 ≥5 次取中位数和 p95，对照预算和基线出表；`--id` / `--runs` / `--list` / `--smoke` / `--update-baseline [--noisy]` / `--out`。规矩与登记流程 `docs/engineering/perf-scenarios.md` |
| `pnpm run check:perf-scenarios` | 性能场景登记表结构门岗；PR 里的 `perf-scenario` 证据行由 `check:pr-judgement` 判 |
| `pnpm run check:board-parity` | 校验元素清单、状态、责任人和功能去处；真窗按画板分镜在对应走查核对。 |
| `node scripts/check-pr-judgement.mjs --pr --stage=push` | PR 正文判据（推送前 + CI「PR Body」）：按功能分类推路由——设计卡 `### 功能分类` 必须覆盖路径推出的类别、`## 验收证据` 逐项有证据或「未验证：原因」；并判规则与门岗改动范围（`## 碰到的规则与门岗` 逐个点名）。路由表 `docs/engineering/test-routing.json`；`--gaps` 列出工具缺口 |
| `rg --no-ignore-dot <pattern> docs/` | 检索被根 `.rgignore` 忽略的归档计划 / 审计 / 证据文档（**勿用 `--no-ignore`**，否则会同时绕过 `.gitignore` 去扫 `node_modules/`） |
| `pnpm run test:mcp-real-client` | 构建后用本机登录的 Codex CLI 在隔离的临时 Nomi 目录里真连一遍，会用掉 Codex 额度；`node tests/system/mcp-real-client.mjs --client claude --dry-run` 只看 Claude 那条命令，不花额度 |
