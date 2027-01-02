// 各类页面多出来的几种零件（共用的都在 ../styles.mjs 的 baseCss）。一样只写名字、不写数。
import { baseCss, filmFrameCss } from '../styles.mjs'

/** 长正文：技能正文、资料小页、模型的详细介绍。 */
export const proseCss = `
.prose { min-width: 0; color: var(--fg-secondary); overflow-wrap: break-word; }
.prose > :first-child { margin-top: 0; }
.prose h2 { margin: var(--space-5) 0 var(--space-3); padding-top: var(--space-4); border-top: 1px solid var(--border-subtle); }
.prose > h2:first-child { padding-top: 0; border-top: 0; }
.prose h3 { margin: var(--space-4) 0 var(--space-2); }
.prose h4 { margin: var(--space-4) 0 var(--space-1); }
.prose p, .prose ul, .prose ol { margin-top: var(--space-3); }
.prose h2 + p, .prose h3 + p, .prose h4 + p, .prose h2 + ul, .prose h3 + ul, .prose h2 + ol, .prose h3 + ol { margin-top: 0; }
.prose ul, .prose ol { padding-left: var(--space-4); }
.prose li + li { margin-top: var(--space-2); }
.prose strong { color: var(--fg-primary); }
.prose a { color: var(--accent); }
.prose code { padding: 1px var(--space-1); border: 1px solid var(--border-subtle); border-radius: var(--radius-control); background: var(--bg-surface); color: var(--fg-primary); overflow-wrap: anywhere; }
.prose :is(h2, h3, h4) code { padding: 0; border: 0; background: none; font: inherit; }
.prose pre { margin-top: var(--space-4); padding: var(--space-4); border: 1px solid var(--border-subtle); border-radius: var(--radius-card); background: var(--bg-surface); overflow-x: auto; white-space: pre-wrap; overflow-wrap: anywhere; }
.prose pre code { padding: 0; border: 0; background: none; color: inherit; }
.prose .table-wrap { margin-top: var(--space-4); }
.prose td:first-child { color: var(--fg-primary); }
@media (max-width: 760px) {
  .prose ul, .prose ol { padding-left: var(--space-3); }
}
.prose blockquote { margin-top: var(--space-4); padding: var(--space-3) var(--space-4); border: 1px solid var(--border-subtle); border-left: 3px solid var(--accent); border-radius: var(--radius-card); background: var(--bg-surface); }
.prose blockquote > :first-child { margin-top: 0; }
.prose hr { margin: var(--space-5) 0; border: 0; border-top: 1px solid var(--border-subtle); }
.prose hr:has(+ h2) { display: none; }
`

