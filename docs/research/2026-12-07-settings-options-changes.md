# 设置栏三套方案逐项改动表

本表供 Mac 和用户核对 #1836 普查 §2。编号沿用提交 `c179c027d` 的原表。行中的组件定位均在 [Lab 设置方案目录](../../src/devlab/designLab/settings/options/)；本轮共享的排版组合是该目录的 `Layout.tsx`。生产设置与 `src/design` 的源文件改动数均为 0。A 保留原栏顺序与按内容排宽，B 从相同内容切到统一行网格，C 沿用 B 的行网格，调整左栏和余额区。涉及全套窗口截图、量测数值与交互回执的结论，见[主交付报告](2026-12-07-settings-options.md)。

| §2 | 普查所见 | A「只修硬伤」的可见变化 / 查验入口 | B「统一行网格」 | C「自研排法」 |
|---:|---|---|---|---|
| 1 | 遥测用浏览器方框 | 通用 › 隐私与诊断的「基础使用数据」「Agent 对话内容」各用一个 `DesignSwitch`。关闭前者可看到后者关闭并禁用。定稿内容与四行说明见 `GeneralPrivacy.Privacy`。 | 两开关对齐控件右边线。 | 同 B，通用在「偏好设置」。 |
| 2 | 两处同名「查看完整清单」且说明重复 | 隐私与诊断给基础数据、诊断包各自独立的展开标签。导出用途留在行说明，包含的创作内容提醒仅在包内容展开处出现。 | 同 A，按钮与组内其它操作对齐。 | 同 B。 |
| 3 | 通用壳体间距有 2 / 10 / 14px | `SettingsOptions` 的导航、页头与滚动正文使用 4px 格点；通用的外观、语言分段统一为系统控件。 | 组间距同一滚动容器，页间共享。 | 分区以标题与间距标识，复用相同导航按钮。 |
| 4 | 旧设置原语的边距不统一 | `Layout.Group / Row / Next` 给 Lab 共用，行内使用 12px 水平、垂直内边距，普通行与可导航行同基线。 | 双列轨道统一标签列、右控件边线；导航箭头占尾部。 | 同 B，组外框收成上下分隔线。 |
| 5 | 通用页顶距与其它页不同 | 所有主页签与模型子页共用 `SettingsOptions` 的滚动正文（16px 内边距）。 | 页头、正文起点一致，换页内容仍可独立滚动。 | 同 B，包含分区后左栏切页。 |
| 6 | 四套单选分段 | `General` 的外观、语言、画布手势与热键；`AI.ModelBox` 的类型；`ModelsKit.Choose` 与 `Automation` 的宿主选择皆用 `NomiSegmented`。 | 同 A，同类控件落右栏。 | 同 B。 |
| 7 | 25+ 处就地原生按钮 | `Layout.Action / Next` 封装 `DesignButton`，图标按钮为 `IconActionButton`。方案目录内无就地 JSX `<button>` 或 `<input>`；文本框、搜索、复选、多选均经设计组件。复用部件内部边界见表后。 | 同 A，共用行壳。 | 同 B，账户操作仍可从尾部进入。 |
| 8 | 设置内两族按钮混用 | 设置按钮归 Design 家族；账户菜单用唯一 `WorkbenchMenu` 承载菜单行为、触发器用 `IconActionButton`。遥测删除用生产 `DecisionBar`。二者的内部按钮实现由生产原语持有。 | 同 A。 | 同 A，额度区复用 `Action`。 |
| 9 | 同栏常规操作有四种高度 | `Layout.Action` 用 xs 档 28px，长词允许折行增加高度。分段选项用 compact，导航整行与表单控件按所属组件规范；顶部关闭/返回、账户图标钮由壳统一档位。 | 常规操作共档，落同一右边线。 | 同 B，余额/充值的顺序不同。 |
| 10 | 图标大小、线宽自由取值 | Tabler 导航、返回、关闭、排序、显隐、刷新和菜单图标取 `ICON_TIERS.tool`。品牌资产按其独立规格渲染。可查 `SettingsOptions / AI / Models.Account`。 | 同 A。 | 同 A，左栏分区标签用文本。 |
| 11 | 返回/关闭线宽不同 | `SettingsOptions` 持有一套返回和关闭，二者使用同一 16px / stroke 2 规格。任意模型子页均从该宿主返回。 | 同 A。 | 同 A。 |
| 12 | 重检按钮旋转刷新图标 | 模型目录、关于检查更新的 loading 样本使用 `DesignButton loading`，原语内部渲染 `NomiLoadingMark`。Ollama / ComfyUI 的「重新检测」与 ComfyUI 模板「校验」均可点入同款忙态（`ModelsConnections.LocalPage`；三条实际断言在 `model-routes.json`）。 | 同 A。 | 同 A。 |
| 13 | 真实服务商在详情退化为通用图形 | `ModelsKit.Logo` 给目录、详情共用。ComfyUI、即梦走仓库供应商资产；Ollama、Codex 走助手品牌表；Antigravity 走 LobeHub 品牌 SVG。自动化用生产 `AssistantBrandLogo`，关于用仓库 Nomi 品牌图。 | 同 A，logo 位于标签列。 | 同 B，侧栏仅使用导航图标。 |
| 14 | 说明项加装饰方壳 | `Layout.Identity` 仅在传入真实品牌时留 leading；关于 › 反馈、模型 › 接入、自检均无装饰图标底。 | 普通属性行和导航入口共享文字起点。 | 同 B。 |
| 15 | 锁、机器人跨语义重用 | 自动化页签用 `IconShieldCheck`；授信行用文字 + 开关；授权页用文字动作。本机/外部助手用品牌标。 | 同 A。 | 同 A，补导航分区名称。 |
| 16 | 眼睛同时表示启停和显隐 | 模型连接内以布尔控件表示启用，单模型详情用 Switch；AI › 模型框用眼睛按钮显示/隐藏（四分类，可移回）。 | 同 A，启停和显隐分别在各自页面的右侧。 | 同 B，无跨页搬移。 |
| 17 | 手写混色、非 token 颜色 | 方案源中的错误、提示、选中与禁用使用语义类。查 `ModelsConnections.Apimart` 的校验操作与 `File` 的目录检查。 | 同 A。 | 同 A。 |
| 18 | 状态浅底上的低对比文字 | `Models.Account` 的 connected 标记用 success-soft / success-ink，`File` 的成功、失败消息各配同语义的 ink 前景，错误样本也可在关于查看。 | 同 A。 | 同 A。 |
| 19 | 网络/TikHub 自绘阴影模拟边框 | 模型 › 其它接入 › 代理、TikHub 的模式切换走 `ModelsKit.Choose`，字段用 `DesignTextInput`；壳阴影和栏线取成品 token。 | 同 A，输入与选择控件落统一行列。 | 同 B。 |
| 20 | 分散复写焦点样式 | 方案自写层没有 `outline-none`、局部 focus 颜色或 outline 样式；用键盘可到侧栏、导航、表单与模型下拉。英文 700×720 暗色下，Tab 到 AI 图片模型选择器实测 `:focus-visible` 为真、外圈 2px solid，图为 `ai-keyboard-focus.en.dark.700x720.png`。 | 同 A。 | 同 A。 |
| 21 | 手写偏移、宽高和任意行高 | 标签、状态、按钮、字段以系统字阶、格点和原语尺寸构成。固定壳 800×600、侧栏 188px 沿历史板；窄窗由视口约束壳体。见 `SettingsOptions/Layout`。 | 设置行用声明式列轨道。 | 余额与配额按内容换行。 |
| 22 | 表单页混用 Mantine Text xs/sm/md | Lab 文本为 `text-body / text-body-sm / text-caption`，`SectionTitle` 固定 caption，脚本/路径用等宽字体。表单的 size 只用于组件几何。 | 同 A，共用标题层级。 | 同 A。 |
| 23 | 三种页头、反馈页双返回 | 同一固定高度页头从导航栈取当前标题，返回按钮由栈深度决定。模型详情、用量、反馈子页仅渲染各自正文。 | 六个主页签/模型二级页共用同一页头盒。 | 同 B，导航分区与页头定位独立。 |
| 24 | 五种分组标题和重复组名 | `Layout.Group → SectionTitle`；AI「模型框里显示哪些、排在哪」只作为模型框入口行，分组不再重复。 | 组标题与内页阶梯一致。 | 同 B，组边界视觉变轻。 |
| 25 | MCP 多入口都进同一管理页 | `Automation` 首页列客户端状态，列表下统一「管理全部连接」。进入后用宿主选择器切换；没有假设源深链携带客户端 key。 | 状态行落统一右列；同一管理目的地。 | 同 B，入口在「连接与权限」。 |
| 26 | 700px 长词与三列、按钮组互相挤压 | 壳宽受视口限制、内容独立滚动；模型卡使用自适应指标列；提示音动作可换行；模型框长标签、文件路径可断行。最长模型搜索结果和错误场景有独立数据。 | 余额、额度、近七天三行，尾部动作右齐；默认模型允许触发器文本换行。 | 余额单独配充值，额度与近七天合成紧凑摘要，窄时依次折至下一行。 |
| 27 | 「高级」不知做什么，自检嵌套对话框 | AI › 素材上传明确为「自定义上传中转」，地址和 token 分开。模型自检进壳内独立页，Lab 设置根只声明一层 dialog。 | 同 A。 | 同 A。 |

