// 技能库：库首页（按创作者 8 道工序分组，广告排最前）与单个技能页（中 / 英 / 日三份）。
// 有哪些技能从 site-data.json 算出，不维护手写名单；单条提示词在提示词库，不在这儿。
import fs from 'node:fs'
import path_ from 'node:path'
import { fileURLToPath } from 'node:url'
import { contentByLocale } from '../content.mjs'
import { filmShowcaseCss, renderFilmDisclosure, renderFilmShowcase } from '../films.mjs'
import { buildMetadata } from '../metadata.mjs'
import { localizedRoutes } from '../routes.mjs'
import { fitDescription } from '../seo-limits.mjs'
import { escapeAttr, escapeText, localizedPath, otherLocale, renderDocument } from '../shell.mjs'
import { authorCredit, copyFor, localized, renderAttribution, renderCardGrid, renderLibraryBand, renderLibraryHero, renderPromptBlock } from './common.mjs'
import { libraryPaths } from './data.mjs'
import { FINDER_JS, renderFinder, renderFinderEmpty } from './finder.mjs'
import { localizedChanges, skillChineseBody, skillSummary, skillTitle } from './skill-i18n.mjs'
import { loadSkillReferences, renderReferencesSection, renderSkillMarkdown, SKILL_REF_READER_JS } from './skill-references.mjs'
import { skillStages } from './skill-stages.mjs'
import { skillMedia, skillStrips } from './skill-stills.mjs'
import { skillPageCss } from './styles.mjs'

const repoRoot = path_.resolve(path_.dirname(fileURLToPath(import.meta.url)), '../../..')

const appliesToLabel = (item, locale) => item.appliesTo.map((kind) => copyFor(locale).kindWord[kind] ?? kind).join(' · ')
const colon = (locale) => (locale === 'en' ? ': ' : '：')

/**
 * 技能页的 meta 描述：带技能标题与一句人话说明，收进 50–160 字（seo-limits.mjs）。
 * 含标题可保证同一语言下所有技能详情页描述互不重复。
 */
export function skillMetaDescription(item, group, locale) {
  const title = skillTitle(item, locale)
  const summary = skillSummary(item, locale)
  const base = summary.startsWith(title) ? summary : `${title}${colon(locale)}${summary}`
  const suffix = copyFor(locale).skill.descriptionSuffix(localized(locale, group.label), item.nomiTools.length > 0)
  return fitDescription(base, { locale, suffix })
}

/** 配方类技能里「配方 / Recipe」那一节就是提示词本身：做成可复制的提示词块，其余照常渲 Markdown。 */
const RECIPE_HEADINGS = new Set(['配方', 'Recipe'])

