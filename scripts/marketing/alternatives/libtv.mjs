// 「Nomi 和 LibTV」对比页的对方事实：一家一份，每一行都是 { text: { zh-CN, en }, sources: [出处网址], checkedOn }。
// 页尾「出处（日期核对）」由本文件自动列出，不另写一份。规则：
//   · 只写出处页上明写的话；没写就写「官网没写」，不从别的事实推断（「不能用自己的 Key」「项目存在云端」都不写）；
//   · 每行出处都是当天重新打开核过的页面（核对日期 = checkedOn）；改文案必须同时重核、改日期；
//   · Nomi 这一侧的数字不在这里，由 ../alternatives-page.mjs 从 site-data.json、package.json、导出类型算出。
export const CHECKED_ON = '2026-12-19'

const S = {
  home: 'https://www.libtv.com/',
  wappro: 'https://www.libtv.com/wappro',
  download: 'https://www.libtv.com/download',
  desktop: 'https://www.libtv.com/desktop',
  plugin: 'https://www.libtv.com/plugin',
  aiVideo: 'https://www.libtv.com/lp/ai-video',
  detail: 'https://www.libtv.com/detail/df97cefa6fbf4d4fa9c7f08a0020c024',
  msStore: 'https://apps.microsoft.com/detail/9n7c2h1ld5kq?hl=zh-CN&gl=CN',
  vip: 'https://www.liblib.art/document/vip_agreement',
  ghOrg: 'https://github.com/liblib-ai',
  ghRepo: 'https://github.com/liblib-ai/marketplace',
  ghLabs: 'https://github.com/libtv-labs',
  ghLabsSkills: 'https://github.com/libtv-labs/libtv-skills',
  ghSkill: 'https://github.com/liblib-ai/marketplace/blob/main/plugins/libtv/skills/libtv-use/SKILL.md',
}

const line = (zh, en, sources) => Object.freeze({ text: Object.freeze({ 'zh-CN': zh, en }), sources: Object.freeze(sources), checkedOn: CHECKED_ON })

