# 2026-12-23 复杂度存量豁免在 CI 的归属检查（PR #2211）

**这一处的全图在哪**：表外。推送前 → lint:changed，Contracts 主作业 → lint:ci（拆出的 hooks 作业只运行钩子检查）。改后两路均经 lintDiff → judgeComplexityReplacements，CI 另跑全仓 ESLint。

### 0. 一句话根因

合并者需要换台机器也能确认旧豁免没有转给新函数，但原 CI 只知道每个文件里有几处超限，函数归属判断仅在推送前执行。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| #2211 盲审 P2，同文件换掉超限函数，原 lint:ci 退出 0 | 旧函数消失，新函数占用同一条额度 | 合并入口丢了归属判断 |
| 保留旧函数并用行内指令隐藏新增超限，原 lint:ci 退出 0 | CLI 接受行内抑制，未复核被抑制的诊断 | 同上 |

### 2. 为什么这一类会一直出现

最早漏在门岗设计。全仓扫描覆盖更多文件，却只看到一个版本。原 scripts/check-quality-gate-workflow.node-test.mjs:659 甚至固定了这条单版本命令。判定函数单测能证明算法有效，无法证明合并入口执行过它。⑩⑪⑫ 均不适用，本案没有创作参数、模型选项或点击行为。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 换一台没装钩子的机器，同文件换人仍会绿 | 临时仓库冻结一条，换函数后再追加空提交，执行原 lint:ci |
| 只补文件计数仍会漏掉行内禁用 | 保留旧函数，新增受 eslint-disable complexity 保护的超限函数，再跑同一命令 |

### 4. 靶子独立性检查

反例来自独立盲审，回归夹具与修复同线。用真实命令的退出码和具体诊断验收，另要求旧函数只移行时通过，排除全拦。未见修对反降分的证据。夹具没有覆盖同名同位置重写，不能据此断言函数身份判断无遗漏。

### 5. 这一整块归谁（P0）

这一整块：变更文件中复杂度存量豁免的跨版本归属。
归谁：scripts/lint-changed.mjs:95 的 judgeComplexityReplacements 统一判归属，ESLint 10.4.1（package.json:376）负责复杂度诊断。
我们哪里绕开了它：修前 package.json:119 直接跑全仓 CLI，未传入基线，也未读取被抑制的诊断。

**成熟实现对照**　[ESLint 的批量抑制实现](https://github.com/eslint/eslint/blob/v10.4.1/lib/services/suppressions-service.js#L62-L74) 按文件和规则计数，可直接沿用，无法表达本仓“旧函数可留、新函数不可借用”的条件。[pre-commit 的执行器](https://github.com/pre-commit/pre-commit/blob/main/pre_commit/commands/run.py#L235-L280) 让调用者传入两个版本，共用选文件和执行逻辑。沿用这种分工，直接复用仓内判定，无需引入另一套钩子。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 同类复发入口 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在推送钩子多查行内指令 | 本机重复扫描 | 无钩子推送 | CI 仍漏 | 否 |
| 换一种做法 | 两个 Contracts 作业传基线，lint:ci 逐个变更文件共用 lintDiff，再跑全仓 ESLint | CI 增加差异检查 | 两路共用归属判定，新增入口需验证接线 | 基线选错会漏早期提交 | 是 |
| 删掉 | 只删 complexity 存量豁免，先拆完存量超限函数，保留原阈值 | 存量一次迁完 | 额度转借消失，行内禁用仍可漏 | 无关改动也被旧债阻塞 | 否 |

### 7. 用户要权衡的核心

合并者多等一次变更文件检查，就能独立验证豁免归属，开发者仍可逐步拆解旧函数。

## 特征测试清单（动结构前先锁住）

- scripts/eslint-script-coverage.test.mjs 覆盖原有归属判定、减债和行内禁用。
- scripts/check-quality-gate-workflow.node-test.mjs 覆盖两个作业的基线传递及无钩子临时仓库的真实 lint:ci。2026-12-30 复查时运行 `node --test --test-name-pattern='lint:ci compares|H4b focused Unit' scripts/check-quality-gate-workflow.node-test.mjs`，要求移行、替换后追加空提交、行内禁用依次退出 0、1、1，两项拒绝各命中对应诊断。任一偏离即重开，追到作业实际传入的基线和命令。
