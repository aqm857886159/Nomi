<p align="center">
  <a href="https://nomiaqm.com/">
    <img src="docs/assets/readme/zh/hero.webp" alt="Nomi：不收订阅费的商业级 AI 视频画布。Nomi 画布上六个已生成的镜头。" width="100%" />
  </a>
</p>

<h1 align="center">Nomi — 不收订阅费的商业级 AI 视频画布</h1>

<p align="center">
  接你自己的中转站、API Key 或本地 ComfyUI，从剧本到成片一站做完，钱只付给你选的模型渠道。<br />
  开源（AGPL-3.0-only）、本地优先，支持 macOS 和 Windows。
</p>

<p align="center">
  <a href="#下载"><b>下载</b></a> ·
  <a href="#你能用它做什么">v0.25.0 核心能力</a> ·
  <a href="#mcp-与开发者快速上手">MCP 与 CLI</a> ·
  <a href="https://nomiaqm.com/">官网</a> ·
  <a href="https://nomiaqm.com/features">全部功能</a> ·
  <a href="https://nomiaqm.com/models">模型库</a> ·
  <a href="https://nomiaqm.com/pricing">价格透明</a> ·
  <a href="https://nomiaqm.com/quickstart">快速上手</a> ·
  <a href="https://nomiaqm.com/docs">教程文档</a> ·
  <a href="https://github.com/aqm857886159/Nomi/releases">更新日志</a> ·
  <a href="https://atomgit.com/aqm857886159/Nomi">AtomGit 国内托管</a> ·
  <a href="https://pan.quark.cn/s/d3322c17e7b6">夸克网盘镜像</a> ·
  <a href="#社区">加入用户群</a> ·
  <a href="#团队合作">团队合作</a>
  <br />
  <a href="README.md">English</a> ·
  <a href="README.ja.md">日本語</a> ·
  <a href="README.ko.md">한국어</a> ·
  <a href="README.es.md">Español</a> ·
  <a href="README.fr.md">Français</a> ·
  <a href="README.de.md">Deutsch</a> ·
  <a href="README.pt-BR.md">Português</a> ·
  <a href="README.tr.md">Türkçe</a>
</p>

<p align="center">
  <a href="https://github.com/aqm857886159/Nomi/releases/latest"><img src="https://img.shields.io/github/v/release/aqm857886159/Nomi?label=release&color=1a1816" alt="最新版本" /></a>
  <a href="docs/release-notes/v0.25.0.md"><img src="https://img.shields.io/badge/v0.25.0-更新亮点-1a1816" alt="v0.25.0 更新亮点" /></a>
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows-1a1816" alt="平台" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0--only-1a1816" alt="许可证" /></a>
</p>

<p align="center">
  <a href="https://nomiaqm.com/?film=1#film"><b>▶ 观看 90 秒完整宣传片（01:30 · 有声完整版）</b></a> ·
  <a href="https://nomiaqm.com/assets/video/nomi-promo-zh.mp4">直接播放 MP4</a> ·
  <a href="https://nomiaqm.com/en/?film=1#film">English 90s film</a> (<a href="https://nomiaqm.com/assets/video/nomi-promo-en.mp4">MP4</a>)
</p>

<p align="center">
  <a href="https://nomiaqm.com/?film=1#film">
    <img src="docs/assets/nomi-overview-zh.gif" alt="Nomi v0.25.0 动态总览：同模型公开价对照、发送键旁单镜预估花费、画布工作流与时间轴" width="100%" />
  </a>
  <br />
  <sub><b>v0.25.0 一眼看懂</b> —— 点击观看 <a href="https://nomiaqm.com/?film=1#film">90 秒有声完整宣传片</a>，或 <a href="https://nomiaqm.com/assets/video/nomi-promo-zh.mp4">直接播放 MP4</a>。</sub>
</p>

## 一览

