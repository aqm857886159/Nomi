// 对比页（/alternatives/libtv 与 /en/alternatives/libtv）：Nomi 和 LibTV 逐项对比。
// 对方事实只来自 alternatives/libtv.mjs（每行带出处和核对日期）；Nomi 这一侧的数字由 nomiFacts() 从
// site-data.json、package.json 和导出类型算出，不手写。「在线试玩」只在路由表里已有 /try 时才渲染（renderSiteOutputs 把路由表传进来）。
// 没有列表页 /alternatives：只有一家时列表没有意义，面包屑也不指向它。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { libtv } from './alternatives/libtv.mjs'
import { contentByLocale } from './content.mjs'
import { note } from './note.mjs'
import { libraryGroups, publicModels } from './library/data.mjs'
import { renderBreadcrumbs, renderCompareTable } from './library/common.mjs'
import { libraryCss } from './library/styles.mjs'
import { buildMetadata } from './metadata.mjs'
import { clipDescription } from './seo-limits.mjs'
import { escapeAttr, escapeText, externalAttrs, localizedPath, otherLocale, renderDocument } from './shell.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

export const ALTERNATIVE_PATH = '/alternatives/libtv'
export const TRY_ROUTE = '/try'

/** Nomi 这一侧的事实：每个数都从仓库里的真源读。 */
export function nomiFacts(siteData) {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  const exportTypes = fs.readFileSync(path.join(root, 'electron/export/exportTypes.ts'), 'utf8')
  const union = /ExportResolution\s*=\s*([^;]+);/.exec(exportTypes)?.[1] ?? ''
  const heights = [...union.matchAll(/"(\d+)p"/g)].map((match) => Number(match[1]))
  if (!heights.length) throw new Error('electron/export/exportTypes.ts 里读不到 ExportResolution，导出分辨率没有真源')
  return {
    license: pkg.license,
    modelCount: publicModels(siteData).length,
    skillCount: libraryGroups(siteData, 'skill').reduce((sum, group) => sum + group.items.length, 0),
    maxExportP: Math.max(...heights),
  }
}

const hostOf = (url) => new URL(url).host.replace(/^www\./, '')
const pathOf = (url) => { const parsed = new URL(url); return `${parsed.host.replace(/^www\./, '')}${parsed.pathname === '/' ? '' : parsed.pathname}` }

/** 页上所有对方事实行（简短回答、逐项对比、更合适、问答），出处和日期的检查与页尾清单都读这一份。 */
export function libtvLines() {
  return [libtv.summary, ...Object.values(libtv.rows), ...libtv.picks, libtv.priceFaq]
}

/** 一行对方事实缺什么：双语文案、https 出处、核对日期。数据文件和测试共用这一个判断。 */
export function lineProblems(item) {
  const problems = []
  for (const locale of ['zh-CN', 'en']) if (!item.text?.[locale]?.trim()) problems.push(`缺 ${locale} 文案`)
  if (!item.sources?.length) problems.push('缺出处网址')
  for (const url of item.sources ?? []) if (!/^https:\/\/\S+$/.test(url)) problems.push(`出处不是 https 网址：${url}`)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(item.checkedOn ?? '')) problems.push('缺核对日期')
  return problems
}

export function libtvSources() {
  return [...new Set(libtvLines().flatMap((item) => item.sources))]
}