export const libtv = Object.freeze({
  id: 'libtv',
  name: 'LibTV',
  officialUrl: S.home,
  checkedOn: CHECKED_ON,

  /** 简短回答里关于对方的那一句。 */
  summary: line(
    'LibTV 是 AI 视频创作平台：一个账号用它聚合的 50 多个模型，有团队版和作品社区，另有手机 App、Windows 客户端和 macOS 桌面端。',
    'LibTV is an AI video platform: one account reaches the 50+ models it aggregates, with a team plan and a community of works, plus a phone app, a Windows client and a macOS desktop app.',
    [S.wappro, S.download, S.msStore, S.desktop, S.vip],
  ),

  /** 逐项对比里对方那一列，顺序即页面顺序。键与 alternatives-page.mjs 的行一一对应。 */
  rows: Object.freeze({
    platform: line(
      '有网页端（官网建议复杂工作流在网页端完成），另有手机 App、Windows 客户端和 macOS 桌面端',
      'A web app (the site suggests doing complex workflows on the web), plus a phone app, a Windows client and a macOS desktop app',
      [S.wappro, S.download, S.msStore, S.desktop],
    ),
    storage: line(
      '项目存在哪，官网没写（只写了移动端和电脑端项目互通；桌面端可直连本地或 NAS 的素材文件夹）',
      'Where projects are stored is not stated on the site (it only says mobile and desktop projects stay in sync; the desktop app can link local or NAS asset folders)',
      [S.download, S.desktop],
    ),
    openSource: line(
      '没有找到主平台的公开源码（官方 GitHub 组织 liblib-ai 目前只有一个公开仓库：Agent 插件和技能目录）；GitHub 上另有名为 LibTV 的 libtv-labs 组织，有一个 MIT 许可的技能仓库 libtv-skills，组织主页写的网址是 liblib.tv（会跳转到 libtv.com），但已核对的页面没有链到它，未核实是否官方',
      'No public source found for the main platform (the official GitHub organisation liblib-ai has one public repository: an agent plugin and skills catalogue); GitHub also has a libtv-labs organisation named LibTV with an MIT-licensed skills repository, libtv-skills. Its profile links to liblib.tv (which redirects to libtv.com), but none of the pages checked link to it, so whether it is official is not verified',
      [S.ghOrg, S.ghRepo, S.ghLabs, S.ghLabsSkills],
    ),
    pricing: line(
      '创作会员分五档（入门版/标准版、进阶版、高级版、豪华版、至尊版）加积分充值，另有按席位售卖的团队版；会员协议和已核对的页面没写能不能用自己的 Key',
      'Creator memberships in five tiers plus credit top-ups, and a seat-based team plan; the membership agreement and the pages checked do not say whether you can use your own API key',
      [S.vip],
    ),
    models: line(
      '官网写有聚合 50 多个模型，点名的有 Seedance、Kling、MiniMax、HappyWan、PixVerse、MAGI-2 等',
      'The site lists 50+ aggregated models, naming Seedance, Kling, MiniMax, HappyWan, PixVerse and MAGI-2, among others',
      [S.wappro, S.home, S.aiVideo],
    ),
    canvas: line(
      '都有：无限画布（节点连线）、剧本与分镜表、时间线剪辑；另有 3D 导演台，以及跨项目复用的角色、音色和资产库',
      'All three: an infinite node canvas, scripts and storyboard tables, and a timeline editor; plus a 3D director stage and a character, voice and asset library reusable across projects',
      [S.wappro, S.desktop, S.ghSkill, S.aiVideo],
    ),
    export: line(
      '有导出（支持变速、转场、中文字幕烧录）；页面内置的导出设置有格式和分辨率选项，还有 Premiere 工程和剪映草稿的导出（来源是 libtv.com 页面内置的界面文案）；具体有哪些格式、最高多少分辨率，页面没写',
      'Export is supported (speed changes, transitions, burned-in Chinese subtitles); the export settings built into the page offer format and resolution options, plus Premiere project and Jianying draft export (source: interface text built into the libtv.com page); which formats and the maximum resolution are not stated',
      [S.ghSkill, S.aiVideo],
    ),
    agent: line(
      '远程 MCP 和 CLI；插件页列了 OpenAI、Claude、Claude Code、OpenClaw、Hermes、CodeBuddy 六个页签；官网写有 100 多个 AI 导演 Skill',
      'A remote MCP server and a CLI; the plugin page lists six tabs (OpenAI, Claude, Claude Code, OpenClaw, Hermes, CodeBuddy); the site lists 100+ AI director skills',
      [S.plugin, S.ghRepo, S.wappro],
    ),
    team: line(
      '有团队版：按席位售卖，团队空间与个人空间相互独立，团队积分由创建者统一分配',
      'A team plan sold per seat, with a team space separate from personal space and credits allocated by the team creator',
      [S.vip],
    ),
    noLogin: line(
      '不登录能在官网看精选作品、成片播放、作品介绍和评论区；会员协议和已核对的页面没写能不能不登录进画布',
      'Without logging in you can watch featured works and read work descriptions and the comment section; the membership agreement and the pages checked do not say whether the canvas is usable without an account',
      [S.home, S.detail],
    ),
  }),

  /** 「这些情况，LibTV 更合适」：对方真正更强的地方，每条带出处。 */
  picks: Object.freeze([
    line('不想自己配 Key，一个账号加积分就想把 50 多个模型都试一遍', 'You do not want to set up keys and want to try 50+ models with one account and credits', [S.wappro, S.vip]),
    line('团队几个人一起做，要团队空间和统一分配的积分', 'A team works together and needs a shared team space and centrally allocated credits', [S.vip]),
    line('想在手机和网页、手机和电脑之间接着做项目（官网写有「移动端与网页端数据互通」「移动端和电脑端项目互通」）', 'You want to keep working across devices (the site says "mobile and web data stay in sync" and "mobile and desktop projects stay in sync")', [S.wappro, S.download]),
    line('想逛作品社区，看别人的精选作品和工作流（官网写有 10 万+ 创作者）', 'You want to browse a community of featured works and workflows (the site cites 100,000+ creators)', [S.home, S.wappro]),
    line('想让 Agent 走远程 MCP 或 CLI（官网写有 100 多个导演 Skill）', 'You want an agent to connect through its remote MCP or CLI and use the 100+ director skills listed on its site', [S.plugin, S.ghRepo, S.wappro]),
    line('想把成片接到 Premiere 或剪映里继续剪（页面内置的界面文案有 Premiere 工程和剪映草稿的导出提示）', 'You want to take the cut into Premiere or Jianying to keep editing (interface text built into the page covers Premiere project and Jianying draft export)', [S.aiVideo]),
    line('想在本机跑 H3 模型、生成不耗积分（桌面端页面的下载按钮目前是 macOS 版，页面说明写支持 macOS 与 Windows；H3 本机模型在 Windows 上能不能用，页面没写）', 'You want to run the H3 model on your own machine with generation that costs no credits (the desktop page download button is currently for macOS and its description says macOS and Windows are supported; the page does not say whether the local H3 model works on Windows)', [S.desktop]),
    line('想在 Agent 对话里用 Wan 3、Kling 4.0、H3 在 1080P 以下不耗积分（页面内置文案：「开启后，Wan 3、Kling 4.0、H3模型1080P以下生成不消耗积分」；免费通道一条一条排队生成、满了要耗积分；另一处写这是年会员限时权益）', 'You want Wan 3, Kling 4.0 and H3 below 1080P to cost no credits in Agent conversations (page text: "after enabling, Wan 3, Kling 4.0 and H3 generation below 1080P consumes no credits"; the free lane generates one at a time, and going faster costs credits; another line describes it as a limited-time annual-membership benefit)', [S.aiVideo]),
  ]),

  /** 常见问题里需要对方事实的那一条。 */
  priceFaq: line(
    '公开页面上看到的是会员分档、积分充值和按席位的团队版，没有完整的各档价格表；促销价格会变，以 LibTV 官网为准。',
    'The public pages show membership tiers, credit top-ups and a per-seat team plan, but no full price table; promotional prices change, so check the LibTV site.',
    [S.vip, S.home, S.wappro],
  ),
})
