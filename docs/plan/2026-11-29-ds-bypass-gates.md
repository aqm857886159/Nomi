# 设计卡：设计系统防绕开门岗 + 底座手写件统一 + 确定性设计流程

```
改动名：设计系统防绕开门岗与底座统一    线/负责人：impl-ds-gates    类别：[新界面][长跑][其他]
```

> 状态：🚧 进行中（PR #1755）

### 功能分类
- [x] 新界面 / 改交互
- [x] 长跑 / 可打断
- [x] 大数据量 / 画布 / 长列表
- [x] 新增功能 / 性能

## ★0 先查别人

- `scripts/lib/overlayZScan.mjs:1-50`（2026-10-27 开屏压顶栏根因门岗）· AST 扫描 + 逐文件计数基线只减不增 + 刻度值直读 `overlayLayers.ts` · **确认了**三道新门岗共用一份 AST 扫描器、一份逐文件基线，且四档数值直读 `src/design/iconTiers.ts` 不再双写。
- `src/design/menu.tsx:174-205`（2026-11-23 真触发器入口合同）· 按钮下拉一律 `<WorkbenchMenu trigger={...} />`，普通下拉默认 `align="start"`，贴容器右端 `⋯` 用 `align="end"` 且走默认 `gap=6` · **改了** `GenerationListSectionHeader.tsx` 删掉 `anchorRect` 并改用 `align="end"` + 默认间距。
- Radix UI DropdownMenu（https://www.radix-ui.com/primitives/docs/components/dropdown-menu）· 原语原子封装可访问性与聚焦归还、业务代码禁绕开原生 `<button>` 与手写定位，用只减不增基线渐进清零存量 · **确认了**先补门岗封口 + 先统一任务中心与生成列表底座，再做上层界面改造。
- 出口：不涉及：本 PR 不新增、扩大或挪动挡住创作者操作的运行时保护（仅增编译/CI 静态门岗与底座原语复用，运行期所有取消/重试/关闭/展开行为与出口不变）

## 设计卡九格