const libraryOnlyCss = `
.page-hero .jump { margin-top: var(--space-4); }
.launch-video { display: block; max-width: 100%; max-height: 70svh; margin-inline: auto; border-radius: var(--radius-card); }
.launch-clip { margin: 0; }
.launch-film { position: relative; margin: 0; min-width: 0; }
.launch-film figcaption { margin-top: var(--space-2); text-align: center; font: var(--type-caption); color: var(--fg-secondary); }
.pair.wide-media .launch-film figcaption { text-align: start; }
.launch-film.is-wide .film-frame { aspect-ratio: 21 / 9; }
.launch-gallery { display: flex; flex-direction: column; }
.launch-gallery .launch-tabs { order: 1; margin: var(--space-4) 0 0; flex-wrap: nowrap; justify-content: safe center; overflow-x: auto; }
.launch-gallery .launch-panel > .launch-recipe { display: none; }
.launch-gallery .launch-recipe { order: 2; }
.launch-thumb { flex: 0 0 auto; width: var(--space-7); padding: var(--space-1); border: 2px solid transparent; border-radius: var(--radius-control); }
.launch-thumb img { width: 100%; aspect-ratio: 16 / 9; object-fit: cover; border-radius: var(--radius-control); }
.launch-tabs input:checked + .launch-thumb { border-color: var(--accent); }
.launch-reel { overflow: clip; margin-top: var(--space-4); }
.reel-track { position: relative; }
.reel-slide { display: none; position: absolute; top: 0; width: 66%; min-width: 0; text-align: center; }
.reel-words { position: absolute; left: 0; bottom: var(--space-5); width: 100%; padding: var(--space-5) var(--space-3) var(--space-3); text-align: left; background: linear-gradient(to top, color-mix(in srgb, var(--bg-canvas) 80%, transparent), transparent); pointer-events: none; }
.launch-reel > .launch-tabs { align-items: center; margin: var(--space-4) 0 0; padding-inline: var(--space-3); }
.launch-reel > .launch-tabs > .actions { margin: 0; }
.launch-reel button:disabled { opacity: 0.4; cursor: default; }
@media (max-width: 760px) { .reel-words { position: static; padding: var(--space-2) 0 0; background: none; } }
.pair.wide-media, .launch-test { --words: start; --words-side: 0; }
.launch-ratio:has(.launch-tabs > input:nth-of-type(1):checked) .launch-media .film-frame { aspect-ratio: 16 / 9; }
.launch-ratio .launch-tabs { justify-content: var(--words, flex-start); margin: var(--space-3) 0 0; }
.launch-ratio .words .actions { margin-top: var(--space-4); }
.launch-test .words { text-align: start; }
.launch-source { display: grid; grid-template-columns: 1fr 3fr; gap: var(--space-4); align-items: start; margin-top: var(--space-4); text-align: start; }
@media (max-width: 760px) { .launch-source { grid-template-columns: minmax(0, 1fr); } .launch-source > figure { max-width: 45%; } }
.launch-slot p { max-width: var(--track-prose); }
.launch-slot { display: flex; align-items: center; justify-content: center; padding: var(--space-4); text-align: center; font: var(--type-caption); color: var(--fg-secondary); }
/* 首屏：片子在上、名字两句话按钮在下，第一眼要同时看得见，所以按屏高收片子的宽。 */
.launch-show > .launch-panel { display: none; }
.launch-tabs { display: flex; flex-wrap: wrap; justify-content: center; gap: var(--space-2); margin-bottom: var(--space-4); }
.launch-tabs input { position: absolute; opacity: 0; pointer-events: none; }
.launch-tabs label { cursor: pointer; }
.launch-tabs input:not(:checked) + label { background: var(--bg-surface); color: var(--fg-secondary); }
.launch-tabs input:focus-visible + label { outline: 2px solid var(--accent); }
.launch-shot img, .launch-step img { display: block; width: 100%; height: auto; border-radius: var(--radius-control); }
.launch-wide img { max-height: calc(var(--space-7) * 6); object-fit: contain; }
.launch-step { margin: 0; text-wrap: pretty; display: flex; flex-direction: column; gap: var(--space-3); }
.launch-step img { aspect-ratio: 16 / 9; object-fit: contain; background: var(--bg-canvas); }
.launch-clip figcaption { margin-top: var(--space-2); text-align: center; font: var(--type-caption); color: var(--fg-secondary); }
.launch-recipe { margin-top: var(--space-5); }
.launch-recipe img { display: block; width: 100%; height: auto; border-radius: var(--radius-card); }
.launch-recipe .prompt-block { margin: 0; align-self: center; }
.launch-recipe .prompt-text { padding: var(--space-6) var(--space-3) var(--space-3); margin: 0; }
.launch-recipe .prompt-block .copy-button { top: var(--space-2); bottom: auto; }
.launch-links { display: flex; flex-wrap: wrap; justify-content: center; gap: var(--space-3); }
.launch-table tbody th { word-break: keep-all; }
.maker-line { margin-top: var(--space-3); font: var(--type-caption); color: var(--fg-secondary); }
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
.alt-name { font: var(--type-caption); color: var(--fg-secondary); }

/* 挑一个、填一格 */
.jump .button[aria-pressed="true"] { background: var(--fg-primary); border-color: var(--fg-primary); color: var(--bg-canvas); }
.jump .button span { color: var(--accent); font-variant-numeric: tabular-nums; }
.jump .button[aria-pressed="true"] span { color: var(--bg-canvas); }
.jump .button:disabled, .jump a[aria-disabled="true"] { opacity: 0.4; cursor: default; }
.jump a[aria-disabled="true"]:hover { border-color: var(--border-subtle); color: inherit; }
.finder { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); align-items: center; gap: var(--space-4); }
.finder > .field:first-child { grid-column: 1 / -1; }
.finder .jump { grid-column: 1 / -1; margin-top: 0; }
.finder [hidden] { display: none; }
.page-hero .actions + .finder { margin-top: var(--space-4); }
.finder-results { padding-top: 0; border-top: 0; }
.finder-results :is(.card-grid, .card, .media-card)[hidden], [data-stage-section] :is(.card-grid, .card, .media-card)[hidden], .finder-empty[hidden] { display: none; }
.finder-empty { display: grid; justify-items: start; gap: var(--space-3); }
@media (max-width: 760px) {
  .finder { grid-template-columns: minmax(0, 1fr); gap: var(--space-3); }
  .finder .jump { flex-wrap: nowrap; overflow-x: auto; margin-inline: calc(var(--gutter) * -1); padding-inline: var(--gutter); scrollbar-width: none; }
}
.field { width: 100%; padding: var(--space-2) var(--space-3); border: 1px solid var(--border-subtle); border-radius: var(--radius-control); background: var(--bg-surface); }
.field:focus { border-color: var(--accent); outline-offset: 1px; }

/* 手机底部那条（phonebar.mjs） */
.phonebar { display: none; }
@media (max-width: 760px) {
  .phonebar { display: flex; position: fixed; left: 0; right: 0; bottom: 0; z-index: 15; gap: var(--space-2); padding: var(--space-2) var(--gutter); padding-bottom: calc(var(--space-2) + env(safe-area-inset-bottom)); background: var(--bg-canvas); border-top: 1px solid var(--border-subtle); opacity: 0; pointer-events: none; transform: translateY(100%); transition: opacity .18s ease, transform .18s ease; }
  .phonebar.is-stuck { opacity: 1; pointer-events: auto; transform: translateY(0); }
  .phonebar .primary { flex: 1; }
}

/* 出处与许可证：只在说这件事的地方出现，不进卡片、不进页头 */
.attribution { font: var(--type-caption); color: var(--fg-secondary); }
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

/* 对比表：窄屏一项一块，和别的表同一套（typeset.css） */
.compare-tier { display: block; margin-top: var(--space-1); font: var(--type-caption); color: var(--fg-secondary); }
.cmp-table tbody th a { color: var(--accent); }
.compare-matrix thead th { min-width: var(--space-7); }
.compare-matrix thead th:first-child { min-width: calc(var(--space-7) * 1.5); }
`

