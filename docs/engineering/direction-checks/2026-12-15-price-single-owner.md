# 方向检查：价格显示的单一主人（electron/ai/onboarding 价目与设置页单价）

**这一处的全图在哪**：表外（价格显示：发送键 / 设置页单价；封印 / Agent 卡由 A2 接入同一个函数，设计卡 `docs/plan/2026-12-15-spend-price-single-owner.md`）

### 0. 一句话根因
发送键和设置页显示的价各自联网问价、各自规范化模型名，没有「同一个请求体对应同一个价」的唯一主人，所以每次只修到出错的那一头。

### 1. 归类表：这个目录近 14 天的 5 个 fix
| 提交 | 直接原因 | 类 |
|---|---|---|
| 2c0ec32ea 收敛单源 ModelArchetype 与通道事实投影 | 档案与通道事实有两份 | 同一事实两个来源 |
| 872606869 对齐 5 组 APIMart 视频模型档案 | 型号档案和官方事实不一致 | 同一事实两个来源 |
| 0c958f8ef 统一节点模型身份并验证预览与线上请求一致 | 预览价用的模型身份和真请求不同 | 显示价不是按最终请求体算的 |
| f408d8d1a 目录变更广播从提交边界发出 | 价/目录显示没收到变更 | 缺同一个边界 |
| ddafc24a3 余额检查放行回环源、统一假密钥 | 账户余额读法各处不同 | 同一事实两个来源 |
### 2. 为什么会一直出现
价格的「怎么算」散在发送键（联网问价 + 两个缓存）、设置页（另一套参考规格）、封印（目录价）三处；模型名规范化（doubao-seedance-2.5 → seedance-2.5）只在真请求里做。铁律 ⑩ 说的=摆的：显示的价必须和真发的请求体逐项一致，原先靠各处自觉。

### 3. 不改结构会冒出什么
| 预测 | 验证 |
|---|---|
| 再有一个型号的线上名与目录键不同，设置页单价静默落成「价目未收录」 | `electron/ai/onboarding/t6aModelUsage.test.ts` 的 Seedance 2.5 行（破坏规范化即红，已留反例 6） |
| 参考图 / token / 分档的型号再各被说成「价目里没有」 | `vendorPricePreview.test.ts` 的行级原因用例（反例 7） |
### 4. 靶子独立性
测试期望值来自入仓快照 `priceSnapshot.json`（与主进程同一份），原因文案走 `satisfies Record<PriceUnknownReason,…>` 穷尽；没有「修对了反而掉分」的先例。

### 5. 这一整块归谁（P0）
这一整块：按最终请求体给出创作者看得到的价格（发送键、设置页单价、后续封印）
归谁：我们唯一的主人：`electron/ai/onboarding/vendorPricePreview.ts:127`（`quoteFinalRequest`，读入仓带日期快照；公开价源是 APIMart 自家价目接口，只在发版前由 `scripts/refresh-price-snapshot.mjs` 读）
我们哪里绕开了它：绕开点已删——设置页改为 `electron/ai/onboarding/modelSettingsUsage.ts:69` 经 `quoteReferenceSpec` 取价，线上 model 与真请求同一规范化（`normalizeApimartCanonicalModelId`）；封印 / Agent 卡仍走目录价，由 A2 接入同一函数。自写登记 `model-settings-usage-receipts` 是通用的设置页用量汇总，价格部分已并入唯一主人，不再单独维护。

### 6. 三条路与推荐
| 路 | 代价 |
|---|---|
| 沿原方向给设置页再补规范化特例 | 第 7 个补丁，下一个型号再冒 |
| 换做法：单一函数 + 同一规范化后的线上 model（本 PR，**推荐**） | 一次迁移；发版前要刷新快照，过期 30 天 CI 红 |
| 删掉设置页单价行 | 创作者看不到每个型号单价，丢功能 |
### 复查
14 天后（2026-12-29）再数 `electron/ai/onboarding/` 的 fix 数，目标 ≤ 1；量具 `node scripts/fix-churn.mjs electron/ai/onboarding/modelSettingsUsage.ts`。未达则重开、升档。
自写登记 send-cost-public-estimate：现在换不了现成方案——价目是 APIMart 自家目录加按镜头花钱的语义（P0 领域约束），没有通用库做「按最终请求体读带日期快照」；这一刀把它收成唯一主人，不再新增并行路径；复查日同上（2026-12-29），仍 ≥2 个 fix 就重评登记。
