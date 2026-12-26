# [不合入] 设置栏普查（#1586#issuecomment-7461339651 · 设置栏打磨 第 1 轮第一段）

> 日期：2026-12-07 ｜ 角色：Gemini 只读普查与真窗取证 ｜ 状态：只读报告，**不合入**（供第 2 段出 A / B / C 三套方案对表修改）
> 实机取证基线：`origin/main`（`cbc795240`），通过 `node tests/ux/ui.mjs up`（`verify-nomi`）在隔离环境跑遍中/英、明/暗、`1100×720` 与 `700×720`（含空库与 `--vendor fake-apimart` 已连 APIMart，共 47 张真窗截图，证据留仓外）。

---

## 0. 真窗视觉复核摘要与截图矩阵

| 矩阵 / 画面 | 窗口参数 | 实测覆盖页签 / 二级页 | 核心目视发现 |
|---|---|---|---|
| `zh-light-1100` | zh-CN · light · 1100×720 | 6 主页签 + 5 个模型二级页（其它接入/内置 13 家/ComfyUI/Custom API/TikHub/APIMart 引导页） | 提醒与声音把 2 个按钮+Switch 并排并再挂 3 颗圆角勾选项，与上方 Toggle 及下方 `Privacy & diagnostics` 原生方框 checkbox 形成 3 套布尔控件；ComfyUI 主按钮呈蓝色而非单色黑按钮；Custom API 未使用 `SettingsRow` 且开关居左；AI 策略「模型框里显示哪些、排在哪」分组头与行标题逐字重复 |
| `zh-light-1100-connected` | zh-CN · light · 1100×720 (`--vendor fake-apimart`) | 模型首页（APIMart 已连接） | 3 列账户指标卡（账户余额/Key 额度/近 7 日消耗）数字字号明显偏大、卡片右上 `↻`/`⋯` 与下方链接按钮混用 |
| `zh-light-700` | zh-CN · light · 700×720 窄窗 | 6 主页签 + 其它接入方式 | 通用页 `外观` 左说明被迫换行、3 按钮+Switch 与 3 圆形选项拆成多行不对称；AI 策略首屏底边截断；MCP 行两项垂直换行、仅首行有「管理连接 >」而次行只有裸 `>` |
| `zh-dark-1100` | zh-CN · dark · 1100×720 | 6 主页签 | 暗色下「文件与保存」绿条对比偏柔和但禁用态按钮与底色反差弱；切换开关 OFF 与 ON 状态圆点位置之外背景明度区分偏弱 |
| `en-light-1100` / `en-dark-1100` | en · light/dark · 1100×720 | 6 主页签 + 其它接入方式 | 左栏 `Automation & permissions` 在 188px 宽栏强制折成两行，导致第 5/6 项纵向顺移；`Custom` / `Other` 子页行无左侧图标与有 Logo 项左右错位 |
| `en-dark-700` | en · dark · 700×720 窄窗 | 6 主页签 + 其它接入方式 | AI 策略出现文本截断 `Which models show in the model picker, an...`；General 页 Switch 暗色 ON/OFF 对比偏弱；`4-step quick start` 副标题折三行且带蓝色 `0 / 4` 胶囊 |

---

## 0.5 同类产品真实截图取证（`docs/design/peers.json` · 仓外保留）

| 同类产品 | 核对出处与真实截图（仓外保存） | 真机/官方截图核心观察 | 对第 2 段 A/B/C 方案的影响 |
|---|---|---|---|
| **TapNow** (`v2.12.3` & `v2.27.23`) | `https://docs.tapnow.ai/en/docs/account/manage-tapies-and-plans` (sha256: `9e1eccbd54939c438325d76dc44bf7937d6d1c4525fba44f863ab5084740f0ec`) · `https://docs.tapnow.ai/en/docs/new-canvas/canvas-settings` (sha256: `78577ccf725f2fc71a1d986245a6d8da141f2c8f1cfd0755089026c60045f267`, 2026-12-07) | 左栏用**分段标题分区（6 组）**（`PLANS & CREDITS / ACCOUNT / WORKSPACE / TEAM / BENEFITS & BILLING / HELP`），底部固定版本号与登出；工作区内部再用 `General | Agent | Shortcuts` 水平二切；`Usage Dashboard` 把用量切换、5 个 KPI 与活动热图收在一页，开关/分段全部同一字阶与右侧对齐线 | 直接证明设置弹窗左栏过 6 项或分主次时可以用组分隔、页内子切代替深层嵌套；同时要求右侧所有设置项严格单列右对齐（对齐第 2 段方案 B/C） |
| **LibTV** (`LiblibAI` 官方教程) | `https://www.liblib.tv/feature-updates` → 帮助菜单 → 官方指南 `1.4.3 个人中心` (`https://resonate.feishu.cn/wiki/Loxfw6XHziYRk0kKzdjcFfp9nhb`, sha256: `0ba4b4fe000a1e2dfe251d8ac163581f616d7a6fea86c1f2132149b9a14f1f27`, 2026-12-07) | 顶栏把账户卡做高密度弹出菜单：上方显示号牌 + UID 一键复制 + `Access key` + `订阅与开票 >`；中段并排「积分余额（含到期日与充值）」与「存储空间」；底部固定单行功能项清单；充值独立 6 格额度弹窗 | 参考「账户余额 + 配额 + 入口一行」紧凑信息密度与单一动作尾标，帮助清理 Nomi APIMart 卡片在 700px 窄窗的 3 列撑爆问题 |
| **Runway** (`help.runwayml.com`) | `https://help.runwayml.com/hc/en-us/articles/4402074756499-Managing-browser-and-email-notifications` (sha256: `41394688b638a555022aab471a9d8a5b47f79c8e25b749a4118d97b6cd57db61`, 2026-12-07) · `Workspace-settings` / `Navigating-Runway` | 严格把**个人偏好**（`My Account`: `General | Notifications | Credits` 顶部水平页签，浏览器开关与邮件 4 复选分组清晰）与**工作区管理**（`General | Members | Plans & Billing`）拆开；底部头像弹出主题切换（`Light / Dark / System`） | 印证「同层同一类控件只用一种表达（全用 switch 或全用同族 checkbox，不混三套）」；提醒与通知分组方式可直接对照 Nomi `通用 › 提醒与声音` 和 `自动化 › 任务通知` |

> 上述截图仅用于设计普查对比，**未提交进 git 仓库**；各竞品具体公开页面列表与登录后才能查看的部分已在第 4 节标明。

---

已完成 `#1586#issuecomment-7461339651`（设置栏打磨 Round 1 Part 1 — `[不合入] 设置栏普查`）的只读代码、控件普查（`functionCensus`）、设计系统对照扫描、历史 Board / 待排任务审计与竞品检查。以下所有路径、符号、类名、token、深链与行号均来自 worktree `仓库根目录` 实读结果。

---

## 1. `functionCensus`（全量控件普查表）

> 说明：仓库内无各设置控件的线上点击埋点汇总表，所有未验证真实频次处统一写「不知道」。

