// 功能介绍页（/features）：按真实创作工作流展示 10 项核心能力（#8 清单）。每项配一张真实中文/英文界面图、三条具体能力与一条站内入口。
// 只写已合入并可验证的能力；不支持的功能（精确对口型）与平台限制（Mac 未苹果签名）照实说明。截图集中在 FEATURE_SHOTS。
import { agentPermissions } from './agent-permissions.mjs'
import { contentByLocale } from './content.mjs'
import { libraryPaths } from './library/data.mjs'
import { renderDownloadBand, renderLibraryHero } from './library/common.mjs'
import { libraryCss } from './library/styles.mjs'
import { buildMetadata } from './metadata.mjs'
import { escapeAttr, escapeText, localizedPath, otherLocale, renderDocument } from './shell.mjs'

const { 'zh-CN': zhPermissions, en: enPermissions } = agentPermissions

/** 10 项核心能力对应的界面截图（2026-12-07 实采，中英分版本裁切，避开浮动角标）。 */
const FEATURE_SHOT_DIMS = {
  'storyboard-table': { width: 1200, height: 750 },
  'storyboard-anchors': { width: 1200, height: 750 },
  'canvas-versions': { width: 1200, height: 496 },
  'canvas-list-view': { width: 1200, height: 496 },
  'canvas-sample-mode': { width: 1200, height: 496 },
  'agent-ask-cards': { width: 1200, height: 850 },
  'agent-permission': { width: 1200, height: 850 },
  'agent-connect-assistant': { width: 1200, height: 919 },
  'assets-mention-reference': { width: 1200, height: 708 },
  'timeline-send-to': { width: 1200, height: 687 },
}

function featureShotFor(id, locale) {
  const dims = FEATURE_SHOT_DIMS[id]
  if (!dims) return null
  const suffix = locale === 'zh-CN' ? 'zh' : 'en'
  return { src: `/assets/features-2026-12-07/${id}-${suffix}.webp`, ...dims }
}

