# 方向检查：官网活演示构建混入桌面端发布媒体

**这一处的全图在哪**：表外（官网活演示构建 `vite.siteDemo.config.ts` 与静态站媒体清单 `scripts/build-marketing-site.mjs`、`scripts/check-site-live-demos.mjs` 之间的交界）。

### 0. 一句话根因

`vite.siteDemo.config.ts` 直接 `mergeConfig` 复用桌面端 `vite.config.ts`，未剔除仅服务桌面端「新版本亮点」的 `nomi-current-release-media` 插件，导致只要某正式版存在 `docs/release-notes/v<version>.showcase.json`，官网活演示产物 `marketing/assets/demo/` 就会混入桌面端 `hero.mp4` 等媒体，破坏 `worker/mediaAssetSizes.ts` 与 `check:site` 的一致性。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `release/0.25.1` 合入 `origin/main`（`#2171`）后 `build:site` 随后 `check:site` 报 `worker/mediaAssetSizes.ts` stale | `vite.config.ts:209` 的 `nomi-current-release-media` 在 `package.json` 升到 `0.25.1` 且存在 `docs/release-notes/v0.25.1.showcase.json` 时开始 emit `docs/release-notes/v0.25.1/hero.mp4`；`vite.siteDemo.config.ts` 未剔除该桌面端插件 | 跨目标构建复用缺少目标隔离（桌面端插件泄漏到静态官网产物） |

### 2. 为什么这一类会一直出现

`main` 上 `package.json` 为 `0.25.0` 且不存在 `v0.25.0.showcase.json`，所以 `nomi-current-release-media` 在 `main` 上一直是空操作，`#2171` 单独合入时不会触发；只有切版到 `v0.25.1` 并合入 `#2171` 后才暴露。根本原因是把桌面端专属的构建插件放在共享基配置里，下游 web 构建没有显式剔除也没有门岗拦「混入非 web 发布媒体」。

#### 三条体验铁律

不适用：本问题是官网与发布构建管线的跨目标产物隔离缺陷，不涉及草稿参数、模型档案入口或可点目标预期对照。

### 3. 不改结构的话，接下来会冒出什么（2–3 个可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 每次发新版本且新增 `docs/release-notes/v<X>.showcase.json`（含视频）时，执行 `build:site && check:site` 都会报 `worker/mediaAssetSizes.ts` stale | 在 `marketing/assets/demo/docs/release-notes/` 下放置模拟 `hero.mp4` 后运行 `pnpm run check:site` |
| Cloudflare 静态部署产物会多携带 ~1 MB 无用的桌面端「新版本亮点」视频与双语截图 | `find marketing/assets/demo -name '*.mp4'` 非空 |

### 4. 靶子独立性检查

- 报错来自既有 `scripts/build-marketing-site.mjs --check` 与 `scripts/marketing/serving-contract.test.mjs`，不是本修复新写的测试。
- 不修改 `worker/mediaAssetSizes.ts` 预期值去迁就混入的 `.mp4`（那会让无 `build:site-demo` 的 CI 反而变红）。

### 5. 这一整块归谁（P0）

这一整块：官网活演示构建的插件集合与产物边界校验。
归谁：`vite.siteDemo.config.ts:1`（基于 `vite.config.ts` 的官方 `mergeConfig`）与 `scripts/check-site-live-demos.mjs:1`（活演示产物门岗）。
我们哪里绕开了它：`vite.siteDemo.config.ts` 在 `mergeConfig(resolved, ...)` 前未过滤 `vite.config.ts:209` 的桌面端专属插件 `nomi-current-release-media`；`scripts/check-site-live-demos.mjs` 之前也只核对 `site-demo.html` 引用的 JS/CSS 是否存在，未核对同目录是否混入 `docs/release-notes/`。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在 `worker/mediaAssetSizes.ts` 提交 `/assets/demo/docs/release-notes/v0.25.1/hero.mp4` | 每版变脏 | 会；无 `build:site-demo` 的 CI 立刻红，且白传 1 MB 桌面媒体 | 高 | 否 |
| 换一种做法 | 在 `vite.siteDemo.config.ts` 过滤 `nomi-current-release-media`，并在 `scripts/check-site-live-demos.mjs` 加 `--built` 反例门岗（拦 `docs/release-notes/` 混入） | 几行配置与一个单测 | 不会再由 `nomi-current-release-media` 混入；若未来新增其它桌面端 emit 插件需同样列入 `DESKTOP_ONLY_PLUGINS` | 低 | 是 |
| 删掉 | 删除 `vite.siteDemo.config.ts` 改手写完整 Vite 配置 | 要重复维护别名/插件，易与桌面端漂移 | 可能出现行为漂移 | 中 | 否 |

### 7. 用户要权衡的核心

在「不重复维护整套 Vite 配置」的前提下，用最小过滤表与构建门岗保证官网活演示绝不打包桌面端发布媒体。

## 特征测试清单（动结构前先锁住）

- `scripts/check-site-live-demos.node-test.mjs`（新增 `red: desktop release-notes media leaked into marketing/assets/demo/` 反例）
- `scripts/marketing/serving-contract.test.mjs`（`4/4`，核对 `MEDIA_ASSET_SIZES` 与 `marketing/` 媒体文件一一对应）
- `scripts/site/check-shallow-site-build.mjs`（无标签浅克隆部署重建与仓库已提交 `marketing/` 一致）
