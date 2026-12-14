# AI 上下文全层治理 · 第 1 期设计卡（改后收敛版）

> 状态：🟢 现役方案（Mac 第二十六轮裁决 `IC_kwDOST9iqs8AAAAByhXjlg` 收窄定稿；只基于 `origin/main`，不含任何已关闭 PR `#1940` 符号）
> 负责人：Coordinator ｜ 结束判据：`1A0` → `1A` → `1B` 三段串行合入，且 `2027-01-14` 复查 PR（不足 30 天顺延 `2027-02-14`）连同本卡一并收口删除

---

## ★ 0. 先查别人（P0 · 只补关键对比）
- **文件级架构/引用边界校验（预留给第 2 期接线校验器评估）**：若第 1A 期「入口 → 注册点」小样 A/B 证明 delta 显著，第 2 期必先评估现成工具（`dependency-cruiser`、`knip`、TypeScript Language Service）代替手写 AST/IPC/Registry 解析器。
- **自描述文档头部契约（代替共享集中索引）**：采用 Markdown 前置/头部字段逐文件自检，替代共享 `docs/plan/INDEX.md`（从源头消除 141 份新增方案争改同一张大表的合并冲突）。

## ★ 1–4. 目标结果、边界、唯一主人与源头无错
- **要保住的用户与工程结果**：在不制造新冲突热点、不靠事后假阳性门岗的前提下，让 AI 编码读取的上下文（根规则、局部 `CLAUDE.md`、架构接线索引、活方案与脚手架规则）**只保留真源、消灭重复/过期指针**，并用硬机制把上下文错误归因到可度量的工程指标。
- **第 1 期唯一原则**：严格基于 `origin/main` 最小增量落盘——所需最小普查与分类函数直接放进 `scripts/docs-index-lib.mjs`，抽样使用一条带固定种子的排序命令（不新建专门统计库）。
- **串行执行纪律**：`1A0` → `1A` → `1B` **严格串行推进**，同一时间只开一条写线，每段由独立线（`pr-verifier-2`）跨模型验收；核过前不动 `1A0` 代码。

---

## Phase `1A0`：归因合同拆分与必填 `context` 字段（最先合）

### 1. 范围
- **`scripts/root-cause-contracts.mjs`（当前 `main` 已达 `909` 行 > `800` 行冻结线）**：按职责拆出焦点分类辅助模块，先将主文件压回冻结线内，再新增 **`context` 必填字段**（合法枚举值显式包含 `未涉及上下文`，从 Schema 源头消灭「漏填却误归为无关」的选择性少报）。
- **联动消费端同步改造**：
  - 逃逸账本（`scripts/escape-ledger-lib.mjs` / `scripts/check-escape-ledger.mjs`）；
  - 违纪记录助手（`scripts/claude-hooks/viol-add.sh`）；
  - 工程度量（`scripts/eng-metrics.mjs#buildReport` 增加 `--context` 口径）；
  - 现有合同校验测试（`scripts/check-root-cause-contracts.mjs` / `scripts/check-root-cause-contracts.node-test.mjs`、`scripts/check-escape-ledger.node-test.mjs`、`scripts/eng-metrics.node-test.mjs`）。

### 2. 判据与测试矩阵
- 必测 4 类样本：
  1. **旧形状（缺 `context`）**：门岗按既定历史/新改分界校验（新增或修改合同缺 `context` 必须拒收）；
  2. **新形状（含合法 `context` 值，含 `未涉及上下文`）**：通过且计数准确；
  3. **错字段 / 非法枚举值**：明确报红并给出可读修复提示；
  4. **零样本保护（0 条含上下文缺陷时）**：`eng-metrics --context` 不除零、不 `NaN`，如实输出 `0`。

### 3. 停点与不碰清单
- **停点**：仅做 `1A0` 合同与度量基础设施，完成后等独立线验收并合入 `main` 再开 `1A`。
- **不碰**：不改 `docs/ARCHITECTURE-NOW.md`、不删 `docs/plan/` 文档、不改任何产品源码（`src/`、`electron/`）或历史已关闭合同无关字段。

---

## Phase `1A`：清理重复事实 + `3–5` 子系统「入口 → 注册点」小样 A/B 实测

### 1. 范围
- **全量清理附录 B & C 重复/过期事实（全部基于 `main`）**：
  - 清理 **11 处钩子**中指向旧方案/失效规则的指针（将仍在跑的规则迁入活文档，**硬保留**运行数据如 `docs/research/model-radar/doc-fingerprints.json`）；
  - 刷新 **23 份子目录 `CLAUDE.md`** 路径作用域说明（修死锚点与过时案例、删手抄依赖版本号与旧方案指针；**硬保留** `evals/t-text/a1-trim-assets/CLAUDE.md` 作为 T-text A1 实验输入基线）；
  - 清理 `C` 层手抄版本表与失效命令（`docs/GLOSSARY.md` 手抄版本、`docs/design/nomi-design-system.md` 旧版本号、`docs/engineering/execution-modes.md` 失效命令等，归拢到 `commands.md` / 单真源）。
- **「入口 → 注册点」小样（不写语法树、IPC、注册表解析器）**：
  - 仅在 `docs/ARCHITECTURE-NOW.md` 与 `scripts/build-capability-index.mjs#buildCapabilityIndex` 选取 **3–5 个代表性子系统** 增加 `入口 → 注册点` 接线列；
  - 仅复用现有声明存在校验（`scripts/docs-index-lib.mjs#hasSymbolDeclaration` / `validateArchitectureAnchors`）；
  - 每条「入口」锚点必须指向真实函数/类/导出契约符号，禁止拿模块顶层结果变量（如 `mcpNodeLauncher.ts` 结果变量或门岗脚本内部变量）当锚点。