const zhCN = {
  path: '/features',
  meta: {
    title: 'Nomi 功能：从分镜表、多版本画布到时间轴的 10 项核心能力',
    description: 'Nomi 10 项核心能力：分镜表直编、定妆参考、画布多版本、列表视图、样片与按 APIMart 公开价预估、Agent 提问确认与权限控制、接外部助手与 ComfyUI、@ 引用素材、时间轴导出 MP4。',
    imageAlt: 'Nomi 功能介绍',
  },
  eyebrow: '功能 · 10 项核心能力',
  titleLead: '一个暗房工作台，',
  titleEmphasis: '把一条片子做完。',
  lede: '从文稿、分镜表、画布多版本到时间轴导出 MP4，都在本地项目文件夹里完成。接入你自己的 APIMart、Kie.ai、火山方舟、魔搭社区、即梦会员或本地 ComfyUI，代码开源（AGPL-3.0）。',
  flowLabel: 'Nomi 的 10 项核心能力索引',
  more: '详细了解',
  items: [
    {
      id: 'storyboard-table',
      kicker: '分镜表',
      title: '一镜一行，直接改提示词、模型和时长',
      body: '把故事拆成结构化分镜表：每镜一行列出画面提示词、首帧缩略图、模型渠道、画幅和时长，不用在十几个节点间来回点开。',
      points: ['同一张表里逐镜微调提示词与参数', '按镜头切换文生、首帧、首尾帧等生成方式', '选中几行直接交给 Agent 或批量发起生成'],
      link: { label: '看分镜与导演方法', path: libraryPaths.skills },
    },
    {
      id: 'storyboard-anchors',
      kicker: '角色与场景定妆',
      title: '跨镜头锁定角色外貌、服装与场景氛围',
      body: '开拍前先在分镜表顶部把主角、道具和主要场景定好参考卡；后续镜头引用同一张定妆卡，减少跨镜头的风格和造型跑偏。',
      points: ['人物、场景、道具参考集中放在「跨镜头要一致的」区域', '锁定参考图后可随时展开对比或重拍定妆', '与画布上的参考节点共用同一套项目文件'],
      link: { label: '看角色与场景配方', path: `${libraryPaths.skills}#character-and-scene` },
    },
    {
      id: 'canvas-versions',
      kicker: '画布多版本',
      title: '每次重做都留档，同框挑最满意的一版',
      body: '画布上的每个镜头节点都会保留历次生成结果；不满意再跑一版，不用覆盖旧图，最后选定主版本再往后接视频或进时间轴。',
      points: ['同一节点并排翻看与切换历史版本', '支持在画布上截帧、拆解与单张下载导出', '派生新节点继续做图生视频或首尾帧过渡'],
      link: { label: '看效果提示词库', path: libraryPaths.prompts },
    },
    {
      id: 'canvas-list-view',
      kicker: '列表视图',
      title: '在空间画布和总览列表之间一键切换',
      body: '镜头少时在画布上连线和调整构图，镜头多到几十个时一键切到列表视图，按序号总览全部画面、提示词与当前选用的模型。',
      points: ['与画布视图共用同一份镜头数据，切换即同步', '点击单张缩略图可放大重生成或微调参数', '顶部直接新建镜头或一键生成全部未完成镜头'],
      link: { label: '看新手教程', path: '/quickstart' },
    },
    {
      id: 'canvas-sample-mode',
      kicker: '样片试跑与花费预估',
      title: '先跑样片看构图，再升正片，出图前心里有数',
      body: '画布输入框支持先选样片模式快速验证构图与运镜，确认合适再切回高清模型出正片；提交前悬浮计费胶囊可按 APIMart 公开价估出单次用量，出完按实际扣费记账。',
      points: ['按 APIMart 公开价在生成前做单次预估，实际以渠道扣费为准', '样片先试构图与节奏，确认后再换高分辨率规格', '画布悬停栏可直接截帧、剪辑或拆解画面'],
      link: { label: '看支持模型目录', path: libraryPaths.models },
    },
    {
      id: 'agent-ask-cards',
      kicker: 'Agent 提问与确认卡',
      title: '拿不准先问你，计划清楚再动手',
      body: 'Nomi 能读取你当前画布上的镜头、资产和文稿；遇到分支选择或批量生成前，会在右侧面板给出结构化选项与确认卡，而不是盲目乱跑。',
      points: ['读取画布已有镜头，接着拆参考片或检查连线', '可配置自己的推理模型与项目 Skill 提示', '断线或超时支持重连取回上游已完成的任务结果'],
      link: { label: '看 Agent 导演技能', path: libraryPaths.skills },
    },
    {
      id: 'agent-permission',
      kicker: 'Agent 权限控制',
      title: '花钱之前问不问你，两档随时切',
      body: '在 Agent 面板右下角直接切换自动化边界，把不可逆的生成花费牢牢握在自己手里。',
      points: [`${zhPermissions.defaultLabel}：${zhPermissions.requestWhy}`, `${zhPermissions.direct}：${zhPermissions.directWhy}`],
      link: null,
    },
    {
      id: 'agent-connect-assistant',
      kicker: '接入外部助手与 ComfyUI',
      title: '接你自己的 Key、中转站、ComfyUI 与外部助手',
      body: '一个设置窗口统一管理多家生图/生视频渠道：可填入 APIMart、Kie.ai、火山方舟、魔搭社区、即梦会员或任意 OpenAI 兼容接口，也可接入本机/云端 ComfyUI 工作流；还可连接 Claude Code、Codex 在本机驱动画布。',
      points: ['所有 API Key 均在 Nomi 内录入并加密存放在本机配置目录', '直接粘贴 ComfyUI 的 workflow.json / API JSON 解析节点', '外部助手通过 MCP 协作，不读取你电脑里的私钥原文'],
      link: { label: '看外部助手接入文档', path: '/docs/mcp/connect-clients' },
    },
    {
      id: 'assets-mention-reference',
      kicker: '素材目录与 @ 引用',
      title: '项目资料放进本地文件夹，框里打 @ 就能引用',
      body: '文稿、目录、素材、流程都在左侧栏对应的项目文件夹里管理；写提示词或跟 Nomi 对话时直接输入 @ 引用参考图、角色卡或已有片段。',
      points: ['不用上传到 Nomi 服务器，素材始终留在本地项目目录', '文稿支持一键拆成分镜或由 Agent 协助修改台词', '跨文稿、分镜表与画布直接调用同一份素材索引'],
      link: { label: '看快速上手步骤', path: '/quickstart' },
    },
    {
      id: 'timeline-send-to',
      kicker: '时间轴与成片导出',
      title: '把满意的镜头送进时间轴，预览后直接导出 MP4',
      body: '选好的图片和视频节点一键排入底部多轨时间轴，补上配乐音量和字幕文字，在预览窗口通看整条片子后直接导出本地 MP4。',
      points: ['支持图片轨、视频轨、配乐音量调节与文字轨', '支持 1080p 等常见画幅与导出分辨率设置', '成片直接输出到项目下的 exports/ 文件夹'],
      link: { label: '看第一个项目教程', path: '/docs/start/first-project' },
    },
  ],
  limitsTitle: '现在还做不到的',
  limits: [
    '精确对口型、唇形同步：目前不支持。',
    'Mac 安装包尚未苹果公证签名：首次打开请右键「打开」，版本更新需重新下载安装。',
  ],
  localTitle: '项目、文件与 Key 都留在你这里',
  localBody: '不用注册 Nomi 账号。项目、素材与加密密钥只留在你电脑上；基础匿名诊断在中国大陆默认开启并告知（Agent 对话内容需单独勾选并先在本机脱敏、30 天后删除），需先征询的地区默认询问，随时可在设置里一键关闭。每个项目就是你硬盘上的一个文件夹，代码遵循 AGPL-3.0 协议全部开源。',
}

