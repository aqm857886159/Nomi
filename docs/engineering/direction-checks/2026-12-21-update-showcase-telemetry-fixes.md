# 方向检查：更新展示升级旧摘要时丢失 `telemetryFixes`

**这一处的全图在哪**：表外（应用内更新提醒共享内核 `electron/shared/updateReminder.ts`、`src/ui/app-shell/WhatsNewDialog.tsx` 与两条更新走查 `tests/ux/oloop-slice4-disclosure.walk.mjs`、`tests/ux/update-reminder-host.walk.mjs`）。

### 0. 一句话根因

`electron/shared/updateReminder.ts:195`（`withReleaseShowcase`）与 `src/ui/app-shell/WhatsNewDialog.tsx:52-53` 在把当前版本升级到内置正式版 `ReleaseShowcase` 清单时直接覆盖了原条目，丢弃了旧 `pending.notes` 同版本里携带的 `telemetryFixes`；`v0.25.1` 是首个内置正式 `v0.25.1.showcase.json`（且 `telemetryFixes` 为空）的版本，因此在 PR `#2172` 第一次触发真实 E2E 双语红灯。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `#2169` 引入 `ReleaseShowcase` 并替换 `UpdatedCard` | `withReleaseShowcase` 只写入新清单自身的 `telemetryFixes`，`WhatsNewDialog` 直接用 `bundled` 替换 `notes` 中同版本条目 | 升级合并漏字段 |
| `#2172` 切版 `v0.25.1`（`run 50690909639` `E2E Walkthroughs (Linux) (2)`） | 正式清单 `v0.25.1.showcase.json` 的 `telemetryFixes` 为空数组，覆盖了 `oloop-slice4` 注入的「靠数据反馈修好的」专节（`zh-CN` / `en` 双语 `[data-updated-telemetry-fixes]` 均不可见） | 升级合并漏字段 |
| `tests/ux/update-reminder-host.walk.mjs:80` | 仍断言旧纯文本摘要「本次更新的标题」，未区分「有正式展示清单」与「无展示清单」两条路径 | 走查预期落后于正式版展示契约 |

### 2. 为什么这一类会一直出现

`showcaseForRelease` 只在渲染期把「其他跳版版本」的 `telemetryFixes` 与当前版合并，而「当前版本自身」从 Atom/旧摘要升级到正式 showcase 时走了两套各自手写的覆盖逻辑（`withReleaseShowcase` 与 `WhatsNewDialog`），缺少唯一共用合并函数。只要正式版清单 `telemetryFixes` 与 Atom/旧存盘记录不同步，同版本字段就会被静默抹除。

#### 三条体验铁律（类根因必须落到其中一条或明确不适用）

不适用（本问题位于桌面端更新提醒合并与展示层，不涉及画布草稿参数、模型档案入口覆盖或主画布点击预期表；用户可感知的「靠你开着的数据反馈修好的」反馈闭环专节必须原样保留）。

### 3. 不改结构的话，接下来会冒出什么（2–3 个可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 以后每个带有正式 `vX.Y.Z.showcase.json` 且未手填 `telemetryFixes` 的版本，在升级完成卡里都会静默丢掉 Atom/旧摘要中的「靠数据反馈修好的」专节 | 在 `electron/shared/releaseShowcase.test.ts` 中给同版本注入非空 `telemetryFixes` 并升级到空 `telemetryFixes` 的正式 showcase |
| 每次切出带正式 showcase 的新版本，`oloop-slice4-disclosure.walk.mjs` 双语必红 | 运行 `node tests/ux/oloop-slice4-disclosure.walk.mjs` |

### 4. 靶子独立性检查

- `tests/ux/oloop-slice4-disclosure.walk.mjs` **一字未改**，修复后在真实构建的 Electron 窗口下 `zh-CN` 与 `en` 两条完整闭环均一次通过。
- `tests/ux/update-reminder-host.walk.mjs` 在存在正式 showcase 时同时断言新版展示主副标题可见与展开 `<details>` 后跳过版本 `0.23.0` 仍保留，未削弱任何覆盖。

### 5. 这一整块归谁（P0）

这一整块：更新提醒中「把某个版本的旧摘要升级到正式版 Showcase」的合并语义
归谁：唯一共享核心 `electron/shared/updateReminder.ts`（`withReleaseShowcase` 与新导出的 `resolveWhatsNewReleases`）
我们哪里绕开了它：`src/ui/app-shell/WhatsNewDialog.tsx:52-53` 绕开 `withReleaseShowcase`，自己写了一遍 `[bundled, ...notes.filter(...)]` 覆盖逻辑。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在 `v0.25.1.showcase.json` 里硬填假条目或改 `oloop-slice4` 绕开 | 篡改发版事实 / 掩盖真实产品缺陷 | 会：下个版本仍会静默丢失 `telemetryFixes` | 高（违反 P1/P3） | 否 |
| 换一种做法 | 在唯一共享内核 `electron/shared/updateReminder.ts` 让 `withReleaseShowcase` 合并同版本 `telemetryFixes`（`zh`/`en` 去重），并导出 `resolveWhatsNewReleases` 供 `WhatsNewDialog` 唯一调用；补回归单测；`update-reminder-host.walk.mjs` 适配正式 showcase + 展开校验跳版保留 | 4 个文件（67 行新增） | 不会：渲染层与主进程共用唯一合并函数，结构上不再丢字段 | 低（单测 72/72 + 两条真机走查全过） | 是 |
| 删掉 | 删除「靠你开着的数据反馈修好的」专节 | 破坏用户对遥测数据价值的透明反馈闭环 | 不会，但损害产品信任与合规告知 | 高 | 否 |

### 7. 用户要权衡的核心

把「内置正式展示清单」与「旧摘要里的反馈修复条目」收口到同一合并内核，既完整保留TapNow/LibTV 级更新视觉展示，也不丢任何一条用户反馈修复记录。

## 特征测试清单（动结构前先锁住）

- `electron/shared/releaseShowcase.test.ts`（含新增回归用例：同版本空 `telemetryFixes` 正式 showcase 合并旧 `pending.notes` 后双语修复条与跳版记录均保留）
- `electron/shared/updateReminder.test.ts`、`src/ui/app-shell/WhatsNewDialog.test.tsx`、`src/ui/app-shell/UpdateDialog.test.tsx`、`electron/update/autoUpdater.flow.test.ts`（5 组 `72/72` 通过）
- 真实 Electron 走查：`tests/ux/oloop-slice4-disclosure.walk.mjs`（未改，双语全通）与 `tests/ux/update-reminder-host.walk.mjs`（5/5 全通）
