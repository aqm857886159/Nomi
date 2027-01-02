// 官网样式。数只有一处：tokens.css（字、间距、宽度、圆角、颜色）；这里只写名字，直接写数 ci:site 当场红（scripts/lib/siteStyleRules.mjs）。
// 全站一套零件：.wrap（唯一外轨）、.block（一节）、.reading（左栏标签 + 右栏正文）、.card、.card-grid、.chips、.data-table、.faq、.prose、.toc、.button。
// 新页面先挑现成的零件；真缺一种才加在这里，不在页面自己的样式里另起一份。
// 换行规则的唯一主人：body 上那一条 `text-wrap: balance`（会继承，全站文字自动带上）。
// 不用 pretty：Chromium 的 pretty 对中文只避免末行剩 1 个字，剩 2 个字照样出现（12-13 实测：不加 70 处、全 pretty 41、全 balance 16）；
// 超过 6 行的段落 Chromium 自动退回普通换行。别在各个选择器上再单独写 text-wrap；
// 唯一例外是下载那三步（.install-guide）：窄屏上照着做的说明要排到边再换行。
import fs from 'node:fs'

export const siteTokensCss = fs.readFileSync(new URL('./tokens.css', import.meta.url), 'utf8')
const typesetCss = fs.readFileSync(new URL('./typeset.css', import.meta.url), 'utf8')