const zhCN = {
  path: ALTERNATIVE_PATH,
  title: 'Nomi 和 LibTV 有什么不同',
  crumbSelf: '对比 LibTV',
  crumbHome: '首页',
  answerLabel: '简短回答',
  tableTitle: '逐项对比',
  pickTitle: '该选哪个',
  faqTitle: '常见问题',
  rowHeads: { platform: '用在哪', storage: '项目存哪', openSource: '开源', pricing: '怎么付钱', models: '模型', canvas: '画布、分镜表、时间轴', export: '导出', agent: 'Agent 和 MCP', team: '团队协作', noLogin: '不登录能体验什么' },
  libtvBetter: '这些情况，LibTV 更合适',
  nomiBetter: '这些情况，Nomi 更合适',
  tryTitle: '不用下载，先在浏览器里摸一遍 Nomi',
  downloadTitle: '想亲手试试，下载 Nomi',
  tryButton: '在线试玩',
  sourcesLabel: '出处',
  detail: '原话与细节',
  report: '发现写错了？提给我们 ↗',
  calculator: '算一算整条片',
  shotAlt: 'Nomi 生成画布真实界面',
  verdicts: { platform: '桌面应用', storage: '你电脑上的文件夹', openSource: '开源', pricing: '不订阅，直付渠道', models: '接自己的渠道', canvas: '三样都有', export: '本机出 MP4', agent: '内置，加本机 MCP', team: '没有', noLogin: '不用账号' },
  trademark: 'LibTV 是其所有者的商标。本页只做公开信息的事实对比，和 LibTV 没有合作关系。',
  staleNote: 'LibTV 改了价格或功能，以它的官网为准。',
}
const english = {
  path: `/en${ALTERNATIVE_PATH}`,
  title: 'How Nomi and LibTV differ',
  crumbSelf: 'Compare with LibTV',
  crumbHome: 'Home',
  answerLabel: 'Short answer',
  tableTitle: 'Side by side',
  pickTitle: 'Which one to pick',
  faqTitle: 'FAQ',
  rowHeads: { platform: 'Where it runs', storage: 'Where projects live', openSource: 'Open source', pricing: 'How you pay', models: 'Models', canvas: 'Canvas, storyboard, timeline', export: 'Export', agent: 'Agents and MCP', team: 'Teamwork', noLogin: 'What you can try without signing in' },
  libtvBetter: 'LibTV fits better when',
  nomiBetter: 'Nomi fits better when',
  tryTitle: 'Try Nomi in the browser before you download',
  downloadTitle: 'Want to try it yourself? Download Nomi',
  tryButton: 'Try online',
  sourcesLabel: 'Sources',
  detail: 'Wording and detail',
  report: 'Spotted a mistake? Tell us ↗',
  calculator: 'Estimate a film',
  shotAlt: 'The Nomi generation canvas',
  verdicts: { platform: 'Desktop app', storage: 'A folder on your computer', openSource: 'Open source', pricing: 'No subscription', models: 'Your own provider', canvas: 'All three', export: 'MP4 on your computer', agent: 'Built in, plus local MCP', team: 'None', noLogin: 'No account needed' },
  trademark: 'LibTV is a trademark of its owner. This page is a factual comparison of public information and is not affiliated with LibTV.',
  staleNote: 'If LibTV changes prices or features, its own site is the reference.',
}
const byLocale = { 'zh-CN': zhCN, en: english }

