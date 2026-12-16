# 方向检查：为什么带日期的欠账总是到期才被看到

**这一处的全图在哪**：表外（不是生产代码的交接处）。链路是「登记的欠账日期 → 门岗判红 → 协调合并」：三本登记 `docs/engineering/framework-boundaries.json`（`referenceConformanceDebt[].due`、`surface` 里 `verdict: debt` 的 `.due`）、`scripts/framework-boundary-baseline.json`（`debt[].due`）、`docs/engineering/concept-owners/*.json`（`exception_deadlines[].due`）→ 三道门岗 `check:framework-boundary` / `check:framework-surface` / `check:concept-owners` → 协调每次合并前跑的 `scripts/merge-preflight.mjs`。

### 0. 一句话根因

到期日只有「过期那一刻翻红」这一种输出：三道门岗各写一份 `due < today`，到期前一个字都不说，合并前扫描也不读这三本登记，于是每笔欠账都要等 UTC 零点把**所有 PR** 打红才被人看见，看见时唯一来得及的动作就是挪日期。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 981028b49（2026-09-15） | pi 对照、colorMode、ariaLabelConfig 三笔 09-14 到期，09-15 零点起每个 PR 的 Contracts 红；当天挪到 09-22 | 到期前无信号，过期才见，只能挪期 |
| 16a1187da（2026-09-22） | onError / colorMode / ariaLabelConfig 09-21、09-22 到期，又全红；挪到 10-15 | 同上（同三格第二次） |
| d9fc0bbfb（2026-10-01） | 技术栈线整体后移，四笔对照债一起顺延 | 同上（提前挪，但没人把它们排进派工） |
| 37d6e3cb7（2026-12-09） | 自研债 canvasDragDraft 12-07 到期，main 红两天后挪到 2027-01-15 | 同上 |
| 本次（2026-12-16） | xyflow 对照、ReactFlowProps 三格、legacy-spend-ports 12-15 同一天到期，main 从 12-16 起红，所有 PR 推不上去 | 同上（同三格第四次到期） |

### 2. 为什么这一类会一直出现

结构上，「到期」这件事有三本登记、三道门岗、三份各自手写的日期比较（原 `scripts/framework-boundary-lib.mjs:207`、`:300`，`scripts/framework-surface-lib.mjs:237`，`scripts/concept-owners-lib.mjs:333`），但**没有一个地方能回答「接下来两周哪几笔要到期」**。派线的人是协调，协调每天必跑的是合并前扫描，而合并前扫描不读这三本登记——信息不在做决定的人眼前。门岗的唯一输出又是「红」：红在过期当天，落在与欠账无关的 PR 上（时间是触发条件，不是改动），于是唯一来得及做、又能马上解堵的动作是挪日期，欠的事照旧没人排。五次里四次是同一种结局。

三条体验铁律：不适用（这是开发流程的提前量，不碰创作者的参数、入口或点击预期）。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| `ai` / `@mantine/core` / `mcp-server` 三笔对照债 2026-12-31 到期，2027-01-01 零点起 main 再红一次 | 本 PR 后：`DATED_DEBT_TODAY=2026-12-17 node scripts/check-framework-boundary.mjs` 打出三行 `⚠️ [14 天内到期]`；协调 12-17 起在 `node scripts/merge-preflight.mjs <PR>` 的「14 天内到期」段看到同三笔。复查日 2027-01-02：main 的 Quality Gate 若在 01-01 因这三笔变红，说明「看得见」没变成「派了线」，升档 |
| canvasDragDraft 自研债 2027-01-15、legacy-spend-ports 2027-01-31 到期时同样无人提前派线 | 复查日 2027-01-02 / 2027-01-18：合并前扫描的这一段分别出现两笔；过期当天 main 不红 |
| 有人新加一道读到期日的门岗，又手写一份 `< today` | `grep -rn "due < today\|\.due <" scripts --include=*.mjs` 只应剩 `scripts/lib/datedDebts.mjs` 里的 `dueStatus`；出现第二处就是回退 |