| Tab/页面 | 控件与位置(文件:行) | 做什么（含深链/快捷键） | 使用频率（若未知写「不知道」） | 删掉它创作者会做错什么 |
| :--- | :--- | :--- | :--- | :--- |
| 设置外壳 Shell | 左侧 6 页签导航按钮（`general`/`models`/`ai`/`automation`/`file`/`about`，`SettingsDialog.tsx:266-278`） | 切换设置 6 个主栏；入口支持 `nomi-open-settings` `{ tab, section, vendorKey }`，注意 `tab` 缺省时 `normalizeSettingsInitialTab` 回落到 `'file'`（`useSettingsDialogController.ts:22`），而不是第 1 个页签 `'general'` | 不知道 | 无法跨栏切换设置；所有来自顶栏齿轮 `onOpenSettings`（未传 `tab`）的用户都会被困在「文件」页 |
| 设置外壳 Shell | 右上角弹窗关闭按钮 `DesignModal` close（`SettingsDialog.tsx:246`）与全局 `Esc` 监听 | 关闭设置弹窗；若位于模型子页则逐层触发 `nomi-model-settings-back` 栈回退 | 不知道 | 模型子页未保存编辑时直接硬关设置或无法用键盘 `Esc` 逐层返回 |
| General 通用 | 外观三段切换 `UnstyledButton`（浅色/深色/跟随系统，`SettingsDialog.tsx:337-354`） | 即时切换光/暗/系统外观偏好（`setColorSchemePreference`） | 不知道 | 创作者无法在强光环境或暗室调色/剪辑时切主题，对比度或眩光影响判断 |
| General 通用 | 语言二段切换 `<button>`（中文/English，`SettingsDialog.tsx:368-383`） | 即时切换 UI 语种（`setAppLocale`） | 不知道 | 中英文工作流或跨语言录屏时无法切换界面语言 |
| General 通用 | 画布手势方案单选分段 `<button role="radio">`（滚轮缩放 / 双指平移，`CanvasGestureSection.tsx:42-59`） | 切换主画布与 ComfyUI 工作流图画布的滚轮交互语义（ComfyUI 鼠标党 vs Figma 触控板党） | 不知道 | 触控板或外接鼠标党之一每次在画布滚动都会反向（想平移变缩放、想缩放变飞出画布） |
| General 通用 | 截图快捷键开关 `DesignSwitch`（`ScreenshotHotkeySection.tsx:66-71`） | 启停全局截图热键；快捷键被顶栏捕获提示 `nomi-open-settings` `{ tab: 'general' }` 跳到此页（`useCanvasScreenshotCapture.tsx:44,51`） | 不知道 | 无法停用冲突的全局快捷键，或无法开启快捷截屏进画布 |
| General 通用 | 截图快捷键 4 档胶囊 `<button>`（`Alt+Shift+Q/S/A`, `Cmd/Ctrl+Alt+Q`，`ScreenshotHotkeySection.tsx:80-95`） | 仅在开启后展开，切换全局截图快捷键 | 不知道 | 快捷键与系统/微信/Figma 冲突后无备用键可换，只能彻底关掉截图 |
| General 通用 | 截图权限跳转按钮 `<button>`（`ScreenshotHotkeySection.tsx:120-126`） | 缺系统录屏权限时直达 macOS 系统设置授权面板 | 不知道 | 每次按截图都报 denied 却找不到系统隐私设置里该开哪一项 |
| General 通用 | 提示音预览/停止 `DesignButton xs`（`AttentionSoundSection.tsx:61-64`） | 试听当前提示音（或自定义音频） | 不知道 | 换完提示音不知道响度/音色是否刺耳，要等下一次跑任务结束才吓一跳 |
| General 通用 | 提示音更换 `DesignButton xs`（`AttentionSoundSection.tsx:65-67`） | 打开系统文件选择器挑自定义提示音频 | 不知道 | 无法用自己的轻提示音替换默认声 |
| General 通用 | 提示音恢复默认 `DesignButton xs`（`AttentionSoundSection.tsx:68`） | 仅自定义音效后出现，恢复内置提示音 | 不知道 | 换了不合适的音效后退不回内置默认音 |
| General 通用 | 提示音总开关 `DesignSwitch`（`AttentionSoundSection.tsx:69-70`） | 启停提示音（禁用下方 3 个事件复选框） | 不知道 | 开会/录屏时无法一键静音，必须逐个取消 3 个复选框 |
| General 通用 | 提示音事件 3 个 `DesignCheckbox`（待决定/完成/慢任务，`AttentionSoundSection.tsx:76-78`） | 细粒度勾选哪些 Agent/任务节点播提示音 | 不知道 | 要么所有小步都叮咚打扰，要么完全收不到长时间渲染完成提醒 |
| General 通用 | 匿名使用数据开关原生 `<input type="checkbox">`（`TelemetrySection.tsx:69-76`） | 启停匿名遥测上报（O-loop `#1804` 待改为双 `DesignSwitch`） | 不知道 | 无法在隐私敏感项目中关闭遥测 |
| General 通用 | 遥测隐私范围确认按钮 `DesignButton xs`（`TelemetrySection.tsx:82-84`） | 当 `scopeVersion < 2` 且已开启时确认新版采集范围 | 不知道 | 规则升级后无法显式确认或继续保留旧授权边界 |
| General 通用 | 遥测详情折叠 `<details>`（`TelemetrySection.tsx:88-91`） | 展开查看收集与不收集字段说明 | 不知道 | 不知道遥测具体采集什么而盲目关闭或误判隐私风险 |
| General 通用 | 查看遥测待发/已发摘要 `DesignButton xs`（`TelemetrySection.tsx:93-95`） | 刷新并展开最近 20 条 pending/sent 事件名清单 | 不知道 | 无法核查本机到底发了什么数据（影响透明度信任） |
| General 通用 | 删除全部遥测数据 + 内联 `DecisionBar`（`TelemetrySection.tsx:96-112`） | 二次确认后清空本机 pending & sent 遥测记录 | 不知道 | 关闭开关后历史队列仍残留本机无法销毁 |
| General 通用 | 导出诊断包 `DesignButton xs` + `<details>` 说明（`DiagnosticsBundleSection.tsx:45-60`） | 一键打包脱敏诊断信息 `.zip` 供报错排查；展开看包含内容说明 | 不知道 | 出故障反馈时只能文字描述或手工翻日志，极大拖慢定位，还可能误把原始截图/对话外发 |
| General 通用 | 打开本次项目对话记录目录 `DesignButton xs`（`AgentTraceSection.tsx:17-19`） | 在 Finder 打开当前项目 Agent trace 文件夹（无活跃项目或无目录时不渲染） | 不知道 | 调试长链路 Agent 异常时找不到落盘 trace 目录 |
| Models 首页 | `SettingsPageHeader` 返回按钮（仅在子页可见；首页无动作）+ 副标题统计 | 展示已接旧连接数/主账户状态/各模态可用数 | 不知道 | — |
| Models 首页 | 未连接时：APIMart 接入引导卡整行 `<button>`（`ModelSettingsHome.tsx:176-189`） | 启动全屏 `ApimartConnectPage` 向导；顶栏/画布/Agent 无可用模型引导也会直达 `models` | 不知道 | 新装机创作者不知道去哪配第一个可出图/出视频模型，容易直接跑去填复杂的通用中转站 |
| Models 首页 | 已连接账户卡：刷新 `WorkbenchIconButton`（`ModelAccountCard.tsx:64`） | 强制重新查询 APIMart 账户余额、Key 配额与 7 日用量 | 不知道 | 充值或消耗后余额滞后，创作者误以为没到账或不敢点生成 |
| Models 首页 | 已连接账户卡：更多 `WorkbenchMenu`（更换 Key / 改地址 / 管理模型 / 断开，`ModelAccountCard.tsx:65-71`） | 弹出菜单执行替换 Key、打开连接详情改地址、管理模型、断开连接 | 不知道 | 不能在不解绑整个账户的情况下替换失效 Key、修改中转地址或下线账户 |
| Models 首页 | 账户卡 3 列指标内：重试 `<button>`、去充值外链 `<a>`、7 日用量与价格 `<button>`（`ModelAccountCard.tsx:74-84`） | 查询失败重试；跳 `apimart.ai/billing`；进入 `ModelUsagePage` 看明细和单价 | 不知道 | 余额拉取失败无处刷新；生成扣费多少全靠猜，无法预估整片预算 |
| Models 首页 | 搜索框 `DesignSearchInput` + 匹配模型结果 `SettingsRow`（`ModelSettingsHome.tsx:195-215`） | 只要已连 ≥1 平台即出现；按名称/key 搜平台与具体模型，点结果直达连接页 | 不知道 | 已接几十上百个模型时找不到某个模型归属哪条连接、是否可用 |
| Models 首页 | `AdapterTaskList` 进行中/失败任务条 + 停止 `IconActionButton`（`AdapterTaskWorkspace.tsx:40-78`） | 点击进入 `AdapterVerificationScreen`；运行中可直接终止验证任务 | 不知道 | 自动适配/批量探测卡死时无法中途停下或查看失败原因与自接入口 |
| Models 首页 | 让 AI 编程助手替你配置 `<details>`（`AiAssistedOnboardingCard.tsx:100-270`）：4 宿主 `DesignSegmentedControl`、状态行「去接入」、主按钮「复制接入指令」、折叠「预览发送内容」、其他客户端提示 | 复制针对 Claude Code / Codex / WorkBuddy / 其他的提示词+skill+MCP 片段，让外部助手帮 Nomi 自动配模型；「去接入」经 `nomi-open-settings{tab:'automation'}` 去 Automation（`AiAssistedOnboardingSection.tsx:152`） | 不知道 | 不会写接入脚本或懒得手填 API 的用户失去 AI 代配路径 |
| Models 首页 | 「其他接入方式」入口行 `SettingsRow`（`ModelSettingsHome.tsx:227-234`） | 进入 `OtherConnectionWays` 子页；`ApimartConnectPage` 代理提示会直跳并滚到其 Network 节 | 不知道 | 找不到除 APIMart 外的平台、Ollama、ComfyUI、Custom API、TikHub、代理设置 |
| Models 首页 | 历史/旧连接迁移提示横幅关闭 `<button>` + 历史连接 `SettingsRow` 列表（`ModelSettingsHome.tsx:240-268`） | 永久收起旧连接提示条；点击某家进入对应 `ConnectionWorkspacePage` | 不知道 | 老用户无法管理或排查升级前已接入的 KIE/OpenAI/中转站/本地引擎 |
| Models · ApimartConnectPage | 全屏页返回面包屑（顶栏）、资费/支持模型弹窗触发 `ApimartFineprintPopover`、官网打开 `WorkbenchButton`、「打不开」折叠 + 3 镜像外链 + 代理设置按钮（`openModelSettingsHome({scrollToNetwork:true})`）、API Key 密码框 + 粘贴按钮 `WorkbenchIconButton` + 校验后充值/重试/改网按钮（`ApimartConnectPage.tsx:256-477`） | 引导注册 APIMart、一键粘贴/回车校验 Key 并自动检测余额与配额 | 不知道 | 注册站点被墙或粘贴带 `Bearer ` 时卡死（注：`useApimartVerification.ts:36` 仅做 `.trim()`，尚未剥除 `Bearer ` 前缀） |
| Models · OtherConnectionWays | 「更多内置平台」`SettingsRow`（`ModelSettingsWorkspacePages.tsx:424-431`） | 进入 `MoreBuiltinPlatformsPage`（查看/搜索 20+ 内置平台，支持按 `vendorKey` 深链进入） | 不知道 | 找不到 OpenAI/Anthropic/Gemini/KIE/StepFun/海螺/即梦等内置厂商入口 |
| Models · OtherConnectionWays | 本地引擎列表行 `SettingsRow`（Ollama 等 / ComfyUI 多实例，`ModelSettingsWorkspacePages.tsx:435-444`）+ 「添加 ComfyUI 实例」按钮（`AddComfyuiInstanceButton.tsx`） | 进入对应本地服务详情；新建另一台局域网/云端 ComfyUI 地址实例 | 不知道 | 无法接本地 Ollama/ComfyUI，或两台不同算力机跑不同 ComfyUI 时互相覆盖地址 |
| Models · OtherConnectionWays | 「自定义接口（OpenAI/Anthropic 兼容）」`SettingsRow`（`ModelSettingsWorkspacePages.tsx:446-451`） | 打开 `OnboardingWizard`（`presentation='page'`，自定义中转站表单） | 不知道 | 无法接入兼容中转站或私有大模型网关 |
| Models · OtherConnectionWays | 「直接写请求脚本」`SettingsRow`（`ModelSettingsWorkspacePages.tsx:452-457`） | 打开 `OnboardingWizard` 的 `DirectScriptDraftForm`，先建空壳模型直接进 `CustomCallEditor` | 不知道 | 无规范列表接口的非标小站/定制后端无法绕过拉取直接手写 JS 请求适配器 |
| Models · OtherConnectionWays | 「数据源 · TikHub」`SettingsRow`（`ModelSettingsWorkspacePages.tsx:462-473`） | 进入 `TikhubDataSourcePage`（深链 `section:'tikhub-connector'` 从素材库拆解触发，`AssetLibraryPanel.tsx:326,634`） | 不知道 | 素材库/社媒解析无 TikHub Key 时无法前往配置与切线路 |
| Models · OtherConnectionWays | `NetworkSection`：代理折叠头 `<button>`、3 模式切换（跟随系统/自定义/直连）、自定义 URL `<input>`、连通测试 `<button>`（`NetworkSection.tsx:145-240`） | 配置模型/平台专用 HTTP 代理并实测连通耗时与本机代理端口探测 | 不知道 | 校园/公司网络或仅海外厂商不通时无独立代理开关与自检手段 |
| Models · OtherConnectionWays | `CatalogPackageActions` 导出配置图标钮 / 导入配置图标钮 + 隐藏 `<input type="file">`（`ModelCatalogNotices.tsx:204-237`） | 导出或导入脱敏模型目录 JSON 包（不含密钥） | 不知道 | 换机或团队共享自定义中转/能力合同时只能重头手填 |
| Models · MoreBuiltinPlatforms | 平台搜索 `DesignSearchInput` + 平台 `SettingsRow` 列表（`ModelSettingsWorkspacePages.tsx:490-556`） | 过滤并进入任一内置平台连接页（如 `KnownVendorKeyConnectPage` / `ConnectionWorkspacePage`） | 不知道 | 平台数量多时找不到目标服务商 |
| Models · TikHub 子页 | 获取 Key 外链 `<a>`、密码输入框 + `DecisionBar` 或「更换/断开」`<button>`、线路展开 `<button>` + 3 线路切换（自动/`api.tikhub.io`/`api.tikhub.dev`）（`TikhubConnectorCard.tsx:83-125,228-293`） | 保存 TikHub Key 与切换国内/海外加速域名 | 不知道 | 主域名在当前网络被阻断时无法切备用域名，Key 失效也无法换绑 |
| Models · ConnectionWorkspace | 返回按钮、右上角「添加其他模型」`DesignButton`、`handoff` 状态条「继续处理待定模型」按钮（`ModelSettingsWorkspacePages.tsx:101-155`）+ 下方对应厂商卡内容 | 在特定连接下管理凭证、地址、模型清单或补加未发现模型 | 不知道 | 接入后漏掉的 unlisted 模型无法补录到同一家连接下 |
| Models · KnownVendorKeyConnectPage | 「显示全部模型」`<button>`、`VendorBaseUrlField`、`KnownVendorCredentialForm`、注册推广外链 `<button>`、返回/保存 `DesignButton`、「更换密钥」`<button>`（`KnownVendorKeyConnectPage.tsx:148-235`） | 给尚未配置 Key 的内置厂商直接填密钥存钥匙串、预览可解锁模型 | 不知道 | 未配 Key 的内置服务商无法完成首轮存 Key 入库 |
| Models · VendorOnboardCard / CustomVendorManage | Key 表单+`DecisionBar` / 「更换/断开」、`VendorBaseUrlField` 编辑按钮+输入框、`ModelChipGroups`/`ModelEnableEditor`（搜、全显示/全隐藏/多选批量删、按类别「更多」、单模型 Eye 启停、点击名字进详情、`NomiSelect` 改类型、脚本图标进 `CustomCallEditor`、Trash 删模型）、推广外链、删除整家供应商按钮（`VendorOnboardCard.tsx:160-248`, `CustomVendorManage.tsx:162-252`, `ModelEnableEditor.tsx:100-310`） | 管理单一连接全部模型与网关配置 | 不知道 | 网关填错地址、模型识别错类别（图当文本）、停用某垃圾模型或整站删库均无操作入口 |
| Models · 本地卡（Dreamina / Codex / Ollama / Antigravity / ComfyUI） | Dreamina（安装 CLI / 打开授权页 / 复制链接 / 取消 / 退出登录，`DreaminaMemberCard.tsx:140-213`）；Codex（开启/关闭本地出图，`CodexLocalImageCard.tsx:90-112`）；Ollama（断开模型 / 连接探测到的模型 / 重新检测，`LocalModelCard.tsx:212-292`）；Antigravity（安装链 / 复制登录命令 / 重检 / 详情折叠 / 停用，`AntigravityConnectionCard.tsx:66-86`）；ComfyUI（地址编辑 / 启用停用 / 删实例 / 重检 / 模板库搜索与启用 / 预置模板展开校验复制下载启用 / 导入自定义 JSON 工作流面板 / 点击工作流行或入口进「工作流设置」整页，`ComfyuiLocalCard.tsx:225-419`） | 配置所有本地/CLI/会员驱动的模型运行态 | 不知道 | 本地 Ollama/ComfyUI 服务启动但地址端口非默认、或工作流缺节点文件时无法映射参数或启动运行 |
| Models · ComfyUI 工作流整页 | 顶部返回/关闭 `<button>`、左侧后端实例切换/改地址/移除/`AddComfyuiInstanceButton`、工作流列表选择、参数试跑预览输入/下拉/`Run test`、主区工作流重命名 `<input>`、删除/保存按钮、`WorkflowGraphCanvas`（节点角色菜单/暴露参数开关/图与列表视图切换/缩放与适应）（`ComfyuiWorkflowSettingsPage.tsx:366-495`, `WorkflowSidebar.tsx:82-277`, `WorkflowCanvasPreview.tsx:120-200`, `WorkflowGraphCanvas.tsx:235-295`, `WorkflowNodeMenu.tsx:112-182`） | 可视化绑定 ComfyUI 节点角色（提示词/图片/成品输出）及暴露给主画布的参数 | 不知道 | 多节点 ComfyUI JSON 无法决定画布上显示哪些滑块/输入槽，导致工作流不能作为可用模型出现在生成器 |
| Models · ModelWorkspacePage（单模型详情弹窗 `880×640`） | `ModelAdapterStatusSection` 按钮（去自定义输入/写请求脚本/自动适配/看进度）、`DesignSwitch` 启用模型、`NomiSelect` 模型类型、`ModelCapabilitySummary` 2 条入口行（输入规范 / 请求格式）、`<details>` 折叠内删除模型 `<button>`（`ModelSettingsWorkspacePages.tsx:253-346`, `ModelCapabilitySummary.tsx:27-94`） | 查看并调整单个模型的启停、媒体类型、输入能力合同、自定义 JS 请求脚本 | 不知道 | 遇到特殊模型报错或参数缺失时，无法单独重写请求脚本、改媒体分类或修输入槽位 |
| Models · CustomCallEditor | 源码 `<textarea>`、试跑提示词+参数表单+测试按钮、失败时「AI 修复」+「复制题面」、展开 AI 帮写资料输入+生成、展开自定义配置键值对增删改、展开安全说明、底部取消/恢复/保存（`CustomCallEditor.tsx:580-770`） | 为非标模型编写、调试与保存 JS 适配器脚本与安全变量 | 不知道 | 非标接口出现鉴权或轮询格式差异时无调试回放与 AI 协助修复通道 |
| Models · ModelCapabilityEditor | 默认模式单选 `<input type="radio">`、点行进单个模式编辑、「添加模式」、「恢复默认定义」、模式内（名称/描述/意图/Prompt 必选开关/隐藏接口字段、增删输入槽与参数及枚举选项）与保存按钮（`ModelCapabilityEditor.tsx:255-420`, `CapabilityModeEditor.tsx:55-788`） | 定义该模型支持的生成模式、参考图槽位数量与画布内建参数控件 | 不知道 | 画布节点参数区要么空无一物，要么缺少首尾帧/参考图槽位 |
| Models · AdapterVerification / IntegrationSelfCheckPanel | 单模型重试/改地址/改 Key/手动配置/反馈按钮、全局取消任务/全部重试/完成或后台运行按钮；`IntegrationSelfCheckPanel` 自检确认按钮（`AdapterVerificationScreen.tsx:235-322`, `IntegrationSelfCheckPanel.tsx:133-135`） | 追踪批量自动探测验证进度并就地修复失败项；确认外部 AI 写入模型的自检授权 | 不知道 | 批量接新模型遇到部分 401/404 时整批全灭不知原因，无法单独重试或转手动脚本 |
| Models · OnboardingWizard & Picker | 预设组（官方/常见中转/自定义）、供应商名称、BaseURL、「自定义」/「无 Key」开关、API Key 框、高级折叠（单连接代理、协议覆盖、自定义 Headers 增删）、保存连接；`ModelPickerScreen` 搜索/清空/全选/反选/单行复选/`NomiSelect` 类型/手填模型 ID 添加/`DecisionBar`（`OnboardingWizard.tsx:459-653`, `OnboardingWizardAdvancedFields.tsx:105-200`, `ModelPickerScreen.tsx:250-433`） | 接入自定义兼容网关并按模型筛选、定类型、入库 | 不知道 | 网关返回上百模型时无法筛选需要的模型，也无法手动补充列表里漏掉的私有模型 ID |
| Models · ModelUsagePage | 统计周期 `NomiSegmented`（7天/今天/30天）、明细失败重试 `<button>`、参考单价失败重试 `<button>`（`ModelSettingsWorkspacePages.tsx:605-633`） | 查看单供应商近期用量汇总与各模型公网参考单价 | 不知道 | 创作者无法复核近期模型消耗与不同模型单价对比 |
| AI (AI 策略) | 默认生成模型 2 行：`SettingsRow` + `NomiSelect`（图片/视频，`DefaultGenerationModelsSection.tsx:188-235`） | 设置画布与 Agent「Auto」默认选用的图片/视频模型（可搜索，含失效模型警告态） | 不知道 | 选 `Auto` 出图/出视频时不知道落到哪个模型，或模型退役后无法切回可用模型 |
| AI (AI 策略) | 条件「换成〈后继〉」`WorkbenchButton accent`（`DefaultGenerationModelsSection.tsx:222-231`） | 当默认模型已退役且有官方后继时，一键切换至后继模型 | 不知道 | 默认模型已停服时创作者每次点生成都报错却要手动去大列表里找替代品 |
| AI (AI 策略) | 条件「接入服务商」文字按钮 `<button>`（`DefaultGenerationModelsSection.tsx:242-249`） | 仅当当前无任何可用图片/视频模型时显示，跳转 `models` 首页 | 不知道 | 未接任何模型时在 AI 策略页只看到灰色不可选下拉框而无路可走 |
| AI (AI 策略) | 默认排序：首选服务商顺序列表每行上移/下移 `IconActionButton`（`VendorPreferenceOrderSection.tsx:47-97`） | 仅当 ≥2 家已配置供应商能跑同一模态时出现，决定同模型存在多家的优先级 | 不知道 | 同一模型同时接了官方和便宜中转站时，无法控制优先走哪家花钱 |
| AI (AI 策略) | 模型框显示与排序入口 `SettingsRow`（`ModelBoxOrderSection.tsx:76-82`） | 打开 `ModelBoxOrderSubpage` 全页子视图 | 不知道 | 模型列表过长时无法把常用模型置顶或隐藏不用的模型 |
| AI (AI 策略) · ModelBoxOrderSubpage | 返回 `SettingsPageHeader`、4 分类 `NomiSegmented`（对话/图片/视频/音频）、可见模型行「上移/下移/隐藏 `IconEye`」、已隐藏模型行「显示 `IconEyeOff`」（`ModelBoxOrderSection.tsx:148-248`） | 按模型类型整理画布与对话里的模型选择器顺序与可见性 | 不知道 | 常用模型永远沉在底部，已停用或不感兴趣的模型持续污染选择器 |
| AI (AI 策略) · 素材上传 | 「优先使用原图直传 / 减少不必要上传」`DesignSwitch`（`AiModelsSection.tsx:233-242`） | 控制发送参考图给模型时是否尽量减少上传中转 | 不知道 | 在有局域网/兼容模型时被迫每次重新上传大素材 |
| AI (AI 策略) · 素材上传 | 「禁止匿名公网图床 / 使用前询问」`DesignSwitch`（`AiModelsSection.tsx:244-253`） | 控制遇到必须公网 URL 的模型时是每次询问还是直接允许走匿名图床 | 不知道 | 保密商业素材可能在创作者不知情下自动上传到第三方公网图床 |
| AI (AI 策略) · 高级中转图床 | `<details>` 标题「高级」、接口 URL `<input>`、Token 密码 `<input>`、保存/清除 `WorkbenchButton sm`（`AiModelsSection.tsx:256-298`） | 配置用户自建的私有图床/上传中转服务以替代公共图床 | 不知道 | 对保密要求极高的团队即使关闭公网图床也无法运行需 URL 传参的视频模型 |
| Automation 自动化 | MCP 客户端行 `SettingsRow` × N（Claude Code / Codex / Cursor 等，按安装情况筛选或显示前 3 家）+ 通用 MCP 行 `SettingsRow`（`AutomationPermissionsSection.tsx:136-166`） | 全部点击打开 `mcp` 子页（**Bug**：所有行都调同一个 `openMcpManage()`，并未把所点客户端预选中进子页！） | 不知道 | 点「Codex (MCP)」进去却看到「Claude Code」，增加误配风险 |
| Automation 自动化 | 系统通知 `DesignSwitch`（`AutomationPermissionsSection.tsx:177-187`） | 控制 Nomi 是否在后台任务需人工决定或完成时发系统级通知 | 不知道 | 切走窗口跑长时间视频生成时收不到提醒，或被高频弹窗轰炸 |
| Automation · MCP 子页 | `SettingsPageHeader` 返回、升级迁移提示（`McpMigrationPrompt`：延后/确认/重试）、检测宿主 `DesignSegmentedControl`、`AssistantStatusBox`（主安装/修复按钮、撤销+确认/取消、复制配置、重写配置、连通测试）、受信任自动发起 `DesignSwitch`、「让 AI 编程助手替你配模型」指路按钮（`nomi-open-settings{tab:'models'}`）、通用客户端复制+文档指南（`ConnectAssistantCard.tsx:486-557`, `AssistantStatusBox.tsx:122-180`, `McpMigrationPrompt.tsx:41-92`） | 把 Nomi 暴露为 MCP Server 给外部 AI 客户端，并授权是否允许其免确认直接发起制作 | 不知道 | 无法将 Nomi 接进外部编程助手，或不知道连接配置已损坏时无测试/一键重写手段 |
| File 文件 | 项目位置路径只读展示框 + 更改位置 `DesignButton filled` + 在 Finder/Explorer 显示 `DesignButton default` + 条件重置默认 `DesignButton subtle`（`ProjectLocationSection.tsx:107-144`） | 修改、定位或恢复全局项目工程默认存放目录 | 不知道 | 系统盘爆满时无法把大视频工程搬到外接盘或同步盘 |
| File 文件 | 云同步设置展开 `<button>` + 微力同步/坚果云外链 `<a>` + 绿框「检查目录」`<button>`（`ProjectLocationSection.tsx:155-201`） | 展开 3 步多端同步指南并校验当前项目目录的读写与同步兼容性 | 不知道 | 多台电脑协作时项目目录放错或只读，导致工程损坏或找不到文件 |
| About 关于 | 检查更新 / 查看更新 / 重试 `WorkbenchButton`（`AboutSection.tsx:123-190`） | 按版本状态检查应用更新、重试报错或打开更新弹窗 | 不知道 | 无法手动触发升级或排查更新检测失败原因 |
| About 关于 | 「上手指引 / 引导清单」`SettingsRow`（含进度 `StatusBadge`，`AboutSection.tsx:90-101`） | 进入内嵌 `onboarding` 视图，展示 `OnboardingChecklistSection`（4 步清单：可点击「接入模型」直跳 `ApimartConnectPage`、点「完整手册」发 `nomi-open-handbook`、点「关闭/不再显示」`OnboardingChecklist.tsx:78-110`） | 不知道 | 首页关掉上手引导后彻底找不回 4 步进度与入口 |
| About 关于 | 「使用手册」`SettingsRow`（`AboutSection.tsx:102-110`） | 触发 `nomi-open-handbook` 并关闭设置窗 | 不知道 | 老手或新人在设置里找不到完整产品手册 |
| About 关于 | 「反馈与分享」`SettingsRow` -> 内嵌 `FeedbackShareContent`（首页2张大 `ActionRow`、Share 复制推荐语+官网/GitHub、Feedback 清单「查看」/包含对话内容勾选 `DesignCheckbox`/描述 `DesignTextInput`/发送 `DesignButton`）（`AboutSection.tsx:111-116`, `FeedbackShareContent.tsx:89-166`, `FeedbackReportCard.tsx:226-314`） | 上报带脱敏诊断清单的问题或复制带文案的分享卡片 | 不知道 | 遇到非崩溃性体验问题时缺少规范的带上下文上报与分享入口 |

