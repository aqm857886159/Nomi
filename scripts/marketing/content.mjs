import { agentPermissions } from './agent-permissions.mjs'

const { 'zh-CN': zhPermissions, en: enPermissions } = agentPermissions
const zhPermissionSummary = `${zhPermissions.defaultLabel}：${zhPermissions.requestWhy}${zhPermissions.direct}：${zhPermissions.directWhy}`
const enPermissionSummary = `${enPermissions.defaultLabel} — ${enPermissions.requestWhy} ${enPermissions.direct} — ${enPermissions.directWhy}`

export const shared = Object.freeze({
  siteUrl: 'https://nomiaqm.com',
  repositoryUrl: 'https://github.com/aqm857886159/Nomi',
  atomgitUrl: 'https://atomgit.com/aqm857886159/Nomi',
  releaseUrl: 'https://github.com/aqm857886159/Nomi/releases/latest',
  businessUrl: 'https://github.com/aqm857886159/Nomi/issues/new?template=business_inquiry.yml',
  discussionUrl: 'https://github.com/aqm857886159/Nomi/discussions',
  issuesUrl: 'https://github.com/aqm857886159/Nomi/issues',
  bilibiliUrl: 'https://www.bilibili.com/video/BV1Lf8b6nEjf/',
  twitterUrl: 'https://x.com/sdf297417627618',
  licenseName: 'AGPL-3.0-only',
  licenseUrl: 'https://www.gnu.org/licenses/agpl-3.0.html',
  wechatId: 'TZ857886159',
  // 换群码只做两件事：把用户发来的微信截图跑 scripts/marketing/crop-community-qr.mjs 裁成 group-qr.png，再改这个日期。
  groupQr: Object.freeze({ src: '/assets/community/group-qr.png', expires: '2026-12-27' }),
  authorQr: '/assets/community/maintainer-qr.png',
  quickstartUrl: '/quickstart',
  mcpGuideUrl: 'https://github.com/aqm857886159/Nomi/blob/main/docs/guide/capability-core-cli-mcp.md',
  // 首屏宣传片位：文件到了才出播放键 / 循环底片，没到只放海报，页面不缺东西、不报 404。
  // 中英文站分别对应各自语言 90 秒完整宣传片与 15 秒无声循环底片。
  promoFilm: { 'zh-CN': '/assets/video/nomi-promo-zh.mp4', en: '/assets/video/nomi-promo-en.mp4', ja: '/assets/video/nomi-promo-en.mp4' },
  promoLoop: { 'zh-CN': '/assets/video/nomi-promo-loop.mp4', en: '/assets/video/nomi-promo-loop-en.mp4', ja: '/assets/video/nomi-promo-loop-en.mp4' },
})

export const promoStill = (id) => `/assets/promo-0.22/still-${id}.webp`

/** 首页用到的真实界面截图（out-ui2 裁出的 WebP，见 docs/plan/2026-12-07-site-style-a.md）。中英各一张，尺寸写死防跳版。 */
const HOME_SHOT_SIZES = Object.freeze({
  poster: { width: 1600, height: 900 },
  price: { width: 1240, height: 1000 },
  apimart: { width: 1145, height: 125 },
  custom: { width: 1165, height: 545 },
  canvas: { width: 2400, height: 1008 },
})
export const homeShot = (name, locale) => {
  const size = HOME_SHOT_SIZES[name]
  if (!size) throw new Error(`Unknown homepage shot: ${name}`)
  return { src: `/assets/home-2026-12-07/${name}-${locale === 'zh-CN' ? 'zh' : 'en'}.webp`, ...size }
}