/** 全站共用：底子、排版、按钮、页头、页脚、下载弹窗，和各页拼页面用的零件。 */
export const baseCss = `
${siteTokensCss}
*, *::before, *::after { box-sizing: border-box; }
[hidden] { display: none !important; }
html { scroll-behavior: smooth; scroll-padding-top: calc(var(--header-height) + var(--space-4)); -webkit-text-size-adjust: 100%; }
@media (prefers-reduced-motion: reduce) { html { scroll-behavior: auto; } }
body { text-wrap: balance; margin: 0; background: var(--bg-canvas); color: var(--fg-primary); font: var(--type-body); -webkit-font-smoothing: antialiased; }
/* 日文按词断行，不断在「ワ／ンクリック」中间。窄格子（卡片、表格）里照旧按字断：一个长词放不下时按词断反而甩出一个字。 */
body:lang(ja) { word-break: auto-phrase; }
:lang(ja) :is(.card, .media-card) { word-break: normal; }
body.modal-open { overflow: hidden; }
h1, h2, h3, h4, p, ul, ol, dl, dd, figure, pre, blockquote { margin: 0; }
h1, h2, h3, h4 { color: var(--fg-primary); }
h1 { overflow-wrap: anywhere; }
h3 { font: var(--type-subtitle); }
h4 { font: var(--type-body-strong); }
h1 em { font-style: normal; }
button, input, select, textarea { font: inherit; color: inherit; }
code, pre, kbd { font: var(--type-code); }
small, .meta { font: var(--type-caption); }
.meta { color: var(--fg-secondary); }
a { color: inherit; text-decoration: none; }
a:hover { color: var(--accent); }
/* 高度永远跟着宽度走：标签上的 width/height 只用来占位，不许把图撑成别的比例。 */
img, video { max-width: 100%; height: auto; display: block; }
summary { cursor: pointer; }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; border-radius: var(--radius-control); }
.visually-hidden { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; border: 0; }
.skip-link { position: absolute; left: var(--gutter); top: 0; z-index: 50; transform: translateY(-110%); background: var(--fg-primary); color: var(--bg-canvas); padding: var(--space-2) var(--space-3); border-radius: var(--radius-control); font: var(--type-caption); }
.skip-link:focus { transform: translateY(var(--space-2)); color: var(--bg-canvas); }

/* 唯一外轨：1120（桌面内宽 1056，手机内宽 350）。每一节、页头、页脚都用它，全页只有一条左边线、一条右边线。 */
.wrap { width: 100%; max-width: var(--track-wide); margin-inline: auto; padding-inline: var(--gutter); }

/* 按钮只有一套高度与圆角。 */
.button { display: inline-flex; align-items: center; justify-content: center; gap: var(--space-2); padding: var(--space-2) var(--space-3); border: 1px solid var(--border-subtle); border-radius: var(--radius-control); background: var(--bg-surface); color: var(--fg-primary); font: var(--type-caption-strong); white-space: nowrap; cursor: pointer; transition: border-color 140ms, background-color 140ms; }
.button:hover { border-color: var(--accent); color: var(--fg-primary); }
.button.primary { background: var(--fg-primary); border-color: var(--fg-primary); color: var(--bg-canvas); }
.button.primary:hover { background: var(--accent); border-color: var(--accent); color: var(--bg-canvas); }
.button svg { flex: none; }
.actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-3); }
.text-link { font: var(--type-caption-strong); color: var(--accent); }
main .actions > :is(.button, .text-link) { font: var(--type-control); }
.text-link:hover { text-decoration: underline; }
.copy-done { display: none; }
[data-copied] .copy-idle { display: none; }
[data-copied] .copy-done { display: inline; }

/* 页头 */
.site-header { position: sticky; top: 0; z-index: 30; background: var(--bg-canvas); border-bottom: 1px solid var(--border-subtle); }
.site-header .nav { min-height: var(--header-height); display: flex; align-items: center; gap: var(--space-4); }
.wordmark { flex-shrink: 0; }
.wordmark:hover { color: var(--fg-primary); }
.nav-links { display: flex; gap: var(--space-4); margin-left: auto; font: var(--type-caption); color: var(--fg-secondary); }
.nav-links a { white-space: nowrap; }
.nav-links a[aria-current="page"] { color: var(--fg-primary); font: var(--type-caption-strong); }
.nav-actions { display: flex; align-items: center; gap: var(--space-3); flex-shrink: 0; }
.locale { font: var(--type-caption); color: var(--fg-secondary); white-space: nowrap; }
.menu-toggle { display: none; }

/* 语言建议条：右下角一小条 */
.locale-hint { position: fixed; right: var(--gutter); bottom: calc(var(--space-3) + env(safe-area-inset-bottom)); z-index: 40; display: flex; align-items: center; gap: var(--space-2); padding: var(--space-2) var(--space-3); background: var(--bg-surface); border: 1px solid var(--border-subtle); border-radius: var(--radius-control); font: var(--type-caption); }
.locale-hint button { padding: var(--space-1) var(--space-2); border: 0; background: none; color: var(--fg-secondary); cursor: pointer; }

/* 首屏与每一节 */
.page-hero { padding-block: var(--space-6) var(--space-5); }
.crumbs ol { list-style: none; margin: 0 0 var(--space-3); padding: 0; display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-2); font: var(--type-caption); color: var(--fg-secondary); }
.crumbs li + li::before { content: "/"; margin-right: var(--space-2); color: var(--fg-muted); }
.eyebrow { margin-bottom: var(--space-3); font: var(--type-caption-strong); color: var(--fg-secondary); }
.lede { margin-top: var(--space-3); max-width: var(--track-prose); font: var(--type-lead); color: var(--fg-secondary); }
.page-hero .actions, .page-hero .chips { margin-top: var(--space-4); }
/* 全站一条规矩：字下面是整宽的画面，字就居中，那一段加 centered；字在画面旁边，才靠左（用户 12-31：「为什么不居中 感觉怪怪的」）。
   .words = 配着画面的那一块字：平时在画面旁边，窄到叠成一列、画面落到它下面，就跟着居中（断点里只换这两个值）。 */
.centered { --words: center; --words-side: auto; }
.centered > .wrap > :is(h1, h2, .lede, .section-intro, .platforms), .words { text-align: var(--words, start); }
.centered > .wrap > :is(h1, h2, .lede, .section-intro, .platforms), .words > :is(h1, h2, .lede, .body) { margin-inline: var(--words-side, 0); }
.centered .lede + .actions, .words > .actions { justify-content: var(--words, start); }
.title-line { display: block; }
.hang { display: inline-block; width: 0; }
.body { margin-top: var(--space-3); max-width: var(--track-prose); color: var(--fg-secondary); }
.block { padding-block: var(--space-6); border-top: 1px solid var(--border-subtle); }
.block > .wrap:not(.reading, .pair, .cols, .card-grid, .download-band-inner) > * + * { margin-top: var(--space-4); }
.section-head { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: var(--space-2) var(--space-3); }
.section-head .count { margin-right: auto; font: var(--type-caption); color: var(--fg-secondary); font-variant-numeric: tabular-nums; }
.section-intro { max-width: var(--track-prose); color: var(--fg-secondary); }
.block > .wrap > .section-head + .section-intro { margin-top: var(--space-2); }
.note { font: var(--type-caption); color: var(--fg-secondary); }
.note a { color: var(--accent); }

/* 左栏标签 + 右栏正文：272 + 64 + 720 = 1056，和上下整宽的块共用同一条右边线。目录、问答分组、更新日期都放左栏。 */
.reading { display: grid; grid-template-columns: var(--rail-toc) minmax(0, var(--track-prose)); gap: var(--space-6); align-items: start; }
.reading > * { min-width: 0; }
.toc { position: sticky; top: calc(var(--header-height) + var(--space-4)); max-height: calc(100vh - var(--header-height) - var(--space-4) * 2); overflow-y: auto; overscroll-behavior: contain; padding: var(--space-4); background: var(--bg-surface); border: 1px solid var(--border-subtle); border-radius: var(--radius-card); font: var(--type-caption); }
.toc > p { margin-bottom: var(--space-3); color: var(--fg-secondary); font: var(--type-caption-strong); }
.toc ol, .toc ul { list-style: none; padding: 0; display: grid; gap: var(--space-2); }
.toc a { display: block; padding-left: var(--space-3); border-left: 2px solid var(--border-subtle); color: var(--fg-secondary); overflow-wrap: anywhere; }
.toc a:hover, .toc a.is-active { border-left-color: var(--accent); color: var(--fg-primary); }

/* 两栏只有两个外壳。.pair = 图文行：两栏内容块竖直居中对齐。.cols = 长内容并排（价格表 + 注意事项这类各自很长的栏）：顶对齐。 */
.pair { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-6); align-items: stretch; }
.pair > * { min-width: 0; display: flex; flex-direction: column; justify-content: center; }
.pair > .shot { align-self: center; }
.pair.flip > :first-child { order: 2; }
.cols { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-5); align-items: start; }
.cols > * { min-width: 0; }

/* 卡：全站同一张底、同一个边、同一个圆角；标题都是 20px。 */
.card { display: flex; flex-direction: column; gap: var(--space-2); min-width: 0; padding: var(--space-4); background: var(--bg-surface); border: 1px solid var(--border-subtle); border-radius: var(--radius-card); }
a.card:hover, .card.linked:hover { border-color: var(--accent); color: inherit; }
.card > p { color: var(--fg-secondary); }
.card-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--space-4); }
.card-grid.two { grid-template-columns: repeat(2, minmax(0, 1fr)); }
@media (min-width: 961px) { .card-grid.four { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
@media (min-width: 761px) { .pair.wide-media { grid-template-columns: minmax(0, 1fr) minmax(0, 2fr); } }
.media-card { display: flex; flex-direction: column; min-width: 0; background: var(--bg-surface); border: 1px solid var(--border-subtle); border-radius: var(--radius-card); overflow: hidden; }
a.media-card:hover, .media-card:target { border-color: var(--accent); color: inherit; }
.card-media { aspect-ratio: 16 / 9; overflow: hidden; background: var(--bg-canvas); border-bottom: 1px solid var(--border-subtle); }
.card-media.square { aspect-ratio: 1 / 1; }
.card-media img { width: 100%; height: 100%; object-fit: cover; }
.card-body { flex: 1; display: flex; flex-direction: column; gap: var(--space-2); padding: var(--space-4); }
.card-maker { font: var(--type-caption); color: var(--fg-secondary); }
.card-text { font: var(--type-caption); color: var(--fg-secondary); overflow-wrap: anywhere; }
.card-samples { list-style: none; padding: 0; display: grid; gap: var(--space-1); font: var(--type-caption); color: var(--fg-primary); }
.card-samples li { overflow-wrap: anywhere; }
.media-card .card-text { display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.card-meta { margin-top: auto; padding-top: var(--space-2); font: var(--type-caption); color: var(--fg-secondary); white-space: pre-line; overflow-wrap: anywhere; }
.chips { list-style: none; padding: 0; display: flex; flex-wrap: wrap; gap: var(--space-2); }
.chips li, .chip { display: inline-flex; align-items: center; gap: var(--space-2); padding: var(--space-1) var(--space-2); border-radius: var(--radius-control); background: var(--accent-tint); color: var(--accent); font: var(--type-caption); }
.shot { border: 1px solid var(--border-subtle); border-radius: var(--radius-card); overflow: hidden; background: var(--bg-surface); }
.shot img, .shot video { width: 100%; }

/* 分组跳转：一排小按钮。 */
.jump { display: flex; flex-wrap: wrap; gap: var(--space-2); list-style: none; padding: 0; }
.jump a { display: inline-flex; align-items: center; gap: var(--space-2); padding: var(--space-2) var(--space-3); border: 1px solid var(--border-subtle); border-radius: var(--radius-control); background: var(--bg-surface); font: var(--type-caption); color: var(--fg-secondary); white-space: nowrap; }
.jump a span { color: var(--accent); font-variant-numeric: tabular-nums; }
.jump a:hover { border-color: var(--accent); color: var(--fg-primary); }
.jump a.is-active { border-color: var(--fg-primary); background: var(--fg-primary); color: var(--bg-canvas); font: var(--type-caption-strong); }
.jump a.is-active span { color: var(--bg-canvas); }
.jump-bar { position: sticky; top: var(--header-height); z-index: 12; padding-block: var(--space-3); background: var(--bg-canvas); border-top: 1px solid var(--border-subtle); }

/* 表：外框 + 横线，数字等宽。 */
.table-wrap { border: 1px solid var(--border-subtle); border-radius: var(--radius-card); overflow-x: auto; background: var(--bg-surface); }
.table-wrap table { width: 100%; border-collapse: collapse; font: var(--type-caption); font-variant-numeric: tabular-nums; }
.table-wrap th, .table-wrap td { padding: var(--space-3); text-align: left; vertical-align: top; border-bottom: 1px solid var(--border-subtle); }
.table-wrap tbody tr:last-child > * { border-bottom: 0; }
.table-wrap thead th { background: var(--bg-canvas); color: var(--fg-secondary); }
.table-wrap th { font: var(--type-caption-strong); }
.table-wrap tbody th { color: var(--fg-primary); }
.table-wrap td { color: var(--fg-secondary); }
@media (max-width: 760px) { .table-wrap :is(th, td) { padding-inline: var(--space-2); } }
${typesetCss}
/* 竖着排的一叠、点列表、点开再看的折叠块 */
.stack { display: grid; grid-template-columns: minmax(0, 1fr); align-content: start; gap: var(--space-3); min-width: 0; }
.bullets { padding-left: var(--space-4); display: grid; gap: var(--space-2); color: var(--fg-secondary); }
.body + .bullets, .bullets + .actions, .pair > * > h2 + .bullets { margin-top: var(--space-3); }
.fold { border: 1px solid var(--border-subtle); border-radius: var(--radius-card); padding-inline: var(--space-4); }
.fold > summary { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); padding-block: var(--space-3); font: var(--type-body-strong); list-style: none; }
.fold > summary::-webkit-details-marker { display: none; }
.fold > summary::after { content: "+"; font: var(--type-body); color: var(--fg-secondary); }
.fold[open] > summary::after { content: "–"; }
.fold-body { padding-bottom: var(--space-4); display: grid; gap: var(--space-4); min-width: 0; }

/* 问答：一问一行，点开。 */
.faq { border-bottom: 1px solid var(--border-subtle); }
.faq details { border-top: 1px solid var(--border-subtle); }
.faq summary { display: flex; align-items: baseline; justify-content: space-between; gap: var(--space-3); padding-block: var(--space-3); font: var(--type-subtitle); list-style: none; }
.faq summary::-webkit-details-marker { display: none; }
.faq summary::after { content: "+"; font: var(--type-lead); color: var(--fg-secondary); }
.faq details[open] summary::after { content: "–"; }
.faq details > p { padding-bottom: var(--space-4); color: var(--fg-secondary); }

/* 页底下载条 */
.download-band-inner { display: flex; align-items: center; justify-content: space-between; gap: var(--space-4); }
.download-band-inner > :last-child { flex: none; }
.download-band p { margin-top: var(--space-2); color: var(--fg-secondary); }
.download-band.centered .download-band-inner { flex-direction: column; justify-content: center; text-align: center; padding-block: var(--space-6); }

/* 说明与出处那一条：比正常的一节矮 */
.block.fine-print { padding-block: var(--space-4); }

/* 页脚 */
.footer { padding-block: var(--space-5); border-top: 1px solid var(--border-subtle); font: var(--type-caption); color: var(--fg-secondary); }
.footer .wrap { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-3) var(--space-4); }
.footer-links { display: flex; flex-wrap: wrap; gap: var(--space-3) var(--space-4); }

/* 下载弹窗 */
dialog { width: calc(100vw - var(--gutter) * 2); max-width: var(--track-prose); max-height: calc(100vh - var(--space-5)); padding: 0; border: 1px solid var(--border-subtle); border-radius: var(--radius-card); background: var(--bg-canvas); color: var(--fg-primary); }
dialog::backdrop { background: color-mix(in srgb, var(--bg-canvas) 75%, transparent); }
.dialog-head { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); padding: var(--space-3) var(--space-4); border-bottom: 1px solid var(--border-subtle); font: var(--type-subtitle); }
.dialog-close { padding: var(--space-1) var(--space-2); background: none; border: 0; font: var(--type-lead); cursor: pointer; color: var(--fg-secondary); }
.dialog-body { padding: var(--space-4); overflow-y: auto; }
.download-options { display: grid; gap: var(--space-2); }
.download-option { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); padding: var(--space-3); border: 1px solid var(--border-subtle); border-radius: var(--radius-control); background: var(--bg-surface); }
.download-option:hover { border-color: var(--accent); color: var(--fg-primary); }
.download-option strong, .download-option small { display: block; }
.download-option small { color: var(--fg-secondary); }
.download-option > span:last-child { color: var(--accent); font: var(--type-caption); white-space: nowrap; }
.install-guide { margin-top: var(--space-3); padding: var(--space-3); border: 1px solid var(--border-subtle); border-radius: var(--radius-control); background: var(--bg-surface); color: var(--fg-secondary); font: var(--type-caption); text-wrap: wrap; }
.install-guide > * + * { margin-top: var(--space-2); }
.install-guide-title { color: var(--fg-primary); }
.install-guide ol { padding-left: var(--space-4); }
.mac-install-command { display: block; padding: var(--space-2); border: 1px solid var(--border-subtle); border-radius: var(--radius-control); background: var(--bg-canvas); white-space: pre-wrap; overflow-wrap: anywhere; }
.mac-install-copy { display: flex; align-items: flex-start; gap: var(--space-2); }
.mac-install-copy .mac-install-command { flex: 1; min-width: 0; }
.download-fallback { padding-block: var(--space-5); }
.download-fallback .download-options { margin-top: var(--space-3); }
/* 安装包开下之后：标题换成「开始下载了」，第一次打开那三步排到最前。 */
#download-dialog:not([data-started]) .when-started, #download-dialog[data-started] .when-choosing { display: none; }
#download-dialog[data-started] .download-dialog-body { display: flex; flex-direction: column; }
#download-dialog:not([data-started="windows"]) [data-windows-install-guide], #download-dialog[data-started="windows"] [data-mac-install-guide] { display: none; }
#download-dialog[data-started] .install-guide { order: -1; margin-top: 0; font: var(--type-body); color: var(--fg-primary); }
#download-title:focus { outline: none; }
#download-dialog:not([data-started]) .download-switch > summary { display: none; }
.download-switch > summary { margin-block: var(--space-3); font: var(--type-caption); color: var(--fg-secondary); }
/* 手机和平板：只给「发到电脑」，不列安装包、不讲第一次打开。 */
.send-to-computer, .when-handheld, .chip-help { display: none; }
html[data-device="handheld"] .send-to-computer { display: grid; gap: var(--space-3); }
html[data-device="handheld"] :is(.download-options, .install-guide), html[data-device="handheld"] #download-dialog :is(.when-choosing, .when-started, .download-switch > summary) { display: none; }
html[data-device="handheld"] :is(#download-dialog, #step-install) .when-handheld { display: inline; }
html[data-device="handheld"] #step-install .when-computer { display: none; }
.send-status { display: none; }
.send-to-computer[data-sent="copied"] [data-when="copied"], .send-to-computer[data-sent="manual"] [data-when="manual"] { display: block; }
.send-link { font: var(--type-caption); color: var(--fg-secondary); overflow-wrap: anywhere; user-select: all; }
html[data-chip="unknown"] .chip-help { display: block; margin-top: var(--space-3); font: var(--type-caption); color: var(--fg-secondary); }
/* 认出了这台电脑：它是大按钮，另两个缩成一行小字。 */
.download-options[data-has-best] { display: flex; flex-wrap: wrap; column-gap: var(--space-4); }
.download-options[data-has-best] .download-option[data-best] { flex: 1 1 100%; background: var(--fg-primary); border-color: var(--fg-primary); color: var(--bg-canvas); padding: var(--space-4); }
.download-options[data-has-best] .download-option[data-best] :is(small, span[aria-hidden]) { color: inherit; }
.download-options[data-has-best] .download-option:not([data-best]) { padding: 0; border: 0; font: var(--type-caption); color: var(--fg-secondary); text-decoration: underline; }
.download-options[data-has-best] .download-option:not([data-best]) :is(small, span[aria-hidden]) { display: none; }

/* 断点写在所有基础规则之后，层叠次序不会反过来（旧站目录在手机上压正文就是反了）。 */
/* 顶栏收进菜单比正文换排法早：八项加两种语言和下载按钮，英文、日文在 1060px 以下放不成一行。 */
@media (max-width: 1060px) {
  .menu-toggle { display: inline-flex; }
  .site-header .nav { position: relative; gap: var(--space-3); }
  .nav-actions { margin-left: auto; }
  .nav-links { display: none; position: absolute; top: 100%; left: 0; right: 0; z-index: 20; flex-direction: column; gap: 0; background: var(--bg-canvas); border-bottom: 1px solid var(--border-subtle); padding: var(--space-2) var(--gutter) var(--space-3); font: var(--type-body); }
  .nav-links.open { display: flex; }
  .nav-links a { padding-block: var(--space-2); }
  .nav-links a[aria-current="page"] { font: var(--type-body-strong); }
}
@media (max-width: 960px) {
  .card-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .reading { grid-template-columns: minmax(0, 1fr); gap: var(--space-4); }
  .reading > .words { --words: center; --words-side: auto; }
  .download-band-inner { flex-wrap: wrap; }
  .download-band-inner > :last-child { flex: 0 1 auto; }
  .toc { position: static; max-height: none; }
  .cols { grid-template-columns: minmax(0, 1fr); }
  .block { padding-block: var(--space-5); }
}
@media (max-width: 760px) {
  .page-hero { padding-block: var(--space-5) var(--space-4); }
  .card-grid, .card-grid.two, .pair { grid-template-columns: minmax(0, 1fr); }
  .pair { gap: var(--space-4); }
  .pair > .words { --words: center; --words-side: auto; }
  .fold { padding-inline: var(--space-3); }
  .pair.flip > :first-child { order: 0; }
  .pair > .feature-copy + .shot { order: -1; } /* 功能页每段都是画面在上、字在下，这几段也一样 */
  .jump { flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; }
  .jump::-webkit-scrollbar { display: none; }
}
@media (max-width: 480px) {
  .site-header .nav, .nav-actions { gap: var(--space-2); }
  .nav-actions .button { padding-inline: var(--space-2); }
}
/* 最窄的手机（320）：顶栏只留一种别的语言，另一种在页脚。 */
@media (max-width: 360px) { .nav-actions .locale + .locale { display: none; } }
`

