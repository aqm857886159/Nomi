# @mantine/core 参考实现逐层对照

> 📎 R5.4（原 R29）第二份必交物 · 对照日期 2026-12-17 · 上游版本 `@mantine/core@8.3.18`（配套 `@mantine/hooks@8.3.18` / `@mantine/modals@8.3.18` / `@mantine/notifications@8.3.18`）
> **参考实现**：Mantine v8 官方组件与 hooks 实现（`node_modules/@mantine/core`、`node_modules/@mantine/hooks`、`node_modules/@mantine/modals`、`node_modules/@mantine/notifications` @ `8.3.18`）及官方文档（[MantineProvider](https://mantine.dev/theming/mantine-provider/) · [Modal](https://mantine.dev/core/modal/) · [Drawer](https://mantine.dev/core/drawer/) · [Combobox](https://mantine.dev/core/combobox/) · [Notifications](https://mantine.dev/x/notifications/) · [Modals](https://mantine.dev/x/modals/)）
> **四列表在**：本文 `## 四列表`（两张表分工见 `docs/engineering-rules.md` R5.4（原 R29））
> **登记**：`docs/engineering/framework-boundaries.json` → `frameworks[]`（`id: "mantine"`）`.referenceConformance`

## 为什么要这张表

四列表按我们自己列的能力清单走，只覆盖已经想到的那些。这张表把参考实现**完整拆开逐层摆在旁边**，
照的是另一格：**压根没想到还有这一层**——没人会给自己不知道存在的东西列一行。

**目标不是一致。** 桌面创作、审批花钱、产物是画布/分镜/时间轴，这些领域约束本来就要求我们不同。
目标是**每一处不同都是看过它的做法之后有理由地不同**。

## 全仓真实使用盘点

2026-12-17 在分支 `docs/conformance-ai-mantine`（`ba561c52120bf46325206f4921c644cfdbc041ce`）全仓检索 `package.json`、`pnpm-lock.yaml`、`src/`、`electron/`、`scripts/`、`tests/`：

1. **依赖声明与安装版本**：
   - `package.json:321-324` 在 `devDependencies` 声明 `@mantine/core`（`^8.3.18`）、`@mantine/hooks`（`8.3.18`）、`@mantine/modals`（`^8.3.18`）、`@mantine/notifications`（`^8.3.18`）；`pnpm-lock.yaml:165-176` 与 `node_modules/@mantine/{core,hooks,modals,notifications}/package.json:3` 实装均为 **`8.3.18`**。
   - `electron/` 目录下 **0 处** Mantine 导入（主进程与前端组件库严格隔离）。
2. **源码导入与调用规模**：
   - 生产与实验室源码直接消费覆盖 `@mantine/core`（`MantineProvider`、`Modal`、`Drawer`、`AppShell`、`Combobox`/`useCombobox`、`Button`、`ActionIcon`、`VisuallyHidden`、`Checkbox`、`TextInput`、`PasswordInput`、`NumberInput`、`Textarea`、`SegmentedControl`、`Switch`、`Badge`、`Progress`、`Slider`、`ScrollArea`、`Group`、`Stack`、`Text`、`Anchor`、`Collapse`、`Portal`、`Notification`、`useProps`、`useResolvedStylesApi`）、`@mantine/hooks`（`useWindowEvent`、`useDebouncedCallback`、`useStateHistory`）、`@mantine/modals`（`ModalsProvider`）、`@mantine/notifications`（`Notifications`、`notifications`、`notificationsStore`、`NotificationData`）及对应样式表（`scripts/build-tailwind.mjs:21,41-50`、`src/main.tsx:20`、`src/devlab/designLab.tsx:36`、`src/devlab/directorLab.tsx:9-12`）。
   - 应用根挂载链为 `src/main.tsx:61-69` → `NomiColorSchemeProvider`（`src/theme/NomiColorSchemeProvider.tsx:38-68`）→ `NomiAppProviders`（`src/NomiAppProviders.tsx:31-63`，内挂 `MantineProvider` + `ModalsProvider` + `Notifications`）。
3. **盘点中顺带核出的 3 项非阻塞现状观察（不动产品代码，记档备查）**：
   - `ModalsProvider` 仅在 `src/NomiAppProviders.tsx:40` 挂载与 `src/dev/optimizeDepsEntry.ts:14` 预加载，全仓 **0 处**调用 `modals.openConfirmModal` / `useModals()`，全仓确认框实际走 Nomi 自有 `confirmDialogStore` + `DesignModal`；可后续单独评审是否移除 `ModalsProvider`。
   - 文档漂移：`docs/design/nomi-design-system.md:618-620` 仍将 Mantine 语义色板重映射归功于 `tailwind.config.ts` 的 helper，实际已迁至 `src/theme/nomiTheme.ts:19-46,52-67`（`CSSVariablesResolver`）；`src/ui/toast.tsx:7` 注释提及 `main.tsx` 的 `<Notifications/>`，实际已迁至 `src/NomiAppProviders.tsx:41-55`。
   - 1 项真实无障碍缺口（已记入文末「没想到」清单）：`src/ui/app-shell/shell/ShellRail.tsx:288-315` 的非模态抽屉问题。

## 四列表

> 下表缩写 `M/` 指 `node_modules/@mantine/`。

| 它提供 | 我们用了 | 我们另写了 | 我们拆散了 |
|---|---|---|---|
| Provider、主题、强制配色与运行时 CSS 注入（`M/core/esm/core/MantineProvider/MantineProvider.mjs:14-71`、`M/core/lib/core/MantineProvider/MantineProvider.d.ts:9-30`） | `src/NomiAppProviders.tsx:16-21,39` 与 `src/design/previewHost.tsx:79` 传 `theme`、`cssVariablesResolver` 与 `forceColorScheme` | 本地定时「天黑自动暗」（18:00–07:00）与导演台计数暗锁（`src/theme/colorScheme.ts:35-45,65-73`、`src/theme/NomiColorSchemeProvider.tsx:38-67`） | 预渲染落属性（`src/main.tsx:40`）、App 状态（`src/main.tsx:63-67`）与预览宿主属性写入（`src/design/previewHost.tsx:66-79`）各自落位，且库内 `useProviderColorScheme` 也会写 `data-mantine-color-scheme`（`M/core/esm/core/MantineProvider/use-mantine-color-scheme/use-provider-color-scheme.mjs:5-8,41-44`） |
| `createTheme` 与 `cssVariablesResolver` 变量合并（`M/core/esm/core/MantineProvider/create-theme/create-theme.mjs:1-3`、`M/core/esm/core/MantineProvider/MantineCssVariables/get-merged-variables.mjs:9-12`、`M/core/esm/core/MantineProvider/MantineCssVariables/MantineCssVariables.mjs:23-37`） | `src/theme/nomiTheme.ts:64-67` 通过 `nomiCssVariablesResolver` 注入变量并配置 `respectReducedMotion` / `focusRing`（`src/theme/nomiTheme.ts:123-125`） | 将 Mantine 12 个色板名重映射为 Nomi 四语义色（`src/theme/nomiTheme.ts:19-46`），并绑定 `--nomi-font-*` 与尺寸刻度（`src/theme/nomiTheme.ts:69-116`） | Tailwind 选择器在 `tailwind.config.ts:328,348,737`、token 镜像在 `src/theme/nomi-tokens.css:101-105`；`docs/design/nomi-design-system.md:618-620` 仍写了旧出处 |
| 整包样式表与独立通知样式（`M/core/package.json:36`、`M/core/styles.css:52-70`、`M/notifications/package.json:38`、`M/notifications/styles.css:1-6`） | `scripts/build-tailwind.mjs:21,41-50` 将 `@mantine/core/styles.css` 拼在 Tailwind 之前（`index.html:7`）；`src/main.tsx:20-21` 引入通知样式 | token-only 与焦点环策略（`Design.md:14`、`docs/design/nomi-design-system.md:1363-1366`、`tailwind.config.ts:465-469`） | `src/devlab/directorLab.tsx:9-12` 与 `src/devlab/designLab.tsx:36` 另有独立样式入口；`src/styles/index.css:1-3` 含 Tailwind 指令 |
| `Button` loading 禁用态、`Switch`/`Checkbox` 受控与非受控、`Badge` 变体解析（`M/core/esm/components/Button/Button.mjs:102-118`、`M/core/esm/components/Switch/Switch.mjs:98-104,136-143`、`M/core/esm/components/Badge/Badge.mjs:22-39`） | `DesignButton` / `IconActionButton`（`src/design/actions.tsx:35-46,104-119`）、`DesignCheckbox` / `DesignSwitch` 等（`src/design/forms.tsx:26-50`）、`StatusBadge` / `DesignBadge` / `DesignProgress`（`src/design/status.tsx:37-74`） | `DesignButton` 额外挂载独立 `VisuallyHidden role="status"` 加载播报（`src/design/actions.tsx:114-119`）与封闭 `DesignButtonVariant`；`Badge` 收窄为 5 档 `tone` 词表（`src/design/status.tsx:8-16`） | 新手引导直用 `PasswordInput`/`Stack`/`Group`（`src/ui/onboarding/DirectScriptDraftForm.tsx:120`），画布参数区直用 `Slider`（`ParameterControlBody.tsx:287-303`），紧凑工作台按钮走原生 `<button>`（`src/design/actions.tsx:124-175`） |
| `Combobox` / `useCombobox` 展开控制与键盘索引（`M/core/lib/components/Combobox/use-combobox/use-combobox.d.ts:60-65`、`M/core/esm/components/Combobox/use-combobox/use-combobox.mjs:18-23,61-78`） | `NomiSelect` 复用 `useCombobox` 与 `Combobox.*` 复合组件（`src/design/NomiSelect.tsx:197-209,259-332,384-465`） | 供应商 chips、触发器宽度下限、按行数自适应高度与搜索重置（`src/design/NomiSelect.tsx:72-133,304-305,389-396`） | `value`/`onChange` 由外部受控，下拉开关由 `useCombobox` 内部管理（`src/design/NomiSelect.tsx:72-75,197-222`） |
| `useProps`、`useResolvedStylesApi` 与 `Modal` 复合组件（`M/core/esm/core/MantineProvider/use-props/use-props.mjs:9-13`、`M/core/esm/core/styles-api/use-resolved-styles-api/use-resolved-styles-api.mjs:14-32`、`M/core/esm/components/Modal/Modal.mjs:68-95`） | `DesignModal` 用 `useProps`、`useResolvedStylesApi` 与 `Modal.Root`/`Overlay`/`Content`/`Header`/`Title`/`CloseButton`/`Body`（`src/design/overlays.tsx:75-79,116-128,156-184`） | `header` 插槽、不随中间区滚动的 `actions` 决定栏、输入层登记 `useModalInputLayer` 与 `initialFocus='dialog'` 延迟聚焦（`src/design/overlays.tsx:21-26,68-73,101,141-154`） | `DesignModal` 手工抄了 `Modal.mjs:37-38` 的 `MODAL_ONLY_DEFAULTS`（`src/design/overlays.tsx:64-65`），主题默认值在 `src/theme/nomiTheme.ts:283-289` |
| `@mantine/modals` 命令式确认弹窗（`M/modals/lib/ModalsProvider.d.ts:4-12`、`M/modals/esm/ModalsProvider.mjs:75-85`、`M/modals/esm/ConfirmModal.mjs:11-28`） | 仅在 `src/NomiAppProviders.tsx:40-59` 挂载 `ModalsProvider`（`src/dev/optimizeDepsEntry.ts:14` 预加载），生产代码 0 调用 `modals.*` | Promise 化队列、挂载前请求积压、三态勾选项确认（`src/design/confirmDialogStore.ts:28-79`） | 通用宿主 `ConfirmDialogHost`（`src/design/confirmDialog.tsx:63-79`）、画布花钱宿主 `SpendConfirmHost`（`src/workbench/NomiStudioApp.tsx:762-765`）与浏览器浮层宿主（`BrowserAssetOverlayApp.tsx:418`）分处挂载 |
| `@mantine/notifications` store、队列与容器（`M/notifications/esm/notifications.store.mjs:21-35,84-90`、`M/notifications/esm/Notifications.mjs:15-23,125`、`M/notifications/lib/Notifications.d.ts:11-27`） | `src/NomiAppProviders.tsx:41-55` 挂载唯一容器（右上、`containerWidth={344}`、`limit={2}`、`autoClose={3000}`）；`src/ui/toast.tsx:91,187,208` 调 `notifications`/`notificationsStore` | `occurrence` 去重、`validWhile` 前提失效自动撤回、防文字裁切 `TOAST_MAX_HEIGHT` / `TOAST_MIN_BODY_WIDTH`（`src/ui/toast.tsx:17-56,182-201`） | 右侧停靠避让订阅（`src/ui/app-shell/toastRightOffset.ts:74,170-172`）、层级常量（`src/ui/feedbackLayer.ts:9`）与门面 `useToastStore`/`toast`（`src/ui/toast.tsx:217-224`） |
| `Portal`、`OptionalPortal` 与 `Popover`（`M/core/esm/components/Portal/Portal.mjs:27-46,49-68`、`M/core/esm/components/Portal/OptionalPortal.mjs:19-23`、`M/core/esm/components/Popover/Popover.mjs:42-51`） | `TaskCenterPanel.tsx:412,696`、`PromptPreviewOverlay.tsx:119,205`、`ComfyuiWorkflowSettingsPage.tsx:405,553` 使用 `Portal` | `BodyPortal` 直走 React `createPortal`（`src/design/portal.tsx:8-12`）；`AnchoredPopover` 自行按交互类型门控焦点与 Esc（`src/design/AnchoredPopover.tsx:135-138,184-196`） | 定位与点外关闭走 `@floating-ui/react`，焦点环走 `@radix-ui/react-focus-scope`（`src/design/AnchoredPopover.tsx:2-4,267-288`），菜单/悬停卡/提示走 Radix（`menu.tsx`、`hoverCard.tsx`、`tooltip.tsx`） |
| 默认层级与 `AppShell`（`M/core/esm/components/AppShell/AppShell.mjs:30-35`、`M/core/esm/components/Modal/ModalRoot.mjs:31-40`、`M/core/esm/core/utils/get-default-z-index/get-default-z-index.mjs:3-9`、`M/core/styles.css:1315`） | `ShellFrame.tsx:52-72` 用 `AppShell`；`src/theme/nomiTheme.ts:208-211,283-313` 绑定主题默认 `zIndex` | 统一桌面层级刻度 `100`–`2147483647` 与 CSS/Tailwind 派生（`src/design/overlayLayers.ts:17-24,46-55`） | 抽屉（`ShellRail.tsx:300`）、下拉（`NomiSelect.tsx:395`）、确认卡（`confirmDialog.tsx:79`）、通知（`NomiAppProviders.tsx:49`）按刻度覆盖 |
| `useWindowEvent` / `useDebouncedCallback` / `useStateHistory`（`M/hooks/esm/use-window-event/use-window-event.mjs:4-7`、`M/hooks/esm/use-debounced-callback/use-debounced-callback.mjs:63-85`、`M/hooks/esm/use-state-history/use-state-history.mjs:4-37`） | `ShellRail.tsx:211`、`useWhiteboardFrameSize.ts:81-88`、`WhiteboardDrawingTool.tsx:133-134` | 嵌套弹层 Esc 让位顺序（`ShellRail.tsx:209-216`）与几何收敛取消 | 白板修订游标与快照分离（`WhiteboardDrawingTool.tsx:531-535`）；单测在 `whiteboardProjectContext.test.ts:34-44` mock `@mantine/hooks` |
| 测试环境禁用 Portal 与过渡（`M/core/lib/core/MantineProvider/MantineProvider.d.ts:39-40`、`M/core/esm/components/Portal/OptionalPortal.mjs:19-23`、`M/core/esm/components/Transition/Transition.mjs:32-45`） | 单测挂 `MantineProvider`（`src/design/__tests__/DesignModal.test.tsx:23-25`、`src/design/NomiSelect.iconOnly.test.tsx:23`） | Playwright + axe 验证对话框命名与小窗裁切（`src/design/dialogName.browser.test.ts:99-102,141-158`） | 渲染层错误与性能埋点在 `src/main.tsx:26-36`；通知发生去重单测在 `src/ui/toastOccurrence.test.ts:20-38` |

## 参考实现逐层对照

> 依据 `docs/research/TEMPLATE-reference-conformance.md:18-26` 与 `scripts/framework-boundary-lib.mjs:249-267`：层名严格取自九层白名单，UI 组件库适用 6 层（`转录渲染`、`上下文`、`控制流`、`扩展 API`、`观测与测试`、`安全`），裁剪 3 层见 `### 裁剪说明`。参照 `docs/research/2026-10-07-xyflow-reference-implementation-conformance.md:40-44` 的组件库映射惯例，在本表中「转录渲染」承接组件视图渲染与语义色板，「上下文」承接 React `MantineProvider` 主题/配色上下文。

### 转录渲染

| 它怎么做 | 我们怎么做 | 判定 | 若没想到补在哪个阶段前 |
|---|---|---|---|
| `Button` 在 `loading` 时置 `disabled: disabled \|\| loading` 防止重复提交，并内嵌 `aria-hidden` 加载过渡容器（`node_modules/@mantine/core/esm/components/Button/Button.mjs:102-125`） | `DesignButton` 沿用 Mantine `Button` 的 `disabled \|\| isLoading` 禁用契约，并额外挂载 `aria-busy` 与组件外独立 `VisuallyHidden role="status"` 播报（`src/design/actions.tsx:100-120`、`src/design/actions.test.tsx:6`） | 一致 | — |
| `Badge` 等组件通过 `theme.variantColorResolver` 与开放 `color` 色板名映射 `--badge-bg` / `--badge-color`，默认 CSS 落在 `.mantine-*` 类（`node_modules/@mantine/core/esm/components/Badge/Badge.mjs:22-42`、`node_modules/@mantine/core/styles.css:52-70`） | `src/theme/nomiTheme.ts:19-49` 将 Mantine 12 色板全部重映射为四档 Nomi 语义 token；`StatusBadge` / `DesignBadge` 剥除裸 `color` prop 收窄为封闭 5 档 `tone`（`src/design/status.tsx:8-16,37-68`），画布紧凑表单则直走原生 token 控件（`docs/design/nomi-design-system.md:831-837`） | 有意不同(密集生成画布与多主题暗房下，生成状态徽章必须跨明暗模式保持同一语义色阶，不允许调用方靠裸色板名绕过 token) | — |

### 上下文

| 它怎么做 | 我们怎么做 | 判定 | 若没想到补在哪个阶段前 |
|---|---|---|---|
| `MantineProvider` 通过 `getMergedVariables` 将 `defaultCssVariablesResolver(theme)` 与自定义 `cssVariablesResolver(theme)` `deepMerge` 后注入 `:root`（`node_modules/@mantine/core/esm/core/MantineProvider/MantineProvider.mjs:59-65`、`node_modules/@mantine/core/esm/core/MantineProvider/MantineCssVariables/get-merged-variables.mjs:9-13`） | `NomiAppProviders` 与 `NomiPreviewHost` 共用 `buildNomiTheme()` 与 `nomiCssVariablesResolver` 接入同一套合并机制（`src/NomiAppProviders.tsx:21,39`、`src/design/previewHost.tsx:25,79`、`src/theme/nomiTheme.ts:64-67`） | 一致 | — |
| `MantineProvider` 默认使用 `localStorageColorSchemeManager` 与 `defaultColorScheme="light"` 管理 `data-mantine-color-scheme`，并支持 `forceColorScheme` 强制接管（`node_modules/@mantine/core/esm/core/MantineProvider/MantineProvider.mjs:24-37`、`node_modules/@mantine/core/esm/core/MantineProvider/use-mantine-color-scheme/use-provider-color-scheme.mjs:17-49`） | 由 `NomiColorSchemeProvider`（本地定时 18:00–07:00 天黑自动暗 + 导演台计数暗锁 `acquireForcedDark` + `applyNomiColorScheme` 同步写 `data-theme` 与 `data-mantine-color-scheme`）统一算出唯一 `colorScheme` 后以 `forceColorScheme={colorScheme}` 喂给 `MantineProvider`（`src/theme/colorScheme.ts:35-73`、`src/theme/NomiColorSchemeProvider.tsx:38-67`、`src/NomiAppProviders.tsx:32,39`） | 有意不同(导演台全屏暗房需要临时锁暗并在退出后自动恢复本机时间/偏好方案，且应用内仅有单一主题写主) | — |

### 控制流

| 它怎么做 | 我们怎么做 | 判定 | 若没想到补在哪个阶段前 |
|---|---|---|---|
| `useUncontrolled` 与 `useCombobox` 以 `value !== undefined` 判定受控与否，统一管理单选/下拉开关与键盘选项索引（`node_modules/@mantine/hooks/esm/use-uncontrolled/use-uncontrolled.mjs:11-21`、`node_modules/@mantine/core/esm/components/Combobox/use-combobox/use-combobox.mjs:18-48,65-85`） | `NomiSelect` 外部受控 `value` / `onChange`、内部用 `useCombobox` 管下拉开关与键盘高亮（`src/design/NomiSelect.tsx:72-75,197-209,397-400`）；画布 `Slider` 沿用 `onChange` 草稿与 `onChangeEnd` 提交（`src/workbench/generationCanvas/nodes/controls/ParameterControlBody.tsx:287-299`） | 一致 | — |
| `@mantine/modals` 通过 `ModalsProvider` 维护 reducer 队列，点击确认/取消调 `onConfirm` / `onCancel` 回调并关闭（`node_modules/@mantine/modals/esm/ModalsProvider.mjs:47-89`、`node_modules/@mantine/modals/esm/ConfirmModal.mjs:11-36`） | 挂载 `ModalsProvider` 但不调命令式 API；确认流走 `confirmDialogStore` Promise 队列（支持 `confirmDialogWithToggle` 三态结果与宿主机挂载前排队，见 `src/design/confirmDialogStore.ts:28-79`、`src/design/confirmDialog.tsx:63-79`） | 有意不同(本机配置导入等确认场景需区分取消/保留/覆盖三态并承接组件挂载前请求，花钱确认卡另由独立宿主托管) | — |
| `@mantine/notifications` 的 `showNotification` 遇到同 `id` 已有条目时直接跳过不更新（`node_modules/@mantine/notifications/esm/notifications.store.mjs:40-48`），需靠 `updateNotification` 显式改写 | `toastStore.push` 复用同一个 `notificationsStore`，但以 `updateState` 原地替换同 `id` 通知，结合 `occurrence` 去重计数与 `validWhile` 状态退订（`src/ui/toast.tsx:182-215`、`src/ui/toastOccurrence.test.ts:20-38`） | 有意不同(同一生成失败会从多处控件重复触发，不能涨假次数；新失败必须替换已失效的重试动作，条件失效即自动撤回) | — |
| `Drawer` 默认开启 `withOverlay: true`、`trapFocus: true`、`lockScroll: true`、`closeOnEscape: true` 作为模态抽屉使用（`node_modules/@mantine/core/esm/components/Drawer/Drawer.mjs:27-38`） | `ShellRail` 显式关闭遮罩、焦点陷阱、锁滚动与内置 Esc，另用 `useWindowEvent('keydown', ...)` 在无上层弹窗/菜单时关闭抽屉，并将 `zIndex` 设为 `floatingPanel`（4000）（`src/ui/app-shell/shell/ShellRail.tsx:209-216,288-300`） | 有意不同(桌面工作台打开素材库/文稿抽屉时仍须直接操作画布与时间轴，且按 Esc 关闭全屏预览时不能连带关掉底下的抽屉) | — |

### 扩展 API

| 它怎么做 | 我们怎么做 | 判定 | 若没想到补在哪个阶段前 |
|---|---|---|---|
| 通过 `useProps` 合并主题默认 props、`useResolvedStylesApi` 解析 `classNames`/`styles`，并以复合组件（`Modal.Root`/`Overlay`/`Content`/`Header`/`Title`/`Body`）开放槽位定制（`node_modules/@mantine/core/esm/core/MantineProvider/use-props/use-props.mjs:9-13`、`node_modules/@mantine/core/esm/core/styles-api/use-resolved-styles-api/use-resolved-styles-api.mjs:14-32`、`node_modules/@mantine/core/esm/components/Modal/Modal.mjs:40-101`） | `DesignModal` 直接复用 `useProps('Modal', ...)`、`useResolvedStylesApi<ModalFactory>(...)` 与 `Modal.*` 复合子组件装配 `header` 插槽、固定底栏 `actions` 与内容滚动区（`src/design/overlays.tsx:73-79,116-139,156-184`） | 一致 | — |
| `Popover` 统一打包定位、Portal、点击外部关闭、Esc 与焦点管理（`node_modules/@mantine/core/esm/components/Popover/Popover.mjs:42-51,218-224`） | `AnchoredPopover` 拆用 `@floating-ui/react` 定位与 `useDismiss`、React `createPortal` 与 `@radix-ui/react-focus-scope`（`src/design/AnchoredPopover.tsx:135-138,184-212,264-289`）；菜单与 Tooltip 也各自独立用 Radix 原语（`src/design/menu.tsx`、`src/design/tooltip.tsx`） | 有意不同(画布节点悬浮预览不能抢走画布输入焦点，而交互浮层需给子下拉让位并在 Esc 关闭后还焦点给触发控件) | — |

### 观测与测试

| 它怎么做 | 我们怎么做 | 判定 | 若没想到补在哪个阶段前 |
|---|---|---|---|
| `OptionalPortal` 与 `Transition` 识别 `MantineProvider env="test"` 自动跳过 Portal 挂载与过渡延时（`node_modules/@mantine/core/esm/components/Portal/OptionalPortal.mjs:19-23`、`node_modules/@mantine/core/esm/components/Transition/Transition.mjs:32-45`、`node_modules/@mantine/core/lib/core/MantineProvider/MantineProvider.d.ts:39-40`） | 组件单测挂载 `MantineProvider` 并用 `env="test"` 验证组合逻辑与可访问性名称（`src/design/__tests__/DesignModal.test.tsx:23-25`、`src/design/NomiSelect.iconOnly.test.tsx:23,38-43`） | 一致 | — |
| 真实环境下 `Portal` 默认复用 `[data-mantine-shared-portal-node]` 挂载到 `document.body`（`node_modules/@mantine/core/esm/components/Portal/Portal.mjs:26-44,52-68`） | `dialogName.browser.test.ts` 与 `shellFrame.zIndex.test.tsx` 在真实浏览器注入 `@mantine/core/styles.css` + axe-core，实测最小窗裁切、真 Portal 层级与可访问名称（`src/design/dialogName.browser.test.ts:63,99-102,141-158`、`src/ui/app-shell/shell/shellFrame.zIndex.test.tsx:26-32`） | 有意不同(桌面小窗花钱确认卡标题折行与全局 Portal 层级压盖问题在关闭 Portal 的 jsdom 单测里不可见，必须用真实浏览器测试补齐) | — |

### 安全

| 它怎么做 | 我们怎么做 | 判定 | 若没想到补在哪个阶段前 |
|---|---|---|---|
| `ModalBaseContent` 包裹 `FocusTrap` 并在 `section[role="dialog"]` 绑定 `aria-modal="true"`、`aria-labelledby`、`aria-describedby`，`useModal` 负责返回焦点（`node_modules/@mantine/core/esm/components/ModalBase/ModalBaseContent.mjs:34-49`、`node_modules/@mantine/core/esm/components/ModalBase/use-modal.mjs:20-30`） | `DesignModal` 将 `title` 强制放进 `Modal.Title` 让库自动连接 `aria-labelledby`、接入 `useModalInputLayer` 阻断底层工作区快捷键，并在 `initialFocus='dialog'` 时把初始焦点移回对话框本体防回车误触花钱（`src/design/overlays.tsx:101,141-167`、`src/design/dialogName.browser.test.ts:99-102`） | 一致 | — |
| `Drawer` 将额外 props（含 `aria-label`）透传给 `DrawerRoot`，而内部的 `DrawerContent` → `ModalBaseContent` 仍固定渲染 `role="dialog"` 与 `aria-modal="true"` 且仅在传 `title` 时绑 `aria-labelledby`（`node_modules/@mantine/core/esm/components/Drawer/Drawer.mjs:65-89`、`node_modules/@mantine/core/esm/components/Drawer/DrawerContent.mjs:32-41`、`node_modules/@mantine/core/esm/components/ModalBase/ModalBaseContent.mjs:37-43`） | `ShellRail.tsx:288-315` 配置 `withOverlay={false}` 并将 `aria-label` 传给 `<Drawer>`。2026-12-17 实跑挂载复现证实：`aria-label="Library"` 落在外层 `.mantine-Drawer-root` 上，内层 `section[role="dialog"]` 带 `aria-modal="true"` 却无 `aria-label`/`aria-labelledby`；现有 `src/workbench/modalInputLayerCensus.test.ts:167-176` 只检查了导入与 `withOverlay={false}`，未校验无障碍角色与命名 | **没想到** | 下次修改 `ShellRail` 或开展非模态抽屉无障碍验收前（补齐非模态语义与真实对话框命名，不能仅靠补 `title` 掩盖 `aria-modal="true"` 失配） |
| `MantineProvider` 支持 `getStyleNonce` 给动态注入的 `<style>` 标签加 CSP nonce（`node_modules/@mantine/core/lib/core/MantineProvider/MantineProvider.d.ts:27-30`、`node_modules/@mantine/core/esm/core/MantineProvider/MantineCssVariables/MantineCssVariables.mjs:23-37`） | `src/NomiAppProviders.tsx:39` 未传 `getStyleNonce`；当前 Electron 渲染层 CSP 显式允许 `style-src 'self' 'unsafe-inline'`（`electron/contentSecurityPolicy.ts:45-53`） | 一致 | — |

### 裁剪说明

依据 `docs/research/TEMPLATE-reference-conformance.md:18-20` 与 `scripts/framework-boundary-lib.mjs:249-259`，九层中对 UI 组件库 `@mantine/core`（含配套 `@mantine/hooks` / `@mantine/modals` / `@mantine/notifications`）适用并保留 **`转录渲染`、`上下文`、`控制流`、`扩展 API`、`观测与测试`、`安全`** 六层，裁剪以下三层（同步写入 `docs/engineering/framework-boundaries.json` → `mantine.referenceConformance.layers`）：

- **工具**：`@mantine/core` 是纯渲染层 UI 原语与 React hooks 库（`node_modules/@mantine/core/esm/components/Button/Button.mjs:57-71`），不提供也不调度 Agent 工具注册或模型工具执行；Nomi 的模型工具调用与执行边界全部归主进程 `pi` 运行时（`electron/agentLane/laneModelCall.mts:40-44`）。
- **会话**：Mantine hooks（如 `useStateHistory`、`useUncontrolled`、`node_modules/@mantine/hooks/esm/use-state-history/use-state-history.mjs:4-37`）只管组件本地临时状态（如白板绘制撤销步数 `src/workbench/generationCanvas/nodes/whiteboard/WhiteboardDrawingTool.tsx:133-134`），不承载持久化 Agent 会话或 JSONL 历史（`electron/agentLane/laneLegacySources.ts:37-46`）。
- **模型与花费**：Mantine 只负责界面控件与弹窗壳渲染（`node_modules/@mantine/core/esm/components/Modal/Modal.mjs:68-95`）；Nomi 的按镜头报价/确认宿主（`src/workbench/NomiStudioApp.tsx:762-765`）与模型推理调用（`electron/agentLane/laneModelCall.mts:30-44`）完全独立于 UI 组件库之外。

## 「没想到」清单（实施阶段的前置门）

> 这不是待办列表，是闸：**那一格没补上，对应阶段不许开工**。

| # | 没想到的那一层 | 参考实现怎么做的 | 补在哪个阶段前 | 状态 |
|---|---|---|---|---|
| 1 | 安全 | `Drawer` 把透传属性（含 `aria-label`）放在外层 `.mantine-Drawer-root`，内部 `DrawerContent` → `ModalBaseContent` 无论 `withOverlay` 真假都固定输出 `section[role="dialog"][aria-modal="true"]`，且未传 `title` 时无 `aria-labelledby`/`aria-label`（`node_modules/@mantine/core/esm/components/Drawer/Drawer.mjs:65-89`、`node_modules/@mantine/core/esm/components/ModalBase/ModalBaseContent.mjs:37-43`；对应 `src/ui/app-shell/shell/ShellRail.tsx:288-315`）。2026-12-17 使用实装 `@mantine/core@8.3.18` 挂载复现确认。 | 下次修改 `ShellRail` 或开展非模态抽屉无障碍验收前（按非模态面板契约修复，中英文双轨验证） | 未补（待后续修复 PR 处理；本轮按范围约束不改产品代码） |

## 自检

- [x] 每一格「它怎么做」都有真实的 `node_modules/@mantine/...:line` 或官方 URL —— 共核对并验证出处与行号。
- [x] 三档判定均有真实分布：`一致`（7 格）、`有意不同(领域约束)`（7 格）、`没想到`（1 格），没有全抄也没有全否。
- [x] 每条 `有意不同` 的理由都是桌面创作/画布密度/暗房/花钱确认防误触等 Nomi 领域约束，而非偏好。
- [x] `没想到` 已进前置门清单并绑定触发阶段。
- [x] 登记表 `docs/engineering/framework-boundaries.json` 已新增 `mantine`（`packages: ["@mantine/core"]`、`referenceConformance` 与 `capabilities`/`forbidden`）并从 `referenceConformanceDebt` 删掉 `@mantine/core`。
