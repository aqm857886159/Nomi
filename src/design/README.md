# Design

`src/design/index.ts` 是共用视觉积木的公开入口。
形态规格见 `docs/design/nomi-design-system.md` §3。

在仓根运行 `pnpm run storybook:catalog` 可查组件和状态示例。预览和 MCP 的用法见 [Storybook 组件目录](../../.storybook/README.md)。

## 公开导出

| 模块 | 值导出 | 类型导出 |
| --- | --- | --- |
| actions | `DesignButton`, `IconActionButton`, `WorkbenchButton`, `WorkbenchIconButton` | |
| tokens | `WORKBENCH_BUTTON_PRIMARY_CLASS` | |
| decisionBar | `DecisionBar` | |
| status | `DesignBadge`, `StatusBadge`, `DesignProgress`, `NomiSkeleton` | |
| emptyState | `DesignEmptyState` | |
| searchInput | `DesignSearchInput` | `DesignSearchInputProps` |
| forms | `DesignCheckbox`, `DesignNumberInput`, `CHANGED_VALUE_TONE`, `DesignChangedValue`, `DesignPercentInput`, `DesignSlider`, `DesignSwitch`, `DesignTextInput`, `DesignTextarea` | |
| overlays | `DesignModal` | `DesignModalProps` |
| confirmDialog | `ConfirmDialogHost` | |
| confirmDialogStore | `confirmDialog`, `promptDialog` | |
| tooltip | `Tooltip`, `TooltipContent`, `TooltipProvider`, `TooltipTrigger` | |
| hoverCard | `HoverCard`, `HoverCardContent`, `HoverCardTrigger` | |
| menu | `WORKBENCH_MENU_PANEL_CLASS`, `WORKBENCH_MENU_SEPARATOR_CLASS`, `WORKBENCH_MENU_TRIGGER_OPEN_CLASS`, `WorkbenchContextMenu`, `WorkbenchMenu` | `WorkbenchMenuAction`, `WorkbenchMenuCheckbox`, `WorkbenchMenuIcon`, `WorkbenchMenuNode` |
| identity | `NomiBrand`, `NomiWordmark`, `NomiAgentFigure`, `NomiLogoMark`, `NomiStepper` | |
| loadingMark | `NomiLoadingMark` | 全仓唯一的加载动画 |
| NomiSelect | `NomiSelect` | `NomiSelectOption` |
| NomiIdentityIcon | `NomiIdentityIcon` | `NomiIdentityIconSource` |
| vendorLogoImage | `VendorLogoImage` | |
| NomiSegmented | `NomiSegmented` | `NomiSegmentedOption` |
| NomiOverflowRow | `NomiOverflowRow` | `NomiOverflowRowGroup`, `NomiOverflowRowItem` |
| portal | `BodyPortal` | |
| AnchoredPopover | `AnchoredPopover` | |
| overlayLayers | `NOMI_OVERLAY_Z_INDEX`, `useFloatingOutsideDismiss` | |
| iconTiers | `ICON_TIER_CLASSES`, `ICON_TIERS` | |

## 使用纪律

- 工作区密集操作优先使用工作区按钮，表单操作使用设计系统按钮。
- 分段选择统一使用原生分段控件，提供可访问名称，选项通过 options 传入。
- 对话框统一走共用宿主，禁止使用浏览器原生确认框和输入框。
- 品牌字标、图标和加载标记复用身份组件。
- 新的共用视觉积木先加在设计系统，避免在功能页复制样式逻辑。
- 加删公开导出必须同一提交更新本清单与设计系统规格。
- 仅供模块内部使用或需要直接导入的实现不列入公开导出清单。