/** 技能页的附属资料：左栏分组目录（手机收成下拉），右栏正文。 */
const skillRefsCss = `
.card-grid .is-extra { min-width: 0; }
/* 技能库在搜字时：折起来的、别的工序里的都搜得到；一张都对不上的那一节收起。 */
body:not(:has([data-finder] input:not(:placeholder-shown))) [data-folded="true"] .is-extra { display: none; }
body:has([data-finder] input:not(:placeholder-shown)) [data-stage-more] { display: none; }
section[data-stage-section]:has([data-find]):not(:has([data-find]:not([hidden]))) { display: none !important; }
.ref-mobile-bar { display: none; }
.ref-select { width: 100%; padding: var(--space-2) var(--space-3); border: 1px solid var(--border-subtle); border-radius: var(--radius-control); background: var(--bg-surface); text-overflow: ellipsis; }
.ref-group + .ref-group { margin-top: var(--space-4); }
.ref-group-title { margin-bottom: var(--space-2); font: var(--type-caption-strong); }
.ref-toc li { scroll-margin-top: calc(var(--header-height) + var(--space-4)); }
.ref-pane { min-width: 0; scroll-margin-top: calc(var(--header-height) + var(--space-4)); }
.ref-pane-title { padding-bottom: var(--space-3); border-bottom: 1px solid var(--border-subtle); }
.ref-lang-tag { margin-top: var(--space-3); font: var(--type-caption); color: var(--fg-secondary); }
.ref-pane-body { margin-top: var(--space-4); overflow-wrap: break-word; }
.ref-pane-body[aria-busy="true"] { opacity: 0.55; transition: opacity .15s ease; }
@media (max-width: 960px) {
  .ref-mobile-bar { display: block; }
  .ref-toc { display: none; }
}
`

