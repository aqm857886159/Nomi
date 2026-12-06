# 设置栏方案的功能逐行对账

普查真源为 PR #1836 提交 `c179c027d` 的 `docs/research/2026-12-07-settings-bar-census.md` §1。表按源表顺序保留 69 条控件原名及定位。行号用于回查；同一行列出的子控件分别保留其入口或操作槽。

✅ 表示三套方案都给该行安排了可找到的控件或情境槽。A/B/C 同位置写在同一列。切页、展开、勾选、搜索等只影响样张。模型页的 `Intent` 用来展示桌面动作的承接位置，真实模型调用、充值、Key 写入、诊断上报、磁盘及宿主安装均沿用产品实现。原应用事件和持久化未改；表中的生产结论来自源文件差异核对，本轮截图只验呈现与预览导航。

| 序号 | 普查控件（原文） | A / B / C 的页签、组与入口 | 情境、动作与生产深链 |
| ---: | --- | --- | --- |
| 1 | 左侧 6 页签导航按钮（`general`/`models`/`ai`/`automation`/`file`/`about`，`SettingsDialog.tsx:266-278`） | ✅ 外壳 › 左侧导航。A/B 六项原序；C 的三段与顺序见表后。 | 六个 tab key 均保留，生产空 tab 仍取 file；实验室启动选择与此独立。 生产保持。 |
| 2 | 右上角弹窗关闭按钮 `DesignModal` close（`SettingsDialog.tsx:246`）与全局 `Esc` 监听 | ✅ 外壳 › 页头右侧关闭、子页返回。Esc 在子页逐层返回。 | 生产模型回退事件 nomi-model-settings-back 保留。 生产保持。 |
| 3 | 外观三段切换 `UnstyledButton`（浅色/深色/跟随系统，`SettingsDialog.tsx:337-354`） | ✅ 通用 › 外观与语言 › 外观。 | 三段切换只修改 Lab 的主题。 生产保持。 |
| 4 | 语言二段切换 `<button>`（中文/English，`SettingsDialog.tsx:368-383`） | ✅ 通用 › 外观与语言 › 界面语言。 | 切换当前样张中英文。 生产保持。 |
| 5 | 画布手势方案单选分段 `<button role="radio">`（滚轮缩放 / 双指平移，`CanvasGestureSection.tsx:42-59`） | ✅ 通用 › 交互与提醒 › 画布手势。 | 双方案分段只改所选样本。 生产保持。 |
| 6 | 截图快捷键开关 `DesignSwitch`（`ScreenshotHotkeySection.tsx:66-71`） | ✅ 通用 › 交互与提醒 › 截图快捷键开关。 | 其原入口 nomi-open-settings {tab: general} 保留。 生产保持。 |
| 7 | 截图快捷键 4 档胶囊 `<button>`（`Alt+Shift+Q/S/A`, `Cmd/Ctrl+Alt+Q`，`ScreenshotHotkeySection.tsx:80-95`） | ✅ 通用 › 交互与提醒 › 截图快捷键，开启后展开四档。 | 只展示选择和键位，系统热键仍归原宿主。 生产保持。 |
| 8 | 截图权限跳转按钮 `<button>`（`ScreenshotHotkeySection.tsx:120-126`） | ✅ 通用 › 交互与提醒 › 屏幕录制权限，错误样本＋热键开启。 | 显示原系统授权面板的落点。 生产保持。 |
| 9 | 提示音预览/停止 `DesignButton xs`（`AttentionSoundSection.tsx:61-64`） | ✅ 通用 › 交互与提醒 › 提醒音名称行，试听／停止。 | 切换试听的界面状态。 生产保持。 |
| 10 | 提示音更换 `DesignButton xs`（`AttentionSoundSection.tsx:65-67`） | ✅ 通用 › 交互与提醒 › 提醒音名称行，更换。 | 切到示例音频；生产归系统文件选择器。 生产保持。 |
| 11 | 提示音恢复默认 `DesignButton xs`（`AttentionSoundSection.tsx:68`） | ✅ 通用 › 交互与提醒 › 自定义音频行，恢复默认。 | 长文字样本或点更换后出现。 生产保持。 |
| 12 | 提示音总开关 `DesignSwitch`（`AttentionSoundSection.tsx:69-70`） | ✅ 通用 › 交互与提醒 › 提醒与声音，右侧总开关。 | 样张随开关禁用／启用三个事件勾选。 生产保持。 |
| 13 | 提示音事件 3 个 `DesignCheckbox`（待决定/完成/慢任务，`AttentionSoundSection.tsx:76-78`） | ✅ 通用 › 交互与提醒 › 音频动作下方事件多选组。 | 三个事件分别可勾选，服从总开关。 生产保持。 |
| 14 | 匿名使用数据开关原生 `<input type="checkbox">`（`TelemetrySection.tsx:69-76`） | ✅ 通用 › 隐私与诊断 › 基础使用数据；下一行预留 Agent 对话内容。 | 展示 O-loop 依赖态；同意版本、上报与地区规则均归原宿主。 生产保持。 |
| 15 | 遥测隐私范围确认按钮 `DesignButton xs`（`TelemetrySection.tsx:82-84`） | ✅ 通用 › 隐私与诊断 › 采集范围更新。 | 错误样本呈现旧授权提示，仅基础开关开启且未在样张确认时出现。 生产保持。 |
| 16 | 遥测详情折叠 `<details>`（`TelemetrySection.tsx:88-91`） | ✅ 通用 › 隐私与诊断 › 基础数据完整清单。 | 原详情可展开，另有四条固定披露。 生产保持。 |
| 17 | 查看遥测待发/已发摘要 `DesignButton xs`（`TelemetrySection.tsx:93-95`） | ✅ 通用 › 隐私与诊断 › 待发／已发摘要行。 | 展开样本事件；默认计数为 3／128。 生产保持。 |
| 18 | 删除全部遥测数据 + 内联 `DecisionBar`（`TelemetrySection.tsx:96-112`） | ✅ 通用 › 隐私与诊断 › 删除全部 › 内联决定栏。 | 可取消；确认清空样本计数。 生产保持。 |
| 19 | 导出诊断包 `DesignButton xs` + `<details>` 说明（`DiagnosticsBundleSection.tsx:45-60`） | ✅ 通用 › 隐私与诊断 › 导出诊断包、诊断包内容。 | 导出显示样本文件名，说明展开一次。 生产保持。 |
| 20 | 打开本次项目对话记录目录 `DesignButton xs`（`AgentTraceSection.tsx:17-19`） | ✅ 通用 › 隐私与诊断 › 项目对话记录。 | 用有活跃项目的样本显示目录落点。 生产保持。 |
| 21 | `SettingsPageHeader` 返回按钮（仅在子页可见；首页无动作）+ 副标题统计 | ✅ 模型 › 56px 页头内展示账户状态、旧连接数与图片／视频／音频／文字可用数；各模型子页 › 同一页头返回。 | 子页返回只弹出 Lab 当前导航栈。 生产保持。 |
| 22 | 未连接时：APIMart 接入引导卡整行 `<button>`（`ModelSettingsHome.tsx:176-189`） | ✅ 模型 › 未连接平台空态 › 连接 APIMart。 | 空样本直达 connect；生产通用接入指引与深链不变。 生产保持。 |
| 23 | 已连接账户卡：刷新 `WorkbenchIconButton`（`ModelAccountCard.tsx:64`） | ✅ 模型 › APIMart 账户 › 卡头刷新。 | 普通已连样本；错误样本可刷新恢复示例数字。 生产保持。 |
| 24 | 已连接账户卡：更多 `WorkbenchMenu`（更换 Key / 改地址 / 管理模型 / 断开，`ModelAccountCard.tsx:65-71`） | ✅ 模型 › APIMart 账户 › 卡头更多。 | 更换密钥、地址、管理模型、断开四项打开对应样本视图。 生产保持。 |
| 25 | 账户卡 3 列指标内：重试 `<button>`、去充值外链 `<a>`、7 日用量与价格 `<button>`（`ModelAccountCard.tsx:74-84`） | ✅ 模型 › APIMart 账户 › 余额、Key 额度、近七天消耗。 | 错误样本可重试；充值仅指示外部动作，用量进入 usage；C 差异见表后。 生产保持。 |
| 26 | 搜索框 `DesignSearchInput` + 匹配模型结果 `SettingsRow`（`ModelSettingsHome.tsx:195-215`） | ✅ 模型 › 已连平台 › 搜索框与搜索结果。 | 搜名称或平台，结果进入相应连接；无结果可清空。 生产保持。 |
| 27 | `AdapterTaskList` 进行中/失败任务条 + 停止 `IconActionButton`（`AdapterTaskWorkspace.tsx:40-78`） | ✅ 模型 › 适配任务 › 任务行、停止任务。 | 长文字／错误样本；条目进 verify，停止只移除样本任务。 生产保持。 |
| 28 | 让 AI 编程助手替你配置 `<details>`（`AiAssistedOnboardingCard.tsx:100-270`）：4 宿主 `DesignSegmentedControl`、状态行「去接入」、主按钮「复制接入指令」、折叠「预览发送内容」、其他客户端提示 | ✅ 模型 › 更多接入 › 让 AI 编程助手替你配置。 | 四种宿主、复制指令、发送内容预览、其他客户端提示；去接入在 Lab 切 automation。 生产保持。 |
| 29 | 「其他接入方式」入口行 `SettingsRow`（`ModelSettingsHome.tsx:227-234`） | ✅ 模型 › 更多接入 › 其他接入方式。 | 进入 ways；代理提示可开网络分组。 生产保持。 |
| 30 | 历史/旧连接迁移提示横幅关闭 `<button>` + 历史连接 `SettingsRow` 列表（`ModelSettingsHome.tsx:240-268`） | ✅ 模型 › 以前接的 › 一次性提示、旧平台行。 | 非空且未搜索时显示；关闭和打开连接都限于样张。 生产保持。 |
| 31 | 全屏页返回面包屑（顶栏）、资费/支持模型弹窗触发 `ApimartFineprintPopover`、官网打开 `WorkbenchButton`、「打不开」折叠 + 3 镜像外链 + 代理设置按钮（`openModelSettingsHome({scrollToNetwork:true})`）、API Key 密码框 + 粘贴按钮 `WorkbenchIconButton` + 校验后充值/重试/改网按钮（`ApimartConnectPage.tsx:256-477`） | ✅ 模型 › 空态 › 连接 APIMart › 官网、资费、打不开、连接账户。 | 展示三镜像、代理、密码与粘贴／回车、充值／重试／网络；UX-A9 用样本 Key，不验证 Bearer。 生产保持。 |
| 32 | 「更多内置平台」`SettingsRow`（`ModelSettingsWorkspacePages.tsx:424-431`） | ✅ 模型 › 其他接入方式 › 内置平台 › 更多内置平台。 | 进 builtin，实际生产 vendorKey 深链不变。 生产保持。 |
| 33 | 本地引擎列表行 `SettingsRow`（Ollama 等 / ComfyUI 多实例，`ModelSettingsWorkspacePages.tsx:435-444`）+ 「添加 ComfyUI 实例」按钮（`AddComfyuiInstanceButton.tsx`） | ✅ 模型 › 其他接入方式 › 本机与自定义。 | Ollama、ComfyUI 与添加实例分别打开对应页。 生产保持。 |
| 34 | 「自定义接口（OpenAI/Anthropic 兼容）」`SettingsRow`（`ModelSettingsWorkspacePages.tsx:446-451`） | ✅ 模型 › 其他接入方式 › 本机与自定义 › 自定义 API。 | 展示 custom 表单与 picker。 生产保持。 |
| 35 | 「直接写请求脚本」`SettingsRow`（`ModelSettingsWorkspacePages.tsx:452-457`） | ✅ 模型 › 其他接入方式 › 本机与自定义 › 直接写请求脚本。 | 打开空壳模型表单 draft，再交接 script 样本；实际建模归生产。 生产保持。 |
| 36 | 「数据源 · TikHub」`SettingsRow`（`ModelSettingsWorkspacePages.tsx:462-473`） | ✅ 模型 › 其他接入方式 › 数据源 › TikHub。 | 原 section: tikhub-connector 从素材库到此；样张内走导航。 生产保持。 |
| 37 | `NetworkSection`：代理折叠头 `<button>`、3 模式切换（跟随系统/自定义/直连）、自定义 URL `<input>`、连通测试 `<button>`（`NetworkSection.tsx:145-240`） | ✅ 模型 › 其他接入方式 › 网络与备份 › 模型代理。 | 三模式，自定义时出现 URL；测试连通是动作槽。 生产保持。 |
| 38 | `CatalogPackageActions` 导出配置图标钮 / 导入配置图标钮 + 隐藏 `<input type="file">`（`ModelCatalogNotices.tsx:204-237`） | ✅ 模型 › 其他接入方式 › 网络与备份 › 模型目录配置。 | 呈现导入／导出动作；生产负责文件选择和脱敏序列化。 生产保持。 |
| 39 | 平台搜索 `DesignSearchInput` + 平台 `SettingsRow` 列表（`ModelSettingsWorkspacePages.tsx:490-556`） | ✅ 模型 › 其他接入方式 › 更多内置平台 › 搜索与平台列表。 | 匹配项进对应厂商或本地卡；无匹配有空态。 生产保持。 |
| 40 | 获取 Key 外链 `<a>`、密码输入框 + `DecisionBar` 或「更换/断开」`<button>`、线路展开 `<button>` + 3 线路切换（自动/`api.tikhub.io`/`api.tikhub.dev`）（`TikhubConnectorCard.tsx:83-125,228-293`） | ✅ 模型 › 其他接入方式 › 数据源 › TikHub › 凭据与线路设置。 | 未连接展示密码输入和保存，已连接可更换／取消或二次确认断开；三线路可切，获取 Key 是外链动作槽。 生产保持。 |
| 41 | 返回按钮、右上角「添加其他模型」`DesignButton`、`handoff` 状态条「继续处理待定模型」按钮（`ModelSettingsWorkspacePages.tsx:101-155`）+ 下方对应厂商卡内容 | ✅ 模型 › 已有连接 › 模型清单 › 添加其他模型、继续处理待定模型。 | 错误样本展示 handoff；返回归统一页头。 生产保持。 |
| 42 | 「显示全部模型」`<button>`、`VendorBaseUrlField`、`KnownVendorCredentialForm`、注册推广外链 `<button>`、返回/保存 `DesignButton`、「更换密钥」`<button>`（`KnownVendorKeyConnectPage.tsx:148-235`） | ✅ 模型 › 更多内置平台 › 任一内置厂商 › 凭据、地址、模型清单。 | 显示全部、注册、密钥、返回／保存的位置保留。 生产保持。 |
| 43 | Key 表单+`DecisionBar` / 「更换/断开」、`VendorBaseUrlField` 编辑按钮+输入框、`ModelChipGroups`/`ModelEnableEditor`（搜、全显示/全隐藏/多选批量删、按类别「更多」、单模型 Eye 启停、点击名字进详情、`NomiSelect` 改类型、脚本图标进 `CustomCallEditor`、Trash 删模型）、推广外链、删除整家供应商按钮（`VendorOnboardCard.tsx:160-248`, `CustomVendorManage.tsx:162-252`, `ModelEnableEditor.tsx:100-310`） | ✅ 模型 › 已有连接 › 凭据、地址、模型清单、移除连接。 | 列表搜索、逐行多选／类型／启停、批量删除确认或单个删除、详情和脚本入口、「视频 · 更多模型」、注册和删厂商；副作用是动作槽。 生产保持。 |
| 44 | Dreamina（安装 CLI / 打开授权页 / 复制链接 / 取消 / 退出登录，`DreaminaMemberCard.tsx:140-213`）；Codex（开启/关闭本地出图，`CodexLocalImageCard.tsx:90-112`）；Ollama（断开模型 / 连接探测到的模型 / 重新检测，`LocalModelCard.tsx:212-292`）；Antigravity（安装链 / 复制登录命令 / 重检 / 详情折叠 / 停用，`AntigravityConnectionCard.tsx:66-86`）；ComfyUI（地址编辑 / 启用停用 / 删实例 / 重检 / 模板库搜索与启用 / 预置模板展开校验复制下载启用 / 导入自定义 JSON 工作流面板 / 点击工作流行或入口进「工作流设置」整页，`ComfyuiLocalCard.tsx:225-419`） | ✅ 模型 › 其他接入方式 › Ollama／ComfyUI，或更多内置平台 › 即梦／Codex／Antigravity。 | 各本地卡按品牌展示安装、连接、授权、停用与重检；ComfyUI 另含模板、导入和工作流入口。 生产保持。 |
| 45 | 顶部返回/关闭 `<button>`、左侧后端实例切换/改地址/移除/`AddComfyuiInstanceButton`、工作流列表选择、参数试跑预览输入/下拉/`Run test`、主区工作流重命名 `<input>`、删除/保存按钮、`WorkflowGraphCanvas`（节点角色菜单/暴露参数开关/图与列表视图切换/缩放与适应）（`ComfyuiWorkflowSettingsPage.tsx:366-495`, `WorkflowSidebar.tsx:82-277`, `WorkflowCanvasPreview.tsx:120-200`, `WorkflowGraphCanvas.tsx:235-295`, `WorkflowNodeMenu.tsx:112-182`） | ✅ 模型 › ComfyUI › 模板与工作流 › 工作流设置。 | 实例／工作流选择与名称、节点角色与参数、图／列表切换、缩放与适应、试跑、删除与保存槽；复用生产工作流绑定数据，渲染三个节点的演练图。 生产保持。 |
| 46 | `ModelAdapterStatusSection` 按钮（去自定义输入/写请求脚本/自动适配/看进度）、`DesignSwitch` 启用模型、`NomiSelect` 模型类型、`ModelCapabilitySummary` 2 条入口行（输入规范 / 请求格式）、`<details>` 折叠内删除模型 `<button>`（`ModelSettingsWorkspacePages.tsx:253-346`, `ModelCapabilitySummary.tsx:27-94`） | ✅ 模型 › 已有连接 › 模型清单 › 单模型 › 模型适配。 | 开关、类型、输入规范、请求格式／脚本、进度、自定义输入及删除折叠；共用窄窗页框。 生产保持。 |
| 47 | 源码 `<textarea>`、试跑提示词+参数表单+测试按钮、失败时「AI 修复」+「复制题面」、展开 AI 帮写资料输入+生成、展开自定义配置键值对增删改、展开安全说明、底部取消/恢复/保存（`CustomCallEditor.tsx:580-770`） | ✅ 模型 › 直接写请求脚本，或单模型 › 请求格式与脚本。 | 源码、试跑、AI 修复／复制题面、AI 帮写、配置增删、安全说明、恢复／取消／保存；试跑用本地提示。 生产保持。 |
| 48 | 默认模式单选 `<input type="radio">`、点行进单个模式编辑、「添加模式」、「恢复默认定义」、模式内（名称/描述/意图/Prompt 必选开关/隐藏接口字段、增删输入槽与参数及枚举选项）与保存按钮（`ModelCapabilityEditor.tsx:255-420`, `CapabilityModeEditor.tsx:55-788`） | ✅ 模型 › 单模型 › 输入规范 › 生成模式 › 模式定义。 | 默认模式分段，点任一模式进入含所选名称的编辑页；可添加模式、恢复默认、增删槽位／参数／枚举选项、预览保存。 生产保持。 |
| 49 | 单模型重试/改地址/改 Key/手动配置/反馈按钮、全局取消任务/全部重试/完成或后台运行按钮；`IntegrationSelfCheckPanel` 自检确认按钮（`AdapterVerificationScreen.tsx:235-322`, `IntegrationSelfCheckPanel.tsx:133-135`） | ✅ 模型 › 适配任务／单模型 › 适配进度 › 外部助手自检。 | 单项重试、地址、Key、手动配置、反馈、取消／重试全部／后台／完成和自检确认在对应视图，不启动任务。 生产保持。 |
| 50 | 预设组（官方/常见中转/自定义）、供应商名称、BaseURL、「自定义」/「无 Key」开关、API Key 框、高级折叠（单连接代理、协议覆盖、自定义 Headers 增删）、保存连接；`ModelPickerScreen` 搜索/清空/全选/反选/单行复选/`NomiSelect` 类型/手填模型 ID 添加/`DecisionBar`（`OnboardingWizard.tsx:459-653`, `OnboardingWizardAdvancedFields.tsx:105-200`, `ModelPickerScreen.tsx:250-433`） | ✅ 模型 › 其他接入方式 › 自定义 API › 连接信息／高级连接选项 › 保存连接 › 选择模型。 | 支持预设、表单（无 Key 收起密码框）、Headers、搜／清空／全选／反选／改类型／手填／取消／保存。 生产保持。 |
| 51 | 统计周期 `NomiSegmented`（7天/今天/30天）、明细失败重试 `<button>`、参考单价失败重试 `<button>`（`ModelSettingsWorkspacePages.tsx:605-633`） | ✅ 模型 › APIMart 账户 › 用量与单价 › 用量明细／常用模型单价。 | 7 天／今天／30 天，错误样本在两个分组各保留重试。 生产保持。 |
| 52 | 默认生成模型 2 行：`SettingsRow` + `NomiSelect`（图片/视频，`DefaultGenerationModelsSection.tsx:188-235`） | ✅ AI 策略 › 新建节点默认用哪个模型 › 图片、视频。 | 两行各带 Auto 实际模型名，使用样本选择。 生产保持。 |
| 53 | 条件「换成〈后继〉」`WorkbenchButton accent`（`DefaultGenerationModelsSection.tsx:222-231`） | ✅ AI 策略 › 新建节点默认用哪个模型 › 图片行。 | 错误样本显示已退役默认值和更换后继动作。 生产保持。 |
| 54 | 条件「接入服务商」文字按钮 `<button>`（`DefaultGenerationModelsSection.tsx:242-249`） | ✅ AI 策略 › 新建节点默认用哪个模型 › 接入服务商。 | 空样本显现，去 models 首页。 生产保持。 |
| 55 | 默认排序：首选服务商顺序列表每行上移/下移 `IconActionButton`（`VendorPreferenceOrderSection.tsx:47-97`） | ✅ AI 策略 › 同一个模型多家都有，默认走哪家 › 各服务商行。 | 多供应商样本可上下移，空样本不显示。 生产保持。 |
| 56 | 模型框显示与排序入口 `SettingsRow`（`ModelBoxOrderSection.tsx:76-82`） | ✅ AI 策略 › 模型框里显示哪些、排在哪。 | 单独入口进 model-box，无同名重复组头。 生产保持。 |
| 57 | 返回 `SettingsPageHeader`、4 分类 `NomiSegmented`（对话/图片/视频/音频）、可见模型行「上移/下移/隐藏 `IconEye`」、已隐藏模型行「显示 `IconEyeOff`」（`ModelBoxOrderSection.tsx:148-248`） | ✅ AI 策略 › 模型框里显示哪些、排在哪 › 分类、可见／隐藏分组。 | 四分类，模型行可上移、下移、隐藏或恢复显示；返回归页头。 生产保持。 |
| 58 | 「优先使用原图直传 / 减少不必要上传」`DesignSwitch`（`AiModelsSection.tsx:233-242`） | ✅ AI 策略 › 素材怎么传给模型 › 减少不必要上传。 | 显示独立开关，修改只停留在当前预览。 生产保持。 |
| 59 | 「禁止匿名公网图床 / 使用前询问」`DesignSwitch`（`AiModelsSection.tsx:244-253`） | ✅ AI 策略 › 素材怎么传给模型 › 公网托管前询问。 | 显示独立开关，上传与同意逻辑归生产。 生产保持。 |
| 60 | `<details>` 标题「高级」、接口 URL `<input>`、Token 密码 `<input>`、保存/清除 `WorkbenchButton sm`（`AiModelsSection.tsx:256-298`） | ✅ AI 策略 › 素材怎么传给模型 › 自定义上传中转。 | 展开 URL、Token、保存／清除；不给后台写配置。 生产保持。 |
| 61 | MCP 客户端行 `SettingsRow` × N（Claude Code / Codex / Cursor 等，按安装情况筛选或显示前 3 家）+ 通用 MCP 行 `SettingsRow`（`AutomationPermissionsSection.tsx:136-166`） | ✅ 自动化与权限 › 外部 AI 助手（MCP 协议）› 三个客户端状态、通用配置、管理全部连接。 | A/B/C 均将同目标四个触发器合一。打开同一 mcp 页，在页内选择客户端；注册事件和生产默认宿主不动。 生产保持。 |
| 62 | 系统通知 `DesignSwitch`（`AutomationPermissionsSection.tsx:177-187`） | ✅ 自动化与权限 › 任务通知 › 系统通知。 | 演练开关；不发系统通知。 生产保持。 |
| 63 | `SettingsPageHeader` 返回、升级迁移提示（`McpMigrationPrompt`：延后/确认/重试）、检测宿主 `DesignSegmentedControl`、`AssistantStatusBox`（主安装/修复按钮、撤销+确认/取消、复制配置、重写配置、连通测试）、受信任自动发起 `DesignSwitch`、「让 AI 编程助手替你配模型」指路按钮（`nomi-open-settings{tab:'models'}`）、通用客户端复制+文档指南（`ConnectAssistantCard.tsx:486-557`, `AssistantStatusBox.tsx:122-180`, `McpMigrationPrompt.tsx:41-92`） | ✅ 自动化与权限 › 管理全部连接 › 迁移、检测到的客户端、状态与可信发起、其他客户端。 | 延后／确认／错误重试、安装／修复／撤销／取消／复制／重写／测试、开关、去模型页、通用配置／文档各有位置。 生产保持。 |
| 64 | 项目位置路径只读展示框 + 更改位置 `DesignButton filled` + 在 Finder/Explorer 显示 `DesignButton default` + 条件重置默认 `DesignButton subtle`（`ProjectLocationSection.tsx:107-144`） | ✅ 文件 › 新项目默认位置 › 路径与目录操作。 | 长文字样本展示长路径；点更换或长／错误态可见恢复默认。打开位置指示 OS 交接。 生产保持。 |
| 65 | 云同步设置展开 `<button>` + 微力同步/坚果云外链 `<a>` + 绿框「检查目录」`<button>`（`ProjectLocationSection.tsx:155-201`） | ✅ 文件 › 换电脑继续编辑 › 云同步／目录读写状态。 | 查看三步后见两个官方工具链接；检查目录展示样本状态。 生产保持。 |
| 66 | 检查更新 / 查看更新 / 重试 `WorkbenchButton`（`AboutSection.tsx:123-190`） | ✅ 关于 › 当前版本 › 检查更新。 | 加载样本有加载标；错误样本可重试；可预览查看更新入口。 生产保持。 |
| 67 | 「上手指引 / 引导清单」`SettingsRow`（含进度 `StatusBadge`，`AboutSection.tsx:90-101`） | ✅ 关于 › 帮助与引导 › 上手 4 步指引 › 清单。 | 入口和页头同名（U-03）；连接模型进 models/connect，完整手册和不再提示保留。 生产保持。 |
| 68 | 「使用手册」`SettingsRow`（`AboutSection.tsx:102-110`） | ✅ 关于 › 帮助与引导 › 使用手册。 | 展示生产手册内容的本地交接预览。桌面仍发 nomi-open-handbook 并关闭设置。 生产保持。 |
| 69 | 「反馈与分享」`SettingsRow` -> 内嵌 `FeedbackShareContent`（首页2张大 `ActionRow`、Share 复制推荐语+官网/GitHub、Feedback 清单「查看」/包含对话内容勾选 `DesignCheckbox`/描述 `DesignTextInput`/发送 `DesignButton`）（`AboutSection.tsx:111-116`, `FeedbackShareContent.tsx:89-166`, `FeedbackReportCard.tsx:226-314`） | ✅ 关于 › 帮助与引导 › 反馈与分享 › 告诉我们一件事／分享 Nomi。 | 三级只用一处返回；清单、附对话勾选（长文字样本）、留言／发送、可转发文案／官网／GitHub 俱全。发送不上传。 生产保持。 |

## C 的结构差异

C 的左栏把通用、AI 策略、文件放在「偏好设置」，模型、自动化与权限放在「连接与权限」，关于单列「应用」。六个 tab key、控件所属页与既有折叠深度沿用 A/B。APIMart 的余额和充值直接同排，Key 额度与七天消耗在下一条可换行的摘要里，用量明细入口仍可见。无需新增折叠或换页签。

三案共同有一处入口归并需要拍板。第 61 行原先四个条目都打开同一个 MCP 管理页，而且点某一行不会选中对应客户端。样张保留全部客户端和通用配置的可见信息，组内只呈现一个「管理全部连接」。这样可在点击前准确判断进入哪个页面，代价是原来可整行点击的区域收敛到一个动作。

另有两处既有产品边界。T-6a 模型接入由第 21–51 行承接，策略由第 52–60 行承接；Agent 思考档位仍在聊天选择器。UX-A9 的粘贴按钮和密码框同组，第 31 行；UX-A10 的四步引导入口与内页共用同一现有词条，第 67 行。