---

## 2. Design System 硬伤对照扫描（共 27 条实锤，均含精确 `文件:行` + 源码 + `nomi-design-system.md` 条款）

| # | 位置 (`文件:行`) | 违规代码 / 现象 | 违反的 `docs/design/nomi-design-system.md` 条款 |
| :--- | :--- | :--- | :--- |
| 1 | `src/workbench/settings/TelemetrySection.tsx:69-76` | 使用原生 `<input type="checkbox" ... className="size-4 accent-nomi-accent" />` | **§3.4 表单 forms**：应统一使用 `DesignSwitch` / `DesignCheckbox`（Mantine-backed 一致风格）；且同页上方 `ScreenshotHotkeySection` / `AttentionSoundSection` 全部使用 `DesignSwitch` |
| 2 | `src/workbench/settings/TelemetrySection.tsx:88-90` 与 `DiagnosticsBundleSection.tsx:43,57-60` | `DiagnosticsBundleSection` line 58 直接复用 `t('settings.general.telemetry.detailSummary')` 作为 summary，且把 `contentNotice` 同时塞在 `<p title={...}>`（line 43）和 `<details>` 内部（line 59），字号还不一致（`Telemetry` 用 `text-caption`，`Diagnostics` 用 `text-micro`） | **§1.5.2 规则 5**（同一屏不写重复说明文案）& **§2.3**（同级展开区字阶一致性） |
| 3 | `src/workbench/settings/SettingsDialog.tsx:263,272,312,322,345,365,375` | 大量非 4 倍数间距：`gap-0.5` (2px)、`gap-2.5` (10px)、`py-3.5` (14px)、`p-0.5` (2px)、`px-2.5` (10px) | **§0 核心原则**（「间距用 4 的倍数」）& **§2.2 间距**（「只用 4 的倍数（4 / 8 / 12 / 16 / 24）」） |
| 4 | `src/workbench/settings/SettingsPrimitives.tsx:46,99,102,184` | 全局原语本身就违背 4 倍数基线：`gap-2.5` (10px)、`space-y-1.5` (6px)、`px-0.5` (2px)、`px-3.5 py-2.5` (14px / 10px) | **§2.2 间距**（4 的倍数） |
| 5 | `src/workbench/settings/SettingsDialog.tsx:312` vs `SettingsDialog.tsx:408`、`AiModelsSection.tsx:187`、`AutomationPermissionsSection.tsx:129`、`AboutSection.tsx:66`、`ModelSettingsHome.tsx:150` | `general` 内容区用 `space-y-3 px-5 py-3.5`，而其余 5 个主 Tab 全用 `p-5`（`space-y-5` 或 `space-y-4`），导致切页时首行卡片垂直跳动 | **§1.5 / §2.2 布局一致性**（同类页面容器边距不统一） |
| 6 | `SettingsDialog.tsx:337` vs `SettingsDialog.tsx:368` vs `CanvasGestureSection.tsx:42` vs `ModelBoxOrderSection.tsx:158` vs `AiAssistedOnboardingCard.tsx:119` | 同是分段切换器，竟有 4 种实现：`UnstyledButton`（外观）、原生 `<button>`（语言）、原生 `<button role="radio">`（画布手势，且父行用 `py-2` 不同于 `SettingsRow` 的 `py-2.5`）、`NomiSegmented`（模型框/用量）、`DesignSegmentedControl`（AI 助手/MCP） | **§3.4** & **§10 代码层检查**（双源实现与原生按钮逃逸） |
| 7 | `SettingsDialog.tsx:266,368`、`CanvasGestureSection.tsx:42`、`ScreenshotHotkeySection.tsx:80,120`、`DefaultGenerationModelsSection.tsx:242`、`ProjectLocationSection.tsx:155,194`、`TikhubConnectorCard.tsx:83,111,277,285`、`ModelSettingsHome.tsx:176,242`、`ModelAccountCard.tsx:51,83` 等 25+ 处 | 在设置页与模型子页里手写原生 `<button>`（并自拼圆角/边框/hover），绕过 `DesignButton` / `IconActionButton` | **§1.8.3 / §10 检查门岗**（原生 `<button>` 绕过设计原子，破坏统一禁用/焦点/尺寸档位） |
| 8 | `AboutSection.tsx:157,174,189`、`AiModelsSection.tsx:289,292`、`DefaultGenerationModelsSection.tsx:223`、`ModelAccountCard.tsx:64,65`、`ApimartConnectPage.tsx:318,447` | 在「设置 / 模型管理」领域混入 `WorkbenchButton` / `WorkbenchIconButton` / `WorkbenchMenu`，与同页或邻页的 `DesignButton` / `IconActionButton` 并存 | **§3.2 何时用 Design\* vs Workbench\***（「进入 stats / 设置 / 模型管理 → Design\* (Mantine 一致)；进入 workbench / canvas / sidebar → Workbench\*」） |
| 9 | `AttentionSoundSection.tsx:61` (`xs` 28px) vs `ProjectLocationSection.tsx:115` (`sm`/default 32px) vs `ConnectionWorkspacePage.tsx:113` & `ModelAdapterStatusSection.tsx:140,152` (`size="md"` 36px) vs 原生 `<button className="h-7|h-8|h-9">` | 同为设置内常规操作按钮，跨页（甚至同页如 `AiModelsSection` `NomiSelect` vs `WorkbenchButton sm`）出现 24 / 28 / 32 / 36px 四种高度 | **§1.10 规则 1 Single Size Tier Per Bar** & **§3.2** |
| 10 | `ScreenshotHotkeySection.tsx:106,117,125`、`TelemetrySection.tsx:93,109`、`ModelAccountCard.tsx:76,83`、`TikhubConnectorCard.tsx:96,235`、`NetworkSection.tsx:159`、`AiAssistedOnboardingCard.tsx:148,169,213`、`ModelCapabilitySummary.tsx:24`、`ModelAdapterStatusSection.tsx:43,46,151,156`、`ModelCatalogNotices.tsx:213,224`、`ComfyuiLocalCard.tsx:290,293,300,315,359,372,402,409`、`LocalModelCard.tsx:155,162,168,183,206,233,251,259,272,290`、`FeedbackShareContent.tsx:98,110,116,129,141,152,153,161` | 超过 30 处 Tabler 图标使用 `ICON_TIERS`（`13/1.8`, `16/2`, `18/1.8`, `24/1.5`）之外的非法 `size`/`stroke`（`11`, `12`, `14`, `15`, `17`, `19`, `26`；`stroke=1.6/1.7/2.4` 或漏传 `stroke`） | **§6 图标档位（ICON_TIERS）** & **§0**（「Icons 只用 4 档」） |
| 11 | `ModelSettingsWorkspacePages.tsx:66` (`IconArrowLeft size={16} stroke={1.8}`) & `ModelSettingsPageSurface.tsx:32` (`size={16} stroke={1.8}`) vs `SettingsPrimitives.tsx:59` (`ICON_TIERS.tool` = `16/2`)；以及 `ModelSettingsDetailDialog.tsx:129` (`<IconX size={16} stroke={1.8} />`) | 同为子页返回键和弹窗关闭键，笔触粗细不统一 | **§6 ICON_TIERS**（tool 档应为 `size={16} stroke={2}`，bar 档应为 `18/1.8`） |
| 12 | `ComfyuiLocalCard.tsx:409`、`ComfyuiPresetSection.tsx:212`、`LocalModelCard.tsx:251,290` | 手写 `<IconRefresh ... className={checking ? 'animate-spin' : undefined} />` 当作加载指示器 | **§3.9.1 `NomiLoadingMark`**（「全仓唯一的加载动画 —— 别自己用 `IconLoader2`+`animate-spin`」） |
| 13 | `DreaminaMemberCard.tsx:124` (`IconMovie`)、`CodexLocalImageCard.tsx:65` (`IconSparkles`)、`AntigravityConnectionCard.tsx:58` (`IconSparkles`)、`ComfyuiLocalCard.tsx:263` (`IconServerBolt`)、`LocalModelCard.tsx:191` (`IconServerBolt`) | 这些「真实外部品牌 / 本地引擎」卡在 `OtherConnectionWays` 行中用官方 Logo（`VENDOR_LOGOS.comfyui` / `ollama`），进详情卡头却退回普通 Tabler 图标；Dreamina / Codex / Antigravity 缺 Tier A 官方品牌图标 | **§6 三层图标与品牌徽标规则（Tier A 真实外部实体必须用官方品牌图）** |
| 14 | `FeedbackShareContent.tsx:40` (`ActionRow` `size-9 rounded-nomi-sm bg-nomi-accent-soft text-nomi-accent`)、`KnownVendorKeyConnectPage.tsx:213` (`size-7 rounded-nomi-sm bg-nomi-accent-soft text-nomi-accent`)、`OnboardingWizard.tsx:431` (`size-7 ... bg-nomi-accent-soft text-nomi-accent`)、`IntegrationSelfCheckPanel.tsx:94` (`size-8 ... bg-nomi-accent-soft`) | 普通说明/引导动作块外包一层装饰性淡彩底色方框（`bg-nomi-accent-soft`）放 Tabler 图标 | **§6 Tier C 禁止装饰性图标套壳**（`SettingsRedesign` 特别重申不得对非品牌项加淡彩框） |
| 15 | `SettingsDialog.tsx:55` (`IconLock` = Automation 页签)、`ConnectAssistantCard.tsx:515` (`IconLock` = 可信发起方行)、`IntegrationSelfCheckPanel.tsx:95` (`IconLock` = 自检授权弹窗) + `LocalModelCard.tsx:155` (`IconRobot` = 支持 Agent 标签，与外部 MCP 助手徽标撞车) | 同一个视觉图标承担多个不同语义对象，造成概念混淆 | **§6 图标语义唯一性**（一个语义一个图标，不与外部 AI 助手或 Tab 图标撞车） |
| 16 | `ModelEnableEditor.tsx:235` (`IconEye` / `IconEyeOff` 控制模型 `enabled` 启停) vs `ModelBoxOrderSection.tsx:211,244` (`IconEye` / `IconEyeOff` 控制在模型框「隐藏/显示」) | 两处用完全相同的眼睛图标分别操作「连接内启停模型」与「UI 模型框隐藏」，创作者极易把两套开关搞混 | **§1.5 一功能一家 / 语义自洽** & **§6 图标语义撞车** |
| 17 | `ModelAdapterStatusSection.tsx:22` (`bg-[color-mix(in_oklch,var(--nomi-warning)_9%,var(--nomi-paper))]`)、`AdapterTaskWorkspace.tsx:53` (`bg-[color-mix(...)]` + `text-[color:var(--nomi-warning)]`)、`AdapterVerificationScreen.tsx:169` & `CustomCallEditor.tsx:520` (`color-mix(in_srgb,...)`)、`CustomCallEditor.tsx:729`、`ModelPickerScreen.tsx:318` | 硬写 `color-mix` / `[color:...]`（甚至混用 `in_srgb` 而非 `in_oklch`），不用语义 `-soft` / `-ink` token | **§2.1.2b / §2.1.6**（必须用语义 token，禁止手写颜色与非 `oklch` 混合） |
| 18 | `ProjectLocationSection.tsx:190,196`、`FoldableModelCard.tsx:114`、`CustomVendorManage.tsx:245,246`、`ApimartStatusNotice.tsx:15`、`ComfyuiPresetSection.tsx:148,220`、`AdapterTaskWorkspace.tsx:54`、`AdapterVerificationScreen.tsx:36,295` | 在 `-soft` 浅底上直接放 `text-workbench-success` / `text-workbench-danger` / `[var(--workbench-danger-soft)]` 而未用 `-ink` 高对比前景色 | **§2.1.2b / §2.1.5 对比度**（基色在 `-soft` 上对比度约 4.25–4.51，低于 WCAG AA 4.5，正文必须配 `-ink` 变体） |
| 19 | `TikhubConnectorCard.tsx:119` & `NetworkSection.tsx:181` (`shadow-[0_0_0_1px_var(--nomi-line)]`) | 绕过设计系统阴影/描边 token 自写 CSS shadow | **§2.1 / §2.2 Token-only** |
| 20 | `AiModelsSection.tsx:273,285`、`TikhubConnectorCard.tsx:259`、`NetworkSection.tsx:200`、`AddComfyuiInstanceButton.tsx:84,90`、`CustomVendorManage.tsx:179`、`VendorBaseUrlField.tsx:114`、`ModelEnableEditor.tsx:103`、`KnownVendorCredentialForm.tsx:88`、`ApimartConnectPage.tsx:288,337,369,384,439`、`ApimartFineprintPopover.tsx:83`、`CustomCallEditor.tsx:48`、`ComfyuiLocalCard.tsx:229`、`ComfyuiTemplateLibrary.tsx:155`、`ComfyuiWorkflowImportPanel.tsx:403,583,599`、`ComfyuiWorkflowSettingsPage.tsx:440`、`WorkflowSidebar.tsx:154`、`WorkflowCanvasPreview.tsx:132,197` | 大量输入与按钮自带 `outline-none focus:border-nomi-ink-40` 或手写 `focus-visible:outline` | **§8 焦点环**（「全局统一接管，不要在组件单独加 `focus:outline-none` 或另一份焦点环」） |
| 21 | `ModelBoxOrderSection.tsx:51-52` (`max-w-[76px]`, `py-[1px]`)、`ModelEnableEditor.tsx:189,227,295` (`w-[18px] h-[18px]`, `w-[22px] h-[22px]`, `right-[1px] top-[1px] size-[6px]`)、`TikhubConnectorCard.tsx:91,281` / `NetworkSection.tsx:151` / `VendorOnboardCard.tsx:198` / `CustomVendorManage.tsx:202` (`py-[3px]`)、`ApimartConnectPage.tsx:210,292` (`leading-[36px]`, `size-[18px]`)、`WorkflowNodeCard.tsx:51` (`leading-[15px]`) | 大量随意 `px` 宽高、微调 padding 与任意行高 | **§2.2 间距 / §2.3 字阶**（Token-only，禁止任意 px 尺寸） |
| 22 | `AdapterVerificationScreen.tsx:102,107,159,231,291,295,299,303`、`OnboardingWizard.tsx:421,502`、`OnboardingWizardAdvancedFields.tsx:108,121,151,163`、`ModelPickerScreen.tsx:210,234,264,282,289,305,318,361,418`、`OnboardingWizardResult.tsx:30,31,43,44,45` | 使用 Mantine `<Text size="xs|sm|md">`（在 `nomiTheme.ts` 里 `xs=11px, sm=12px, md=13px`），与 Tailwind `text-caption (12px)` / `text-body-sm (13px)` / `text-body (14px)` 阶梯错位 | **§2.3 字阶**（统一使用 Tailwind 设计字阶，避免与 Mantine `<Text size>` 混用产生 11/12/13px 错档） |
| 23 | `SettingsPrimitives.tsx:46` (`SettingsPageHeader` `h2 text-body 14px` + `text-caption 12px` + `px-5 pr-14`) vs `ModelSettingsWorkspacePages.tsx:58` (`ModelSettingsPageHeader` `h2 text-body-sm 13px` + `text-micro 11px` + `px-3 sm:px-4`) vs `ModelSettingsPageSurface.tsx:25` (第三套原始 `<header>`)；另 `SettingsDialog.tsx:295` 用脆弱后代选择器强加 `pr-14`；`FeedbackShareContent.tsx:92-102` 在 `SettingsPageHeader` 下方又多渲染一行「‹ 反馈与分享」+ 第二个 `<h2>` | 模型各页面存在 **3 套不统一的 PageHeader**，从「模型首页」点进「连接详情/用量」时标题瞬间缩小、左右内边距跳变；About › 反馈页内出现双返回键与双标题 | **§1.5 结构清晰 / 同一组件单源** & **§1.10 / §2.3** |
| 24 | `SettingsPrimitives.tsx:104` (`h3 text-caption font-medium text-nomi-ink-60`) vs `AiModelsSection.tsx:211` (`strong text-body-sm`) vs `ModelSettingsWorkspacePages.tsx:277` (`h3 text-body-sm font-semibold`) vs `607,623` (`h3 text-caption font-semibold`) vs `TikhubConnectorCard.tsx:227` (`h3 text-body`) vs `NetworkSection.tsx:146` (`text-micro font-semibold`)；且 `ModelBoxOrderSection.tsx:76-78` 出现组标题与唯一行标题完全重复（「模型框显示与排序」连写两次） | 分组标题层级 5 种写法并存，且存在重复标题噪音 | **§1.5.2 规则 5**（不重复文字）& **§2.3 标题字阶一致性** |
| 25 | `AutomationPermissionsSection.tsx:139-155` | 首页所有 MCP 客户端行（Claude Code / Codex / Cursor）副标题写着同一句 `hint`，且点击任何一行都无参数调用 `openMcpManage()`（`ConnectAssistantCard` 始终默认停在第一个已安装宿主，不跟随用户点击的客户端） | **§1.6 可点即有效 / 符合直觉预期** & **§1.5.2 规则 5**（重复无信息量副标题） |
| 26 | **窄窗溢出/裁切风险（800×600 与 700×720）**：<br>① `SettingsDialog.tsx:258` 硬写 `h-[600px] max-h-full`（`SettingsRedesign.board.json` 记录的 `h-[min(600px,calc(100svh-64px))]` 未落地！）；`ModelSettingsDetailDialog.tsx:105,114` 硬写 `size={880}` 与 `h-[640px]`，在 `700×720` 窗口下宽超 700 且高逼近视口；<br>② `ModelAccountCard.tsx:73,81` 的 `<dl className="grid grid-cols-[auto_auto_auto] ... [&_dd]:whitespace-nowrap">` + `runs · Usage & prices >` 在 `700×720`（右侧内容约 480px）下因强制不换行会撑爆或被裁切；<br>③ `AttentionSoundSection.tsx:55-72` 右侧 3 个按钮 + Switch 无 `flex-wrap`，EN 长文案下会把左侧标题挤成窄柱；<br>④ `DefaultGenerationModelsSection.tsx:188-234` 右侧 `NomiSelect` 触发器在窄窗会把左列挤窄，且 `SettingsRow` line 161 对 `title` 强行 `truncate`；<br>⑤ `ModelBoxOrderSection.tsx:157-167`（`NomiSegmented` 4 项带计数 + 右侧提示）与 `ProjectLocationSection.tsx:189`（绿条无 `flex-wrap`）在 480px 内容宽下易挤压折行错乱 | 硬编码尺寸与不换行 Flex/Grid 在 `700×720` 或长英文下存在裁切、挤扁风险 | **§8 窄窗响应式与防溢出约束** |
| 27 | `AiModelsSection.tsx:256-259`（`<details data-settings-custom-relay>` 文案直接复用 `settings.modelsHome.advanced`「高级」，不说明是自定义上传中转）与 `IntegrationSelfCheckPanel.tsx:88-92`（在 `SettingsDialog` 的 `role="dialog"` 内部再嵌套一层 `role="dialog" aria-modal="true"`） | 折叠区标题语义模糊；ARIA 弹窗角色嵌套违规 | **§1.5 语义自解释** & 无障碍弹窗规范 |