function renderSkillBody(item, group, locale, refs) {
  const copy = copyFor(locale)
  if (locale === 'ja') {
    const summary = skillSummary(item, 'ja')
    const stageText = localized('ja', group.label)
    const enHref = localizedPath('en', libraryPaths.skill(item.name))
    const zhHref = localizedPath('zh-CN', libraryPaths.skill(item.name))
    const html = [
      `<h2 id="overview">${escapeText(copy.skill.jaOverviewHeading)}</h2>`,
      `<p>${escapeText(summary)}</p>`,
      `<p>${escapeText(`${copy.skill.jaKindSkill}（${stageText} · ${appliesToLabel(item, 'ja')}）`)}</p>`,
      `<h2 id="original-spec">${escapeText(copy.skill.jaFullSpecHeading)}</h2>`,
      `<p>${escapeText(copy.skill.jaFullSpecBody)}</p>`,
      `<p><a href="${escapeAttr(enHref)}">${escapeText(copy.skill.jaOpenEn)}</a> · <a href="${escapeAttr(zhHref)}">${escapeText(copy.skill.jaOpenZh)}</a></p>`,
    ].join('\n')
    return { html, toc: [], bodyLang: 'ja' }
  }

  const bodyText = locale === 'zh-CN' ? skillChineseBody(item.name, item.body) : item.body
  const bodyLang = /[\u4e00-\u9fff]/.test(bodyText.slice(0, 400)) ? 'zh-CN' : 'en'
  const sections = bodyText.split(/^(?=## )/m)
  const recipeIndex = sections.findIndex((section) => RECIPE_HEADINGS.has(section.split('\n')[0].replace(/^##\s+/, '').trim()))
  if (recipeIndex < 0) return { ...renderSkillMarkdown({ skillName: item.name, markdown: bodyText, refs }), bodyLang }
  const before = renderSkillMarkdown({ skillName: item.name, markdown: sections.slice(0, recipeIndex).join(''), refs, idPrefix: 'a-' })
  const recipe = sections[recipeIndex]
  const heading = recipe.split('\n')[0].replace(/^##\s+/, '').trim()
  const text = recipe.split('\n').slice(1).join('\n').trim()
  const after = renderSkillMarkdown({ skillName: item.name, markdown: sections.slice(recipeIndex + 1).join(''), refs, idPrefix: 'b-' })
  const recipeId = 'recipe'
  const recipeHtml = `<h2 id="${recipeId}">${escapeText(heading)}</h2>\n${renderPromptBlock(text, `${recipeId}-text`, locale)}\n`
  return {
    html: before.html + recipeHtml + after.html,
    toc: [...before.toc, { id: recipeId, text: heading }, ...after.toc],
    bodyLang,
  }
}

const findText = (...parts) => parts.join(' ').toLowerCase()

const searchIndexRoute = (locale) => localizedPath(locale, `${libraryPaths.skills}/search-index.json`)

/** 每篇开头取这么多字，后面只留小标题：整篇放进去压缩后超过 150 KB，手机点一下搜索框不该下这么多。 */
const SEARCH_OPENING_CHARS = 3500

/** 正文搜索用的索引：`{ 技能页链接: 开头和小标题 }`。网址和标记符号去掉，只留人读得到的字。日文页不放正文，没有这份。 */
export function skillSearchIndexOutputs(data) {
  const items = skillStages(data).flatMap((group) => group.items)
  const plain = (markdown) => findText(markdown.replace(/\]\([^)]*\)/g, ']').replace(/https?:\/\/\S+/g, ' ').replace(/[#*`>|[\]_-]+/g, ' ').replace(/\s+/g, ' '))
  const opening = (markdown) => {
    const headings = plain((markdown.replace(/```[\s\S]*?```/g, '').match(/^#{1,6} .*$/gm) ?? []).join(' '))
    return `${plain(markdown).slice(0, SEARCH_OPENING_CHARS)} ${headings}`
  }
  return [['zh-CN', 'marketing/skills/search-index.json'], ['en', 'marketing/en/skills/search-index.json']].map(([locale, relativePath]) => ({
    relativePath,
    contents: `${JSON.stringify(Object.fromEntries(items.map((item) => [localizedPath(locale, libraryPaths.skill(item.name)), opening(locale === 'zh-CN' ? skillChineseBody(item.name, item.body) : item.body)])))}\n`,
  }))
}

const skillCard = (item, locale, group) => ({
  title: skillTitle(item, locale),
  body: skillSummary(item, locale),
  media: skillMedia(item, locale, skillTitle(item, locale)),
  href: libraryPaths.skill(item.name),
  find: findText(skillTitle(item, locale), skillSummary(item, locale), item.name),
  findMore: group ? findText(localized(locale, group.label), localized(locale, group.intro)) : undefined,
  locale,
})

/** 相关技能只放一行三张：凑得齐三张有画面的就放有画面的，凑不齐就按目录次序放三张只有字的。 */
function pickRelated(cards) {
  const pictured = cards.filter((card) => card.media)
  return pictured.length >= 3 ? pictured.slice(0, 3) : cards.slice(0, 3).map((card) => ({ ...card, media: null }))
}

const STAGE_FOLD_LIMIT = 6

/** 渐进增强：1) 点击工序标签立刻筛选到对应工序；2) 每组默认露 6 张卡，点「看全部 N 个」展开；不开脚本时全部卡直接露出来。 */
const SKILL_STAGE_FILTER_JS = `(() => {
  const nav = document.querySelector('[data-stage-jump]');
  const sections = [...document.querySelectorAll('section[data-stage-section]')];
  if (!nav || !sections.length) return;
  const links = [...nav.querySelectorAll('a[data-stage-anchor]')];
  const syncFold = (section, expanded) => {
    const grid = section.querySelector('[data-fold-grid]');
    const btn = section.querySelector('[data-stage-more]');
    if (!grid || !btn) return;
    grid.dataset.folded = expanded ? 'false' : 'true';
    btn.hidden = expanded;
    btn.setAttribute('aria-expanded', expanded ? 'true' : 'false');
  };
  for (const section of sections) {
    const btn = section.querySelector('[data-stage-more]');
    if (!btn) continue;
    syncFold(section, false);
    btn.addEventListener('click', () => syncFold(section, true));
  }
  const apply = (stageId) => {
    const active = stageId && sections.some((el) => el.id === stageId) ? stageId : '';
    for (const el of sections) {
      el.hidden = Boolean(active) && el.id !== active;
      if (active && el.id === active) syncFold(el, true);
    }
    for (const link of links) {
      const hit = (link.dataset.stageAnchor || '') === active;
      link.classList.toggle('is-active', hit);
      if (hit) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
    }
  };
  nav.addEventListener('click', (event) => {
    const link = event.target.closest('a[data-stage-anchor]');
    if (!link) return;
    event.preventDefault();
    if (link.getAttribute('aria-disabled') === 'true') return;
    const target = link.dataset.stageAnchor || '';
    const next = target && link.classList.contains('is-active') ? '' : target;
    apply(next);
    if (next) {
      history.replaceState(null, '', '#' + next);
      document.getElementById(next)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else {
      history.replaceState(null, '', location.pathname);
    }
  });
  // 一打字就回到「全部工序」：搜的是整库；搜出来以后再点工序，是在结果里收窄。
  document.addEventListener('input', (event) => {
    if (event.target.closest('[data-finder]') && event.target.value && nav.querySelector('a.is-active')?.dataset.stageAnchor) {
      apply('');
      history.replaceState(null, '', location.pathname);
    }
  });
  const initial = location.hash ? location.hash.slice(1) : '';
  if (initial && sections.some((el) => el.id === initial)) apply(initial);
  else apply('');
})();`

export function renderSkillIndex(locale, runtimeFacts, data) {
  const content = contentByLocale[locale]
  const copy = copyFor(locale)
  const groups = skillStages(data)
  const total = groups.reduce((sum, group) => sum + group.items.length, 0)
  const crumbs = [{ name: copy.crumbHome, path: '/' }, { name: copy.skills.name, path: libraryPaths.skills }]
  const stageAnchors = [
    `<a href="#main" data-stage-anchor="" class="is-active" aria-current="true">${escapeText(copy.skills.allStages)}<span data-count-of="">${total}</span></a>`,
    ...groups.map((group) => `<a href="#${escapeAttr(group.id)}" data-stage-anchor="${escapeAttr(group.id)}">${escapeText(localized(locale, group.label))}<span data-count-of="${escapeAttr(group.id)}">${group.items.length}</span></a>`),
  ].join('')
  const hero = renderLibraryHero({
    titleLead: copy.skills.titleLead(total),
    titleEmphasis: copy.skills.titleEmphasis,
    liveCount: total,
    lede: copy.skills.lede,
    actions: [
      { label: copy.downloadNomi, href: '#download-options', download: true, primary: true },
    ],
    crumbs,
    locale,
    after: `<form class="finder" data-finder role="search"${locale === 'ja' ? '' : ` data-find-body="${escapeAttr(searchIndexRoute(locale))}"`}>
      ${renderFinder({ search: copy.skills.finder.search })}
    </form>`,
  })
  const stageBar = `<div class="jump-bar"><div class="wrap"><nav class="jump" data-stage-jump aria-label="${escapeAttr(copy.skills.name)}">${stageAnchors}</nav></div></div>`
  // 来接广告活的人多半要的是现成的词：这一组后面跟一张卡，去广告提示词那一页（日文没有提示词库，去英文）。
  const adPrompts = data.library.filter((item) => item.kind === 'effect' && item.groupId === 'advertising').length
  const extraCards = { 'ad-brief': [{ ...copy.skills.adPrompts(adPrompts), href: libraryPaths.effectGroup('advertising'), locale: locale === 'ja' ? 'en' : locale }] }
  const sections = groups.map((group) => {
    const foldable = group.items.length > STAGE_FOLD_LIMIT
    const moreBtn = foldable
      ? `\n    <div class="actions"><button class="button" type="button" data-stage-more aria-expanded="true" hidden>${escapeText(copy.skills.showAllCount(group.items.length))}</button></div>`
      : ''
    return `<section class="block" id="${escapeAttr(group.id)}" data-stage-section data-find-group="${escapeAttr(group.id)}" aria-labelledby="${escapeAttr(group.id)}-title">
  <div class="wrap">
    <div class="section-head"><h2 id="${escapeAttr(group.id)}-title">${escapeText(localized(locale, group.label))}</h2><span class="count" data-count-of="${escapeAttr(group.id)}">${group.items.length}</span></div>
    <p class="section-intro">${escapeText(localized(locale, group.intro))}</p>
    <div${foldable ? ' data-fold-grid' : ''}>${renderCardGrid([...group.items.map((item) => skillCard(item, locale, group)), ...(extraCards[group.id] ?? []).map((card) => ({ ...card, uncounted: true, find: findText(card.title, card.body), findMore: findText(localized(locale, group.label), localized(locale, group.intro)) }))], { foldAfter: foldable ? STAGE_FOLD_LIMIT : 0 })}</div>${moreBtn}
  </div>
</section>`
  }).join('\n')
  const main = [
    hero,
    stageBar,
    sections,
    `<div class="wrap">${renderFinderEmpty(copy.skills.finder)}</div>`,
    renderFilmShowcase({ filmKey: 'relay', locale, id: 'same-beat' }),
    renderFilmDisclosure(locale, { hasSyntheticVoice: true, includeEarthCredits: false }),
    renderLibraryBand(locale),
  ].join('\n')
  const path = localizedPath(locale, libraryPaths.skills)
  const items = groups.flatMap((group) => group.items)
  const metadata = buildMetadata(locale, {
    path,
    htmlLang: content.htmlLang,
    ogLocale: content.ogLocale,
    pageType: 'CollectionPage',
    meta: { title: copy.skills.metaTitle(total), description: copy.skills.metaDescription(total), imageAlt: copy.skills.name },
    alternates: localizedRoutes(libraryPaths.skills),
    breadcrumbs: crumbs.map((crumb) => ({ name: crumb.name, path: localizedPath(locale, crumb.path) })),
    graph: [{
      '@type': 'ItemList',
      '@id': `${runtimeFacts.siteUrl}${path}#skills`,
      numberOfItems: items.length,
      itemListElement: items.map((item, index) => ({ '@type': 'ListItem', position: index + 1, name: skillTitle(item, locale), url: `${runtimeFacts.siteUrl}${localizedPath(locale, libraryPaths.skill(item.name))}` })),
    }],
  }, runtimeFacts)
  return renderDocument({
    locale,
    pageKey: 'skills',
    runtimeFacts,
    metadata,
    css: skillPageCss() + filmShowcaseCss,
    main,
    alternateHref: localizedPath(otherLocale(locale), libraryPaths.skills),
    extraScripts: [SKILL_STAGE_FILTER_JS, FINDER_JS],
  })
}

export function renderSkillDetail(locale, runtimeFacts, data, group, item) {
  const content = contentByLocale[locale]
  const copy = copyFor(locale)
  const title = skillTitle(item, locale)
  const summary = skillSummary(item, locale)
  const groupLabel = localized(locale, group.label)
  const path = libraryPaths.skill(item.name)
  const crumbs = [
    { name: copy.crumbHome, path: '/' },
    { name: copy.skills.name, path: libraryPaths.skills },
    { name: groupLabel, path: `${libraryPaths.skills}#${group.id}` },
    { name: title, path },
  ]
  const refs = loadSkillReferences(item.name)
  const { html, toc, bodyLang, label = { id: 'method', text: copy.skill.method } } = renderSkillBody(item, group, locale, refs)
  const refsSection = renderReferencesSection(item, refs, locale)
  const tocEntries = refs.length ? [...toc, { id: 'skill-refs', text: copy.skill.refsHeading }] : toc
  // 目录只在够长时出现：两三节的配方不需要目录。
  const tocHtml = tocEntries.length >= 3
    ? `<nav class="toc" aria-label="${escapeAttr(copy.skill.toc)}"><p>${escapeText(copy.skill.toc)}</p><ol>${tocEntries.map((entry) => `<li><a href="#${escapeAttr(entry.id)}">${escapeText(entry.text)}</a></li>`).join('')}</ol></nav>`
    : ''
  const media = skillMedia(item, locale, title)
  const strips = skillStrips(item.name, locale)
  const image = (picture) => `<img src="${escapeAttr(picture.large ?? picture.src)}" alt="${escapeAttr(picture.alt)}" width="${picture.width}" height="${picture.height}" decoding="async" />`
  const heroMedia = strips.hero
    ? `<div class="stills">${strips.hero.map(image).join('')}</div>`
    : media ? `<div class="shot">${image(media)}</div>` : ''
  const bodyStrip = strips.body ? `<div class="stills wide">${strips.body.map(image).join('')}</div>` : ''
  const related = group.items.filter((other) => other.name !== item.name)
  const relatedCards = renderCardGrid(pickRelated(related.map((other) => skillCard(other, locale))))
  // 能拿到别处用的才给「拿走」：要 Nomi 工具的技能拿走也跑不起来。抄的是仓库里那份 SKILL.md 原文。
  const takeable = item.nomiTools.length === 0
  const folderUrl = `${runtimeFacts.repositoryUrl}/tree/main/${item.repositoryPath}`
  const take = takeable
    ? [{ label: copy.skill.take, copyText: fs.readFileSync(path_.join(repoRoot, item.repositoryPath, 'SKILL.md'), 'utf8'), copyFallbackId: 'skill-folder' }]
    : []
  const elsewhere = takeable
    ? `${escapeText(copy.skill.useElsewhereBody)} <a class="text-link" id="skill-folder" href="${escapeAttr(folderUrl)}" rel="noopener" target="_blank">${escapeText(copy.skill.folderOnGithub)} ↗</a>`
    : escapeText(copy.skill.useElsewhereNomiTools)
  const pictures = media ? (media.ownFilm ? copy.ownFilmPictures : copy.skill.previewProvenance) : ''
  const main = `${renderLibraryHero({
    titleLead: title,
    lede: summary,
    chips: [groupLabel, appliesToLabel(item, locale)],
    actions: [{ label: copy.downloadNomi, href: '#download-options', download: true, primary: true }, ...take],
    media: heroMedia,
    crumbs,
    locale,
  })}
<section class="block" aria-label="${escapeAttr(copy.skill.useTitle)}">
  <div class="wrap">
    <h2 class="visually-hidden">${escapeText(copy.skill.useTitle)}</h2>
    <div class="card-grid two">
      <article class="card"><h3>${escapeText(copy.skill.useInNomi)}</h3><p>${escapeText(copy.skill.useInNomiBody)}</p></article>
      <article class="card"><h3>${escapeText(copy.skill.useElsewhere)}</h3><p>${elsewhere}</p></article>
    </div>
  </div>
</section>
<section class="block">
  <div class="wrap reading">
    ${tocHtml || `<h2 id="${escapeAttr(label.id)}">${escapeText(label.text)}</h2>`}
    <div class="skill-main">
      <article class="prose"${bodyLang !== content.htmlLang ? ` lang="${bodyLang}"` : ''}>${bodyStrip}${html}</article>
      ${renderAttribution({ source: item.source, license: item.license, licenseText: item.licenseText, repositoryPath: null, locale, shared: runtimeFacts, changes: localizedChanges(item, locale), pictures })}
    </div>
  </div>
</section>
${refsSection}
${related.length ? `<section class="block" aria-labelledby="related-title">
  <div class="wrap">
    <div class="section-head"><h2 id="related-title">${escapeText(copy.skill.related)}</h2><a class="text-link" href="${escapeAttr(localizedPath(locale, libraryPaths.skills))}#${escapeAttr(group.id)}">${escapeText(copy.skills.showAllCount(group.items.length))} →</a></div>
    ${relatedCards}
  </div>
</section>` : ''}
${renderLibraryBand(locale)}`
  const canonical = `${runtimeFacts.siteUrl}${localizedPath(locale, path)}`
  const metadata = buildMetadata(locale, {
    path: localizedPath(locale, path),
    htmlLang: content.htmlLang,
    ogLocale: content.ogLocale,
    image: item.preview?.[1280],
    meta: { title: copy.skill.metaTitle(title, groupLabel), description: skillMetaDescription(item, group, locale), imageAlt: title },
    alternates: localizedRoutes(path),
    breadcrumbs: crumbs.map((crumb) => ({ name: crumb.name, path: localizedPath(locale, crumb.path) })),
    graph: [{
      '@type': 'SoftwareSourceCode',
      '@id': `${canonical}#skill`,
      name: title,
      description: summary,
      license: item.license,
      codeRepository: runtimeFacts.repositoryUrl,
      programmingLanguage: 'Markdown',
      runtimePlatform: 'Agent Skills (SKILL.md)',
      author: { '@type': item.source.author === 'Nomi contributors' ? 'Organization' : 'Person', name: authorCredit(item.source.author).name, ...(authorCredit(item.source.author).url ? { sameAs: item.source.author } : {}) },
      ...(item.source.author === 'Nomi contributors' ? {} : { isBasedOn: item.source.url }),
    }],
  }, runtimeFacts)
  return renderDocument({
    locale,
    pageKey: 'skills',
    runtimeFacts,
    metadata,
    css: skillPageCss(),
    main,
    alternateHref: localizedPath(otherLocale(locale), path),
    extraScripts: refs.length ? [SKILL_REF_READER_JS] : [],
  })
}

export function skillPages(data) {
  return [
    { render: (locale, facts) => renderSkillIndex(locale, facts, data), output: { 'zh-CN': 'marketing/skills.html', en: 'marketing/en/skills.html' } },
    ...skillStages(data).flatMap((group) => group.items.map((item) => ({
      render: (locale, facts) => renderSkillDetail(locale, facts, data, group, item),
      output: { 'zh-CN': `marketing/skills/${item.name}.html`, en: `marketing/en/skills/${item.name}.html` },
    }))),
  ]
}