## 范围与复核口径

- §2 的 27 条描述来自当时的普查提交。本表按 Lab 场景对照，生产代码保留本轮开始时的版本。例：本工作树的中转折叠文案已带「自定义上传中转」信息。
- `src/design/NomiSelect.tsx`、`src/design/searchInput.tsx` 等生产控件有各自的尺寸/焦点实现。上表 3、7、10、20、21 检查本轮新组合的来源；生产原语内既有实现不记为本轮修改。像素、真实焦点与窄窗结果须读对应的截图或测量记录。
- ComfyUI 专用绑定页在 `ModelsEditors.Workflow` 中复用生产 `buildWorkflowGraphView`、`roleChoicesForNode`、`toggleField` 等图投影与角色绑定函数。图/列表切换、缩放、适应、选节点与暴露字段以实验室共用的按钮、分段和表单渲染。生产图表面及其用户数据沿用原实现。
- §2 #25 的管理入口收口对三套一致。原报告未提供各客户端使用频次；管理页内仍可逐个选择客户端、接入/修复、撤销与测试。其它方案 C 独有的排序、折叠或菜单决定见主报告。

## 复用组件的实际消费文件

基线为当前工作树 HEAD `0fe8efca0`。下面是 `git grep` 在该提交全仓受版本控制的 TSX、JSX 文件中查到的**直接 JSX 使用**，每个组件、每个文件只计一次。含设计实验室、测试和生产调用，排除本轮新增未跟踪的文件。用 TypeScript AST 和实读核对匹配：菜单定义文件内的注释示例已剔除，actions.test.tsx 中交给 esbuild 真正渲染的 JSX 测试宿主计入。纯再导出、类型引用、别名调用均不纳入该计数。`ICON_TIERS` 是常量，按 TS/TSX 内直接读取（含 JSX spread）另计。每行给出生产实现位置，点开末尾索引可查每一个调用路径。

