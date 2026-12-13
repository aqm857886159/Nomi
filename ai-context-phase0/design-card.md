# Nomi AI 上下文全层治理｜第 0–3 期设计卡

| 项目 | 约定 |
| --- | --- |
| 改动名 | 从常驻指令到代码样板，减少 AI 沿用失效事实造成的错误 |
| 负责人 / 线 | 第 0 期总装 · `astra-context-phase0`，Mac 协调侧裁决与复查，独立验收 `@pr-verifier-2` |
| 类别 | 其他 · 工程治理 / 门岗 / 脚本 / 文档。无新界面、花钱、长跑或可打断产品链 |
| 验证基线 | `origin/main@4ba46d4430dedd40bd2470f52c8f6540f11cd138`（`2026-12-14T00:54:51+08:00`），固定此提交，不随远端前移。 |
| Mac 裁决 | #1924 第十四轮 `IC_kwDOST9iqs8AAAAByYwo2Q`（下称 R14），第十七轮 `IC_kwDOST9iqs8AAAAByZkkgw`（R17） |
| 效果复查日 | **2027-01-14**，Mac 协调侧出具同窗比较，验收线复算 |
| 本期边界 | 只读证据与设计。后续各期均为提案，未执行清理、关单、接门岗或改历史 |

**决策建议**　先清理把旧事实送进开发和验收流程的入口。回填确认 130 份纠正型合同中有 6 份严格命中，两模型盲测却都没有明确误引过期文档。只盯误引次数会漏掉旧夹具、模型枚举和验收条件造成的真实错误。第 1 期优先回放 #1894、#1827、#1780，分别追到提示词、模型参数和走查入口。依据见下文两条基线。

**取证索引**　M 代表 `docs/engineering/ai-context-map.json`，表旁给出 JSON 键。H 代表独立回填 `baseline1-stale-context-30d.md`（SHA-256 `0f5281fc595d30908125b70641ec977cac7051358f987590fd98bde301814ca4`），只引用审计章节和可回查案号，不分发原始审计。Q 代表证据包的 `rubric.md`、`rubric.json` 和两份 `scores-*.json`。卡格与验收依据 `docs/engineering/design-card.md`，治理范围与目标依据 R14、R17 和本次交付 4 任务书。下文写明「提案」的接口与门槛都不能当作实测结果。

