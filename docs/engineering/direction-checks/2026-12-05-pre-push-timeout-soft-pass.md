# 方向检查（类根因复盘）：推送前类型检查「超时被当成通过」

**这一处的全图在哪**：表外（推送前与 CI 分工见 `docs/engineering/delivery-and-review.md` 与 `scripts/pre-push-gate-table.mjs`；临时目录归属见 `docs/engineering/concept-owners/delivery.test-temp-roots.json` 与 `docs/engineering/self-written.json` 条目 `test-temp-owner-reclaim`；前序临时目录复盘见 `docs/engineering/direction-checks/2026-10-28-test-temp-reclaim.md`）。

## 0. 一句话根因

`scripts/pre-push-contracts.mjs`（625 行）把「门岗挑选与调度」「被杀子进程的临时目录回收」「超时判据策略」三件事绑在同一个文件和同一个热点概念桶里，既让临时目录演化反复连坐门岗触发热点，又为了掩盖「每次推送无差别全跑 5 份 `tsc` 导致高负载超时」的粒度过粗问题，在调度器里写了一条 `softenTimeout` 把超时（`124`）强行改写成了通过（`0`）。

## 1. 归类表：前 3 刀 + 本次第 4 刀 → 直接原因 → 类

（按 `node scripts/fix-churn.mjs scripts/pre-push-contracts.mjs` 命中的概念 `delivery.test-temp-roots` 近 14 天 3 个 fix 提交 + 本次第 4 刀）

| 提交 / 问题 | 直接原因 | 类 |
|---|---|---|
| `667d7fb02`（2026-11-22，`fix(scan-guards): 扫描型守卫按模块登记…`） | 在 `scripts/pre-push-contracts.mjs:149-171` 增补 `derivedScanGuards` 按模块挑扫描守卫，门岗选集策略与 runner 执行逻辑同居一处 | A · 选门策略与调度执行混居 |
| `00cbd46ed`（2026-11-24，`fix(nightly): restore walkthrough and no-key rehearsal startup`） | 修改 `scripts/_test-temp.mjs`（4 行）适配走查临时根清理；因 `pre-push-contracts.mjs:369` 的 `terminateAndReclaim` 共挂在 `delivery.test-temp-roots.json`，跨职责计入同一热点 | B · 临时目录回收跨文件耦合进门岗 |
| `51bf26916`（2026-11-27，`fix(ux): version driver IPC and reclaim abandoned atomic writes`） | 修改 `scripts/_test-temp.mjs`（2 行）处理驱动 IPC 与孤立原子写回收；再度因概念共桶推高 `pre-push-contracts.mjs` 的 14 天修补计数 | B · 临时目录回收跨文件耦合进门岗 |
| `#1799` 第 1 版类型漏推（2026-12-05，本次第 4 刀） | 机器负载 35 + 冷缓存下，`typecheck --incremental` 一次全跑 5 份 `tsconfig` 超 `240s` 触发 `124`，`pre-push-contracts.mjs:182,422-425,551` 的 `softTimeout / softenTimeout` 将 `124` 改写成 `status: 0` 打印 `✅` 放行，把 `TS2345` 漏进 CI 大面积红 | A + C · 检查粒度过粗 + 执行器允许未知转通过 |

## 2. 为什么这一类会一直出现

1. **三权混在一处，热点与职责边界双重失真**：`pre-push-contracts.mjs` 已经 625 行（贴近 650 行冻结线），同时承担：**谁该在本次改动下运行**（`PRE_PUSH_GATES` / `SCAN_TESTS` / `selectGates`）、**超时的进程树怎么杀与清临时目录**（`treeGone` / `terminateAndReclaim` / `reclaimNote`）、以及**某种非零结果能不能被豁免为通过**（`softenTimeout`）。结果一方面只要动 `scripts/_test-temp.mjs` 就会累及门岗调度触发 RW 停线，另一方面门岗自己每次只补一小段（按模块挑守卫、给冷缓存开特例），始终没把职责拆干净。
2. **用「结果漂白」代替「缩小输入粒度」**：全量 5 份 `tsc` 在冷缓存/高负载下经常超过 `240s`。当时（10-10）没有让 `scripts/typecheck.mjs` 按改动文件只跑受影响的 `tsconfig`（冷跑实测约 11–20s），而是简单粗暴地在门岗执行器层加 `softTimeout: true`，把语义完全相反的两种结果——`结果未知 / 本机未完成（124）` 与 `检查通过（0）`——在数据结构层面压成了同一个 `status: 0`。一旦压成 `0`，`formatSummary`（`:475`）与进程退出码（`:616`）全按 `✅` 放行，人眼与上层脚本都很容易误读成「本地 typecheck 已过」。
3. **三条体验铁律（⑩ ⑪ ⑫）**：不适用（本处为开发期推送前门岗基础设施，不是创作者界面交互或模型参数链路；对应的防逃逸尺子挂在 `scripts/pre-push-structure.node-test.mjs` 与 `scripts/pre-push-contracts.node-test.mjs`）。

