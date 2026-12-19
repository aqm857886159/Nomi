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
    'LibTV 是以网页端为主的 AI 视频创作平台：一个账号用它聚合的 50 多个模型，有团队版和作品社区，另有手机 App、Windows 客户端和 macOS 桌面端。',
    'LibTV is a web-first AI video platform: one account reaches the 50+ models it aggregates, with a team plan and a community of works, plus a phone app, a Windows client and a macOS desktop app.',
    [S.wappro, S.download, S.msStore, S.desktop, S.vip],
  ),

  /** 逐项对比里对方那一列，顺序即页面顺序。键与 alternatives-page.mjs 的行一一对应。 */
  rows: Object.freeze({
    platform: line(
      '网页端为主（官网建议复杂工作流在网页端完成）；另有手机 App、Windows 客户端和 macOS 桌面端',
      'Mainly web (the site suggests doing complex workflows on the web); also a phone app, a Windows client and a macOS desktop app',
      [S.wappro, S.download, S.msStore, S.desktop],
    ),
    storage: line(
      '项目存在哪，官网没写（只写了移动端和电脑端项目互通；桌面端可直连本地或 NAS 的素材文件夹）',
      'Where projects are stored is not stated on the site (it only says mobile and desktop projects stay in sync; the desktop app can link local or NAS asset folders)',
      [S.download, S.desktop],
    ),
    openSource: line(
      '主平台没公开源码（官方 GitHub 组织 liblib-ai 目前只有一个公开仓库：Agent 插件和技能目录）',
      'No public source for the main platform (the official GitHub organisation liblib-ai has one public repository: an agent plugin and skills catalogue)',
      [S.ghOrg, S.ghRepo],
    ),
    pricing: line(
      '创作会员分五档（入门版/标准版、进阶版、高级版、豪华版、至尊版）加积分充值，另有按席位售卖的团队版；官网没写能不能用自己的 Key',
      'Creator memberships in five tiers plus credit top-ups, and a seat-based team plan; the site does not say whether you can use your own API key',
      [S.vip],
    ),
    models: line(
      '官网宣称聚合 50 多个模型，点名的有 Seedance、Kling、MiniMax、HappyWan、PixVerse、MAGI-2 等',
      'The site claims 50+ aggregated models, naming Seedance, Kling, MiniMax, HappyWan, PixVerse and MAGI-2, among others',
      [S.wappro, S.home, S.aiVideo],
    ),
    canvas: line(
      '都有：无限画布（节点连线）、剧本与分镜表、时间线剪辑；另有跨项目复用的角色、音色和资产库',
      'All three: an infinite node canvas, scripts and storyboard tables, and a timeline editor; plus a character, voice and asset library reusable across projects',
      [S.wappro, S.desktop, S.ghSkill],
    ),
    export: line(
      '有导出（支持变速、转场、中文字幕烧录）；文件格式和最高分辨率官网没写',
      'Export is supported (speed changes, transitions, burned-in Chinese subtitles); file format and maximum resolution are not stated on the site',
      [S.ghSkill],
    ),
    agent: line(
      '远程 MCP 和 CLI；插件页列了 OpenAI、Claude、Claude Code、OpenClaw、Hermes、CodeBuddy 六个页签；官网宣称 100 多个 AI 导演 Skill',
      'A remote MCP server and a CLI; the plugin page lists six tabs (OpenAI, Claude, Claude Code, OpenClaw, Hermes, CodeBuddy); the site claims 100+ AI director skills',
      [S.plugin, S.ghRepo, S.wappro],
    ),
    team: line(
      '有团队版：按席位售卖，团队空间与个人空间相互独立，团队积分由创建者统一分配',
      'A team plan sold per seat, with a team space separate from personal space and credits allocated by the team creator',
      [S.vip],
    ),
    noLogin: line(
      '不登录能在官网看精选作品、成片播放、作品介绍和评论；官网没写能不能不登录进画布',
      'Without logging in you can watch featured works and read work descriptions and comments; the site does not say whether the canvas is usable without an account',
      [S.home, S.detail],
    ),
  }),

  /** 「这些情况，LibTV 更合适」：对方真正更强的地方，每条带出处。 */
  picks: Object.freeze([
    line('不想自己配 Key，一个账号加积分就想把 50 多个模型都试一遍', 'You do not want to set up keys and want to try 50+ models with one account and credits', [S.wappro, S.vip]),
    line('团队几个人一起做，要团队空间和统一分配的积分', 'A team works together and needs a shared team space and centrally allocated credits', [S.vip]),
    line('要在手机、网页和电脑之间接着做同一个项目', 'You want to continue the same project across phone, web and desktop', [S.wappro, S.download, S.desktop, S.msStore]),
    line('想逛作品社区，看别人的精选作品和工作流（官网写有 10 万+ 创作者）', 'You want to browse a community of featured works and workflows (the site cites 100,000+ creators)', [S.home, S.wappro]),
    line('想让 Agent 直接用远程 MCP 或 CLI 接进来，用它宣称的 100 多个导演 Skill', 'You want an agent to connect through its remote MCP or CLI and use its claimed 100+ director skills', [S.plugin, S.ghRepo, S.wappro]),
    line('桌面端页面写着「本地模型：一键部署 H3 到本机，生成不耗积分」（该页只列了 macOS 版下载）', 'The desktop page says "Local model: deploy H3 to your machine in one click, generation costs no credits" (that page lists only a macOS download)', [S.desktop]),
  ]),

  /** 常见问题里需要对方事实的那一条。 */
  priceFaq: line(
    '公开页面上看到的是会员分档、积分充值和按席位的团队版，没有完整的各档价格表；促销价格会变，以 LibTV 官网为准。',
    'The public pages show membership tiers, credit top-ups and a per-seat team plan, but no full price table; promotional prices change, so check the LibTV site.',
    [S.vip, S.home, S.wappro],
  ),
})