const zhCN = {
  path: '/',
  htmlLang: 'zh-CN',
  ogLocale: 'zh_CN',
  meta: {
    title: 'Nomi — 不收订阅费的商业级 AI 视频画布',
    description: '开源 AI 视频画布，不收订阅费：同样的模型价格更低，每一镜点之前就知道大概花多少；接你自己的 Key、中转站或本地 ComfyUI，从剧本到成片在一张画布上做完。',
    imageAlt: 'Nomi：不收订阅费的商业级 AI 视频画布',
  },
  nav: {
    ariaLabel: '主导航',
    features: '功能',
    models: '模型',
    prompts: '提示词',
    skills: '技能',
    pricing: '价格',
    quickstart: '上手',
    github: 'GitHub',
    download: '免费下载',
    menu: '菜单',
    locale: 'EN',
    localeLabel: '切换到英文',
    // 语言建议条：写的是「另一种语言」读者看得懂的话；prefix 是触发它的浏览器语言前缀。
    localeHint: { text: 'View in English →', close: 'Close', lang: 'en', prefix: 'en' },
  },
  hero: {
    eyebrow: 'OPEN SOURCE · AGPL-3.0 · MAC / WINDOWS',
    titleLines: ['不收订阅费的', '商业级 AI 视频画布'],
    lede: '接你自己的中转站、API Key 或本地 ComfyUI，从剧本到成片一站做完，钱只付给你选的模型渠道。',
    download: '免费下载',
    github: '在 GitHub 看源码',
    macNotice: 'macOS 安装包暂未签名或公证，首次打开可能被系统拦截。',
    macInstallHelp: '查看安全打开方法',
    filmLabel: '宣传片',
    posterAlt: 'Nomi 宣传片结尾画面：平台级的做片流程，APIMart 已连接，发送前显示这一镜的约价',
    play: '观看 90 秒完整宣传片（有声）',
    filmMetaBadge: '01:30 · 有声完整版',
    filmDirect: '直接播放 MP4 ↗',
    filmMetaTitle: 'Nomi 90 秒宣传片 — 不收订阅费的商业级 AI 视频画布',
    filmMetaDesc: '从分镜脚本、多角色参考到画布双视图与成片导出的商业级 AI 视频画布。直连自有 API Key、中转站或本地 ComfyUI，每镜发送前明示预估费用，全程无需订阅。',
  },
  price: {
    label: '01 / 价格',
    titleLines: ['同样的模型，', '价格更低。'],
    body: '内置 APIMart，一把 Key 接通主流视频、图片和音乐模型。每一镜点之前，就知道大概花多少。',
    more: '查看完整价格透明页与出处',
    shotAlt: '真实界面：发送键旁的约价与说明',
  },
  yours: {
    label: '02 / 是你的',
    titleLines: ['不收订阅费。', '钱，直接付给模型。'],
    body: '用你自己的 Key、中转站，或本地 ComfyUI。开源，想接什么接什么；项目和成片都在你自己的硬盘上。',
    ways: [
      { id: 'apimart', title: '内置 APIMart', body: '一把 Key，Key 加密存在你的电脑上。', shotAlt: '真实界面：APIMart 已连接' },
      { id: 'custom', title: '中转站与自定义 API', body: '任意 OpenAI 兼容地址，填上地址和 Key 就能接。', shotAlt: '真实界面：本机与自定义接入方式' },
      { id: 'comfyui', title: '本地或云端 ComfyUI', body: '导入你自己的工作流，无需 key。', shotAlt: '' },
    ],
    repoLabel: 'Nomi 的 GitHub 仓库',
  },
  flow: {
    label: '03 / 好用',
    titleLines: ['一个故事，', '拆成一镜一镜。'],
    body: '文稿、分镜、画布、时间轴，一个窗口里做完，导出 MP4。',
    shotAlt: '真实界面：生成画布与六个镜头',
    more: '看全部功能',
    demo: {
      eyebrow: '交互画布演示 · 零花费预览',
      title: '点选或拖动镜头节点，看提示词、选模型、点前先看预估花费',
      reset: '重置位置',
      promptLabel: '镜头提示词',
      modelLabel: '模型选择',
      capsuleFallback: '点前显示预估（见 01 / 价格）',
      capsuleNote: '按 APIMart 公开价估（{date}），不代表最终扣费',
      generateLabel: '生成这一镜',
      openTitle: '在 Nomi 中打开这个项目',
      openBody: '官网仅做零花费结构演示，不代扣费、不存账号。安装桌面端后，用你自己的 Key、中转站或本地 ComfyUI 一键生成，成片留在你自己的硬盘。',
      openCta: '在 Nomi 中打开',
      openGuide: '4 步快速上手',
      nodes: [
        {
          id: 'shot-1',
          tag: '镜 01',
          title: '废墟里的小机器人',
          mode: '图生视频 · 5s',
          durationSeconds: 5,
          defaultModel: 'kling-3-720p',
          prompt: '黄昏老街砖墙边，被遗弃的小机器人坐在地上，胸口指示灯微微闪烁，暖色逆光',
          shot: '/assets/home-2026-12-07/shot-1.webp',
          alt: '镜头 1：废墟里的小机器人',
        },
        {
          id: 'shot-2',
          tag: '镜 02',
          title: '男孩发现机器人',
          mode: '关键帧 · 1K/2K',
          durationSeconds: 1,
          defaultModel: 'nano-banana-pro-2k',
          prompt: '背着双肩包的小男孩蹲下来，惊喜地看着地面上的小机器人，电影级柔光',
          shot: '/assets/home-2026-12-07/shot-2.webp',
          alt: '镜头 2：男孩发现机器人',
        },
        {
          id: 'shot-3',
          tag: '镜 03',
          title: '带它回家',
          mode: '文生视频 · 5s',
          durationSeconds: 5,
          defaultModel: 'kling-3-1080p',
          prompt: '男孩抱着小机器人走过落叶铺满的石板路，背影，路灯亮起',
          shot: '/assets/home-2026-12-07/shot-3.webp',
          alt: '镜头 3：带它回家',
        },
      ],
    },
  },
  community: {
    label: '社区',
    title: '不收订阅费、开源本地优先的 AI 视频画布。',
    description: 'Nomi 是一个人起头的开源项目，更新很快。遇到问题直接说，大家都会碰到的会并进主线；想一起做或接新模型，欢迎来。',
    discussion: '讨论区',
    issues: '报问题',
    bilibili: 'B 站',
    authorAlt: 'Nomi 维护者微信二维码',
    groupAlt: 'Nomi 用户群微信二维码',
    groupTitle: 'Nomi 用户群',
    groupScan: '微信扫码',
    groupValid: '{date}前有效',
    authorTitle: '维护者微信',
    authorAdd: '加好友可拉你进群',
    expiredTitle: '加维护者进群',
    expiredSub: '群码更新中 · {wechatId}',
    teamsWechat: '微信 {wechatId}',
    teamsTitle: '团队要把 Nomi 放进真实生产流程？',
    teamsDescription: '定制开发、系统集成、AGPL 合规部署、长期迭代。',
    submit: '提交项目需求',
  },
  footer: {
    sitemapLabel: '站内导航',
    pricing: '价格透明',
    calculator: '成本计算器',
    changelog: '更新日志',
    faq: '常见问题',
    alternatives: '对比 LibTV',
    docs: '教程',
    community: '社区',
    openSource: 'GitHub 源码',
    license: 'AGPL-3.0 开源',
    locale: 'English',
  },
  quickstart: {
    path: '/quickstart',
    meta: {
      title: 'Nomi 快速上手：从下载到第一个镜头',
      description: '四步上手 Nomi：下载安装、接一个模型、跟 Agent 说你想拍什么、挑片排片导出。附常见问题：要花多少钱、要不要显卡、素材会不会上传。',
      imageAlt: 'Nomi 快速上手',
    },
    eyebrow: '快速上手',
    titleLead: '从下载，',
    titleEmphasis: '到第一个镜头。',
    lede: '四步。唯一要准备的是一个模型供应商的 Key——没有的话，第二步告诉你去哪拿。',
    steps: [
      { id: 'install', label: '下载安装', title: '下载对应你电脑的安装包', description: '安装包暂时没有做签名，第一次打开系统会拦一下，照下面做就行。' },
      { id: 'connect', label: '接模型', title: '接一个模型，贴一个 Key', description: '打开「设置 → 模型」，选 APIMart 或 Kie.ai，贴上在它们官网拿到的 Key，常用的图片、视频、对话模型就都能用了。也可以接你自己的中转站或本地 ComfyUI；不想自己弄，点「用 AI 帮我接入」交给 Claude Code 或 Codex。', image: promoStill('newmodel'), imageAlt: '设置里的「用 AI 帮我接入」卡片' },
      { id: 'ask', label: '跟 Agent 说', title: '说你想拍什么', description: `新建项目，在右边的 Agent 面板里用大白话说：拍什么、几个镜头、大概多长。${zhPermissionSummary}`, image: promoStill('agent'), imageAlt: 'Agent 在画布上出了四张关键帧' },
      { id: 'export', label: '挑片导出', title: '挑满意的版本，排好，导出', description: '不满意的镜头在分镜表里改提示词、换模型、再生成一版；角色要统一就锁一张参考卡。排好时间轴，导出 MP4。', image: promoStill('storyboard'), imageAlt: '分镜表里四个镜头都已出片' },
    ],
    installTip: 'macOS：第一次打开被拦时，到「系统设置 → 隐私与安全性」点「仍要打开」。Windows：提示风险时点「更多信息 → 仍要运行」。',
    faqTitle: '常见问题',
    faq: [
      { question: '要花多少钱？', answer: 'Nomi 本身免费。生成的费用按你接的那家供应商的价格，直接由你和它结算；接免费模型（比如魔搭社区的部分模型）或本地 ComfyUI 就不花钱。' },
      { question: '没有独立显卡能用吗？', answer: '能。默认走云端 API，普通笔记本就够。本地 ComfyUI 是可选的，想省钱、有显卡再接。' },
      { question: '我的素材会被上传吗？', answer: '项目都存在你自己的电脑上。只有在调用外部模型时，才把完成这一次生成必需的内容发给你配置的那家供应商。' },
      { question: 'Agent 能直接给我出成片吗？', answer: '它能从一句话做到人物、关键帧、视频，再排进时间轴；最后一步导出目前要你自己点一下。长任务中途它可能会停下来确认，回一句「继续」就行。' },
    ],
    routesTitle: '我想做 X，走哪条路',
    routes: [
      { id: 'same-face', title: '让同一个人在每个镜头里长一样', body: '给角色锁一张参考卡。分镜表里用到它的镜头都会带上这张参考，模型就知道是同一个人。', link: '/prompts/character', linkLabel: '角色设定提示词' },
      { id: 'blocking', title: '比较同一个镜头的多个版本', body: '在生成画布里对同一节点重做多次，历次版本并排保留；选定满意的那一版再往后接视频或进时间轴。', link: '/features#canvas-versions', linkLabel: '画布多版本' },
      { id: 'camera', title: '让镜头动起来', body: '在提示词库的「运镜」里挑一种写法（推、拉、摇、跟、环绕……），套到镜头上，或者抄进提示词里。', link: '/prompts/camera', linkLabel: '运镜提示词' },
      { id: 'pick-model', title: '不知道用哪个模型', body: '先看模型库：每个模型能做哪几种生成、能放几份参考、最长多久、哪几家能接，都列在一页上。', link: '/models', linkLabel: '模型库' },
      { id: 'sound', title: '加字幕、配乐', body: '切到「预览」，在时间轴下方点「+ 字幕」「+ 配乐」，排好后导出 MP4。', link: null, linkLabel: null },
      { id: 'lip-sync', title: '精确对口型', body: '暂时不支持。需要对口型的镜头，先用别的工具做好再导进来。', link: null, linkLabel: null },
    ],
    gotchasTitle: '卡住了看这里',
    gotchas: [
      { id: 'no-generate', title: '接了模型，却生成不了', body: '看模型框里这个模型有没有标「不可用」和原因：多半是 Key 没贴对，或者这一家还没给你开通这个模型。换一家能接的，或按提示去供应商后台开通。' },
      { id: 'faces-differ', title: '每个镜头的脸都不一样', body: '检查镜头有没有连上角色参考卡。没连，模型就不知道是谁；连上后重新生成那几个镜头。' },
      { id: 'agent-stops', title: 'Agent 做到一半停了', body: '长任务中途它会停下来让你确认，尤其是要花钱的时候。看一眼它问的是什么，回一句「继续」就行。' },
    ],
    nextTitle: '接着看',
    next: [
      { path: '/features', label: '全部功能' },
      { path: '/models', label: '模型库' },
      { path: '/prompts', label: '提示词库' },
      { path: '/skills', label: '技能库' },
    ],
    mcpGuide: 'MCP 指南',
  },
  download: {
    meta: 'macOS · Windows · AGPL-3.0 · 不用注册',
    title: '选择适合这台电脑的版本',
    description: '能识别系统时会直接下载；无法可靠判断 Mac 芯片时，请选择对应安装包。',
    windows: 'Windows x64',
    windowsHint: 'Windows 10 / 11 · .exe 安装包',
    macArm: 'Mac Apple 芯片',
    macArmHint: 'macOS 12+ · M1 / M2 / M3 / M4 · .dmg 安装包',
    macIntel: 'Mac Intel 芯片',
    macIntelHint: 'macOS 12+ · Intel 处理器 · .dmg 安装包',
    macGuideTitle: 'macOS 第一次打开',
    macGuideSummary: '当前 macOS 安装包未使用 Apple Developer ID 签名，也未经过 Apple 公证。请只使用本页或 Nomi GitHub 官方仓库的下载链接。',
    macSteps: [
      '下载对应的 DMG，双击打开，把 Nomi 拖到“应用程序”上。',
      '从“应用程序”打开 Nomi。第一次会被系统拦下：关掉提示，不要点“移到废纸篓”。',
      '打开“系统设置” → “隐私与安全性”，往下找到“安全性”，在 Nomi 那条提示旁点“仍要打开”并确认（macOS 12 在“系统偏好设置” → “安全性与隐私” → “通用”里）。',
    ],
    macDamaged: '仅当 macOS 提示 Nomi“已损坏”时：先确认安装包来自上述官方链接，再打开“终端”运行：',
    macCommand: 'xattr -dr com.apple.quarantine "/Applications/Nomi.app"',
    macSafety: '不需要、也不要全局关闭 Gatekeeper。',
  },
  a11y: {
    skip: '跳到主要内容',
    close: '关闭',
  },
}

