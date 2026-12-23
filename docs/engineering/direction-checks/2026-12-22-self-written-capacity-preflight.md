# 方向检查：自写源码容量棘轮与并行 PR 合并前防叠加守卫

**这一处的全图在哪**：表外（仓库治理交付门岗，不在产品交接处 `seams.json` 内）

### 0. 一句话根因

并行 PR 各自在旧基线上通过了 `check:self-written`，但合并前扫描 `scripts/merge-preflight.mjs` 从未对 `baseSha + headSha` 的内存合并树复算 `scripts/self-written-loc-baseline.json`，导致 `#2181` 引入上限后旧基线 PR `#2182` 合入即叠加超限 26 行打红 `main`。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `main` QG `51063189835`（`904f0143c`）`check:self-written` 红灯 | `#2181`（`56b5e963a`）新加 `maxLoc: 57891`；`#2182` 在 `bc54c9787` 上过 CI 并向 `mcp-domain-glue`（含 `mcpCancellation.ts +12`、`mcpInputValidationDetails.ts +13` 等）净增 26 行，合入后总计 `57917 > 57891` | 并行 PR 累计棘轮在合并边界漏检 |
| 历史多次 `scripts/merge-preflight.mjs` 修复（近 14 天第 5 次） | 每增加一类全局/跨文件基线或交付检查，合并前扫描都滞后于单分支门岗，直到线上合红才补 | 合并边界未共用单源规则 |

### 2. 为什么这一类会一直出现

单分支 CI 只看 `merge-base..HEAD` 与 PR 自己的 `base` 检出，结构上不可能提前看到另一条并行 PR 刚合入 `main` 的新增行数或新收紧的 `maxLoc`。如果 `merge-preflight.mjs` 不在合并前针对 `git merge-tree --write-tree baseSha headSha` 跑同一套容量判据，并行合入越多，叠加撞棘轮的概率就越高。

此外，本次精简 `electron/capabilityCore/mcpInputValidationDetails.ts`（`158 → 114` 行，`-44` 行）命中了自写登记条目 **`mcp-domain-glue`**（`docs/engineering/self-written.json`）：它属于 MCP 领域参数报错格式化胶合，本次仅消除样板（`localizedReason` `switch` 改静态 `REASONS` 表）而不抬高 `maxLoc`、不删 `mcpCancellation.ts`、不改 `domainRoots`，全部导出签名及概念登记符号 `extractSchemaValidationDetails` 保持不变。

#### 三条体验铁律（类根因必须落到其中一条或明确不适用）

不适用：本复盘处理的是工程交付门岗与合并前容量棘轮，不改变创作者可见的模型参数、意图抽取或按钮点击行为（`mcpInputValidationDetails.ts` 行为等价精简，由 117 条定向 MCP 单测钉住）。

### 3. 不改结构的话，接下来会冒出什么（2–3 个可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 两个并行 PR 同时修改 `mcp-domain-glue` 文件并分别通过各自 CI，合并后再次打红 `main` 的 `check:self-written` | 在 `scripts/merge-preflight.node-test.mjs` 构造 `base` 分叉后新增 `maxLoc=3`、PR 将 `src/glue.ts` 改至 4 行，修复前 `runPreflight` 退出 `0`（漏拦） |
| 某 PR 自行调大 `scripts/self-written-loc-baseline.json` 的 `maxLoc` 且在旧 `base` 上漏过合并检查 | 在 `scripts/merge-preflight.node-test.mjs` 构造 `maxLoc: 3 → 10`，修复前 `runPreflight` 退出 `0`（漏拦） |

### 4. 靶子独立性检查

- 尺子是既有单源核心 `scripts/self-written-lib.mjs`（`selfWrittenScope`、`isProductionCode`）与 `scripts/lib/gitPaths.mjs`（`countTextLines`），`merge-preflight.mjs` 不另写计数逻辑。
- 没有「修对了反而掉分」的先例；新增测试在修复前明确失败（`0 !== 1`），修复后旧案必拦、正例（`4 <= 4`）放行。

### 5. 这一整块归谁（P0）

这一整块：自写非领域源码容量棘轮与并行 PR 合并前防叠加守卫
归谁：scripts/self-written-lib.mjs:327（selfWrittenScope 单源作用域）+ scripts/lib/gitPaths.mjs:38（countTextLines 单源行数）+ Git 原生内存合并树 git merge-tree --write-tree（git 2.50.1，https://git-scm.com/docs/git-merge-tree）+ scripts/merge-preflight.mjs:180（合并前扫描边界）
我们哪里绕开了它：scripts/merge-preflight.mjs:220（run() 仅核 PR 自身 CI 与 fork..head 差异，未对 baseSha+headSha 合并树复算 scripts/self-written-loc-baseline.json，导致 #2181 引入上限后旧基线 PR #2182 合入即超 26 行）

关于自写登记 `mcp-domain-glue`：它包含 Nomi 独有的 MCP 报错字段映射与宿主配置胶合，目前不能整包换掉；待 Nomi 全面切到 Zod v4（W8 `feat/mcp-sdk-zod4`）后可继续删减其中的 schema 转换胶合（`mcpTransportSchemaFromZod.ts` 等），进一步压低 `maxLoc`。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 仅在本次精简代码或抬高 `maxLoc` | 低 | 会：下次并行 PR 仍会在合并后打红 `main` | 高（违反棘轮只减不增或反复红主干） | 否 |
| 换一种做法 | 精简 `mcpInputValidationDetails.ts`（-44 行，不抬高上限）+ 在 `scripts/merge-preflight.mjs` 接入 Git 原生 `merge-tree --write-tree` 并复用 `selfWrittenScope` / `isProductionCode` / `countTextLines` | 中（`~93` 行守卫 + 2 组临时仓回归测试） | `self-written-loc-baseline.json` 这一类合并叠加撞墙不会再出现；其他独立棘轮文件仍在 `residual_risks` 追踪 | 低（内存合并树，不改工作树，无基线旧仓直接放行） | **是** |
| 删掉 | 删掉 `scripts/self-written-loc-baseline.json` | 低 | 会彻底失去 P0 非领域自写源码防膨胀守卫 | 高（违背 P0） | 否 |

### 7. 用户要权衡的核心

在合并前花约 3.5 秒做一次内存合并树容量核验，换取并行 PR 队列不再因叠加超过自写上限而把 `main` 打红。

## 特征测试清单（动结构前先锁住）

- `scripts/merge-preflight.node-test.mjs`：34/34（新增 `#2181+#2182` 旧案必拦、正例放行、PR 调大 `maxLoc` 必拦，已验修前红 / 修后绿）。
- `electron/capabilityCore/mcpSelfHealing.test.ts`（93）、`electron/productionRun/productionGenerationOperationStore.test.ts`（15）、`electron/capabilityCore/mcpModelIdentityVocabulary.test.ts`（6）、`electron/capabilityCore/mcpToolErrorResults.test.ts`（3）：共 117/117 通过，钉住 `mcpInputValidationDetails.ts` 行为等价。
- `scripts/check-self-written.node-test.mjs`（26/26）与 `scripts/check-self-written.mjs`：`358` 个文件 · `57873` 行（上限 `57891`）。