## 3. 不改结构的话，接下来会冒出什么（可验证预测）

| 预测 | 怎么验证 |
|---|---|
| `scripts/pre-push-contracts.mjs`（现 625 行）再补一两次选门或超时规则即撞破 `650` 行阈值被冻结拦截 | `node -e "console.log(require('fs').readFileSync('scripts/pre-push-contracts.mjs','utf8').split('\n').length)"` |
| 只要机负载偏高或刚合入 `origin/main` 后增量缓存失效，`softenTimeout` 仍会把真实 `TS` 类型错误放行到 CI，且本机摘要继续输出 `[pre-push] ✅ typecheck` | 在清空 `node_modules/.cache/nomi-typecheck` 并制造延迟的测试中调用 `softenTimeout(scan, { status: 124 })`，检查返回值 `status === 0` 与 `formatSummary` 仍输出 `✅` |
| 后续任何 `_test-temp.mjs` / `tempWorkspace.ts` / `_launchApp.mjs` 的合法维护提交仍会在未动调度器逻辑时锁死 `scripts/pre-push-contracts.mjs` | `node scripts/fix-churn.mjs scripts/pre-push-contracts.mjs`（仍与另外 3 个临时目录文件同属 `delivery.test-temp-roots`） |

## 4. 靶子独立性检查

- 当前 `scripts/pre-push-structure.node-test.mjs:555-574` 里存在一条明确的**错误靶子测试**：`test('必红：typecheck 超时 → 推送不被拦（状态 0）…')`，主动断言 `typecheck.softTimeout === true` 且 `softenTimeout` 把超时 `124` 改成 `status: 0`、`failed.length === 0`。
- 不先改这个错靶子，任何「禁止把超时当通过」的正确修复都会先在这条结构单测上变红；实现 PR 时必须先把它反转为特征测试（断言任何门超时均保持非零阻断、不允许 `softTimeout` 白名单，同时按改动选 `tsconfig` 把冷跑压到 11–20s 级别）。

## 5. 这一整块归谁（P0）

- 这一整块：推送前快速门岗调度与子进程生命周期/临时目录清理（含类型检查粒度收敛与超时阻断语义）。
- 归谁：临时目录创建者进程号归属与杀后回收自写登记在 `docs/engineering/self-written.json` 的 `test-temp-owner-reclaim`，唯一主人应收敛回 `scripts/_test-temp.mjs:1`（`docs/engineering/concept-owners/delivery.test-temp-roots.json`）；类型检查工程集合与增量执行唯一主人在 `scripts/typecheck.mjs:18`；推送前只对改动影响面执行轻量检查的行业做法参考 `lint-staged`（https://github.com/lint-staged/lint-staged ）与 TypeScript 官方增量/工程引用模式（https://www.typescriptlang.org/tsconfig/#incremental ）。
- 我们哪里绕开了它：`scripts/pre-push-contracts.mjs:332-379` 将 `treeGone` / `terminateAndReclaim` / `reclaimNote` 直接写在推送前调度器里，绕开了 `scripts/_test-temp.mjs` 对临时目录回收的单一宿主边界；同时 `scripts/pre-push-contracts.mjs:182,422-425,551` 绕开了「按改动缩窄 `scripts/typecheck.mjs` 检查工程」的正解，改用 `softTimeout: true` + `softenTimeout()` 在调度层把超时的 `124` 篡改成 `0`。

## 6. 三条路对比表 + 结论（三选一）