const english = {
  path: '/en/',
  htmlLang: 'en',
  ogLocale: 'en_US',
  meta: {
    title: 'Nomi — Pro-grade AI video canvas. No subscription.',
    description: 'Open-source AI video canvas, no subscription: the same models at lower prices, a rough cost before every shot, your own key, relay or local ComfyUI, one canvas.',
    imageAlt: 'Nomi: pro-grade AI video canvas, no subscription',
  },
  nav: {
    ariaLabel: 'Primary navigation',
    features: 'Features',
    models: 'Models',
    prompts: 'Prompts',
    skills: 'Skills',
    pricing: 'Pricing',
    quickstart: 'Get started',
    github: 'GitHub',
    download: 'Free download',
    menu: 'Menu',
    locale: '中文',
    localeLabel: 'Switch to Chinese',
    localeHint: { text: '查看中文版 →', close: '关闭', lang: 'zh-CN', prefix: 'zh' },
  },
  hero: {
    eyebrow: 'OPEN SOURCE · AGPL-3.0 · MAC / WINDOWS',
    titleLines: ['Pro-grade AI video canvas.', 'No subscription.'],
    lede: 'Connect your own relay, API key or local ComfyUI, go from script to finished film in one place, and pay only the model provider you choose.',
    download: 'Free download',
    github: 'View source on GitHub',
    macNotice: 'The macOS build is not yet signed or notarized, so macOS may block the first launch.',
    macInstallHelp: 'View safe opening steps',
    filmLabel: 'Film',
    posterAlt: 'The Nomi generation view: a shot on the canvas, with the cost estimate shown before sending',
    play: 'Watch 90s full film (with sound)',
    filmMetaBadge: '01:30 · Full sound',
    filmDirect: 'Open MP4 directly ↗',
    filmMetaTitle: 'Nomi 90s Film — Pro-grade AI video canvas. No subscription.',
    filmMetaDesc: 'Pro-grade AI video canvas from script and storyboard to timeline export. Connect your own API key, relay, or local ComfyUI with per-shot cost estimates before sending.',
  },
  price: {
    label: '01 / PRICE',
    titleLines: ['Same models,', 'lower prices.'],
    body: 'APIMart is built in: one key connects mainstream video, image and music models. Before every shot, you see roughly what it will cost.',
    more: 'See full transparent pricing & sources',
    shotAlt: 'Real UI: the cost estimate next to the send button',
  },
  yours: {
    label: '02 / YOURS',
    titleLines: ['No subscription.', 'Pay the models directly.'],
    body: 'Use your own key, a relay, or local ComfyUI. It is open source, so connect whatever you want; projects and finished films stay on your own disk.',
    ways: [
      { id: 'apimart', title: 'Built-in APIMart', body: 'One key, stored encrypted on your computer.', shotAlt: 'Real UI: APIMart connected' },
      { id: 'custom', title: 'Relays and custom APIs', body: 'Any OpenAI-compatible endpoint: add its URL and key to connect.', shotAlt: 'Real UI: local and custom connection options' },
      { id: 'comfyui', title: 'Local or cloud ComfyUI', body: 'Import your own workflows, no key needed.', shotAlt: '' },
    ],
    repoLabel: 'Nomi on GitHub',
  },
  flow: {
    label: '03 / WORKFLOW',
    titleLines: ['One story,', 'shot by shot.'],
    body: 'Script, storyboard, canvas and timeline in one window, exported as MP4.',
    shotAlt: 'Real UI: the generation canvas with six shots',
    more: 'See all features',
    demo: {
      eyebrow: 'INTERACTIVE CANVAS DEMO · ZERO COST',
      title: 'Select or drag a shot node to inspect its prompt, switch models, and preview the estimate before running',
      reset: 'Reset layout',
      promptLabel: 'Shot prompt',
      modelLabel: 'Model',
      capsuleFallback: 'Est. shown before run (see 01 / Price)',
      capsuleNote: 'Estimated at APIMart public rate ({date}); actual provider billing applies',
      generateLabel: 'Generate shot',
      openTitle: 'Open this project in Nomi',
      openBody: 'This web preview never calls paid APIs or asks for an account. Open Nomi on desktop to generate with your own key, relay or local ComfyUI — files stay on your disk.',
      openCta: 'Open in Nomi',
      openGuide: 'Quick start guide',
      nodes: [
        {
          id: 'shot-1',
          tag: 'Shot 01',
          title: 'Robot in the alley',
          mode: 'Image to video · 5s',
          durationSeconds: 5,
          defaultModel: 'kling-3-720p',
          prompt: 'Dusk brick alley, an abandoned little robot leaning by the wall, warm chest light pulsing gently',
          shot: '/assets/home-2026-12-07/shot-1.webp',
          alt: 'Shot 1: Robot in the alley',
        },
        {
          id: 'shot-2',
          tag: 'Shot 02',
          title: 'Boy finds the robot',
          mode: 'Keyframe · 1K/2K',
          durationSeconds: 1,
          defaultModel: 'nano-banana-pro-2k',
          prompt: 'A boy with a backpack crouching down, smiling at the small robot on the ground, soft cinematic backlight',
          shot: '/assets/home-2026-12-07/shot-2.webp',
          alt: 'Shot 2: Boy finds the robot',
        },
        {
          id: 'shot-3',
          tag: 'Shot 03',
          title: 'Carrying it home',
          mode: 'Text to video · 5s',
          durationSeconds: 5,
          defaultModel: 'kling-3-1080p',
          prompt: 'Boy carrying the small robot down a leaf-covered cobblestone street at sunset, back view, streetlamps lighting up',
          shot: '/assets/home-2026-12-07/shot-3.webp',
          alt: 'Shot 3: Carrying it home',
        },
      ],
    },
  },
  community: {
    label: 'COMMUNITY',
    title: 'An open-source, local-first AI video canvas.',
    description: 'Nomi is an open-source project started by one person, and it moves fast. Tell us what breaks — anything everyone runs into goes into the mainline. Want to build or connect new models with us? Come on in.',
    discussion: 'Discussions',
    issues: 'Issues',
    bilibili: 'Bilibili',
    authorAlt: 'WeChat QR code for the Nomi maintainer',
    groupAlt: 'WeChat QR code for the Nomi user group',
    groupTitle: 'Nomi user group',
    groupScan: 'Scan with WeChat',
    groupValid: 'Valid until {date}',
    authorTitle: 'Maintainer on WeChat',
    authorAdd: 'Add as a friend to be invited',
    expiredTitle: 'Add the maintainer to join',
    expiredSub: 'Group code refreshing · {wechatId}',
    teamsWechat: 'WeChat {wechatId}',
    teamsTitle: 'Putting Nomi into a real production workflow?',
    teamsDescription: 'Custom builds, integrations, AGPL-compliant deployment, and ongoing iteration.',
    submit: 'Submit a project brief',
  },
  footer: {
    sitemapLabel: 'Site navigation',
    pricing: 'Pricing',
    calculator: 'Cost calculator',
    changelog: 'Changelog',
    faq: 'FAQ',
    alternatives: 'Compare with LibTV',
    docs: 'Docs',
    community: 'Community',
    openSource: 'Source on GitHub',
    license: 'Open source · AGPL-3.0',
    locale: '简体中文',
  },
  quickstart: {
    path: '/en/quickstart',
    meta: {
      title: 'Nomi quick start: from download to your first shot',
      description: 'Get started with Nomi in four steps: install, connect a model, tell the agent what to make, then keep the good takes and export. FAQ: cost, GPU, privacy.',
      imageAlt: 'Nomi quick start',
    },
    eyebrow: 'Quick start',
    titleLead: 'From download',
    titleEmphasis: 'to your first shot.',
    lede: 'Four steps. The only thing to prepare is one provider key — step two tells you where to get it.',
    steps: [
      { id: 'install', label: 'Install', title: 'Download the build for your computer', description: 'The installers are not code-signed yet, so the first launch gets a warning. Here’s how to get past it.' },
      { id: 'connect', label: 'Connect', title: 'Connect a model with one key', description: 'Open Settings → Models, pick APIMart or Kie.ai, and paste the key from their site — the common image, video and chat models are ready. You can also add your own relay or local ComfyUI, or click “Let AI connect it for me” and hand it to Claude Code or Codex.', image: promoStill('newmodel'), imageAlt: 'The “Let AI connect it for me” card in settings' },
      { id: 'ask', label: 'Ask', title: 'Say what you want to make', description: `Create a project and tell the agent panel on the right, in plain words: what, how many shots, roughly how long. ${enPermissionSummary}`, image: promoStill('agent'), imageAlt: 'The agent put four keyframes on the canvas' },
      { id: 'export', label: 'Export', title: 'Keep the good takes, arrange, export', description: 'For a shot you don’t like, change the prompt or the model in the storyboard and generate again; lock a reference card to keep a character consistent. Arrange the timeline and export MP4.', image: promoStill('storyboard'), imageAlt: 'All four shots generated in the storyboard' },
    ],
    installTip: 'macOS: if the first launch is blocked, open System Settings → Privacy & Security and click Open Anyway. Windows: on the SmartScreen prompt choose More info → Run anyway.',
    faqTitle: 'FAQ',
    faq: [
      { question: 'How much does it cost?', answer: 'Nomi itself is free. Generation costs whatever your provider charges, settled directly between you and them. Free models (some on ModelScope, for example) and local ComfyUI cost nothing.' },
      { question: 'Do I need a GPU?', answer: 'No. By default Nomi uses cloud APIs, so an ordinary laptop is enough. Local ComfyUI is optional — add it if you have a GPU and want to save money.' },
      { question: 'Is my footage uploaded?', answer: 'Projects live on your own computer. Only when you call an external model does the content that generation needs go to the provider you configured.' },
      { question: 'Can the agent hand me a finished film?', answer: 'It can go from one sentence to characters, keyframes and video, and lay them on the timeline. Export is still one click by you. On long tasks it may pause to check in — reply “continue”.' },
    ],
    routesTitle: 'I want to do X — which way?',
    routes: [
      { id: 'same-face', title: 'Keep the same person in every shot', body: 'Lock a reference card for the character. Every storyboard shot that uses it carries the reference, so the model knows it is the same person.', link: '/prompts/character', linkLabel: 'Character prompts' },
      { id: 'blocking', title: 'Compare multiple takes of the same shot', body: 'Rerun any shot node on the canvas to keep every version side by side; pick your favorite take before generating video or sending to the timeline.', link: '/features#canvas-versions', linkLabel: 'Multi-version canvas' },
      { id: 'camera', title: 'Make the camera move', body: 'Pick a move under Camera in the prompt library (dolly in, pull back, pan, follow, orbit…) and apply it to the shot or copy it into your prompt.', link: '/prompts/camera', linkLabel: 'Camera prompts' },
      { id: 'pick-model', title: 'Not sure which model to use', body: 'Start with the model library: modes, reference limits, durations and where to connect each model, all on one page.', link: '/models', linkLabel: 'Models' },
      { id: 'sound', title: 'Add captions and music', body: 'Switch to Preview and use “+ Captions” and “+ Music” under the timeline, then export MP4.', link: null, linkLabel: null },
      { id: 'lip-sync', title: 'Precise lip sync', body: 'Not supported yet. For shots that need it, make them in another tool and import the result.', link: null, linkLabel: null },
    ],
    gotchasTitle: 'If you get stuck',
    gotchas: [
      { id: 'no-generate', title: 'I connected a model but cannot generate', body: 'Check whether the model picker marks the model as unavailable and why: usually the key is wrong or that provider has not enabled the model for you. Switch to another provider or enable it in the provider’s console.' },
      { id: 'faces-differ', title: 'The face changes from shot to shot', body: 'Check that the shots are connected to the character’s reference card. Without it the model does not know who it is; connect it and regenerate those shots.' },
      { id: 'agent-stops', title: 'The agent stopped halfway', body: 'On long tasks it pauses to confirm, especially before spending money. Read what it is asking and reply “continue”.' },
    ],
    nextTitle: 'Keep going',
    next: [
      { path: '/features', label: 'All features' },
      { path: '/models', label: 'Models' },
      { path: '/prompts', label: 'Prompts' },
      { path: '/skills', label: 'Skills' },
    ],
    mcpGuide: 'MCP guide',
  },
  download: {
    meta: 'macOS · Windows · AGPL-3.0 · No account',
    title: 'Choose the version for this computer',
    description: 'Nomi downloads directly when the platform is known. If the Mac chip cannot be detected reliably, choose the matching installer.',
    windows: 'Windows x64',
    windowsHint: 'Windows 10 / 11 · .exe installer',
    macArm: 'Mac with Apple silicon',
    macArmHint: 'macOS 12+ · M1 / M2 / M3 / M4 · .dmg installer',
    macIntel: 'Mac with Intel',
    macIntelHint: 'macOS 12+ · Intel processor · .dmg installer',
    macGuideTitle: 'First launch on macOS',
    macGuideSummary: 'The current macOS build is not Apple Developer ID signed or notarized. Only use download links on this site or in the official Nomi GitHub repository.',
    macSteps: [
      'Download the matching DMG, open it, and drag Nomi onto Applications.',
      'Open Nomi from Applications. The first launch is blocked: close the prompt, and don’t choose Move to Trash.',
      'Open System Settings → Privacy & Security, scroll down to Security, click Open Anyway next to the Nomi message, and confirm (on macOS 12: System Preferences → Security & Privacy → General).',
    ],
    macDamaged: 'Only if macOS says Nomi is “damaged”: confirm the installer came from an official link above, then open Terminal and run:',
    macCommand: 'xattr -dr com.apple.quarantine "/Applications/Nomi.app"',
    macSafety: 'You do not need to disable Gatekeeper globally, and should not do so.',
  },
  a11y: {
    skip: 'Skip to main content',
    close: 'Close',
  },
}

