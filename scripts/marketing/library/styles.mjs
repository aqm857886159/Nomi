// 各类页面多出来的几种零件（共用的都在 ../styles.mjs 的 baseCss）。一样只写名字、不写数。
import { baseCss } from '../styles.mjs'

/** 长正文：技能正文、资料小页、模型的详细介绍。 */
export const proseCss = `
.prose { min-width: 0; color: var(--fg-secondary); }
.prose > :first-child { margin-top: 0; }
.prose h2 { margin: var(--space-5) 0 var(--space-3); padding-top: var(--space-4); border-top: 1px solid var(--border-subtle); }
.prose > h2:first-child { padding-top: 0; border-top: 0; }
.prose h3 { margin: var(--space-4) 0 var(--space-2); }
.prose h4 { margin: var(--space-4) 0 var(--space-1); }
.prose p, .prose ul, .prose ol { margin-top: var(--space-3); }
.prose h2 + p, .prose h3 + p, .prose h4 + p, .prose h2 + ul, .prose h3 + ul, .prose h2 + ol, .prose h3 + ol { margin-top: 0; }
.prose ul, .prose ol { padding-left: var(--space-4); }
.prose li + li { margin-top: var(--space-2); }
.prose strong { color: var(--fg-primary); font-weight: 600; }
.prose a { color: var(--accent); }
.prose code { padding: 1px var(--space-1); border: 1px solid var(--border-subtle); border-radius: var(--radius-control); background: var(--bg-surface); color: var(--fg-primary); overflow-wrap: anywhere; }
.prose :is(h2, h3, h4) code { padding: 0; border: 0; background: none; font-size: inherit; line-height: inherit; }
.prose pre { margin-top: var(--space-4); padding: var(--space-4); border: 1px solid var(--border-subtle); border-radius: var(--radius-card); background: var(--bg-surface); line-height: var(--leading-body); overflow-x: auto; white-space: pre-wrap; overflow-wrap: anywhere; }
.prose pre code { padding: 0; border: 0; background: none; color: inherit; line-height: inherit; }
.prose .table-wrap { margin-top: var(--space-4); }
/* 四列以上的表：给字多的列封顶，不把第一列挤到折不折行全看字体。手机上不套。 */
.prose td:first-child { min-width: var(--space-7); color: var(--fg-primary); }
@media (min-width: 761px) { .prose td:first-child:nth-last-child(n+4) ~ td { max-width: calc(var(--space-7) * 5); } }
@media (max-width: 760px) {
  .prose .table-wrap :is(th, td) { min-width: calc(var(--space-7) * 2); }
  .prose ul, .prose ol { padding-left: var(--space-3); }
}
.prose blockquote { margin-top: var(--space-4); padding: var(--space-3) var(--space-4); border: 1px solid var(--border-subtle); border-left: 3px solid var(--accent); border-radius: var(--radius-card); background: var(--bg-surface); }
.prose blockquote > :first-child { margin-top: 0; }
.prose hr { margin: var(--space-5) 0; border: 0; border-top: 1px solid var(--border-subtle); }
.prose hr:has(+ h2) { display: none; }
`