/** Nomi 一列和 Nomi 更合适的文案。数字来自 facts；`hasTry` 来自路由表。 */
function nomiCopy(locale, facts, hasTry) {
  const zh = locale === 'zh-CN'
  const maxP = `${facts.maxExportP}p`
  const rows = zh
    ? {
        platform: 'macOS、Windows 桌面应用',
        storage: '你自己电脑上的一个普通文件夹，不用 Nomi 账号',
        openSource: `开源，${facts.license}`,
        pricing: '软件不收订阅费、不抽成；生成费用由你直接和接入的渠道（如 APIMart）结算，点生成前按 APIMart 公开价预估',
        models: `官网模型库收录 ${facts.modelCount} 个图片、视频、音频模型，可经 APIMart 等渠道或本地 ComfyUI 接入`,
        canvas: '都有；3D 导演台做机位预演',
        export: `在你电脑上合成 MP4，最高 ${maxP}`,
        agent: `内置 Agent；本机 MCP 可接 Claude Code、Codex 等；${facts.skillCount} 个 Agent 技能`,
        team: '目前没有团队协作，一台电脑一个人用',
        noLogin: hasTry
          ? '在浏览器里打开完整工作台，改剧本、排分镜、看预估价'
          : `官网上不用登录就能看功能介绍、${facts.modelCount} 个模型的资料、提示词和技能库，还能用成本计算器估整条片的钱；要用工作台，需要下载安装`,
      }
    : {
        platform: 'Desktop app for macOS and Windows',
        storage: 'A plain folder on your own computer; no Nomi account',
        openSource: `Open source, ${facts.license}`,
        pricing: 'No subscription and no markup; you pay your connected provider (such as APIMart) directly, with a per-shot estimate at APIMart public rates before you generate',
        models: `${facts.modelCount} image, video and audio models in the site library, connectable through APIMart and other providers or local ComfyUI`,
        canvas: 'All three, including a 3D director stage for camera previews',
        export: `MP4 rendered on your computer, up to ${maxP}`,
        agent: `Built-in agent; the local MCP server works with Claude Code, Codex and others; ${facts.skillCount} agent skills`,
        team: 'No team features for now: one computer, one person',
        noLogin: hasTry
          ? 'Open the full workbench in your browser, edit the script, lay out shots and see the estimate'
          : `Without signing in, the site lets you read the feature pages, browse ${facts.modelCount} model profiles, the prompt and skill libraries, and size a whole film with the cost calculator; the workbench needs a download`,
      }
  const picks = zh
    ? [
        `想看源码、自己改（${facts.license}）`,
        '项目和素材想放在自己电脑的普通文件夹里，不想建账号',
        '不想按月交会员费，生成花多少就付渠道多少',
        '想在每一镜点生成之前就看到这一镜的预估价',
        '想让 Claude Code、Codex 通过本机 MCP 直接操作项目',
      ]
    : [
        `You want to read and modify the source (${facts.license})`,
        'You want projects and assets in a plain folder on your own computer, with no account',
        'You do not want a monthly membership and prefer to pay only for what you generate',
        'You want to see an estimate for each shot before you press generate',
        'You want Claude Code or Codex to drive the project through the local MCP server',
      ]
  const faq = zh
    ? [
        { q: 'LibTV 的项目能搬进 Nomi 吗？', a: 'Nomi 没有导入 LibTV 项目文件的功能。已经下载到电脑上的图片和视频，可以拖进 Nomi 的素材里接着用。' },
        { q: '用 Nomi 一条片要花多少钱？', a: '软件本身不收费，钱花在模型上。可以先用 AI 视频成本计算器按公开价估一下整条片。', link: { href: '/tools/ai-video-cost-calculator', label: 'AI 视频成本计算器' } },
        { q: 'LibTV 要花多少钱？', a: libtv.priceFaq.text[locale], lineRef: libtv.priceFaq },
        { q: 'Nomi 有手机版吗？', a: '没有。Nomi 只有 macOS 和 Windows 桌面版。' },
      ]
    : [
        { q: 'Can I move a LibTV project into Nomi?', a: 'Nomi cannot import LibTV project files. Images and videos you have already downloaded can be dropped into Nomi as assets.' },
        { q: 'How much does a film cost with Nomi?', a: 'The app is free; the money goes to models. Use the AI video cost calculator to estimate a whole film at public rates first.', link: { href: '/tools/ai-video-cost-calculator', label: 'AI video cost calculator' } },
        { q: 'How much does LibTV cost?', a: libtv.priceFaq.text[locale], lineRef: libtv.priceFaq },
        { q: 'Does Nomi have a phone app?', a: 'No. Nomi is a desktop app for macOS and Windows only.' },
      ]
  return { rows, picks, faq }
}

function answerText(locale, facts) {
  const zh = locale === 'zh-CN'
  return zh
    ? `${libtv.summary.text[locale]}Nomi 是开源桌面应用（${facts.license}）：项目是你电脑上的一个普通文件夹，生成费用直接付给你接入的渠道，每一镜点生成之前先看到预估价。要团队协作、一个账号就用上很多模型，选 LibTV；要开源、本地项目文件夹、不订阅、看清每一镜的钱，选 Nomi。`
    : `${libtv.summary.text[locale]} Nomi is an open-source desktop app (${facts.license}): a project is a plain folder on your computer, you pay your connected provider directly, and you see an estimate before every shot. Pick LibTV for teamwork and many models behind one account; pick Nomi for open source, a local project folder, no subscription and a clear price per shot.`
}

