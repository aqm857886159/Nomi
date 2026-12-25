# 模型雷达的查询和付费授权

**这一处的全图在哪**　表外。SessionStart 和手动清单进入 `model-radar.ts`，独立探活进入 `model-liveness.ts`。

### 0. 一句话根因

查询命令同时持有查本机凭据和生成的能力，安全性依赖每个调用者传对参数。

### 1. 归类表

| 记录 | 直接原因 | 类 |
|---|---|---|
| 98f842d2a5 | 钩子单独传跳过参数 | 授权放在调用方 |
| 2d3185e8f6 | 开场钩子等外部抓取完成 | 读结果和执行耦合 |
| 本次隔离复现 | 缺密钥查资料，有环境密钥且无近期收据发起 24 次模拟 POST | 查询带出付费执行 |

### 2. 为什么这一类会一直出现

⑫ 点了等于以为的。操作者要查有哪些新模型。旧测试只检查钩子的参数拼写，手动命令和钩子都没有在文件与 HTTP 边界核对实际动作。

### 3. 不改结构会怎样

用 `node --test scripts/model-radar.node-test.mjs` 复查。只给钩子加开关，缺少环境密钥时仍会读资料。只去掉资料查找，环境密钥和过期收据仍能触发付费请求。

### 4. 靶子独立性检查

验收条件取自协调给出的隔离复现。修改前先在 CLI 子进程拦截资料查找和请求，同时要求真的写出索引差异，明确确认后能发出与预告一致的模拟请求。全部拦截也过不了。

### 5. 这一整块归谁（P0）

这一整块：模型雷达的来源选择、探活批次与授权。
归谁：清单由 scripts/model-radar.ts:1 负责，每周探活由 scripts/model-liveness.ts:1 负责，端点和最小请求由 electron/catalog/apimartVendor.ts:34 声明。
我们哪里绕开了它：修前 scripts/model-radar.ts:277 回退本机资料，scripts/model-radar.ts:700 默认启动探活，环境凭据足以触发生成。

**成熟实现对照**　[L1 Terraform plan](https://developer.hashicorp.com/terraform/cli/commands/plan) 先列计划，[apply](https://developer.hashicorp.com/terraform/cli/commands/apply) 在无法取得批准时停止。L2 和 L3 参考 [GitHub CLI 的独立删除命令和确认参数](https://github.com/cli/cli/blob/trunk/pkg/cmd/release/delete/delete.go)。本仓沿用 `scripts/eval-run.mjs` 的 `--spend-ok`，复用供应商请求构造、缓存锁和原子写。到期模型和价目由 Nomi 种子与收据决定。

### 6. 三条路与推荐

| 路径 | 代价和风险 | 判断 |
|---|---|---|
| 每个调用者补跳过参数 | 新入口仍可能漏传，资料读取照旧 | 放弃 |
| 拆开查询和探活 | 需要明确确认一次，能按七日收据去重 | 采用 |
| 删除资料回退 | 查鉴权目录时需显式提供环境变量，保留公开索引和已有快照 | 同时采用 |

### 7. 用户要权衡的核心

每天开工只读公开索引。操作者自行决定何时提供环境密钥查更多目录，何时按列明的批次和估算费用执行探活。