/** 片子画面壳：封面永远在，循环播起来盖上去。画面上默认不压字、不压按钮；
 *  要压字只走下面两个变体：.film-banner（首屏整宽片子，字压在下半部的暗渐变上）、.launch-reel 的片上小标题。 */
export const filmFrameCss = `
.film-frame { position: relative; aspect-ratio: 16 / 9; border: 1px solid var(--border-subtle); border-radius: var(--radius-card); overflow: hidden; background: var(--bg-surface); }
.film-frame[data-film-src] { cursor: pointer; }
.film-frame img, .film-frame video { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.film-frame video.film-video { object-fit: contain; background: var(--bg-canvas); }
.film-loop { opacity: 0; transition: opacity 400ms; }
.film-loop.playing { opacity: 1; }
.film-holder { position: relative; }
.loop-toggle { position: absolute; right: var(--space-2); bottom: var(--space-2); padding: var(--space-3); }
.loop-toggle[hidden], .loop-toggle > svg + svg, .loop-toggle.is-held > svg:first-child { display: none; }
.loop-toggle.is-held > svg + svg { display: block; }
.film-banner.page-hero { display: grid; grid-template-columns: minmax(0, 1fr); padding: 0; }
.film-banner > * { grid-area: 1 / 1; min-width: 0; margin: 0; }
.film-banner > figure .film-frame { aspect-ratio: auto; height: calc(100svh - var(--header-height)); max-height: 60vw; border: 0; border-radius: 0; }
.film-banner > figure > figcaption { position: absolute; top: var(--space-2); right: var(--space-2); }
.film-banner > figure { position: relative; }
.film-banner-words .crumbs ol { justify-content: var(--words, start); }
.film-banner-words { align-self: end; z-index: 1; padding-top: var(--space-7); padding-bottom: var(--space-4); background: linear-gradient(to top, var(--bg-canvas) 20%, color-mix(in srgb, var(--bg-canvas) 80%, transparent) 65%, transparent); }
/* 手机上首屏的图不超过半屏（门岗守着）：字从图的下沿往上压一点，其余接在图下面。 */
@media (max-width: 760px) {
  .film-banner.page-hero { display: block; }
  .film-banner > figure .film-frame { height: 46svh; max-height: none; }
  .film-banner-words { position: relative; margin-top: calc(var(--space-7) * -1); }
}
`