const libraryOnlyCss = `
.page-hero .jump { margin-top: var(--space-4); }
.launch-hero > .wrap > .spec-rows { margin-top: var(--space-4); }
.launch-hero h1 > span { display: inline-block; }
.launch-video { display: block; max-width: 100%; max-height: 70svh; margin-inline: auto; border-radius: var(--radius-card); }
.launch-clip { margin: 0; }
.launch-clip figcaption { margin-top: var(--space-2); text-align: center; font-size: var(--text-caption); line-height: var(--leading-caption); color: var(--fg-secondary); }
.launch-links { display: flex; flex-wrap: wrap; gap: var(--space-3); }
.launch-table tbody th { word-break: keep-all; }
.maker-line { margin-top: var(--space-3); font-size: var(--text-caption); line-height: var(--leading-caption); color: var(--fg-secondary); }
.page-hero .pair { align-items: center; }
.page-hero .pair > .shot { display: block; }
@media (max-width: 760px) { .page-hero .shot img { max-height: 50svh; object-fit: cover; object-position: top; } }
.stills { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--space-2); }
.stills img { width: 100%; aspect-ratio: 3 / 4; object-fit: cover; border-radius: var(--radius-card); }
.stills.wide img { aspect-ratio: 16 / 9; border-radius: var(--radius-control); }
.prose .stills { margin-bottom: var(--space-5); }
.card-grid + .card-grid { margin-top: var(--space-4); }

/* 提示词块：原文 + 右下角复制 */
.prompt-block { position: relative; margin-top: auto; }
.prose .prompt-block { margin-top: var(--space-3); }
.prompt-text { padding: var(--space-3) var(--space-3) var(--space-6); border: 1px solid var(--border-subtle); border-radius: var(--radius-control); background: var(--bg-canvas); color: var(--fg-secondary); white-space: pre-wrap; overflow-wrap: anywhere; }
.media-card .prompt-text, .card .prompt-text { max-height: calc(var(--space-7) * 3); overflow: auto; }
.prose pre.prompt-text { margin: 0; padding-bottom: var(--space-6); }
.slot { word-break: keep-all; padding-inline: var(--space-1); border-radius: var(--radius-control); background: var(--accent-tint); color: var(--accent); }
.prompt-block .copy-button { position: absolute; right: var(--space-2); bottom: var(--space-2); }
.alt-name { font-size: var(--text-caption); font-weight: 400; color: var(--fg-secondary); }

/* 出处与许可证：只在说这件事的地方出现，不进卡片、不进页头 */
.attribution { font-size: var(--text-caption); line-height: var(--leading-caption); color: var(--fg-secondary); }
.attribution dl { display: grid; gap: var(--space-2); }
.attribution dl div { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-3); }
.attribution dt { color: var(--fg-secondary); }
.attribution dt::after { content: ":"; }
.attribution dd { overflow-wrap: anywhere; }
.attribution a { color: var(--accent); }
.skill-main > .attribution { margin-top: var(--space-5); padding-top: var(--space-4); border-top: 1px solid var(--border-subtle); }
.attribution > summary { color: var(--fg-secondary); }
.attribution > ul { margin-top: var(--space-2); }
.license-text { margin-top: var(--space-2); }
.license-text pre { margin-top: var(--space-2); max-height: calc(var(--space-7) * 3); overflow: auto; padding: var(--space-3); border: 1px solid var(--border-subtle); border-radius: var(--radius-control); background: var(--bg-surface); white-space: pre-wrap; }

/* 对比表：宽屏是表，窄屏一项一块、每行「列名：内容」，不横滑 */
.compare-tier { display: block; margin-top: var(--space-1); font-weight: 400; color: var(--fg-secondary); }
.cmp-table tbody th a { color: var(--accent); }
.compare-matrix thead th { min-width: var(--space-7); word-break: keep-all; }
.compare-matrix thead th:first-child { min-width: calc(var(--space-7) * 1.5); }
@media (max-width: 760px) {
  .cmp-wrap { overflow: visible; }
  .cmp-table, .cmp-table tbody, .cmp-table tr, .cmp-table th, .cmp-table td { display: block; width: auto; min-width: 0; }
  .cmp-table thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  .cmp-table tr { padding: var(--space-3); border-bottom: 1px solid var(--border-subtle); }
  .cmp-table tbody tr:last-child { border-bottom: 0; }
  .cmp-table tbody th, .cmp-table tbody td { padding: 0; border: 0; overflow-wrap: anywhere; }
  .cmp-table th { margin-bottom: var(--space-2); }
  .cmp-table td + td { margin-top: var(--space-2); }
  .cmp-table td::before { content: attr(data-label); font-weight: 600; color: var(--fg-primary); }
  .cmp-table td > strong { display: inline; }
}
`

