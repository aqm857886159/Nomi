# 方向检查：模拟部署门岗继承 CI 环境变量，与 Cloudflare 构建环境不一致（L-site-gate-env）

**这一处的全图在哪**：表外。官网部署重建门岗 `scripts/site/check-shallow-site-build.mjs`（CI Contracts 步骤 `.github/workflows/quality-gate.yml` 调用）→ 子进程 `pnpm run build:site` → `scripts/build-marketing-site.mjs` 的 `resolvePublishedBaseRef`。

### 0. 一句话根因

门岗要模拟的是 Cloudflare Workers Builds 的构建环境，却用「继承父进程环境」起构建子进程，GitHub Actions 的变量（`ROOT_CAUSE_BASE_REF` 等）被一并带进去，门岗环境不等于部署环境。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| PR #1896 合并引用在 CI Contracts 红：`ROOT_CAUSE_BASE_REF is unavailable` | 门岗 `env: { ...process.env, ... }` 继承了 CI 的 `ROOT_CAUSE_BASE_REF`，深度为 1 的克隆里没有基线提交 | 门岗环境与部署环境不一致 |
| #1898 无标签浅克隆门岗上线 | 只在没有 CI 变量的环境验过，没有「门岗环境 = 部署环境」的断言 | 同上 |

### 2. 为什么这一类会一直出现

继承环境是黑名单思路：CI 每多加一个变量，门岗就多带一个部署里没有的输入。构建路径本应只读已提交文件和 Cloudflare 默认变量，门岗没有任何地方把这一点写成可检查的东西。三条体验铁律：不适用（官网构建门岗，不涉及 ⑩ ⑪ ⑫）。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| CI 再加任一变量并被构建脚本读取，门岗与部署再次分叉 | 单测：父环境设任意 `GITHUB_*` / `ROOT_CAUSE_BASE_REF`，`buildCloudflareBuildEnv` 结果里必须没有 |

### 4. 靶子独立性检查

- 尺子是 CI 原始红灯（run 49060145688）与本机 `ROOT_CAUSE_BASE_REF` 设置后的同组合重跑，与实现独立。
- 没有「修对了反而掉分」的先例。

### 5. 这一整块归谁（P0）

这一整块：官网部署重建门岗的构建环境
归谁：Cloudflare Workers Builds 默认构建变量清单，https://developers.cloudflare.com/changelog/post/2025-06-10-default-env-vars/ ；我们唯一的主人是 scripts/site/check-shallow-site-build.mjs（`buildCloudflareBuildEnv`）
我们哪里绕开了它：scripts/site/check-shallow-site-build.mjs 原 `env: { ...process.env, WORKERS_CI: '1', ... }`，用继承环境，没按这份清单构造环境。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 继承环境后逐个删 `ROOT_CAUSE_BASE_REF` 等 | 小 | 会：CI 新增变量就漏 | 低 | 否 |
| 换一种做法 | 显式白名单（工具链变量 + Cloudflare 默认变量）构造子进程环境，删掉 `...process.env` | 小 | 不会：环境里只有清单内的键 | 工具链缺变量时构建报错，实测覆盖 | 是 |
| 删掉 | 删门岗 | 小 | 部署重建不再有 CI 拦截，回到 #1896 前的盲区 | 高 | 否 |

### 7. 用户要权衡的核心

无需用户拍板：任务书已定做法，门岗只做到与 Cloudflare 构建环境一致。

## 特征测试清单

- `scripts/site/released-version.node-test.mjs`：新增构建环境白名单单测（无 `ROOT_CAUSE_BASE_REF` / `GITHUB_*` / `VOCAB_BASE_REF`，有 `WORKERS_CI=1`，父进程设 `ROOT_CAUSE_BASE_REF=deadbeef` 传不进去）。
