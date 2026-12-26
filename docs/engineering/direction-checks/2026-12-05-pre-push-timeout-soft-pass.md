# 方向检查（类根因复盘）：推送前类型检查「超时被当成通过」

> **2026-12-27 换掉：「超时不放行」这一条作废**（第 6、7 节的结论和第 4 节的靶子随之作废；按改动挑类型检查、杀进程归临时目录主人这两样照旧）。
>
> - 现在：只有没跑完、没有一条真红 → 放行，打一行「没跑完，云端会跑完整的，红了照样合不进主线」。有一条真红 → 照旧拦。整个钩子到总时限也一样，期限前跑出的真红还算数。
> - 当初为什么拦：#1799 有一个类型错在本机没查完，漏到了云端。它多花了一轮红，没有进主线，因为合并的门在云端，不在这里。
> - 为什么换：拦的代价算少了。12-26 一晚拦了五次（#2414 两次，换编译器、第一车、CI 提速各一次），五次代码都没错。机器一忙就超时，拦了就要重推，重推让机器更忙。
> - 不走回头路的一点：以前是把没跑完改写成通过、打绿勾。现在状态照实是 124，打的是「没跑完」，拦不拦只由 `scripts/pre-push-contracts.mjs` 的 `formatSummary` 一处定。
> - 哪里绕开了它：推送前那一套只是提前告诉人，云端才是裁判（`scripts/pre-push-contracts.mjs` 末尾自己就这么写）。拿「不知道」去拦，等于让本机的快慢当了裁判。
> - 同类做法：git 自己的说法是推送前钩子非零就中止推送（https://git-scm.com/docs/githooks#_pre_push ），所以非零只留给确实有错的时候。
> - 同一天补的：超时以后有子进程没杀掉，机器越超时越忙。一处是挨个杀时碰到刚退出的就报错跳出，一处是钩子自己被杀时各道门收不到信号；现在起一道门就登记给看守（`scripts/lib/processTree.mjs` 的 `startTreeGuard`），钩子没了就整组清掉。
> - 复查 2027-01-10：看 `git rev-parse --git-common-dir` 下的 `nomi-block-events.jsonl`，只因类型检查或相关测试被拦的次数应当明显少；云端第一轮因这两样红的，两周超过五次就改成先缩小要跑的范围，不改回拦。

**这一处的全图在哪**：表外（推送前与 CI 分工见 `docs/engineering/delivery-and-review.md` 与 `scripts/pre-push-gate-table.mjs`；临时目录归属见 `docs/engineering/concept-owners/delivery.test-temp-roots.json` 与 `docs/engineering/self-written.json` 条目 `test-temp-owner-reclaim`；前序临时目录复盘见 `docs/engineering/direction-checks/2026-10-28-test-temp-reclaim.md`）。

## 0. 一句话根因

`scripts/pre-push-contracts.mjs`（625 行）把「门岗挑选与调度」「被杀子进程的进程树终止与回收编排」「超时判据策略」耦合在同一个文件和同一个热点概念桶里；同时为了掩盖「一旦选中 `typecheck` 即无差别全跑 5 项检查、覆盖 6 份 `tsconfig` 导致冷缓存/高负载超时」的粒度问题，在 `softenTimeout`（以及已按改动选完单测之后的同类 `test:related` 的 `runRelatedTests`）里把超时（`124`）静默改写成了通过（`0`）。

## 1. 归类表：前 3 刀 + 本次第 4 刀 → 直接原因 → 类

（按 `node scripts/fix-churn.mjs scripts/pre-push-contracts.mjs` 命中的概念 `delivery.test-temp-roots` 近 14 天 3 个 fix 提交 + 本次第 4 刀）

| 提交 / 问题 | 直接原因 | 类 |
|---|---|---|
| `667d7fb02`（2026-11-22，`fix(scan-guards): 扫描型守卫按模块登记…`） | 在 `scripts/pre-push-contracts.mjs:149-171` 增补 `derivedScanGuards` 按模块选扫描守卫，选门规则与 runner 调度耦合 | A · 选门策略与调度执行混居 |
| `00cbd46ed`（2026-11-24，`fix(nightly): restore walkthrough and no-key rehearsal startup`） | 在 `scripts/_test-temp.mjs` 增删 4 行增加 `retain`（保留走查证据目录）；因 `terminateAndReclaim` 同挂在 `delivery.test-temp-roots.json` 而计入同一热点 | B · 临时目录清理编排跨文件耦合进门岗 |
| `51bf26916`（2026-11-27，`fix(ux): version driver IPC and reclaim abandoned atomic writes`） | 在 `scripts/_test-temp.mjs` 增删 2 行导出 `ownerIsGone` 供 `uiIpcFile.mjs` 复用；再度因概念共桶推高门岗文件的 14 天修补计数 | B · 临时目录清理编排跨文件耦合进门岗 |
| `#1799` 第 1 版类型漏推（2026-12-05，本次第 4 刀） | 机器负载 35 + 冷缓存下全跑 6 份 `tsconfig` 超 `240s` 触发 `124`，`pre-push-contracts.mjs:182,422-425,551` 的 `softTimeout / softenTimeout` 将 `124` 改写成 `status: 0` 输出 `✅` 放行 `TS2345`；同类路径还有 `pre-push-related-tests.mjs:211-224` 对 `124` 直接 `continue` 保住 `status: 0` | A + C · 检查粒度过粗 + 执行器将未知态 `124` 改判为通过态 `0` |