export function metaFor(locale) {
  const zh = locale === 'zh-CN'
  const date = libtv.checkedOn
  return zh
    ? {
        title: 'LibTV 的开源替代？Nomi 和 LibTV 逐项对比｜Nomi',
        description: clipDescription(`Nomi 是开源桌面应用，LibTV 是以网页端为主的创作平台。逐项对比用在哪、付费、模型、导出和协作，写清各自适合谁（资料核对于 ${date}）。`, locale),
        imageAlt: 'Nomi 和 LibTV 逐项对比',
      }
    : {
        title: 'LibTV alternative? Nomi vs LibTV compared | Nomi',
        description: clipDescription(`Nomi is an open-source desktop app; LibTV is a web-first creation platform. A side-by-side on platforms, pricing, models, export and teamwork, and who each suits (checked ${date}).`, locale),
        imageAlt: 'Nomi and LibTV compared side by side',
      }
}

function renderSources(locale, page, repositoryUrl) {
  const urls = libtvSources()
  const links = urls.map((url) => `<li><a href="${escapeAttr(url)}" ${externalAttrs}>${escapeText(pathOf(url))}</a></li>`).join('')
  const head = locale === 'zh-CN' ? `${page.sourcesLabel}（${libtv.checkedOn} 核对）` : `${page.sourcesLabel} (checked ${libtv.checkedOn})`
  return `<footer class="alt-sources-box" data-board="alt.sources">
  <p class="alt-sources-head">${escapeText(head)}</p>
  <ul class="alt-sources">${links}</ul>
  <p><a class="alt-report" href="${escapeAttr(`${repositoryUrl}/issues/new`)}" ${externalAttrs}>${escapeText(page.report)}</a></p>
  ${note(escapeText(page.staleNote))}
  ${note(escapeText(page.trademark), 'data-board="alt.trademark"')}
</footer>`
}