const english = {
  path: '/en/features',
  meta: {
    title: 'Nomi Features: 10 Core Capabilities from Storyboard to MP4 Export',
    description: '10 core Nomi capabilities: storyboard table, look-dev anchors, multi-version canvas, sample pre-runs, agent approvals, ComfyUI & MP4 export.',
    imageAlt: 'Nomi features overview',
  },
  eyebrow: 'Features · 10 Core Capabilities',
  titleLead: 'One darkroom studio',
  titleEmphasis: 'to finish a whole film.',
  lede: 'From script and storyboard to multi-version canvas and local MP4 export, every file stays in a project folder on your disk. Plug in APIMart, Kie.ai, Volcano Engine Ark, ModelScope, Jimeng membership, or local ComfyUI. Open source under AGPL-3.0.',
  flowLabel: 'Index of Nomi’s 10 core capabilities',
  more: 'Learn more',
  items: [
    {
      id: 'storyboard-table',
      kicker: 'Storyboard table',
      title: 'One row per shot — edit prompts, models, and duration in place',
      body: 'Break a story into a structured table where every shot shows its prompt, first frame, model channel, aspect ratio, and clip length side by side.',
      points: ['Fine-tune prompts and parameters row by row without modal hunting', 'Switch text-to-video, first-frame, or reference modes per shot', 'Select rows to send straight to the agent or run in batches'],
      link: { label: 'Browse directing skills', path: libraryPaths.skills },
    },
    {
      id: 'storyboard-anchors',
      kicker: 'Character & scene anchors',
      title: 'Keep outfits, props, and visual atmosphere aligned across shots',
      body: 'Set character, prop, and location reference cards at the top of the storyboard before generating shots, keeping style and wardrobe consistent as the story progresses.',
      points: ['Pin character and environment sheets in the consistency strip', 'Expand anytime to inspect descriptions or regenerate look-dev frames', 'Shared directly with canvas reference nodes in the same project folder'],
      link: { label: 'Character & scene recipes', path: `${libraryPaths.skills}#character-and-scene` },
    },
    {
      id: 'canvas-versions',
      kicker: 'Multi-version canvas',
      title: 'Keep every take on the node and promote your best cut',
      body: 'Every shot node stores its generation history so you never overwrite a promising image while iterating on motion or composition.',
      points: ['Compare takes side by side and switch active output per node', 'Capture frames, trim clips, or download individual assets on the canvas', 'Branch new downstream nodes for image-to-video or keyframe transitions'],
      link: { label: 'Browse effect prompts', path: libraryPaths.prompts },
    },
    {
      id: 'canvas-list-view',
      kicker: 'List view',
      title: 'Toggle smoothly between spatial canvas and clean shot overview',
      body: 'Arrange camera flow freely on the infinite canvas, or switch to List view to scan dozens of shots, captions, and assigned models in one screen.',
      points: ['Backed by the exact same shot graph — switches stay synchronized', 'Open any card to tweak prompts or rerun individual clips', 'Create new shots or launch remaining clips from the top bar'],
      link: { label: 'Read the quickstart', path: '/quickstart' },
    },
    {
      id: 'canvas-sample-mode',
      kicker: 'Sample mode & cost estimate',
      title: 'Preview drafts fast and inspect APIMart public estimates before running',
      body: 'Use low-cost sample mode to verify framing and pacing before committing to final renders; hover the billing capsule to see a pre-run estimate based on public APIMart rates.',
      points: ['Shows pre-run estimates at public APIMart rates; billed at actual channel charge', 'Validate camera motion cheaply before switching to high-res output', 'Built-in hover toolbar for frame capture, trim, and shot breakdown'],
      link: { label: 'Explore model catalog', path: libraryPaths.models },
    },
    {
      id: 'agent-ask-cards',
      kicker: 'Agent ask cards',
      title: 'Structured questions and plan checks before running batches',
      body: 'Nomi reads your script, storyboard, and active canvas nodes, using structured ask cards in the right-hand sidebar to confirm plans when decisions branch.',
      points: ['Understands existing shots so it continues rather than restarts', 'Pick your own reasoning model and custom workflow skills', 'Supports re-fetching completed upstream jobs if a connection drops'],
      link: { label: 'See agent skills', path: libraryPaths.skills },
    },
    {
      id: 'agent-permission',
      kicker: 'Agent permissions',
      title: 'Decide when Nomi asks before spending credits',
      body: 'Toggle the permission tier right inside the Agent composer so irreversible actions follow your exact comfort level.',
      points: [`${enPermissions.defaultLabel} — ${enPermissions.requestWhy}`, `${enPermissions.direct} — ${enPermissions.directWhy}`],
      link: null,
    },
    {
      id: 'agent-connect-assistant',
      kicker: 'External assistants & ComfyUI',
      title: 'Connect your keys, custom relays, local ComfyUI, and coding agents',
      body: 'One settings hub links APIMart, Kie.ai, Volcano Engine Ark, ModelScope, Jimeng membership, OpenAI-compatible relays, or local/cloud ComfyUI — plus MCP integration for Claude Code or Codex.',
      points: ['API keys are entered in Nomi and stored encrypted locally via OS keychain', 'Paste ComfyUI workflow.json or API JSON exports directly', 'External assistants drive canvas tools without seeing your raw API keys'],
      link: { label: 'Read MCP setup docs', path: '/docs/mcp/connect-clients' },
    },
    {
      id: 'assets-mention-reference',
      kicker: 'Project folder & @ mentions',
      title: 'Manage local assets in folders and cite them inline with @',
      body: 'Scripts, folders, media assets, and workflows live in the left project sidebar; type @ inside prompts or chat to bind reference images or clips directly.',
      points: ['Media stays inside your own folder on disk — no Nomi cloud lock-in', 'Split written scripts directly into editable storyboard rows', 'Consistent asset index across docs, storyboard, and canvas'],
      link: { label: 'Walk through quickstart', path: '/quickstart' },
    },
    {
      id: 'timeline-send-to',
      kicker: 'Timeline & MP4 export',
      title: 'Push approved shots to the timeline and export local MP4',
      body: 'Send finished frames and clips straight into multi-track image, video, music, and caption lanes, preview end-to-end, and export an MP4 to your project folder.',
      points: ['Image, video, music volume, and text/caption tracks in one view', 'Configurable aspect ratio and 1080p export presets', 'Exports directly into your project’s local exports/ directory'],
      link: { label: 'First project guide', path: '/docs/start/first-project' },
    },
  ],
  limitsTitle: 'What Nomi doesn’t support yet',
  limits: [
    'Precise lip-sync / mouth synchronization: not supported yet.',
    'macOS build is not notarized by Apple yet: use right-click → Open on first launch, and install updates manually.',
  ],
  localTitle: 'Files, projects, and keys stay on your disk',
  localBody: 'No Nomi account required. Projects, media, and encrypted keys stay on your disk; basic anonymous diagnostics are on by default in Mainland China and the US with clear notice (Agent conversations stay separate and opt-in outside the US, scrubbed locally before upload and deleted after 30 days), ask-first in consent-required regions, and toggleable in one click under Settings. Every project is a plain folder on your drive, and the full codebase is open source under AGPL-3.0.',
}