| 组件 / 常量 | HEAD 使用文件数 | 生产实现（共用组件改动） |
|---|---:|---|
| `DesignButton` | 32 | [src/design/actions.tsx](../../src/design/actions.tsx) · 0 处改动 |
| `IconActionButton` | 13 | [src/design/actions.tsx](../../src/design/actions.tsx) · 0 处改动 |
| `DesignSwitch` | 15 | [src/design/forms.tsx](../../src/design/forms.tsx) · 0 处改动 |
| `DesignCheckbox` | 5 | [src/design/forms.tsx](../../src/design/forms.tsx) · 0 处改动 |
| `DesignTextInput` | 11 | [src/design/forms.tsx](../../src/design/forms.tsx) · 0 处改动 |
| `DesignTextarea` | 4 | [src/design/forms.tsx](../../src/design/forms.tsx) · 0 处改动 |
| `NomiSegmented` | 17 | [src/design/NomiSegmented.tsx](../../src/design/NomiSegmented.tsx) · 0 处改动 |
| `NomiSelect` | 30 | [src/design/NomiSelect.tsx](../../src/design/NomiSelect.tsx) · 0 处改动 |
| `DesignEmptyState` | 13 | [src/design/emptyState.tsx](../../src/design/emptyState.tsx) · 0 处改动 |
| `DesignSearchInput` | 13 | [src/design/searchInput.tsx](../../src/design/searchInput.tsx) · 0 处改动 |
| `DecisionBar` | 21 | [src/design/decisionBar.tsx](../../src/design/decisionBar.tsx) · 0 处改动 |
| `WorkbenchMenu` | 19 | [src/design/menu.tsx](../../src/design/menu.tsx) · 0 处改动 |
| `NomiLoadingMark` | 26 | [src/design/identity.tsx](../../src/design/identity.tsx) · 0 处改动 |
| `DesignProgress` | 7 | [src/design/status.tsx](../../src/design/status.tsx) · 0 处改动 |
| `VendorLogoImage` | 7 | [src/design/vendorLogoImage.tsx](../../src/design/vendorLogoImage.tsx) · 0 处改动 |
| `ICON_TIERS` | 31 | [src/design/iconTiers.ts](../../src/design/iconTiers.ts) · 0 处改动 |
| `AssistantBrandLogo` | 3 | [src/workbench/settings/SettingsPrimitives.tsx](../../src/workbench/settings/SettingsPrimitives.tsx) · 0 处改动 |

<details>
<summary>查看全部 173 个不同的 HEAD 消费文件及其使用项</summary>

