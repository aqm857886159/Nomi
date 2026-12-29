// 技能附属资料（skills/<skill>/references/ 与 assets/）：
// 1) 为每份资料生成一份中英日共用的独立小页（/skills/<skill>/files/<slug>，noindex，不进 sitemap）；
// 2) 在技能详情页底部渲染「里面的资料」双栏阅读器（1 份时直接摊开，多份时左侧目录 + 右侧正文，手机端目录收成下拉）；
// 3) 重写技能正文与资料互引里的相对路径与行内代码路径；指向不存在文件的去掉链接只留文字并登记清单。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { escapeAttr, escapeText } from '../shell.mjs'
import { copyFor } from './common.mjs'
import { renderMarkdown } from './markdown.mjs'
import { skillTitle } from './skill-i18n.mjs'
import { folderGroupLabel, TEMPLATE_TITLES } from './skill-reference-labels.mjs'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const SKILLS_ROOT = path.join(REPO_ROOT, 'skills')
const EXCLUDE_REF_RE = /(?:^|\/|-)LICENSE(?:\.[^/]+)?$|(?:^|\/)(?:ATTRIBUTION|NOTICE|THIRD_PARTY)(?:\.[^/]+)?$/i
const REF_EXT_RE = /\.(md|txt)$/i
const SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i
const KANA_RE = /[\p{Script=Hiragana}\p{Script=Katakana}]/u
const HAN_RE = /[\u4e00-\u9fff]/

const refListCache = new Map()

function stripFrontmatter(raw) {
  return String(raw).replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '')
}