### 2. 判据与同快照 3×2 A/B 实测（不设绝对通过阈值）
- **静态卫生门**：`check-docs-index` 中 `validateArchitectureAnchors` 对 `docs/ARCHITECTURE-NOW.md` 全量符号 `0` 错误、手抄版本号/死命令 `0` 残留、`build-capability-index` 仍满足 `DEFAULT_MAX_BYTES = 2500`。
- **双臂对照实验（必须严格控制变量）**：
  - 在**同一 `origin/main` 代码快照**上，**旧上下文臂** 与 **新上下文臂（含清理 + 3–5 子系统小样）** 各跑 **3 次**；
  - **Claude、Gemini、Codex 三模型都跑**，题面不变，同时覆盖 `questions-clean.md` 与 **盲留题库 `Q21–Q30`**（`Q21–Q30` 同样必须跑旧上下文对照臂！）；
  - **报告指标**：输出三模型在必答锚点精确命中率、整题通过数与旧文档误引上的**配对差值与 3 次波动范围**；不预先卡死绝对数字阈值。

### 3. 停点与决策门
- **停点**：1A 合入前须跑完同快照双臂 3×2 数据并交 Mac 协调看配对差值：
  - **若差值显著高于波动**：才在后续第 2 期立项完整接线与校验器（先评估 `dependency-cruiser` / `knip` / TS Language Service）；
  - **若差值不显著**：立刻删掉这 3–5 行的接线小样，不把无收益列留进真源。
- **不碰**：不新增自研 AST/IPC/Registry 解析器；不扩写到全 22 个子系统；不删 `docs/plan/` 现役/历史方案与 `docs/plan/INDEX.md`。

---

## Phase `1B`：机读夹具迁移 + 自描述头部替代 `INDEX.md` + 抽检约 45 篇 + `#1421` 原子退役

### 1. 范围
- **先迁移机读夹具，再删叙事（C.3 原案）**：把仍被测试/脚本直接读取的 `docs/plan/` 或 `docs/audit/` 夹具、表格与素材先迁往 `tests/fixtures/`（如证据 JSON、安装器场景表、eval/L3 素材）并切干净路径引用，确认老测试仍全绿后再删已落地/已废弃方案正文。
- **消除共享索引冲突热点（P0 源头无错）与老文档一次性迁完（★1c）**：
  - **废弃 `docs/plan/INDEX.md` 作为现役身份表**——每份留存文档采用**标准 YAML front matter**（复用仓库已装 `js-yaml` + `zod` / `ajv` 校验 Schema，绝不手写解析器），强制包含 **`负责人`**、**`结束判据`** 与封闭枚举 **`状态`**（`现役` | `保留（被规则引用）`；已落地与已废弃直接删除）；
  - **★1c 同提交迁移 `1129` 份缺头老文档**：删除 `INDEX.md` 的同一个提交里，先按 `INDEX.md` 与文件现状给所有留存老文档机器补全 YAML front matter、再删已落地/废弃文档，令剩下每一份都 100% 通过逐文件阻断门；**严禁出现「无头部就当历史文件放行」的退路分支**。
- **原子删除 `#1421` / `docs-autosync` 机制与冻结基线**：
  - 同提交删除 `docs/plan/INDEX.md`、`.github/workflows/docs-autosync.yml`、`scripts/repair-doc-gates.mjs` / `.node-test.mjs`、`scripts/docs-index-baseline.json`、`scripts/doc-status-baseline.json` 等双冻结基线与补齐机制，并更新门岗链（`scripts/check-gates-chain.mjs` / `scripts/run-gates-contracts.mjs`）恢复文档门为**阻断**且报错自带**一行明确修法**，关闭 PR `#1421`。

### 2. 判据、独立抽检与并行协调规则
- **独立抽检约 45 篇**：拟删名单确定后，由独立线生成公开随机种子，用一条带种子的确定性排序命令抽检 **约 45 篇**（保证当误删率达 5% 时漏检概率 `< 10%`，$(1-0.05)^{45} \approx 9.94\%$），逐篇核实无活规则/未落盘需求遗漏。
- **冲突与合入节奏**：废除事前文件交集冻结；本段合入时机由 **Mac 协调排定**并提前通知在途带方案 PR；推送前合并最新 `main` 按 hunk 解冲突；私仓对拟删路径的引用由 Mac 协调处理（实现线不读）。

### 3. 停点与不碰清单
- **不碰**：绝不手改历史已封存的 `docs/fixes/*.root-cause.json` 事实核心；不删任何 `docs/lessons/` 被现行规则引用条目；本卡自身先按现役方案登记 `负责人` 与 `结束判据`。

---

## ★ 9. 复查与收口验收
- **复查时间门**：`2027-01-14`（合入日期严格以 `delivery:verify-merged` 收据为准；若截至当日有效暴露期不足 `30` 天， conclusions 记为「证据不足」并顺延至 `2027-02-14`）。
- **统计口径**：复查必须同时报告命中率/回归率的 **95% 置信区间**（显式计入泊松小样本噪声，例如 `6/130` 与 `3/130` 的方差重叠），不把单点波动当必然因果；复查完成合入即删除本设计卡。

### 功能分类
- [ ] 花钱（涉及充值 / 计费 / 付费生成 / 配额 / 成本预估）
- [ ] 长跑 / 可打断（导出、多步 agent、批量生图 / 视频、后台任务）
- [ ] 新界面 / 交互流程变更
- [x] 新增功能 / 性能