[设计卡](#设计卡) · [六层地图与明细](#第-0-期实测地图) · [严格案号](#严格-a-类核心案号) · [盲测](#基线-2-代码真相盲测) · [分期验收与回滚](#分期实施与效果复查)

## Mac 第十四轮四点裁决与不碰红线

| 决定 | 采纳落点 | 怎么核 |
| --- | --- | --- |
| R14 · 锚点共用 | 第 2 期扩 `scripts/docs-index-lib.mjs#validateArchitectureAnchors` 到 A/B/C 与 hooks，统一 `file#symbol`。不新起 `check:ai-context-integrity` | `check:docs-index` 与地图消费同一份诊断。仅删被引符号也要报到未改动的引用方 |
| R14 · 柱 1 改成「删」 | 第 1 期删除活文档手抄的版本与命令清单，分别只指向 `package.json` 和 `docs/engineering/commands.md`。确需汇总才沿用 `gen:agents` | 改依赖或命令后无第二份清单要维护，`check:agents-sync` 继续校验派生文件 |
| R14 · 就地刷新 | 第 2 期保留 23 份子目录 `CLAUDE.md`，逐份核局部规则与入口，锚点全部纳管 | 按 M 的 B 层明细销账，禁止靠合并目录、删指令或只改日期过关 |
| R14 · 柱 3 删除历史方案 | 第 1 期只让一份活索引列在做的方案，其余已落地、废弃及未列入的方案逐篇给理由后删除。历史查 Git，不设归档提示区，不逐篇补状态。冻结 `docs-autosync`，同一 PR 关 #1421，删 `scripts/docs-index-baseline.json`、`scripts/doc-status-baseline.json` | 抽查 10 篇，核已删方案能从历史取回、活索引无悬空，旧自动补录不会把历史重新列为现役 |
| 不碰红线 | 第 0 期对现有文件 **0 删、0 改、0 搬**，不处理 #1421。避开 #1930 的 `CLAUDE.md` 第 37 行与 `docs/engineering/design-pipeline.md` 开头、所有在途功能 PR 文件。不改 Git 历史。F 层私有记忆与账本由 Mac 自审 | 前后比对 HEAD、暂存区、工作树和原有未跟踪文件摘要。相撞的后续清理等占用解除再做，不抢改，不把待办记成已通过 |
| R17 · 隔离补测 | 本期交 Codex、Gemini 两列和纯净题面。Claude 交 Mac 全新会话补齐 | 答题者只看 `questions-clean.md` 与固定版本仓库，先封卷再交独立评分 |

## 设计卡

### ★0 先查别人

| 工程先例 | 机制与选择依据 | 对本案的影响 |
| --- | --- | --- |
| 首选 [Rustdoc 解析实现](https://github.com/rust-lang/rust/blob/main/src/librustdoc/passes/collect_intra_doc_links.rs) 与 [断链诊断](https://doc.rust-lang.org/rustdoc/lints.html#broken_intra_doc_links) | 在「代码变更后文档还指得准吗」这件事上最贴切。用语言中的项名解析引用，能区分无法解析和歧义，还能调节诊断级别 | 确认复用声明核、先报告再阻断。行号漂移和符号消失分别诊断，避免再造检查器 |
| [ESLint 批量抑制](https://eslint.org/docs/latest/use/suppressions) | 已有债务按文件和规则记录，超出数量会重新暴露，修复后能用 `--prune-suppressions` 回收 | 确认只拦新增，修正后重跑。行内禁用指令由 M 单独计量，与既有抑制文件分账 |
| [Knip 扫描范围](https://knip.dev/features/production-mode) | 仅跑生产模式会改变测试入口和依赖可达性，移走入口本身就会改变计数 | 确认复用现有完整扫描。基点与候选锁同口径，禁止切模式换取下降 |
| [Git 共同祖先](https://git-scm.com/docs/git-merge-base) 与 [ESLint 导入限制](https://eslint.org/docs/latest/rules/no-restricted-imports) | 共同祖先可能不唯一。静态导入规则不覆盖动态加载 | 确认用可复现的共同基点对账。无可靠基点先补历史，旧路径检查只承诺静态范围，动态入口另由现有消费测试验证 |

出口：不涉及：第 0 期只读审计不新增挡人保护；第 2/3 期硬门岗在达到 ≤5% 误报率与合并基点增量约束前不阻断存量 PR，并保留明确恢复与退回路径

### ★1 用户怎么用

开发者和编码助手在改接口、接模型或修验收时，要在提交前找到今天生效的入口，并能将旧证据与现行要求分开。做完后，合法分支能交付，误用已退役入口的改动能定位到具体引用并修正。

1. 打开任务，读 A 层指令与当前目录的 B 层指引，查明受影响的消费者。
2. 由 `docs/ARCHITECTURE-NOW.md` 到 `file#symbol`，用 `node scripts/door-map.mjs <符号>` 追到真正读结果的地方。
3. 由概念登记找唯一范例。搜索到旧方案时回查活索引，涉及模型事实再核官方依据。
4. 同一改动更新声明、现役引用和实际走查。用旧用户场景验证新实现，保留必要兼容测试。
5. 提交前读相对合并基点的增量，按诊断修链接、移除新豁口或改用现役接口，复跑对应门。
6. 独立验收线从相同任务复现好坏两条路。协调侧按同一截止日复算，未知和漏采单列。

**真实任务**　英文创作者让 Agent 写生成提示词，追到旧语言指令与验收脚本（H §3.2，#1894）。开发者核对视频模型能否选择 4K，追到档案枚举（H §3.2，#1827）。维护者改 README 后运行关联测试，确认不再强迫展示固定工具数（H §3.2，#1880）。这些是历史回放依据，本期未重跑产品流程。

| 目标 → 信号 | 指标与准入 | 量具及样本 |
| --- | --- | --- |
| 降低实际误用 → 有消费证据的纠正案减少 | 主指标严格命中率低于 6/130，同时报例数、覆盖率、未知数和已归因命中率。逃逸率以 1/33 为旁证 | H §8，`scripts/eng-metrics.mjs` 的 `--context` 为第 2 期增补，当前按 H 人工回填 |
| 提高定位质量 → 独立关键入口不再漏答 | 同模型严格失分率低于 Codex 3/20、Gemini 4/20。明确误引保持 0，另报加权率、符号有效率 | Q 逐题 `verdict` 与 `scripts/docs-index-lib.mjs#hasSymbolDeclaration`。机制由独立线按 Q 复评 |
| 活引用可靠 → 改符号时能拦断链 | 真反例检出 10/10，合法例通过 10/10。历史回放误报率 ≤5% 才升门 | M 的 `deadAnchors.byFile`、`scripts/check-docs-index.node-test.mjs`、`check:docs-index`，增量回放待接 |
| 不阻碍存量 → 不变的旧债不会使 PR 失败 | 存量误拦分支 / 存量回放分支为 0，样本为空记 N/A。第 3 期各计数与基线之比均小于 1 | `git merge-base`、M 的 `layerECodeBoilerplate`、Knip JSON 与 `lint:ci`，详见 ★9 |
| 防止失采 → 不靠缺报改善指标 | 缺字段和 `unknown` 一并计入 U。空窗、坏 JSON、漏采或未知足以反转结论时不得判改善 | H §8–9，`scripts/eng-metrics.node-test.mjs` 在第 2 期补反例 |

**不做什么与已知坑**　不因文件老、入边少就删，不因测试名含旧版就去掉迁移保护。词法同名、刻意列出的退役路径、运行期生成文件都可能误报。静态锚点有效也不能保证文字机制正确，Q17 即为例证。依据 M 的引用与 E 层口径、Q 逐题记录。

### ★1b 连带界面

仅涉及工程输出，以下是拟用文案。hook 提醒「请从活索引进入当前方案，核对目标声明」。本机门岗显示「引用方、失效目标、基点、候选提交、建议替代入口、复跑命令」。PR 汇总分别显示「新增，需修正」「存量，仅提示」「未验证，补齐工具或历史后重跑」。同一诊断共用同一条记录，避免一个入口报绿另一个入口报红。无产品窗口、Agent 产品回执或通知改动。

### ★1c 老用户与在途分支过渡

现有项目、模型、设置、素材、入口和旧版本读写完全不变，无产品数据迁移。第 3 期 `eslint-disable` 与 `knip` 都按 merge-base 比较新增项。保留既有 PR 生效前的审计快照，原有项只报告，新增才拦。纯重命名先对齐身份，不能把旧债算成新增，也不能借改名清零。补历史或工具后原提交可复跑。旧合同按下文兼容规则读，不改旧版存档。

### ★2 谁说了算

| 事实 | 唯一主人 | 使用结果的一方怎样保证只认这一份 |
| --- | --- | --- |
| 跟踪文件分层、入边、年龄和 E 层计量 | `scripts/audit-ai-context-map.mjs#buildContextMap` | 地图、PR 和复查均取同一 JSON。`scripts/lib/ai-context-map-lib.mjs#classifyTrackedFile` 依次首次命中，`scripts/lib/ai-context-map-layer-e.mjs` 只给入口提供数据 |
| 现役锚点是否合法 | `scripts/docs-index-lib.mjs#validateArchitectureAnchors`，内部复用 `hasSymbolDeclaration` | `scripts/check-docs-index.mjs`、能力索引测试及地图共用结果。第 2 期删除 A/B/C 中重复的有效性判定，保留地图提取入边的职责 |
| D 层哪些方案仍在做 | 提案沿用 `docs/plan/INDEX.md`，重建为唯一活索引 | 只由方案负责人显式收录，关闭时同改动撤条目并删方案。`docs/README.md` 与交付账本只指向或读取它。全文命中、另一份 INDEX、更新时间均无权激活方案 |
| 概念的唯一范例 | `docs/engineering/concept-owners/` 的每项登记，第 3 期提议必填单值 `exampleFile` | `scripts/concept-registry-lib.mjs#loadConceptRegistry` 唯一读口，`check:concept-owners` 验证唯一且文件存在。门岗和助手不维护另一个清单 |
| 事件归因与复查 | 纠正型根因合同作关联事件证据，逃逸记录按 ID 对齐。`scripts/eng-metrics.mjs#buildReport` 负责月报 | 第 2 期由各源分别出分子与分母，不用地图猜因果。Mac 协调侧对缺数、误报和复查未达项负责结案 |

门表核对入口为 `node scripts/door-map.mjs --read=validateArchitectureAnchors --roots=scripts --include-tests`，辅以 `git grep -n -E 'validateArchitectureAnchors|scanDocumentIndex|repair-doc-gates|doc-status-baseline|docs-index-baseline'`。基线可见 `scripts/check-docs-index.mjs`、`scripts/check-docs-index.node-test.mjs`、`scripts/build-capability-index.node-test.mjs` 和 `scripts/docs-index-lib.mjs`，总装门表还识别到 `scripts/lib/ai-context-map-lib.mjs` 的读取。地图脚本属本期审计工具，未计入该提交的跟踪文件。

### ★3 源头无错与单源演进

- **第 1 期删源头。** 旧链路 `.github/workflows/docs-autosync.yml` → `scripts/repair-doc-gates.mjs` 能自动收录、补状态，无法证明仍在做。按 R14 删除这条重新激活历史的路径，活文档不再保存第二份事实，归因字段用 Schema 限制矛盾组合。
- **第 2 期扩共享核。** 现有 `validateArchitectureAnchors` 只处理架构页。规范化引用只解析一次，校验结果携带来源和目标，转交原检查入口。自由文本仍可能手写错误，所以用历史回放评估误报，不能把静态检查当作语义证明。
- **第 3 期复用现成工具。** 唯一范例由概念登记提供。Knip 找失去消费者的代码，ESLint 管预算和旧静态导入，`@deprecated` 指明替代，`no-restricted-imports` 提供可操作提示。不自写依赖图、类型解析器或第二套 lint。按 AST 同名估计的排名只供排查。

### ★4 全状态

| 状态 | 工程输出与恢复 |
| --- | --- |
| 空 | 窗口分母为零报 `N/A` 和最后录入日。补齐来源或等完整窗口后重算 |
| 加载 / 成功 | 展示基点、候选 SHA、扫描阶段。完成后报覆盖面、分子分母、增量和可回查的相对路径 |
| 脏工作树 / 过期 | 暂存或跟踪内容偏离、扫描中 HEAD 变化时拒绝给该提交署名。未跟踪未忽略项单列，非空不得宣称干净复现。换干净同 SHA 副本再跑 |
| 失败 / 部分成功 | 解析错误或基点缺失时列缺项，保留已测部分，拒作完整结论。修输入或补齐历史后重跑 |
| 能力不可用 | 缺 Knip、ESLint 或依赖时按锁文件补齐再跑。`--skip-tools` 只产部分结果，不能把跳过填成零 |
| 未测阻塞 | Claude 额度与 CLI 受限，交 Mac 隔离补测。F 层待自审，只收脱敏结果，不能代填 |
| 取消中 / 已取消 | 停止派发、等待退出，未完成的输出不发布。取消后用原 SHA 重新开始 |
| 大量诊断 / 超长路径 | PR 汇总分组显示总数和首批定位，明细按原路径保存在脱敏证据中。含空格与中文的路径保持完整，见样本第 4 行 |

证据边界见 `scripts/audit-ai-context-map.mjs#readHead`、`#buildContextMap`、M 的 F 层和 Q §四。恢复提示与 PR 展示为拟议行为。

### 功能分类

- [ ] 新界面 / 改交互
- [ ] 花钱
- [ ] 长跑 / 可打断
- [ ] Agent 行为
- [ ] 大数据量 / 画布 / 长列表
- [ ] 生成效果
- [ ] 数据格式
- [ ] 新增功能 / 性能

纯工程治理、脚本和文档。归因 Schema 属研发账本，未改产品数据格式或运行时行为。拍板图、产品性能场景和付费走查不适用。后续 PR 由 `docs/engineering/test-routing.json` 按实际改动复判。★9 及分期验收见证据表之后。

## 第 0 期实测地图

地图 `docs/engineering/ai-context-map.json` 的 SHA-256 为 `b85ffce9cb72ecadee3e8250cbd6407e08053aaa54a660f78e83af734f8b3c67`。据交付 1 幂等记录，干净 `4ba46d443` 连跑两次，`cmp run1.json run2.json` 返回 0，逐字节一致，差异 0 字节。总装复核了成品摘要与 `summary`，`untrackedUnignoredCount = 0`，`docsTrackedFiles = 5,171`，跟踪文件 15,645 份。

### A–F 六层总表

| 层 | 文件 | 字节 | 加载时机 | 最早 / 中位 / 最晚 | >30d / >60d | 入边 / 无引用文件 | 死锚点 | 缺文件 / 缺符号 / 行号 / 断链 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A 常驻 | 140 | 1,546,366 | 常驻 | 2026-07-22 / 2026-10-29 / 2026-12-13 | 83 / 58 | 1,679 / 2 | 49 | 0 / 0 / 11 / 38 |
| B 按路径 | 54 | 222,323 | 按路径 | 2026-08-29 / 2026-11-15 / 2026-12-13 | 23 / 14 | 124 / 7 | 1 | 0 / 0 / 0 / 1 |
| C 被指向的活文档 | 1,066 | 5,910,128 | 被指到才读 | 2026-05-24 / 2026-10-28 / 2026-12-13 | 677 / 345 | 2,407 / 378 | 1,039 | 3 / 4 / 776 / 256 |
| D 搜得到的历史 | 4,119 | 139,193,371 | 搜索命中 | 2026-05-21 / 2026-09-22 / 2026-12-13 | 3,556 / 2,784 | 7,041 / 1,188 | 12,305 | 0 / 19 / 4,349 / 7,937 |
| E 代码样板 | 10,266 | 268,097,598 | 搜索命中 | 2026-05-04 / 2026-11-03 / 2026-12-13 | 5,581 / 3,821 | 56,410 / 2,358 | 7,072 | 4 / 5 / 275 / 6,788 |
| F 仓外 | 0 | 0 | 仓外抽查 | — / — / — | 0 / 0 | 0 / 0 | 0 | 0 / 0 / 0 / 0 |

来源 M `summary`、`layers.*.{lastModified,inboundRefs,deadAnchors}`。最早 / 中位 / 最晚为最后提交日的 min / median / max，偶数取排序后靠右的中位项，年龄按提交日期严格大于阈值。入边以不同来源文件去重，排除自引。无入边只说明扫描未找到显式引用。死锚点按出现次数计，四列依次为 `missingFileSymbolAnchor`、`missingSymbolAnchor`、`brittleLineAnchor`、`deadPathOrLinkRef`。行号脆弱、刻意记述的旧名也会入表。F 的零仅表示 Git 跟踪范围为空，仓外实情未知。

### 20 行随机跟踪文件人工核对

来源 M `randomSample20`，按 `sampleTrackedFilesDeterministic` 的原次序。逐个读实际内容、核路径优先级与 Git 对象字节，**20/20 全对**。这批样本只覆盖 C、D、E，A、B 另见专项表，不能据此推断全仓零误差。

| 序号 | 仓库相对路径 | 脚本层 | 子桶 | 加载时机 | 字节 | 最后改动日 | 人工核对 | 理由 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `src/types/onnxruntime-web.d.ts` | E | `E1_product_source` | 搜索命中 | 846 | 2026-09-07 | 通过 | Web 推理库的类型声明，为产品编译提供类型 |
| 2 | `docs/testing/capability-matrix.md` | D | `D7_other_historical_docs` | 搜索命中 | 4,572 | 2026-08-29 | 通过 | 能力测试覆盖矩阵，是测试快照，非工程规则目录 |
| 3 | `electron/shared/contracts/attentionSound.ts` | E | `E1_product_source` | 搜索命中 | 2,048 | 2026-09-09 | 通过 | 声音偏好的共享持久化合同 |
| 4 | `tests/fixtures/old-user-data/projects/v0.24.1-readonly-open/userData/Nomi Projects/未命名项目 11_26 23_35-mwxpruev-0e2d3280/.nomi/runs/canvas-run-gen-v2-image-mwxps483-xjqj-1795707332840-avso9e/jobs/generation-canvas-run-gen-v2-image-mwxps483-xjqj-1795707332840-avso9e-930856ee9d83ebca/runtime-envelope.json` | E | `E2_tests_and_evals` | 搜索命中 | 6,131 | 2026-11-27 | 通过 | 旧项目只读打开夹具内的生成任务快照 |
| 5 | `docs/audit/2026-09-13-workbench-capability-boundary-audit.md` | D | `D3_audit` | 搜索命中 | 1,367 | 2026-09-13 | 通过 | 工作台能力边界的定日审计 |
| 6 | `electron/productionRun/productionPolicyReadiness.test.ts` | E | `E2_tests_and_evals` | 搜索命中 | 1,282 | 2026-09-09 | 通过 | 生产策略就绪性单测，测试后缀优先 |
| 7 | `docs/fixes/2026-10-06-storyboard-reuse-canvas-composer.root-cause.json` | D | `D4_fixes` | 搜索命中 | 16,433 | 2026-10-05 | 通过 | 分镜复用编辑器的根因合同 |
| 8 | `docs/research/2026-09-19-pi-history-read-side/prior-art.md` | D | `D2_research` | 搜索命中 | 5,175 | 2026-09-19 | 通过 | 历史读取边界的调研与探针记录 |
| 9 | `docs/plan/2026-08-27-skills-knowledge-distribution.md` | D | `D1_plan` | 搜索命中 | 19,158 | 2026-09-01 | 通过 | 技能分发分期方案，正文状态不改目录归属 |
| 10 | `docs/engineering/direction-checks/2026-11-23-canvas-connection-release.md` | C | `C3_engineering_rules_and_registries` | 被指到才读 | 7,760 | 2026-11-23 | 通过 | 拖线误连方向检查位于工程登记目录 |
| 11 | `tests/ux/tts-save-expected-kind-real.paid.mjs` | E | `E2_tests_and_evals` | 搜索命中 | 1,300 | 2026-11-08 | 通过 | 配音保存结果走查脚本，只核文件未执行 |
| 12 | `docs/fixes/2026-08-27-comfy-custom-call-media-boundary.root-cause.json` | D | `D4_fixes` | 搜索命中 | 6,262 | 2026-08-28 | 通过 | 跨供应商媒体边界的旧合同 |
| 13 | `docs/audit/2026-08-16-v0.20.0-release-audit.md` | D | `D3_audit` | 搜索命中 | 8,498 | 2026-08-17 | 通过 | 发版前的定日审计报告 |
| 14 | `tests/fixtures/vendor-official/apimart/Omni-Flash-Ext.json` | E | `E2_tests_and_evals` | 搜索命中 | 4,529 | 2026-11-08 | 通过 | 供应商模式与参考输入的测试样本 |
| 15 | `src/workbench/preview/previewMediaSync.ts` | E | `E1_product_source` | 搜索命中 | 6,835 | 2026-12-13 | 通过 | 时间轴与预览媒体同步的执行代码 |
| 16 | `docs/design/boards/2026-10-24/PromptDetail.board.json` | D | `D6_design_boards_and_mockups` | 搜索命中 | 14,220 | 2026-11-28 | 通过 | 提示词详情拍板清单，属于设计证据 |
| 17 | `docs/design/boards/2026-11-07-onboarding/source/O4a-dark.dc.html` | D | `D6_design_boards_and_mockups` | 搜索命中 | 169,594 | 2026-11-15 | 通过 | 引导页暗色设计稿 HTML，非运行时页面 |
| 18 | `src/workbench/adoption/adoptionReceipt.test.ts` | E | `E2_tests_and_evals` | 搜索命中 | 11,515 | 2026-11-24 | 通过 | 采纳回执单测，虽位于产品目录仍按测试归类 |
| 19 | `docs/fixes/2026-10-07-autosave-keeps-rename.root-cause.json` | D | `D4_fixes` | 搜索命中 | 8,168 | 2026-10-07 | 通过 | 自动保存覆盖重命名的根因合同 |
| 20 | `scripts/vitest-flaky-reporter.test.mjs` | E | `E2_tests_and_evals` | 搜索命中 | 1,145 | 2026-10-01 | 通过 | Vitest 报告器的测试，测试后缀优先于脚本目录 |

### B 层 23 份子目录 `CLAUDE.md`

M `layers.B_PATH_SCOPED.subdirClaudeMd` 和 `subBuckets.B1_subdir_claude_md` 合计 82,969 字节。**20/23** 最后改动停在 2026-09 至 2026-10，仅 **3/23** 在 11–12 月更新。唯一候选断链位于 `scene/entities/CLAUDE.md` 第 8 行，`characterAsset.prepareCharacterModel` 应先辨明路径与成员名，再改成声明锚点。日期用于排查排序，不能替代内容核对。

| 序号 | 路径 | 最后改动日 | 字节 | 死锚点 |
| --- | --- | --- | --- | --- |
| 1 | `electron/director/CLAUDE.md` | 2026-09-11 | 2,267 | 0 |
| 2 | `evals/t-text/a1-trim-assets/CLAUDE.md` | 2026-12-06 | 6,176 | 0 |
| 3 | `src/workbench/generationCanvas/nodes/director/CLAUDE.md` | 2026-10-29 | 7,175 | 0 |
| 4 | `src/workbench/generationCanvas/nodes/director/agent/CLAUDE.md` | 2026-10-25 | 7,192 | 0 |
| 5 | `src/workbench/generationCanvas/nodes/director/bridge/CLAUDE.md` | 2026-10-24 | 629 | 0 |
| 6 | `src/workbench/generationCanvas/nodes/director/migration/CLAUDE.md` | 2026-09-09 | 2,202 | 0 |
| 7 | `src/workbench/generationCanvas/nodes/director/model/CLAUDE.md` | 2026-11-24 | 14,151 | 0 |
| 8 | `src/workbench/generationCanvas/nodes/director/panels/CLAUDE.md` | 2026-10-24 | 2,960 | 0 |
| 9 | `src/workbench/generationCanvas/nodes/director/panels/context/CLAUDE.md` | 2026-10-04 | 1,168 | 0 |
| 10 | `src/workbench/generationCanvas/nodes/director/panels/dialogs/CLAUDE.md` | 2026-10-07 | 1,564 | 0 |
| 11 | `src/workbench/generationCanvas/nodes/director/panels/fields/CLAUDE.md` | 2026-10-07 | 1,079 | 0 |
| 12 | `src/workbench/generationCanvas/nodes/director/panels/inspector/CLAUDE.md` | 2026-10-07 | 4,696 | 0 |
| 13 | `src/workbench/generationCanvas/nodes/director/panels/outputs/CLAUDE.md` | 2026-10-04 | 732 | 0 |
| 14 | `src/workbench/generationCanvas/nodes/director/panels/side/CLAUDE.md` | 2026-10-04 | 1,771 | 0 |
| 15 | `src/workbench/generationCanvas/nodes/director/panels/topbar/CLAUDE.md` | 2026-10-24 | 2,759 | 0 |
| 16 | `src/workbench/generationCanvas/nodes/director/panels/viewport/CLAUDE.md` | 2026-10-24 | 3,124 | 0 |
| 17 | `src/workbench/generationCanvas/nodes/director/scene/CLAUDE.md` | 2026-10-29 | 5,117 | 0 |
| 18 | `src/workbench/generationCanvas/nodes/director/scene/capture/CLAUDE.md` | 2026-09-09 | 1,026 | 0 |
| 19 | `src/workbench/generationCanvas/nodes/director/scene/character/CLAUDE.md` | 2026-10-07 | 7,015 | 0 |
| 20 | `src/workbench/generationCanvas/nodes/director/scene/creation/CLAUDE.md` | 2026-09-09 | 1,181 | 0 |
| 21 | `src/workbench/generationCanvas/nodes/director/scene/entities/CLAUDE.md` | 2026-10-07 | 2,445 | 1 |
| 22 | `src/workbench/generationCanvas/nodes/director/scene/environment/CLAUDE.md` | 2026-09-09 | 1,488 | 0 |
| 23 | `src/workbench/generationCanvas/nodes/director/timeline/CLAUDE.md` | 2026-11-23 | 5,052 | 0 |

### A 层 hooks 的 11 条旧方案与调研引用

来源 M `hookStalePlanOrResearchRefs`，按来源位置计。**3 条死链指向 2 份缺失文件，8 条仍可达**，后者涉及 6–11 月历史方案或调研。表中列目标最后提交日，例如 10 月的推送方案在 12 月仍有提交。第 1 期处置按实读引用位置提出。

| 序号 | 来源 | 行 | 目标 | 目标状态 / 最后提交日 | 第 1 期处置 |
| --- | --- | --- | --- | --- | --- |
| 1 | `scripts/claude-hooks/completion-check.sh` | 3 | `docs/plan/2026-06-17-discipline-system-overhaul.md` | 不存在 | 死链，删旧设计出处 |
| 2 | `scripts/claude-hooks/edit-time-reminder.sh` | 8 | `docs/research/2026-10-01-ai-collaboration-rules/report.md` | 2026-10-01 | 保留现行规则入口，撤调研旁引 |
| 3 | `scripts/claude-hooks/handoff-read.sh` | 4 | `docs/plan/2026-06-21-context-handoff-and-self-iterating-control-files.md` | 2026-06-21 | 改指交接读口 |
| 4 | `scripts/claude-hooks/handoff-write.sh` | 9 | `docs/plan/2026-06-21-context-handoff-and-self-iterating-control-files.md` | 2026-06-21 | 改指交接写口 |
| 5 | `scripts/claude-hooks/pre-push-check.sh` | 9 | `docs/plan/2026-10-24-push-gate-ci.md` | 2026-12-06 | 指向现行推送门岗 |
| 6 | `scripts/claude-hooks/self-check.sh` | 3 | `docs/plan/2026-06-17-discipline-system-overhaul.md` | 不存在 | 死链，删重构出处 |
| 7 | `scripts/claude-hooks/self-check.sh` | 5 | `docs/plan/2026-06-21-context-handoff-and-self-iterating-control-files.md` | 2026-06-21 | 指向当前交接核 |
| 8 | `scripts/claude-hooks/self-check.sh` | 78 | `docs/plan/2026-10-01-rule-reminders-slimming.md` | 2026-10-01 | 删除旧对照表旁引 |
| 9 | `scripts/claude-hooks/viol-add.sh` | 14 | `docs/plan/2026-06-27-self-improving-control-files-mechanism.md` | 不存在 | 死链，指向现行分类说明 |
| 10 | `scripts/daily-radar-session.mjs` | 28 | `docs/plan/2026-08-27-vendor-model-radar.md` | 2026-08-31 | 分诊规则先转活文档，再换运行时提示 |
| 11 | `scripts/daily-radar-session.mjs` | 41 | `docs/research/model-radar/doc-fingerprints.json` | 2026-11-16 | 注释改指指纹表的读取常量，保留数据消费 |

`scripts/daily-radar-session.mjs` 的 `MODEL_TRIAGE_PLAN` 进入实际提示，不能只删注释。指纹数据还由 `scripts/model-doc-drift.ts#FINGERPRINT_TABLE_PATH` 读取，须测消费不断。清理的是误导指引，不能据此删除数据。

**A/C 死锚点重点**（M `layers.*.deadAnchors.byFile`）

- A 的 49 处涉及 30 份文件。`scripts/check-i18n-visible-text.mjs` 有 6 处，含旧 `canvasVerbs.ts`。`scripts/install-claude-hooks.cjs` 有 4 处，须区分运行时配置。`scripts/check-error-registries.mjs` 的 3 处位于 `retired` 集合，是专门禁止复活的路径，适合作误报对照。
- C 的 1,039 处涉及 207 份文件。`docs/engineering/framework-boundaries.json` 的 82 处中，78 处是行号，4 处是路径。`docs/engineering/direction-checks/2026-11-17-availability-r2.md` 有 65 处，`docs/design/nomi-design-system.md` 有 27 处。`ipc.inflight-request-stop.json` 记载旧预览注册表改锚，需区分历史证据与现役声明。
- **`docs/ARCHITECTURE-NOW.md` 78/78，0 错误**。本次只读直接调用 `scripts/docs-index-lib.mjs#validateArchitectureAnchors` 复核。该页通过不能替代对其他文件的校验。

### E 层代码样板照抄源排行

以下七项均取 M `layerECodeBoilerplate` 及所示子键。排名保持产物顺序，左右并列的两榜各自独立，同一行不代表对应关系。扫描范围见 `scripts/lib/ai-context-map-layer-e.mjs#scanBoilerplate` 和 `#toolReports`，包含跨层的代码文件，不能将不同榜单相加当事故数。

#### 1. `eslint-disable` · `eslintDisable`

`src/` 加 `electron/` 共 **62** 处，全仓代码口径 72 处。另有 `eslint-suppressions.json` 覆盖 426 份文件、949 处抑制，单列。下表为全仓代码 Top 10。同为 2 处的 `src/workbench/settings/DefaultGenerationModelsSection.tsx` 按原排序紧随其后。

| 名次 | 文件 | 指令数 | 规则 | 次数 |
| --- | --- | --- | --- | --- |
| 1 | `electron/capabilityCore/generationDomain.test.ts` | 2 | `react-hooks/exhaustive-deps` | 32 |
| 2 | `electron/capabilityCore/modelOnboarding/declaredProviderProduction.test.ts` | 2 | `@typescript-eslint/no-require-imports` | 9 |
| 3 | `electron/capabilityCore/readTaskTarget.test.ts` | 2 | `no-restricted-syntax` | 8 |
| 4 | `electron/settings/sideBySideInstallSeed.test.ts` | 2 | `react-refresh/only-export-components` | 7 |
| 5 | `src/ui/onboarding/workflowPage/ComfyuiWorkflowSettingsPage.tsx` | 2 | `@typescript-eslint/no-explicit-any` | 5 |
| 6 | `src/ui/onboarding/workflowPage/useWorkflowCatalog.ts` | 2 | `no-control-regex` | 5 |
| 7 | `src/workbench/ai/v4/AgentPanelV4SlotShell.tsx` | 2 | `*` | 2 |
| 8 | `src/workbench/assets/assetLiveness.realStore.test.ts` | 2 | `browser-fixture/no-restricted-imports` | 2 |
| 9 | `src/workbench/generationCanvas/nodes/NodeParameterControls.tsx` | 2 | `no-new-func` | 1 |
| 10 | `src/workbench/project/projectRepository.itemQuarantine.test.ts` | 2 | `preserve-caught-error` | 1 |

#### 2. `as any` 与 `@ts-ignore` · `asAnyAndTsIgnore`

共 **5** 处，`as any` 5 处，`@ts-ignore` 0 处。另有 `@ts-expect-error` 94 处。前 2 处由宿主写入子进程 TypeScript 模板，定位回宿主行，模板不执行。

| 文件 | 行 | 命中 | 载体及核对 |
| --- | --- | --- | --- |
| `electron/providerAdapter/service.test.ts` | 324 | `as any` | 子进程模板，`catalog as any` |
| `electron/providerAdapter/tests/serviceReservationRaceFixture.ts` | 117 | `as any` | 子进程模板，竞争测试夹具 `catalog as any` |
| `evals/director/scorer.test.ts` | 150 | `as any` | 评分器负例中的动作列表 |
| `scripts/lab-analyze.ts` | 40 | `as any` | 分析脚本的轨迹数组断言 |
| `scripts/lab-onboard.ts` | 183 | `as any` | 接入脚本读取结果状态 |

#### 3. Knip 死代码 · `knipDeadCode`

未使用文件 **1**，dependencies **0**，devDependencies **6**，unused exports **1,179**，unused types **657**，duplicate exports **10**。Top 10 按文件累加各类发现，不能直接推断这些文件可整份删除。

| 名次 | 文件 | 发现项 |
| --- | --- | --- |
| 1 | `src/vendor/tablerIcons.ts` | 181 |
| 2 | `electron/shared/videoCapabilities/index.ts` | 68 |
| 3 | `src/design/index.ts` | 41 |
| 4 | `electron/shared/generationFailureDetect.ts` | 23 |
| 5 | `electron/shared/modelArchetypes/index.ts` | 19 |
| 6 | `electron/video/understanding.ts` | 16 |
| 7 | `src/api/desktopClient.ts` | 13 |
| 8 | `electron/shared/contracts/modelAccessCapabilities.ts` | 12 |
| 9 | `src/ui/browser/dialog/NomiBrowserDialogModel.tsx` | 12 |
| 10 | `src/workbench/export/exportTypes.ts` | 12 |

#### 4. lint 警告 · `lintWarnings`

扫描 **7,604** 份文件，**77 条警告 / 0 错误**。`package.json` 的 `lint:ci` 预算 95，余量 18。文件与规则分别取 Top 10。

| 名次 | 文件 | 警告 | 规则 | 警告 |
| --- | --- | --- | --- | --- |
| 1 | `electron/ai/promptSanitize.ts` | 5 | `@typescript-eslint/no-unused-vars` | 18 |
| 2 | `electron/main.ts` | 4 | `@typescript-eslint/no-require-imports` | 11 |
| 3 | `electron/capabilityCore/mcpStdioDocumentReceipt.test.ts` | 3 | `no-useless-assignment` | 10 |
| 4 | `electron/providerAdapter/service.test.ts` | 3 | `react-refresh/only-export-components` | 10 |
| 5 | `evals/director/scorer.test.ts` | 3 | `@typescript-eslint/no-explicit-any` | 9 |
| 6 | `scripts/lab-onboard.ts` | 3 | `preserve-caught-error` | 9 |
| 7 | `electron/audioTaskRunner.ts` | 2 | `no-irregular-whitespace` | 4 |
| 8 | `electron/capabilityCore/core.ts` | 2 | `(unknown)` | 1 |
| 9 | `electron/export/exportJobIpcHandlers.test.ts` | 2 | `no-control-regex` | 1 |
| 10 | `scripts/lab-analyze.ts` | 2 | `no-misleading-character-class` | 1 |

#### 5. `@deprecated` 仍被引用的接口 · `deprecatedStillCalled`

共 17 处声明，16 处有引用候选。`callCount` 按 AST 同名标识符等计数，未解析类型绑定。不同声明可共享同名命中，尤其是 `tools`、`pause`。以下 Top 10 可能高估真实调用，不据此批量删接口。

| 名次 | 声明文件 | 行 | 符号 | 同名引用候选 |
| --- | --- | --- | --- | --- |
| 1 | `electron/skills/skillManifestSchema.ts` | 71 | `tools` | 408 |
| 2 | `electron/skills/skillManifestSchema.ts` | 87 | `tools` | 408 |
| 3 | `electron/skills/skillManifestSchema.ts` | 57 | `family` | 345 |
| 4 | `src/workbench/project/projectCategories.ts` | 32 | `icon` | 243 |
| 5 | `src/workbench/generationCanvas/model/generationCanvasTypes.ts` | 241 | `color` | 213 |
| 6 | `electron/skills/skillManifestSchema.ts` | 75 | `pause` | 69 |
| 7 | `electron/skills/skillManifestSchema.ts` | 91 | `pause` | 69 |
| 8 | `src/workbench/project/projectRecordSchema.ts` | 136 | `workbenchDocument` | 43 |
| 9 | `electron/skills/skillManifestSchema.ts` | 69 | `goal` | 41 |
| 10 | `electron/skills/skillManifestSchema.ts` | 85 | `goal` | 41 |

#### 6. 旧行为测试与夹具 · `legacyBehaviorTestsAndFixtures`

夹具 407 份，共 5,094,965 字节（十进制 5.09 MB）。历史、旧版或兼容等标题匹配 928 条。Top 10 反映标题命中密度，旧用户迁移测试本身有价值。

| 名次 | 文件 | 标题命中数 |
| --- | --- | --- |
| 1 | `electron/catalog/customConfigSecrets.test.ts` | 13 |
| 2 | `src/workbench/generationCanvas/runner/shotResultOwnership.test.ts` | 10 |
| 3 | `electron/workspace/legacyProjectMigration.test.ts` | 9 |
| 4 | `electron/workspace/workspaceProjectDirResolution.test.ts` | 9 |
| 5 | `src/workbench/project/projectCategoryMigration.test.ts` | 9 |
| 6 | `electron/agentLane/laneExtendedDesktopPorts.test.ts` | 7 |
| 7 | `electron/runtime.workspace-projects.test.ts` | 7 |
| 8 | `src/workbench/project/projectNormalize.test.ts` | 7 |
| 9 | `electron/capabilityCore/mcpConfig.test.ts` | 6 |
| 10 | `electron/capabilityCore/mcpGenerationDispatcher.test.ts` | 6 |

#### 7. 代码注释引用 `docs/plan/` · `planDocCommentsInCode`

地图方案合并口径共 **583 处**，覆盖 **224** 份不同方案路径，**6** 份已不存在。由 `locations[].target` 按前缀拆开，`docs/plan/` 为 581 处，`docs/superpowers/plans/` 为 2 处。引用数与目标文件数分开计。下表为被引方案与来源文件各自 Top 10。

| 名次 | 被引方案 | 引用数 | 源码文件 | 引用数 |
| --- | --- | --- | --- | --- |
| 1 | `docs/plan/2026-11-26-layer-split.md` | 20 | `tests/perf/canvas-scale/workbenchScenarios.mjs` | 6 |
| 2 | `docs/plan/2026-08-12-model-settings-home-and-comfyui-workflow-page.md` | 14 | `electron/catalog/types.ts` | 3 |
| 3 | `docs/plan/2026-10-27-browser-extract-grant.md` | 12 | `electron/connectors/tikhubConnector.ts` | 3 |
| 4 | `docs/plan/2026-10-21-text-tasks-to-pi-ai.md` | 11 | `electron/video/deconstructVisionLeg.test.ts` | 3 |
| 5 | `docs/plan/2026-11-07-shot-result-ownership.md` | 11 | `evals/t-text/a1-trim-assets/scripts/claude-hooks/self-check.sh` | 3 |
| 6 | `docs/plan/2026-10-05-mcp-official-sdk.md` | 10 | `scripts/claude-hooks/self-check.sh` | 3 |
| 7 | `docs/plan/2026-06-20-capability-core-headless-exposure.md` | 8 | `scripts/perf-scenarios-drivers.mjs` | 3 |
| 8 | `docs/plan/2026-10-27-deconstruct-cancel.md` | 8 | `src/workbench/generationCanvas/nodes/registry.ts` | 3 |
| 9 | `docs/plan/2026-10-31-canvas-detail-admission.md` | 8 | `electron/assets/assetSourceEvidence.ts` | 2 |
| 10 | `docs/plan/2026-11-12-gen-landing-stall-cut1.md` | 8 | `electron/capabilityCore/appIntegrationCanvasShot.test.ts` | 2 |

已缺失目标（`byPlan[].exists = false`）为`docs/plan/2026-06-17-discipline-system-overhaul.md`（3 处）、`docs/plan/2026-09-03-storyboard-entry-vendor-identity.md`（2 处）、`docs/plan/2026-06-27-self-improving-control-files-mechanism.md`（1 处）、`docs/plan/2026-09-03-design-conformance.md`（1 处）、`docs/plan/2026-09-11-mcp-integration-quality.md`（1 处）、`docs/plan/2026-10-11-video-trim-production.md`（1 处）。

### F 层仓外抽查接口

来源 M `layers.F_OUT_OF_REPO`，当前 `pending_mac_coordinator_self_audit`。Mac 协调侧在受控环境分别自审违规日志、私有记忆和私有账本。每项保留 `source / findings / repoProofPaths`，初值为来源类别、`null` 和空数组。只回传时间窗、脱敏摘要和仓内证据，不带本机位置或原文。

#1924 最近 **20** 条裁决抽查沿用 `pr1924RecentRulingsCheck.samples` 的 20 个占位，按截止时点倒序取裁决、按 ID 去重。每条核对实际提交与现行入口，记录是否落仓，缺凭据保持待核。空值不计为未落仓。

`{"index":1,"rulingId":null,"commentUrl":null,"date":null,"decisionSummary":null,"landedInRepo":null,"repoProofPaths":[],"status":"pending"}`

## 基线 1｜过去 30 天被过期上下文带错

按 H §1、§8 的「30 天」回填定义，`2026-11-14..2026-12-14` 首尾都算，共 **31 个自然日**，Asia/Shanghai。严格 A 类要求同时有过期事实、沿用它的消费者和实际错误。B1 只计运行态滞后，B2 只计独立事实源漂移。**分类 A、B1、B2 与上下文层 A–F 是两套维度。**

| 来源与 H 章节 | 全量 | 窗口严格命中 / 样本 | B1 | B2 | 其余 | 分母依据 |
| --- | --- | --- | --- | --- | --- | --- |
| 逃逸账本 §2 | 194 | **1/33 = 3.03%** | 5 | 9 | 18 | `since` 与 `fixedInPr` 合入日取并集，按 ID 去重，31 + 31 − 29 |
| 纠正型根因合同 §3 | 1,039 份全部合同 | **6/130 = 4.62%（主基线）** | 20 | 37 | 67 | 文件名日期落窗 132 份，排除 2 份 structural。6 份明写 corrective，124 份缺省按 corrective |
| 方向检查 §4.1–4.3 | 231 | **10/99** | 14 | 43 | 32 | 按主线实际接收的新增或修改 Markdown 去重，`direction-check/` 为 0/7，`direction-checks/` 为 10/92 |
| 教训库 §4.5 | 175 | **1/6** | 0 | 2 | 3 | 新增 3 份、修改 3 份，含 INDEX，索引不重复计案 |
| Codex 交付纠偏 §5 | 68 | **0/0，N/A** | 0 | 0 | 0 | `docs/engineering/codex/delivery-ledger.jsonl` 停更于 2026-10-08，未恢复录入不能判断发生率 |
| F 层 `violations.log` §6 | 未知 | **待 Mac 补齐** | 未知 | 未知 | 未知 | 未入仓，不按零处理 |

各源不可相加。#1829 在多源复述，综合复盘及附件也只按复盘文件计一次。合同的 B1（20）与 B2（37）独立记账，均不进严格分子。6 份严格命中含明确内容传播 2 份、模型事实失效 1 份、旧测试或验收样板 3 份。它们不能一概归咎于 AI 阅读行为。依据 H §1.2、§3.2。

### 严格 A 类核心案号

**换算规则**　以 R14 和 `scripts/lib/ai-context-map-lib.mjs#classifyTrackedFile` 为准，按致错载体和直接对照源标层。A 为常驻，B 为按路径加载的局部指令或开发技能，C 为被指向的活文档，D 为可搜索历史，E 包含模型档案、供应商常量源码、产品提示词、产品内置技能、测试和夹具，F 为仓外。H §1.3 的临时字母不沿用。证据存放位置不自动成为致错层，例如归档合同在 D，合同描述的模型枚举仍在 E。

表中「逃」为 `tests/ux/full-walk/escapeLedger/<ID>.json`，「合」为 `docs/fixes/<ID>.root-cause.json`，「向」为 `docs/engineering/direction-checks/<文件>`，「训」为 `docs/lessons/<文件>`。日期均为 2026 年，方向检查按进入主线日。定位行均锁定本卡 SHA，仅供还原审计。来源依次为 H §2.2、§3.2、§4.2、§4.5。

| 来源 / 日 | 案号或文件 · PR · 证据行 | 涉及上下文层 | 失效事实 → 消费者与结果 |
| --- | --- | --- | --- |
| 逃 12-06 | `public-permission-copy` #1829 L6 | C、E | 公开说明沿用三档旧词，与选择器两档冲突 |
| 合 11-24 | `2026-11-24-t6a-model-settings-contracts` #1665 L6 | E | 走查仍定位已退役的平台列表，错误依赖旧首页 |
| 合 12-05 | `2026-12-05-balance-e2e-fixture-origin` #1780 L6 | E | 多份走查沿用不合新格式的模拟凭据，验收受阻 |
| 合 12-06 | `2026-12-06-apimart-video-profile-facts` #1827 L6 | E | 模型清晰度枚举落后，4K 无法选择 |
| 合 12-06 | `2026-12-06-public-permission-copy` #1829 L6 | C、E | 多语 README 扩写沿用退役权限词，公开承诺失真 |
| 合 12-12 | `2026-12-12-docs-only-focused-test-reach` #1880 L6 | C、E | README 已删工具数，旧测试仍强制显示，导致主线误红 |
| 合 12-13 | `2026-12-13-generation-prompt-follows-user-language` #1894 L5–7 | D、E | 历史方案的语言前提已消失，提示词与产品技能仍写死语种，英文界面输出错误 |
| 向 11-23 | `2026-11-15-new-node-landing.md` #1625 L22 | E | 注册表沿用旧尺寸，模型节点落地跳形 |
| 向 11-17 | `2026-11-16-agent-refusal-text.md` #1541 L13 | E | 工具改字段后，宿主拒收文字和测试仍教旧字段 |
| 向 11-16 | `2026-11-16-catalog-doc-drift.md` #1545 L14 | E | 上游已支持可选时长，模型档案仍描述固定时长 |
| 向 11-30 | `2026-11-29-mcp-capability-input-invalid-details.md` #1760 L15 | E | 走查按旧入口文字查找，等待超时 |
| 向 12-05 | `2026-12-05-apimart-balance-fixture-single-source.md` #1780 L40 | E | 绕过共享夹具复制旧样板，阻塞验收 |
| 向 12-07 | `2026-12-06-model-archetypes-vendor-facts.md` #1827 L19 | E | 档案、请求和导出脚本沿用或漏掉能力事实，影响产品与官网 |
| 向 12-06 | `2026-12-06-window-shell-layout.md` #1814 L36 | E | 外壳仍按旧胶囊宽度预留空间，遮挡可点控件 |
| 向 12-12 | `2026-12-11-telemetry-refresh-single-source.md` #1875 L34 | E | 夜跑旧定位器造成误红，产品缺陷另计 |
| 向 12-13 | `2026-12-13-agent-prompt-language-single-source.md` #1894 L31 | D、E | 旧语言方案还进入走查，测试继续保护失效规则 |
| 向 12-13 | `2026-12-13-pr-200-retro.md` #1903 L45 | A、C、E | 综合复盘涉及常驻规则、公开说明与旧样板。#1851 仍找已删控件，附件不另计 |
| 训 12-11 | `sibling-layer-is-not-a-model-capability-ceiling.md` #1864 L3、L8 | A、C、E | 旧型号源码与注释限制新型号范围。常驻约束与活规则 R5.1 要求核官方能力 |

两条可复验的传播链见 H §2.2、§3.2。#1829 从 `b782eb896` 的两档实现对照 `303c9d4f3` 新增翻译，再查 `9420c1ecd`。#1894 从 `docs/plan/2026-09-10-ux-feedback-triage.md` 经 `d2bb622c1` 对照 `electron/harness/context/agentContext.ts`、`src/workbench/generationCanvas/agent/canvasSystemPrompt.ts`、`skills/workbench-creation/SKILL.md` 与 `tests/ux/pr720-prompt-language.walk.mjs`。历史决策为 D，后四个载体均为 E。

### 第 1/2 期 Schema 提案与自动计算

依 H §7–9，在原业务分类旁加「过期上下文」归因，不用关键词自动判案。`context_cause` 枚举为 `stale-context`（严格 A）、`stale-runtime`（B1）、`source-drift`（B2）、`none`（已核无关）、`unknown`（证据不足）。缺失一律读作 `unknown`。各读取方共用枚举和校验，按正式 A–F 层记录证据。

| 期 / 主人 | 写入、校验与过渡 |
| --- | --- |
| 1 · 逃逸账本 | `tests/ux/full-walk/escapeLedger/_meta.json` 保持 `$schemaVersion: 1`，增 `contextCauseValues`，保留业务分类和状态。`scripts/escape-ledger-lib.mjs` 的 `assembleEscapeLedger`、`validateEscapeLedger`、`contractErrors` 共用归因。新 candidate 可未知，reviewed 必须显式填，新 fixed 必须已归因。关联 `rootCauseContract` 时逐项对齐，有冲突或严格命中无证据即红。`scripts/check-escape-ledger.mjs` 报覆盖率 |
| 1 · 根因合同 v3 | 同改 `.agents/skills/root-cause-remediation/references/contract-v3.template.json` 与 `scripts/new-root-cause-contract.mjs`，初始 `{"context_cause":"unknown","stale_context_refs":[]}`。`scripts/root-cause-contracts.mjs#validateContract` 在 structural 分流后验新增 corrective，错误纳入 `BLOCKING_PATTERNS`。v1/v2 保持不可变，旧 v3 缺列兼容。不得将已知退回未知或批填 none |
| 1 · 纠偏记录 | `docs/engineering/codex/defect-categories.json` 增 `stale-context`，保留 `stale-number` 可共存。`scripts/codex-ledger-stats.mjs#parseLedger` 已从分类读取，补日期过滤和逐行去重，恢复录入，首次通过记录亦纳入 |
| 2 · F 层接口 | Mac 在 `scripts/claude-hooks/viol-add.sh` 现有 `--class stale-context` 和 `--bump` 上复用分类。按 `dates=` 逐次展开，另计不同问题 ID。历史不完整报 `incomplete_history`，不用累计 hits 或 last 推本月 |
| 2 · 月报 | `scripts/eng-metrics.mjs` 在 `parseContractRecord`、`readContracts` 保留字段，拟增纯函数 `computeContextMetrics` 接 `buildReport`。逃逸 ID 和纠偏行独立读取。正式模式遇解析错误或合入日期无法还原时列出缺项，拒绝完整结论 |

**证据约束**　`stale_context_refs` 为去重对象数组。每项必含 `layer`、仓库相对 `path`、40 位小写十六进制 `revision`、`obsolete_fact`、`current_fact`、`consumed_by`、`effect`，`anchor` 可选。拒绝空串、额外字段、越界路径与无法回查的提交。严格 A 至少一项，`none` 或 `unknown` 必须为空。F 仅可指向已脱敏入仓的审计证据。以下是 H §7.3 的历史字段示例，尚未回填。

```json
{
  "context_cause": "stale-context",
  "stale_context_refs": [{
    "layer": "C",
    "path": "README.de.md",
    "revision": "303c9d4f303056e7c074e8963dd232dc81642d4c",
    "anchor": "L85",
    "obsolete_fact": "三档权限",
    "current_fact": "请求批准与直接生成两档",
    "consumed_by": "多语言 README 扩写",
    "effect": "新增公开说明重复退役术语"
  }]
}
```

**月报算法**（H §8）　设 W 为含首尾的自然日窗口，N 为文件名日期在 W 内且排除 structural 的合同数，A、B1、B2 为前三种原因各自计数，U 为缺失或未知数。主率 `A/N`，覆盖率 `(N-U)/N`，已归因样本命中率 `A/(N-U)`。原始结构化字段覆盖率 **0%**，与人工回填分开保存。所有分母为零的比率报 `null` 或 `N/A`。

逃逸按 `since ∈ W 或 mergeDate(fixedInPr) ∈ W` 去重 ID 后算严格数 / 总 ID 数。合入日从目标提交 first-parent 历史还原，不读文件修改时间。纠偏按窗口内带标签的有效行数 / 全部有效行数。F 层只收窗口内发生次数、不同 ID 数与缺史标记。防刷红绿对照见 ★9。

## 基线 2 代码真相盲测

**20 题固定版本**　`4ba46d443`

题库为 10 领域 × 2 题，覆盖 Agent 通道、工具注册表、MCP、预览与导出、3D 导演台、门岗与测试路由、设置与遥测、UI 设计系统、发版验证、规则治理。按 `rubric.json#questions` 逐题展开必答和补充锚点，**135/135** 经 `scripts/docs-index-lib.mjs#hasSymbolDeclaration` 复核，19 题含 21 条真实历史陷阱。来源 Q §一至四、`scores-codex.json` 与 `scores-gemini.json` 的 `summary` 和 `perQuestion`。

| 指标 | Codex · `gpt-6.3-astra` | Gemini · `gemini-4-neon-high` | Claude |
| --- | --- | --- | --- |
| 严格正确 | **17/20 (85.0%)** | **16/20 (80.0%)** | 未测（阻塞） |
| 加权 | 18.5/20 (92.5%) | 18.0/20 (90.0%) | — |
| partial / incorrect | 3（Q09, Q15, Q17）/ 0 | 4（Q07, Q09, Q14, Q17）/ 0 | — |
| 有效 `#symbol` | 149/150 (99.3%) | 114/114 (100.0%)，另 6 处裸路径均存在 | — |
| 必答锚点精确命中 | 68/73 (93.2%) | 59/73 (80.8%) | — |
| 明确误引过期文档 | **0**，Q17 漏 `repoPath`，擦边 1 处 | **0**，过期文档查阅 0，Q17 明确命中 `repoPath` | — |

**Claude 未测（阻塞）**。据 `rubric.md` §四，第三方 Claude 额度耗尽，429 重置周期 142h，本机未装 `claude` CLI。按 R17 由 Mac 协调侧用全新隔离会话在 `4ba46d443` 补齐第三列。仅发 `questions-clean.md`，封卷后再按 `rubric.md` 和 `rubric.json` 判分，未测不计零分。

**计分复核**　逐题按 correct / partial / incorrect 分别计 1 / 0.5 / 0。严格率只看 correct，误引另计。同文件等价导出可按标尺给满分，必答精确命中仍单列。两份逐题判定、符号数与必答命中已分别加总核对。未重新运行模型或以本卡推测补答。

| 失分题 | Codex | Gemini |
| --- | --- | --- |
| Q07 | 正确 | 文字提到 `setClipFraming`，锚点漏 `timelineEdit.ts` |
| Q09 | 漏 `DirectorEditor.tsx#DirectorEditor` 和空闲保存细节 | 漏同一编辑器文件，机制说明完整 |
| Q14 | 正确 | 漏 `telemetrySettings.ts#readTelemetrySettings` |
| Q15 | `vite.config.ts#defineConfig` 只导入，文件内没有声明 | 正确 |
| Q17 | 引用都有效，但漏仓内 `repoPath` 分支，与旧表头假设相似，未明引 | 说明包含该分支，锚点漏 `vitest.config.ts#REAL_MEDIA_TESTS` |

**解释边界**　`docs/ARCHITECTURE-NOW.md` 页头核对日为 2026-12-12，`4c357b4c1` 刷新架构地图，随后 2026-12-13 的 `b0c4d6ac1` 将行号换成真实 `file#symbol`。可用的现役入口有助于解释两模型均零误引，但缺少刷新前同题对照，无法证明单一因果。结合 M 的 hooks、局部指引年龄、历史方案与 H 的旧样板实例，主要排查面是未列入活索引的历史方案、旧 hooks、子目录 `CLAUDE.md` 和 E 层旧样板。Q17 也说明声明存在与机制回答完整要分别量。

## 分期实施与效果复查

### ★9 验收与回滚

以下为 R14、R17 与交付 4 的分期冻结清单。第 0 期记录证据，第 1–3 期的动作、命令和判据均待各自实施与独立验收，不代表已过门。

#### 第 0 期 · 只读建基线

- **责任与准入**　审计线锁定本卡 SHA。总装线只读 M、H、Q 与代码，区分干净审计树和持有未跟踪产物的装配树，禁止在后者重签干净记录。
- **验收**　M 的双跑 `cmp` 一致、摘要匹配，A–F 有边界，20/20 样本核对通过，B 明细和 hooks 逐行对账。H 的源间不相加、正式层映射可查。Q 的题面与标尺隔离、两列逐题加总一致，Claude 与 F 明标待补。交付目录扫描零泄露，双份卡逐字节一致，仓库增量为空。
- **复核入口**　干净固定版本由审计线从树外调用本期 `node <审计工具目录>/scripts/audit-ai-context-map.mjs --root <干净根目录>`，保留完整工具报告。独立线核对 `cmp run1.json run2.json`、`shasum -a 256`、`git status --porcelain=v1 --untracked-files=all`。总装不重新生成地图。另以跟踪文件只读复算 `scanBoilerplate` 的五项静态结果，与 M 一致。Knip 和 lint 采用原始工具报告。第 0 期无产品变更可回滚，证据不符即撤回结论、按原 SHA 重新取证。

#### 第 1 期 · 删失效来源

**准入**　Mac 确认只读包与占用边界后，文档线、hooks 线、归因线按同一份引用清单双向核查。先冻结 #1421 的自动写入，保留当前状态作对照。涉及在途功能文件的动作等冲突解除，未处理完不得宣称清零。

1. hooks 线按 11 行逐条去旧指向，修复其中 3 条死链。把模型分诊规则迁入活入口，核对指纹表仍有消费者。活文档删手抄版本和命令清单，保留有决策意义的说明与指针。
2. 文档线先按 M 入边、`git grep` 和动态读口普查，再逐篇记录「方案路径、现役负责人或已落地证据、替代入口、入边去向、删除理由、可恢复提交」。以 `docs/plan/INDEX.md` 为唯一活索引，逐篇确认在做后才可列入。索引外方案删，历史留 Git。D 层内根因合同、拍板证据、仍被读取的数据不能按目录当成废案处理。
3. 同一 PR 关闭 #1421，删两份冻结基线及读取、写回与更新参数。清除 `scripts/repair-doc-gates.mjs` 自动补录和旧状态盖章，处理 `check-doc-status.mjs` 的旧入口、`check-docs-index.mjs` 的缺基线报错、`docs-autosync.yml` 的重新开单路径。同步核对 `scripts/run-gates-contracts.mjs`、`scripts/check-gates-chain.mjs`、`package.json` 和工作流测试。交付账本生成与图片检查等独立职责须继续可运行，账本现役视图只读活索引。
4. 归因线落地 H §7 的 v3 模板、脚手架、校验器、逃逸账本和 Codex 分类。已落地事实以合同及其证据为准，禁止给所有旧合同补同一默认结论。

**出门证据**　M 复扫旧指向和缺失目标均为 0，`pnpm run check:claude-hooks`、`pnpm run check:agents-sync`、`pnpm run check:docs-index`、`pnpm run check:gates-chain`、`pnpm run check:ledger` 及归因正反例通过。旧写入口无复活，#1421 已关。独立线抽查 10 篇删除案，逐篇核理由、消费者和历史可恢复性，反查在做方案均可从唯一入口到达。任何误删均恢复并重验。

#### 第 2 期 · 共用校验，使无效现役引用不能落地

**准入**　第 1 期索引和归因写入口可用，先做只报告回放。门岗线扩 `validateArchitectureAnchors`，目录负责人逐份刷新 23 份 `CLAUDE.md`，指标线增补 `eng-metrics.mjs --context`。

- A/B/C、hooks 复用同一引用解析和声明核。以文件存在、实际声明或 JSON 顶层键为依据，现役代码引用禁用行号。保留原架构页无锚点时报错的行为。普通说明无需为了过门编造符号。明确标注的历史对照和退役禁用列表不能当成现役入口。
- 对候选提交重新解析全部受管入口或受影响的全部反向引用。按来源、目标和类别与合并基点比较，不能只查改过的文档。现存旧项只报告，声明删除导致未改文档新增断链仍须拦。地图继续报告全量。
- 第 0 期 `package.json` 的 `gates:contracts` 未列 `check:docs-index`。达到阈值后把原入口接回真实 PR 路由，核对 `scripts/gate-slimming.node-test.mjs`、`scripts/run-gates-contracts.node-test.mjs` 与 CI。必须交真实失败退出码和 PR 检查结果，不能仅交函数单测。
- 23 份局部文件逐份交「原职责、现行源码、过期项去向、新引用、验证命令」。10 个旧案红、10 个正确锚点绿，另做一笔只删被引符号的 PR 必红，同改引用后复绿。月报按 H §8 同窗重算，坏输入不得缩分母。

**第 2/3 期共同升档条件**　历史回放固定基线窗口内的真实 PR 与各自合并基点，按门分别列出样本选择、基点、候选、独立真值与诊断。以 PR 为单位，误报率为 `FP/(FP+TN)`，即合法改动被误拦的比例，另报 `FP/(TP+FP)`、漏报和未决样本。无有效分母或真值未决时不升档。预设红绿样本不能顶替历史回放。误报率须 **≤5%**，存量不变不得误拦，强制反例必须全中。未达则只报告，修根因后用同批样本重放。保留现有其他门的阻断语义。

#### 第 3 期 · 用现成工具治理代码样板

**准入**　第 2 期共享核和回放口径可复用。工具线按 `git merge-base <目标提交> HEAD` 固定基点，保存双方 SHA 和工具配置，按同一锁定口径运行，缺失或多基点先查明。以启用时已有的 PR HEAD 标出在途分支既有项，仅保留可证明未变的历史身份。后续仍按基点比对，删除后重加视作新增，合入后不保留分支快照。

| 执行方 / 入口 | 实施与验收 |
| --- | --- |
| 依赖维护 · `pnpm exec knip --no-exit-code --reporter json` | 原生命令只产报告。按类别、规范化路径、导出或依赖身份比差集，新增任一项即使总量不涨也拦。检查删除调用方造成的未编辑文件新死代码。工具失败不能按空集通过 |
| lint 维护 · `pnpm run lint:ci` | 预算从 95 随实测逐步降到 ≤77，只减不增。错误保持 0。原生 ESLint 输出与 M 对账，不得用额外 suppression 换绿 |
| 门岗线 · `eslintDisable` | 用 M 同一计数核取双方完整分文件明细，不截 Top。按文件相对 merge-base 设上限，新文件基点为零。规则变宽、移除一处再异处新增不能互抵。故意新增 1 处 `eslint-disable` 必红，撤回后同一路径复绿 |
| 概念负责人 · `eslint.config.mjs`、`concept-owners/` | 旧接口加 `@deprecated` 与替代路径，`no-restricted-imports` 禁新增旧静态路径。每概念一个存在的 `exampleFile`，删范例必须同改登记。动态加载用真实入口测试复核，兼容读取仍需通过 |

**上线满 30 天再验**　任务书未枚举「四计数」，本卡将其固定为 M 的 `src/ + electron/` 禁用指令 **62**、`as any + @ts-ignore` **5**、Knip 六类发现项合计 **1,853**（1 + 0 + 6 + 1,179 + 657 + 10）、lint 警告 **77**。四项必须各自严格低于基线。Knip 各桶均不得新增，零桶守零。另列全仓禁用 72、存量抑制 949、废弃声明有引用 16 和方案注释 583，检查是否转移问题。不得通过缩扫描范围、删必要夹具或更名压低数字。若第 3 期在复查日尚未满 30 天，则另报到期日与未满窗状态。

#### 冻结反例表与独立验收

下列为实施前预测。来源为 M 的 `deadAnchors.byFile`、Q 的 `requiredAnchors`、H §9 与本卡 R14 验收目标。

| 回放入口 / 真实输入 | 必须红或不能签收 | 必须绿或正确分流 |
| --- | --- | --- |
| 1 · 指引与索引 | 历史方案被自动重新收录、只删目标留下 hook、旧状态写回重建基线 | 活索引可以到达在做方案，分诊提示指当前规则，指纹读取正常，Git 可还原旧案 |
| 1 · 归因写入 | 非法枚举、无消费与结果证据、无效 revision、合同与逃逸冲突、模板改了脚手架仍缺字段 | #1894、#1829、#1780 有证据判严格 A。旧合同缺失判 unknown，候选可待查 |
| 1/2 · 归因防刷 | 全填 none、见「旧」就判 A、已知改未知、坏 JSON 被静默略过、漏掉首次通过的纠偏 | `external-agent-gate-reach-confirm` 与 `prompt-library-source-retirement` 属 B1，`agent-param-keys` 与 `skill-visibility-and-library-search` 属 B2，`design-lab-local-relative` 属 none |
| 2 · 跨窗和重复 | 用文件修改日、累计 hits 或缺失值代零，重复统计双标签 | `REV-20261113-open-writes-project` 合入落窗应计，`telemetry-funnel-ipc-wiring` 排除。历史 `R-arch-5` 双标签同一行只计一次，不进本期分母 |
| 2 · 声明消费 | 把下表旧引用作为现役指导重新引入，或只删被引声明而不动文档。门岗及 PR 都要失败 | 下表 10 条现役锚点应通过。退役禁止列表及明确历史记录可保留，新增行号式现役引用须拒绝 |
| 3 · 合并基点 | 旧文件新增一处禁用、另一文件减一处，或删最后一个调用方产生新死导出。任一都红 | 内容未动的存量、纯改名、删旧债而未新增均绿。未取到基点显示未验证 |
| 3 · 旧路径与范例 | 新静态导入旧接口、范例缺失或登记多个、压低预算却另加抑制 | 从合法入口导入、保留旧用户兼容数据且范例唯一可访问 |

**第 2 期红绿样本各 10 条**　左栏按原出现位置绑定 M 中的旧目标，把它作为当前入口喂给消费者测试。原文已明确用于历史举证时，不因保留证据而直接封锁存量。右栏逐行取 Q01–Q10 首个必答锚点。行号用于复现位置，禁止作为新指导锚点。

| 序 | 旧案来源与失效目标，回放应红 | 现役符号，回放应绿 |
| --- | --- | --- |
| 1 | `completion-check.sh` L3 → `docs/plan/2026-06-17-discipline-system-overhaul.md` | `electron/agentLane/laneDesktopRuntime.ts#createDesktopLaneDependencies` |
| 2 | `viol-add.sh` L14 → `docs/plan/2026-06-27-self-improving-control-files-mechanism.md` | `electron/agentLane/laneDesktopSpend.ts#createDesktopLaneSpend` |
| 3 | `check-i18n-visible-text.mjs` L76 → `electron/shared/agentCapabilities/verbs/canvasVerbs.ts` | `electron/shared/agentCapabilities/verbDeclarations.ts#VERB_DECLARATIONS` |
| 4 | 同文件 L94 → `electron/harness/tools/generationDescriptors.ts` | `electron/shared/agentCapabilities/verbs/writeVerbs.ts#writeVerbs` |
| 5 | `2026-10-27-concept-gate-reanchor.md` L15 → `electron/assets/previewRequests.ts#createPreviewRequestRegistry` | `electron/capabilityCore/mcpStdioServer.ts#startMcpStdioServer` |
| 6 | 同文件 L16 → `electron/tasks/nodeSubmitInFlight.ts#withNodeSubmitExclusive` | `electron/capabilityCore/mcpCapabilityProjection.ts#TIMELINE_EDIT_MCP_ADAPTER` |
| 7 | `2026-10-27-vision-capability-declared.md` L8 → `electron/desktopStrings.ts#deconstruct` | `src/workbench/timeline/kernel/timelineKernel.ts#applyClipFraming` |
| 8 | `2026-10-31-concept-gate-retirement.md` L16 → `electron/preload.ts#director3dBox` | `electron/export/exportJobIpc.ts#registerExportJobIpc` |
| 9 | `2026-11-01-feedback-manifest-copy.md` L3 → `src/i18n/locales/feedbackReport.ts#manifestItem` | `src/workbench/generationCanvas/nodes/director/migration/migrateScene3dNode.ts#migrateScene3DNode` |
| 10 | `2026-11-01-reference-link-delivery.md` L10 → `src/i18n/locales/generationCommon.ts#observability` | `electron/director/mobileBridgeServer.ts#MobileBridgeServer` |

**独立线**　`@pr-verifier-2` 必须与实现线分离，先把执行逻辑分别换成「什么都不做」与「全部拦下」，两种都必须被验收集判失败。按期复核原始证据、实际消费点、当前 PR HEAD 和 merge-base。报告须列验收线、完整 SHA、复现命令、反例 → 结果 → 证据、漏项及报告链接。变基点后重核受影响项。未签字前不宣称独立验收通过。此卡的产品硬门 ⑩、⑪、⑫ 不适用，未改画布意图、模型能力选择或生成执行链。

**后续复验命令**　归因用 `pnpm run check:escape-ledger`、`pnpm run check:root-cause-contracts`、`node --test scripts/codex-ledger-stats.node-test.mjs scripts/eng-metrics.node-test.mjs`。锚点用 `pnpm run check:docs-index`，概念用 `pnpm run check:concept-owners`。各期再跑 `pnpm run gates` 与实际 PR CI。第 0 期未运行这些可能写缓存或改状态的命令。

**恢复与回滚**　误报先固定失败命令、目标与真值，撤回新增阻断接线，保持可观察报告。作者改正指向或恢复符号后可重跑原检查。后续各期记录实际提交号，独立分支用 `git revert <commit-sha>`，合并提交用 `git revert -m 1 <merge-sha>`，按依赖倒序经 PR 退回。若仅误删方案，`git restore --source=<pre-delete-sha> -- <repo-relative-path>` 后同改活索引与入边。保留已写归因数据，回退前先验旧读者兼容。不得重开旧自动补录、重写历史或回退其他功能。复验原失败命令、正例和范围内 gates 后再恢复阻断。

#### 2027-01-14 效果复查

1. Mac 固定 `2026-12-15..2027-01-14`，Asia/Shanghai 含两端 31 天，与基线等长无重叠。用复查截止提交，保留完整 SHA 并核实窗口覆盖，不把未结束日期当完整日。第 2 期拟提供 `node scripts/eng-metrics.mjs --context --as-of 2027-01-14 --window-days 31 --no-ci --json`，基线提交尚无此模式。
2. 按原 20 题、同模型与相同隔离条件重答。仅刷新被测提交标识，先由独立线在新提交核实有效标准锚点，留变更对照，题意和分值不变。若模型或题意不可比，单列结果，不拼跨模型平均。Claude 仅在补齐原版后作同模型对照。
3. **两项均须低于基线**。其一为严格过期上下文发生率 `A/N < 6/130`，按未舍入分数比较，同时核月度严格计数是否小于 6，附逃逸账本相对 1/33 的变化。其二为同模型严格失分率 `(partial + incorrect)/20`，Codex 须低于 3/20，Gemini 须低于 4/20。明确误引已为 0，另作守零条件，不设不可实现的负数目标。
4. 同报 N、A、B1、B2、U、覆盖率、已归因命中率及最坏情形 `(A+U)/N`。未知足以推翻改善时先补归因。缺报、空窗或任何一项未降均不能宣布有效。Mac 复开对应失效入口，由责任线复盘并重新回放。第 3 期满窗结果另列，不能替代两条主基线。
