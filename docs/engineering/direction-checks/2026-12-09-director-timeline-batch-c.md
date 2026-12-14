# 方向检查：生成页预览时间轴高度外壳推导与工具行滚动条占位（RW 类根因复盘）

**这一处的全图在哪**：表外（`src/workbench/generation/GenerationWorkspace.tsx:179` 持有时间轴外框 `.workbench-generation__timeline` 与 `pt-2`，`src/workbench/timeline/timelinePanelBounds.ts:22-63` 负责最小高/默认高常数推导，`src/workbench/timeline/TimelinePanel.tsx:354-385` 负责顶部 `border-t`、工具行横滚区与双轨视图）。

## 触发

- `node scripts/fix-churn.mjs` 命中 14 天热点目录 `src/workbench/timeline/`（此前 14 天已有 `26cbfdf9c` 与 `968e0db7b` 两次项目存盘/编辑时序修复，本次 `#1121` Batch C 为该目录 14 天第 3 个 `fix` 提交）。
- `#1121` Dec 8 夜跑（`48083030082`）`TL-LAYOUT` 两条走查均在 Linux 经典 10px 细滚动条下失败：
  1. `tests/ux/layout-timeline-panel-span.walk.mjs`：`videoTrack` 底边 `902px > tracksViewport` 底边 `899px`（溢出 `3px`）。
  2. `tests/ux/timeline-toolbar-row.walk.mjs`：320px 窄窗下工具行实高 `68px > 59px` 上限（多出 `10px` 水平滚动条槽高）。

### 0. 一句话根因

生成页时间轴把外框间距（`GenerationWorkspace.tsx:179` 的 `pt-2 = 8px` + `TimelinePanel.tsx:354` 的 `border-t = 1px`）与内部高度预算（`timelinePanelBounds.ts:22-63`）分开写死，同时 `tailwind.config.ts` 全局 `scrollbar-width: thin` 会在 Linux 经典滚动条下把横向可滚动的工具行硬吃出 `10px` 槽高。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `layout-timeline-panel-span.walk.mjs` 底部裁剪 3px | `TIMELINE_PANEL_MIN` / `deriveTimelinePanelDefaultHeight` 按内容高累加却漏算外框 `pt-2`（8px）与面板 `border-t`（1px），实际可供轨道滚区高度少 9px，在 Linux `scrollbar-width: thin` 下双轨底边刚好顶出视口 3px | 外壳 chrome 高度未收口进单一高度推导核 |
| `timeline-toolbar-row.walk.mjs` 320px 工具行超 59px | `.workbench-timeline__controls` 使用 `overflow-x-auto` 且挂着 `scrollbar-thin`，在 Linux 经典滚动条环境溢出即占 10px 槽高（58px → 68px） | 全局细滚动条样式与固定单行高度预算冲突 |
| `26cbfdf9c` / `968e0db7b`（同目录前 2 次 fix） | 旧项目只读浏览写盘与剪辑落盘回执时序 | 同目录异类前序修复（非 `TL-LAYOUT`） |

### 2. 为什么这一类会一直出现

1. **高度常数和外框 CSS 分家**：`timelinePanelBounds.ts` 里写了工具行、标尺、轨道行、内距等像素常数，却没把宿主格 `pt-2` 和面板自身 `border-t` 记成显式推导项；结果在 macOS 浮层滚动条（0px 占位）下看不出问题，一上 CI Linux 经典滚动条（10px 占位）就恰好溢出。
2. **固定单行高度区不能混用占位滚动条**：工具行允许在 320px 极窄窗横向滑动，同时又要求高度锁死 `<= 59px`；依赖 `scrollbar-thin` 只在 macOS 覆盖滚动条下成立，Linux 占位滚动条必撑破行高。

#### 三条体验铁律

| 铁律 | 类根因要回答的问题 | 最小证据 |
|---|---|---|
| ⑩ 说的=摆的 | 面板默认打开时宣称完整展示双主轨（视频/音频），实测视口却把视频轨下沿裁掉 3px | `tests/ux/layout-timeline-panel-span.walk.mjs` |
| ⑪ 能选到 | 工具行在 320px 窄窗下保持单行不换行、不截断且高度不冲破收起下限 | `tests/ux/timeline-toolbar-row.walk.mjs` |
| ⑫ 点了=以为的 | 不适用：非点击目标预期对照问题（导演台 `ActionSelectModal` 与轨道滚轮另有独立单测与走查覆盖） | — |