/** 技能页的附属资料：左栏分组目录（手机收成下拉），右栏正文。 */
const skillRefsCss = `
.card-grid .is-extra { min-width: 0; }
[data-folded="true"] .is-extra { display: none; }
.ref-mobile-bar { display: none; }
.ref-select { width: 100%; padding: var(--space-2) var(--space-3); border: 1px solid var(--border-subtle); border-radius: var(--radius-control); background: var(--bg-surface); text-overflow: ellipsis; }
.ref-group + .ref-group { margin-top: var(--space-4); }
.ref-group-title { margin-bottom: var(--space-2); font-weight: 600; }
.ref-toc li { scroll-margin-top: calc(var(--header-height) + var(--space-4)); }
.ref-pane { min-width: 0; scroll-margin-top: calc(var(--header-height) + var(--space-4)); }
.ref-pane-title { padding-bottom: var(--space-3); border-bottom: 1px solid var(--border-subtle); }
.ref-lang-tag { margin-top: var(--space-3); font-size: var(--text-caption); line-height: var(--leading-caption); color: var(--fg-secondary); }
.ref-pane-body { margin-top: var(--space-4); overflow-wrap: break-word; }
.ref-pane-body[aria-busy="true"] { opacity: 0.55; transition: opacity .15s ease; }
@media (max-width: 960px) {
  .ref-mobile-bar { display: block; }
  .ref-toc { display: none; }
}
`