const featuresByLocale = { 'zh-CN': zhCN, en: english }

export function assertFeaturesParity() {
  const ids = (locale) => featuresByLocale[locale].items.map((item) => item.id).join(',')
  if (ids('zh-CN') !== ids('en')) throw new Error('Locale parity error in features items')
  for (const id of zhCN.items.map((item) => item.id)) {
    for (const locale of ['zh-CN', 'en']) {
      if (!featureShotFor(id, locale)) throw new Error(`Feature ${id} (${locale}) has no screenshot`)
    }
  }
}

export function renderFeatures(locale, runtimeFacts) {
  const content = contentByLocale[locale]
  const page = featuresByLocale[locale]
  const flow = `<nav class="flow" aria-label="${escapeAttr(page.flowLabel)}"><ol>${page.items.map((item) => `<li><a href="#${escapeAttr(item.id)}">${escapeText(item.kicker)}</a></li>`).join('')}</ol></nav>`
  const sections = page.items.map((item, index) => {
    const shot = featureShotFor(item.id, locale)
    const num = String(index + 1).padStart(2, '0')
    const link = item.link ? `<a class="feature-link" href="${escapeAttr(localizedPath(locale, item.link.path))}">${escapeText(item.link.label)} →</a>` : ''
    return `<article class="feature-row${index % 2 ? ' flip' : ''}" id="${escapeAttr(item.id)}">
  <div class="feature-copy">
    <p class="feature-kicker"><span class="kicker-num">${num}</span> / ${escapeText(item.kicker)}</p>
    <h2>${escapeText(item.title)}</h2>
    <p class="body">${escapeText(item.body)}</p>
    <ul class="feature-points">${item.points.map((point) => `<li>${escapeText(point)}</li>`).join('')}</ul>
    ${link}
  </div>
  <figure class="feature-shot"><img src="${escapeAttr(shot.src)}" alt="${escapeAttr(item.title)}" width="${shot.width}" height="${shot.height}" loading="${index === 0 ? 'eager' : 'lazy'}" decoding="async" /></figure>
</article>`
  }).join('\n')
  const main = `${renderLibraryHero({ eyebrow: page.eyebrow, titleLead: page.titleLead, titleEmphasis: page.titleEmphasis, lede: page.lede, locale })}
<section class="block features-body">
  <div class="wrap">
    ${flow}
    ${sections}
    <div class="feature-notes">
      <div><h2>${escapeText(page.limitsTitle)}</h2><ul>${page.limits.map((limit) => `<li>${escapeText(limit)}</li>`).join('')}</ul></div>
      <div><h2>${escapeText(page.localTitle)}</h2><p>${escapeText(page.localBody)}</p></div>
    </div>
  </div>
</section>
${renderDownloadBand(locale)}`
  const metadata = buildMetadata(locale, {
    path: page.path,
    htmlLang: content.htmlLang,
    ogLocale: content.ogLocale,
    meta: page.meta,
    alternates: { 'zh-CN': zhCN.path, en: english.path },
    breadcrumbs: [{ name: locale === 'zh-CN' ? '首页' : 'Home', path: localizedPath(locale, '/') }, { name: page.eyebrow, path: page.path }],
  }, runtimeFacts)
  return renderDocument({ locale, pageKey: 'features', runtimeFacts, metadata, css: libraryCss() + featuresCss, main, alternateHref: featuresByLocale[otherLocale(locale)].path })
}