### 3. 不改结构的话，接下来会冒出什么（2–3 个可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 1. 若只改测试把 `bottom <= top + height + 1` 放宽或只在 `GenerationWorkspace` 去掉 `pt-2`，最小收起高 `TIMELINE_PANEL_MIN` 仍比宿主实际需求少 9px，缩到最矮时工具行边框仍会挤压轨道区 | `node tests/ux/timeline-toolbar-row.walk.mjs` & `pnpm vitest run src/workbench/timeline/timelinePanelLayout.test.ts` |
| 2. 若仅靠媒体查询或加高 `TIMELINE_PANEL_MIN` 而不隐藏 `.workbench-timeline__controls` 横滚条槽位，Linux 下 320px 压窄态工具行仍会在 `overflow-x-auto` 触发时立刻涨到 68px | `node tests/ux/timeline-toolbar-row.walk.mjs` |

### 4. 靶子独立性检查

- 两份靶子 `tests/ux/layout-timeline-panel-span.walk.mjs` 与 `tests/ux/timeline-toolbar-row.walk.mjs` 为既有独立夜跑走查；本次严格保持 `1px` 溢出红线与 `59px` 行高上限不变，仅同步更新因补齐 `8 + 1 = 9px` 外框项而从 `240 / 86` 派生出的 `EXPECTED_DEFAULT_HEIGHT = 249` 与 `EXPECTED_MIN_HEIGHT = 95`。
- 无「修对了反而掉分」的先例。

### 5. 这一整块归谁（P0）

这一整块：生成页底部预览时间轴面板高度边界推导（含宿主外框 `pt-2`、顶部 `border-t`）与窄窗工具行横向滚动条占位控制。
归谁：src/workbench/timeline/timelinePanelBounds.ts:22（`TIMELINE_PANEL_MIN` / `deriveTimelinePanelDefaultHeight` 唯一高度边界与默认高度真源）+ src/workbench/timeline/TimelinePanel.tsx:382（`.workbench-timeline__controls` 滚动条样式控制）
我们哪里绕开了它：src/workbench/generation/GenerationWorkspace.tsx:179 的 `pt-2`（8px）与 src/workbench/timeline/TimelinePanel.tsx:354 的 `border-t`（1px）此前未在 src/workbench/timeline/timelinePanelBounds.ts:52 纳入加总；同时 src/workbench/timeline/TimelinePanel.tsx:385 此前沿用了受全局 `scrollbar-width: thin` 影响的 `scrollbar-thin`，导致 Linux 经典滚动条占位撑破 59px 单行高度预算。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| **沿原方向修（按单一推导真源补齐外壳项）** | 在 `timelinePanelBounds.ts` 显式声明并加总 `TIMELINE_HOST_TOP_PADDING = 8` 与 `TIMELINE_PANEL_BORDER_TOP = 1`（`MIN: 86→95`、`DEFAULT: 240→249`）；在 `TimelinePanel.tsx` 用 CSS 标准 `[scrollbar-width:none] [&::-webkit-scrollbar]:hidden` 隐藏工具行横滚条槽位并保留横向滚动；更新 `timelinePanelLayout.test.ts` 独立算术对照与两份走查的期望基准常数 | 极小（局部 3 文件），无行为破坏 | `pt-2`/`border-t` 若将来再改，需同步 `timelinePanelBounds.ts` 常数（已有 `generationWorkspaceLayout.structure.test.ts` 与两份走查双重兜底） | 低 | **是（已有唯一 owner，零外围副作用）** |
| 换一种做法 | 改用 ResizeObserver / DOM 实测反推默认高度和最小高度，或去掉工具行横向滚动改为多行换行 | 改动面大，打破既有单行 59px 工具条设计，且首帧需要测量抖动 | 仍有首帧布局回流闪烁风险，需重审整体生成页版面 | 中高 | 否 |
| 删掉 | 删掉生成页时间轴 `pt-2` 外边距与工具行 `overflow-x-auto` | 320px 窄窗右侧控制按钮不可达，且面板上沿紧贴画布缺呼吸感 | 右侧按钮裁切回归 | 高 | 否 |

### 7. 用户要权衡的核心

在保持既有「工具行单行不超 59px、默认展开完整露出双主轨」体验约束的前提下，按宿主外框实高补足 `9px` 推导常数并隐藏横向滚动条槽位（无需改动全局滚动条或放宽测试阈值）。

## 特征测试清单（动结构前先锁住）

- `src/workbench/timeline/timelinePanelLayout.test.ts`（15 条：锁定 `TIMELINE_PANEL_MIN === 95`、`TIMELINE_PANEL_DEFAULT === 249`、边界夹取、轨道/标尺间距不变量）
- `src/workbench/generation/generationWorkspaceLayout.structure.test.ts`（结构约束，锁定宿主 `pt-2` 与布局类名）
- `tests/ux/layout-timeline-panel-span.walk.mjs`（默认/拖拽/双轨/单轨视口 1px 溢出硬断言）
- `tests/ux/timeline-toolbar-row.walk.mjs`（1200px / 320px 窄窗工具行单行 `<= 59px`、`scrollbarWidth === 'none'` 与左右横滑可达性）