/** 单价表（首页、常见问题和价格页共用；金额只由 prices.mjs 渲染）。 */
export const priceCss = `
.price-table > .note { margin-top: var(--space-3); }
.price-table table { table-layout: fixed; }
.price-table thead th:first-child { width: 50%; }
.price-table tbody th a:hover { color: var(--accent); }
.price-table .price-group th { color: var(--fg-secondary); background: var(--bg-canvas); }
.price-table td.price-official { color: var(--fg-secondary); }
.price-table td.price-apimart { color: var(--fg-primary); }
.price-unit { display: inline-block; margin-left: var(--space-2); font: var(--type-caption); color: var(--fg-secondary); }
@media (max-width: 760px) {
  .price-table thead th:first-child { width: 44%; }
  .price-unit { display: block; margin-left: 0; }
}
`

/** 整宽放一条片子：画面、一句大字、一句小字、看整片（/features、/pricing、/skills、/prompts 共用）。 */
export const filmShowcaseCss = `${filmFrameCss}
.film-showcase-copy { margin-top: var(--space-4); display: grid; gap: var(--space-2); }
.film-showcase-copy .body { margin-top: 0; }
.film-showcase .actions { margin-top: var(--space-2); }
.film-disclosure { font: var(--type-caption); color: var(--fg-secondary); }
.film-earth-credits { margin-top: var(--space-3); }
.film-earth-credits summary { color: var(--fg-primary); }
.film-earth-credits ul { margin-top: var(--space-2); padding-left: var(--space-4); display: grid; gap: var(--space-1); }
.film-earth-credits p { margin-top: var(--space-2); }
.film-earth-credits a { color: var(--accent); }
`