## 2. 为什么这一类会一直出现

1. **职责混杂导致热点连坐与局部补丁化**：`scripts/pre-push-contracts.mjs` 已达 625 行，同时承担：**选门策略**（`PRE_PUSH_GATES` / `SCAN_TESTS` / `selectGates`）、**杀树后回收临时目录的编排**（`treeGone` / `terminateAndReclaim` / `reclaimNote`，挂在 `delivery.test-temp-roots.json` 的 `write_api`）、以及**非零超时结果的豁免改写**（`softenTimeout`）。只要临时目录主人 `_test-temp.mjs` 演进（`retain`、`ownerIsGone`），就推高概念修补计数并锁死门岗文件；而每次修门岗又只能就事论事加一个特例，从不触及根层拆分。
2. **用「超时漂白」掩盖「检查粒度过粗」**：未按改动文件筛选受影响的 `tsconfig`，冷缓存高负载跑满 5 项全量类型检查超过 `240s` 时，调度层（`softenTimeout` 与同类 `runRelatedTests`）选择把语义相反的 `124（超时未知）` 压成 `0（通过）`。一旦退出码变 `0`，`formatSummary` 与钩子总退出码一律放行（`:475,:616`），结果未知被伪装成了绿勾 `✅`。
3. **三条体验铁律（⑩ ⑪ ⑫）**：不适用（开发期门岗基础设施，非创作者产品界面或模型参数链路；防逃逸尺子挂在 `scripts/pre-push-structure.node-test.mjs` 与 `scripts/pre-push-contracts.node-test.mjs`）。

## 3. 不改结构的话，接下来会冒出什么（可验证预测）

| 预测 | 怎么验证 |
|---|---|
| `scripts/pre-push-contracts.mjs`（实测 `wc -l` 为 625 行）继续叠加特例很快超过 650 行模块拆分参考线（注：`check-file-sizes.mjs:15-19` 只扫 `src`/`electron`，脚本侧靠人工评审看 650/800 线） | `wc -l scripts/pre-push-contracts.mjs` |
| 冷缓存失效或机器高负载下，`softenTimeout` 与 `runRelatedTests` 仍会把超时 `124` 改写为 `status: 0`（打印 `✅`）并把断构建提交放进 CI | 清空 `node_modules/.cache/nomi-typecheck` 后触发 `typecheck` 超时，或向 `softenTimeout` / `runRelatedTests` 注入 `status: 124` 观察返回 `status === 0` |
| 后续 `_test-temp.mjs` / `tempWorkspace.ts` / `_launchApp.mjs` 的任何修复仍会与门岗调度共用 `delivery.test-temp-roots` 热点桶并再次触发 RW | `node scripts/fix-churn.mjs scripts/pre-push-contracts.mjs` |

## 4. 靶子独立性检查

- `scripts/pre-push-structure.node-test.mjs` 中有**两条把错误当正例守护的靶子测试**：
  1. `:555-574`：`test('必红：typecheck 超时 → 推送不被拦（状态 0）…')` 断言 `typecheck.softTimeout === true` 且 `softenTimeout` 把 `124` 改成 `0`；
  2. `:499-511`：`test('必红：假慢测试（永不退出）→ 到上限被终止、不算红…')` 断言 `runRelatedTests` 遇到 `124` 返回 `status === 0`。
- 不先改这两条错靶子，所有让「超时阻断推送」的正确改动都会立刻红；实现时必须先把两条一并反转为「任何门岗（含 `typecheck` 与 `test:related`）超时均保持非零阻断、不允许 `124 -> 0`」。

## 5. 这一整块归谁（P0）

- 这一整块：推送前快速门岗调度与超时的进程树终止/临时目录回收编排（含类型检查与相关测试的超时阻断语义）。
- 归谁：临时目录按进程号归属与回收的自写登记在 `docs/engineering/self-written.json` 的 `test-temp-owner-reclaim`，唯一主人是 `scripts/_test-temp.mjs:1`（`docs/engineering/concept-owners/delivery.test-temp-roots.json`，当前已有 `reclaimAbandonedTestTemp` 在 `:68`，应把进程终止与回收的编排 `treeGone`/`terminateAndReclaim` 一并收敛过去）；6 份 `tsconfig` 清单的唯一正本在 `scripts/lib/typecheckProjects.mjs:3-12`，五项检查定义在 `scripts/typecheck.mjs:26-32`（第 20 行导入清单、第 5 项经 `scripts/check-test-types.mjs:32-33` 覆两份测试工程）；按改动缩窄检查范围与增量的外部标准参考 `lint-staged --diff`（https://github.com/lint-staged/lint-staged#--diff ）及 TypeScript `--incremental` / `--build` 模式（https://www.typescriptlang.org/tsconfig/incremental.html 与 https://www.typescriptlang.org/docs/handbook/project-references.html#build-mode-for-typescript ）。
- 我们哪里绕开了它：`scripts/pre-push-contracts.mjs:332-379` 虽调用了 `_test-temp.mjs:68` 的 `reclaimAbandonedTestTemp`，却把杀树等清零编排 `treeGone` / `terminateAndReclaim` / `reclaimNote` 留在调度器里并发进了 `delivery.test-temp-roots.json` 的 `write_api`；同时 `scripts/pre-push-contracts.mjs:182,422-425,551` 绕开了「选中 `typecheck` 后按改动缩窄 `tsconfig` 检查面」，而 `scripts/pre-push-related-tests.mjs:211-224` 虽已由 `relatedTests`（`pre-push-contracts.mjs:566`）按改动挑出单测，却仍在执行后把超时 `124` 直接 `continue` 改判成 `0`。