| 格 | 结论 | 证据 |
|---|---|---|
| ★0 先查别人 | 1) 本仓前例 `scripts/lib/overlayZScan.mjs:1-50`（2026-10-27 开屏压顶栏根因门岗）· AST 扫描 + 逐文件计数基线只减不增 + 刻度值直读 `overlayLayers.ts` · **确认了**三道新门岗共用一份 AST 扫描器、一份逐文件基线，且四档数值直读 `src/design/iconTiers.ts` 不再双写；2) 本仓前例 `src/design/menu.tsx:174-205`（2026-11-23 真触发器入口合同）· 按钮下拉一律 `<WorkbenchMenu trigger={...} />`，普通下拉默认 `align="start"`，贴容器右端 `⋯` 用 `align="end"` 且走默认 `gap=6` · **改了** `GenerationListSectionHeader.tsx` 删掉 `anchorRect` 并改用 `align="end"` + 默认间距；3) Shopify Polaris / Radix UI 设计系统 lint 实践（[eslint-plugin-polaris / Radix DropdownMenu](https://www.radix-ui.com/primitives/docs/components/dropdown-menu)）· 原语原子封装可访问性与聚焦归还、业务代码禁绕开原生 `<button>` 与手写定位，用只减不增基线渐进清零存量 · **确认了**先补门岗封口 + 先统一任务中心与生成列表底座，再做上层界面改造。<br>出口：不涉及：本 PR 不新增、扩大或挪动挡住创作者操作的运行时保护（仅增编译/CI 静态门岗与底座原语复用，运行期所有取消/重试/关闭/展开行为与出口不变） | `scripts/lib/overlayZScan.mjs`、`src/design/menu.tsx`、`scripts/lib/designBypassScan.mjs` |
| ★1 用户怎么用 | 当创作者在任务中心查看进度/空态/操作行、在生成列表查看空态/加载中/分区 `⋯` 菜单、或在图片节点浮条定稿时，我想看到一致的按钮、品牌加载标、定稿锁图形和不会互相盖住的浮层，以便零重新学习地完成日常生成工作。步骤：① 打开任务中心看空态/运行态进度与操作按钮；② 点行操作（取消/重试/找回）不误触跳节点；③ 在生成列表看空态与生成中转圈；④ 点分镜分区右端 `⋯` 左向展开菜单打开分镜方案；⑤ 在图片节点点定稿锁（`IconLock`）；⑥ 打开画布浮层/提示词预览/素材放大图不与花钱确认卡叠压错乱。**不做**：不批量改全仓 575 处原生按钮（会带出未拍板的可见差异）；不改业务语义与付费路径。**真实任务**：① 任务中心空态→跑任务→点取消/重试→关面板；② 生成列表空态→加载中→点分区 `⋯` 打开分镜方案；③ 图片锚点节点点定稿并看图标与分镜表一致。**指标**：目标=阻断绕开设计系统的新增代码、清零底座手写件；信号=三道门岗新增违规率与任务中心/列表手写件残留率；主指标=`scripts/design-bypass-baseline.json` 三项总数（578→575、22→20、608→600）与 `scripts/overlay-z-baseline.json`（31→24），均只降不升；护栏=既有交互单测与 E2E 通过率 100%。量具：`pnpm run check:controls`、`pnpm run check:icon-semantics`、`pnpm run check:tokens`、`scripts/designBypassScan.test.mjs`。 | `scripts/designBypassScan.test.mjs`、`scripts/design-bypass-baseline.json`、`scripts/overlay-z-baseline.json` |
| ★1b 连带界面 | 任务中心面板（`TaskCenterPanel`）、生成列表卡片/空态/分区头（`GenerationListParts` / `GenerationListSectionHeader`）、图片节点浮条定稿钮（`ImageQuickActionsToolbar`）、剪辑节点浮层（`ClipNode`）、参数面板（`InlineParameterBar`）、提示词灯箱（`PromptPreviewOverlay`）、素材卡悬停放大（`AssetTile`）。均零文案改动、零 i18n key 增删。 | `git diff origin/main -- src/` |
| ★1c 老用户 | 不适用：不改动任何持久化数据格式、项目文件、配置、快捷键或入口位置；老用户升级后打开旧项目完全照常用，回退旧版本无影响。 | `git diff --stat origin/main` |
| ★2 谁说了算 | 设计系统原语唯一 owner = `src/design/`（`actions.tsx` / `identity.tsx` / `iconTiers.ts` / `overlayLayers.ts` / `status.tsx` / `emptyState.tsx` / `menu.tsx`）；绕开检测唯一 owner = `scripts/lib/designBypassScan.mjs`（数据基线唯一真源 `scripts/design-bypass-baseline.json`，四档数值只读 `src/design/iconTiers.ts`）；层级刻度唯一 owner = `src/design/overlayLayers.ts`。无运行期新状态，不改变任何异步任务生命周期归属。 | `scripts/lib/designBypassScan.mjs`、`src/design/iconTiers.ts`、`src/design/overlayLayers.ts` |
| ★3 源头无错与单源演进 | ① **源头无错**：删掉 `scripts/check-icon-semantics.mjs` 里手抄的 `ICON_TIER_SIZES`/`ICON_TIER_STROKES` 与只守 6 文件的 `ICON_TIER_SCOPE`，改为单一解析 `src/design/iconTiers.ts` 覆盖全 `src/`；`GenerationListSectionHeader` 删掉 `useState(menuAnchor)` 改走 `<WorkbenchMenu trigger={...} align="end" />` 让 Radix 原生接管定位、焦点归还与打开态；`TaskCenterPanel` 与 `GenerationListParts` 直接复用 `WorkbenchButton`/`WorkbenchIconButton`/`DesignProgress`/`DesignEmptyState`/`NomiLoadingMark`。JSX 手写 `<button>` 与图标字面量无法靠 TS 类型禁止，故辅以 AST 静态门岗在 CI 阻断新增。② **仓库内单源演进**：核实 `DesignBadge` 与 `StatusBadge` 各自已有 1 处生产调用（原注释「0 调用」已过时），同提交更新 `status.tsx`/`README.md`/设计系统 §3.3 采纳边界；把用户 2026-11-29 拍板的「确定性设计计算流程（四条筛子 + 一致是保底、更好才是目标）」写入 `docs/engineering/design-pipeline.md` 与 `docs/design/nomi-design-system.md`。 | `check:controls`、`check:icon-semantics`、`check:tokens`、`git grep` |
| ★4 全状态 | 空态：`TaskCenterPanel` 与 `GenerationListEmpty` 统一走 `DesignEmptyState density="inline"`；加载态：`TaskCenterPanel` 运行中区段与 `GenerationListParts` 生成中画面统一走 `NomiLoadingMark`；进度态：`TaskRow` 有百分比时走 `DesignProgress size="xs" color="var(--nomi-accent)"`，无百分比时不画空槽；失败/可找回/取消中/排队中：保留原文案、错误条与按钮交互（`stopPropagation` 不变）；能力不可用：不涉及新能力门控，已有按钮禁用态与 `title` 原样保留。全部文案走既有 i18n（zh/en），无新增硬编码或费用断言。 | `check:i18n`、`check:controls` |
| 5 中途表 | 不适用：本 PR 未改动任务提交、取消、队列调度、断网恢复、持久化或关窗流程；各状态在停/关窗/断网/重启/连点下的行为与花钱语义与 `origin/main` 完全一致。 | `src/workbench/taskCenter/`、`src/workbench/generation/list/` 单测 |
| 6 外部数据与失败 | 不适用：本 PR 不新增或修改任何供应商 API、外部文件格式解析或网络请求边界；失败展示仍走既有 `generationFailureActions` / `actionError` 链路。 | `src/workbench/observability/generationFailureSurfaces.test.tsx` |
| ★7 性能 | 不适用：纯静态门岗扩充 + 已有 UI 元素替换同构设计系统原子 + zIndex 常量引用，不新增用户操作、不新增高频渲染/订阅/重排路径，也不改变画布节点数或列表虚拟化逻辑（`GenerationListView` 虚拟滚动未动）。 | `git diff origin/main -- src/` |
| 8 真实条件 | 单元/结构/构建/lint 已验证；Windows 跨平台路径守卫（`check:main-guard` 8/8）已验证；英文界面、最小窗口、真机实窗走查（任务中心/生成列表/浮层叠压）：`unverified`（待独立盲验线 `v-1755` 实窗核对）。 | `check:main-guard`、Vitest 35 文件 / 430 用例、`pnpm run build` |
| 拍板图清单 | 不适用：single-element-restyle（仅将既有手写控件/图标/层级迁入 `src/design` 标准组件与 `NOMI_OVERLAY_Z_INDEX`，零新增页面与布局改动；`NomiEntryTopbar.board.json` 仅补充两处纯用 `NomiLoadingMark` 的 `appearsInExcluded`，待协调确认）。 | `pnpm run check:board-parity` |
| ★9 验收与回滚 | **验收清单与反例**：① 门岗反例：新增原生 `<button>` / `<IconLoader2>` / `animate-spin` / 偏离四档 `size={17}` 必红（`scripts/designBypassScan.test.mjs`）；② 正例：`WorkbenchButton` / `NomiLoadingMark` / 四档数值与原子定义文件不误伤；③ 实窗核对（独立盲验线 `v-1755`）：任务中心空态/进度/行按钮点按不触发 `onReveal`/关闭钮可点、生成列表空态/转圈/分区右端 `⋯` 左向展开不越界、图片定稿钮图标为 `IconLock`、6 处浮层层级不压付费确认卡。**回滚**：直接 `git revert` 本 PR 合并提交即可完整恢复，无数据迁移残留。 | `scripts/designBypassScan.test.mjs`、`## 独立验收` |
