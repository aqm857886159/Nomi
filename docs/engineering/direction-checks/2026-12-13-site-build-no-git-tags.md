# 方向检查：官网部署构建依赖检出环境的 git 标签与构建机字节差异（L-site-deploy）

**这一处的全图在哪**：表外。官网静态构建与线上部署链路：显式发布元数据刷新（`scripts/site/refresh-releases.mjs` → `marketing/data/site-data.json` + `marketing/data/release-dates.json`）→ 构建路径（`pnpm run build:site`：`scripts/site/export-site-data.mts`、`scripts/marketing/changelog-page.mjs`、`scripts/build-marketing-docs.mjs`、`scripts/build-marketing-site.mjs`）→ CI 门岗（`.github/workflows/quality-gate.yml` 全历史检出 vs Cloudflare Workers Builds 无标签浅克隆）→ 合入前预检（`scripts/merge-preflight.mjs`）。

### 0. 一句话根因

官网构建路径把环境里的 `git tag` 当成隐式第二输入源，而 CI 用 `fetch-depth: 0` 带标签检出、`merge-preflight` 又不检查 Cloudflare `Workers Builds: nomi` 状态，导致「仓库已提交的 `marketing/`」与「Cloudflare 无标签浅克隆部署出来的 `marketing/`」形成双源分叉且门岗全盲。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 线上 `/skills/director-3dbox` 与 `/en/skills/director-3dbox` 返回 404，12 个导演技能页缺 3D-BOX 卡片 | `scripts/site/export-site-data.mts:51` 生成模式调用 `resolveReleasedVersion()` 读 `git tag`；Cloudflare 浅克隆无标签静默返回 `null`，`available-since: 0.24.0` 的技能被过滤并作为孤儿页删除 | 构建路径读环境 git 双源 |
| 线上 `/changelog` 与 `/en/changelog` 18 个历史版本 `cl-date` 日期丢失 | `scripts/marketing/changelog-page.mjs:30` `readGitTagDates()` 读 `git tag`；浅克隆无标签静默返回空表 | 构建路径读环境 git 双源 |
| PR `#1840` 等跨平台 `build:site` 在 Ubuntu 与 macOS 产出 `site-media.json` / Pagefind 索引二进制漂移 | `export-site-data.mts` 无条件重跑 Skia 光栅化、`build-marketing-docs.mjs` 在 HTML 未变时覆盖跨平台 Pagefind 汇总二进制 | 构建输出未锁已提交真源 |
| PR `#1896` 头 `60f23d0c1` 上 `Workers Builds: nomi` 为 `FAILURE`，`merge-preflight` 仍报「扫描干净」 | `scripts/merge-preflight.mjs` 只汇总 GitHub Actions job，未校验外部部署检查 `Workers Builds: nomi` | 部署门岗盲区 |

### 2. 为什么这一类会一直出现

「发布元数据从 git 标签采集」和「把源码构建成静态站点」是两个不同阶段的职责，之前混在 `pnpm run build:site` 同一步里，并用「拿不到标签就返回 `null` / `{}`」兜底：
1. 本地和 GitHub Actions（`fetch-depth: 0`）有标签、或者跑 `--check` 时只读 `site-data.json`，永远走不到无标签生成分支；
2. Cloudflare Workers Builds 默认浅克隆无标签（仅注入 `WORKERS_CI=1`），每次线上部署都悄悄走空值兜底分支，产出跟仓库提交版不同的页面；
3. `merge-preflight` 不盯 `Workers Builds: nomi`，即便部署构建自身红了也不会拦合入。

三条体验铁律：不适用（本问题属官网静态构建可复现性与部署门岗，不涉及桌面端意图草稿 ⑩、模型参数入口 ⑪ 或界面点击目录 ⑫；用户可见坏结果「线上 3D-BOX 404 与更新日志日期丢失」在同一次修复中随构建确定性一并恢复）。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 以后任何新加 `available-since` 的技能或新发版标签，仓库里提交了页面，Cloudflare 部署上线后照样 404 或缺卡片、缺日期 | `git clone --depth 1 --no-tags file://$PWD /tmp/probe && WORKERS_CI=1 pnpm --dir /tmp/probe run build:site && git -C /tmp/probe status --porcelain marketing/` 非空 |
| 某个 PR 让 Cloudflare `Workers Builds: nomi` 构建失败但 GitHub Actions 绿，合入 `main` 后线上官网停在旧版不再更新 | `node scripts/merge-preflight.mjs 1896` 在旧代码下退出码为 0 |

