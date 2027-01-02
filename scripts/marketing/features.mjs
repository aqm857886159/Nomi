// 功能介绍页（/features）：按做一条片子的先后分四章，每章三条。九条是单片短循环，三条是真画面。
// 只写已合入并可验证的能力；不支持的功能（精确对口型）与平台限制（Mac 未苹果签名）照实说明。保留截图集中在 FEATURE_SHOT_DIMS。
import { localizedRoutes } from './routes.mjs'
import { agentPermissions } from './agent-permissions.mjs'
import { contentByLocale, homeShot } from './content.mjs'
import { FILMS, filmShowcaseCss, renderFilmDisclosure, renderFilmShowcase } from './films.mjs'
import { libraryPaths } from './library/data.mjs'
import { lessonLink } from './watch-pages.mjs'
import { renderDownloadBand, renderJump, renderLibraryHero } from './library/common.mjs'
import { libraryCss } from './library/styles.mjs'
import { buildMetadata } from './metadata.mjs'
import { escapeAttr, escapeText, localizedPath, otherLocale, renderDocument, renderTurns, titleTurns } from './shell.mjs'

const { 'zh-CN': zhPermissions, en: enPermissions } = agentPermissions

/** 没有单片讲的能力配一张真画面（图和尺寸都在 contentShared.mjs 的 homeShot）。 */
const FEATURE_SHOTS = {
  'canvas-list-view': 'live-demo',
  'agent-permission': 'agent-permission',
  'agent-connect-assistant': 'agent-connect',
}

/** 截图不是 16:9 的，露上半（权限那两档）还是下半（「本机与自定义」）。 */
const SHOT_CROP = { 'agent-permission': 'crop-top', 'agent-connect-assistant': 'crop-bottom' }

const featureShotFor = (id, locale) => (FEATURE_SHOTS[id] ? homeShot(FEATURE_SHOTS[id], locale) : null)