function cleanHeadingText(raw) {
  return String(raw)
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/\s+#+\s*$/, '')
    .replace(/\{([^{}]+)\}/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

function humanizeSlug(relPath) {
  const base = path.posix.basename(relPath).replace(REF_EXT_RE, '')
  return base.replace(/[-_]+/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase()).trim()
}

function extractDocTitle(relPath, body) {
  const match = body.match(/^#{1,3}\s+(.+)$/m)
  if (match) {
    const cleaned = cleanHeadingText(match[1])
    if (cleaned) return cleaned
  }
  if (TEMPLATE_TITLES[relPath]) return TEMPLATE_TITLES[relPath]
  return humanizeSlug(relPath)
}

function detectDocLang(title, body) {
  const sample = `${title}\n${body.slice(0, 600)}`
  return HAN_RE.test(sample) ? 'zh-CN' : 'en'
}

function slugPathFromRel(relPath) {
  const withoutExt = relPath.replace(REF_EXT_RE, '')
  if (withoutExt.startsWith('references/')) return withoutExt.slice('references/'.length)
  return withoutExt
}

function walkRefFiles(dir, relBase) {
  if (!fs.existsSync(dir)) return []
  const found = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    const rel = `${relBase}/${entry.name}`
    if (entry.isDirectory()) found.push(...walkRefFiles(full, rel))
    else if (REF_EXT_RE.test(entry.name) && !EXCLUDE_REF_RE.test(rel)) found.push({ rel, full })
  }
  return found
}

function sortRefEntries(entries) {
  const dirRank = (dir) => {
    if (dir === 'references') return 0
    if (dir.startsWith('references/')) return 1
    return 2
  }
  const fileRank = (rel) => {
    const base = path.posix.basename(rel).toLowerCase()
    if (/^(readme|index|overview|upstream-overview|guide|skill|master)\b/.test(base)) return 0
    return 1
  }
  return [...entries].sort((a, b) => {
    const dirA = path.posix.dirname(a.rel)
    const dirB = path.posix.dirname(b.rel)
    const dr = dirRank(dirA) - dirRank(dirB)
    if (dr !== 0) return dr
    const dc = dirA.localeCompare(dirB)
    if (dc !== 0) return dc
    const fr = fileRank(a.rel) - fileRank(b.rel)
    if (fr !== 0) return fr
    return a.rel.localeCompare(b.rel)
  })
}

export function loadSkillReferences(skillName, skillsRoot = SKILLS_ROOT) {
  const cacheKey = `${skillsRoot}:${skillName}`
  if (refListCache.has(cacheKey)) return refListCache.get(cacheKey)
  const skillDir = path.join(skillsRoot, skillName)
  const rawEntries = sortRefEntries([
    ...walkRefFiles(path.join(skillDir, 'references'), 'references'),
    ...walkRefFiles(path.join(skillDir, 'assets'), 'assets'),
  ])
  const usedSlugs = new Set()
  const refs = rawEntries.map(({ rel, full }, idx) => {
    const raw = fs.readFileSync(full, 'utf8')
    const isTxt = rel.toLowerCase().endsWith('.txt')
    const stripped = stripFrontmatter(raw)
    const title = extractDocTitle(rel, stripped)
    const lang = detectDocLang(title, stripped)
    const markdown = isTxt ? `\`\`\`text\n${stripped.trim()}\n\`\`\`\n` : stripped
    let slugPath = slugPathFromRel(rel)
    if (usedSlugs.has(slugPath)) slugPath = `${slugPath}-${isTxt ? 'txt' : idx + 1}`
    usedSlugs.add(slugPath)
    return {
      index: idx + 1,
      refId: `资料-${idx + 1}`,
      relPath: rel,
      dir: path.posix.dirname(rel),
      slugPath,
      subpageUrl: `/skills/${skillName}/files/${slugPath}`,
      outputPath: `marketing/skills/${skillName}/files/${slugPath}.html`,
      title,
      lang,
      markdown,
    }
  })
  refListCache.set(cacheKey, refs)
  return refs
}

function globToRegExp(pattern) {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*')
  return new RegExp(`^${escaped}$`)
}

export function resolveSkillReference(refs, currentRelPath, rawTarget) {
  const target = String(rawTarget ?? '').trim()
  if (!target || target.startsWith('#') || target.startsWith('//') || target.startsWith('/')) return { passthrough: true }
  if (SCHEME_RE.test(target)) {
    if (/^https?:\/\//i.test(target)) {
      try {
        new URL(target)
      } catch {
        return { missing: true, target }
      }
    }
    return { passthrough: true }
  }

  const [beforeHash, hash = ''] = target.split('#', 2)
  const pathPart = beforeHash.split('?', 1)[0].trim()
  if (!pathPart) return { passthrough: true }

  const currentDir = currentRelPath && currentRelPath !== 'SKILL.md' ? path.posix.dirname(currentRelPath) : '.'
  const candidates = []
  const pushCandidate = (value) => {
    const cleaned = path.posix.normalize(value).replace(/^\.\//, '')
    if (cleaned && !candidates.includes(cleaned)) candidates.push(cleaned)
  }
  pushCandidate(path.posix.join(currentDir, pathPart))
  pushCandidate(pathPart)

  if (candidates.some((item) => item === 'SKILL.md' || item === '../SKILL.md' || item === '.')) {
    return { skillHome: true, hash }
  }

  const byRel = new Map(refs.map((ref) => [ref.relPath, ref]))
  for (const cand of candidates) {
    const exact = byRel.get(cand) ?? byRel.get(`${cand}.md`) ?? byRel.get(`${cand}/README.md`) ?? byRel.get(`${cand}/SKILL.md`)
    if (exact) return { ref: exact, hash }
  }

  // 通配符（如 references/zh/*.md、references/mondo-poster-*.md）指向匹配到的第一份资料。
  if (pathPart.includes('*')) {
    for (const cand of candidates) {
      const re = globToRegExp(cand)
      const hit = refs.find((ref) => re.test(ref.relPath))
      if (hit) return { ref: hit, hash }
    }
  }

  // 目录路径（如 references/docs/why/、references/examples/）指向该目录下的第一份资料。
  for (const cand of candidates) {
    const dirPrefix = cand.replace(/\/+$/, '')
    const hit = refs.find((ref) => ref.relPath.startsWith(`${dirPrefix}/`))
    if (hit) return { ref: hit, hash }
  }

  // 上游目录重排后的相对路径（如 ../dramake/references/en/qa-and-repair.md）：同技能内文件名唯一时按文件名承接。
  const base = path.posix.basename(pathPart)
  if (REF_EXT_RE.test(base)) {
    const matches = refs.filter((ref) => path.posix.basename(ref.relPath) === base)
    if (matches.length === 1) return { ref: matches[0], hash }
  }

  return { missing: true, target }
}

const EXPLICIT_REF_CODE_RE = /^(?:references|assets)\/[^\s<>`]+$/
const BARE_DOC_CODE_RE = /^[a-z0-9_./-]+\.(?:md|txt)$/i

export function renderSkillMarkdown({
  skillName,
  markdown,
  refs,
  currentRelPath = 'SKILL.md',
  idPrefix = '',
  inSubpage = false,
  missingCollector = null,
}) {
  const recordMissing = (target) => {
    if (!missingCollector) return
    missingCollector.push({ skillName, sourceFile: currentRelPath, target })
  }
  const resolveLink = ({ href: rawHref, inner: labelHtml }) => {
    const resolved = resolveSkillReference(refs, currentRelPath, rawHref)
    if (resolved.passthrough) return undefined
    if (resolved.ref) {
      return `<a class="ref-link" href="${escapeAttr(resolved.ref.subpageUrl)}" data-ref-id="${escapeAttr(resolved.ref.refId)}">${labelHtml}</a>`
    }
    if (resolved.skillHome) {
      return `<a href="${escapeAttr(inSubpage ? `/skills/${skillName}` : '#main')}">${labelHtml}</a>`
    }
    recordMissing(rawHref)
    return labelHtml
  }
  const resolveCode = (rawCode) => {
    const trimmed = String(rawCode).trim()
    if (!trimmed || /\s/.test(trimmed) || SCHEME_RE.test(trimmed) || trimmed.startsWith('/')) return undefined
    const isExplicitRef = EXPLICIT_REF_CODE_RE.test(trimmed)
    const isBareDoc = !isExplicitRef && BARE_DOC_CODE_RE.test(trimmed)
    if (!isExplicitRef && !isBareDoc) return undefined
    const resolved = resolveSkillReference(refs, currentRelPath, trimmed)
    if (resolved.ref) {
      return `<a class="ref-link ref-code-link" href="${escapeAttr(resolved.ref.subpageUrl)}" data-ref-id="${escapeAttr(resolved.ref.refId)}"><code>${escapeText(rawCode)}</code></a>`
    }
    if (isExplicitRef && REF_EXT_RE.test(trimmed) && !trimmed.includes('*') && !EXCLUDE_REF_RE.test(trimmed)) {
      recordMissing(trimmed)
    }
    return undefined
  }
  return renderMarkdown(markdown, { idPrefix, resolveLink, resolveCode })
}

function groupReferences(refs, locale) {
  const groups = []
  const byDir = new Map()
  for (const ref of refs) {
    let group = byDir.get(ref.dir)
    if (!group) {
      group = { dir: ref.dir, label: folderGroupLabel(ref.dir, locale), items: [] }
      byDir.set(ref.dir, group)
      groups.push(group)
    }
    group.items.push(ref)
  }
  return groups
}

function sanitizeJaTitle(raw) {
  return raw
    .replaceAll('常见问题', 'FAQ')
    .replaceAll('快速上手', 'クイックスタート')
    .replaceAll('开始使用', 'はじめ方')
    .replaceAll('使用教程', '使い方ガイド')
    .replaceAll('查看全部', 'すべて表示')
}

function tocTitleForLocale(ref, locale) {
  if (locale !== 'ja') return ref.title
  const sanitized = sanitizeJaTitle(ref.title)
  return KANA_RE.test(sanitized) ? sanitized : `${sanitized}（原文ガイド）`
}

function selectOptionLabel(ref, locale) {
  const base = locale === 'ja' ? sanitizeJaTitle(ref.title) : ref.title
  const clipped = base.length > 36 ? `${base.slice(0, 35)}…` : base
  if (locale === 'ja' && !KANA_RE.test(clipped)) return `${clipped}（原文ガイド）`
  return clipped
}

/**
 * 技能详情页正文下方的「里面的资料」区域：
 * - 0 份：不渲染；
 * - 1 份：不要目录，直接摊开正文；
 * - ≥2 份：左侧分组目录（手机端收成下拉）+ 右侧正文，默认打开第一份。
 */
export function renderReferencesSection(item, refs, locale, missingCollector = null) {
  if (!refs.length) return ''
  const copy = copyFor(locale)
  const isZh = locale === 'zh-CN'
  const isJa = locale === 'ja'

  if (refs.length === 1) {
    const [only] = refs
    const rendered = isJa
      ? `<p><a class="ref-link" href="${escapeAttr(only.subpageUrl)}" data-ref-id="${escapeAttr(only.refId)}">${escapeText(copy.skill.refsOpenDoc)}</a></p>`
      : renderSkillMarkdown({
        skillName: item.name,
        markdown: only.markdown,
        refs,
        currentRelPath: only.relPath,
        idPrefix: 'ref-1-',
        missingCollector,
      }).html
    const langBanner = isZh && only.lang === 'en'
      ? `<p class="ref-lang-tag">${escapeText(copy.skill.refsEnglishOriginal)}</p>`
      : ''
    const displayTitle = tocTitleForLocale(only, locale)
    return `<section class="block skill-refs skill-refs-single" id="skill-refs" aria-labelledby="skill-refs-title" data-ref-single data-ref-locale="${escapeAttr(locale)}">
  <div class="wrap">
    <div class="measure">
      <div class="section-head"><h2 id="skill-refs-title">${escapeText(copy.skill.refsHeading)}</h2></div>
      <h3 class="ref-pane-title" id="${escapeAttr(only.refId)}">${escapeText(displayTitle)}</h3>
      ${langBanner}
      <div class="prose ref-pane-body" data-ref-body${isJa ? ` data-ref-autoload-url="${escapeAttr(only.subpageUrl)}"` : ''}${!isJa && only.lang !== locale ? ` lang="${escapeAttr(only.lang)}"` : ''}>${rendered}</div>
    </div>
  </div>
</section>`
  }

  const groups = groupReferences(refs, locale)
  const showGroups = groups.length > 1
  const first = refs[0]
  const firstTitle = tocTitleForLocale(first, locale)
  const firstBody = isJa
    ? `<p><a class="ref-link" href="${escapeAttr(first.subpageUrl)}" data-ref-id="${escapeAttr(first.refId)}">${escapeText(copy.skill.refsOpenDoc)}</a></p>`
    : renderSkillMarkdown({
      skillName: item.name,
      markdown: first.markdown,
      refs,
      currentRelPath: first.relPath,
      idPrefix: 'ref-1-',
      missingCollector,
    }).html

  const selectOptions = showGroups
    ? groups.map((group) => `<optgroup label="${escapeAttr(group.label)}">${group.items.map((ref) => `<option value="${escapeAttr(ref.refId)}" data-url="${escapeAttr(ref.subpageUrl)}" data-lang="${escapeAttr(ref.lang)}">${escapeText(selectOptionLabel(ref, locale))}</option>`).join('')}</optgroup>`).join('')
    : refs.map((ref) => `<option value="${escapeAttr(ref.refId)}" data-url="${escapeAttr(ref.subpageUrl)}" data-lang="${escapeAttr(ref.lang)}">${escapeText(selectOptionLabel(ref, locale))}</option>`).join('')

  const renderTocItems = (items) => `<ul>${items.map((ref) => {
    const active = ref.index === 1
    return `<li id="${escapeAttr(ref.refId)}"><a href="${escapeAttr(ref.subpageUrl)}" class="ref-toc-link${active ? ' is-active' : ''}" data-ref-id="${escapeAttr(ref.refId)}" data-ref-lang="${escapeAttr(ref.lang)}" data-ref-title="${escapeAttr(tocTitleForLocale(ref, locale))}"${active ? ' aria-current="true"' : ''}>${escapeText(tocTitleForLocale(ref, locale))}</a></li>`
  }).join('')}</ul>`

  const tocBody = showGroups
    ? groups.map((group) => `<div class="ref-group"><p class="ref-group-title">${escapeText(group.label)}</p>${renderTocItems(group.items)}</div>`).join('')
    : renderTocItems(refs)

  const langBanner = isZh
    ? `<p class="ref-lang-tag" data-ref-lang-tag${first.lang === 'en' ? '' : ' hidden'}>${escapeText(copy.skill.refsEnglishOriginal)}</p>`
    : ''

  return `<section class="block skill-refs" id="skill-refs" aria-labelledby="skill-refs-title" data-ref-reader data-ref-locale="${escapeAttr(locale)}">
  <div class="wrap">
    <div class="section-head"><h2 id="skill-refs-title">${escapeText(copy.skill.refsHeading)}</h2><span class="stage-count">${refs.length}</span></div>
    <div class="ref-mobile-bar">
      <label class="visually-hidden" for="ref-select">${escapeText(copy.skill.refsSelectLabel)}</label>
      <select id="ref-select" class="ref-select" data-ref-select>${selectOptions}</select>
    </div>
    <div class="ref-reader cols">
      <nav class="ref-toc" aria-label="${escapeAttr(copy.skill.refsHeading)}">${tocBody}</nav>
      <div class="ref-pane" data-ref-pane>
        <div class="ref-pane-head">
          <h3 class="ref-pane-title" data-ref-heading>${escapeText(firstTitle)}</h3>
        </div>
        ${langBanner}
        <div class="prose ref-pane-body" data-ref-body data-ref-current="${escapeAttr(first.refId)}"${isJa ? ` data-ref-autoload-url="${escapeAttr(first.subpageUrl)}"` : ''}${!isJa && first.lang !== locale ? ` lang="${escapeAttr(first.lang)}"` : ''}>${firstBody}</div>
      </div>
    </div>
  </div>
</section>`
}

const SUBPAGE_CSS = `:root{color-scheme:dark;--ground:#0b0b0c;--paper:#131316;--ink:#ece8df;--ink-2:#c8c3b8;--ink-3:#9a958b;--line:rgba(236,232,223,.12);--line-soft:rgba(236,232,223,.07);--accent:#7db4ff;--radius:14px;--font-ui:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif;--font-mono:ui-monospace,"SFMono-Regular",Menlo,Consolas,monospace}
*{box-sizing:border-box}
body{margin:0;background:var(--ground);color:var(--ink);font:17px/1.8 var(--font-ui);-webkit-font-smoothing:antialiased;text-wrap:pretty}
a{color:var(--accent);text-underline-offset:3px}
.ref-topbar{position:sticky;top:0;z-index:10;background:rgba(11,11,12,.94);backdrop-filter:blur(8px);border-bottom:1px solid var(--line)}
.ref-topbar-inner{max-width:760px;margin:0 auto;padding:12px 20px;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;font-size:15px}
.ref-topbar a{text-decoration:none;font-weight:500}
.ref-topbar a:hover{text-decoration:underline}
.ref-subpage-wrap{max-width:760px;margin:0 auto;padding:36px 20px 72px}
.ref-subpage-head{margin-bottom:24px;padding-bottom:16px;border-bottom:1px solid var(--line)}
.ref-subpage-head h1{margin:0;font-size:clamp(26px,3.6vw,36px);line-height:1.25;color:var(--ink)}
.prose{font-size:17px;line-height:1.8;color:var(--ink-2);min-width:0;overflow-wrap:anywhere}
.prose h1,.prose h2{margin:36px 0 12px;font-size:24px;line-height:1.3;color:var(--ink)}
.prose h2:first-child,.prose h1:first-child{margin-top:0}
.prose h3{margin:26px 0 8px;font-size:19px;color:var(--ink)}
.prose h4{margin:20px 0 6px;font-size:17px;color:var(--ink)}
.prose p,.prose ul,.prose ol{margin:12px 0 0}
.prose ul,.prose ol{padding-left:1.35em}
.prose li+li{margin-top:6px}
.prose strong{color:var(--ink)}
.prose code{font-family:var(--font-mono);font-size:.88em;background:var(--line-soft);padding:1px 5px;border-radius:5px;overflow-wrap:anywhere}
.prose pre{margin:16px 0 0;background:var(--paper);border:1px solid var(--line);border-radius:var(--radius);padding:14px 16px;overflow-x:auto;font-size:14px;line-height:1.7;white-space:pre-wrap;overflow-wrap:anywhere}
.prose pre code{background:none;padding:0;font-size:inherit}
.prose table{display:block;width:100%;overflow-x:auto;border-collapse:collapse;margin-top:16px;font-size:15px}
.prose th,.prose td{border-bottom:1px solid var(--line);padding:8px 10px;text-align:left;vertical-align:top}
.prose th{color:var(--ink);font-weight:700}
.prose blockquote{margin:16px 0 0;padding:2px 0 2px 16px;border-left:3px solid var(--accent);color:var(--ink-3)}
.prose hr{border:0;border-top:1px solid var(--line);margin:28px 0}`

/** 为单份附属资料生成中英日共用的轻量小页：noindex、不进站点地图、顶上有返回技能页的路。 */
export function renderReferenceSubpage(item, ref, refs, runtimeFacts, missingCollector = null) {
  const parentTitle = skillTitle(item, 'zh-CN')
  const { html } = renderSkillMarkdown({
    skillName: item.name,
    markdown: ref.markdown,
    refs,
    currentRelPath: ref.relPath,
    inSubpage: true,
    missingCollector,
  })
  const parentPath = `/skills/${item.name}`
  const readerHash = refs.length > 1 ? `${parentPath}#${ref.refId}` : `${parentPath}#skill-refs`
  const canonical = `${runtimeFacts.siteUrl}${ref.subpageUrl}`
  return `<!doctype html>
<html lang="${escapeAttr(ref.lang)}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex,follow" />
<title>${escapeText(ref.title)} · ${escapeText(parentTitle)}｜Nomi</title>
<link rel="canonical" href="${escapeAttr(canonical)}" />
<style>${SUBPAGE_CSS}</style>
</head>
<body>
<header class="ref-topbar">
  <div class="ref-topbar-inner">
    <a href="${escapeAttr(parentPath)}">← 返回「${escapeText(parentTitle)}」</a>
    <a href="${escapeAttr(readerHash)}">在技能页中阅读</a>
  </div>
</header>
<main id="main" class="ref-subpage-wrap">
  <header class="ref-subpage-head">
    <h1>${escapeText(ref.title)}</h1>
  </header>
  <article class="prose ref-doc-body" data-ref-id="${escapeAttr(ref.refId)}" data-ref-lang="${escapeAttr(ref.lang)}" data-ref-title="${escapeAttr(ref.title)}">${html}</article>
</main>
</body>
</html>
`
}

/** 生成全站全部技能附属资料小页（中英日共用，每份资料只产出一次）。 */
export function skillReferenceOutputs(siteData, runtimeFacts, missingCollector = null) {
  const outputs = []
  for (const item of siteData.library) {
    const refs = loadSkillReferences(item.name)
    for (const ref of refs) {
      outputs.push({
        relativePath: ref.outputPath,
        route: ref.subpageUrl,
        contents: renderReferenceSubpage(item, ref, refs, runtimeFacts, missingCollector),
      })
    }
  }
  return outputs
}

/**
 * 渐进增强：点击目录、下拉、正文或资料内的互引链接，直接把对应小页正文拉进右侧面板，
 * 地址栏同步为 #资料-<编号>（刷新、转发直达同一份）；无脚本时普通跳转打开独立小页。
 */
export const SKILL_REF_READER_JS = `(() => {
  const fetchSubpage = async (url) => {
    let res = await fetch(url);
    if (!res.ok && !url.endsWith('.html')) res = await fetch(url + '.html');
    return res.ok ? res.text() : '';
  };

  const single = document.querySelector('[data-ref-single]');
  if (single) {
    const body = single.querySelector('[data-ref-autoload-url]');
    if (body) {
      fetchSubpage(body.dataset.refAutoloadUrl).then((text) => {
        if (!text) return;
        const doc = new DOMParser().parseFromString(text, 'text/html');
        const article = doc.querySelector('.ref-doc-body');
        if (!article) return;
        body.innerHTML = article.innerHTML;
        const lang = article.dataset.refLang;
        if (lang) body.setAttribute('lang', lang);
      }).catch(() => {});
    }
    document.addEventListener('click', (event) => {
      const link = event.target.closest('a[data-ref-id]');
      if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      history.replaceState(null, '', '#' + link.dataset.refId);
      single.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    return;
  }

  const root = document.querySelector('[data-ref-reader]');
  if (!root) return;
  const links = [...root.querySelectorAll('.ref-toc a[data-ref-id]')];
  const byId = new Map(links.map((a) => [a.dataset.refId, a]));
  const select = root.querySelector('[data-ref-select]');
  const titleEl = root.querySelector('[data-ref-heading]');
  const langTag = root.querySelector('[data-ref-lang-tag]');
  const bodyEl = root.querySelector('[data-ref-body]');
  const locale = root.dataset.refLocale || 'zh-CN';
  const cache = new Map();

  if (bodyEl && bodyEl.dataset.refCurrent && !bodyEl.dataset.refAutoloadUrl) {
    const initialLink = byId.get(bodyEl.dataset.refCurrent);
    if (initialLink) {
      cache.set(bodyEl.dataset.refCurrent, {
        html: bodyEl.innerHTML,
        lang: initialLink.dataset.refLang || 'en',
      });
    }
  }

  let seq = 0;
  const openRef = async (refId, { push = false, scroll = false, interactive = false } = {}) => {
    const link = byId.get(refId);
    if (!link) return;
    const mySeq = ++seq;
    for (const a of links) {
      const active = a === link;
      a.classList.toggle('is-active', active);
      if (active) a.setAttribute('aria-current', 'true');
      else a.removeAttribute('aria-current');
    }
    if (select && select.value !== refId) select.value = refId;
    if (titleEl) titleEl.textContent = link.dataset.refTitle || link.textContent.trim();
    const nextHash = '#' + refId;
    if (push && decodeHash() !== refId) history.pushState(null, '', nextHash);
    else if (!push && decodeHash() === refId) history.replaceState(null, '', nextHash);
    const url = link.getAttribute('href');
    let entry = cache.get(refId);
    if (!entry) {
      bodyEl.setAttribute('aria-busy', 'true');
      try {
        const text = await fetchSubpage(url);
        if (!text) { if (interactive) location.href = url; return; }
        const doc = new DOMParser().parseFromString(text, 'text/html');
        const article = doc.querySelector('.ref-doc-body');
        if (!article) { if (interactive) location.href = url; return; }
        entry = { html: article.innerHTML, lang: article.dataset.refLang || link.dataset.refLang || 'en' };
        cache.set(refId, entry);
      } catch {
        if (interactive) location.href = url;
        return;
      } finally {
        bodyEl.removeAttribute('aria-busy');
      }
    }
    if (mySeq !== seq) return;
    bodyEl.innerHTML = entry.html;
    bodyEl.dataset.refCurrent = refId;
    if (entry.lang && entry.lang !== locale) bodyEl.setAttribute('lang', entry.lang);
    else bodyEl.removeAttribute('lang');
    if (langTag) langTag.hidden = entry.lang !== 'en';
    if (scroll) {
      const target = root.querySelector('[data-ref-pane]') || root;
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const decodeHash = () => {
    if (!location.hash) return '';
    try { return decodeURIComponent(location.hash.slice(1)); } catch { return location.hash.slice(1); }
  };

  document.addEventListener('click', (event) => {
    const link = event.target.closest('a[data-ref-id]');
    if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const refId = link.dataset.refId;
    if (!byId.has(refId)) return;
    event.preventDefault();
    const fromToc = Boolean(link.closest('.ref-toc'));
    openRef(refId, { push: true, scroll: !fromToc, interactive: true });
  });

  if (select) {
    select.addEventListener('change', () => {
      openRef(select.value, { push: true, scroll: false, interactive: true });
    });
  }

  window.addEventListener('hashchange', () => {
    const id = decodeHash();
    if (byId.has(id)) openRef(id, { push: false, scroll: false, interactive: false });
  });

  const initialHash = decodeHash();
  if (byId.has(initialHash)) {
    openRef(initialHash, { push: false, scroll: true, interactive: false });
  } else if (bodyEl && bodyEl.dataset.refAutoloadUrl && links[0]) {
    openRef(links[0].dataset.refId, { push: false, scroll: false, interactive: false });
  }
})();`