const japanese = {
  path: '/ja/', htmlLang: 'ja', ogLocale: 'ja_JP',
  meta: {
    title: 'Nomi | サブスク不要のAI映像制作ツール',
    description: '脚本から絵コンテ、カットの生成、MP4の書き出しまで、Nomiひとつで。手持ちのAPIキーやローカルのComfyUIを使えて、生成前にカットごとの概算料金も確認できます。',
    imageAlt: 'Nomiの映像制作キャンバス（英語版）',
  },
  nav: {
    ariaLabel: 'メインメニュー', features: '機能', models: 'モデル', prompts: 'プロンプト（英語）', skills: 'スキル（英語）',
    pricing: '料金', quickstart: '使い方', github: 'GitHub', download: '無料で入手', menu: 'メニュー',
    locale: '中文', localeLabel: '中国語に切り替える',
    localeHint: { text: '查看中文版 →', close: '关闭', lang: 'zh-CN', prefix: 'zh' },
  },
  hero: {
    eyebrow: 'オープンソース · AGPL-3.0 · Mac / Windows',
    titleLines: ['AIで映像をつくる。', 'サブスクなしで。'],
    lede: '脚本を書いて、カットをつないで、一本の作品に。手持ちのAPIキーや中継サービス、ローカルのComfyUIが使えます。生成料金は利用先に直接お支払いください。',
    download: '無料ダウンロード', github: 'GitHubでソースを見る',
    macNotice: 'Mac版は署名・公証前のため、初回起動時に警告が出ることがあります。', macInstallHelp: '開き方を確認する',
    filmLabel: '紹介映像', posterAlt: 'キャンバス上のカットと生成前の概算料金（英語版）',
    play: '紹介映像を再生（90秒・英語音声）', filmMetaBadge: '01:30 · 英語音声', filmDirect: 'MP4で開く ↗',
    filmMetaTitle: '90秒でわかるNomiの映像制作（英語）', filmMetaDesc: '脚本を絵コンテに起こし、カットを生成してタイムラインで仕上げるまでの流れを紹介します。',
  },
  price: {
    label: '01 / 料金', titleLines: ['同じモデルでも、', '料金に差が出ます。'],
    body: 'APIMartのキーがひとつあれば、動画・画像・音楽の主要モデルを使えます。生成する前に、カットごとに費用の目安がわかります。',
    more: '料金表と出典を見る', shotAlt: '送信ボタンの横に表示される概算料金',
  },
  yours: {
    label: '02 / 接続先', titleLines: ['月額料金は不要。', '接続先も自由です。'],
    body: 'APIキーを使うか、中継サービスを通すか、手元でComfyUIを動かすか。作品に合わせて選べます。プロジェクトも完成映像も自分のパソコンに残ります。',
    ways: [
      { id: 'apimart', title: 'APIMartに接続', body: 'キーはひとつ。パソコン上で暗号化して保存します。', shotAlt: 'APIMartの接続設定' },
      { id: 'custom', title: '中継サービスや独自のAPI', body: 'OpenAI互換の接続先なら、URLとキーを入力するだけです。', shotAlt: 'ローカル環境と独自APIの接続設定' },
      { id: 'comfyui', title: 'ComfyUI', body: 'ローカルでもクラウドでも、使い慣れたワークフローを読み込めます。', shotAlt: '' },
    ],
    repoLabel: 'GitHubでNomiを見る',
  },
  flow: {
    label: '03 / 制作の流れ', titleLines: ['カットを重ねて、', 'ひとつの物語に。'],
    body: '脚本、絵コンテ、キャンバス、タイムラインをひとつの画面で行き来しながら、最後はMP4に書き出せます。',
    shotAlt: '6カットを並べた生成キャンバス', more: 'すべての機能を見る',
    demo: {
      eyebrow: '無料で試せるキャンバス',
      title: 'カットを選んでプロンプトを確認。ノードを動かしたり、モデルを切り替えて概算料金を比べたりできます。',
      reset: '配置を戻す', promptLabel: 'カットのプロンプト', modelLabel: 'モデル',
      capsuleFallback: '生成前に概算を表示', capsuleNote: 'APIMartの公開料金（{date}）に基づく概算です。実際の請求額は接続先によって異なります。',
      generateLabel: 'カットを生成', openTitle: 'このプロジェクトをNomiで開く',
      openBody: 'プレビューは登録も料金も不要です。実際に生成するには、デスクトップ版にAPIキーや中継サービス、ローカルのComfyUIを接続してください。素材は手元に保存されます。',
      openCta: 'Nomiで開く', openGuide: '使い方を見る',
      nodes: [
        { tag: 'カット01', title: '路地裏のロボット', mode: '画像から動画 · 5秒',
          prompt: '夕暮れの路地裏。れんがの壁にもたれた小さなロボットの胸で、暖かな光がゆっくりと明滅している。', alt: '路地裏に置き去りにされたロボット' },
        { tag: 'カット02', title: '少年との出会い', mode: 'キーフレーム · 1K/2K',
          prompt: 'リュックを背負った少年がしゃがみ込み、足元のロボットにほほ笑む。映画のワンシーンのような柔らかい逆光。', alt: 'ロボットを見つけた少年' },
        { tag: 'カット03', title: '一緒に帰ろう', mode: '文章から動画 · 5秒',
          prompt: '日暮れの石畳に落ち葉が積もる。小さなロボットを抱えて歩く少年を背後から追うと、街灯が一つずつともる。', alt: 'ロボットを抱えて家路につく少年' },
      ].map((copy, i) => {
        const { id, durationSeconds, defaultModel, shot } = english.flow.demo.nodes[i]
        return { id, durationSeconds, defaultModel, shot, ...copy }
      }),
    },
  },
  community: {
    label: 'コミュニティ', title: '手元でつくる、オープンソースの映像制作ツール。',
    description: 'Nomiは一人の開発者から始まりました。制作中に困ったことがあれば、ぜひお知らせください。新しいモデルの接続や開発に参加したい方も歓迎します。',
    discussion: '意見交換', issues: '不具合を報告', bilibili: 'Bilibili',
    authorAlt: '開発者のWeChatのQRコード', groupAlt: 'NomiユーザーグループのWeChatのQRコード',
    groupTitle: 'Nomiユーザーグループ', groupScan: 'WeChatでスキャン', groupValid: '{date}まで有効',
    authorTitle: '開発者のWeChat', authorAdd: '友だちに追加すると招待を受け取れます',
    expiredTitle: '開発者に招待を依頼する', expiredSub: 'グループのQRコードを更新中 · {wechatId}', teamsWechat: 'WeChat {wechatId}',
    teamsTitle: '制作現場への導入をご検討中の方へ', teamsDescription: 'カスタマイズや他のツールとの連携、AGPLに沿った導入、運用後の改善もご相談ください。',
    submit: 'プロジェクトについて相談する',
  },
  footer: {
    sitemapLabel: 'サイト内のリンク', pricing: '料金', calculator: '費用計算（英語）', changelog: '更新履歴（英語）',
    faq: 'よくある質問', alternatives: 'LibTVとの比較（英語）', docs: 'ガイド', community: 'コミュニティ',
    openSource: 'GitHubでソースを見る', license: 'オープンソース · AGPL-3.0', locale: '简体中文',
  },
  quickstart: {
    path: '/ja/quickstart',
    meta: {
      title: 'Nomiの使い方 | インストールから最初のカットまで',
      description: 'Nomiをインストールしてモデルを接続し、つくりたい映像を伝えてMP4に書き出すまでの4ステップ。人物の顔をそろえるコツや、生成できないときの確認方法も紹介します。',
      imageAlt: 'Nomiの使い方',
    },
    eyebrow: 'クイックスタート', titleLead: 'ダウンロードから', titleEmphasis: '最初のカットまで。',
    lede: '4つのステップで短い映像をつくりましょう。クラウドで生成するためのAPIキーは、ステップ2で用意できます。',
    steps: [
      { id: 'install', label: 'インストール', title: 'パソコンに合った版をダウンロード', description: 'インストーラーは署名前のため、初回は警告が出ることがあります。公式の配布元から入手したことを確認してから進めてください。' },
      { id: 'connect', label: '接続', title: 'APIキーでモデルをつなぐ', description: '設定のモデル一覧でAPIMartかKie.aiを選び、各社のサイトで発行したキーを貼り付けます。中継サービスやローカルのComfyUIも使えます。接続作業はClaude CodeやCodexにも頼めます。', image: promoStill('newmodel'), imageAlt: '外部のAIに接続作業を依頼する設定画面' },
      { id: 'ask', label: '指示', title: 'つくりたい映像を伝える', description: '新規プロジェクトを開き、右のエージェントに「夕暮れの路地で少年がロボットを拾う場面を、3カットで15秒に」のように伝えます。初期設定では生成前に確認が入ります。自動実行に切り替えても、取り消せない操作は毎回確認します。', image: promoStill('agent'), imageAlt: 'エージェントがキャンバスに並べた4枚のキーフレーム' },
      { id: 'export', label: '書き出し', title: 'テイクを選び、順番を整えて書き出す', description: '気になるカットだけ、絵コンテでプロンプトやモデルを変えて撮り直せます。人物の顔をそろえるには参照カードを固定します。タイムラインで順番と尺を整え、MP4に書き出しましょう。', image: promoStill('storyboard'), imageAlt: '4カットの生成が完了した絵コンテ' },
    ],
    installTip: 'Macでは「システム設定」→「プライバシーとセキュリティ」→「このまま開く」を選びます。WindowsでSmartScreenが表示されたら「詳細情報」→「実行」を選びます。',
    faqTitle: 'よくある質問',
    faq: [
      { question: '料金はいくらですか？', answer: 'Nomi本体は無料です。生成料金は接続先に直接支払います。ModelScopeなどの無料枠や手元のComfyUIも使えます。' },
      { question: '高性能なGPUは必要ですか？', answer: 'クラウドAPIを使う場合は一般的なノートパソコンで十分です。GPUをお持ちなら、ローカルのComfyUIで生成することもできます。' },
      { question: '素材はアップロードされますか？', answer: 'プロジェクトは手元に保存されます。外部モデルを呼び出すときは、その生成に必要な素材や指示が接続先に送られます。' },
      { question: '仕上げまでエージェントに任せられますか？', answer: '人物やキーフレーム、動画の生成からタイムラインへの配置まで頼めます。最後の書き出しは自分で行います。途中で確認が入ったら内容を読んで返答してください。' },
    ],
    routesTitle: 'こんな映像をつくるには',
    routes: [
      { id: 'same-face', title: 'どのカットにも同じ人物を出したい', body: '人物の参照カードを固定し、登場するカットにつなげます。毎回同じ画像をモデルに渡せます。', link: '/prompts/character', linkLabel: '人物のプロンプト（英語）' },
      { id: 'blocking', title: '同じカットの別テイクを比べたい', body: 'キャンバスで同じノードから再生成すると、前のテイクも残ります。並べて見比べてから動画化や編集に進めます。', link: '/features#canvas-versions', linkLabel: 'テイクの管理方法' },
      { id: 'camera', title: 'カメラを動かしたい', body: 'プロンプト集から寄り、引き、パン、追従、回り込みなどの動きを選び、カットに適用します。', link: '/prompts/camera', linkLabel: 'カメラワークの例（英語）' },
      { id: 'pick-model', title: 'どのモデルを使うか迷っている', body: 'モデル一覧で生成方法、尺、対応サービスを見比べてみましょう。', link: '/models', linkLabel: 'モデル一覧' },
      { id: 'sound', title: '字幕と音楽を入れたい', body: 'プレビューに切り替え、タイムラインの下から字幕や音楽を追加してMP4に書き出します。', link: null, linkLabel: null },
      { id: 'lip-sync', title: '口の動きをセリフに合わせたい', body: '正確なリップシンクにはまだ対応していません。専用ツールで処理した映像を読み込んでください。', link: null, linkLabel: null },
    ],
    gotchasTitle: '困ったときは',
    gotchas: [
      { id: 'no-generate', title: 'モデルを接続しても生成できない', body: 'モデル選択欄で利用できない理由を確認してください。キーが正しいか、接続先でそのモデルが有効になっているかを確認します。' },
      { id: 'faces-differ', title: 'カットごとに顔が変わる', body: '人物の参照カードがそれぞれのカットにつながっているか確認し、気になるカットだけ再生成します。' },
      { id: 'agent-stops', title: 'エージェントが途中で止まった', body: '長い作業や料金が発生する処理の前に、確認を待っていることがあります。質問を読み、問題がなければ続行を指示してください。' },
    ],
    nextTitle: '次に試すこと',
    next: [
      { path: '/features', label: '機能一覧' }, { path: '/models', label: 'モデル一覧' },
      { path: '/prompts', label: 'プロンプト集（英語）' }, { path: '/skills', label: 'スキル集（英語）' },
    ],
    mcpGuide: 'MCPガイド（中国語）',
  },
  download: {
    meta: 'macOS · Windows · AGPL-3.0 · アカウント不要',
    title: 'パソコンに合った版を選んでください',
    description: '機種を判別できた場合はそのままダウンロードが始まります。Macのチップを判別できない場合は、対応するインストーラーを選んでください。',
    windows: 'Windows x64', windowsHint: 'Windows 10 / 11 · .exe形式',
    macArm: 'Appleシリコン搭載Mac', macArmHint: 'macOS 12以降 · M1 / M2 / M3 / M4 · .dmg形式',
    macIntel: 'Intel搭載Mac', macIntelHint: 'macOS 12以降 · Intelプロセッサ · .dmg形式',
    macGuideTitle: 'Macで初めて起動するとき',
    macGuideSummary: 'Mac版はAppleのDeveloper IDによる署名と公証をまだ受けていません。このサイトかNomi公式のGitHubから入手した場合にのみ、次の手順で開いてください。',
    macSteps: [
      '機種に合ったDMGを開き、Nomiを「アプリケーション」にドラッグします。',
      '「アプリケーション」からNomiを開きます。警告が出たらゴミ箱に移さず、いったん閉じます。',
      '「システム設定」→「プライバシーとセキュリティ」でNomiの「このまま開く」を選び、確認します。macOS 12では「システム環境設定」→「セキュリティとプライバシー」→「一般」を開きます。',
    ],
    macDamaged: '「壊れている」と表示された場合に限り、公式の配布元から入手したことを再確認し、ターミナルで次のコマンドを実行します。',
    macCommand: english.download.macCommand,
    macSafety: 'Gatekeeperをシステム全体で無効にする必要はありません。有効のままお使いください。',
  },
  a11y: { skip: '本文へ移動', close: '閉じる' },
}

