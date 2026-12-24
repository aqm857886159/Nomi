# 方向检查：快检自己猜测试归谁跑

**这一处的全图在哪**：表外。改动清单 → `scripts/test-focused.mjs` 选测 → 按车道交给 vitest / `node --test`；车道表在 `scripts/lib/testLanes.mjs`（登记见 `docs/engineering/concept-owners/delivery.test-lanes.json`）。

### 0. 一句话根因

车道表早就有了，选测脚本却另留一份「看后缀就算 vitest 的」，三条选进来的路各判各的。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 12-12 `fd4c8cb57` | 只改文档，读它的测试漏选。补这条路时手抄了一份「别的车道」正则 | 脚本自己猜归属 |
| 12-12 `a629e38c3` | 有同名测试就不再查依赖图，漏掉下游 | 脚本自己猜「谁验这份改动」 |
| 本次 | 只改 `tests/ux/design-lab/design-lab.visual.spec.mjs`，按后缀交给 vitest，回「No test files found」退出 1 | 脚本自己猜归属 |

12-12 的 `67f374810` 把手抄正则换成读车道表，但只换了「读文档的测试」那条路，直接改到的和同名的两条没动。以前没红，是同一批里总有别的 vitest 文件陪着。

### 2. 为什么这一类会一直出现

归属在「选进来」的时候判，路多一条就要多判一次，漏一条没有东西会红。铁律 ⑩ ⑪ ⑫ 不适用：不涉及创作者的参数和点击。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 只改一份 `tests/agent-runtime/*.test.mts` 也会红 | 旧代码对 `attachments.test.mts` 选出的就是 vitest（已验证） |
| 只删测试的改动也会红 | 旧代码把不存在的路径照样交出去，`node --test` 对缺文件退出 1（已验证） |

### 4. 靶子独立性检查

旧单测「changed Vitest tests are run directly」拿的是 `electron/foo.test.mjs`，没有车道认领它，正好把猜错的结果当成对的。这次改成真归 vitest 的文件。真入口用 #2276 那轮的原样改动复现：旧的退出 1，新的退出 0 并点名由谁跑。

### 5. 这一整块归谁（P0）

这一整块：一份测试文件归哪条车道跑。
归谁：`scripts/lib/testLanes.mjs:74`（`isDefaultVitestFile`）和同文件的 `otherLaneOf`、`findOrphanTests`。
我们哪里绕开了它：`scripts/test-focused.mjs` 的 `isVitestFile`、`vitest.config.ts` 的 `TEST_STYLE`，各有一份后缀规则，这次都删。

**成熟实现对照**：Jest 直接给的路径和依赖图反查出来的，都过同一个 `isTestFilePath`：[SearchSource.ts](https://github.com/jestjs/jest/blob/e0c48c21d776e0fa9b6c1d1cad945673463ec376/packages/jest-core/src/SearchSource.ts#L177-L243)。我们照这个做。不能整块换成它，因为 Playwright、tsc 编译后 `node --test` 这几条车道 Jest 和 vitest 都不认识，车道表是仓库自己的事实。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 同一类还会不会出现 | 推荐 |
|---|---|---|---|---|
| 沿原方向修 | 直接改到的那条路也加一道排除 | 最小 | 会，下一条选进来的路再漏一次 | 否 |
| 换一种做法 | 三条路只管选，出口问一次车道表；两份后缀规则删掉 | 选测结果多两项：归别人跑的、没人认领的 | 不会：不经过出口就进不了命令 | **是** |
| 删掉 | vitest 命令加 `--passWithNoTests` | 一个参数 | 会变成悄悄不跑 | 否 |

### 7. 用户要权衡的核心

没有要权衡的，只影响开发侧快检。

## 特征测试清单

`scripts/test-focused.node-test.mjs`（归别的车道的用例直接从 `OTHER_LANES` 出，新加一条车道自动测到；同名测试、没人认领、已删除、普通 `.test.ts` 各一条）、`scripts/vitest-lanes.test.ts`（孤儿自检）。
