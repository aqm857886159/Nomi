# H4b 批量验收的证据范围

**全图**　交接处表外。事件 → 并发组 → `scope` 选档和指定增量基线 → Quality Gate 作业 → `verifyMergedDelivery` 按第一父链逐笔签收。`fix-churn.mjs` 统计 `ci.scope-checkout` 近 14 天已有 5 个 fix。以下行号取自 `f6761803d`。

### 0. 一句话根因

设计把批验资格当成取消条件、把全量验证当成全历史比较、把同一提交的检查套件当成一次运行。

### 1. 归类

| REV-H4B-IMPL-01 | 直接原因 | 类 |
|---|---|---|
| 连续红后无法恢复 | 查不到绿点就从根提交算新增，历史合同每轮都报错 | 验证强度与增量范围混用 |
| 同一 PR 的旧班仍在跑 | 取消开关只认 main push | 可批验的事件与可取消的组混用 |
| 取消的 M1 被判失败 | 同一套件里的 Docs Gate Autosync 失败进入取消判据 | 检查套件与单次工作流混用 |

### 2. 为什么会复发

旧案 `2026-09-02-main-push-concurrency-cancels-evidence` 记录四班取消三班。改成批验后，设计仍假定所有使用者需要同一基线、同一组检查。最早该在 `scope` 的输出和 `mainPushChecks` 的输入处拆清用途。交付工具不涉及体验铁律⑩⑪⑫。

### 3. 保持原结构的预测

| 预测 | 复查方法 |
|---|---|
| 双红后只改文档也会被旧合同卡住 | 三次提交夹具跑两道真门岗，对照全量选档与首父差异 |
| 同一 PR 连推两次会留下在途旧班 | 对照两次运行的分组和取消事件 |
| 别的工作流也能阻断签收 | 固定取消的 M1 和全绿 M3，分别让外部作业和本次 Unit 失败，只有后者应停在 M1 |

2027-01-19 对照运行记录、两组 Contracts 基线和 `ci-evidence.json`，任一误判即重开。

### 4. 靶子独立性

原实现与断言同次提交。`scripts/check-quality-gate-workflow.node-test.mjs:1027` 的两次提交让根恰等于首父，第 70 行还锁死了错误开关。`scripts/git-delivery.node-test.mjs:958` 漏测同套件内的其他工作流。独立实跑把 `ROOT_CAUSE_BASE_REF` 从根 `27ab140a8` 换为首父 `6246278cd`，旧合同新增和 9 项未登记边界两处红灯均转绿。未见因评分回滚。

### 5. 这一整块归谁

这一整块：从主线推送到每个合入的 Quality Gate 证据归属。

归谁：`.github/workflows/quality-gate.yml:39` 的 scope 统一给出基线，`scripts/ci/mainBatchBase.mjs:10` 的 mainPushChecks 供选档和签收共用。采用 [Git 2.50.1 首父语义](https://git-scm.com/docs/gitrevisions)、[Actions 同组取消](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#concurrency) 和 [按运行列作业的 REST API](https://docs.github.com/en/rest/actions/workflow-jobs#list-jobs-for-a-workflow-run)。

我们哪里绕开了它：`scripts/ci/mainBatchBase.mjs:115` 取根、同文件第 25 行取套件，`.github/workflows/quality-gate.yml:29` 在分组之外又按事件限制取消。

### 6. 三条路

| 选项 | 做法 | 代价 | 复发路径与风险 | 推荐 |
|---|---|---|---|---|
| 沿原路 | 按旧合同、作业名逐一豁免 | 持续维护名单 | 新工作流仍误报，重名可能漏掉真红 | 否 |
| 换做法 | 按 PR 号、main、其余 SHA 分组，同组取消。按运行 ID 取最新作业，核对 SHA 和完整性。有绿点共用，无绿点全量验证，两组 Contracts 单用 `HEAD^1` | 多传一个基线 | 排除其他运行干扰，缺绿点仍不能给中间合入签收 | 是 |
| 删掉 | 只撤 main 共享组，逐 SHA 独跑并保留原收据 | 队列重新堆积 | 取消减少，基线误判仍在 | 否 |

### 7. 核心取舍

协调者能复用一次全绿运行的前提是每个被取消的合入都有覆盖证据，本次阻断作业真失败仍须立即停线。

**特征测试**　`scripts/check-quality-gate-workflow.node-test.mjs` 的双红和并发断言修前已红。`scripts/git-delivery.node-test.mjs` 对照同套件异工作流与本次 Unit 失败。真实调度留待合入后核对。
