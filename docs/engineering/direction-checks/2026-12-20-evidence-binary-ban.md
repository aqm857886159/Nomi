# 2026-12-20 新增验收证据的入库边界（RW）

**这一处的全图在哪**　表外。走查输出或手工拷入 → `scripts/git-hooks.json:3` 检查暂存区 → `scripts/pre-push-contracts.mjs:65` 与 CI Contracts（`package.json:66,111`）共查提交差异 → `scripts/lib/prEvidenceInputs.mjs:88` 限定验收后免重验的附件类型。

提交钩子报告 14 天内 `delivery.validation-policy` 第 14 个、`site.deploy-build-determinism` 第 10 个 fix。两项登记共用 `scripts/validation-policy.mjs`。本次只改该文件第 12 行的实测出处，保留原验证分档和部署判定。

### 0. 一句话根因

清理移除了当时的截图，走查和手工附件仍能把二进制写进新路径，提交时没人核对 Git 实际接收的内容。

### 1. 归类表

| 提交 / 问题 | 直接原因 | 类 |
|---|---|---|
| #1888 `cee03ad5f` | 证据目录删除 2,973 张 PNG，走查仍复制截图（基线 `tests/ux/generation-list-generate-all.paid.mjs:82`） | 生产端重复落盘 |
| #7880410412 | 三张旧图重新暂存仍能过，验收后附图还免重验 | 接收端缺约束 |

### 2. 为什么会再发生

走查只能决定自己的输出位置。删掉向仓库复制截图的路径后，任何人仍能手工添加或改名，须在 Git 接收文件时检查。⑩、⑪、⑫ 均不适用，改动只涉及交付证据。

### 3. 不改结构的预测

| 预测 | 怎么验证 |
|---|---|
| 旧图复入、二进制移成 `.md` 仍可提交 | 按 `scripts/check-no-evidence-binaries.node-test.mjs:13` 的三条路径从 `9b5f715cd` 恢复原图，另移入改名文件，对照暂存与 `--diff` 两个入口 |
| 全树禁图会误拦 113 张存量 PNG | `git ls-tree -r -z --name-only fa4d76a45 -- docs/evidence/` 按 NUL 分隔计 PNG，另加文字收据和 boards 实现图作正例 |

2027-01-03 复查，两个入口漏拦、误拦均应为零，任一不符重开。

### 4. 靶子独立性检查

用例由实现线写，独立复盘线核对历史 Git 对象。旧判据明确要求附图通过（`fa4d76a45` 的 `scripts/gates-evidence-approvals.node-test.mjs:280-283`），随归档规则同步改判。未见因评测下降回滚的证据。

### 5. 这一整块归谁（P0）

这一整块：新增验收证据能否入库。
归谁：`scripts/check-no-evidence-binaries.mjs:17` 的 `checkEvidence`，复用 `scripts/lib/gitPaths.mjs:41`，由 Git 列新增路径、读暂存或提交对象。
我们哪里绕开了它：`fa4d76a45` 的 `scripts/git-hooks.json:3` 只查敏感信息，`scripts/check-no-secrets.mjs:267` 跳过含 NUL 的内容，`scripts/lib/prEvidenceInputs.mjs:88` 还允许追加图片。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 复发入口 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 定期清理截图 | 周期性返工 | 任何新增 | 再次断链 | 否 |
| 换一种做法 | 删走查副本，提交、推送、CI 共用 Git 2.50.1 的 `diff --no-renames` 与 `cat-file`（`scripts/check-no-evidence-binaries.mjs:20-25`） | 逐个读取新增对象 | 新增、复制、移入同判 | 不追溯已有路径 | 是 |
| 删掉 | 仅删走查向证据目录复制图片的步骤，保留本机截图和旧档 | 评审另取原图 | 手工添加 | 仍能复入 | 单独不足 |

### 7. 用户要权衡的核心

评审者通过 CI 产物或验收机取图，PR 留链接或哈希。文本收据、拍板图和既有文件保留，活动引用指向清理前的归档，历史回放冻结。

## 特征测试清单

`scripts/check-no-evidence-binaries.node-test.mjs`（新增、改名、复制、基线、正例），`scripts/gates-evidence-approvals.node-test.mjs:280`（验收后追加），`scripts/pre-push-structure.node-test.mjs:217-219` 与 `scripts/check-quality-gate-workflow.node-test.mjs`（入口接线）。历史真图另行重放，单测用同路径夹具。