### 4. 靶子独立性检查

- 尺子是三道门岗的退出码与 `scripts/lib/datedDebts.node-test.mjs` 的旧案回放（12-15 的五笔在 12-01 跑必须出警告；窗口设 0 必须变红），旧案数据抄自真实登记的字段形状，不读仓库存量。
- 写尺子和写实现是同一条线，所以反证单独跑过：把 `DUE_SOON_WINDOW_DAYS` 改成 0，四份门岗测试 8 条变红（红绿记录随 PR 报告）。
- 没有「修对了反而掉分」的先例；靶子本身（到期即红）一字未改。

### 5. 这一整块归谁（P0）

这一整块：带日期欠账的到期判定与提前量（「今天算过期 / 即将到期 / 还远」由谁说、谁看得见）
归谁：我们唯一的主人 `scripts/lib/datedDebts.mjs:64`（`dueStatus`），合并前那一段 `scripts/lib/datedDebts.mjs:138`（`dueSoonReportLines`）；最接近的成熟做法是 eslint-plugin-unicorn 的 `expiring-todo-comments`（https://github.com/sindresorhus/eslint-plugin-unicorn/blob/main/docs/rules/expiring-todo-comments.md：`[YYYY-MM-DD]` 按 UTC，`date` 选项可往后看，`checkDatesOnPullRequests` 默认 false——到期不打红贡献者的 PR，由维护者负责）
我们哪里绕开了它：我们的欠账写在 JSON 登记里而不是代码注释里，unicorn 那条规则读不到；三道门岗各自手写了 `due < today`（原 `scripts/framework-boundary-lib.mjs:207`、`:300`，`scripts/framework-surface-lib.mjs:237`，`scripts/concept-owners-lib.mjs:333`），本 PR 同一提交删掉，全部改调 `dueStatus`

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 到期了再挪日期 | 每次 main 红 0.5–2 天，所有 PR 卡住 | 会，每笔债每个到期日都会 | 欠的事永远不排；挪期成了常态 | 否 |
| 换一种做法 | 一个共用模块回答「到期状态」；门岗 14 天内到期打 ⚠️ 不判红、过期照旧红；合并前扫描列「14 天内到期的欠账」只警告；`DATED_DEBT_TODAY` 可回放 | 门岗多几行警告；协调每天多读一段 | 只会从「看见了没派线」出现——那是派工的事，复查日能量出来 | 警告被当噪音：用独立标签 `[14 天内到期]`，和常年在打的「[待裁]」「[上游对齐]」分开 | 是 |
| 删掉 | 学 unicorn `checkDatesOnPullRequests: false`：到期只在 main / 定时任务上红，不打红无关 PR | 改了「到期即红」的门岗规则，要协调拍板 | 不会再堵所有 PR，但到期仍可能无人知道，所以要和上一行一起做 | 只在 main 上红，没人看 main 就等于没红 | 本 PR 不做（任务书明令不改到期即红）；已登记进 `docs/engineering/prior-art-candidates.json`，交协调定 |

### 7. 用户要权衡的核心

到期判红照旧，只是提前两周把同一份清单摆在协调合并时必看的地方——换来的是派线有提前量，代价是门岗和合并前扫描多几行黄字。

## 特征测试清单

- `scripts/lib/datedDebts.node-test.mjs`：12-15 旧案 12-01 出警告；窗口 0 不出声；30 天外不出声；过期照旧过期；合并前那一段的文字与读坏登记的降级。
- `scripts/check-framework-boundary.node-test.mjs`、`scripts/check-framework-surface.node-test.mjs`、`scripts/check-concept-owners.node-test.mjs`：原有「过期判红 / 未到期绿」用例全部保留，只改返回形状的读法；各加一条 14 天内到期只警告的用例。
- `scripts/merge-preflight.node-test.mjs`：端到端走 `main()`，本检出登记里有 3 天后到期的债 → 出 ⚠️ 段且结论仍是 ✅。