| 仓库路径 | 直接使用项 |
|---|---|
| [.design-sync/previews/DesignButton.tsx](../../.design-sync/previews/DesignButton.tsx) | DesignButton |
| [.design-sync/previews/DesignCheckbox.tsx](../../.design-sync/previews/DesignCheckbox.tsx) | DesignCheckbox |
| [.design-sync/previews/DesignEmptyState.tsx](../../.design-sync/previews/DesignEmptyState.tsx) | DesignButton, DesignEmptyState |
| [.design-sync/previews/DesignModal.tsx](../../.design-sync/previews/DesignModal.tsx) | DesignButton, DesignTextInput |
| [.design-sync/previews/DesignProgress.tsx](../../.design-sync/previews/DesignProgress.tsx) | DesignProgress |
| [.design-sync/previews/DesignSearchInput.tsx](../../.design-sync/previews/DesignSearchInput.tsx) | DesignSearchInput |
| [.design-sync/previews/DesignSwitch.tsx](../../.design-sync/previews/DesignSwitch.tsx) | DesignSwitch |
| [.design-sync/previews/DesignTextInput.tsx](../../.design-sync/previews/DesignTextInput.tsx) | DesignTextInput |
| [.design-sync/previews/DesignTextarea.tsx](../../.design-sync/previews/DesignTextarea.tsx) | DesignTextarea |
| [.design-sync/previews/IconActionButton.tsx](../../.design-sync/previews/IconActionButton.tsx) | IconActionButton |
| [.design-sync/previews/NomiLoadingMark.tsx](../../.design-sync/previews/NomiLoadingMark.tsx) | NomiLoadingMark |
| [.design-sync/previews/NomiSegmented.tsx](../../.design-sync/previews/NomiSegmented.tsx) | NomiSegmented |
| [.design-sync/previews/NomiSelect.tsx](../../.design-sync/previews/NomiSelect.tsx) | NomiSelect |
| [.design-sync/previews/TooltipTrigger.tsx](../../.design-sync/previews/TooltipTrigger.tsx) | DesignButton |
| [src/NomiRouterApp.tsx](../../src/NomiRouterApp.tsx) | NomiLoadingMark |
| [src/design/NomiIdentityIcon.tsx](../../src/design/NomiIdentityIcon.tsx) | VendorLogoImage |
| [src/design/NomiOverflowRow.tsx](../../src/design/NomiOverflowRow.tsx) | WorkbenchMenu |
| [src/design/NomiSelect.iconOnly.test.tsx](../../src/design/NomiSelect.iconOnly.test.tsx) | NomiSelect |
| [src/design/actions.test.tsx](../../src/design/actions.test.tsx) | DesignButton |
| [src/design/actions.tsx](../../src/design/actions.tsx) | NomiLoadingMark |
| [src/design/confirmDialog.tsx](../../src/design/confirmDialog.tsx) | DecisionBar |
| [src/design/iconTiers.test.ts](../../src/design/iconTiers.test.ts) | ICON_TIERS |
| [src/devlab/designLab/noAccentOutline/noAccentOutlineLabKit.tsx](../../src/devlab/designLab/noAccentOutline/noAccentOutlineLabKit.tsx) | DesignButton |
| [src/devlab/designLab/primitivesActions/states/02-mantine.tsx](../../src/devlab/designLab/primitivesActions/states/02-mantine.tsx) | DesignButton, IconActionButton |
| [src/devlab/designLab/primitivesForms/states/01-inputs.tsx](../../src/devlab/designLab/primitivesForms/states/01-inputs.tsx) | DesignSwitch, DesignCheckbox, DesignTextInput, DesignTextarea, DesignSearchInput |
| [src/devlab/designLab/primitivesForms/states/02-selection.tsx](../../src/devlab/designLab/primitivesForms/states/02-selection.tsx) | NomiSegmented, NomiSelect |
| [src/devlab/designLab/primitivesMenu/states/01-menu.tsx](../../src/devlab/designLab/primitivesMenu/states/01-menu.tsx) | WorkbenchMenu |
| [src/devlab/designLab/primitivesSurfaces/states/01-status.tsx](../../src/devlab/designLab/primitivesSurfaces/states/01-status.tsx) | DesignEmptyState, DesignProgress |
| [src/devlab/designLab/primitivesSurfaces/states/03-structure.tsx](../../src/devlab/designLab/primitivesSurfaces/states/03-structure.tsx) | NomiLoadingMark |
| [src/devlab/designLab/vendorOrder/vendorOrderLabKit.tsx](../../src/devlab/designLab/vendorOrder/vendorOrderLabKit.tsx) | NomiSelect |
| [src/devlab/designLab/videoNodeNext/VideoEditStage.tsx](../../src/devlab/designLab/videoNodeNext/VideoEditStage.tsx) | NomiSegmented, NomiLoadingMark |
| [src/ui/app-shell/UpdateDialog.tsx](../../src/ui/app-shell/UpdateDialog.tsx) | DecisionBar, DesignProgress, ICON_TIERS |
| [src/ui/app-shell/UpdatedCard.tsx](../../src/ui/app-shell/UpdatedCard.tsx) | ICON_TIERS |
| [src/ui/app-shell/shell/ShellAgentHost.tsx](../../src/ui/app-shell/shell/ShellAgentHost.tsx) | ICON_TIERS |
| [src/ui/app-shell/shell/ShellTopBar.tsx](../../src/ui/app-shell/shell/ShellTopBar.tsx) | WorkbenchMenu, ICON_TIERS |
| [src/ui/browser/popover/BrowserAssetPopoverView.tsx](../../src/ui/browser/popover/BrowserAssetPopoverView.tsx) | DesignButton, DesignEmptyState, DesignSearchInput |
| [src/ui/browser/prompt/BrowserPromptExtractionSettingsModal.tsx](../../src/ui/browser/prompt/BrowserPromptExtractionSettingsModal.tsx) | DecisionBar |
| [src/ui/community/FeedbackReportCard.tsx](../../src/ui/community/FeedbackReportCard.tsx) | DesignButton, DesignCheckbox, DesignTextInput |
| [src/ui/community/FeedbackShareContent.tsx](../../src/ui/community/FeedbackShareContent.tsx) | DesignButton |
| [src/ui/community/FeedbackShareHost.tsx](../../src/ui/community/FeedbackShareHost.tsx) | DecisionBar |
| [src/ui/onboarding/AdapterTaskWorkspace.tsx](../../src/ui/onboarding/AdapterTaskWorkspace.tsx) | IconActionButton, NomiLoadingMark |
| [src/ui/onboarding/AdapterVerificationScreen.tsx](../../src/ui/onboarding/AdapterVerificationScreen.tsx) | DesignButton, NomiLoadingMark, DesignProgress |
| [src/ui/onboarding/AddComfyuiInstanceButton.tsx](../../src/ui/onboarding/AddComfyuiInstanceButton.tsx) | DecisionBar |
| [src/ui/onboarding/AntigravityConnectionCard.tsx](../../src/ui/onboarding/AntigravityConnectionCard.tsx) | DesignButton |
| [src/ui/onboarding/CapabilityModeEditor.tsx](../../src/ui/onboarding/CapabilityModeEditor.tsx) | DesignButton, IconActionButton, DesignSwitch, DesignTextInput, DesignTextarea, NomiSelect |
| [src/ui/onboarding/CapabilityModeEditorParts.tsx](../../src/ui/onboarding/CapabilityModeEditorParts.tsx) | IconActionButton |
| [src/ui/onboarding/ComfyuiLocalCard.tsx](../../src/ui/onboarding/ComfyuiLocalCard.tsx) | DecisionBar |
| [src/ui/onboarding/ComfyuiWorkflowImportPanel.tsx](../../src/ui/onboarding/ComfyuiWorkflowImportPanel.tsx) | NomiSelect |
| [src/ui/onboarding/ConnectAssistantCard.tsx](../../src/ui/onboarding/ConnectAssistantCard.tsx) | DesignSwitch, AssistantBrandLogo |
| [src/ui/onboarding/CustomCallEditor.tsx](../../src/ui/onboarding/CustomCallEditor.tsx) | DesignButton, IconActionButton, DesignTextInput, DesignTextarea, NomiSelect, DecisionBar |
| [src/ui/onboarding/CustomCallScopeSelector.tsx](../../src/ui/onboarding/CustomCallScopeSelector.tsx) | NomiSelect |
| [src/ui/onboarding/CustomVendorManage.tsx](../../src/ui/onboarding/CustomVendorManage.tsx) | DecisionBar |
| [src/ui/onboarding/DirectScriptDraftForm.tsx](../../src/ui/onboarding/DirectScriptDraftForm.tsx) | DesignButton, DesignSwitch, DesignTextInput, NomiSelect |
| [src/ui/onboarding/IntegrationSelfCheckPanel.tsx](../../src/ui/onboarding/IntegrationSelfCheckPanel.tsx) | DesignButton |
| [src/ui/onboarding/KnownVendorKeyConnectPage.tsx](../../src/ui/onboarding/KnownVendorKeyConnectPage.tsx) | DesignButton, VendorLogoImage |
| [src/ui/onboarding/ModelAccountCard.tsx](../../src/ui/onboarding/ModelAccountCard.tsx) | WorkbenchMenu, VendorLogoImage |
| [src/ui/onboarding/ModelAdapterStatusSection.tsx](../../src/ui/onboarding/ModelAdapterStatusSection.tsx) | DesignButton, NomiLoadingMark |
| [src/ui/onboarding/ModelCapabilityEditor.tsx](../../src/ui/onboarding/ModelCapabilityEditor.tsx) | DesignButton |
| [src/ui/onboarding/ModelCatalogNotices.tsx](../../src/ui/onboarding/ModelCatalogNotices.tsx) | DesignButton |
| [src/ui/onboarding/ModelEnableEditor.tsx](../../src/ui/onboarding/ModelEnableEditor.tsx) | NomiSelect |
| [src/ui/onboarding/ModelPickerScreen.tsx](../../src/ui/onboarding/ModelPickerScreen.tsx) | DesignButton, IconActionButton, DesignCheckbox, DesignTextInput, NomiSelect, DesignSearchInput, DecisionBar |
| [src/ui/onboarding/ModelSettingsDetailDialog.tsx](../../src/ui/onboarding/ModelSettingsDetailDialog.tsx) | IconActionButton |
| [src/ui/onboarding/ModelSettingsHome.tsx](../../src/ui/onboarding/ModelSettingsHome.tsx) | DesignButton, DesignSearchInput, NomiLoadingMark, VendorLogoImage |
| [src/ui/onboarding/ModelSettingsPageSurface.tsx](../../src/ui/onboarding/ModelSettingsPageSurface.tsx) | IconActionButton |
| [src/ui/onboarding/ModelSettingsWorkspacePages.tsx](../../src/ui/onboarding/ModelSettingsWorkspacePages.tsx) | DesignButton, IconActionButton, DesignSwitch, NomiSegmented, NomiSelect, DesignSearchInput, VendorLogoImage, ICON_TIERS, AssistantBrandLogo |
| [src/ui/onboarding/OnboardingWizard.tsx](../../src/ui/onboarding/OnboardingWizard.tsx) | DesignButton, DesignSwitch, DesignTextInput |
| [src/ui/onboarding/OnboardingWizardAdvancedFields.tsx](../../src/ui/onboarding/OnboardingWizardAdvancedFields.tsx) | DesignButton, DesignTextInput |
| [src/ui/onboarding/OnboardingWizardResult.tsx](../../src/ui/onboarding/OnboardingWizardResult.tsx) | DesignButton |
| [src/ui/onboarding/ProviderProxyField.tsx](../../src/ui/onboarding/ProviderProxyField.tsx) | DesignTextInput |
| [src/ui/onboarding/VendorBaseUrlField.tsx](../../src/ui/onboarding/VendorBaseUrlField.tsx) | DecisionBar |
| [src/ui/onboarding/VendorOnboardCard.tsx](../../src/ui/onboarding/VendorOnboardCard.tsx) | DecisionBar, VendorLogoImage |
| [src/ui/onboarding/useAntigravityModelWorkspace.tsx](../../src/ui/onboarding/useAntigravityModelWorkspace.tsx) | DesignButton, NomiSelect |
| [src/ui/onboarding/workflowPage/WorkflowCanvasPreview.tsx](../../src/ui/onboarding/workflowPage/WorkflowCanvasPreview.tsx) | NomiSelect |
| [src/ui/onboarding/workflowPage/WorkflowSidebar.tsx](../../src/ui/onboarding/workflowPage/WorkflowSidebar.tsx) | DecisionBar |
| [src/workbench/NomiStudioApp.tsx](../../src/workbench/NomiStudioApp.tsx) | NomiLoadingMark |
| [src/workbench/WorkbenchShell.tsx](../../src/workbench/WorkbenchShell.tsx) | NomiLoadingMark |
| [src/workbench/ai/v4/AgentPanelV4Composer.tsx](../../src/workbench/ai/v4/AgentPanelV4Composer.tsx) | NomiSelect |
| [src/workbench/ai/v4/AgentPanelV4Consent.tsx](../../src/workbench/ai/v4/AgentPanelV4Consent.tsx) | DecisionBar |
| [src/workbench/ai/v4/AgentPanelV4Empty.tsx](../../src/workbench/ai/v4/AgentPanelV4Empty.tsx) | DesignEmptyState |
| [src/workbench/ai/v4/AgentPanelV4Panel.tsx](../../src/workbench/ai/v4/AgentPanelV4Panel.tsx) | WorkbenchMenu |
| [src/workbench/assets/AssetLibraryPanel.tsx](../../src/workbench/assets/AssetLibraryPanel.tsx) | DesignEmptyState, NomiLoadingMark |
| [src/workbench/assets/AssetLibraryToolbar.tsx](../../src/workbench/assets/AssetLibraryToolbar.tsx) | DesignSearchInput |
| [src/workbench/assets/AssetPicker.tsx](../../src/workbench/assets/AssetPicker.tsx) | NomiLoadingMark |
| [src/workbench/assets/AssetReference.tsx](../../src/workbench/assets/AssetReference.tsx) | ICON_TIERS |
| [src/workbench/assets/AssetReferenceButton.tsx](../../src/workbench/assets/AssetReferenceButton.tsx) | ICON_TIERS |
| [src/workbench/assets/AssetTile.tsx](../../src/workbench/assets/AssetTile.tsx) | ICON_TIERS |
| [src/workbench/assets/FindReferencePanel.tsx](../../src/workbench/assets/FindReferencePanel.tsx) | DesignSearchInput |
| [src/workbench/creation/CreationDocumentSwitcher.tsx](../../src/workbench/creation/CreationDocumentSwitcher.tsx) | WorkbenchMenu |
| [src/workbench/creation/aiRewrite/AiRewriteBar.tsx](../../src/workbench/creation/aiRewrite/AiRewriteBar.tsx) | NomiLoadingMark |
| [src/workbench/creation/storyboard/StoryboardFilmAspect.tsx](../../src/workbench/creation/storyboard/StoryboardFilmAspect.tsx) | NomiSelect |
| [src/workbench/creation/storyboard/StoryboardWorkspace.tsx](../../src/workbench/creation/storyboard/StoryboardWorkspace.tsx) | DesignEmptyState |
| [src/workbench/creation/storyboard/anchorZone/StoryboardAnchorRow.tsx](../../src/workbench/creation/storyboard/anchorZone/StoryboardAnchorRow.tsx) | WorkbenchMenu |
| [src/workbench/creation/storyboard/shotRow/StoryboardShotRow.tsx](../../src/workbench/creation/storyboard/shotRow/StoryboardShotRow.tsx) | DesignSwitch |
| [src/workbench/generation/list/GenerationListDetail.tsx](../../src/workbench/generation/list/GenerationListDetail.tsx) | ICON_TIERS |
| [src/workbench/generation/list/GenerationListParts.tsx](../../src/workbench/generation/list/GenerationListParts.tsx) | DesignEmptyState, WorkbenchMenu, NomiLoadingMark, ICON_TIERS |
| [src/workbench/generation/list/GenerationListSectionHeader.tsx](../../src/workbench/generation/list/GenerationListSectionHeader.tsx) | WorkbenchMenu |
| [src/workbench/generationCanvas/components/BatchPlanOverlay.tsx](../../src/workbench/generationCanvas/components/BatchPlanOverlay.tsx) | DecisionBar |
| [src/workbench/generationCanvas/components/NodeContextMenu.tsx](../../src/workbench/generationCanvas/components/NodeContextMenu.tsx) | WorkbenchMenu |
| [src/workbench/generationCanvas/components/SelectionPromptSaveController.tsx](../../src/workbench/generationCanvas/components/SelectionPromptSaveController.tsx) | DecisionBar |
| [src/workbench/generationCanvas/nodes/ClipNode.tsx](../../src/workbench/generationCanvas/nodes/ClipNode.tsx) | NomiSegmented |
| [src/workbench/generationCanvas/nodes/ComposerSendButton.tsx](../../src/workbench/generationCanvas/nodes/ComposerSendButton.tsx) | ICON_TIERS |
| [src/workbench/generationCanvas/nodes/InlineParameterBar.tsx](../../src/workbench/generationCanvas/nodes/InlineParameterBar.tsx) | NomiSelect, ICON_TIERS |
| [src/workbench/generationCanvas/nodes/InlineParameterBarParts.tsx](../../src/workbench/generationCanvas/nodes/InlineParameterBarParts.tsx) | NomiSelect |
| [src/workbench/generationCanvas/nodes/LayerSplitComposerNote.tsx](../../src/workbench/generationCanvas/nodes/LayerSplitComposerNote.tsx) | ICON_TIERS |
| [src/workbench/generationCanvas/nodes/NodeDetailActionsMenu.tsx](../../src/workbench/generationCanvas/nodes/NodeDetailActionsMenu.tsx) | WorkbenchMenu |
| [src/workbench/generationCanvas/nodes/NodeFloatingToolbar.tsx](../../src/workbench/generationCanvas/nodes/NodeFloatingToolbar.tsx) | ICON_TIERS |
| [src/workbench/generationCanvas/nodes/NodeGenerationComposer.tsx](../../src/workbench/generationCanvas/nodes/NodeGenerationComposer.tsx) | NomiLoadingMark |
| [src/workbench/generationCanvas/nodes/NodeLayerSplitStatus.tsx](../../src/workbench/generationCanvas/nodes/NodeLayerSplitStatus.tsx) | ICON_TIERS |
| [src/workbench/generationCanvas/nodes/NodeStageSurface.tsx](../../src/workbench/generationCanvas/nodes/NodeStageSurface.tsx) | ICON_TIERS |
| [src/workbench/generationCanvas/nodes/NodeVideoControls.tsx](../../src/workbench/generationCanvas/nodes/NodeVideoControls.tsx) | NomiLoadingMark |
| [src/workbench/generationCanvas/nodes/TextNodeComposer.tsx](../../src/workbench/generationCanvas/nodes/TextNodeComposer.tsx) | WorkbenchMenu |
| [src/workbench/generationCanvas/nodes/ToolbarActionMenu.tsx](../../src/workbench/generationCanvas/nodes/ToolbarActionMenu.tsx) | WorkbenchMenu |
| [src/workbench/generationCanvas/nodes/composerBarSummary.tsx](../../src/workbench/generationCanvas/nodes/composerBarSummary.tsx) | ICON_TIERS |
| [src/workbench/generationCanvas/nodes/controls/AdvancedSettings.tsx](../../src/workbench/generationCanvas/nodes/controls/AdvancedSettings.tsx) | DesignSwitch, NomiSegmented |
| [src/workbench/generationCanvas/nodes/controls/ParameterControlBody.tsx](../../src/workbench/generationCanvas/nodes/controls/ParameterControlBody.tsx) | DesignSwitch, NomiSegmented, DesignSearchInput |
| [src/workbench/generationCanvas/nodes/controls/QuantitySelect.tsx](../../src/workbench/generationCanvas/nodes/controls/QuantitySelect.tsx) | NomiSelect |
| [src/workbench/generationCanvas/nodes/director/panels/dialogs/SettingsDialog.tsx](../../src/workbench/generationCanvas/nodes/director/panels/dialogs/SettingsDialog.tsx) | NomiSegmented |
| [src/workbench/generationCanvas/nodes/director/panels/inspector/ActionClipInspector.tsx](../../src/workbench/generationCanvas/nodes/director/panels/inspector/ActionClipInspector.tsx) | NomiSelect |
| [src/workbench/generationCanvas/nodes/director/panels/inspector/CharacterInspector.tsx](../../src/workbench/generationCanvas/nodes/director/panels/inspector/CharacterInspector.tsx) | NomiSegmented |
| [src/workbench/generationCanvas/nodes/director/panels/inspector/CloseupClipInspector.tsx](../../src/workbench/generationCanvas/nodes/director/panels/inspector/CloseupClipInspector.tsx) | NomiSelect |
| [src/workbench/generationCanvas/nodes/director/panels/inspector/LookAtClipInspector.tsx](../../src/workbench/generationCanvas/nodes/director/panels/inspector/LookAtClipInspector.tsx) | NomiSegmented, NomiSelect |
| [src/workbench/generationCanvas/nodes/director/panels/inspector/SkeletonTab.tsx](../../src/workbench/generationCanvas/nodes/director/panels/inspector/SkeletonTab.tsx) | NomiSegmented |
| [src/workbench/generationCanvas/nodes/director/panels/inspector/WaypointAimField.tsx](../../src/workbench/generationCanvas/nodes/director/panels/inspector/WaypointAimField.tsx) | NomiSelect |
| [src/workbench/generationCanvas/nodes/director/panels/topbar/ViewMenu.tsx](../../src/workbench/generationCanvas/nodes/director/panels/topbar/ViewMenu.tsx) | NomiSegmented |
| [src/workbench/generationCanvas/nodes/director/panels/viewport/PipViewport.tsx](../../src/workbench/generationCanvas/nodes/director/panels/viewport/PipViewport.tsx) | NomiSelect |
| [src/workbench/generationCanvas/nodes/director/panels/viewport/ViewportToolbar.tsx](../../src/workbench/generationCanvas/nodes/director/panels/viewport/ViewportToolbar.tsx) | NomiSegmented |
| [src/workbench/generationCanvas/nodes/director/timeline/DirectorTimeline.tsx](../../src/workbench/generationCanvas/nodes/director/timeline/DirectorTimeline.tsx) | WorkbenchMenu |
| [src/workbench/generationCanvas/nodes/director/timeline/TimelineHeader.tsx](../../src/workbench/generationCanvas/nodes/director/timeline/TimelineHeader.tsx) | NomiSelect |
| [src/workbench/generationCanvas/nodes/render/AudioStripNode.tsx](../../src/workbench/generationCanvas/nodes/render/AudioStripNode.tsx) | ICON_TIERS |
| [src/workbench/generationCanvas/nodes/render/ImageCropGridActionBar.tsx](../../src/workbench/generationCanvas/nodes/render/ImageCropGridActionBar.tsx) | DecisionBar |
| [src/workbench/generationCanvas/nodes/render/TextDocumentNode.tsx](../../src/workbench/generationCanvas/nodes/render/TextDocumentNode.tsx) | NomiLoadingMark |
| [src/workbench/generationCanvas/nodes/sampleRow/NodeSampleRow.tsx](../../src/workbench/generationCanvas/nodes/sampleRow/NodeSampleRow.tsx) | ICON_TIERS |
| [src/workbench/generationCanvas/nodes/shotTable/DeconstructModelPicker.tsx](../../src/workbench/generationCanvas/nodes/shotTable/DeconstructModelPicker.tsx) | NomiSelect |
| [src/workbench/generationCanvas/nodes/shotTable/ShotTableNode.tsx](../../src/workbench/generationCanvas/nodes/shotTable/ShotTableNode.tsx) | WorkbenchMenu |
| [src/workbench/generationCanvas/nodes/whiteboard/WhiteboardEditingToolbar.tsx](../../src/workbench/generationCanvas/nodes/whiteboard/WhiteboardEditingToolbar.tsx) | NomiLoadingMark |
| [src/workbench/generationCanvas/quickActions/ImageQuickActionsToolbar.tsx](../../src/workbench/generationCanvas/quickActions/ImageQuickActionsToolbar.tsx) | NomiLoadingMark |
| [src/workbench/generationCanvas/quickActions/ImageStageActionRow.tsx](../../src/workbench/generationCanvas/quickActions/ImageStageActionRow.tsx) | NomiLoadingMark |
| [src/workbench/generationCanvas/quickActions/NodeDeriveMenu.tsx](../../src/workbench/generationCanvas/quickActions/NodeDeriveMenu.tsx) | WorkbenchMenu |
| [src/workbench/generationCanvas/spend/AnchorCheckpointCard.tsx](../../src/workbench/generationCanvas/spend/AnchorCheckpointCard.tsx) | NomiLoadingMark |
| [src/workbench/generationCanvas/spend/SendCostAmount.tsx](../../src/workbench/generationCanvas/spend/SendCostAmount.tsx) | ICON_TIERS |
| [src/workbench/generationCanvas/spend/SendCostUnitMenuButton.tsx](../../src/workbench/generationCanvas/spend/SendCostUnitMenuButton.tsx) | WorkbenchMenu |
| [src/workbench/generationCanvas/spend/SpendConfirmDialog.tsx](../../src/workbench/generationCanvas/spend/SpendConfirmDialog.tsx) | DecisionBar |
| [src/workbench/library/LibraryCategoryNav.tsx](../../src/workbench/library/LibraryCategoryNav.tsx) | WorkbenchMenu |
| [src/workbench/library/LibraryDiscoveryToolbar.tsx](../../src/workbench/library/LibraryDiscoveryToolbar.tsx) | DesignSearchInput |
| [src/workbench/library/ProjectLibraryPage.tsx](../../src/workbench/library/ProjectLibraryPage.tsx) | DesignEmptyState |
| [src/workbench/library/WorkflowLibraryContent.tsx](../../src/workbench/library/WorkflowLibraryContent.tsx) | DesignEmptyState, DesignSearchInput, DecisionBar |
| [src/workbench/onboarding/OnboardingChecklist.tsx](../../src/workbench/onboarding/OnboardingChecklist.tsx) | DesignProgress |
| [src/workbench/preview/PreviewSourcePanel.tsx](../../src/workbench/preview/PreviewSourcePanel.tsx) | DesignEmptyState |
| [src/workbench/preview/inspector/PreviewInspector.tsx](../../src/workbench/preview/inspector/PreviewInspector.tsx) | DesignSwitch, NomiSegmented, NomiSelect |
| [src/workbench/preview/inspector/TextClipFields.tsx](../../src/workbench/preview/inspector/TextClipFields.tsx) | NomiSelect |
| [src/workbench/production/ProductionRunTaskCard.tsx](../../src/workbench/production/ProductionRunTaskCard.tsx) | NomiLoadingMark |
| [src/workbench/promptLibrary/PromptLibraryPanel.tsx](../../src/workbench/promptLibrary/PromptLibraryPanel.tsx) | NomiSegmented, DesignEmptyState, DesignSearchInput, NomiLoadingMark |
| [src/workbench/promptLibrary/UserPromptComposer.tsx](../../src/workbench/promptLibrary/UserPromptComposer.tsx) | DecisionBar |
| [src/workbench/settings/AboutSection.tsx](../../src/workbench/settings/AboutSection.tsx) | NomiLoadingMark, ICON_TIERS |
| [src/workbench/settings/AgentTraceSection.tsx](../../src/workbench/settings/AgentTraceSection.tsx) | DesignButton |
| [src/workbench/settings/AiModelsSection.tsx](../../src/workbench/settings/AiModelsSection.tsx) | DesignSwitch, ICON_TIERS |
| [src/workbench/settings/AttentionSoundSection.tsx](../../src/workbench/settings/AttentionSoundSection.tsx) | DesignButton, DesignSwitch, DesignCheckbox |
| [src/workbench/settings/AutomationPermissionsSection.tsx](../../src/workbench/settings/AutomationPermissionsSection.tsx) | DesignSwitch, AssistantBrandLogo |
| [src/workbench/settings/DefaultGenerationModelsSection.tsx](../../src/workbench/settings/DefaultGenerationModelsSection.tsx) | NomiSelect, ICON_TIERS |
| [src/workbench/settings/DiagnosticsBundleSection.tsx](../../src/workbench/settings/DiagnosticsBundleSection.tsx) | DesignButton |
| [src/workbench/settings/ModelBoxOrderSection.tsx](../../src/workbench/settings/ModelBoxOrderSection.tsx) | IconActionButton, NomiSegmented, ICON_TIERS |
| [src/workbench/settings/ProjectLocationSection.tsx](../../src/workbench/settings/ProjectLocationSection.tsx) | DesignButton, ICON_TIERS |
| [src/workbench/settings/ScreenshotHotkeySection.tsx](../../src/workbench/settings/ScreenshotHotkeySection.tsx) | DesignSwitch |
| [src/workbench/settings/SettingsDialog.tsx](../../src/workbench/settings/SettingsDialog.tsx) | ICON_TIERS |
| [src/workbench/settings/SettingsPrimitives.tsx](../../src/workbench/settings/SettingsPrimitives.tsx) | IconActionButton, VendorLogoImage, ICON_TIERS |
| [src/workbench/settings/TelemetrySection.tsx](../../src/workbench/settings/TelemetrySection.tsx) | DesignButton, DecisionBar |
| [src/workbench/settings/TikhubConnectorCard.tsx](../../src/workbench/settings/TikhubConnectorCard.tsx) | DecisionBar |
| [src/workbench/settings/VendorPreferenceOrderSection.tsx](../../src/workbench/settings/VendorPreferenceOrderSection.tsx) | IconActionButton, ICON_TIERS |
| [src/workbench/skillLibrary/SkillLibraryPanel.tsx](../../src/workbench/skillLibrary/SkillLibraryPanel.tsx) | DesignEmptyState, DesignSearchInput |
| [src/workbench/taskCenter/TaskCenterPanel.tsx](../../src/workbench/taskCenter/TaskCenterPanel.tsx) | NomiSegmented, DesignEmptyState, NomiLoadingMark, DesignProgress, ICON_TIERS |
| [src/workbench/taskCenter/TaskCenterRow.tsx](../../src/workbench/taskCenter/TaskCenterRow.tsx) | DesignProgress, ICON_TIERS |
| [src/workbench/timeline/TimelineContextMenu.tsx](../../src/workbench/timeline/TimelineContextMenu.tsx) | WorkbenchMenu |
| [tests/ux/fixtures/composer-lifecycle-harness.tsx](../../tests/ux/fixtures/composer-lifecycle-harness.tsx) | NomiSelect |

</details>

可复算，例如 `git grep -l -E '<DesignSwitch([[:space:]/>]|$)' HEAD -- '*.tsx' '*.jsx'`。另用 `git diff --name-only HEAD -- src/design src/workbench/settings src/ui/onboarding electron` 检查本轮对这些生产目录的改动。
