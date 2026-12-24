# 方向检查：测试收尾删掉了别人的文件（RW）· 2026-12-24

> 接着 `2026-10-28-test-temp-reclaim.md` 往下写。触发：同一概念 14 天内第 8 个 fix，这次是用户看得到的坏结果（系统临时目录被删掉大半）。改法是「换」（删掉反推根的那一句、删除收成一处），不加开关和白名单。自写登记：`test-temp-owner-reclaim`。

**这一处的全图在哪**：表外。调用方走 `buildWorld` / 启动器 / `_test-temp`，三者之间的交接就是本页这一条。

## 0. 一句话根因

测试收尾把「它以为是自己的目录」直接递归删，而「是不是自己的」是从别的路径反推的（设置目录的上一级），没有任何一处核过。

## 1. 归类表

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 10-24～10-28 漏 10 份临时目录 | 被 SIGKILL 的进程跑不了退出钩子 | 建了没人收 |
| 12-24 16:33 删掉系统临时目录大半：走查写 `buildWalkCatalog(makeTempDir('…'))`，`buildWorld` 拿设置目录的上一级当根，关应用时启动器按根递归删 | 删除目标从别的路径反推，删除口什么都收 | 收错了 |
| 同一写法没炸的两处：`tests/ux/_mcpJourney.mjs` 的 `makeIsolatedDirs`、`tests/ux/integration-session-terminal.e2e.mjs` 的 `stableIsolatedDirs`（`settingsDir: tempRoot`） | 同上 | 收错了 |

## 2. 为什么这一类会一直出现

10-28 只管了「没人收」。它给回收写了很严的判据（只认自己的名字形状、只认本人的真目录），因为回收删的是别人进程留下的东西；创建者自己收尾这一半被当成天然安全：`registerTestTemp` 收任何路径，退出钩子和 `cleanupTestTemp` 照删，`world.cleanup` 还自己写了一句 `fs.rmSync`。10-28 合同的残留风险 R3 记过收养来的根只靠退出钩子，只想到会漏，没想到它可能根本不是测试的。

`check-test-temp-static` 漏在哪：它只看分配（有没有绕开分配口直接 `mkdtemp` 系统临时目录），不看删除目标。事故那一行用的正是合法分配口。要不要补静态门：不补。传进来的路径是运行时的值，扫源码认不全写法；在删除主人里当场判断、世界的根不再反推，这一类执行那一刻就删不出去。

三条体验铁律：⑩ ⑪ ⑫ 均不适用（测试基础设施，没有用户界面与模型参数）。

## 3. 不改结构的话接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 下一条私下写的走查再把临时目录当设置目录传进去，又删一次 | `node --test scripts/_test-temp-owned-only.node-test.mjs` 第一条在旧代码上红 |
| `rootDir` / `tempRoot` 传家目录或仓库时照删 | 同一文件「危险的根」各条在旧代码上红 |

## 4. 靶子独立性检查

目标句与反例清单由协调的任务书写好，实现线没有改。反例判据是「邻居文件还在」和「自己的目录一个不剩」，什么都不做、全部拦下都过不了。没有修对了反而掉分的先例。

## 5. 这一整块归谁

这一整块：测试与走查的临时目录，从发放、登记到递归删除
归谁：我们唯一的主人 `scripts/_test-temp.mjs:1`（自写登记 `test-temp-owner-reclaim`）
我们哪里绕开了它：`tests/world/index.ts:155` 的 `makeWorld` 自己写 `fs.rmSync`，`tests/world/index.ts:126` 从设置目录反推根；主人自己的 `scripts/_test-temp.mjs:38` 登记口对路径不设判断

成熟实现对照：Node `fs.mkdtempDisposable` 只删它自己建的（v24.4.0 起，本仓 engines 下限 22.19、本机 24.13.1 没有，且管不了调用方传进来的根，https://nodejs.org/api/fs.html#fspromisesmkdtempdisposableprefix-options ）；Playwright `testInfo.outputPath` 越出 outputDir 就报错（https://playwright.dev/docs/api/class-testinfo ）；`del` 默认拒删当前目录及其上级（开源 https://github.com/sindresorhus/del ）。三家做法相同：在删除口拒绝，不信调用方。不接 `del`：本文件零依赖、被构建测试单文件拷走。

## 6. 三条路

| 选项 | 做什么 | 代价 | 同一类还会不会出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 只改出事的那条走查 | 最小 | 会，任何一条线下次照样能写错 | 再删一次别人的文件 | 否 |
| 换一种做法 | 根只能明说或新发；删除只剩一个主人，登记和删除共用一个判断（判断形状照 `del`） | 本 PR | 反推根这条路不存在；仍可能的是显式传一个别的普通目录 | 过去能删的危险根现在报错 | 是 |
| 删掉 | 删掉自动收尾 | 小 | 不会误删 | 回到 10-28 磁盘被占满 | 否 |

## 7. 用户要权衡的核心

宁可收尾当场报错，也不替调用方猜哪个目录是它的。

## 特征测试清单

`scripts/_test-temp.node-test.mjs`（分配、回收、杀后回收现状）；新增 `scripts/_test-temp-owned-only.node-test.mjs`。复查日 2027-01-24：预测这一个月内没有测试收尾删到试验目录之外的事件，量具是逃逸账本与协调记录。
