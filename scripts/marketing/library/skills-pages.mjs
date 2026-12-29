// 技能库：库首页（按创作者 8 道工序分组，广告排最前）与单个技能页（中 / 英 / 日三份）。
// 所有仓库 skills/ 里的公开技能（含方法类与单镜配方类）都从 site-data.json 动态算出，不维护手写名单。
import { contentByLocale } from '../content.mjs'
import { filmShowcaseCss, renderFilmDisclosure, renderFilmShowcase } from '../films.mjs'
import { buildMetadata } from '../metadata.mjs'
import { localizedRoutes } from '../routes.mjs'
import { fitDescription } from '../seo-limits.mjs'
import { escapeAttr, escapeText, localizedPath, otherLocale, renderDocument } from '../shell.mjs'
import { authorCredit, copyFor, localized, renderAttribution, renderBreadcrumbs, renderCopyButton, renderDownloadBand, renderLibraryHero, renderNodeCard, renderPromptText } from './common.mjs'
import { libraryPaths } from './data.mjs'
import { isEnglishText, localizedChanges, skillChineseBody, skillSummary, skillTitle } from './skill-i18n.mjs'
import { loadSkillReferences, renderReferencesSection, renderSkillMarkdown, SKILL_REF_READER_JS } from './skill-references.mjs'
import { skillStages } from './skill-stages.mjs'
import { skillPageCss } from './styles.mjs'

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
    const kindText = item.kind === 'effect' ? copy.skill.jaKindEffect : copy.skill.jaKindSkill
    const stageText = localized('ja', group.label)
    const enHref = localizedPath('en', libraryPaths.skill(item.name))
    const zhHref = localizedPath('zh-CN', libraryPaths.skill(item.name))
    const html = [
      `<h2 id="overview">${escapeText(copy.skill.jaOverviewHeading)}</h2>`,
      `<p>${escapeText(summary)}</p>`,
      `<p>${escapeText(`${kindText}（${stageText} · ${appliesToLabel(item, 'ja')}）`)}</p>`,
      `<h2 id="original-spec">${escapeText(copy.skill.jaFullSpecHeading)}</h2>`,
      `<p>${escapeText(copy.skill.jaFullSpecBody)}</p>`,
      `<p class="skill-lang-links"><a href="${escapeAttr(enHref)}">${escapeText(copy.skill.jaOpenEn)}</a> · <a href="${escapeAttr(zhHref)}">${escapeText(copy.skill.jaOpenZh)}</a></p>`,
    ].join('\n')
    return { html, toc: [], bodyLang: 'ja' }
  }

  if (item.kind === 'effect') {
    const summary = skillSummary(item, locale)
    const isEnPrompt = isEnglishText(item.body)
    const explain = locale === 'zh-CN' && isEnPrompt
      ? `<p class="prompt-explain">${escapeText(copy.skill.recipeExplainLead)}${escapeText(summary)}</p>\n<p class="prompt-explain">${escapeText(copy.skill.recipeSlotTip)}</p>`
      : `<p class="prompt-explain">${escapeText(summary)}</p>${locale === 'en' ? `\n<p class="prompt-explain">${escapeText(copy.skill.recipeSlotTip)}</p>` : ''}`
    const recipeId = 'recipe'
    const html = `<h2 id="${recipeId}">${escapeText(copy.skill.recipeHeading)}</h2>\n${explain}\n<div class="prompt-block recipe">${renderPromptText(item.body, `${recipeId}-text`)}${renderCopyButton(`${recipeId}-text`, locale)}</div>\n`
    return { html, toc: [], bodyLang: locale }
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
  const recipeHtml = `<h2 id="${recipeId}">${escapeText(heading)}</h2>\n<div class="prompt-block recipe">${renderPromptText(text, `${recipeId}-text`)}${renderCopyButton(`${recipeId}-text`, locale)}</div>\n`
  return {
    html: before.html + recipeHtml + after.html,
    toc: [...before.toc, { id: recipeId, text: heading }, ...after.toc],
    bodyLang,
  }
}

function skillCard(item, locale) {
  const title = skillTitle(item, locale)
  return renderNodeCard({
    nodeTitle: appliesToLabel(item, locale),
    title,
    body: skillSummary(item, locale),
    media: item.preview ? { src: item.preview[640], alt: title } : null,
    meta: item.license,
    href: libraryPaths.skill(item.name),
    locale,
  })
}

const STAGE_FOLD_LIMIT = 6