/** 模型页：作品墙、点开的大画面、分数图、手机底栏。 */
// 画廊：选中的那块面板拆开（display: contents），片子在上、缩略图在中、提示词在下。
const panelRules = Array.from({ length: 12 }, (_, i) => `.launch-show:has(> .launch-tabs > input:nth-of-type(${i + 1}):checked) > .launch-panel:nth-of-type(${i + 2})`)
// 片子带：选中的那条占中间（唯一在版面里的一块），前后两条贴在两侧只露出一截，其余不显示。
const reelRules = [3, 4, 5, 6, 7].flatMap((count) => Array.from({ length: count }, (_, picked) => {
  const at = (slide) => `.launch-reel[data-count="${count}"]:has(> .launch-tabs > input:nth-of-type(${picked + 1}):checked) .reel-slide:nth-child(${slide + 1})`
  return [
    `${at(picked)} { display: block; position: relative; margin-inline: auto; }`,
    `${at((picked - 1 + count) % count)} { display: block; right: calc(83% + var(--space-3)); opacity: 0.2; }`,
    `${at((picked + 1) % count)} { display: block; left: calc(83% + var(--space-3)); opacity: 0.2; }`,
    // 两侧的相邻片只露画面，上面的字不给读。
    `${[(picked - 1 + count) % count, (picked + 1) % count].map((side) => `${at(side)} :is(.reel-words, figcaption)`).join(', ')} { visibility: hidden; }`,
  ].join('\n')
})).join('\n')