/** 模型页：作品墙、点开的大画面、分数图、手机底栏。 */
const modelPageCss = `
.anchor-alias { display: block; height: 0; }
.mp-stats { margin-top: var(--space-4); display: flex; flex-wrap: wrap; gap: var(--space-3) var(--space-5); }
.mp-stat { display: grid; }
.mp-stat-val { font-size: var(--text-h2); font-weight: 600; line-height: var(--leading-heading); letter-spacing: -0.02em; font-variant-numeric: tabular-nums; }
.mp-stat-lbl { font-size: var(--text-caption); line-height: var(--leading-caption); color: var(--fg-secondary); }
.mp-works .note { margin-top: var(--space-3); }
.page-hero .mp-works.is-wall { margin-top: var(--space-5); }
/* 作品墙：6 格一行，每行几条由条数算（clips.mjs wallRowCounts），不留空格 */
.mp-wall { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: var(--space-3); }
.mp-clip { position: relative; display: block; width: 100%; min-width: 0; padding: 0; border: 1px solid var(--border-subtle); border-radius: var(--radius-card); overflow: hidden; background: var(--bg-surface); cursor: pointer; aspect-ratio: 16 / 9; }
.mp-clip.is-span-3 { grid-column: span 3; }
.mp-clip.is-span-2 { grid-column: span 2; }
.mp-clip:hover { border-color: var(--accent); }
.mp-clip video { width: 100%; height: 100%; object-fit: cover; pointer-events: none; }
.mp-clip-chip { position: absolute; left: var(--space-2); bottom: var(--space-2); max-width: calc(100% - var(--space-3)); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--text-caption); line-height: var(--leading-caption); background: color-mix(in srgb, var(--bg-canvas) 80%, transparent); border-radius: var(--radius-control); padding: var(--space-1) var(--space-2); }
/* 点开：页面内原生 dialog；片子宽不超过源宽 1.25 倍（--mp-clip-w 由脚本按源宽算） */
body.mp-lock { overflow: hidden; }
.mp-clip-dialog { position: fixed; margin: auto; width: min(calc(var(--mp-clip-w, var(--track-wide)) + var(--rail-toc)), calc(100vw - var(--space-6))); max-width: none; max-height: calc(100vh - var(--space-6)); overflow: hidden; }
.mp-clip-dialog[open] { display: grid; grid-template-columns: minmax(0, 1fr) var(--rail-toc); }
.mp-clip-stage { display: flex; align-items: center; justify-content: center; min-width: 0; background: var(--bg-surface); }
.mp-clip-stage video { width: 100%; aspect-ratio: var(--mp-clip-ratio, 16 / 9); object-fit: contain; }
.mp-clip-info { position: relative; display: flex; flex-direction: column; gap: var(--space-3); min-width: 0; padding: var(--space-6) var(--space-4) var(--space-4); border-left: 1px solid var(--border-subtle); font-size: var(--text-caption); line-height: var(--leading-caption); color: var(--fg-secondary); }
.mp-clip-close { position: absolute; right: var(--space-3); top: var(--space-3); }
.mp-clip-btn { display: inline-flex; padding: var(--space-2); border: 1px solid var(--border-subtle); border-radius: var(--radius-control); background: var(--bg-surface); cursor: pointer; }
.mp-clip-btn:hover { border-color: var(--accent); }
.mp-clip-author { font-size: var(--text-lead); font-weight: 600; line-height: var(--leading-heading); color: var(--fg-primary); overflow-wrap: anywhere; }
.mp-clip-nav { margin-top: auto; display: flex; align-items: center; gap: var(--space-2); }
.mp-clip-count { margin-left: var(--space-2); font-variant-numeric: tabular-nums; }
/* 分数和价钱：双尺寸 SVG，图里的字和页面同一档 */
.mp-chart-card { gap: var(--space-3); }
.mp-chart-title { display: block; font-size: var(--text-lead); font-weight: 600; line-height: var(--leading-heading); }
.mp-chart-sub { display: block; margin-top: var(--space-1); font-size: var(--text-caption); line-height: var(--leading-caption); color: var(--fg-secondary); }
.mp-svg { width: 100%; height: auto; display: block; }
.mp-svg text { font-size: var(--text-caption); fill: var(--fg-secondary); }
.mp-svg line { stroke: var(--fg-muted); stroke-width: 2; stroke-linecap: round; }
.mp-svg line.grid { stroke: var(--border-subtle); stroke-width: 1; }
.mp-svg circle { fill: var(--fg-muted); stroke: var(--bg-surface); stroke-width: 2; }
.mp-svg .is-cur text { fill: var(--fg-primary); font-weight: 600; }
.mp-svg .is-cur :is(line, circle) { stroke: var(--accent); }
.mp-svg .is-cur circle { fill: var(--accent); stroke: var(--bg-surface); }
.c-narrow { display: none; }
.tips { list-style: none; padding: 0; }
.tips li { padding-block: var(--space-3); border-top: 1px solid var(--border-subtle); }
.tips li > span { display: block; }
.tip-lead { font-weight: 600; }
.tip-desc { color: var(--fg-secondary); }
.card .prompt-block { margin-top: 0; }
.spec-rows div { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 3fr); gap: var(--space-3); padding-block: var(--space-2); border-top: 1px solid var(--border-subtle); }
.spec-rows dt { color: var(--fg-secondary); }
.spec-rows dd { display: flex; flex-wrap: wrap; font-variant-numeric: tabular-nums; }
.spec-rows dd span { max-width: 100%; }
.spec-rows dd span:not(:last-child)::after { content: "·"; margin-inline: var(--space-2); color: var(--fg-muted); }
.mp-table .is-cur-head, .mp-table .is-cur { background: var(--accent-tint); color: var(--fg-primary); }
.mp-table td.is-best { color: var(--accent); font-weight: 600; }
.mp-phonebar { display: none; }
@media (max-width: 760px) {
  .page-hero .mp-works.is-single { order: -1; }
  .mp-wall { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-2); }
  .mp-clip.is-span-2, .mp-clip.is-span-3 { grid-column: auto; }
  .mp-clip:first-child:nth-last-child(odd) { grid-column: 1 / -1; }
  .mp-clip-dialog { width: 100vw; height: 100dvh; max-height: none; border-radius: 0; border: 0; }
  .mp-clip-dialog[open] { display: flex; flex-direction: column; }
  .mp-clip-info { position: static; flex: 1; border-left: 0; padding-top: var(--space-4); }
  .mp-clip-close { z-index: 2; }
  .c-wide { display: none; }
  .c-narrow { display: block; }
  .mp-chart-card { padding: var(--space-3); }
  .mp-phonebar { display: flex; position: fixed; left: 0; right: 0; bottom: 0; z-index: 15; gap: var(--space-2); padding: var(--space-2) var(--gutter); padding-bottom: calc(var(--space-2) + env(safe-area-inset-bottom)); background: var(--bg-canvas); border-top: 1px solid var(--border-subtle); opacity: 0; pointer-events: none; transform: translateY(100%); transition: opacity .18s ease, transform .18s ease; }
  .mp-phonebar.is-stuck { opacity: 1; pointer-events: auto; transform: translateY(0); }
  .mp-phonebar .primary { flex: 1; }
}
`

export const libraryCss = () => baseCss + libraryOnlyCss

export const skillPageCss = () => baseCss + libraryOnlyCss + proseCss + skillRefsCss

export const modelCss = () => baseCss + libraryOnlyCss + proseCss + modelPageCss