- **是什么：** 商业级桌面端 AI 视频画布。把故事拆成镜头，在 3D 导演台摆好站位和运镜，一镜一镜出关键帧和视频，排进多轨时间轴导出 MP4。
- **费用：** Nomi 本身免费 —— 不用注册 Nomi 账号，不收订阅费。接你自己的 API Key（BYOK）或按量充值渠道（如内置 APIMart），发送前直接看这一镜的预估花费，逐批确认后扣费（`spendConfirmGrant`），钱只付给你选的模型渠道。
- **120+ 模型与自由路由：** 内置 125 个视频、图片和音频模型，覆盖 Seedance 2.5、可灵 3.0 / 4.0、Veo 3.1、Wan 3.0、MiniMax H3 / H3 Max、MAGI-2、HappyWan、Nano Banana 3 & 2、GPT Image 2.6、Seedream 5.0 / 5.5、Suno V6；支持 APIMart、Kie.ai、火山方舟、魔搭社区、RunningHub，任意 OpenAI 兼容接口 / 中转站，以及一键导入本机或云端 ComfyUI 工作流。
- **Agent 与 MCP：** 画布内置 Agent 对话编排 + 本地 MCP 服务，让 Claude Code、Codex、Cursor、Claude Desktop、WorkBuddy 安全拆镜头、查项目与驱动生成，花钱与导出审批留在 Nomi 内确认。
- **本地优先与隐私透明：** 不用注册 Nomi 账号；项目文件夹、提示词和加密存储的 API Key 均保存在本地磁盘。基础匿名故障与健康诊断会在应用内先告知再发送（按所在地区默认开启或默认关闭），可随时在 **设置 → 通用 → 隐私与诊断** 一键关闭 —— API Key、你的文件、图片和视频绝不采集。
- **平台与许可证：** 支持 macOS（Apple 芯片和 Intel）和 Windows；自 2026-08-01 起采用 `AGPL-3.0-only`（v0.18.1 及以前版本继续适用 `Apache-2.0`）。
- **重名说明：** 这里的 Nomi 是 AI 视频软件，和 nomi.ai 的 AI 陪伴聊天产品没有关系。
- **官网全站导航：** [全部功能](https://nomiaqm.com/features) · [模型库](https://nomiaqm.com/models) · [提示词库](https://nomiaqm.com/prompts) · [技能库](https://nomiaqm.com/skills) · [价格透明](https://nomiaqm.com/pricing) · [常见问题](https://nomiaqm.com/faq) · [快速上手](https://nomiaqm.com/quickstart) · [教程文档](https://nomiaqm.com/docs) · [Release Notes](https://github.com/aqm857886159/Nomi/releases)（[v0.25.0 更新说明](docs/release-notes/v0.25.0.md) · [更新日志](CHANGELOG.md)）

## 下载

最新桌面安装包发布在 [GitHub Releases](https://github.com/aqm857886159/Nomi/releases/latest) —— 查看 [v0.25.0 完整更新说明](docs/release-notes/v0.25.0.md)。

| 系统 | 版本 | 下载 |
|---|---|---|
| macOS | Apple 芯片（`arm64`） | [Nomi-mac-arm64.dmg](https://github.com/aqm857886159/Nomi/releases/latest/download/Nomi-mac-arm64.dmg) |
| macOS | Intel（`x64`） | [Nomi-mac-intel.dmg](https://github.com/aqm857886159/Nomi/releases/latest/download/Nomi-mac-intel.dmg) |
| Windows | Windows 10 / 11 x64 | [Nomi-windows-setup.exe](https://github.com/aqm857886159/Nomi/releases/latest/download/Nomi-windows-setup.exe) |

> 🇨🇳 **国内下载与源码镜像：** [AtomGit 国内托管](https://atomgit.com/aqm857886159/Nomi) · [夸克网盘镜像](https://pan.quark.cn/s/d3322c17e7b6)。GitHub 打不开或下载慢时可优先使用上述国内通道；最新版本以 [GitHub Releases](https://github.com/aqm857886159/Nomi/releases/latest) 和 [官网](https://nomiaqm.com/) 为准。

暂时没有 Linux、Windows arm64 和 macOS 通用版安装包。

<details>
<summary><b>macOS 第一次打开</b></summary>

当前 macOS 安装包**没有使用 Apple Developer ID 签名，也没有经过 Apple 公证**，第一次打开可能被系统拦截。请只用上面表格或 Nomi 官网、GitHub 官方仓库里的下载链接。

1. 下载对应的 DMG，双击打开，在弹出的窗口里把 Nomi 拖到“应用程序”上。
2. 从“应用程序”打开 Nomi。如果提示“未打开“Nomi””，点“完成”，再打开“系统设置”→“隐私与安全性”，往下找到“安全性”，在 Nomi 那条提示旁点“仍要打开”并确认。macOS 15 起，右键 →“打开”已经过不了这道提示；macOS 14 及更早仍然可以。

只有在 macOS 提示 Nomi“已损坏”时，先确认安装包来自 Nomi 官方链接，再运行：

```bash
xattr -dr com.apple.quarantine "/Applications/Nomi.app"
```

不要全局关闭 Gatekeeper。更新时下载新的 DMG，先退出 Nomi，再把新的 Nomi 拖到“应用程序”上，选择“替换”。
</details>

<details>
<summary><b>Windows 第一次打开</b></summary>

安装包暂时没有 Authenticode 签名。在 SmartScreen 提示里点“更多信息”→“仍要运行”。
</details>

## 快速上手

1. **接一个模型。** 选内置的 APIMart，贴一个 Key 就能用；也可以接你自己的中转站、OpenAI 兼容接口，或本机 / 云端 ComfyUI。懒得自己弄？把《[让你的 AI 帮你接入 Nomi](docs/integrate-with-your-agent.md)》丢给 Claude Code 或 Codex。
2. **说你想拍什么。** 直接在 Agent 面板里说，或者从分镜表里的一段故事开始。
3. **挑片、排片、导出。** 留下满意的版本，排好时间轴，导出 MP4。

> **说明：** APIMart 的链接带推荐码。你永远用自己的 Key、直接付钱给模型渠道；Nomi 不代理、不转售任何模型调用，每一家都能换成你自己的接口。

更多：[快速上手](https://nomiaqm.com/quickstart) · [全部功能](https://nomiaqm.com/features) · [模型库](https://nomiaqm.com/models) · [提示词库](https://nomiaqm.com/prompts) · [技能库](https://nomiaqm.com/skills) · [价格透明](https://nomiaqm.com/pricing) · [常见问题](https://nomiaqm.com/faq) · [B 站视频教程](https://www.bilibili.com/video/BV1Lf8b6nEjf/) · [对话式接入模型](docs/guide/conversational-model-integration.md) · [用户指南](docs/user-guide.md) · [供应商](docs/provider-integration.md)

## 赞助商

赞助商帮 Nomi 保持免费和开源。赞助不会换来默认推荐或强制线路：接哪家由你自己选，用你自己的 Key，钱直接付给它。[想出现在这里？](#社区)

<table>
<tr>
<td width="128" align="center"><a href="https://www.runninghub.ai/call-api?source=github"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/sponsors/runninghub-logo-dark.png" /><img src="docs/media/sponsors/runninghub-logo-light.png" alt="RunningHub API" width="96" /></picture></a></td>
<td><b><a href="https://www.runninghub.ai/call-api?source=github">RunningHub API</a></b> —— 单一接口接入 400+ 主流大模型（Seedance、可灵、MiniMax、Nano Banana、Veo 等，8000+ 版本），高并发、按需弹性计费、支持免费 API 测试。Nomi 已内置 RunningHub 接入选项，填入你自己的企业级-共享 API Key 即可选用。<b><a href="https://www.runninghub.ai/call-api?source=github">免费测试 API →</a></b>（折扣与测试联系：<a href="mailto:zhenyuedong@haima.me">zhenyuedong@haima.me</a>）。感谢 RunningHub 赞助 Nomi！</td>
</tr>
<tr>
<td width="128" align="center"><a href="https://metaso.cn/minimax-h3/?s=Nomi"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/sponsors/metaso-logo-dark.png" /><img src="docs/media/sponsors/metaso-logo-light.png" alt="秘塔科技" width="108" /></picture></a></td>
<td><b><a href="https://metaso.cn/minimax-h3/?s=Nomi">视频生成 API｜秘塔科技</a></b><br />【MiniMax H3】视频生成1分钱一秒，我们准备了8000张GPU支撑服务：768P 低至0.01元/秒，1080P 低至0.016元/秒。支持直出30秒视频、API 兼容 OpenAI 协议、ComfyUI，比本地部署还便宜。<br />【HappyWan】限时折扣：5.8折！<br />🎁 通过 <b><a href="https://metaso.cn/minimax-h3/?s=Nomi">Nomi专属链接注册</a></b>，即可领取赠送额度及专属优惠。<br /><i>Nomi 暂无内置预设，可按 OpenAI 兼容接口接入，或点<b>用 AI 帮我接入</b>，Claude Code 或 Codex 会用你的 Key 把它接好。感谢秘塔科技赞助 Nomi！</i></td>
</tr>
<tr>
<td width="128" align="center"><a href="https://gway.dev/sign-up?aff=8j8f"><img src="docs/media/sponsors/gway-logo.png" alt="极途 Gway" width="96" /></a></td>
<td><b><a href="https://gway.dev/sign-up?aff=8j8f">极途 Gway</a></b> —— 专注 AI 视频与多图参考生成的 API 平台：Seedance 2.0 / 2.5、Wan 3、MiniMax 等主流模型，OpenAI 兼容，按量计费。Nomi 里暂时还没有它的内置预设，点<b>用 AI 帮我接入</b>，Claude Code 或 Codex 会用你的 Key 把它接好。感谢极途 Gway 赞助 Nomi！<i>（极途 Gway 的链接带推荐码。）</i></td>
</tr>
</table>

## 你能用它做什么

### 1. 无限生成画布与分镜表

<img src="docs/assets/readme/zh/storyboard.webp" alt="分镜表：一镜一行，顶部是跨镜头要一致的参考条" width="100%" />

- **结构化分镜表：** 一镜一行写清画面描述、模型、时长和画幅，顶部「跨镜头要一致的」参考条锁定角色、场景和道具卡，用到它的每个镜头自动引用。

<img src="docs/assets/readme/zh/canvas.webp" alt="生成画布上的六个镜头节点" width="100%" />

- **节点编组与多参考连线：** 在无限画布上自由连线、派生和编组，提示词里直接用 `@` 引用素材，同一节点重做保留全部历史版本，随时切回主图。

<img src="docs/assets/readme/zh/list.webp" alt="列表视图：同一份镜头排成卡片，带「生成全部」" width="100%" />

- **画布与列表同源切换：** 顶栏「生成」旁的图标一键切到总览列表，点开看大图并直接在原地调参重出。

<img src="docs/assets/readme/zh/price.webp" alt="发送键旁的预估胶囊和说明" width="100%" />

- **点之前看预估，先出样片再出高清：** 发送键旁实时显示支持 APIMart 模型的预估花费（可切积分、人民币、美元，经逐批 `spendConfirmGrant` 确认后才扣费）；视频菜单提供 **样片模式**（如 `Seedance 2.5` 样片模式），先花少量积分出 480p 样片看动作构图，满意后一键出 1080p 高清成片。

<img src="docs/assets/readme/zh/agent.webp" alt="Agent 权限菜单：请求批准和直接生成" width="100%" />

- **花钱权限由你掌控：** Agent 读你的文稿和画布，拆镜头、排生成、排时间轴，提供两档权限：
  - **请求批准**（默认）。改文案、摆节点这类能撤销的直接做；要生成，或做撤销不了的事，先停下来等你确认。
  - **直接生成**。要生成就直接开跑，不用一次次确认；同一个镜头连续失败、或要做计划外的生成时会停下来问你，随时可以点停止。按文稿里的分镜方案出图，仍会每批问一次。撤销不了的操作仍然每次问。

### 2. 120+ 视频、图片与音频模型（BYOK / 按量直付）

<img src="docs/assets/readme/zh/comfyui.webp" alt="设置：本地 ComfyUI 与导入自定义工作流" width="100%" />

- **内置 125 个视频、图片与音频模型：** 覆盖 **Seedance 2.5**、**可灵 3.0 / 4.0**、**Veo 3.1**、**Wan 3.0**、**MiniMax H3 / H3 Max**、**MAGI-2**、**HappyWan**、**Nano Banana 3 & 2**、**GPT Image 2.6**、**Seedream 5.0 / 5.5**、**Suno V6**。
- **任意渠道与自定义接口：** 内置 APIMart、Kie.ai、火山方舟、魔搭社区、RunningHub，以及任意 OpenAI 兼容接口 / 中转站；点「**用 AI 帮我接入**」，Claude Code 或 Codex 替你查文档和字段，你在 Nomi 页面贴 Key（助手看不到原文）。
- **本机 / 云端 ComfyUI 工作流导入：** 无需 Key，直接粘贴 `workflow.json` 或 `workflow_api.json`，Nomi 会与那台 ComfyUI 的 `/object_info` 对账并当场报出缺失的节点或模型。
- 逛逛官网 [模型库](https://nomiaqm.com/models) · [价格透明](https://nomiaqm.com/pricing) · [提示词库](https://nomiaqm.com/prompts)。

### 3. 3D-BOX 导演台与图层分离

- **3D-BOX 导演台（`director` 节点）：** 在 3D 视口中摆好角色、道具、灯光与机位，用关键帧 / 逐点路径编排运镜轨迹并查看实测景别与运镜结果，一键生成 3D-BOX 预演图/预演视频挂给镜头节点作构图或运镜参考（`create_staging_reference` / `create_camera_move`）。
- **图层分离：** 在已出图节点选择「改图 ▾ → 图层分离」（支持 `Seedream 5.5` 图层分离），把画面拆成底图与独立透明图层，打开画板即可按层缩放、删改或手绘，完成后存成新一版。

### 4. 真实多轨时间轴与 MP4 导出

- **多轨编排：** 生成好的图片、视频、配乐和字幕一键排入时间轴（图片轨、视频轨、音频轨、文字轨），保留历史版本不裂链。
- **音频波形与自动画幅：** 支持 ±10 秒峰值波形快进退与点按字幕句跳播；向空时间轴拖入首个竖屏视频或方图时自动匹配 `9:16` / `1:1` 画幅，并在预览后直接导出本地 MP4 至项目 `exports/` 目录。

### 5. MCP 与 Agent 编排

- **内置 Agent 与 `/` 技能芯片：** 在 Agent 输入框行首敲 `/` 挂载技能与提示词预设；自动审片遇到模型不支持看图或抽帧失败时如实标出「未校验」和原因，不假冒「全部通过」。
- **外部 MCP 服务：** 支持 **Claude Code**、**Codex**、**Cursor**、**Claude Desktop**、**WorkBuddy** 经本地 MCP 建项目、改剧本/分镜/画布、查媒体与发起草稿；预算合同、逐镜付费提交与最终导出始终回到 Nomi 由你确认。

## Nomi 与云端订阅制平台对比

*结构化特性对照（更新于 `2026-12-10`）。*

| 对比维度 | Nomi（本地桌面端） | 云端订阅制 AI 视频平台 |
|---|---|---|
| **计费方式** | 桌面软件本身免费（`$0` 订阅费），接自己 Key（BYOK）或渠道按量直付；发送前可看约价 | 月度订阅套餐，并常叠加平台点数加价 |
| **项目与文件归属** | 本机硬盘上的普通文件夹（文稿、分镜、画布、素材、导出成片全在本地） | 绑定云端账号与平台在线工作区 |
| **模型与管线自由度** | 125+ 内置模型 + 任意 OpenAI 兼容中转 + 本机/云端 ComfyUI 工作流导入 | 仅限平台内置选定的模型 |
| **外部 AI 助手控制（MCP）** | 原生本地 MCP 服务，支持 Claude Code / Codex / Cursor / Claude Desktop / WorkBuddy | 封闭网页界面 |
| **时间轴与 MP4 导出** | 内置多轨时间轴（视频、图片、音频峰值波形、字幕）与本地 MP4 导出 | 视会员档位存在时长、水印或清晰度限制 |
| **开源协议** | 全部源代码开源（`AGPL-3.0-only`） | 闭源商业 SaaS |

*调用外部云端模型 API 仍需遵循你所接服务商的按量计费；Nomi 软件自身不收订阅费、不抽成。*

## MCP 与开发者快速上手

在 Nomi 内一键接入常用 AI 编程助手：**设置 → 自动化与权限 → 外部 AI 助手（MCP 协议）→ 管理连接**，支持 **Claude Code**、**Codex**、**Cursor**、**Claude Desktop**、**WorkBuddy**（仅合并 `nomi` 条目、保留已有服务并自动备份为 `.nomi-backup`）。

```bash
# 1. 在 Nomi「设置 → 自动化与权限 → 外部 AI 助手（MCP 协议）」一键接入对应客户端，
#    重启 Claude Code 后验证真实握手：
claude mcp list

# 2. 源码运行下也可用内置 CLI 快速读取或单次生成：
node scripts/nomi.mjs status
node scripts/nomi.mjs models
node scripts/nomi.mjs projects
node scripts/nomi.mjs canvas read <projectId>
```

其他 MCP 客户端（如 Cline、Windsurf）可在同一页面底部的「**通用 MCP 客户端配置**」拿到本机可运行的配置结构：

```json
{
  "mcpServers": {
    "nomi": {
      "command": "<Nomi Helper 路径>",
      "args": ["<mcpNodeLauncher.js 路径>"],
      "env": {
        "ELECTRON_RUN_AS_NODE": "1",
        "NOMI_MCP_STDIO": "1"
      }
    }
  }
}
```

> **请从 Nomi 内直接一键接入或复制配置，不要照例手抄：** Nomi 会为支持的宿主生成绑定本机与客户端身份的 `NOMI_MCP_CLIENT` / `NOMI_MCP_CLIENT_PROOF` 签名凭据，助手无法触碰你的 API Key。

更多参考：[快速上手](https://nomiaqm.com/quickstart) · [技能库](https://nomiaqm.com/skills) · [教程文档](https://nomiaqm.com/docs) · [接入外部助手文档](https://nomiaqm.com/docs/mcp/connect-clients) · [模型库](https://nomiaqm.com/models) · [CLI + MCP 完整参考](docs/guide/capability-core-cli-mcp.md) · [让你的 AI 帮你接入 Nomi](docs/integrate-with-your-agent.md)。

## APIMart 上的价格

下表金额是预估，取自 [APIMart 价格页](https://apimart.ai/zh/pricing)（2026-12-07），「官方价」是该页自己列在旁边的对照价。价格会变，以你账户和软件里的预估为准；更多旗舰模型参考价与核对出处见官网[价格透明页](https://nomiaqm.com/pricing)。

| 模型 · 规格 | APIMart 价 | 官方价（APIMart 价格页标注） |
|---|---|---|
| 可灵 3.0 · 720p 无声 | $0.0672 / 秒 | $0.084 / 秒 |
| 可灵 3.0 · 1080p 无声 | $0.0896 / 秒 | $0.112 / 秒 |
| Nano Banana Pro · 1K / 2K | $0.1072 / 张 | $0.134 / 张 |
| Nano Banana Pro · 4K | $0.192 / 张 | $0.24 / 张 |
| GPT Image 2（官方渠道）· 图片输出 | $24 / 百万 token | $30 / 百万 token |

## 社区

扫码进用户群，反馈直接进迭代（码失效时显示维护者微信，加好友拉你进群）。要做 AGPL 合规的定制开发、部署和长期迭代，也可以加维护者微信 **TZ857886159**。

<p align="center">
  <img src="https://nomiaqm.com/community/qr.png" alt="Nomi 用户群微信二维码" width="200" />
</p>

- 提问、分享工作流、看接下来做什么：[GitHub Discussions](https://github.com/aqm857886159/Nomi/discussions)
- 报 bug、提需求：[GitHub Issues](https://github.com/aqm857886159/Nomi/issues)
- 更新和短演示：[Release Notes](https://github.com/aqm857886159/Nomi/releases) · [B 站](https://www.bilibili.com/video/BV1Lf8b6nEjf/) · [X / Twitter](https://x.com/sdf297417627618)

遇到 bug？代码是开源的——把报错和[这段修 bug 提示词](docs/guide/codex-issue-fix-prompt-en.md)发给 Claude Code 或 Codex，很多问题它能直接帮你改好。大家都会碰到的问题，告诉我们，会并进主线。

## 团队合作

给想把 Nomi 放进真实生产流程的团队：定制开发、系统集成、AGPL 合规部署、长期迭代。[提交项目需求](https://github.com/aqm857886159/Nomi/issues/new?template=business_inquiry.yml)——表单是公开的，只写不涉密的概要，不要贴密钥、私人联系方式、预算或保密协议内容。

## 开发者

需要 Node.js 24.15+ 和 pnpm，不需要 Docker 或数据库。

```bash
git clone https://github.com/aqm857886159/Nomi.git
cd Nomi
corepack enable
pnpm install
pnpm dev
```

```text
electron/    Electron 主进程：本地运行时、文件存储、模型调用
src/         React + Vite + Tailwind 工作台
skills/      Skill Pack v2（见 docs/skill-pack-format.md）
```

常用检查：`pnpm run test` · `pnpm run typecheck` · `pnpm run gates`

## 贡献与许可证

欢迎报 bug、提想法、改文档、写代码。不需要签 CLA，贡献按 AGPL-3.0-only 接收。

当前版本采用 **[AGPL-3.0-only](LICENSE)**；此前以 Apache-2.0 发布的历史版本继续保留原许可证。我们可以收费提供遵守 AGPL 的定制开发、集成、部署、培训和持续迭代，但不提供隐瞒对应源代码的闭源 Nomi 分发版本。

## 关于作者

**青阳** —— AI 产品经理 / 创作者。微信 **TZ857886159**。