---

## 3. 历史 Boards、O-loop 与待排任务审计

### A. 历史 Design Boards（`docs/design/boards/`）

1. **`2026-11-29-settings-redesign/SettingsRedesign.board.json`**（`stage: "built"`，Option S-A v2）
   - **保持有效**：
     - 保留 6 页签并重排顺序为 `general → models → ai → automation → file → about`，保持深链兼容（已落地于 `SettingsDialog.tsx:51-58`；但遗留 `normalizeSettingsInitialTab` 缺省仍回落到 `'file'` 的 bug）。
     - 固定 `800×600px` 外壳（`Δheight === 0px`），取代早先 `ModelSurfaces` 的 360–560px 动态高度。*偏差*：board 记录 `h-[min(600px,calc(100svh-64px))]`，实际代码是 `h-[600px] max-h-full`。
     - 默认生成模型收成 **2 行**（`image` / `video`），删掉无消费方的分场景 4 格与拆镜（用户 12-05 拍板）。*注*：`SettingsRedesign.board.json:234` 元素描述仍残留 `（图片/视频/音频；...）` 过时字样，以实际 2 行代码为准。
     - Tier A/B/C 图标与品牌徽标规则（原则成立，但 `DreaminaMemberCard`、`CodexLocalImageCard`、`AntigravityConnectionCard`、`FeedbackShareContent`、`CustomVendorCard` 等多处未守住，见上文扫描）。
     - 删除阻塞式「测试连接 / 继续验证」（D-1117）与 `SplashIntro` / 重看简介（Q18），`OnboardingChecklist` 收进 `About`。
   - **待闭环**：`approval.canvas` 明注样张仍标 `exploration，待视觉拍板`，正对应本轮 Part 1 普查与随后视觉打磨。