const modelPageCss = `
${panelRules.join(', ')} { display: contents; }
${panelRules.map((rule) => `${rule} > .launch-recipe`).join(', ')} { display: block; }
${reelRules}
.anchor-alias { display: block; height: 0; }
.mp-stats { margin-top: var(--space-4); display: flex; flex-wrap: wrap; gap: var(--space-3) var(--space-5); }
.mp-stat { display: grid; }
.mp-stat-lbl { font: var(--type-caption); color: var(--fg-secondary); }
.mp-works .note { margin-top: var(--space-3); }
.page-hero .mp-works.is-wall { margin-top: var(--space-5); }
/* 作品墙：6 格一行，每行几条由条数算（clips.mjs wallRowCounts），不留空格 */
.mp-wall { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: var(--space-3); }
.mp-clip { position: relative; display: block; width: 100%; min-width: 0; padding: 0; border: 1px solid var(--border-subtle); border-radius: var(--radius-card); overflow: hidden; background: var(--bg-surface); cursor: pointer; aspect-ratio: 16 / 9; }
.mp-clip.is-span-3 { grid-column: span 3; }
.mp-clip.is-span-2 { grid-column: span 2; }
.mp-clip:hover { border-color: var(--accent); }
.mp-clip video { width: 100%; height: 100%; object-fit: cover; pointer-events: none; }
.mp-clip-chip { position: absolute; left: var(--space-2); bottom: var(--space-2); max-width: calc(100% - var(--space-3)); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: var(--type-caption); background: color-mix(in srgb, var(--bg-canvas) 80%, transparent); border-radius: var(--radius-control); padding: var(--space-1) var(--space-2); }
/* 点开：页面内原生 dialog；片子宽不超过源宽 1.25 倍（--mp-clip-w 由脚本按源宽算） */
body.mp-lock { overflow: hidden; }
.mp-clip-dialog { position: fixed; margin: auto; width: min(calc(var(--mp-clip-w, var(--track-wide)) + var(--rail-toc)), calc(100vw - var(--space-6))); max-width: none; max-height: calc(100vh - var(--space-6)); overflow: hidden; }
.mp-clip-dialog[open] { display: grid; grid-template-columns: minmax(0, 1fr) var(--rail-toc); }
.mp-clip-stage { display: flex; align-items: center; justify-content: center; min-width: 0; background: var(--bg-surface); }
.mp-clip-stage video { width: 100%; aspect-ratio: var(--mp-clip-ratio, 16 / 9); object-fit: contain; }
.mp-clip-info { position: relative; display: flex; flex-direction: column; gap: var(--space-3); min-width: 0; padding: var(--space-6) var(--space-4) var(--space-4); border-left: 1px solid var(--border-subtle); font: var(--type-caption); color: var(--fg-secondary); }
.mp-clip-close { position: absolute; right: var(--space-3); top: var(--space-3); }
.mp-clip-btn { display: inline-flex; padding: var(--space-2); border: 1px solid var(--border-subtle); border-radius: var(--radius-control); background: var(--bg-surface); cursor: pointer; }
.mp-clip-btn:hover { border-color: var(--accent); }
.mp-clip-author { font: var(--type-subtitle); color: var(--fg-primary); overflow-wrap: anywhere; }
.mp-clip-nav { margin-top: auto; display: flex; align-items: center; gap: var(--space-2); }
.mp-clip-count { margin-left: var(--space-2); font-variant-numeric: tabular-nums; }
/* 分数和价钱：双尺寸 SVG，图里的字和页面同一档 */
.mp-chart-card { gap: var(--space-3); }
.mp-chart-title { display: block; font: var(--type-subtitle); }
.mp-chart-sub { display: block; margin-top: var(--space-1); font: var(--type-caption); color: var(--fg-secondary); }
.mp-svg { width: 100%; height: auto; display: block; }
.mp-svg text { font: var(--type-caption); fill: var(--fg-secondary); }
.mp-svg line { stroke: var(--fg-muted); stroke-width: 2; stroke-linecap: round; }
.mp-svg line.grid { stroke: var(--border-subtle); stroke-width: 1; }
.mp-svg circle { fill: var(--fg-muted); stroke: var(--bg-surface); stroke-width: 2; }
.mp-svg .is-cur text { fill: var(--fg-primary); font: var(--type-caption-strong); }
.mp-svg .is-cur :is(line, circle) { stroke: var(--accent); }
.mp-svg .is-cur circle { fill: var(--accent); stroke: var(--bg-surface); }
.c-narrow { display: none; }
.tips { list-style: none; padding: 0; }
.tips li { padding-block: var(--space-3); border-top: 1px solid var(--border-subtle); }
.tips li > span { display: block; }
.tip-lead { font: var(--type-body-strong); }
.tip-desc { color: var(--fg-secondary); }
.card .prompt-block { margin-top: 0; }
.spec-rows div { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 3fr); gap: var(--space-3); padding-block: var(--space-2); border-top: 1px solid var(--border-subtle); }
.spec-rows dt { color: var(--fg-secondary); }
.spec-rows dd { display: flex; flex-wrap: wrap; font-variant-numeric: tabular-nums; }
.spec-rows dd span { max-width: 100%; }
.spec-rows dd span:not(:last-child)::after { content: "·"; margin-inline: var(--space-2); color: var(--fg-muted); }
.mp-table .is-cur-head, .mp-table .is-cur { background: var(--accent-tint); color: var(--fg-primary); }
.mp-table td.is-best { color: var(--accent); font: var(--type-caption-strong); font-variant-numeric: tabular-nums; }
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
}
`