## 6. 三条路对比表 + 结论（三选一）

**同类产品对照（`husky + lint-staged`、`tsc --incremental / --build`）**：`lint-staged` 默认读取暂存区，用于推送范围时需显式指定 `--diff` 按变更过滤；`tsc --incremental` 复用 `.tsbuildinfo` 增量缓存，`tsc --build` 按工程引用与最新状态决定重建范围。以上官方机制只解决「缩小重建 / 检查范围以降低超时概率」，并未规定外层 runner 超时后如何映射退出码；**「超时（`124`）必须非零阻断、严禁改写成 exit `0` 假绿」**是 Nomi 自身外层 runner 的 fail-closed 硬要求。

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| **1. 按职责拆开** | ① 把进程终止与回收编排（`treeGone` / `terminateAndReclaim` / `reclaimNote`）从 `pre-push-contracts.mjs` 迁回唯一主人 `scripts/_test-temp.mjs` 并更新 `delivery.test-temp-roots.json`、`self-written.json`；② 在 `scripts/typecheck.mjs`（读取 `typecheckProjects.mjs`）按改动路径只跑受影响的 `tsconfig`（冷跑 ~11–20s；CI `gates:contracts` 仍跑全量 6 份）；③ 从 `pre-push-contracts.mjs` **删净 `softTimeout` / `softenTimeout()`**，同时改 `scripts/pre-push-related-tests.mjs:211-224` 对 `status === 124` **不再 `continue` 返回 `0`**，两处统一超时判红并标明「超时，结果未知（未通过）」，同步反转 `pre-push-structure.node-test.mjs:499-511,:555-574` | 需同步迁移 `terminateAndReclaim` 与两条错靶子结构测试；一次同时改到全部公共 `tsconfig` 的 PR 仍较慢 | **结构上消除**：① 临时目录演化不再连坐门岗调度器热点；② 两条 `124 -> 0` 通道被物理删除并由结构测试静态禁止；③ 常见改动下 `typecheck` 冷跑压到 ~11–20s | 低，CI 仍全量兜底 | **推荐（选择此项）** |
| **2. 换做法** | 用 `husky + lint-staged --diff` / `nx` 等任务编排器整体替换 `pre-push-contracts.mjs` | 需重写 `SCAN_GUARDS` 导入闭包追踪与百余条 Nomi 专有门岗，维护面更大 | 若未在结构上禁止「超时转 0」，改判问题仍可重演 | 中高（迁移期容易漏门） | 不选 |
| **3. 删掉** | 最小可删单元：**只从 `pre-push-contracts.mjs` 删掉 `typecheck` 门** | 本地 11–20s 能拦的 `TS2345` 全漏到 40 分钟 CI，重演 10-09 返工潮 | 会退回「本机全绿、CI 红」的老逃逸类 | 显著抬高 CI 排队与返工 | 不选 |

**三选一结论**：选 **1. 按职责拆开（临时目录回收编排归 `_test-temp.mjs`、按改动选工程归 `typecheck.mjs`、两处超时判红策略统一且删净 `softTimeout` / `runRelatedTests` 的 `124 -> 0` 跳过）**。实现提交带 `Direction-Check: docs/engineering/direction-checks/2026-12-05-pre-push-timeout-soft-pass.md`。

## 7. 用户要权衡的核心

**宁可在本机花 11–20 秒精确挡下类型错或坦白报错「超时未知（未通过）」，也绝不靠把超时 `124` 改成绿勾 `0` 把断构建的提交放进 CI。**

## 特征测试清单（动结构前先锁住）

- 既有测试：`scripts/pre-push-structure.node-test.mjs`、`scripts/pre-push-contracts.node-test.mjs`、`scripts/_test-temp.node-test.mjs`、`scripts/typecheck.node-test.mjs`。
- 动结构前必改的两条错靶子：`scripts/pre-push-structure.node-test.mjs:555-574`（`typecheck` 超时）与 `:499-511`（`test:related` 超时），改写为：两处超时 `status: 124` 一律保持非零阻断、输出标注「超时，结果未知（未通过）」、静态禁止 `softTimeout`/`softenTimeout` 存在。