2. **`2026-11-07-model-surfaces/ModelSurfaces.board.json`**（`stage: "explored"`）
   - **已作废 / 被替代**：
     - `settings.frame-height`（360–560px 动态框）已被 `SettingsRedesign/settings.fixed-frame`（固定 800×600）替代。
     - `policy.defaults` 4 行「与上次相同」+ `Q5` 已被 `AutoModel` SG-1/SG-2 替代。
     - `cost.batch-card`、`picker.params-chip`、`picker.draft-row` 已被后续专版取代。
   - **仍有效（需在打磨中保住核心信息）**：
     - `settings.account-card` & `settings.account-menu`（3 列余额/Key配额/7日用量 + `Usage & prices >` + 钥匙串与尾号 + 刷新 + `⋯` 菜单）；注意 3 列在 700×720 下存在横向溢出隐患。
     - `settings.connect-entry`（新装首屏仅高亮 APIMart 入口，不摊 KIE/CLI）、`settings.ai-onboard-row`（单一折叠行）、`settings.other-ways.*`、`settings.legacy-group` + `settings.legacy-banner`、`settings.usage-page`。
     - `policy.model-box`（把「显示/隐藏与排序」迁至 AI 策略，保留 `text/image/video/audio` 4 栏；注意 `ModelEnableEditor` 仍用眼睛图标控启停，需理顺视觉区分）、`policy.vendor-order`、`policy.upload` & `policy.relay-advanced`。