/** 广告类目页的搜索和卡片、一条一页的版面。 */
const promptsOnlyCss = `
.collection-source a { color: var(--accent); text-decoration: underline; overflow-wrap: anywhere; }
.prompt-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--space-5) var(--space-4); }
.prompt-grid + .prompt-grid { margin-top: var(--space-5); }
.prompt-card { background: none; border: 0; border-radius: 0; overflow: visible; gap: var(--space-2); }
.prompt-card .card-media { margin-bottom: var(--space-3); border: 1px solid var(--border-subtle); border-radius: var(--radius-card); }
.prompt-card-link:hover .card-media { border-color: var(--accent); }
.prompt-card .card-text { display: block; }
.prompt-card .copy-button { margin-top: auto; align-self: start; }
.prompt-layout { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); grid-template-rows: auto 1fr; column-gap: var(--space-6); row-gap: var(--space-4); margin-top: var(--space-4); }
/* 竖片放到第一屏装得下的最大：屏幕高就大，矮就小，底下不切掉。 */
.is-portrait .prompt-layout { grid-template-columns: auto minmax(0, 1fr); column-gap: var(--space-5); }
.is-text .prompt-layout { grid-template-columns: minmax(0, 1fr); }
.prompt-cover { grid-column: 1; grid-row: 1 / span 2; }
.prompt-cover .film-frame { aspect-ratio: auto; }
.prompt-cover .film-frame > img { position: static; width: 100%; height: auto; }
.is-portrait .prompt-cover .film-frame > img { width: auto; height: clamp(30rem, 100svh - 13rem, 52rem); }
.prompt-head :is(.chips, .actions) { margin-top: var(--space-3); }
.prompt-body > .jump { margin: 0 0 var(--space-3); }
.prompt-body > p { margin-bottom: var(--space-2); color: var(--fg-secondary); }
.prompt-page .prompt-text { font: var(--type-body); }
.prompt-body .prompt-text { padding-bottom: var(--space-3); }
.prompt-shots { list-style: none; padding: 0; border: 1px solid var(--border-subtle); border-radius: var(--radius-card); background: var(--bg-surface); }
.prompt-shots li { display: grid; grid-template-columns: var(--space-6) minmax(0, 1fr) auto; gap: var(--space-3); align-items: start; padding: var(--space-3); }
.prompt-shots li + li { border-top: 1px solid var(--border-subtle); }
.prompt-shots img { width: 100%; aspect-ratio: 3 / 4; object-fit: cover; border-radius: var(--radius-control); }
.prompt-shots h3 { font: var(--type-body-strong); }
.prompt-shots p { color: var(--fg-secondary); }
@media (max-width: 760px) {
  .prompt-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-4) var(--space-2); }
  .prompt-layout, .is-portrait .prompt-layout { grid-template-columns: minmax(0, 1fr); grid-template-rows: none; row-gap: var(--space-3); margin-top: var(--space-3); }
  .prompt-cover { grid-row: auto; }
  .prompt-cover .film-frame { width: fit-content; margin-inline: auto; }
  .prompt-cover .film-frame > img, .is-portrait .prompt-cover .film-frame > img { width: auto; height: auto; max-height: 34svh; }
  .prompt-page .crumbs li:last-child { display: none; }
  .prompt-head .actions { display: none; }
  .prompt-card h3 { font: var(--type-body-strong); }
  .prompt-shots li { grid-template-columns: minmax(0, 1fr) auto; }
  .prompt-shots img { display: none; }
}
`

export const libraryCss = () => baseCss + libraryOnlyCss

export const skillPageCss = () => baseCss + libraryOnlyCss + proseCss + skillRefsCss

export const modelCss = () => baseCss + filmFrameCss + libraryOnlyCss + proseCss + modelPageCss

export const promptsCss = () => baseCss + filmFrameCss + libraryOnlyCss + promptsOnlyCss
