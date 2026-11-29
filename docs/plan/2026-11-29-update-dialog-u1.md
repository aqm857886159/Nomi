# 设计卡：「更新版本」弹窗与 UpdatedCard 改版（U1）

```
改动名：「更新版本」弹窗与 UpdatedCard 改版（U1）    线/负责人：impl-update-dialog    类别：[新界面][其他]
```

> 状态：🚧 进行中（分支 `feat/update-dialog-u1`；基于用户 2026-11-29 拍板的 U1「版头聚焦 + 分组卡片流」方案）。
> 明确范围声明：**不改后台检查、静默安装、退出自动装、有任务在跑阻塞拦截、Mac 手动三步与热修横幅等策略逻辑**，只升级弹窗 / 回执卡展示层与设计系统原子规范，并清零本簇组件的设计系统绕开基线。

### 功能分类
- [x] 新界面 / 改交互
- [ ] 花钱
- [ ] 长跑 / 可打断
- [ ] Agent 行为
- [ ] 大数据量 / 画布 / 长列表
- [ ] 生成效果
- [ ] 数据格式
- [x] 新增功能 / 性能

## ★0 先查别人

- Linear Desktop 发版说明与更新弹窗（https://linear.app/changelog 及本仓既有卡 `docs/plan/2026-10-08-update-reminder.md:18`）· 顶部聚焦版本号与一句核心价值、下方按主题分组呈现变更、重启可延后不强弹 · **确认了** U1「版头聚焦 + 分组卡片流」信息层级，不靠人工裁图也能打破灰字墙。
- Raycast / Obsidian Desktop 更新弹窗（https://www.raycast.com/changelog 及 `docs/plan/2026-10-08-update-reminder.md:16`）· 品牌标 + 版本跨度胶囊（`vFrom → vTo`）+ 紧凑摘要分组 + 单行信任/体积提示 · **改了**旧版上下两行叠高的元数据说明与纯文本圆点墙，合并成底部单行紧凑信任条与轻底分组卡片。
- 本仓弹窗外壳、无障碍名字契约与防绕开门岗（`src/design/overlays.tsx:73-178`、`src/design/modalAccessibleNames.test.tsx:35-42`、`scripts/lib/designBypassScan.mjs:1-50`、`scripts/overlay-z-baseline.json:2-5`）· `DesignModal` 统一管理默认 `NOMI_OVERLAY_Z_INDEX.dialog`、滚区与固定底栏 `actions`，`Modal.Title` 只含标题一句、副标与图标走 `header` 插槽，`WorkbenchButton`/`WorkbenchIconButton` + `ICON_TIERS` 消除原生按钮与越档图标 · **确认了**删掉硬写 `zIndex={130}`、保持 `Modal.Title` 读屏契约、同步清零 `UpdateDialog` / `UpdatedCard` / `UpdatePill` 绕开项。
- 出口：不涉及：本 PR 不新增、扩大或挪动挡住创作者操作的运行时保护（后台静默下载、有任务在跑阻塞立即重启并转退出自动装、Mac 手动下载三步引导的策略与出口全部保持原样）。

## 设计卡九格