3. **`2026-11-17-model-connection-status/ModelConnectionStatus.board.json`**（`stage: "built"`）
   - **更新/部分替代**：原板中 `"Not verified"（未验证）` 绿点方案已被次日开始的 D-1117 彻底删除验证态替代；目前仅剩 `ModelStatusMark` 单源投影（`N 个可用` / `需设置` / `配置中` / `已停用` / `待确认`），401/403 直接拒存且不覆写旧 Key。仅 `detail.badge.all-failed`（「N 个需设置」）标注了「未拍板，等用户看真截图」。

4. **`2026-11-27-auto-model/AutoModel.board.json`**（`stage: "built"`）
   - **全部 4 条拍板保持有效**（SG-1 两行 `image`/`video`、SG-2 `Auto · 实际模型名`、SG-3 旧 4 行默认平滑归零回 Auto、SG-4 Agent 气泡只指路设置 › AI 策略；`#1796` 已再删拆镜行巩固为 2 行）。

### B. `#1834` O-loop 隐私设置改版（`docs/design/boards/2026-12-07/`）

- 核对文件：`preview/o-loop-privacy-settings.png`、`source/o-loop-copy.md`、`docs/plan/2026-12-05-o-loop-observability-standard.md`：
  - 当前 `TelemetrySection.tsx` 只有一个原生 checkbox + 一行简介 + `<details>` + 摘要/删除；#1804/G3 计划把它改为：`SettingsGroup` 内放 **2 个 `DesignSwitch` 行**（`基础使用数据` + `Agent 对话内容`；关掉前者会一并关停并禁用后者）+ **4 条透明说明行**（`不收` / `开着有用` / `绝不做` / `关掉以后`）+ 现有「查看待发 / 已发摘要」/「删除全部」+ `导出诊断包`。
  - 样张底部的显式协作成交说明：**「整个设置栏的行距、对齐、按钮档位以伙伴在做的设置栏方案为准，这里只定这一块装什么。」** —— 必须将这 2 个 Switch + 4 条披露纳为 Part 2 视觉重构的通用页隐私区定稿输入，不能各画一套行距与按钮大小。