export function renderAlternativesPage(siteData, locale, runtimeFacts, { routes = new Set() } = {}) {
  const content = contentByLocale[locale]
  const page = byLocale[locale]
  const zh = locale === 'zh-CN'
  const facts = nomiFacts(siteData)
  const hasTry = routes.has(TRY_ROUTE)
  const copy = nomiCopy(locale, facts, hasTry)
  const meta = metaFor(locale)
  const crumbs = [{ name: page.crumbHome, path: '/' }, { name: page.crumbSelf, path: ALTERNATIVE_PATH }]
  const hosts = [...new Set(libtvSources().map(hostOf))].join(zh ? '、' : ', ')
  const checkedLine = zh
    ? `LibTV 的资料核对于 ${libtv.checkedOn}，全部来自 ${hosts}，出处列在页尾。`
    : `LibTV facts were checked on ${libtv.checkedOn}, all from ${hosts}; sources are listed at the bottom.`

  const cell = (verdict, detail) => `<strong>${escapeText(verdict)}</strong>${detail}`
  const tableRows = Object.keys(page.rowHeads).map((key) => {
    const own = `<span>${escapeText(copy.rows[key])}</span>${key === 'pricing' ? `<a href="${escapeAttr(localizedPath(locale, '/tools/ai-video-cost-calculator'))}">${escapeText(page.calculator)}</a>` : ''}`
    const other = libtv.rows[key]
    return {
      headHtml: escapeText(page.rowHeads[key]),
      cells: [
        { html: cell(page.verdicts[key], own) },
        { className: 'alt-other', html: cell(other.verdict[locale], `<details><summary>${escapeText(page.detail)}</summary><p>${escapeText(other.text[locale])}</p></details>`) },
      ],
    }
  })
  const list = (items) => items.map((item) => `<li>${escapeText(item)}</li>`).join('')
  const faqHtml = copy.faq.map((item) => {
    const link = item.link ? ` <a href="${escapeAttr(localizedPath(locale, item.link.href))}">${escapeText(item.link.label)}</a>` : ''
    return `<h3>${escapeText(item.q)}</h3><p>${escapeText(item.a)}${link}</p>`
  }).join('\n')
  const tryButton = hasTry ? `<a class="button primary" href="${escapeAttr(localizedPath(locale, TRY_ROUTE))}">${escapeText(page.tryButton)}</a>` : ''
  const download = `<a class="button ${hasTry ? 'quiet' : 'primary'}" data-download-nomi href="#download-options">${escapeText(content.nav.download)}</a>`

  const main = `<article class="alt-page">
  <div class="wrap alt-wrap">
    <header class="alt-head">
      ${renderBreadcrumbs(crumbs, locale)}
      <h1 class="display alt-title" data-board="alt.hero">${escapeText(page.title)}</h1>
      <div class="alt-answer" data-board="alt.answer"><p class="alt-label">${escapeText(page.answerLabel)}</p><p>${escapeText(answerText(locale, facts))}</p></div>
      ${note(escapeText(checkedLine))}
    </header>
    <section aria-labelledby="alt-table-title" data-board="alt.table">
      <h2 id="alt-table-title">${escapeText(page.tableTitle)}</h2>
      <div class="alt-scroll cmp-wrap" tabindex="0">${renderCompareTable({
        locale,
        headHtml: `<th scope="col"><span class="visually-hidden">${escapeText(zh ? '项目' : 'Item')}</span></th><th scope="col">Nomi</th><th scope="col">LibTV</th>`,
        cols: ['', 'Nomi', 'LibTV'],
        rows: tableRows,
      })}</div>
      <img class="alt-shot" loading="lazy" width="2400" height="1008" src="/assets/home-2026-12-07/canvas-${zh ? 'zh' : 'en'}.webp" alt="${escapeAttr(page.shotAlt)}" />
    </section>
    <section aria-labelledby="alt-pick-title" data-board="alt.pick">
      <h2 id="alt-pick-title">${escapeText(page.pickTitle)}</h2>
      <div class="alt-picks">
        <div class="alt-card"><h3>${escapeText(page.libtvBetter)}</h3><ul>${list(libtv.picks.map((item) => item.text[locale]))}</ul></div>
        <div class="alt-card alt-card-nomi"><h3>${escapeText(page.nomiBetter)}</h3><ul>${list(copy.picks)}</ul></div>
      </div>
    </section>
    <section class="alt-faq" aria-labelledby="alt-faq-title" data-board="alt.faq">
      <h2 id="alt-faq-title">${escapeText(page.faqTitle)}</h2>
      ${faqHtml}
    </section>
    <section class="alt-go" aria-labelledby="alt-go-title" data-board="alt.actions">
      <h2 id="alt-go-title">${escapeText(hasTry ? page.tryTitle : page.downloadTitle)}</h2>
      <div class="alt-actions">${tryButton}${download}</div>
    </section>
    ${renderSources(locale, page, runtimeFacts.repositoryUrl)}
  </div>
</article>`

  const canonical = `${runtimeFacts.siteUrl}${page.path}`
  const faqEntity = {
    '@type': 'FAQPage',
    '@id': `${canonical}#faq`,
    mainEntity: copy.faq.map((item) => ({ '@type': 'Question', name: item.q, acceptedAnswer: { '@type': 'Answer', text: item.a } })),
  }
  const metadata = buildMetadata(locale, {
    path: page.path,
    htmlLang: content.htmlLang,
    ogLocale: content.ogLocale,
    meta,
    alternates: { 'zh-CN': zhCN.path, en: english.path },
    breadcrumbs: [{ name: page.crumbHome, path: localizedPath(locale, '/') }, { name: page.crumbSelf, path: page.path }],
    graph: [faqEntity],
  }, runtimeFacts)
  return renderDocument({
    locale,
    pageKey: 'alternatives',
    runtimeFacts,
    metadata,
    css: libraryCss() + altCss,
    main,
    alternateHref: byLocale[otherLocale(locale)].path,
  })
}