export const contentByLocale = Object.freeze({ 'zh-CN': zhCN, en: english, ja: japanese })

function compareParity(left, right, path = '') {
  const location = path || 'root'
  if (typeof left === 'number' || typeof right === 'number') {
    if (left !== right) throw new Error(`Locale parity error at ${location}`)
    return
  }
  if (typeof left === 'string' || typeof right === 'string') {
    // 空字符串只允许两边同时为空（文件夹树的根那一行没有说明）。
    if (typeof left !== 'string' || typeof right !== 'string' || Boolean(left.trim()) !== Boolean(right.trim())) {
      throw new Error(`Locale parity error at ${location}`)
    }
    return
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
      throw new Error(`Locale parity error at ${location}`)
    }
    left.forEach((item, index) => compareParity(item, right[index], `${path}[${index}]`))
    return
  }
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') {
    if (left !== right) throw new Error(`Locale parity error at ${location}`)
    return
  }
  const leftKeys = Object.keys(left).sort()
  const rightKeys = Object.keys(right).sort()
  if (leftKeys.join('\0') !== rightKeys.join('\0')) throw new Error(`Locale parity error at ${location}`)
  for (const key of leftKeys) compareParity(left[key], right[key], path ? `${path}.${key}` : key)
}

export function assertLocaleParity() {
  compareParity(zhCN, english)
  compareParity(zhCN, japanese)
  const wayIds = (content) => content.yours.ways.map(({ id }) => id).join('\0')
  if (wayIds(zhCN) !== wayIds(english)) throw new Error('Locale parity error at yours.ways')
  const stepIds = zhCN.quickstart.steps.map(({ id }) => id)
  if (stepIds.join('\0') !== ['install', 'connect', 'ask', 'export'].join('\0')) {
    throw new Error('Locale parity error at quickstart.steps')
  }
}
