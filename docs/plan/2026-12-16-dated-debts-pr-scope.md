# 带日期欠账的提醒与夜跑追责

> 🚧 进行中，待协调派独立线复核

改动名：提交门岗跨日稳定　线/负责人：并行线 #3 / Astra　类别：[其他] 工程门岗

## ★0 先查别人

- [eslint-plugin-unicorn 的 expiring-todo-comments](https://github.com/sindresorhus/eslint-plugin-unicorn/blob/main/docs/rules/expiring-todo-comments.md#checkdatesonpullrequests) 默认关闭 `checkDatesOnPullRequests`，由维护者承担到期责任。本仓沿用三本 JSON 登记，贡献者提交时能看到提醒。
- `scripts/git-delivery.mjs:22` 将 Quality Gate 列为合入收据的必查项。要让同一提交跨日仍能取得收据，main 上的检查也要保持稳定。
- `scripts/marketing/community-qr.mjs:58` 在官网检查时沿用已提交状态。H0 两组都实跑开场钩子，缓存与群码固定在 2026-12-16 09:00 UTC，欠账单独按 1970-01-01 判定。
- `scripts/nightly-walk-summary.mjs:148` 和 `scripts/nightly-walk-summary.mjs:331` 让夜跑汇总逐笔检查到期日，并用同一判定设置退出码。即使当天没有提交，维护者也能收到失败信号。

## ★1 用户怎么用

贡献者提交同一棵树，前后两天的检查结论应相同。协调在推送汇总看见提醒，合并前先看逾期项，开场看到当前检出的未清账，按 owner 派工。无人提交也有夜跑逐笔追责。无界面、付费或老数据迁移。

### 历史依据

旧方案在 `684856c82` 按北京时间分日，用第一父到合入树的净差与修复前登记比较。以下是旧回放记录，包含修复 PR。

| 2026 年日期 | 合入修复 | 过期笔数 | 当日合入 PR | 触及 / 无关 | 风险窗口（秒） | 无关 PR 与窗口重叠数 |
|---|---|---:|---:|---:|---:|---:|
| 09-15 | #801 | 3 | 10 | 5 / 5 | 3199 | 3 |
| 09-22 | #840 | 1 | 13 | 9 / 4 | 32272 | 0 |
| 12-09 | #1841 | 1 | 19 | 1 / 18 | 63012 | 5 |
| 12-16 | #1989 | 5 | 20 | 9 / 11 | 6998 | 0 |

62 个已合 PR 中 38 个按旧规则无关。风险窗口从到期次日 UTC 零点算到修复合入，重叠按首个独有提交至合入估算，合计分别为 9597、0、251280、0 PR 秒，可并行。`981028b49` 记载 #799 的 Contracts 红，缺其文件表与完整 CI 时间线，实际被拦数量和等待时长未知。保留历史证据，删除回放工具。

## ★2 谁说了算

三本登记各归原主人。`scripts/lib/datedDebts.mjs` 统一计算 UTC 日历日和提醒，参考实现以 plan 指明责任方案并列 doc，自研债列 plan，接触面列 owner，概念例外列主人文件和原因。仅 `nightly-walk-summary.mjs` 的 `summarizeRows` 开启严格模式，CLI 使用同一结果。

## ★3 源头无错与单源演进

[方向检查](../engineering/direction-checks/2026-12-16-dated-debt-visibility.md)记录 #2010 改后采纳的单向门。初版只隔离无关 PR，main push 仍能因日期导致 `delivery:verify-merged` 红而停合并。按 #2007，提交检查钉住已提交状态。删掉路径、分支和事件推断，`ai` 与 `@mantine/core` 无需补范围。

## ★4 全状态

距到期 14 天至当天含两端标 `[14 天内到期]`，次日起标 `[已过期]`。本机、PR、合并组和 main 均只提醒。非法日期、缺字段及原有结构错误继续失败。合并前按日期分组，逾期在前。开场现读，不缓存欠账，读坏明说没查成。夜跑过期逐笔 ✖，不计作走查失败，也不宣告恢复。

## ★7 性能

纯 Node 读取仓内登记，移除到期判定的 Git 子进程。开场不写工作树。

## ★9 验收与回滚

在默认环境和 `DATED_DEBT_TODAY=2027-01-01` 下运行 `node --test evals/t-text/t-text.node-test.mjs`。临时仓的 12-15 到期项在 12-16 应具名提醒，进入 H0 后开场正文应与基准逐字相同，单轮、五轮降幅分别至少 30%、42%。再以 main push 环境运行 `node scripts/pre-push-contracts.mjs`，确认三笔过期提醒仍在、`test:related` 通过。推送档使用含方案引用和门岗清单的正文验证，避免本地无正文时跳过出处检查。

固定 `DATED_DEBT_TODAY`，在真实登记上跑三门和夜跑汇总，按方向检查第 3 节 比较 2026-12-31 和 2027-01-01。用 `node --test scripts/{lib/datedDebts,check-framework-boundary,check-framework-surface,check-concept-owners,merge-preflight,daily-radar-session,nightly-walk-summary,pre-push-contracts,pre-push-structure}.node-test.mjs` 验证旧案、非法日期、缓存和坏账。远端 CI 与收据由协调复核。2027-01-02 复查，误拦、漏报或夜跑未拦即重开。回滚按合入提交整体 revert。