const zhCN = {
  path: '/features',
  meta: {
    title: 'Nomi 功能：从剧本、分镜表、多版本画布到时间轴导出',
    description: 'Nomi 能做什么：分镜表直编、定妆参考、画布多版本、列表视图、样片与按 APIMart 公开价预估、Agent 提问确认与权限控制、接外部助手与 ComfyUI、@ 引用素材、时间轴导出 MP4。',
    imageAlt: 'Nomi 功能介绍',
  },
  crumbs: ['首页', '功能'],
  titleLead: '从写稿到成片，',
  titleEmphasis: '都在一个软件里',
  lede: '写稿、出镜头、剪好导出，不用来回换软件。稿子、素材和成片，都存在你电脑上的一个文件夹里。',
  flowLabel: '本页四章',
  chapters: [
    {
      id: 'plan', label: '拍之前', title: '想清楚了再花钱',
      items: [
        { id: 'script-rewrite', film: 'river', link: { label: '看快速上手步骤', path: '/quickstart' } },
        { id: 'director-stage', film: 'apex', link: null },
        { id: 'canvas-sample-mode', film: 'ember', link: { label: '看每个模型的单价', path: '/pricing' } },
      ],
    },
    {
      id: 'shots', label: '出镜头', title: '哪里不对，只改哪里',
      items: [
        { id: 'storyboard-table', film: 'kite', link: null },
        { id: 'canvas-versions', film: 'pelagic', link: { label: '客户说「这一镜不行」，怎么只改这一镜', path: '/docs/guides/redo-one-shot' } },
        { id: 'assets-mention-reference', film: 'roast', link: { label: '浏览提示词', path: libraryPaths.prompts } },
      ],
    },
    {
      id: 'edit', label: '剪和交片', title: '几十个镜头，收成一条片',
      items: [
        { id: 'timeline-send-to', film: 'polar', link: { label: '送进剪映接着剪', path: '/docs/guides/send-to-jianying' } },
        {
          id: 'canvas-list-view',
          title: '镜头多了，切成列表看',
          body: '几十个镜头按编号排好，点开一张就能改。',
          link: { label: '看新手教程', path: '/quickstart' },
        },
        { id: 'timeline-audio', film: 'tempo', link: { label: '客户说还是第一版吧，怎么回去', path: '/docs/guides/go-back-to-first-cut' } },
      ],
    },
    {
      id: 'agent', label: '助手', title: '杂活交给它，花钱先问你',
      items: [
        { id: 'agent-breakdown', film: 'relay', link: { label: '看它会哪些技能', path: libraryPaths.skills } },
        {
          id: 'agent-permission', alias: 'agent-ask-cards',
          title: '拿不准先问你，花钱也先问你',
          body: `要选方向时停下来问你，出片前默认等你点头。想一口气做完，就切到「${zhPermissions.direct}」，不再一次次问。`,
          fold: { label: '两档各管到哪', points: [`${zhPermissions.defaultLabel}：${zhPermissions.requestWhy}`, `${zhPermissions.direct}：${zhPermissions.directWhy}`] },
          link: null,
        },
        {
          id: 'agent-connect-assistant',
          title: '用你自己的 Key，也接得上 ComfyUI',
          body: 'Key 加密存在你的电脑里。Claude Code、Codex 也能直接操作画布。',
          link: { label: '看怎么接', path: '/docs/mcp/connect-clients' },
        },
      ],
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
    title: 'Nomi Features: From Script and Storyboard to MP4 Export',
    description: 'What Nomi does: storyboard table, look-dev anchors, multi-version canvas, sample pre-runs, agent approvals, ComfyUI & MP4 export.',
    imageAlt: 'Nomi features overview',
  },
  crumbs: ['Home', 'Features'],
  titleLead: 'From script to final cut,',
  titleEmphasis: 'all in one app',
  lede: 'Write it, make the shots, cut and export without switching apps. Everything stays in one folder on your computer.',
  flowLabel: 'Chapters',
  chapters: [
    {
      id: 'plan', label: 'Before you shoot', title: 'Get it right before you pay for it',
      items: [
        { id: 'script-rewrite', film: 'river', link: { label: 'Walk through the quickstart', path: '/quickstart' } },
        { id: 'director-stage', film: 'apex', link: null },
        { id: 'canvas-sample-mode', film: 'ember', link: { label: 'See the price of each model', path: '/pricing' } },
      ],
    },
    {
      id: 'shots', label: 'Making shots', title: 'Fix only what’s wrong',
      items: [
        { id: 'storyboard-table', film: 'kite', link: null },
        { id: 'canvas-versions', film: 'pelagic', link: { label: 'Client rejected one shot? Redo only that one', path: '/docs/guides/redo-one-shot' } },
        { id: 'assets-mention-reference', film: 'roast', link: { label: 'Browse prompts', path: libraryPaths.prompts } },
      ],
    },
    {
      id: 'edit', label: 'Edit and deliver', title: 'Dozens of shots, one finished film',
      items: [
        { id: 'timeline-send-to', film: 'polar', link: { label: 'Send the cut to Jianying', path: '/docs/guides/send-to-jianying' } },
        {
          id: 'canvas-list-view',
          title: 'Too many shots? Switch to a list',
          body: 'Every shot in order. Open one to change it.',
          link: { label: 'Read the quickstart', path: '/quickstart' },
        },
        { id: 'timeline-audio', film: 'tempo', link: { label: 'Client wants the first version back?', path: '/docs/guides/go-back-to-first-cut' } },
      ],
    },
    {
      id: 'agent', label: 'The agent', title: 'It does the legwork and asks before spending',
      items: [
        { id: 'agent-breakdown', film: 'relay', link: { label: 'See its skills', path: libraryPaths.skills } },
        {
          id: 'agent-permission', alias: 'agent-ask-cards',
          title: 'It asks when unsure, and before it spends',
          body: `It stops when there’s a choice to make, and waits for your OK before generating. Switch to “${enPermissions.direct}” and it stops asking each time.`,
          fold: { label: 'What each setting covers', points: [`${enPermissions.defaultLabel}: ${enPermissions.requestWhy}`, `${enPermissions.direct}: ${enPermissions.directWhy}`] },
          link: null,
        },
        {
          id: 'agent-connect-assistant',
          title: 'Use your own keys, and ComfyUI too',
          body: 'Keys are stored encrypted on your computer. Claude Code and Codex can work on the canvas too.',
          link: { label: 'See how to connect', path: '/docs/mcp/connect-clients' },
        },
      ],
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

const japanese = {
  path: '/ja/features',
  meta: {
    title: 'Nomiの機能 | 絵コンテからMP4の書き出しまで',
    description: '絵コンテでのカット割り、人物の参照設定、テイクの比較、試し撮り、生成前の料金確認、ComfyUIとの連携、MP4への書き出しまで、Nomiの機能を画面付きで紹介します。',
    imageAlt: 'Nomiの主な機能',
  },
  crumbs: ['ホーム', '主な機能'], titleLead: '絵コンテから', titleEmphasis: '一本の映像へ',
  lede: '脚本からカット、編集、書き出しまで、手元のフォルダーひとつで。画面例は英語版です。',
  flowLabel: 'このページの4章',
  chapters: [
    {
      id: 'plan', label: '撮る前に', title: '決めてから、お金をかける',
      items: [
        { id: 'script-rewrite', film: 'river', link: { label: '使い方を見る', path: '/quickstart' } },
        { id: 'director-stage', film: 'apex', link: null },
        { id: 'canvas-sample-mode', film: 'ember', link: { label: 'モデルを選ぶ', path: libraryPaths.models } },
      ],
    },
    {
      id: 'shots', label: 'カットをつくる', title: '直すのは、違うところだけ',
      items: [
        { id: 'storyboard-table', film: 'kite', link: null },
        { id: 'canvas-versions', film: 'pelagic', link: null },
        { id: 'assets-mention-reference', film: 'roast', link: { label: 'プロンプト集を見る（英語）', path: libraryPaths.prompts } },
      ],
    },
    {
      id: 'edit', label: '編集と書き出し', title: '何十カットも、1本の映像に',
      items: [
        { id: 'timeline-send-to', film: 'polar', link: { label: '最初の作品をつくる（英語）', path: '/docs/start/first-project' } },
        {
          id: 'canvas-list-view',
          title: 'カットが増えたら、リストで見る',
          body: '何十カットも番号順に並び、開けばすぐ直せます。',
          link: { label: '使い方を見る', path: '/quickstart' },
        },
        { id: 'timeline-audio', film: 'tempo', link: null },
      ],
    },
    {
      id: 'agent', label: 'エージェント', title: '手間は任せて、生成前に確認',
      items: [
        { id: 'agent-breakdown', film: 'relay', link: { label: 'スキル一覧', path: libraryPaths.skills } },
        {
          id: 'agent-permission', alias: 'agent-ask-cards',
          title: '迷ったときも、生成の前も確認',
          body: '選ぶ必要があれば止まって質問し、初期設定では生成の前にも確認します。続けて生成し、毎回は確認しない設定にも切り替えられます。',
          fold: { label: '2つの設定の違い', points: ['初期設定では文章の修正やノードの配置はすぐに反映し、生成前に確認します。', '自動実行では続けて生成します。失敗が続いたり計画から外れたりすると一時停止します。文書の絵コンテ案からの生成は一括処理ごとに確認します。', '取り消せない操作は、どちらの設定でも毎回確認します。'] },
          link: null,
        },
        {
          id: 'agent-connect-assistant',
          title: '自分のキーで、ComfyUIにもつながる',
          body: 'キーは暗号化して手元に保存します。Claude CodeやCodexからもキャンバスを操作できます。',
          link: { label: 'MCPの接続手順（英語）', path: '/docs/mcp/connect-clients' },
        },
      ],
    },
  ],
  limitsTitle: '現在の制限',
  limits: ['セリフに口の動きを正確に合わせるリップシンクには未対応です。', 'Mac版はAppleの公証前です。初回起動の手順を確認し、更新時は最新版をダウンロードしてください。'],
  localTitle: 'プロジェクトも素材も手元に保存',
  localBody: 'Nomiのアカウントは不要です。APIキーは暗号化して保存します。匿名の診断情報は中国本土と米国では初期設定で有効で、事前同意が必要な地域では許可を求めます。米国外での会話の共有は別途選択できます。設定からいつでも無効にできます。ソースコードはAGPL-3.0で公開しています。',
}

const featuresByLocale = { 'zh-CN': zhCN, en: english, ja: japanese }

export function assertFeaturesParity() {
  const sig = (locale) => featuresByLocale[locale].chapters.map((chapter) => `${chapter.id}(${chapter.items.map((item) => `${item.id}:${item.film ?? 'shot'}${item.fold ? '+fold' : ''}`)})`).join(',')
  if (sig('zh-CN') !== sig('en') || sig('en') !== sig('ja')) throw new Error('Locale parity error in features chapters')
  for (const item of zhCN.chapters.flatMap((chapter) => chapter.items)) {
    if (item.film) {
      if (!FILMS[item.film]) throw new Error(`Feature ${item.id} references unknown film: ${item.film}`)
      continue
    }
    for (const locale of Object.keys(featuresByLocale)) {
      if (!featureShotFor(item.id, locale)) throw new Error(`Feature ${item.id} (${locale}) has no screenshot`)
    }
  }
}

/** 一条功能：画面在上，一句大字、一句小字在下。有片子放片子，没有就放一张真画面。 */
function renderItem(item, locale, { lead = false, eager = false } = {}) {
  if (item.film) {
    return renderFilmShowcase({
      filmKey: item.film, locale, id: item.id, link: item.link, extraHtml: lessonLink(item.id, locale),
      eager, tag: 'article', className: 'film-showcase', wrap: false, heading: 'h3', headingClass: lead ? 't-title' : '',
    })
  }
  const shot = featureShotFor(item.id, locale)
  const links = [item.link && `<a class="text-link" href="${escapeAttr(localizedPath(locale, item.link.path))}">${escapeText(item.link.label)} →</a>`, lessonLink(item.id, locale)].filter(Boolean).join('')
  return `<article class="film-showcase" id="${escapeAttr(item.id)}">
  <figure class="film-frame${SHOT_CROP[item.id] ? ` ${SHOT_CROP[item.id]}` : ''}"><img src="${escapeAttr(shot.src)}" alt="${escapeAttr(item.title)}" width="${shot.width}" height="${shot.height}" loading="lazy" decoding="async" /></figure>
  <div class="film-showcase-copy"${item.alias ? ` id="${escapeAttr(item.alias)}"` : ''}>
    <h3>${titleTurns(item.title)}</h3>
    ${renderTurns(item.body)}
    ${links ? `<div class="actions">${links}</div>` : ''}${item.fold ? `
    <details class="fold"><summary>${escapeText(item.fold.label)}</summary><ul class="bullets fold-body">${item.fold.points.map((point) => `<li>${escapeText(point)}</li>`).join('')}</ul></details>` : ''}
  </div>
</article>`
}

export function renderFeatures(locale, runtimeFacts) {
  const content = contentByLocale[locale]
  const page = featuresByLocale[locale]
  const flow = renderJump(page.chapters.map(({ id, label }) => ({ id, label })), page.flowLabel)
  // 一章一个意思：章头一句话，先一条大的，再两条并排。
  const chapters = page.chapters.map((chapter, index) => {
    const [lead, ...rest] = chapter.items
    return `<section class="block chapter" id="${escapeAttr(chapter.id)}" aria-labelledby="${escapeAttr(chapter.id)}-title">
  <div class="wrap">
    <header class="chapter-head"><p>${escapeText(chapter.label)}</p><h2 class="t-big" id="${escapeAttr(chapter.id)}-title">${titleTurns(chapter.title)}</h2></header>
    ${renderItem(lead, locale, { lead: true, eager: !index })}
    <div class="card-grid two">${rest.map((item) => renderItem(item, locale)).join('\n')}</div>
  </div>
</section>`
  }).join('\n')
  const crumbs = [{ name: page.crumbs[0], path: '/' }, { name: page.crumbs[1], path: '/features' }]
  const main = `${renderLibraryHero({ crumbs, titleLead: page.titleLead, titleEmphasis: page.titleEmphasis, lede: page.lede, locale })}
<div class="jump-bar"><div class="wrap">${flow}</div></div>
${chapters}
<section class="block">
  <div class="wrap card-grid two">
    <div class="card"><h3>${escapeText(page.limitsTitle)}</h3><ul class="bullets">${page.limits.map((limit) => `<li>${escapeText(limit)}</li>`).join('')}</ul></div>
    <div class="card"><h3>${escapeText(page.localTitle)}</h3><p>${escapeText(page.localBody)}</p></div>
  </div>
</section>
${renderFilmDisclosure(locale, { hasSyntheticVoice: true, includeEarthCredits: true })}
${renderDownloadBand(locale)}`
  const metadata = buildMetadata(locale, {
    path: page.path,
    htmlLang: content.htmlLang,
    ogLocale: content.ogLocale,
    meta: page.meta,
    alternates: localizedRoutes(page.path),
    breadcrumbs: crumbs.map((crumb) => ({ name: crumb.name, path: localizedPath(locale, crumb.path) })),
  }, runtimeFacts)
  return renderDocument({ locale, pageKey: 'features', runtimeFacts, metadata, css: libraryCss() + filmShowcaseCss + chapterCss, main, alternateHref: featuresByLocale[otherLocale(locale)].path })
}

const chapterCss = `
.chapter { padding-block: var(--space-7); }
.chapter-head { display: grid; gap: var(--space-2); }
.chapter-head > p { color: var(--fg-secondary); }
.block.chapter > .wrap > .card-grid { gap: var(--space-6) var(--space-5); margin-top: var(--space-6); }
.chapter .film-showcase-copy { margin-top: var(--space-3); }
.chapter .fold { margin-top: var(--space-3); }
.film-frame.crop-top > img { object-position: top; }
.film-frame.crop-bottom > img { object-position: bottom; }
`

export function featurePages() {
  return [{ render: renderFeatures, output: { 'zh-CN': 'marketing/features.html', en: 'marketing/en/features.html' } }]
}