| 格 | 结论 | 证据 |
|---|---|---|
| ★0 先查别人 | 见上方 `## ★0 先查别人`（Linear / Raycast & Obsidian / 本仓 `DesignModal` 与防绕开门岗 3 条 + 出口声明）。 | `docs/plan/2026-10-08-update-reminder.md`、`src/design/overlays.tsx`、`scripts/lib/designBypassScan.mjs` |
| ★1 用户怎么用 | **场景**：当创作者点击顶栏「新版本」胶囊、项目库热修横幅或「设置 → 关于 → 查看」时，我想一眼看清当前版本将升到哪一版、核心变了什么、分主题有哪些改动以及本机素材是否安全，以便放心决定「下载更新 / 重启以更新 / 稍后」；升级完成后首次打开项目库时，我想通过整齐的回执卡扫一眼本次升级亮点。**步骤**：① 发现新版点顶栏胶囊 → ② 打开 540px U1 弹窗，版头看 `NomiLogoMark` + `v{from} → v{to}` + 标题 + 核心一句 → ③ 扫分组卡片与底部单行本机数据承诺/安装包体积 → ④ 点「下载更新」进入下载进度态 → ⑤ 下好后按是否空闲显示「重启以更新」或「有任务在跑」告警条 → ⑥ 升级重启后在项目库看 `UpdatedCard` 紧凑胶囊回执并可关闭。**不做**：不改后台检查/下载/安装策略、不主动强弹、不编造未下完的字节体积、不改发版说明解析规则。**真实任务**：① Windows 有新版大版本（`available`）查看分组卡片并确认信任条与底栏在 700 窄窗不挤出；② 覆盖 `downloading` / `ready`（空闲 & 有任务阻塞）/ `failed`（展开技术详情）/ `mac-steps` 全五态；③ 项目库打开 `UpdatedCard` 核对单版与跳版合成回执胶囊。**指标**：目标=提升更新决策可读性并清零本簇设计系统绕开；信号=更新弹窗/回执卡/胶囊绕开基线清零、全五态与中英明暗窄窗无裁切溢屏；主指标=`scripts/design-bypass-baseline.json` 与 `scripts/overlay-z-baseline.json` 对应条目清零、Design Lab + 实窗截图逐态过检；护栏=既有读屏标题契约、有任务不给重启、后台不主动弹窗单测 100% 通过。量具：`check:controls`、`check:icon-semantics`、`check:overlay-z`、`check:tokens`、`check:i18n`、`check:board-parity`、`UpdateDialog.test.tsx`、`modalAccessibleNames.test.tsx`、`tests/ux/ui.mjs` 实窗/实验室真截图。 | `src/ui/app-shell/UpdateDialog.test.tsx`、`tests/ux/update-reminder-host.walk.mjs`、`tests/ux/design-lab-update-reminder.walk.mjs` |
| ★1b 连带界面 | 仅覆盖更新提醒 UI 簇：`UpdateDialog`（弹窗五态，540px）、`UpdatedCard`（项目库一次性升级回执卡）、`UpdatePill`（顶栏新版本胶囊图标档对齐）、Design Lab `update-reminder` 屏（同步示例 `currentVersion`）。不改 `AboutSection`、`HotfixBanner` 业务行为与 Agent 回执文案。 | `node scripts/door-map.mjs UpdateDialogCard` / `UpdatedCardView` / `UpdatePillView` |
| ★1c 老用户 | 不适用：不改动 `update-reminder.json` 持久化格式、发版说明摘要结构、IPC 合同或更新入口位置；老用户升级前后记忆文件与提醒状态无缝兼容，回退旧版不受影响。 | `electron/shared/updateReminder.ts` |
| ★2 谁说了算 | 更新状态唯一 owner = 主进程 `electron/update/updateHub.ts`（渲染层只读 `useUpdater` + `useUpdateStore`）；发版说明摘要唯一 owner = `electron/shared/releaseNotesDigest.ts` + `dialogDigest`；弹窗外壳与层级唯一 owner = `src/design/overlays.tsx`（`DesignModal` + `NOMI_OVERLAY_Z_INDEX.dialog`）；图标档位唯一 owner = `src/design/iconTiers.ts`（`ICON_TIERS`）。`UpdateDialogCard` / `UpdatedCardView` / `UpdatePillView` 均为纯展示组件，生产入口与 Design Lab 共用同一套组件（`door-map` 读入口 3 / 2 / 2 扇，无第二份实现）。 | `node scripts/door-map.mjs UpdateDialogCard`、`scripts/overlay-z-baseline.json` |
| ★3 源头无错与单源演进 | ① **源头无错**：删掉 `UpdateDialog` 硬写 `zIndex={130}` 改走 `DesignModal` 默认 `NOMI_OVERLAY_Z_INDEX.dialog`，消除叠放层级漂移；将 `UpdateDialog` 失败折叠原生 `<button>` 与 `UpdatePill` 原生 `<button>` 统一换为 `WorkbenchButton`（`iconTier` 由按钮控制，图标不再传裸数字 `size`/`stroke`），将 `UpdatedCard` 关闭按钮图标去掉手传 `size={14}`，并用 `ICON_TIERS` 常量替代散落字面量；分组图标全部从既有 Tabler 词典挑选并经单一映射函数收敛。② **仓库内单源演进**：沿用 `docs/plan/2026-10-08-update-reminder.md` 的非阻断提醒主线，在同 commit 替换旧版 `UpdateDialogCard`/`UpdatedCardView`/`UpdatePillView` 展示实现并收紧三份门岗基线（`design-bypass-baseline.json`、`overlay-z-baseline.json`、`icon-semantics-baseline.json`），不留新旧双轨。 | `check:controls`、`check:icon-semantics`、`check:overlay-z`、`check:tokens` |
| ★4 全状态 | ① `available`（大版本有摘要）：暖灰 `bg-nomi-ink-05` 版头带底隔线 + `NomiLogoMark` + `v{from} → v{to}`（缺省 `v{to}`）+ 粗体标题 + `digest.title` + 分组轻底卡片 + 超出组单行提示 + 单行紧凑信任/体积条 + `DecisionBar`（完整说明 ↗ / 稍后 / 下载更新或去下载新版）；热修小版或无摘要时走紧凑版头。② `downloading`：紧凑版头 + `DesignProgress` + 已下载百分比文案（不编造假体积）+「知道了」。③ `ready`（空闲）：紧凑版头 + 退出自动装说明 + 本机数据承诺 + `DecisionBar`（完整说明 ↗ / 稍后 / 重启以更新）；`ready`（有任务阻塞）：语义告警条（`bg-nomi-warning-soft border-nomi-warning-edge text-nomi-warning-ink`）+「知道了」。④ `failed`：紧凑危险版头 + 失败说明 + `WorkbenchButton` 折叠技术详情（`installBlocked` 时切回有任务告警条 +「知道了」）+ 稍后 / 重试。⑤ `mac-steps`：紧凑版头 + 1/2/3 数字圆徽步序列表 + `DecisionBar`（下载页 ↗ / 知道了）。⑥ `UpdatedCard`：`IconCircleCheck` + 标题 + `headline` + 轻底胶囊要点（`IconCheck` `corner` 档，最多 3 条）+ 完整说明 ↗ + `WorkbenchIconButton` 关闭。⑦ 能力不可用：未签名 Mac 不可就地自动安装时主动作切「去下载新版」并进入三步引导，有任务在跑时收起重启按钮并说明退出时自动装好，均提供明确下一步。⑧ 撑开边界：4 组 × 3 条长中英文文案与 700 窄窗 / 矮窗下标题与底栏固定不裁切，中间滚区独立滚动；全部走 i18n（zh/en），无费用断言。 | `check:i18n`、Design Lab 与实窗截图（zh/en × light/dark × 700 窄窗） |
| 5 中途表 | 不适用：本 PR 未改动后台下载、关窗续传、断网失败状态机、退出排空安装或连点去重逻辑，中途行为与 `docs/plan/2026-10-08-update-reminder.md` 一致。 | `UpdateDialog.test.tsx`、`electron/update/` 既有单测 |
| 6 外部数据与失败 | 不适用：不改 GitHub Atom release notes 解析（`releaseNotesDigest.ts`）与 `latest.yml` 体积读取；摘要为空或标题为空时回退紧凑版头与版本号 + 完整说明链接。 | `electron/shared/releaseNotesDigest.ts` |
| ★7 性能 | 不适用：纯静态展示组件重排与样式/原子替换，无新增异步任务、高频订阅、动画循环或画布/列表规模路径；弹窗仅在用户点击触发时挂载。 | `git diff origin/main -- src/ui/app-shell/` |
| 8 真实条件 | 本机验证：zh / en × light / dark × 1440 / 700 窄窗 Design Lab + 实窗截图（亲自 Read 核对）、读屏名字浏览器测试（`dialogName.browser.test.ts`）、宿主走查（`update-reminder-host.walk.mjs`）；Windows 真安装包退出安装：`unverified`（未动安装链路）。 | 截图路径与命令结果附于 PR 正文 |
| 拍板图清单 | 不适用：本次为更新弹窗与回执卡的 U1 改版（拍板样张 `U1-update-dialog.png` 与 `U-states-and-card.png`），不新增页面级 `.board.json`；若 `UpdateDialog.tsx` 新增 `NomiLogoMark` 引用命中 `NomiEntryTopbar.board.json` 的 `identity.tsx` `appearsIn`，按 #1755 同法登记排除并请协调确认。 | `pnpm run check:board-parity` |
| ★9 验收与回滚 | **动手前验收清单与反例**：① 无障碍契约反例：`Modal.Title` 里不得混入版本胶囊、图标或副标（`modalAccessibleNames.test.tsx` + `dialogName.browser.test.ts`）；超长标题完整折行不截断（`modalTitleCallers.test.tsx`）。② 绕开门岗反例：`UpdateDialog.tsx` 删 `zIndex={130}` 与原生 `<button>` / 越档图标、`UpdatedCard.tsx` 删按钮内图标 `size={14}`、`UpdatePill.tsx` 删原生 `<button>` 与 `iconSize = 15`，对应三份基线计数必须严格下降且 `check:controls` / `check:icon-semantics` / `check:overlay-z` / `check:tokens` 全绿。③ 状态边界反例：有任务在跑或 `installBlocked` 绝不出「重启以更新」按钮；`downloading` 不编造假体积；未传 `currentVersion` 或 `currentVersion === version` 时版本胶囊仅显示 `v{to}` 不出现 `vX → vX`；热修小版（如 `0.23.1`）不走臃肿暖灰大版头；`hiddenGroups > 0` 显示单行提示。④ 视觉核对：zh / en × light / dark × 700 窄窗下标题栏与 `DecisionBar` 固定可见、中间分组卡片流畅滚动、暗色对比度清晰。**回滚**：直接 `git revert` 本 PR 合并提交即可完整恢复，零数据迁移残留。 | `UpdateDialog.test.tsx`、`modalAccessibleNames.test.tsx`、`modalTitleCallers.test.tsx`、`dialogName.browser.test.ts`、`check:*` 全套与真截图 |