/** 渐进增强：1) 点击工序标签立刻筛选到对应工序；2) 每组默认露 6 张卡，点「看全部 N 个」展开；不开脚本时全部卡直接露出来。 */
const SKILL_STAGE_FILTER_JS = `(() => {
  const nav = document.querySelector('.group-anchors');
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
    `<a href="#main" data-stage-anchor="" class="is-active" aria-current="true">${escapeText(copy.skills.allStages)}<span>${total}</span></a>`,
    ...groups.map((group) => `<a href="#${escapeAttr(group.id)}" data-stage-anchor="${escapeAttr(group.id)}">${escapeText(localized(locale, group.label))}<span>${group.items.length}</span></a>`),
  ].join('')
  const hero = renderLibraryHero({
    titleLead: copy.skills.titleLead(total),
    titleEmphasis: copy.skills.titleEmphasis,
    lede: copy.skills.lede,
    actions: [
      { label: copy.downloadNomi, href: '#download-options', download: true, primary: true },
    ],
    crumbs,
    locale,
  })
  const stageBar = `<div class="skill-stage-bar"><div class="wrap"><nav class="group-anchors" aria-label="${escapeAttr(copy.skills.name)}">${stageAnchors}</nav></div></div>`
  const sections = groups.map((group) => {
    const foldable = group.items.length > STAGE_FOLD_LIMIT
    const moreBtn = foldable
      ? `\n    <div class="stage-more-wrap"><button class="button quiet stage-more" type="button" data-stage-more aria-expanded="true" hidden>${escapeText(copy.skills.showAllCount(group.items.length))}</button></div>`
      : ''
    return `<section class="block lib-section" id="${escapeAttr(group.id)}" data-stage-section aria-labelledby="${escapeAttr(group.id)}-title">
  <div class="wrap">
    <div class="section-head"><h2 id="${escapeAttr(group.id)}-title">${escapeText(localized(locale, group.label))}</h2><span class="stage-count">${group.items.length}</span></div>
    <p class="stage-intro">${escapeText(localized(locale, group.intro))}</p>
    <div class="card-grid"${foldable ? ' data-fold-grid' : ''}>${group.items.map((item) => skillCard(item, locale)).join('\n')}</div>${moreBtn}
  </div>
</section>`
  }).join('\n')
  const main = [
    hero,
    renderFilmShowcase({ filmKey: 'relay', locale, id: 'same-beat', eager: true }),
    stageBar,
    sections,
    renderFilmDisclosure(locale, { hasSyntheticVoice: true, includeEarthCredits: false }),
    renderDownloadBand(locale),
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
    extraScripts: [SKILL_STAGE_FILTER_JS],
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
  const { html, toc, bodyLang } = renderSkillBody(item, group, locale, refs)
  const refsSection = renderReferencesSection(item, refs, locale)
  const tocEntries = refs.length ? [...toc, { id: 'skill-refs', text: copy.skill.refsHeading }] : toc
  // 目录只在够长时出现：两三节的配方不需要目录。
  const tocHtml = tocEntries.length >= 3
    ? `<nav class="toc" aria-label="${escapeAttr(copy.skill.toc)}"><p>${escapeText(copy.skill.toc)}</p><ol>${tocEntries.map((entry) => `<li><a href="#${escapeAttr(entry.id)}">${escapeText(entry.text)}</a></li>`).join('')}</ol></nav>`
    : ''
  const preview = item.preview
    ? `<figure class="skill-preview${item.preview.provenance === 'illustration' ? ' compact-preview' : ''}"><img src="${escapeAttr(item.preview[item.preview.provenance === 'illustration' ? 640 : 1280])}" alt="${escapeAttr(title)}" width="${item.preview.provenance === 'illustration' ? 640 : 1280}" height="${item.preview.provenance === 'illustration' ? 360 : 720}" decoding="async" />${item.preview.provenance === 'upstream-output' ? `<figcaption class="attribution">${escapeText(copy.skill.previewProvenance)}</figcaption>` : ''}</figure>`
    : ''
  const related = group.items.filter((other) => other.name !== item.name).slice(0, 6)
  const main = `<section class="lib-hero skill-hero">
  <div class="wrap">
    ${renderBreadcrumbs(crumbs, locale)}
    <h1 class="display lib-title"><span>${escapeText(title)}</span></h1>
    <p class="lede">${escapeText(summary)}</p>
    <ul class="chips hero-chips"><li>${escapeText(copy.skill.group)}${colon(locale)}${escapeText(groupLabel)}</li><li>${escapeText(copy.skill.appliesTo)}${colon(locale)}${escapeText(appliesToLabel(item, locale))}</li><li>${escapeText(copy.license)}${colon(locale)}${escapeText(item.license)}</li></ul>
    <div class="hero-actions">
      <a class="button primary" data-download-nomi href="#download-options">${escapeText(copy.downloadNomi)}</a>
    </div>
  </div>
</section>
<section class="block skill-use">
  <div class="wrap">
    <div class="use-grid" aria-label="${escapeAttr(copy.skill.useTitle)}">
      <div class="use-box"><h2>${escapeText(copy.skill.useInNomi)}</h2><p>${escapeText(copy.skill.useInNomiBody)}</p></div>
      <div class="use-box"><h2>${escapeText(copy.skill.useElsewhere)}</h2><p>${escapeText(item.nomiTools.length ? copy.skill.useElsewhereNomiTools : copy.skill.useElsewhereBody)}</p></div>
    </div>${preview}
  </div>
</section>
<section class="block skill-body">
  <div class="wrap skill-layout${tocHtml ? '' : ' no-toc'}">
    ${tocHtml}
    <div class="skill-main">
      <article class="prose"${bodyLang !== content.htmlLang ? ` lang="${bodyLang}"` : ''}>${html}</article>
      ${renderAttribution({ source: item.source, license: item.license, licenseText: item.licenseText, repositoryPath: null, locale, shared: runtimeFacts, changes: localizedChanges(item, locale) })}
    </div>
  </div>
</section>
${refsSection}
${related.length ? `<section class="block lib-section" aria-labelledby="related-title">
  <div class="wrap">
    <div class="section-head"><h2 id="related-title">${escapeText(copy.skill.related)}</h2></div>
    <div class="card-grid">${related.map((other) => skillCard(other, locale)).join('\n')}</div>
  </div>
</section>` : ''}
${renderDownloadBand(locale)}`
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
