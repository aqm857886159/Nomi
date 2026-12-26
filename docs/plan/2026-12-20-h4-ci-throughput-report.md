# H4 · Quality Gate 吞吐实测与减负顺序

> 📋 方案待拍板 · 状态由 docs-autosync 自动登记，作者请按实修改

2026-12-20 · [#1924 §3](https://github.com/aqm857886159/Nomi/pull/1924#issuecomment-7880838955) · 基线 `c409f7a02`

**先查最终汇总排队，先试桌面走查浅检出。** 7 次有通过或失败结论的 PR 运行平均 **13 个实跑 job、114.11 runner 分钟、80.83 分钟出结果**。最后一个 Quality Gate job 合计排队 9,993 秒、执行 135 秒，平均等 **23.79 分钟**才跑 **19.3 秒**，排队占总墙钟 29.4%。建议 Mac1 核实可否给汇总单独预留执行容量，保留审计和判定。即使完全消除这段等待，节省的 runner 分钟也为 0。

**当前可落地的是只读量具。** 13:08:43（北京时间）全工作流 32 条 queued、1 条 in_progress。最近 20 条里起初只有 1 条 completed，故另取已结束记录。15 条合计 171 条 job 记录、102 个实跑、50,170 runner 秒，平均 **6.8 个实跑、55.74 runner 分钟、50.86 分钟墙钟**。5 次取消和 2 次待授权拉低均值，另有 1 次 main push。下文按 7 次 PR 运行估算每个 PR 更新一次的成本，不外推整个 PR 生命周期。

## 最近 15 次已结束运行

以 13:04:08 为截止，按创建时间倒序。除 9126 外均为 PR，全部只有一次 attempt。等待和墙钟列单位为秒。首等从运行创建到首个 runner 开始，累计等为实跑 job 各自从创建到启动的差值之和，末等是其中汇总 job 的部分。并行等待会重叠。

| 运行 | 结果 | 风险档 | 实跑/记录 | runner 分 | 墙钟 | 首等 | 累计等 | 末等 |
|---|---|---|---:|---:|---:|---:|---:|---:|
| [9151](https://github.com/aqm857886159/Nomi/actions/runs/50576636800) | 取消 | — | 0/0 | 0.00 | 629 | — | 0 | — |
| [9148](https://github.com/aqm857886159/Nomi/actions/runs/50576572713) | 取消 | — | 2/11 | 4.38 | 3168 | 1114 | 2904 | 1791 |
| [9143](https://github.com/aqm857886159/Nomi/actions/runs/50575703113) | 待授权 | — | 0/0 | 0.00 | 0 | — | 0 | — |
| [9142](https://github.com/aqm857886159/Nomi/actions/runs/50575634803) | 取消 | — | 1/11 | 0.33 | 1753 | 1732 | 1044 | 1044 |
| [9141](https://github.com/aqm857886159/Nomi/actions/runs/50575105503) | 通过 | 文档 | 5/11 | 23.40 | 5410 | 824 | 9141 | 1965 |
| [9135](https://github.com/aqm857886159/Nomi/actions/runs/50574093350) | 通过 | 独立 | 7/12 | 45.70 | 4872 | 92 | 7037 | 3070 |
| [9134](https://github.com/aqm857886159/Nomi/actions/runs/50573786098) | 通过 | Electron | 18/21 | 176.10 | 6046 | 623 | 26888 | 2101 |
| [9133](https://github.com/aqm857886159/Nomi/actions/runs/50573779731) | 失败 | 独立＋视觉 | 11/15 | 91.45 | 3446 | 90 | 7701 | 701 |
| [9130](https://github.com/aqm857886159/Nomi/actions/runs/50573125174) | 通过 | 独立 | 7/12 | 39.02 | 2260 | 71 | 3755 | 211 |
| [9129](https://github.com/aqm857886159/Nomi/actions/runs/50570581422) | 通过 | Electron＋花费＋画布 | 20/22 | 194.93 | 5483 | 1113 | 27992 | 708 |
| [9128](https://github.com/aqm857886159/Nomi/actions/runs/50568719404) | 待授权 | — | 0/0 | 0.00 | 0 | — | 0 | — |
| [9127](https://github.com/aqm857886159/Nomi/actions/runs/50568480807) | 取消 | — | 2/11 | 8.35 | 1736 | 905 | 533 | 328 |
| [9126](https://github.com/aqm857886159/Nomi/actions/runs/50568338689) | push · 通过 | 文档 | 5/11 | 24.02 | 3123 | 625 | 5288 | 551 |
| [9125](https://github.com/aqm857886159/Nomi/actions/runs/50567571581) | 通过 | 删改全量 | 23/23 | 228.17 | 6431 | 35 | 52827 | 1237 |
| [9124](https://github.com/aqm857886159/Nomi/actions/runs/50567403390) | 取消 | — | 1/11 | 0.32 | 1420 | 1400 | 679 | 679 |

风险档取自 [Validation Scope 的实际输出](../../scripts/select-quality-gate-profile.mjs)。文档和独立分别为 `docs_only` 和 `isolated_change`，均用 focused Unit。两条 Electron 都跑 full Unit、desktop、journeys 和视觉，9129 另含花费和完整画布。9125 命中 `deletion_or_rename_fail_closed`，再含性能、打包。未取得选择结果标为「—」。[9130 的 PR](https://github.com/aqm857886159/Nomi/pull/2082/files) 分支虽以 docs 开头，也改了脚本和钩子。

- **墙钟与计算量**。墙钟取运行 `updatedAt − createdAt`。只计分配到 runner 且未 skipped 的 job，运行秒数为 `completed_at − started_at`，含中途取消，跨重跑求和，不套计费倍率。9148 有未分配的取消占位记录显示 1,339 秒，计 0。7 次 PR 平均每个实跑 job 等 24.79 分钟，每次运行累计等 322.24 分钟。执行区间合并后平均忙 45.63 分钟，剩余 35.20 分钟含调度与依赖间隙。
- **最慢五项**（按同名实跑平均秒，括号为次数）。Design Lab orphan-3of3 1,098.5（4）、Unit 2 913.3（3）、Canvas Performance 1 847（1）、Design Lab orphan-2of3 841（4）、Unit 3 794.3（3）。
- **重复开机最多的五组**（实跑数 / 涉及运行数）。Design Lab 16/4、E2E 15/3、Unit 14/8、Core Flow Smoke 12/6、Canvas Acceptance 4/2。矩阵各片覆盖不同用例，可合并的是重复准备工作。

## 按样本平均收益排序

以下均为候选试验，**需 Mac1 确认**。命中列按触发该档的 PR 均摊，整体列按 7 次 PR 均摊，单位均为 runner 分钟。第 1、2 项有重叠，不可相加。

| 顺序与适用档 | 改法和计算依据 | 命中 | 整体 | 采纳条件 |
|---|---|---:|---:|---|
| 1 · 非文档，含独立脚本 | 仅 Linux 桌面构建的冒烟、E2E、画布、性能改为浅检出。6 次 PR 的 33 次完整 checkout 用 1,347 秒。同系统汇总 job 浅检出均值 84/7 = 12 秒，估算 (1,347 − 33 × 12) / 60 | 2.64 | 2.26 | 用同 SHA 对照构建、走查、证据与红例，保留 Contracts 和 Unit 的历史。9135 纯脚本约省 1.12，9125 约省 5.95 |
| 2 · 启动 E2E 的高风险档 | 5 片改 3 片，3 次 PR 共 15 片准备耗时 2,311 秒，少 2 份准备即 2,311 / 15 × 2 / 60 | 5.14 | 2.20 | 现有 `assertPartition(3)` 与 5 片均恰好覆盖 9 单元、171 格。工作流测试锁定 5 片。先同 SHA 实跑比较最慢片与总墙钟，保留 40 分钟超时 |
| 3 · 视觉档 | visual 与 orphan-1of3 同机串行，保留 3 个孤字分片、单 worker 和两份结论。4 次 visual 准备合计 408 秒，408 / 4 / 60 | 1.70 | 0.97 | 样本内两 job 时长直接相加最高 1,219 秒。须证明任一道红仍执行另一道、证据可取，守住[原有预算](../engineering/direction-checks/2026-12-14-design-lab-per-state-check-budget.md) |

准备时间只加成功的 Set up job、Run actions / pnpm / 本地缓存、Install、Plan shard 和 Build selected 步骤。省下的时间按其余步骤耗时不变估算，尚无改后实测。建议先用同一组提交交替运行原配置与候选配置，各档比对用例清单、失败判定、产物、runner 分钟及墙钟，任何漏检或墙钟回退都不切换。

**保留的边界**

- [工作流](../../.github/workflows/quality-gate.yml) 已设 `cancel-in-progress: true`，按 PR 号分组，其余按 SHA 保留合后收据。新增收益为 0。5 次取消仍用掉 803 runner 秒。
- [风险策略](../../scripts/validation-policy.mjs) 已免纯文档核心冒烟。9141 的 hook 合同占 607 秒（10.12 分钟），[既有测试](../../scripts/check-quality-gate-workflow.node-test.mjs) 要求每次必跑。9135 的 [9 个脚本文件](https://github.com/aqm857886159/Nomi/pull/2102/files) 包含钩子与推送判据。现有证据不支持按目录跳过合同、Unit 或非文档冒烟。
- [Phase 1](https://github.com/aqm857886159/Nomi/pull/1924#issuecomment-7880203300) 的 225 秒 p50 来自本机 push。7 次 PR 的 Contracts 日志中 `✅ typecheck` 平均 107.7 秒，整段上限仅 1.80 分钟。先测按工具链和配置隔离的 `.tsbuildinfo` 冷暖差及恢复成本，验证错例一致。`fixtures` 与 `app` 文件重叠 99.4% 不能证明诊断等价，暂不合并。

## 复测

`node scripts/ci-throughput-report.mjs --as-of 2026-12-20T05:04:08Z --details`。去掉时间参数取最新 15 条，去掉 `--details` 隐去逐 job 和成功步骤明细。队列始终现查。历史复测依赖 GitHub 保留日志及之后未重跑的记录。脚本用只读 gh 查询工作流状态总数、已结束运行、分页 jobs（含全部 attempts）和 Scope 日志。[block-radar](../../scripts/block-radar.mjs) 继续统计 PR 红灯归因与本机 quick / push / gates 阻断。
