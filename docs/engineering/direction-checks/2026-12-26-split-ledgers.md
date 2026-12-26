# 方向检查：几本人人都改的大账，和每次推送都重读的老案卷

**这一处的全图在哪**：表外。根因合同在 `docs/fixes/`，概念登记在 `docs/engineering/concept-owners/`，归属账在 `scripts/boundary-owners-ledger.json`，工具清单在 `scripts/model-face-baseline.json`。总图是 nomi-collab#369 引的 PR-W3。

### 0. 一句话根因

互不相干的记录挤在同一个文件里，而且用「放在哪个目录」当记录的身份。前一半让两条分支必撞，后一半让老案卷搬不动，只好每次全读。

### 1. 归类表：现象 → 直接原因 → 类

以下数字都量自 2026-12-26 的主干，窗口是前 14 天。这段时间的 1,400 次合并用 `git merge-tree` 重演了一遍，205 次撞过文件。

| 现象 | 直接原因 | 类 |
|---|---|---|
| 归属账撞了 18 次，是代码仓里撞得最多的一份（和 `self-written.json` 并列）；44 个提交改过它，35 个是为 11 月以前的合同改锚 | 代码每搬一次家，就要到同一个数组里补一行 | 一条记录没有自己的文件 |
| 工具清单撞了 2 次，两次都是同一个工具两边都改了，拆开也照撞。它真正的毛病是个数：两条分支各加一个工具，两边都写 46，git 合得很顺，主干上其实有 47 个 | 总数手写在大文件里，门岗脚本里还有一份 | 同上 |
| 推送前三道检查各自把 1,223 份合同读一遍，根因那道还把主干上的再读一遍 | 没有「这次改到了哪几份」这个入口 | 身份和目录绑死 |
| 想把老合同挪进归档目录，历史校验、退役凭据、冻结账、复发引用一起报红 | 这几处都拿整条路径当合同的名字 | 同上 |

### 2. 为什么这一类会一直出现

10-07 已经治过一次：逃逸账本和概念登记拆成一条一个文件，共用 `scripts/lib/entryDirectory.mjs`。那次只拆了当时撞得最凶的两本，没有回头看还有谁是同一个形状。归属账和工具清单留在原地，两个月后变成新的热点。

体验铁律：⑩⑪⑫ 都不适用，这里没有界面，也不碰创作者的项目。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 两条分支各给归属账加一行，后合的那条必冲突 | `scripts/boundary-owners.node-test.mjs` 用真的 `git merge` 演，旧形状必红 |
| 两条分支各加一个工具，合上以后主干的个数不对 | `scripts/model-face-snapshot.node-test.mjs`，同样用真的 `git merge`，旧形状必红 |
| 案卷每月再长一两百份，推送前读的份数跟着长 | 数推送前三道检查打开了几份合同，改前改后各数一次 |
| 归档以后，旁支还拿旧路径引用老案卷，链接打不开 | 根因检查列出「引用写着旧位置、案卷已经在归档里」的地方 |

### 4. 靶子独立性检查

- 冲突测试用真的 `git merge`，不比对我们自己写的文件格式。
- 工具名单是手写的，跟着错的装配一起改就成了自己对自己。该有哪些工具另从 `electron/shared/agentCapabilities/verbs/` 的声明里数，重算之前也对一遍（#2396 独立复核找到的洞）。
- 两头都要红：什么都不做（还是一本大账）时合并冲突；全部拦下时，正常加一条也过不了。
- 改前改后读进来的数据要一样：归属账那几个总数（2,871 条声明，其中在位 2,527、改锚 150、退役 106、待查 9、读不了 79）和工具清单的整份字节，都拿改前主干上的结果当标准。

### 5. 这一整块归谁（P0）

这一整块：仓库自己的几本登记账怎么存、怎么读、怎么让并行分支不撞。
归谁：唯一主人 `scripts/check-concept-owners.mjs:1`（概念与归属），存法归 `scripts/lib/entryDirectory.mjs:1`（一条一个文件，10-07 起逃逸账本和概念登记已经在用）。
我们哪里绕开了它：`scripts/boundary-owners.mjs:139` 自己读一本整份大账，另配一道 `scripts/check-boundary-owners.mjs`；`scripts/check-model-face-frozen.mjs:34` 自己写整份快照；`scripts/root-cause-contracts.mjs:342`、`scripts/boundary-owners.mjs:273`、`scripts/check-root-cause-contracts.mjs:87` 各自把 `docs/fixes/` 顶层写死成合同的位置。

**成熟实现对照**

- L1：[changesets](https://github.com/changesets/changesets/blob/%40changesets/cli%402.29.0/docs/detailed-explanation.md)，每次改动写一份 `.changeset/UNIQUE_ID.md`，发版时才汇总。任务书给的主干链接已经失效（2026-11-12 的 #2366 删了旧文档），这里引带版本号的那一份。我们照它的意思：改一条就只动一个文件，总数在读的时候算。
- L1：[Blurb](https://github.com/python/blurb#overview)，CPython 为了消掉 `Misc/NEWS` 的冲突，把它拆成许多小文件，拼起来就是原来那份。它还把旧条目按版本收成一份份归档，`next/` 里只留还没发布的。我们照它分「正在用的」和「归档的」，按月收老案卷。
- L2：[rust 的 tests/ui](https://github.com/rust-lang/rust/blob/master/src/tools/tidy/src/ui_tests.rs)，老用例从 `tests/ui/issues/` 分批搬到按主题分的目录（如 [#145332](https://github.com/rust-lang/rust/pull/145332)），同时有一份只许减、不许加的名单，文件搬走了名单没跟上就报红。我们照它：归档以后还写着旧位置的引用，检查点名报出来。
- L3：不适用，没有界面。

拆小文件不需要接库：changesets 和 Blurb 是给更新日志用的，汇总方式和我们的登记不一样，能搬的是「一条一个文件」这个存法，仓里已经有一份实现，直接用。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 大账不动，给 git 配一个合并 JSON 的驱动 | 每台机器都要装；GitHub 网页上不认 | 会。合并队列和网页合并照样冲突 | 合出来的内容没人看过 | |
| 换一种做法 | 合同按名字认，不按目录认；归属账每份合同一个文件，住进概念登记；工具清单每个工具一个文件，顺序单独一份；推送前只看这次改到的 | 一次搬 870 份，要改引用；开着的分支合主干时跑一条转换命令 | 不会从这几本账冒出来。两条分支动同一份合同、同一个工具才会冲突，那是真冲突 | 漏改的引用打不开，检查会点名 | ✅ |
| 删掉 | 归档的老合同不再核「主人还在不在」，归属账 344 行里 321 行直接没了 | 少一层保护：老合同点过名的主人被删掉时没有人说话 | 不会 | 这是在减检查，要协调先看过概念登记那份「真拦下过什么」的名单再定 | 单独报，这次不做 |

### 7. 用户要权衡的核心

没有。创作者看不到这几本账，项目和设置都不受影响。

## 特征测试清单

- `scripts/boundary-owners.node-test.mjs`（原名 `check-boundary-owners.node-test.mjs`，检查并进概念登记后改名）、`scripts/boundary-moves.node-test.mjs`、`scripts/check-concept-owners.node-test.mjs`：归属账的全部判据，断言不改。
- `scripts/check-root-cause-contracts.node-test.mjs`：历史校验和改动校验。
- `scripts/check-model-face-frozen.node-test.mjs`：少一个、换顺序、改一句话都要红。
