# 方向检查：官网浅克隆部署门岗读了墙上时间（群码到期把 main 打红）

**这一处的全图在哪**：表外（官网构建 `scripts/build-marketing-site.mjs` / `build-marketing-sitemap.mjs` / `scripts/site/check-shallow-site-build.mjs`，唯一主人 `scripts/marketing/community-qr.mjs`）。

### 0. 一句话根因
「检查路径不得读墙上时间」只在两处 `--check` 里各写了一遍，没有共用核；后加的浅克隆门岗以写盘模式跑构建，成了第三个读墙上时间的检查。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 群码到期（2026-12-17 00:00 北京时间）后 Contracts 模拟浅克隆重建红 | 门岗跑 `build:site` 写盘模式，过期判断读 `Date.now()`，与已提交的未过期首页逐字比对不一致 | 构建产物依赖构建时刻（违背可复现构建） |

### 2. 为什么这一类会一直出现
规则靠每个调用点自己写；新增检查入口时没有任何结构阻止它拿到墙上时间。类：「检查比较的两侧里有一侧带时间」。铁律 ⑩ ⑪ ⑫ 不适用（官网构建，无 Agent / 模型 / 点击路径）。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 下一次换码或再有新检查入口，到期日又会让无关 PR 变红 | `node --test scripts/marketing/community-qr.node-test.mjs` 里钉子用例；门岗环境白名单测试 `scripts/site/released-version.node-test.mjs` |
| 到期前没人看到提醒 | 2026-12-31 前下次群码到期（换码后）前 3 天，开场每日雷达是否出现「【官网群码】」行 |

### 4. 靶子独立性检查
尺子是浅克隆重建对比，与实现同一套构建脚本；修后用 2026-12-17 到期日实跑一次（修前红、修后绿），靶子本身没错。

### 5. 这一整块归谁（P0）

这一整块：构建产物不依赖构建时刻（可复现构建）
归谁：reproducible-builds `SOURCE_DATE_EPOCH` 约定 https://reproducible-builds.org/docs/source-date-epoch/ ；我们的唯一主人 `scripts/marketing/community-qr.mjs:48-58`
我们哪里绕开了它：`scripts/marketing/community-qr.mjs` 原 `groupQrExpiredForBuild` 的写盘分支直接读 `Date.now()`，`scripts/site/check-shallow-site-build.mjs` 调用写盘构建却没钉住「现在」

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 同一类还会不会出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在门岗里再加一处 `--check` 式分支 | 又一处手写规则 | 会，下一个检查入口再漏 | 低 | 否 |
| 换一种做法 | 钉子 `NOMI_SITE_QR_STATE=committed`，读墙上时间只剩 `groupQrExpiredForBuild` 一个入口 | 门岗环境多一个变量 | 不会（检查路径拿到的只有已提交状态） | 低 | 是 |
| 删掉 | 删浅克隆门岗 | 失去部署重建一致性保护 | 不再出现但丢保护 | 高 | 否 |

### 7. 用户要权衡的核心
无需用户拍板：群码已按设计切到过期态；换新码需要用户提供新码图片（另线）。
