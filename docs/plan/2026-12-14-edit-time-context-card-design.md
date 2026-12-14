# 「这块的说明卡」设计卡

> 状态：🟡 提案（待拍板）
>
> 负责人：AI 上下文治理线
>
> 代码基线：origin/main@b40678e8e
>
> 结束判据：编辑时说明卡落地并通过 30 天多源漂移回放双红绿合同、22 份目录 CLAUDE.md 去重收口、周期多副本扫描上线并完成 30 天复查

## ★0 先查别人

推荐用 TypeScript 找同一声明的读写入口，用独立扫描找没有引用关系的副本。两类证据分开呈现。

| 来源 | 做法 | 覆盖范围与缺口 | 对决策的影响 |
|---|---|---|---|
| [TypeScript Compiler / Language Service API](https://github.com/microsoft/TypeScript/wiki/Using-the-Compiler-API) · [door-map](../../scripts/door-map.mjs) · [概念扫描](../../scripts/concept-owners-scan.mjs) | 解析 AST，按符号找定义与引用，枚举读写入口 | 最适合精确区分同名声明。现有门表按标识符找候选，编译器不认识仓内合同 | 复用门表，离线用语言服务核引用。只补概念、根因合同与架构索引之间的关联 |
| [dependency-cruiser](https://github.com/sverweij/dependency-cruiser) 18.2.0 · [.dependency-cruiser.mjs](../../.dependency-cruiser.mjs) | 从模块图检查禁止依赖边 | 可定位越界导入，查不到互不导入的手抄表或 Schema | 周扫复用现有规则，保留依赖方向作为证据 |
| [Knip](https://knip.dev/) 6.45.1 · [package.json](../../package.json) | `dead-code:report` 查未用文件、导出和依赖 | 能找退役残留，两份都在用时看不出分歧 | 标出可删候选，另核仍在执行的副本 |
| [jscpd](https://github.com/kucherenko/jscpd) · [依赖清单](../../package.json) 未安装 | 跨文件比对重复 token 序列，无需导入边 | 能找独立复制，JSX 骨架和测试样板会放大噪声 | 先在 `main` 限定范围、分两档阈值试跑，再决定接入或舍弃。禁止自写克隆检测器 |

`package.json` 声明 `typescript ^5.6.3`、`eslint ^10.4.1`，本地分别解析为 5.9.3、10.4.1。
现有 [编辑提醒](../../scripts/edit-time-reminder.mjs) 已负责触发、去重与出口，保留这一处集成。
出口不新增拦截。编辑不等周扫、不等人工裁定，数据不可用时直接放行。

## ★1 目标与用户结果

开发 Agent 改一个文件时，要能立刻判断该改哪份定义、还有哪些入口受影响、改完跑什么。
每周再从 `main` 补查没人编辑过、也没有登记关系的独立副本。

1. 在 `src/` 或 `electron/` 首次写入受控源码，`PreToolUse` 匹配 `Write|Edit`。
2. 按目标文件反查，随工具结果收到一张按相关性排序的卡。
3. 沿主人和兄弟入口核对同一条规则，优先改共享定义，必要时删独立副本。
4. 读最相关的旧案，核对本次是否又漏了相邻层或嵌套字段。
5. 运行列出的类测试和路径要求的验证，再决定本次改动能否交付。

### 实测基线 · 改模型参数键表

触发文件为 `electron/shared/agentCapabilities/availableModelsSchema.ts`。
在基线工作树直接调用 `decideEditTimeReminder`，取真实文件和登记数据，测返回消息的 UTF-8 字节。

| 首次 Edit 的条件 | 实测 | 四项线索 |
|---|---|---|
| 固定 `hot=false`，隔离普通 `existing-file` 分支 | 索引 1,613 字节，加标题共 **1,815 字节** | **0/4** |
| 实际 `churnFor` 命中 `repeat-fix` | 加方向检查共 2,431 字节 | **0/4** |

两次都列出 `electron/shared/` 下按字母排序的三个无关主人
`canvasReadCompact.ts`、`canvasReadShotTable.ts`、`canvasWrite.ts`，附 6 条通用提示和 `…另有 73 条没列出`。
四项缺失分别为下方样卡的两个兄弟入口、11 月旧案和类测试。

原因在选材。`scripts/build-capability-index.mjs#conceptTouchesFile` 漏读 `write_api` 和 `allowed_consumers`，
也没有按文件反查根因合同。扩大预算只会继续显示同目录条目。

### 期望样卡 · 当前基线再次编辑时

- **主人与联动**　键表归 `electron/shared/agentCapabilities/availableModelsSchema.ts#agentParamShape`。
  输入准入走 `electron/agentLane/laneDesktopInput.ts#parseLaneComposerContext`，
  模型详情走 `electron/shared/agentCapabilities/verbs/readVerbs.ts`。两处共用同一 Schema。
- **旧案**　`2026-12-06-agent-model-option-schema-sync` · 外层已受类型约束，嵌套选项仍漏新键。
  `2026-11-27-agent-param-keys` · 手抄键表落后于控件类型，严格校验拒绝整轮输入。
- **必跑**　`electron/shared/agentCapabilities/agentModelEntryBoundary.class.test.ts` 覆盖两处准入，
  `electron/agentLane/laneDesktopInput.test.ts` 核对输入解析。

### ★1b 连带界面与 ★1c 存量迁移

仅影响开发侧提示和工程报告。无产品界面、创作 Agent 回执、项目、模型、设置或用户数据迁移。
目录说明按 `git ls-files '*/CLAUDE.md'` 盘点，排除根文件，共 23 份、465 行、83,205 字节。
行数按每份文本以换行拆分后相加，含 23 个末尾空段。按 `wc -l` 数换行符为 442。
卡合入后清理导演台 22 份可推导内容。`evals/t-text/a1-trim-assets/CLAUDE.md` 是冻结的 T-text A1 输入，原样保留。

## ★2 谁说了算（唯一主人与真源拼接）

唯一决策出口为 `scripts/edit-time-reminder.mjs#decideEditTimeReminder`。
Claude 侧沿用 `PreToolUse` `hookSpecificOutput.additionalContext` 随工具结果传达，无法阻止当次写入；
**非 Claude 线共用同一内核**：新增只读命令 `node scripts/edit-time-reminder.mjs --file <路径>`，与 `PreToolUse` 钩子共用 `decideEditTimeReminder` 唯一出口，严禁另写第二份选材逻辑。
保留同会话按文件和提醒类别去重、异常退出码为 0 的行为。将热点分支的 `MAX_COMBINED_BYTES = 2560` 扩展到所有输出。

**索引唯一建造者**：倒排索引与门表缓存只由同一个构建函数生成，由两处轻量时机后台调用——`SessionStart` 钩子后台触发一次构建，以及新 worktree 首次 `pnpm install` 后的 `postinstall` 脚本各调同一构建函数；`PreToolUse` 仅读取就绪缓存或走轻量回退，不在编辑热路径冷建全仓索引。

目前 `scripts/edit-time-reminder.mjs#existingFileMessage` 给普通编辑索引加标题，调用方传 `maxBytes: 1800`，不含标题。
`scripts/edit-time-reminder.mjs#newFileMessage` 生成新文件提示。改造后两者与 `--file <路径>` 出口使用同一份排序结果，统一计最终字节。

| 卡片只读的五处真源 | 唯一职责 |
|---|---|
| `docs/ARCHITECTURE-NOW.md` | 取跨层表的路径、IPC 或本地边界、合同和首个验证入口 |
| `docs/engineering/concept-owners/*.json` | 经 `scripts/concept-registry-lib.mjs#loadConceptRegistry` 取概念主人、写口、消费者、禁推导项和对齐测试 |
| `docs/fixes/*.root-cause.json` | 取旧案、共同边界、受影响入口和实际回归测试 |
| `scripts/door-map.mjs#doorsForTargets` | 从源码提取当前读写候选，校正历史路径，复用离线结果 |
| `docs/engineering/test-routing.json#pathRules` | 推导验证类别和证据，复用现有选测函数确定具体目标 |

概念主人决定谁能写。合同说明曾经哪里出错。源码声明和引用决定哪些入口今天还在。
例如 `docs/engineering/concept-owners/agent-lane.composer-context-admission.json#write_api` 包含参数键表，概念主人负责输入准入。
索引、缓存、周报均可从真源重建，禁止维护第六份架构映射或让扫描快照反向决定归属。

手写内容只留工具推不出的坑和判断，每条绑定真实文件及声明，用 `scripts/docs-index-lib.mjs#hasSymbolDeclaration` 校验。
例如 `src/workbench/generationCanvas/nodes/director/agent/attachCameraMoveToTarget.ts#computeAttachCameraMove` 的旧网址只能认出上次挂接的视频，判断当前是否挂好还要核对实际发送的参考和提示词。
声明迁移时同步改锚或删掉失效行。引用点只列文件，不能把导入的名字当成本地声明。

## ★3 源头无错：三项排序卡 + 周期多副本漂移扫描 + `forbidden_derivations` 策略

### 3A 三项共用 2,560 字节

先把路径规范成仓库相对路径，统一分隔符，拒绝越界路径。目录只按完整路径段匹配。
新建、覆盖、局部编辑和热点提醒共用同一选择与排版过程，输出固定三项，空项省略。

#### (a) 唯一主人 + 其他副本位置

替换 `scripts/build-capability-index.mjs#neighbourhoodOf` 主导的字母排序。取证据最强的层，低层只补缺。

| 优先级 | 命中条件 | 显示与取舍 |
|---|---|---|
| Tier 1 | 文件精确命中合同的 `doors[].path`、`scope_paths` 或 `shared_boundaries[].path` | 先取共同边界及同合同其他门，剔除自身。直接门和边界优先于仅在大范围清单出现的文件 |
| Tier 2 | 精确命中 `owner`、`write_api`、`allowed_consumers` 或 `forbidden_derivations` 对应文件 | 返回概念主人及该文件角色。只有符号的禁项先定位实际声明或调用，禁止靠文件名猜 |
| Tier 3 | 架构索引取最长路径前缀，文件项要求全等 | 补跨层接线与合同，目录匹配不能授予写权 |
| Tier 4 | Tier 1、2 都空且预算有余 | 同目录仅留有符号关联的候选。只有目录相同则静默 |

同层按直接边界、共同命中合同数降序，再以规范路径和符号升序打破平局。每个位置只显示一次。
`docs/fixes/2026-11-27-agent-param-keys.root-cause.json#doors` 列出键表文件、`laneDesktopInput.ts` 和 `readVerbs.ts`。
`node scripts/door-map.mjs agentModelEntrySchema` 实查后两处都是读入口。即使合同缺门，也用已核实的声明引用补齐兄弟位置。
区分共享定义的消费者与独立维护的副本。仅凭多门不能认定重复，更不能建议把两处合法入口删掉。

#### (b) 过往 Top 3 问题与根因类

- 以 `scope_paths`、`doors[].path`、`shared_boundaries[].path` 建文件到合同的倒排索引，同一 slug 去重。
- 排序依次按精确文件命中优先、合同日期从新到旧、多门复发优先，最后按 slug 升序。
- 多门按至少两个不同门文件计算，复发读 `recurrence_of`。间接关联只取同一已核实边界，不扩到整个目录。
- 每案一行，留 slug、`problem_type` 对应的故障和 `class_root` 的关键原因。最多三条，禁止复制整段症状或日志。

#### (c) 改后必跑验证

样例合同的 `invariant_owner_layer.tests` 只列 `electron/shared/agentCapabilities/agentModelEntryBoundary.class.test.ts`。

1. 合并命中合同的 `invariant_owner_layer.tests` 与 `regression_tests`，再加命中概念的 `parity_test`。
2. `scripts/pr-judgement-lib.mjs#inferRoutes` 读路径规则推导必交证据。
   `scripts/test-focused.mjs#selectFocusedTargets` 补直接测试及关联运行目标。
3. 在被测版本逐个核实路径存在，去重后先列类测试，再列对齐测试和其他验证。
   `related` 的源码路径只作关联运行参数。路由要求保留，失效测试标缺口，绝不编造测试名。

### 3B 周期多副本漂移扫描

用每周定时任务和 `workflow_dispatch` 取代已关闭的一次性审计脚本。两种触发都只扫 `main`，记录实际 SHA。
初期仅报告，校准准确性期间不阻断合并，不在编辑钩子或会话启动时重跑。

| 信号 | 扫描与处置 |
|---|---|
| 模块关系 | `depcruise` 复用既有禁止边，确认依赖方向。`knip` 标出可能失去消费者的旧实现 |
| 已登记概念 | `scripts/concept-owners-scan.mjs#collectDefinitions` 与门表核对多个声明、绕开写口的入口和未登记副本 |
| 无导入关系 | 限定 `src/`、`electron/` 的非测试源码试跑 `jscpd`。排除生成物，单列 JSX 噪声 |
| 归并 | TypeScript API 核符号身份，按同一主人和候选路径集聚合。无法确认归属时保留未知，交负责人核对 |

**限量试验**　在同一 `main` SHA 固定工具版本，比较最短 50 与 100 token 两档，每档最多复核 20 簇。
按重复长度分层取样，记录独有真阳性、误报原因与耗时。只找到样板或已有信号就舍弃。
若能稳定补出无引用的重复规则，再评估维护成本并决定是否加入依赖。试验结束不留自写替代品。

周报同时产出 JSON 和 Markdown，`drift_clusters[]` 每项结构如下。

| 字段 | 内容 |
|---|---|
| `kind`、`owner` | 重复定义、未登记入口或退役残留，以及核实的主人或未知 |
| `copies[]`、`evidence` | 去重路径，附声明、引用、合同或克隆证据，说明与上次相比新增或消失的项 |
| `action` | 删除残留、改用共享定义、补验证，或保留合法的多个消费者并说明理由 |

**周扫结果只进现有家**：摘要只接入既有工程报告 `scripts/eng-metrics.mjs` 与既有每日雷达，**不新开独立报告页，也不向仓库提交一次性快照**；原始明细仅留 CI 产物。
缺工具、解析失败或扫描超时必须单列「未覆盖」清单，**跑不成绝不报为零漂移**。
独立复制可以绕过导入关系，周扫负责发现这类风险。确认后优先删除分叉，把约束放到同一类型、Schema 或写口。

### 3C `forbidden_derivations` 的投入顺序

基线按非空字段计数，排除概念目录的 `_meta.json`。

| 概念总数 | `write_api` | `read_api` | `allowed_consumers` | `parity_test` | `forbidden_derivations` |
|---|---|---|---|---|---|
| 523 | 523/523 | 0/523 | 363/523 | 274/523 | **44/523 = 8.4%** |

合同共 **1,053** 份，629 份有 `doors`，584 份涉及至少两个不同门文件，814 份有 `invariant_owner_layer.tests`。
缺 `read_api` 仍有实际读入口。禁项为空也无法证明没有副本。拒绝盲填余下 479 份。

- **第一层，读取时自动推导**　覆盖 523 个概念和 629 份带门合同。
  连接 `doors`、`shared_boundaries`、`allowed_consumers` 与门表，推导兄弟位置，不回写 JSON 说明。
- **第二层，改到时再补禁项**　近 60 天至少命中 2 份不同多门合同的概念才入选。
  按复发合同数和 Git 修改频次降序取约 15–25 个，不足不凑数。下次改到时才补机器能识别的绕行符号、种类及理由。
  已消除独立推导路径的概念直接核共享定义，不为覆盖率增添条目。

## ★4 全状态与字节预算退化

| 状态 | Agent 收到什么 | 约束 |
|---|---|---|
| 精确多门命中 | 唯一主人、其他门、最多三条旧案、必跑验证 | 优先保留相关的跨目录入口 |
| 新文件 | 可复用主人、跨层合同和适用验证 | 文件尚不存在，不能虚构已有声明、旧案或同名测试 |
| 热点文件 | `scripts/fix-churn.mjs#directionMessage` 和紧凑卡 | 与 `repeat-fix` 共用 2,560 字节，预留方向检查动作和主人、测试指针 |
| 无关叶文件 | 有直接验证只给验证，否则为空 | 零无关兄弟列表，不填通用库清单 |
| 同会话再次编辑 | 同文件同类已发则静默 | 首次失败不记已发，换会话可再提示 |
| 超长路径或预算吃紧 | 依序去掉 Tier 4、通用提示、Top 1 以外历史、多余兄弟项 | 最后保留稳定主人和测试指针。只按完整条目删减，绝不从符号中间截断 |
| 登记缺失、损坏、缓存失效 | 仅用仍可核实的数据，不能确认就静默 | fail-open，始终 `exit 0`，不阻断编辑 |
| 缓存命中或增量更新 | 当次加载与构建倒排索引合计 ≤ 150 ms | 超时放行。禁止在 `PreToolUse` 内做全仓 `ts.Program` 类型检查 |

按工作树、基线和输入指纹隔离缓存，由 `SessionStart` 后台钩子与新 worktree 首次 `pnpm install` 后脚本经同一索引构建函数写入；登记增删改只更新受影响的键，切换版本禁用旧索引。
冷启动全量建索引、符号解析与克隆扫描移出 `PreToolUse` 热路径。冷、热耗时分报，缓存未就绪时不阻塞等待。
发送前用 `Buffer.byteLength` 量 UTF-8，含标题、换行、方向提醒。序列化后复测，完整输出也须 ≤ 2,560 字节。
方向说明过长先压成动作与复盘入口。连最短完整条目都放不下时宁可静默，记录为回放漏报。

## ★9 验收、目标合同、旧物清理与回滚

### 写代码前冻结 30 天回放清单

Mac 的 37 例多源漂移回放以 `2026-11-27-agent-param-keys` 为首例。37 是待逐案对账的基准，不能由词频推出。
按合同文件名日期取 `2026-11-15..2026-12-15`，两端含当天。基线共 146 份，135 份至少有两个不同门文件。
对这 135 份，将 `problem_type`、`class_root`、`direct_cause`、`symptom`、`prevention` 组成数组做 JSON 序列化，忽略大小写按合同去重。

| 筛选 | 匹配任一子串 | 候选 |
|---|---|---|
| 严筛，重复或手抄 | `duplicat`、`copy`、`copied`、手抄、副本、重复、双轨 | 29 |
| 宽筛，含漂移迹象 | 严筛再加 `drift`、`diverg`、`split`、漂移、分叉 | 52 |

文案和剪贴板也可能命中 `copy`。两档只辅助找案，不能直接当作已确认的多源漂移。
逐案回查 Git 引入提交及实际修复 diff，核实同一事实是否有多个独立写法。合并提交须检查第一父提交。
对照 37 例列出重合、增补、剔除及理由，按实际清单报分母，禁止为凑数替换难例。

回放清单（manifest）每行含合同 slug、修复 SHA、修复前 `fix^1` 完整 SHA、触发文件、预期兄弟入口、旧案和测试。
同时记录当时可见性与证据，固定正例、两版运行参数和清单摘要。独立验收复跑同一清单，不许按输出改答案。

| 同一目标文件的两次修复 | Git 证据与可见性 |
|---|---|
| `2026-11-27-agent-param-keys` | `94c3461d2` 的父提交 `4a8786e95a17f4d9cb191cd8196d964be1ac63a9` 已有两处引用，合同和类测试在修复中才新增 |
| `2026-12-06-agent-model-option-schema-sync` | `2c0ec32ea` 的父提交 `b62d601a3d5ad48228d2c1b5c4bfa3d45cb2ef4a` 已有 11 月旧案和类测试，后案通过 `recurrence_of` 指回前案 |

- **修复前回放**　新旧算法读取同一 `fix^1` 的源码、登记与时点。未来合同和测试只供核对，标为当时不可见，单列数量，不进可召回分母。
- **基线复查**　在 `b40678e8e` 重放首例，四项均已存在。12 月复发前也能用 11 月旧案检验跨次提醒。
  两组分开报告，避免把修复后新增的知识算作事前预防。

### 双红绿目标合同

**什么都不做 = 必红**　旧提醒实测 0/4。当前基线的样卡必须同时给出 `laneDesktopInput.ts`、
`readVerbs.ts`、`2026-11-27-agent-param-keys` 及 `agentModelEntryBoundary.class.test.ts`。
按完整路径或 slug 验证，截断、只报目录或泛称有测试都算漏。其余案例逐对报告变化，**不预设通过率阈值**。

**全部拦下 / 全量倾倒 = 必红**　用 `scripts/claude-hooks/edit-time-reminder.sh` 在隔离工作树验真实 JSON、退出码和去重。
所有输出 ≤ `MAX_COMBINED_BYTES`（2560），所有调用 `exit 0`，不得返回阻断写入的指令，历史始终 ≤ 3 条。
以 `electron/catalog/doubaoTtsCodec.ts` 和 `electron/assets/nativeFileBridge.ts` 为无关叶文件正例。
两者无关兄弟列表必须为 0，后者保留可核实的同名测试。再覆盖新建、覆盖写、热点、损坏登记、超长中文和重复编辑。

| 成对指标 | 同一清单、同一版本输入下的量法 |
|---|---|
| `sibling_recall` | 命中预期兄弟路径数 / 可见预期兄弟路径数 |
| `history_recall` | 命中既往合同 slug 数 / 可见预期旧案数 |
| `test_recall` | 命中测试路径数 / 可见预期测试数 |
| `median_bytes` | 最终上下文字节中位数，静默按 0 计，另校验最大输出 |
| `p95_ms` | 同机从钩子调用到退出的耗时第 95 百分位，另报索引耗时和超时次数 |
| `cache_ready_before_first_edit` | 新工作树第一次编辑前缓存已就绪的比例（核验 `postinstall` + `SessionStart` 唯一建造者实效） |

**回放报告先交再清理**：PR ① 合并前必须把上述 `sibling_recall` / `history_recall` / `test_recall` / `median_bytes` / `p95_ms` 与 `cache_ready_before_first_edit` 的新旧并排数据（含去重分子分母、差值与退步案例）直接贴进 PR 正文；空分母标不适用。独立验收核对找回条目、噪声与耗时，**未见明确收益即停在 PR ①、不开 PR ③**。
周扫另以已知手抄键表和修复后共用 Schema 的两处读入口做对照，核实新增、消失和合法共用的判断。

### 按事情拆 3 个 PR、P1 清理、回滚与 30 天复查

1. **PR ①（说明卡）**：交付 `3A`（含 `node scripts/edit-time-reminder.mjs --file <路径>` 非 Claude 共享只读出口及 `SessionStart` / `postinstall` 唯一索引建造者）+ 冻结 37 例回放清单 + 双红绿验收；**同提交删除旧的同目录字母清单输出路径**；`3C` 高频概念禁项登记随 PR ① 或单独小 PR 交付。合并前先贴完整新旧并排回放报告。
2. **PR ②（周扫）**：交付 `3B` 周期全局多副本漂移扫描（含 `jscpd` 50/100 token 限量试跑的留/舍实证），摘要仅接入 `scripts/eng-metrics.mjs` 与既有雷达，不新开报告页或仓内快照；可独立撤回，扫描故障必报「未覆盖」。
3. **PR ③（22 份目录 `CLAUDE.md` 清理）**：**必须在 PR ① 回放数据出炉并经审阅确认收益后再开**。逐份核对 `src/workbench/generationCanvas/nodes/director/` 下 21 份和 `electron/director/` 下 1 份，删除可生成的成员表、依赖接线、合同和测试清单，只留已校验声明锚定的判断，空文件删除；用 Git 核对 22 份去向及冻结 A1 文件的 blob 未变，根目录说明不动。
4. **回滚与 30 天复查**：PR ① 回归时单次 `git revert` 即恢复原 `edit-time-reminder.mjs`，无需双轨开关。合入后第 30 天由 AI 上下文治理线运行 `node scripts/eng-metrics.mjs --context --no-ci`，用 `--from`、`--to` 对比合入前后各 30 天的 `multi-source-drift` 归因、已分类数及未分类数（`scripts/eng-metrics.mjs#computeContextMetrics` 排除结构性合同，基线 144 份纠正型合同仅 1 份已分类），另按 `recurrence_of` 和共同边界回查同类复发并核对周报处置；未分类不能算零复发，复发未降则重开对应共享边界。

### 功能分类

仅开发工具钩子与文档治理，不变更产品行为。

- [ ] 新界面 / 改交互
- [ ] 花钱
- [ ] 长跑 / 可打断
- [ ] 新增功能 / 性能