**同类产品对照（`pre-push` / `lint-staged` 如何处理增量与超时/未知）**：开源生态通用实践（`husky` + `lint-staged`，按 `git diff` 改动路径路由到受影响的子任务；TypeScript 多工程用 `tsc --incremental` / `--build` 仅重算受影响项目）解决「快跑不超时」，对于工具进程本身超时或非零退出均**统一 fail-closed 退出非 0**，绝不把 `ETIMEDOUT`/`124` 改写成 `exit 0` 充当已检查。

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| **1. 按职责拆开** | ① `treeGone` / `terminateAndReclaim` / `reclaimNote` 从 `pre-push-contracts.mjs:332-379` 迁回唯一主人 `scripts/_test-temp.mjs`，更新 `delivery.test-temp-roots.json` 与 `self-written.json`；② `scripts/typecheck.mjs` 负责按改动路径筛选受影响的 `tsconfig`（冷跑约 11–20s；全量 5 份由 CI `gates:contracts` 兜底）；③ 从 `pre-push-contracts.mjs` **彻底删掉 `softTimeout` 与 `softenTimeout()`**，所有门岗 `status !== 0`（含超时 `124`）一律阻断推送并明确标注「超时：结果未知（未通过）」，由结构测试静态禁止把 `124` 映射到 `0` | 需同步迁移 `terminateAndReclaim` 引用并重写 `pre-push-structure.node-test.mjs:555-574`；极少数同时改动全部 5 个 tsconfig 的大 PR 仍可能耗时长 | **结构上消除**：① 临时目录修改不再连坐门岗调度热点；②「超时当通过」的字段与映射函数被物理删除；③ 单门冷跑耗时从 >240s 降到 ~11–20s | 低，CI 仍全量兜底 5 份 tsconfig 与测试类型 | **推荐（选择此项）** |
| **2. 换做法** | 用外部 `husky` + `lint-staged` / `nx` / `turbo` 整体替换自研 `pre-push-contracts.mjs` | 需重构百余条 Nomi 专有门岗（`SCAN_GUARDS`、`check:boundary-owners`、`check:pr-judgement`）的导入闭包选门逻辑，工程过大且偏离当前痛点 | 门岗选门会迁走，但若仍不区分 `124` 与 `0`，超时漂白问题照样存在 | 中高（迁移期容易漏门） | 不选 |
| **3. 删掉** | 最小可删单元：**只删 `pre-push-contracts.mjs` 中的 `typecheck` 门**（退回推送前完全不跑类型检查、全靠 CI 拦） | 用户/Agent 把本机 11–20s 能拦下的 `TS2345` 全部推到 40 分钟 CI 才暴露，重演 10-09 返工潮 | 会退化成另一种逃逸（「本机全绿、CI 红」，已在 #1137 验证不可接受） | 显著增加 CI 排队与返工 | 不选 |

**三选一结论**：选 **1. 按职责拆开（临时目录归属、门岗调度、超时策略各归唯一主人）**——由 #1799 同一条线照本复盘（提交附 `Direction-Check: docs/engineering/direction-checks/2026-12-05-pre-push-timeout-soft-pass.md`）落实：**迁出临时目录杀后回收回 `_test-temp.mjs`、改动级 `typecheck` 交 `typecheck.mjs` 选工程、同提交删净 `softTimeout`/`softenTimeout` 让超时恒阻断**。

## 7. 用户要权衡的核心

**宁可在本机花 11–20 秒精准挡下类型错误或坦白报错「超时未知」，也绝不靠「把超时标成绿勾」换取假快而把断构建的提交放进 CI。**

## 特征测试清单（动结构前先锁住）

- 既有特征测试（本次只读复盘不改脚本）：`scripts/pre-push-structure.node-test.mjs`、`scripts/pre-push-contracts.node-test.mjs`、`scripts/_test-temp.node-test.mjs`、`scripts/typecheck.node-test.mjs`。
- 实现线开工前必改的错靶子：将 `scripts/pre-push-structure.node-test.mjs:555-574` 反转为「不存在 `softTimeout`/`softenTimeout`、任意门岗超时 `status: 124` 一律返回 `failed.length > 0` 并阻断退出 1 + 仅改文档/单侧工程时 `typecheck` 只跑受影响项目」。