const altCss = `
.alt-page { padding-block: 24px 96px; }
.alt-wrap { display: flex; flex-direction: column; gap: 64px; }
.alt-head { display: flex; flex-direction: column; gap: 18px; max-width: 52em; }
.alt-title { font-size: clamp(34px, 4.6vw, 56px); line-height: 1.15; margin: 0; }
.alt-answer { padding: 20px 24px; border-radius: var(--radius-lg); background: var(--paper); border: 1px solid var(--line-strong); display: flex; flex-direction: column; gap: 8px; }
.alt-answer p { margin: 0; font-size: 18px; line-height: 1.75; }
.alt-answer .alt-label { font-family: var(--font-mono); font-size: 12px; letter-spacing: 0.14em; color: var(--ink-3); }
.alt-page h2 { margin: 0 0 20px; font-size: clamp(26px, 3vw, 36px); line-height: 1.25; }
.alt-scroll { overflow-x: auto; border: 1px solid var(--line); border-radius: var(--radius-lg); }
.alt-scroll table { width: 100%; min-width: 760px; border-collapse: collapse; font-size: 15px; text-align: left; }
.alt-scroll th, .alt-scroll td { padding: 14px 20px; vertical-align: top; border-bottom: 1px solid var(--line); }
.alt-scroll tbody tr:last-child th, .alt-scroll tbody tr:last-child td { border-bottom: 0; }
.alt-scroll thead th { background: var(--paper); font-weight: 600; width: 41%; }
.alt-scroll thead th:first-child { width: 18%; }
.alt-scroll tbody th { width: 18%; font-weight: 500; color: var(--ink-2); }
.alt-scroll .alt-other { color: var(--ink-2); }
.alt-scroll td > strong { display: block; color: var(--ink); font-weight: 600; margin-bottom: 4px; }
.alt-scroll td > span { display: block; color: var(--ink-2); }
.alt-scroll td > a { display: inline-block; margin-top: 4px; color: var(--ink); }
.alt-scroll summary { cursor: pointer; font-size: 13px; color: var(--ink-3); }
.alt-scroll details p { margin: 6px 0 0; font-size: 14px; }
.alt-shot { display: block; width: 100%; height: auto; margin-top: 24px; border-radius: var(--radius-lg); border: 1px solid var(--line); }
.alt-sources-box .alt-report { color: var(--ink); }
.alt-picks { display: flex; flex-wrap: wrap; gap: 20px; }
.alt-card { flex: 1 1 420px; min-width: 0; padding: 24px; border-radius: var(--radius-lg); border: 1px solid var(--line-strong); display: flex; flex-direction: column; gap: 10px; }
.alt-card-nomi { background: var(--paper); }
.alt-card h3 { margin: 0; font-size: 20px; }
.alt-card ul { margin: 0; padding-left: 20px; display: flex; flex-direction: column; gap: 8px; color: var(--ink-2); }
.alt-faq { max-width: 52em; }
.alt-faq h3 { margin: 22px 0 6px; font-size: 18px; }
.alt-faq p { margin: 0; color: var(--ink-2); }
.alt-faq a { color: var(--ink); text-decoration: underline; }
.alt-go { border-top: 1px solid var(--line); padding-top: 40px; display: flex; flex-wrap: wrap; gap: 20px; align-items: center; justify-content: space-between; }
.alt-go h2 { margin: 0; flex: 1 1 420px; }
.alt-actions { display: flex; flex-wrap: wrap; gap: 10px; }
.alt-sources-box { display: flex; flex-direction: column; gap: 8px; max-width: 60em; }
.alt-sources-box p { margin: 0; }
.alt-sources { margin: 0; padding: 0; list-style: none; display: flex; flex-wrap: wrap; gap: 4px 16px; }
.alt-sources a { color: var(--ink-3); overflow-wrap: anywhere; }
@media (max-width: 560px) { .alt-wrap { gap: 48px; } .alt-answer { padding: 16px; } .alt-answer p { font-size: 16px; } .alt-card { padding: 18px; } }
`

export function alternativesPages(siteData) {
  return [{
    render: (locale, runtimeFacts, context) => renderAlternativesPage(siteData, locale, runtimeFacts, context),
    output: { 'zh-CN': 'marketing/alternatives/libtv.html', en: 'marketing/en/alternatives/libtv.html' },
  }]
}
