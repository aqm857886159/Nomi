# 带日期欠账的 PR 作用域隔离

> 🚧 进行中，待协调线评审

改动名：到期按归属阻断　线/负责人：并行线 #3 / Astra　类别：[其他] 工程门岗

## ★0 先查别人

- [unicorn 的 expiring-todo-comments](https://github.com/sindresorhus/eslint-plugin-unicorn/blob/main/docs/rules/expiring-todo-comments.md#checkdatesonpullrequests) · 最贴近本案，明确区分日历到期与贡献者责任，默认不在 PR 查日期 · 改了全仓连坐，保留命中归属的阻断。
- [GitHub Actions 事件](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#merge_group) · 合并队列有独立的事件和合并 SHA · 确认按整个候选合并树与事件基线比较。
- [Git diff](https://git-scm.com/docs/git-diff) · 禁用重命名识别会分别列出删、增，支持 NUL 分隔 · 确认用已有 gitPaths 保留旧路径与中文名。
- 出口：[Actions 重跑](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/re-run-workflows-and-jobs) · 重跑沿用原 SHA · 确认基线缺失先恢复历史再跑，真欠账由主人清账并提交新版本，重跑旧版本不能解锁。

## ★1 用户怎么用

当 UTC 滚日时，贡献者要继续交付无关改动，协调仍要看到具体欠账。改文件 → 本地检查 → PR / 队列按笔判 → 协调看合并前清单 → 主人销账 → 主线和夜跑复验。真实任务用 #791 文档、#1839 诊断、#839 画布。下表全日回放作量具，无关误拦率 38/38 → 0/38，过期提示覆盖率 100%，相关阻断率保持 24/24。只隔离到期，不改业务登记、棘轮或上游漂移检查。Git 无法还原排队时间。

**★1b 连带界面**　不适用：无产品界面。终端、推送汇总、合并前清单和夜跑报告点名欠账。
**★1c 老用户**　不适用：登记只读，项目、配置及既有 CLI 无需迁移。

### 四次回放（2026，时刻均为北京时间）

|事件 / 修复提交时间 → main 合入|过期登记与归属|当日 PR / 文件次（去重）|触及 / 无关|风险窗口|窗口重叠 PR 触及 / 无关，估计无关暴露量|
|---|---|---:|---:|---:|---:|
|09-15 `981028b49` 08:37:33 → #801 `3bed5ad33` 08:53:19|F，09-14 到期 3 笔，pi 对照 P，画布 colorMode、ariaLabelConfig|10 / 174 (162)|5 / 5|00:53:19|2 / 3，02:39:57|
|09-22 `16a1187da` 16:27:56 → #840 `cec3439fb` 16:57:52|F，09-21 到期 1 笔，画布 onError。另两格及 pi 当天到期仍黄|13 / 562 (530)|9 / 4|08:57:52|2 / 0，0|
|12-09 `37d6e3cb7` 01:11:34 → #1841 `44c8b2724` 01:30:12|B，12-07 到期 1 笔，canvasDragDraft.ts 及方案。F 的 reviewBy 同改，不是 due|19 / 1254 (765)|1 / 18|17:30:12，始于 12-08|0 / 5，69:48:00|
|12-16 `257a103e4` 09:09:41、`2e9600247` 09:09:42 → #1989 `9bb40464e` 09:56:38|F + C，12-15 到期 5 笔，xyflow 对照、画布 onError / forceColorMode / ariaLabelConfig、legacy-spend-ports|20 / 639 (551)|9 / 11|01:56:38|2 / 0，0|

- **登记**　F = `docs/engineering/framework-boundaries.json`。P = `docs/research/2026-09-07-pi-reference-implementation-conformance.md` 和 `electron/{harness/runtime/pi,agentLane,projectAgentHost}/`。画布 = `src/workbench/generationCanvas/` 全目录（含测试），xyflow 对照另含 `docs/research/2026-10-07-xyflow-reference-implementation-conformance.md`。B = `scripts/framework-boundary-baseline.json`，指向画布下 `reactFlow/canvasDragDraft.ts` 和 `docs/research/2026-09-07-react-flow-subflows-vs-frame.md`。C = `docs/engineering/concept-owners/spend.pending-identity.json`，当时 owner、写口、17 个消费者及 8 个例外路径合计去重 19 个文件。
- **可观测**　固定 `684856c82`，按 `git log --first-parent` 提交时间分日（09-22 有 -07:00），每次合入用第一父到合入树的净差，改名两端都算。下列为 PR 号/文件数，星号命中修复前快照，含修复 PR。12-16 另有 `de8284dfe` 08:51:00 加预警，未销账。
  - 09-15　`785/26* 780/25 793/24 763/26* 801/1* 795/12* 789/12 784/20* 791/26 778/2`
  - 09-22　`835/19* 834/28* 836/17* 837/286* 840/1* 839/42* 841/3 842/39* 843/8 844/6 847/65* 845/30 846/18*`
  - 12-09　`1837/17 1841/2* 1839/69 1842/264 1843/256 1845/251 1844/30 1838/100 1846/78 1850/35 1852/6 1851/8 1849/35 1854/12 1856/11 1855/27 1857/11 1847/18 1853/24`
  - 12-16　`1985/6 1983/81* 1986/18 1988/8 1980/103* 1989/28* 1990/34* 1991/78* 1994/7 1995/29 1992/12 1997/14 1993/34 1999/6 1996/60* 2003/30* 2004/32* 2001/19 1998/19 2002/21*`
- **窗口推算**　从 due 次日 00:00 UTC 至修复合入，分别只有 0、0、1（#1837）、0 个 PR 在窗内合入。剔除修复 PR，取当天合入 PR 的最早独有非合并提交至合入与窗口的交集，按最终文件表分类。无关为 #789、#791、#778 各 3199 秒，#1837、#1839、#1842、#1844、#1838 分别 61419、63012、63012、825、63012 秒。重叠可并行，累计为 PR 时间，不代表实际等待。窗口内另数可达非合并提交（剔除修复线，独立口径），触及/无关及文件次分别为 0/4 (14)、0/9 (36)、0/4 (295)、5/4 (119)。
- **实阻未知**　`981028b49` 明记 #799 的 Contracts 于 09-15 00:03:27Z 启动并红，距修复合入 49:52。该 PR 后被延后（`49dc50d03`），本地没有其文件表，无法归类。四次都缺完整 CI 失败、恢复时刻，不能把全日反事实或重叠当成实际卡住的 PR 数与时长。复算及完整文件表用 `node scripts/replay-dated-debts.mjs --files`。

## ★2 谁说了算

三本登记归原主人，到期状态、路径与阻断归 `scripts/lib/datedDebts.mjs`。按 `node scripts/door-map.mjs dueStatus dueSoonReportLines summarizeRows assessDebt datedDebtContext datedDebtWarnings --roots=scripts` 和调用链核对三门、合并前扫描、夜跑。协调到期前派线，主人交付销账，主线复核。未知范围不能证明无关。

## ★3 源头无错与单源演进

[12-16 方向检查](../engineering/direction-checks/2026-12-16-dated-debt-visibility.md) 保留了全局过期红，最早漏在门岗设计，只传日期。挪期仍会复发，删掉阻断又放过相关 PR。改为三门只消费同一笔债的结论，删掉各自的过期分支。Contracts 已给事件和 ROOT_CAUSE_BASE_REF，合并树检出完整历史。沿用 nightly-walkthroughs 的定时汇总，避免重复触发整套 Quality Gate。

## ★4 全状态

无欠账安静，读取同步，未到期沿用原提示，14 天内预警。过期逐笔列出，部分命中仍失败，只有可证明无关的任务分支、PR 或队列出 ⚠️ 并说明原因。失败或 Git 不可用保留红灯，补全基线再试。取消中不适用：一次性 CLI 无后台任务。

## 5 中途表

不适用：本地只读判定，无付费、持久状态或续跑。中断后重新执行。

## 6 外部数据与失败

Git 和 Actions 规范见 ★0。核对事件、HEAD 与基线，纳入暂存、未暂存、删除和未跟踪路径。读不到差异、无主包、坏路径均硬红。登记损坏不转无关警告。当前 `ai` 和 `@mantine/core` 只有包名，没有框架范围，若到期仍未补齐则全量阻断。

## ★7 性能

不适用：无新增产品交互。每个门岗进程至多取一次欠账 diff。

## 8 真实条件

真实 Git 历史和本机 Node。远端 CI、Windows、干净安装 unverified。英文界面、最小窗口、付费及键盘操作不适用：纯工程门岗。拍板图清单不适用：无界面改动。

## ★9 验收与回滚

协调线独立复核（待评审）。用上述回放和 `node --test scripts/{check-framework-boundary,check-framework-surface,check-concept-owners,lib/datedDebts,merge-preflight,pre-push-structure,nightly-walk-summary}.node-test.mjs` 核以下反例，另跑三道门、文档索引、根因合同与变更 lint。⑩–⑫ 产品验收不适用：不改创作、付费或数据路径。2027-01-02 复查，任何已知无关分支被日期单独拦下、主线漏红或漏警告就重开。回滚用 git revert 本次单提交。

|反例|本地自验结果|量具|
|---|---|---|
|全拦、全放、吞警告|修前四批无关 CLI 均退出 1，修后逐笔警告且退出 0，登记、对照、方案、归属和混合命中退出 1|历史回放、门岗 CLI|
|错基线、脱离分支、改名移出、未知作用域|全部硬红，形状或棘轮错误不能被降级|临时 Git 仓库、库测试|
|日界、队列、主线、定时与手动|第 14 天和当天黄，次日主线及夜跑红。合并队列按整组判，合并前扫描保留原结论|合并前、夜跑、推送汇总测试|
|未来真实登记，不能假定都有归属|2027-01-01 无关 PR 上 mcp-server 黄，两个无归属包红，合计退出 1。2027-02-01 概念例外在无关 PR 退出 0，在定时任务退出 1|DATED_DEBT_TODAY，真实 CLI，模拟事件|

独立的 `check:doc-status` 在 `origin/main` 和本分支均报相同 443 篇旧文缺状态。本卡有状态，未改存量或基线。