/** 首页：首屏大字、整宽放大的几步、在线演示、二维码。 */
export const homeCss = `${baseCss}${filmShowcaseCss}${priceCss}
.home-hero .platforms { margin-top: var(--space-3); }
.home-hero #film { margin-top: var(--space-5); }
.block > .wrap > article .body { margin-top: 0; }
.card-grid .stack .body { margin-top: 0; }
.block :not(.stack) > .body + .actions { margin-top: var(--space-4); }
.block .reading:has(> figure) { align-items: center; }
.closing .actions { margin-top: var(--space-4); }
.live-slot { position: relative; aspect-ratio: 16 / 9; }
.live-slot img { width: 100%; height: 100%; object-fit: cover; }
[data-live-demo] > iframe.live-demo { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; opacity: 0; transition: opacity 400ms; }
[data-live-demo] > iframe.live-demo.ready { opacity: 1; }
.community > p { color: var(--fg-secondary); }
.qr-row { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, var(--rail-toc)), 1fr)); gap: var(--space-4); padding: var(--space-4); border: 1px solid var(--border-subtle); border-radius: var(--radius-card); background: var(--bg-surface); }
.qr-card { display: flex; flex-direction: column; align-items: center; gap: var(--space-4); min-width: 0; text-align: center; }
.qr-card img { flex: none; width: calc(var(--space-7) + var(--space-5)); padding: var(--space-2); border-radius: var(--radius-control); background: var(--fg-primary); }
.qr-card figcaption { display: grid; min-width: 0; font: var(--type-caption); color: var(--fg-secondary); overflow-wrap: anywhere; }
.qr-card strong { color: var(--fg-primary); }
.qr-card .qr-lapsed { display: none; }
.qr-row[data-expired="true"] [data-group-qr], .qr-row[data-expired="true"] .qr-card .qr-live { display: none; }
.qr-row[data-expired="true"] .qr-card .qr-lapsed { display: grid; }
`