### C. 待排任务（`T-6`、`UX-A9`、`UX-A10`）

1. **`T-6a` (`docs/plan/2026-11-24-t6a-settings-models-and-policy.md`, `0.25-cut-checklist.md` #1.1)**：已通过 `#1665`、`#1753`、`#1761`（S-A v2）、`#1767`、`#1788` 及 `#1796` 合入 `main`，功能范围已到位，当前缺口集中在布局一致性与视觉打磨。
2. **`T-6` (Agent 思考档位, `0.25-cut-checklist.md` #3.4b)**：已做在对话区模型选择按钮内，不占用设置栏。
3. **`UX-A9` (`docs/plan/2026-11-28-ux-simple-audit-phase1.md:143`)**：其中涉及设置链路的一项是「`ApimartConnectPage` 粘贴自动去空白与 `Bearer ` 前缀」。实读 `src/ui/onboarding/useApimartVerification.ts:36` 确认当前仅做了 `raw?.trim()`，**尚未剥除 `Bearer `**（在排，待补，不阻断设置主栏架构但应纳入登录入口顺手打磨）。
4. **`UX-A10` (`docs/plan/2026-11-28-ux-simple-audit-phase1.md:144`)**：
   - 子项 `U-07`（通用页顶置外观+语言并改外观为分段控件）**已由 `SettingsRedesign`（`#1761`）解决**（`SettingsDialog.tsx:314-387`）。
   - 子项 `U-03`（统一新手 4 步指引命名：当前混用「上手引导 / 上手清单 / 新手引导 / 使用手册」）**尚未统一**：`AboutSection.tsx` 仍用 `settings.about.onboardingRowTitle`，而 `OnboardingChecklist.tsx:42` 用 `onboarding.panelLabel`，需要在本轮文案/结构规范中统一。

---

## 4. 竞品参考检查（`docs/design/peers.json`）

`docs/design/peers.json` 共收录 11 个竞品，其中 **7 个** `surfaces` 字段显式包含 `"settings"`（另 4 个 Lovart、扣子、Seedance、Midjourney 未列 `"settings"`）：

| 竞品 | 公开文档 / Changelog 可核信息汇总（`search_web` + 仓内引用） | Part 1 报告中需标明需真机/登录后补截图或进一步采集项 |
| :--- | :--- | :--- |
| **ComfyUI** | 公开文档 `docs.comfy.org/interface/settings` 明确呈现：固定弹窗（`Ctrl/Cmd + ,` 或齿轮图标）采用「左侧分类导航（Comfy / Appearance / LiteGraph / Node Preferences / Error System / About）+ 顶部实时搜索过滤 + 右侧滚动分组 + 左标签右控件」单栏高密度行结构；设置落盘本地 JSON | 需本机安装/启动 ComfyUI 桌面或 Web 端截取真实英文/中文弹窗界面与窄屏表现 |
| **剪映 (CapCut)** | 公开帮助与教程（`capcut.com/resource/capcut-desktop-settings`）显示桌面端拆分 **全局设置**（通用/语言/更新/右键集成、草稿与缓存位置、编辑默认时长、性能与硬件加速/代理、快捷键）与 **工程设置**（分辨率/FPS/色彩空间），多入口齿轮打开统一左导航设置弹窗 | 实际桌面端设置弹窗需 macOS 录屏权限真机截图（对比分组行距、路径选择器与按键布局） |
| **TapNow** | 公开文档 `docs.tapnow.ai` 显示：区分 **Canvas Settings**（画布右下角齿轮：Agent 外观与规范、对齐吸附/网格/节点锁定、快捷键、AI 水印与语言）与 **Personal Account Settings**（右上角头像 › My Account › General Settings：语言/账号），积分 `Tapies` 与账单分开 tracking，生成前预览估算并在 Billing 结算 | In-app 弹窗样式与账号/账单页未公开完整高清界面，需登录账号后在浏览器实截 |
| **Runway** | 公开帮助中心 `help.runwayml.com` 显示明确拆分 **个人账号设置**（`app.runwayml.com/settings`：姓名/邮箱/密码/注销）与 **工作区设置**（左下角头像 › Workspace Settings：General / Members / Plans & Billing / Credit History & Invoices） | 完整工作区设置弹窗与 Plans & Billing 列表交互需登录后实截对比 |
| **LibTV (LiblibAI)** | `liblib.tv` / `liblib.art` 公开说明与更新公告显示：统一账号体系（「我的 › 账号设置」管理资料）、**多类型积分明细与扣费优先级设置**（支持用户配置优先消耗会员积分还是充值积分），以及官网独立 Feature Updates 版本更新记录 | 桌面端/网页端真实设置面板与积分扣费顺序设置页需登录后浏览器截图 |
| **即梦 (Dreamina)** | `dreamina.capcut.com` / `jimeng.jianying.com` 公开资料显示：无全局独立复杂设置弹窗，个人账号/会员等级/积分余额收口在右上角头像下拉与会员订阅页；偏好设置（模型版本、画幅、清晰度/模式）内联在生成工作区面板 | 账号下拉菜单、会员与积分明细弹窗需抖音/CapCut 登录后实截 |
| **可灵 (Kling AI)** | `app.klingai.com` / `kling.ai/quickstart` 公开资料显示：账号 ID、会员续费、剩余积分在侧边栏头像/会员页；水印开关与会员等级绑定，创作参数直接在工作台就地调整 | 工作台内账户与设置入口真实弹窗需登录后实截 |

> **给后续设计的三条直接信号**：
> 1. 需重点拉 `ComfyUI` 与 `CapCut` 的真机设置弹窗截图（与 Nomi 同样是本地重客户端 + 左侧导航 + 工程路径/缓存/快捷键/网络/关于结构）；
> 2. `Runway`、`TapNow`、`LibTV` 的清晰分层印证了「账户/消耗账单」与「画布/本地工作流偏好」的边界逻辑，其中 `LibTV` 的「扣费优先级设置」可直接对照审视 Nomi 的 `VendorPreferenceOrderSection`；
> 3. **立即修复建议（顺带发现的明确 Bug）**：`useSettingsDialogController.ts:22` 的 `normalizeSettingsInitialTab` 在未传 `tab` 时仍默认打开 `'file'` 而不是第 1 个页签 `'general'`，且 `AutomationPermissionsSection.tsx:152` 点击各 MCP 客户端行时未传目标客户端 key。