### 4. 靶子独立性检查

- 尺子是真实的无标签浅克隆 `git clone --depth 1 --no-tags` 下跑 `WORKERS_CI=1 pnpm run build:site` 后的 `git status --porcelain marketing/`，以及 GitHub 上 PR `#1896` / `#1894` 真实的 Cloudflare `Workers Builds: nomi` 检查记录，与实现代码独立。
- 没有「修对了反而掉分」的先例。

### 5. 这一整块归谁（P0）

这一整块：官网静态站构建的发布元数据真源与无标签浅克隆部署可复现性
归谁：已提交的 `marketing/data/site-data.json`（`releasedVersion`，由 `scripts/site/released-version.mjs:31` 只读校验）与 `marketing/data/release-dates.json`（版本日期，由唯一刷新入口 `scripts/site/refresh-releases.mjs:34` 显式写入）；对齐 Cloudflare Workers Builds 无标签浅克隆构建约定（https://developers.cloudflare.com/workers/ci-cd/builds/ ）
我们哪里绕开了它：`scripts/site/released-version.mjs:39`（`resolveReleasedVersion` 读 `git tag` + 环境变量并静默退回 `null`，被 `scripts/site/export-site-data.mts:51` 生成模式调用）与 `scripts/marketing/changelog-page.mjs:30`（`readGitTagDates` 读 `git tag` 并静默退回 `{}`）；同时 CI 缺无标签浅克隆重建门岗、`scripts/merge-preflight.mjs` 漏看 `Workers Builds: nomi`

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在 `resolveReleasedVersion` 和 `readGitTagDates` 里加「读不到 git 标签就回退读已提交 JSON」 | 小 | 会：本地/CI 有标签时读标签、Cloudflare 无标签时读 JSON，双源形状仍在，任何未提交标签变动都会在本地与线上分叉 | 违反「无双源回退」约束 | |
| 换一种做法 | 物理拆开采集与构建：`pnpm run build:site` 全程（生成与 `--check` 同源）只读已提交的 `site-data.json` 与 `release-dates.json`，删除构建路径全部 `git` 读取与静默 `null` 分支；新增唯一写入脚本 `pnpm run site:refresh-releases`（无标签报错退出）接入 `.github/workflows/site-data-sync.yml`；CI `Contracts` 按站点路径触发 `scripts/site/check-shallow-site-build.mjs` 无标签浅克隆重建校验；`scripts/merge-preflight.mjs` 在 `Workers Builds: nomi` 非绿时判红 | 中（一轮内闭环） | 不会：构建路径零 git 调用 + 无标签浅克隆门岗当场拦任何偷读 git 历史的改动 + 部署红灯禁合 | 低：已提交 `marketing/` 与主干一致，仅增 `release-dates.json` | ✅ |
| 删掉 | 删掉 `available-since` 门控与更新日志版本日期展示 | 小 | 官网其他读 git 的地方仍可能复发 | 直接砍掉未发版技能隐藏能力与更新日志日期信息，损害用户价值 | |

### 7. 用户要权衡的核心

无需用户额外拍板：方向与做法已在任务书定死，线上直接恢复仓库已提交并验收过的页面与日期。

## 特征测试清单

- `scripts/site/released-version.node-test.mjs`：锁住构建路径零 `child_process` / 零环境变量读取、缺失或非法 JSON 直接抛错、`refreshSiteReleases` 无标签克隆非零退出、有标签写出 `0.25.0` 与版本日期、`exportedSkillNames` 参数注入门控、`evaluateShallowMarketingStatus` 与 `shouldRunSiteDeployRebuild`、`site-data-sync.yml` 刷新顺序。
- `scripts/merge-preflight.node-test.mjs`：锁住 `Workers Builds: nomi` 在 `FAILURE` / `TIMED_OUT` / `CANCELLED` / `IN_PROGRESS` / 重跑失败等状态下判红（退出码 1），在 `SUCCESS` / `SKIPPED` / 重跑变绿时放行。
- `scripts/site/check-shallow-site-build.mjs`：无标签浅克隆 `WORKERS_CI=1 pnpm run build:site` 实测 `marketing/` 零差异（旧案 `f58684bea` 34 处差异；接回任一读标签函数当场红）。
