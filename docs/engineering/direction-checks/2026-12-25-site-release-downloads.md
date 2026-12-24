# 官网下载要求与失效链接的方向检查

**这一处的全图在哪**　表外。正式标签 → `site:refresh-releases` → `site-data.json` → 双语下载页。站点构建另产出根目录 `404.html` → Wrangler 错误响应。

### 0. 一句话根因

官网构建没有完整描述访客实际拿到的内容，发版记录漏了安装包的运行时，构建清单漏了失效链接需要的错误页。

### 1. 归类表

| 提交 / 问题 | 直接原因 | 类 |
|---|---|---|
| `01f67ec92c` 后仍有版本分叉 | 基线 `98e32a5c61` 的技能筛选读 0.25.0，首页 `softwareVersion` 读主干 0.25.1 | 发布数据只约束部分读者 |
| #2192（`785cbeadcc`）后 240 页均写 13+，无 macOS 12 步骤 | 主干升至 Electron 45.8.1，`v0.25.1:package.json` 仍为 43.4.1 | 用开发环境推断已发包 |
| 失效地址无返回入口 | `wrangler.json:9` 指定 `404-page`，构建未产出对应文件 | 混淆部署文件与可收录页面 |

### 2. 为什么这一类会一直出现

最早可在设计发版记录时拦住。原 `scripts/site/refresh-releases.mjs:84` 只保存版本号，模板另找运行时，开发版与正式版一跨系统门槛就会分叉。原构建把清单外的 HTML 当成退役页，手放 404 也会触发重定向检查。工作台铁律 ⑩⑪⑫ 不直接覆盖静态站，逃逸账 `USER-20261225-site-release-downloads` 由 `scripts/site/released-version.node-test.mjs` 发版矩阵结账。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 验证 |
|---|---|
| 只升级主干会提前劝退 macOS 12 用户 | 固定 v0.25.1，主干 Electron 从 43 改至 45，刷新前后逐字比对双语 HTML |
| 写死 12+ 会让下个包继续误导用户 | 模拟发布 0.26.0 / Electron 45，主干留在 43，查版本、两种芯片的 13+ 和旧步骤消失 |
| 手加错误页会被构建当作孤儿页 | 重建后用 Wrangler 访问深层错址，查 404、四个目标 200、站点地图零收录 |

2027-01-24 复查，任一偏差即重开。

### 4. 靶子独立性检查

旧 `tests/ux/marketing-home.static.mjs:67` 与页面同读主干，单独纠正页面会被误判。新测试与实现同轮编写，期望独立取自用户给定的两种发版情形、真实标签和 Electron 支持表。未见评分回滚。

### 5. 这一整块归谁（P0）

这一整块：官网已发布安装包的版本、系统要求、首次打开指引，以及站点失效地址的返回入口。
归谁：`scripts/site/refresh-releases.mjs:72` 从同一标签成对取值，`scripts/marketing/content.mjs:15` 统一派生下载信息，`scripts/build-marketing-site.mjs:59` 单独生成错误页。
我们哪里绕开了它：原 `scripts/build-marketing-site.mjs:20` 和 `scripts/marketing/content.mjs:14` 各读主干清单，原 `scripts/build-marketing-site.mjs:57` 未列 404 产物。

**成熟实现对照**　L1 用 [Git 2.50.1 的树内路径解析](https://github.com/git/git/blob/v2.50.1/object-name.c#L1914-L1919) 直接读标签文件。L2 按 [Electron 支持表](https://www.electronjs.org/docs/latest/breaking-changes#removed-macos-12-support) 在 44 切换到 13+。L3 用 [Cloudflare Workers 的 404-page](https://developers.cloudflare.com/workers/static-assets/routing/static-site-generation/#custom-404-pages) 返回最近的错误页，复用官网原生链接。只保留 Nomi 的双语安装指引与导航。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 同类复发点 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 写死 12+，手放 404 | 每次发版手改 | 新包、清理孤儿页 | 高 | 否 |
| 换一种做法 | 发版时用上方 Git 机制一次写入版本对，构建时独立输出双语 404 | 首次刷新数据 | 主干升级不再影响官网，未来仍须核对 Electron 支持表 | 低 | 是 |
| 删掉 | 仅删最低版本提示，保留下载和打开步骤 | 老用户须下载后试装 | 旧版步骤仍会随主干变化，失效链接仍无出口 | 高 | 否 |

### 7. 用户要权衡的核心

把核对成本放在发版时，访客就能在下载前判断能否安装，走错地址也能直接回首页或技能库。

## 特征测试清单

- `scripts/site/released-version.node-test.mjs` 覆盖正式标签与主干交叉组合，`tests/ux/marketing-home.static.mjs` 核对双语下载和无脚本指引。
- `scripts/marketing/serving-contract.test.mjs` 核对错误页、四个根路径链接和站点地图，`tests/seo/sitemap.node.mjs` 核对收录范围。
