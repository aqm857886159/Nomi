import { keep } from './keep.mjs'

export default {
  file: 'README.zh-CN.md',
  language: '简体中文',
  site: 'https://nomiaqm.com',
  pictures: 'zh',
  title: '一张产品图，<br>出一条广告片',
  lede: `画布上出画面，时间轴上剪成片，${keep('在同一个软件里。')}<br>不用订阅，模型用多少付多少。<br>免费、开源，片子存在你自己的电脑上。`,
  download: { mac: '下载 Mac 版', windows: '下载 Windows 版' },
  links: { film: '看&nbsp;Nomi&nbsp;宣传片', intel: 'Intel&nbsp;芯片的&nbsp;Mac', guide: '安装说明' },
  coverAlt: '客户要改？只重拍那一镜。一条香水广告片和它的时间轴：第 3 镜还是同一瓶香水，背景从冰川换成了火山。',
  films: { tempo: '手表', apex: '跑车', roast: '咖啡', ember: '香水' },
  adAlt: '一张护手霜产品图，照它拍出的三段画面，和配好字幕的竖版成片。',
  adPrice: ({ roughCny, tier }) => `一张产品图加三段画面，${keep(`生成一遍约 ${roughCny} 元（${tier}）`)}`,
  nav: { made: keep('怎么做的'), can: keep('还能做什么'), cost: keep('花多少钱'), download: keep('下载和安装'), questions: keep('常被问到的'), sponsors: keep('赞助商'), community: keep('社区') },
  headings: {
    made: '这些片子怎么做的', can: '还能做什么', cost: '花多少钱', download: '下载和安装', guide: '安装说明', after: '装好以后',
    questions: '常被问到的', sponsors: '赞助商', community: '社区', teams: '团队合作', developers: '开发者', license: '贡献与许可证', author: '关于作者',
  },
  made: {
    note: ({ roughCny }) => `**护手霜那条**（下载按钮下面那条）是在 Nomi 里真做的：跟它说了五句话，产品图和三段画面都由 AI 生成，第一遍画面花了约 ${roughCny} 元，[账在下面](#花多少钱)。后来改过两处：最后一镜照同一张产品图重拍、裁过边，配乐换成了可以免费商用的曲子。项目随软件带着，自己打开就能看。

**手表、跑车、咖啡、香水这四条**是一分半的演示片，拿来看软件怎么用。项目、素材、部分助手回复和花费数字是提前备好的；片里的广告画面用了三维渲染、后期合成和 AI 生成，不是在 Nomi 里从头做出来的，别拿护手霜的价去估。

界面都是真的，等待时间剪掉了。实际功能和价格以你用的版本和${keep('模型为准。')}`,
    said: '护手霜那五句话，头两句是这样说的：',
    opening: ({ opening }) => opening.zh,
    canvas: '**在画布上**，产品图连着三段画面，拍到产品的地方都是同一支。',
    canvasAlt: 'Nomi 的画布：一张护手霜产品图连着三段画面，冬日手干、挤霜抹开、产品立在窗台上。',
    edit: ({ filmSeconds }) => `**在时间轴上**，三段画面、字幕和配乐剪成 ${filmSeconds} 秒，可以直接导出。`,
    editAlt: 'Nomi 的剪辑页：上面放着竖版成片，下面的时间轴上排着字幕、三段画面和配乐。',
    yours: (site) => `装好 Nomi，打开第一眼就是这份项目。改字幕、换自己的照片都不花钱，哪一镜不满意就[只重做那一镜](${site}/docs/guides/redo-one-shot)。`,
  },
  can: {
    head: ['你想', '在 Nomi 里'],
    rows: (site) => [
      [`每一镜的${keep('产品和人')}${keep('都一样')}`, `给产品、人、场景各定一张参考图，哪一镜用到就自动带上。[怎么做](${site}/docs/guides/consistent-product-character)`],
      [`先便宜${keep('试一遍')}`, '有的视频模型带样片模式：先出 480p 看动作和构图，满意了再一键出高清。'],
      [`${keep('自己定机位')}和运镜`, '在三维场景里摆好人、道具、灯光和相机，把这一帧或这段运镜交给模型当参考。软件里它叫 3D-BOX。'],
      [`只改图里${keep('一块')}`, '把图拆成几层，挪、缩、删、画都只动其中一层，改完存成新的一版。'],
      [`让助手${keep('帮你做')}`, '它读你的文稿，拆镜头、出画面、排时间轴。默认要花钱的都先问你。'],
      [`在同一个${keep('地方剪完')}`, '视频、图片、配乐、字幕各走一条轨。竖屏、方的、横屏都行，导出 MP4。'],
      [`用自己已经${keep('有的模型')}`, 'APIMart、Kie.ai、火山方舟、魔搭社区、RunningHub 都内置了。本机或云端的 ComfyUI 也能接，别家的[多半也能](#常被问到的)。'],
    ],
    models: (site) => `内置视频、图片和音频模型，有 Seedance、可灵、Veo、Wan、MiniMax、Nano Banana、GPT Image、Seedream、Suno 等。[看全部模型](${site}/models)`,
    more: (site) => `[全部功能](${site}/features) · [提示词库](${site}/prompts) · [技能库](${site}/skills) · [教程](${site}/docs)`,
  },
  cost: {
    free: 'Nomi 免费：不用注册账号，也没有订阅费。要花钱的只有模型：你在模型网站开个账户，钱直接付给它。它给你一个 Key，就是一串字，贴进 Nomi，Nomi 就能用你的账户出画面。[怎么拿](#装好以后)',
    example: '拿下载按钮下面那条护手霜来算，画面从头做一遍是这些：',
    head: ['做什么', '怎么算', '花多少'],
    photo: ['产品图', '1 张'],
    shots: ({ shots, seconds, tier, rate }) => [`三段画面，Seedance 2.0 mini，${tier}`, `${shots} 段 × ${seconds} 秒 ×&nbsp;${rate}`],
    total: '合计',
    sum: ({ roughUsd, roughCny }) => `${roughUsd}，约 ${roughCny} 元`,
    chat: ({ chatModel, chat, chatCny }) => `重拍另算，跟助手聊天也另算：那次聊了五句，对话模型用的是 ${chatModel}，按标价约 ${chat}，约 ${chatCny} 元。`,
    after: ({ higherTier, higherUsd, asOf }) => `画面出 ${higherTier} 的话，同样一遍大约 ${higherUsd}。视频单价是 APIMart 在 ${asOf('zh-CN')}的公开价，产品图是那次实际扣的钱。价格会变，以软件里的预估为准。`,
    consent: '用内置的 APIMart，发送键旁边会先写出这次大概花多少。默认要你点了头才花钱，点的就是要发的那一份。',
    disclosure: `**说明：** 你永远用自己的 Key，直接付钱给模型那边。Nomi 不经手、不转卖，哪一家都能换成你自己的接口。这页上 APIMart 的链接带推荐码。`,
    more: (site) => `[价格表](${site}/pricing) · [算一算你的片子](${site}/tools/ai-video-cost-calculator)`,
  },
  install: {
    latest: (site) => `点文件名就能下，下到的都是最新一版。每一版改了什么，看[更新记录](${site}/changelog)。`,
    head: ['系统', '版本', '下载'],
    rows: { macArm64: ['macOS', 'Apple 芯片（`arm64`）'], macX64: ['macOS', 'Intel（`x64`）'], windowsX64: ['Windows', 'Windows 10 / 11 x64'] },
    platforms: '暂时没有 Linux、Windows arm64 和 macOS 通用版安装包。',
    unsigned: '安装包还没有签名，系统第一次打开时会拦一下。点开你用的系统，照步骤放行就能用。',
    mac: { title: `macOS 第一次打开`, before: `当前 macOS 安装包**没有使用 Apple Developer ID 签名，也没有经过 Apple 公证**，第一次打开可能被系统拦截。请只用上面表格或 Nomi 官网、GitHub 官方仓库里的${keep('下载链接。')}

1. 下载对应的 DMG，双击打开，在弹出的窗口里把 Nomi 拖到“应用程序”上。
2. 从“应用程序”打开 Nomi。如果提示“未打开“Nomi””，点“完成”，再打开“系统设置”→“隐私与安全性”，往下找到“安全性”，在 Nomi 那条提示旁点“仍要打开”并确认。macOS 15 起，右键 →“打开”已经过不了这道提示；macOS 14 及更早${keep('仍然可以。')}

只有在 macOS 提示 Nomi“已损坏”时，先确认安装包来自 Nomi 官方链接，再运行：`, after: `不要全局关闭 Gatekeeper。更新时下载新的 DMG，先退出 Nomi，再把新的 Nomi 拖到“应用程序”上，选择“替换”。` },
    windows: { title: `Windows 第一次打开`, body: `安装包暂时没有 Authenticode 签名。在 SmartScreen 提示里点“更多信息”，再点“仍要运行”。` },
    slow: '**下载慢怎么办**：上面的按钮和表格都从 Nomi 官网下。下到一半断了，在浏览器的下载列表里点继续，不用从头来；一直下不动，到[用户群](#社区)里说一声。只要源码的话，国内可以从 [AtomGit](https://atomgit.com/aqm857886159/Nomi) 拿。',
    after: ({ signup }) => [
      '**打开随软件带的护手霜片子**，改一句字幕，从头放一遍。不用注册，不花钱。',
      [
        '**连上一个模型，就能拍新画面。** 在 Nomi 里点「连接模型」。内置的 APIMart 一个账户就够，出图、视频、配乐都能用。照着做三步：',
        `**注册**：去 [APIMart](${signup}) 开一个账户，已有账号直接登录。`,
        `**充值**：它的官网写着收支付宝、Visa、Mastercard 和 PayPal，没有列微信支付；能用哪几种，看你所在的地区。没有月费，用多少扣多少；没用完的，充值后 7 天内${keep('可以申请退。')}`,
        `**拿 Key**：在 APIMart 的「API 密钥」页建一个，复制那串 \`sk-\` 开头的字，回到 Nomi 的「连接 APIMart」，贴进「做完第 3 步，回来把 Key 粘贴到这里」那一格。它只存在你${keep('这台电脑上。')}`,
      ],
      `**说你想拍什么。** 直接跟 Nomi 的助手说，或者从分镜表里的一段故事开始。留下满意的版本，排好顺序，${keep('导出 MP4。')}`,
    ],
    more: (site) => `[快速上手](${site}/quickstart) · [用户指南](docs/user-guide.md) · [B 站视频教程](https://www.bilibili.com/video/BV1Lf8b6nEjf/)`,
  },
  questions: [
    ['我在用别家的模型，能接吗？', '多半能。中转站这类 OpenAI 兼容的接口，还有 ComfyUI，直接接。别的点「**用 AI 帮我接入**」：Claude Code 或 Codex 替你查文档，Key 你自己在 Nomi 里贴，它们看不到。[一步步怎么接](docs/guide/conversational-model-integration.md)。还是接不上，把报错发到 [Issues](https://github.com/aqm857886159/Nomi/issues)，别带上 Key。'],
    ['我的文件在哪？', `项目文件夹、提示词和加密过的 API Key 都在你自己的硬盘上。基础匿名故障与健康诊断会先在软件里告诉你再发送（按所在地区默认开或默认关），随时能在 **设置 → 通用 → 隐私与诊断** 关掉；API Key、你的文件、图片和视频绝不采集。`],
    ['和按月订阅的网页工具差在哪？', `软件免费、开源，项目就是你硬盘上的普通文件夹；模型自己挑，用多少付多少，${keep('不按月交钱。')}`],
    ['和 nomi.ai 是一家吗？', `不是。那是 AI 陪伴聊天产品，这里的 Nomi 是 AI ${keep('视频软件。')}`],
  ],
  sponsors: {
    lede: `赞助商帮 Nomi 保持免费和开源。赞助不会换来默认推荐：接哪家由你自己选，用你自己的 Key，钱直接付给它。下面的价是各家自己写的。[想出现在这里？](#社区)`,
    cells: [
      ['RunningHub API', `<b><a href="https://www.runninghub.ai/call-api?source=github">RunningHub API</a></b> —— 单一接口接入 400+ 主流大模型（Seedance、可灵、MiniMax、Nano Banana、Veo 等，8000+ 版本），高并发、按需弹性计费、支持免费 API 测试。Nomi 已内置 RunningHub 接入选项，填入你自己的企业级-共享 API Key 即可选用。<b><a href="https://www.runninghub.ai/call-api?source=github">免费测试 API →</a></b>（折扣与测试联系：<a href="mailto:zhenyuedong@haima.me">zhenyuedong@haima.me</a>）。感谢 RunningHub 赞助 Nomi！`],
      ['秘塔科技', `<b><a href="https://metaso.cn/minimax-h3/?s=Nomi">视频生成 API｜秘塔科技</a></b><br />【MiniMax H3】视频生成1分钱一秒，我们准备了8000张GPU支撑服务：768P 低至0.01元/秒，1080P 低至0.016元/秒。支持直出30秒视频、API 兼容 OpenAI 协议、ComfyUI，比本地部署还便宜。<br />【HappyWan】限时折扣：5.8折！<br />🎁 通过 <b><a href="https://metaso.cn/minimax-h3/?s=Nomi">Nomi专属链接注册</a></b>，即可领取赠送额度及专属优惠。<br /><i>Nomi 暂无内置预设，可按 OpenAI 兼容接口接入，或点<b>用 AI 帮我接入</b>，Claude Code 或 Codex 会用你的 Key 把它接好。感谢秘塔科技赞助 Nomi！</i>`],
      ['极途 Gway', `<b><a href="https://gway.dev/sign-up?aff=8j8f">极途 Gway</a></b> —— 专注 AI 视频与多图参考生成的 API 平台：Seedance 2.0 / 2.5、Wan 3、MiniMax 等主流模型，OpenAI 兼容，按量计费。Nomi 里暂时还没有它的内置预设，点<b>用 AI 帮我接入</b>，Claude Code 或 Codex 会用你的 Key 把它接好。感谢极途 Gway 赞助 Nomi！<i>（极途 Gway 的链接带推荐码。）</i>`],
    ],
  },
  community: {
    before: `扫码加入用户群，提问题、看别人怎么做。码过期了就加微信 **TZ857886159**，拉你进群。`,
    qrAlt: `Nomi 用户群微信二维码`,
    after: `- 提问、分享工作流、看接下来做什么：[GitHub Discussions](https://github.com/aqm857886159/Nomi/discussions)
- 报 bug、提需求：[GitHub Issues](https://github.com/aqm857886159/Nomi/issues)
- 更新和短演示：[Release Notes](https://github.com/aqm857886159/Nomi/releases) · [B 站](https://www.bilibili.com/video/BV1Lf8b6nEjf/) · [X / Twitter](https://x.com/sdf297417627618)

会用 Claude Code 或 Codex 的话，把报错和[这段提示词](docs/guide/codex-issue-fix-prompt-en.md)发给它，很多问题它能直接改好。大家都会碰到的，告诉我们，我们修进 ${keep('Nomi 里。')}`,
  },
  teams: `给想把 Nomi 放进真实生产流程的团队：定制开发、接进你们的系统、部署、长期维护，都按 AGPL 来。[提交项目需求](https://github.com/aqm857886159/Nomi/issues/new?template=business_inquiry.yml)——表单是公开的，只写不涉密的概要，不要贴密钥、私人联系方式、预算或保密协议内容。`,
  developers: {
    needs: '需要 Node.js 24.15+ 和 pnpm，不需要 Docker 或数据库。',
    checks: '常用检查：`pnpm run test` · `pnpm run typecheck`',
    mcp: (site) => `Claude Code、Codex 这些 AI 助手可以通过 MCP 直接操作 Nomi：建项目，改剧本、分镜和画布。花钱和导出，还是你在 Nomi 里点头。打开 **设置 → 自动化与权限 → 外部 AI 助手（MCP 协议）→ 管理连接**，Claude Code、Codex、Cursor、Claude Desktop、WorkBuddy 一键接上。配置从那里复制，别手抄，里面有认你这台电脑的签名。也可以把《[让你的 AI 帮你接入 Nomi](docs/integrate-with-your-agent.md)》发给它，让它自己接。[CLI 和 MCP 完整参考](docs/guide/capability-core-cli-mcp.md) · [接入外部助手](${site}/docs/mcp/connect-clients)`,
  },
  license: `欢迎报 bug、提想法、改文档、写代码。不需要签 CLA，贡献按 AGPL-3.0-only 接收。

随软件带的 FFmpeg、ffprobe 用什么许可、源码在哪，见[第三方声明](THIRD_PARTY_NOTICES.md)。

2026-08-01 起采用 **[AGPL-3.0-only](LICENSE)**；v0.18.1 及以前的版本继续按 Apache-2.0 使用。我们不提供隐瞒对应源代码的${keep('闭源版本。')}`,
  author: `**青阳** —— AI 产品经理 / 创作者。想把 Nomi 做成 AI 广告界最牛逼的画布。`,
}