const featuresCss = `
.features-body { padding-block: 24px 56px; }
.flow ol { list-style: none; margin: 0 0 12px; padding: 0; display: flex; flex-wrap: wrap; gap: 8px; counter-reset: flow; }
.flow li { counter-increment: flow; display: flex; align-items: center; gap: 6px; }
.flow a {
  display: inline-flex; align-items: center; gap: 8px; padding: 7px 14px;
  border: 1px solid var(--line); border-radius: 999px; background: var(--paper);
  font-family: var(--font-ui); font-size: 13px; text-decoration: none; color: var(--ink-2);
  transition: border-color .16s ease, color .16s ease, background .16s ease;
}
.flow a::before {
  content: counter(flow, decimal-leading-zero);
  font-family: var(--font-mono, ui-monospace, monospace);
  font-size: 11px; color: var(--accent); letter-spacing: 0.04em;
}
.flow a:hover { border-color: var(--accent); color: var(--ink); background: var(--bg-soft, #1A1A1D); }
.feature-row {
  display: grid; grid-template-columns: minmax(0, 5fr) minmax(0, 7fr);
  gap: 56px; align-items: center; padding-block: 56px;
  border-bottom: 1px solid var(--line-soft); scroll-margin-top: 72px;
}
.feature-row.flip .feature-copy { order: 2; }
@media (max-width: 960px) {
  .feature-row, .feature-row.flip { grid-template-columns: 1fr; gap: 24px; padding-block: 36px; }
  .feature-row.flip .feature-copy { order: 0; }
}
.feature-kicker {
  margin: 0; font-family: var(--font-mono, ui-monospace, monospace);
  font-size: 12px; letter-spacing: 0.08em; text-transform: uppercase;
  color: var(--ink-3);
}
.feature-kicker .kicker-num { color: var(--accent); font-weight: 500; }
.feature-row h2 { margin-top: 10px; font-size: clamp(24px, 2.6vw, 32px); line-height: 1.2; }
.feature-row .body { margin-top: 12px; color: var(--ink-2); }
.feature-points { list-style: none; margin: 18px 0 0; padding: 0; display: grid; gap: 9px; }
.feature-points li { position: relative; padding-left: 22px; color: var(--ink-2); font-size: 15px; line-height: 1.55; }
.feature-points li::before {
  content: ""; position: absolute; left: 2px; top: 0.56em;
  width: 10px; height: 5px; border-left: 1.8px solid var(--accent); border-bottom: 1.8px solid var(--accent);
  transform: rotate(-45deg);
}
.feature-link {
  display: inline-flex; align-items: center; gap: 6px; margin-top: 20px;
  font-family: var(--font-ui); font-size: 14px; font-weight: 500; color: var(--accent); text-decoration: none;
}
.feature-link:hover { text-decoration: underline; }
.feature-shot {
  margin: 0; border-radius: var(--radius-lg); overflow: hidden;
  border: 1px solid var(--line); background: var(--paper);
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.52), 0 0 80px rgba(125, 180, 255, 0.08);
}
.feature-shot img { width: 100%; height: auto; display: block; }
.feature-notes { margin-top: 52px; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 20px; }
@media (max-width: 760px) { .feature-notes { grid-template-columns: 1fr; } }
.feature-notes > div { background: var(--paper); border: 1px solid var(--line); border-radius: var(--radius-lg); padding: 24px 26px; }
.feature-notes h2 { margin: 0; font-size: 20px; }
.feature-notes ul, .feature-notes p { margin: 12px 0 0; color: var(--ink-2); font-size: 15px; line-height: 1.65; }
.feature-notes ul { padding-left: 1.2em; display: grid; gap: 6px; }
`

export function featurePages() {
  return [{ render: renderFeatures, output: { 'zh-CN': 'marketing/features.html', en: 'marketing/en/features.html' } }]
}
