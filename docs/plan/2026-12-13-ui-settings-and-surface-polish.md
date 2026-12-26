# 设计卡：UI-1 设置页及同族表面视觉去硬线 + UI-4 分镜表与时间轴工具条柔化

> 📋 方案待拍板 · 状态由 docs-autosync 自动登记，作者请按实修改

```
改动名：UI-1 设置与同族表面圆角柔和色块卡 + Claude Desktop 真实图标 + UI-4 分镜/预览边界柔化
线/负责人：ui-settings-polish
类别：[其他]（已有界面视觉与结构打磨，2026-12-13 用户拍板「按照推荐全部一起落地」）
```

### 功能分类
- [x] 新界面 / 改交互
- [ ] 花钱
- [x] 长跑 / 可打断
- [ ] Agent 行为
- [x] 大数据量 / 画布 / 长列表
- [ ] 生成效果
- [ ] 数据格式
- [x] 隐私告知与更新提醒
- [x] 新增功能 / 性能

### ★0 保护出口
- 出口：不涉及：本 PR 仅替换设置与同族页面的容器视觉样式、修正 `Claude Desktop` 官方图标键映射并柔化分镜表与时间轴工具条边框，未新增、扩大或挪动任何挡人保护或锁门逻辑。

| 格 | 结论 | 证据 |
|---|---|---|
| ★0 先查别人 | ① macOS System Settings / Linear Settings（同类最高标准：圆角淡底分组卡 + 极细内分割线，不靠全宽硬框线切分每一行）· 以色块层次替代通栏 `border-y` 横线汤 · **确认并驱动** `SettingsGroup` 收成 `rounded-nomi-lg border-nomi-line-soft bg-nomi-ink-05/40 overflow-hidden divide-y divide-nomi-line-soft`；② DaVinci Resolve / OpenCut `apps/web/src/timeline/components/timeline-toolbar.tsx` · 时间轴工具条按作用域做柔和底色胶囊簇而非老式 `<fieldset>` 切口框 · **改变了** `ControlGroup` 去掉 `-top-[7px]` 切口与外描边，改为柔和色块胶囊 + 轻内联组名；③ 本仓 `docs/design/boards/2026-11-29-settings-redesign/SettingsRedesign.board.json` + `electron/shared/mcpClientRegistry.ts` · MCP 客户端键唯一真源是 `BuiltinMcpClient`（`'claude-desktop'`），但 `assistantIcons.ts` 曾另写 `claudeDesktop` 导致静默回落 `mcp.svg` · **改变了** `AssistantBrandKey` 直接派生 `BuiltinMcpClient`。 | `SettingsRedesign.board.json` / `electron/shared/mcpClientRegistry.ts` |
| ★1 用户怎么用 | 当创作者打开设置（通用 / 模型 / AI 策略 / 自动化与权限 / 文件 / 关于）、查看反馈/上手/模型能力页、或在分镜表与时间轴预览中编辑时，希望界面层次清晰安静、无满屏重横线/双轨线/切口盒框，且 `Claude Desktop (MCP)` 显示正确的官方品牌图标。不做什么：不改设置 6 页签结构、不改 800×600 固定外框、不碰 Agent 模型选择器或默认模型选项（归 `@ui-agent-model-error`）。真实任务：① 打开设置切遍 6 页签（含 zh-CN/en、浅/暗双模式）确认圆角色块分组卡与 `Claude Desktop (MCP)` 真实 Claude 图标；② 打开分镜表核对多行间单一柔和分隔线；③ 打开预览/时间轴核对 `这一段 / 整片 / 视图` 柔和胶囊组在无选/选中态宽度恒定且无切口框。主指标：设置/同族面重横线残留数 0（量具：`settingsDialogStructure.test.ts` + `git grep`）；护栏指标：跨页签高度零跳动 & 时间轴工具条宽度零抖动 & 虚拟列表行数常数（量具：`StoryboardShotTable.windowing.test.ts`、`timelinePanelLayout.test.ts`、`verify-nomi` 真窗截图）。 | `settingsDialogStructure.test.ts` / `verify-nomi` 截图 |
| ★1b 连带界面 | `SettingsGroup` 是全部 6 个设置页签及模型二级页（其他接入方式、更多内置平台、模型框排序）唯一共用分组容器，一次收敛全设置同步生效；`assistantIcons.ts` 同步修正「设置 › 自动化与权限」与 `ConnectAssistantCard` 里的 Claude Desktop 图标；`ControlGroup` 同步收敛预览页与画布底部两个 `TimelinePanel` 的三组作用域工具条。 | `src/workbench/settings/SettingsPrimitives.tsx` / `src/config/assistantIcons.ts` / `src/workbench/preview/PreviewControlBar.tsx` |
| ★1c 老用户 | 不适用：纯渲染层样式与官方 SVG 键映射修正，不改任何持久数据格式、路由锚点或设置存储结构；旧用户配置升级后 100% 保持原样可用。 | 静态审查 |
| ★2 谁说了算 | ① 设置分组卡片唯一 owner：`src/workbench/settings/SettingsPrimitives.tsx#SettingsGroup`；② 外部 MCP 客户端官方图标唯一 owner：`src/config/assistantIcons.ts#ASSISTANT_BRAND_ICONS`（键集合编译期派生自 `electron/shared/mcpClientRegistry.ts#BuiltinMcpClient`）；③ 时间轴工具条分组唯一 owner：`src/workbench/preview/PreviewControlBar.tsx#ControlGroup`。同族页面（`FeedbackShareContent` / `OnboardingChecklist` / `AdapterTaskWorkspace` / `ModelCapabilitySummary` / `ModelCapabilityEditor` / `ModelSettingsWorkspacePages` / `ModelSettingsSecondaryPages`）统一使用同一 token 语法。 | `git grep` / `check:tokens` / `check:board-parity` |
| ★3 源头无错与单源演进 | ① 源头无错：`AssistantBrandKey` 直接联合 `BuiltinMcpClient`，让任何缺失或拼错的 MCP 客户端键（如旧的 `claudeDesktop` vs `'claude-desktop'`）在 TS 编译期即不可表达，删除旧键不留兼容双轨；Tailwind 透明度统一走 `tokenColor` 命名类（`bg-nomi-ink-05/40` / `bg-nomi-ink-05/70`），杜绝裸 `var()` 带 `/alpha` 被 JIT 静默丢弃；`StoryboardShotTable` 移除虚拟项上多余的 `divide-y`，只保留单一 `border-t`。② 单源演进：在 `SettingsRedesign.board.json` 同 commit 记录 2026-12-13 用户拍板。 | `src/config/assistantIcons.test.ts` / `settingsDialogStructure.test.ts` |
| ★4 全状态 | 空 / 加载 / 成功 / 失败 / 禁用 / 选中 / 悬停 / 窄窗 / 深浅双模式 / 中英双语：圆角卡采用 `overflow-hidden` 使 `SettingsRow` 悬停底色贴边裁切不露直角；`ControlGroup` 禁用态保持 `opacity-45` + 外层 `<span title>` 说明且宽度与激活态像素一致；分镜行占位与完整行采用同款 `border-nomi-line-soft bg-nomi-ink-05/35` 提示词框无闪烁跳变；未新增任何费用或阻断文案。 | `verify-nomi` 真窗 zh/en × dark/light 截图 |
| 5 中途表 | 不适用（仅 `AdapterTaskWorkspace.tsx` 容器外框样式柔化触发长跑路径启发式；未改动任何后台认证运行状态机、取消逻辑、断网恢复或扣费路径，所有中断恢复与原有行为 100% 一致）。 | `modelSettingsWorkspaceStructure.test.ts` |
| 6 外部数据与失败 | 外部来源仅 `@lobehub/icons-static-svg` 本地静态打包 SVG 与 `electron/shared/mcpClientRegistry.ts` 常量注册表；未知客户端键安全回落通用 `mcp.svg`，不抛异常。 | `src/config/assistantIcons.test.ts` |
| ★7 性能 | 不适用（零新增交互或数据计算，仅替换既有容器 CSS 类与移除虚拟项一层 `divide-y` 边界；分镜虚拟化 `StoryboardShotTable.windowing.test.ts` 保持常数挂载量，不增重排成本）。 | `StoryboardShotTable.windowing.test.ts` |
| 8 真实条件 | 隔离真实 Electron 桌面窗（`tests/ux/ui.mjs --vendor fake-apimart`）实测 `zh-CN` / `en` × `light` / `dark` 四轨全量截图（设置 6 页签 + 分镜表 + 预览/时间轴）并逐张 Read 确认；Windows：unverified（macOS 本地工作树）。 | `verify-nomi` 实拍截图 |
| 拍板图清单 | `docs/design/boards/2026-11-29-settings-redesign/SettingsRedesign.board.json` | `pnpm run check:board-parity` |
| ★9 验收与回滚 | 验收清单与反例：① `assistantIcons.test.ts` 验证全部 `BUILTIN_MCP_CLIENTS` 不落入通用 `mcp.svg`（反例：传未知 key 才回落 `mcp`）；② `settingsDialogStructure.test.ts` 验证全部 10 个设置与同族文件无 `border-y border-nomi-line` / `divide-y divide-nomi-line` 回归，且分镜表无 `divide-y`、工具条无 `-top-[7px]`；③ `previewUxLabels.test.tsx` 验证 `ControlGroup` 柔和胶囊、内联标签与禁用原因保留；④ `verify-nomi`（`tests/ux/ui.mjs --vendor fake-apimart`）实测截图覆盖 Settings 6 页签 + Storyboard + Preview（zh-CN & en、dark & light），逐张 Read 核对零硬线汤、零裁切、双模式对比清晰。回滚：单 PR 直接 `git revert` 即可无损恢复。独立验收由 `@pr-verifier` 执行。 | `pnpm exec vitest run ...` / `verify-nomi` 截图 / `@pr-verifier` |
