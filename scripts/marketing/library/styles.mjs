// 三个库页面的样式：只用官网共用的 token（styles.mjs 的 baseCss），卡片画成 Nomi 画布上的节点；模型详情页采用 v2「作品在前」1280px 同宽版式。
import { baseCss } from '../styles.mjs'

const libraryOnlyCss = `
.lib-hero { padding-block: 44px 12px; }
.lib-hero .hero-actions { margin-top: 32px; display: flex; flex-wrap: wrap; gap: 14px; }
.library-download { display: flex; justify-content: center; padding-bottom: 56px; }
.crumbs ol { list-style: none; margin: 0 0 18px; padding: 0; display: flex; flex-wrap: wrap; gap: 6px; font-family: var(--font-mono, var(--font-ui)); font-size: 12px; letter-spacing: 0.03em; color: var(--ink-4); }
.crumbs li + li::before { content: "/"; margin-right: 6px; color: var(--ink-4); }
.crumbs a { text-decoration: none; color: var(--ink-3); }
.crumbs a:hover { color: var(--ink); }
.lib-title { font-size: clamp(34px, 4.4vw, 56px); }
.group-anchors { margin-top: 28px; display: flex; flex-wrap: wrap; gap: 8px; }
.group-anchors a { display: inline-flex; align-items: center; gap: 8px; padding: 7px 14px; border: 1px solid var(--line); border-radius: 999px; background: var(--paper); font-family: var(--font-ui); font-size: 14px; text-decoration: none; color: var(--ink-2); transition: border-color .16s ease, color .16s ease, background .16s ease; }
.group-anchors a span { font-family: var(--font-mono, var(--font-ui)); font-size: 11px; color: var(--accent); font-variant-numeric: tabular-nums; }
.group-anchors a:hover { border-color: var(--accent); color: var(--ink); background: var(--bg-soft, #1A1A1D); }

.lib-section { padding-block: 40px; }
.section-head { display: flex; align-items: baseline; gap: 12px; }
.section-head h2 { margin: 0; font-size: clamp(24px, 2.6vw, 32px); }
.card-grid { margin-top: 26px; display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 28px 22px; }
.card-grid.compact { grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 22px 16px; }
.measure { max-width: 760px; }

/* 节点卡：标题在框外左上，框左右各一个连接点（暗房工作台节点质感）。 */
.lib-card { display: flex; flex-direction: column; min-width: 0; }
.lib-card .node-title { margin: 0 0 6px 2px; min-height: 18px; font-family: var(--font-mono, var(--font-ui)); font-size: 11px; letter-spacing: 0.04em; color: var(--ink-4); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.card-frame { position: relative; flex: 1; display: flex; flex-direction: column; background: var(--paper); border: 1px solid var(--line); border-radius: var(--radius); box-shadow: var(--shadow-node); text-decoration: none; color: inherit; transition: border-color .18s ease, box-shadow .18s ease, transform .18s ease; }
.card-frame::before, .card-frame::after { content: ""; position: absolute; top: 50%; width: 9px; height: 9px; margin-top: -4.5px; border-radius: 50%; background: var(--paper); border: 1px solid var(--ink-4); transition: border-color .18s ease, background .18s ease; }
.card-frame::before { left: -5px; }
.card-frame::after { right: -5px; }
a.card-frame:hover { border-color: var(--accent); box-shadow: var(--shadow-node), 0 0 36px rgba(125, 180, 255, 0.12); transform: translateY(-1px); }
a.card-frame:hover::before, a.card-frame:hover::after { border-color: var(--accent); background: var(--accent); }
a.card-frame:hover h3 { color: var(--accent); }
.card-media { aspect-ratio: 16 / 9; max-width: 100%; overflow: hidden; border-radius: calc(var(--radius) - 1px) calc(var(--radius) - 1px) 0 0; background: var(--line-soft); }
.card-media img { width: 100%; height: 100%; object-fit: cover; }
.card-body { flex: 1; padding: 14px 16px 16px; display: flex; flex-direction: column; gap: 6px; }
.card-body h3 { margin: 0; font-size: 18px; font-weight: 700; line-height: 1.35; }
html[lang="en"] .card-body h3 { font-family: var(--font-ui); font-weight: 600; }
.card-subtitle { margin: 0; font-size: 13px; color: var(--ink-4); }
.card-text { margin: 0; font-size: 14px; color: var(--ink-3); line-height: 1.6; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }
.chips { list-style: none; margin: 4px 0 0; padding: 0; display: flex; flex-wrap: wrap; gap: 6px; }
.chips li { font-family: var(--font-mono, var(--font-ui)); font-size: 11px; line-height: 1.5; padding: 2px 9px; border-radius: 999px; background: var(--accent-soft); color: var(--accent); }
.card-meta { margin: auto 0 0; white-space: pre-line; padding-top: 8px; font-family: var(--font-mono, var(--font-ui)); font-size: 11px; color: var(--ink-4); }

/* 能力参数行（对比页与模型页「详细介绍」共用） */
.spec-head { margin: 0 0 8px; font-family: var(--font-mono, var(--font-ui)); font-size: 11px; font-weight: 500; letter-spacing: 0.08em; text-transform: uppercase; color: var(--accent); }
.spec-rows { margin: 0; }
.spec-rows div { display: grid; grid-template-columns: 7.5em minmax(0, 1fr); gap: 12px; padding: 10px 0; border-top: 1px solid var(--line-soft); }
.spec-rows div:first-child { border-top: 0; }
.spec-rows dt { font-size: 14px; color: var(--ink-3); }
.spec-rows dd { margin: 0; display: flex; flex-wrap: wrap; row-gap: 2px; font-size: 14px; color: var(--ink); font-variant-numeric: tabular-nums; }
.spec-rows dd span { max-width: 100%; }
.spec-rows dd span:not(:last-child)::after { content: "·"; margin: 0 7px; color: var(--ink-4); }

/* 正文排版：技能正文与模型页收起的「详细介绍」共用。 */
.prose-wrap { max-width: 760px; }
.prose { font-size: 17px; line-height: 1.8; color: var(--ink-2); min-width: 0; }
.prose h2 { margin: 40px 0 12px; font-size: 26px; line-height: 1.3; color: var(--ink); }
.prose h2:first-child { margin-top: 0; }
.prose h3 { margin: 28px 0 8px; font-size: 19px; color: var(--ink); }
.prose h4 { margin: 20px 0 6px; font-size: 17px; color: var(--ink); }
.prose p, .prose ul, .prose ol { margin: 12px 0 0; }
.prose ul, .prose ol { padding-left: 1.3em; }
.prose li + li { margin-top: 6px; }
.prose strong { color: var(--ink); }
.prose a { color: var(--accent); }
.prose code { font-family: var(--font-mono); font-size: 0.88em; background: var(--line-soft); padding: 1px 5px; border-radius: 5px; overflow-wrap: anywhere; }
.prose pre { margin: 16px 0 0; background: var(--paper); border: 1px solid var(--line); border-radius: var(--radius); padding: 14px 16px; overflow-x: auto; font-size: 14px; line-height: 1.7; white-space: pre-wrap; overflow-wrap: anywhere; }
.prose pre code { background: none; padding: 0; font-size: inherit; }
.prose table { display: block; width: 100%; overflow-x: auto; border-collapse: collapse; margin-top: 16px; font-size: 15px; }
.prose th, .prose td { border-bottom: 1px solid var(--line); padding: 8px 10px; text-align: left; vertical-align: top; }
/* 四列以上的表：字多的列最多按 36 个字宽抢列宽，不把第一列挤到折不折行全看字体。手机上不套。 */
@media (min-width: 761px) { .prose td:first-child:nth-last-child(n+4) ~ td { max-width: 36em; } }
.prose th { color: var(--ink); font-weight: 700; }
.prose blockquote { margin: 16px 0 0; padding: 2px 0 2px 16px; border-left: 3px solid var(--accent); color: var(--ink-3); }
.prose hr { border: 0; border-top: 1px solid var(--line); margin: 28px 0; }
.prose .prompt-block { margin-top: 12px; }
.prose pre.prompt-text { margin: 0; padding: 14px 16px 44px; background: var(--ground); border-color: var(--line); max-height: none; font-size: 14px; }

/* 技能页：左侧目录吸顶，右侧正文。 */
.skill-hero { padding-bottom: 0; }
.hero-chips { margin-top: 18px; }
.skill-use { padding-block: 28px 8px; }
.use-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
@media (max-width: 760px) { .use-grid { grid-template-columns: 1fr; } }
.use-box { background: var(--paper); border: 1px solid var(--line); border-radius: var(--radius); padding: 16px 18px; }
.use-box h2 { margin: 0; font-family: var(--font-ui); font-size: 15px; font-weight: 600; letter-spacing: 0; }
.use-box p { margin: 6px 0 0; font-size: 15px; color: var(--ink-2); }
.skill-preview { margin: 24px 0 0; }
.skill-preview img { width: 100%; height: auto; border-radius: var(--radius); border: 1px solid var(--line); box-shadow: 0 20px 48px rgba(0, 0, 0, 0.45), 0 0 60px rgba(125, 180, 255, 0.07); }
.skill-preview.compact-preview { max-width: 680px; }
.skill-preview .attribution { margin: 8px 0 0; background: none; border: 0; border-radius: 0; padding: 0; font-size: 13px; line-height: 1.6; color: var(--ink-3); }
.skill-body { padding-block: 32px; }
.skill-layout { display: grid; grid-template-columns: 220px minmax(0, 760px); gap: 48px; justify-content: start; }
.skill-layout.no-toc { grid-template-columns: minmax(0, 760px); }
@media (max-width: 960px) { .skill-layout { grid-template-columns: minmax(0, 1fr); gap: 20px; } }
.skill-main { min-width: 0; }
.skill-main .attribution { margin-top: 36px; }
.toc { font-family: var(--font-ui); font-size: 13px; }
@media (min-width: 961px) { .toc { position: sticky; top: calc(var(--header-stuck) + 16px); align-self: start; } }
.toc p { margin: 0 0 8px; font-weight: 600; color: var(--ink-3); }
.toc ol { list-style: none; margin: 0; padding: 0; border-left: 1px solid var(--line); }
.toc li a { display: block; padding: 4px 0 4px 12px; color: var(--ink-3); text-decoration: none; line-height: 1.5; }
.toc li a:hover { color: var(--ink); }

/* 效果、表情预设、合集：一条一块，可复制。 */
.effect-list { padding-block: 28px; }
.effect-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 20px; margin-top: 18px; }
.effect-entry { display: flex; flex-direction: column; min-width: 0; background: var(--paper); border: 1px solid var(--line); border-radius: var(--radius); overflow: hidden; }
.effect-entry:target { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
.effect-media { aspect-ratio: 16 / 9; max-width: 100%; background: var(--line-soft); }
.effect-media.square { aspect-ratio: 1 / 1; }
.effect-media img { width: 100%; height: 100%; object-fit: cover; }
.effect-body { flex: 1; padding: 14px 16px 16px; display: flex; flex-direction: column; gap: 8px; }
.effect-body h3 { margin: 0; font-size: 17px; font-weight: 700; line-height: 1.4; }
.alt-name { margin-left: 6px; font-family: var(--font-ui); font-size: 13px; font-weight: 400; color: var(--ink-4); }
.effect-summary { margin: 0; font-size: 14px; color: var(--ink-3); }
.prompt-block { position: relative; margin-top: auto; }
.prompt-text { margin: 0; padding: 12px 14px 40px; background: var(--ground); border: 1px solid var(--line-soft); border-radius: 8px; font-family: var(--font-mono); font-size: 13px; line-height: 1.65; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--ink-2); max-height: 280px; overflow: auto; }
.slot { background: var(--accent-soft); color: var(--accent); border-radius: 4px; padding: 0 3px; }
.copy-button { position: absolute; right: 8px; bottom: 8px; margin-top: 0; }
.effect-open { align-self: flex-start; margin-top: 4px; font-family: var(--font-ui); font-size: 13px; font-weight: 500; color: var(--accent); text-decoration: none; }
.effect-open:hover { text-decoration: underline; }
.collection-list { display: grid; gap: 18px; margin-top: 24px; }
.collection-entry h3 { margin: 0 0 8px; font-size: 16px; line-height: 1.4; }

/* 出处与许可证。 */
.attribution { margin-top: 20px; background: var(--paper); border: 1px solid var(--line); border-radius: var(--radius); padding: 14px 18px; font-size: 14px; }
.attribution dl { margin: 0; display: grid; gap: 6px; }
.attribution dl div { display: grid; grid-template-columns: 8em minmax(0, 1fr); gap: 12px; }
@media (max-width: 560px) { .attribution dl div { grid-template-columns: 1fr; gap: 0; } }
.attribution dt { color: var(--ink-4); }
.attribution dd { margin: 0; color: var(--ink-2); overflow-wrap: anywhere; }
.attribution a { color: var(--accent); }
aside.attribution > a { display: inline-block; margin-top: 10px; font-family: var(--font-ui); font-size: 13px; }
.license-text { margin-top: 10px; }
.license-text summary { cursor: pointer; font-family: var(--font-ui); font-size: 13px; color: var(--ink-3); }
.license-text pre { margin: 8px 0 0; max-height: 240px; overflow: auto; font-size: 12px; white-space: pre-wrap; background: var(--ground); padding: 10px 12px; border-radius: 8px; }

/* 对比页矩阵 */
.compare-picks { margin-top: 24px; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; }
@media (max-width: 960px) { .compare-picks { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 640px) { .compare-picks { grid-template-columns: 1fr; } }
.compare-pick { display: flex; flex-direction: column; gap: 8px; padding: 18px; background: var(--paper); border: 1px solid var(--line); border-radius: var(--radius); text-decoration: none; color: inherit; transition: border-color .16s ease, transform .16s ease; }
.compare-pick:hover { border-color: var(--accent); transform: translateY(-1px); }
.compare-pick-tag { margin: 0; font-family: var(--font-mono, var(--font-ui)); font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; color: var(--accent); }
.compare-pick h3 { margin: 0; font-size: 18px; line-height: 1.35; color: var(--ink); }
.compare-pick p { margin: 0; font-size: 14px; line-height: 1.6; color: var(--ink-2); }
.compare-pick-open { margin-top: auto; padding-top: 6px; font-size: 13px; font-weight: 500; color: var(--accent); }

.compare-table-wrap { margin-top: 20px; overflow-x: auto; border: 1px solid var(--line); border-radius: var(--radius-lg); background: var(--paper); }
.compare-matrix { width: 100%; min-width: 820px; border-collapse: collapse; text-align: left; font-size: 14px; }
.compare-matrix th, .compare-matrix td { padding: 14px 16px; border-bottom: 1px solid var(--line-soft); vertical-align: top; line-height: 1.55; }
.compare-matrix tbody tr:last-child th, .compare-matrix tbody tr:last-child td { border-bottom: 0; }
.compare-matrix thead th { font-family: var(--font-mono, var(--font-ui)); font-size: 11px; letter-spacing: 0.06em; text-transform: uppercase; color: var(--ink-3); background: var(--ground); }
.compare-matrix tbody th { font-weight: 600; color: var(--ink); min-width: 150px; }
.compare-matrix tbody th a { color: var(--accent); text-decoration: none; }
.compare-matrix tbody th a:hover { text-decoration: underline; }
.compare-tier { display: block; margin-top: 3px; font-family: var(--font-mono, var(--font-ui)); font-size: 11px; font-weight: 400; color: var(--ink-4); }
.compare-faq-list { margin-top: 22px; }
@media (max-width: 720px) {
  .cmp-wrap { overflow: visible; }
  .cmp-wrap .cmp-table, .cmp-wrap .cmp-table tbody, .cmp-wrap .cmp-table tr, .cmp-wrap .cmp-table th, .cmp-wrap .cmp-table td { display: block; width: auto; min-width: 0; }
  .cmp-wrap .cmp-table thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  .cmp-wrap .cmp-table tr { padding: 16px; border-bottom: 1px solid var(--line); }
  .cmp-wrap .cmp-table tbody tr:last-child { border-bottom: 0; }
  .cmp-wrap .cmp-table th, .cmp-wrap .cmp-table td { padding: 0; border: 0; overflow-wrap: anywhere; }
  .cmp-wrap .cmp-table th { margin-bottom: 8px; font-weight: 600; color: var(--ink); }
  .cmp-wrap .cmp-table td + td { margin-top: 10px; }
  .cmp-wrap .cmp-table td::before { content: attr(data-label); font-weight: 600; color: var(--ink); }
  .cmp-wrap .cmp-table td > strong { display: inline; }
}
.compare-faq-list .faq-item { border-top: 1px solid var(--line); padding-block: 16px; }
.compare-faq-list .faq-item:last-child { border-bottom: 1px solid var(--line); }
.compare-faq-list .faq-item summary { cursor: pointer; font-weight: 600; font-size: 17px; line-height: 1.5; list-style: none; display: flex; justify-content: space-between; align-items: baseline; gap: 16px; color: var(--ink); }
.compare-faq-list .faq-item summary::-webkit-details-marker { display: none; }
.compare-faq-list .faq-item summary::after { content: "+"; font-family: var(--font-mono, var(--font-ui)); font-weight: 500; color: var(--accent); flex-shrink: 0; }
.compare-faq-list .faq-item[open] summary::after { content: "–"; }
.compare-faq-list .faq-item p { margin: 10px 0 0; color: var(--ink-2); font-size: 15px; line-height: 1.75; max-width: 56em; }

/* 模型详情页 v2（方案 A「作品在前」）：与顶栏同宽 1280px，88px 节律 */
.mp-shell { width: 100%; max-width: 1280px; margin: 0 auto; padding: 8px 32px 0; display: flex; flex-direction: column; gap: 88px; }
.mp-anchor-alias { position: relative; display: block; height: 0; overflow: hidden; scroll-margin-top: 68px; }
.mp-top { display: flex; flex-direction: column; gap: 36px; min-width: 0; }
.mp-hero { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 22px 48px; align-items: center; }
.mp-hero.is-band { grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr); align-items: end; }
.mp-hero.is-text-only { grid-template-columns: minmax(0, 760px); }
.mp-hero.is-single .mp-hero-copy { grid-column: 1; grid-row: 1; align-self: end; }
.mp-hero.is-single .mp-hero-aside { grid-column: 1; grid-row: 2; align-self: start; }
.mp-hero.is-single .mp-works { grid-column: 2; grid-row: 1 / span 2; }
.mp-hero-copy, .mp-hero-aside { display: flex; flex-direction: column; gap: 20px; min-width: 0; }
.mp-hero-topmeta { display: flex; flex-direction: column; gap: 6px; }
.mp-hero-topmeta .crumbs ol { margin: 0; }
.mp-maker-line { margin: 0; font-size: 14px; color: var(--ink-3); line-height: 1.5; }
.mp-h1 { margin: 0; font-family: var(--font-serif); font-weight: 700; font-size: 68px; line-height: 1.05; letter-spacing: -0.01em; overflow-wrap: anywhere; }
.mp-lede { margin: 0; font-size: 20px; color: #d8d3c9; line-height: 1.55; max-width: 28em; }
.mp-stats { display: flex; gap: 36px; flex-wrap: wrap; }
.mp-stat { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.mp-stat-val { font-size: 26px; font-weight: 600; line-height: 1.25; letter-spacing: -0.01em; font-variant-numeric: tabular-nums; color: var(--ink); }
.mp-stat-lbl { font-size: 14px; color: var(--ink-3); line-height: 1.4; }
.mp-actions { display: flex; gap: 12px; flex-wrap: wrap; }
.mp-pill { display: inline-flex; align-items: center; justify-content: center; font-size: 15px; line-height: 1.2; border-radius: 999px; text-decoration: none; white-space: nowrap; cursor: pointer; transition: border-color .15s ease, background-color .15s ease, color .15s ease; }
.mp-pill.is-primary { background: var(--ink); color: var(--ground); font-weight: 600; padding: 12px 22px; border: 1px solid transparent; }
.mp-pill.is-primary:hover { background: #ffffff; color: var(--ground); }
.mp-pill.is-quiet { border: 1px solid var(--line-strong); color: var(--ink); font-weight: 500; padding: 11px 20px; background: transparent; }
.mp-pill.is-quiet:hover { border-color: var(--accent); color: var(--ink); }

.mp-toc { position: sticky; top: var(--header-stuck); z-index: 12; background: rgba(11, 11, 12, 0.94); backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px); margin: -48px 0; display: flex; gap: 8px; overflow-x: auto; padding: 10px 0; border-top: 1px solid var(--line); border-bottom: 1px solid var(--line); font-size: 15px; scrollbar-width: none; }
.mp-toc::-webkit-scrollbar { display: none; }
.mp-toc a { flex: 0 0 auto; padding: 6px 14px; border-radius: 999px; text-decoration: none; color: var(--ink-2); background: transparent; line-height: 1.35; transition: background .15s ease, color .15s ease; }
.mp-toc a:first-child { color: var(--ground); background: var(--ink); font-weight: 500; }
.mp-toc a:hover { color: var(--ink); }
.mp-toc a:first-child:hover { color: var(--ground); }

.mp-sec { display: flex; flex-direction: column; gap: 24px; min-width: 0; scroll-margin-top: 68px; }
.mp-sec-head { display: flex; align-items: baseline; gap: 16px; flex-wrap: wrap; }
.mp-sec-head h2 { margin: 0; font-family: var(--font-serif); font-weight: 700; font-size: 34px; line-height: 1.25; scroll-margin-top: 68px; }
.mp-sec-more { margin-left: auto; font-size: 15px; color: var(--ink-2); text-decoration: none; }
.mp-sec-more:hover { color: var(--accent); }
.mp-sec-links { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 16px; margin-left: auto; }
.mp-sec-foot { margin: 0; font-size: 13px; color: var(--ink-3); line-height: 1.6; }

/* 作品墙：转存的静音循环短片，6 列网格，每行条数由条数算（clips.mjs wallRowCounts），不留空格 */
.mp-works { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
.mp-works > h2 { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.mp-wall { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 16px; }
.mp-clip { position: relative; display: block; min-width: 0; margin: 0; padding: 0; border: 1px solid var(--line); border-radius: 12px; overflow: hidden; background: #1b1b1e; cursor: pointer; aspect-ratio: 16 / 9; grid-column: span 2; color: inherit; }
.mp-clip.is-span-3 { grid-column: span 3; }
.mp-clip.is-span-2 { grid-column: span 2; }
.mp-works.is-single .mp-clip { border-radius: 16px; width: 100%; }
.mp-clip:hover { border-color: var(--line-strong); }
.mp-clip:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.mp-clip video { width: 100%; height: 100%; display: block; object-fit: cover; pointer-events: none; }
.mp-clip-chip { position: absolute; left: 10px; bottom: 10px; max-width: calc(100% - 20px); box-sizing: border-box; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 500 12px/1.3 var(--font-ui); color: var(--ink); background: rgba(11, 11, 12, 0.74); border: 1px solid var(--line-strong); border-radius: 999px; padding: 3px 10px; }

/* 点开：页面内原生 dialog；片子宽不超过源宽 1.25 倍（--mp-clip-w 由脚本按源宽算） */
body.mp-lock { overflow: hidden; }
.mp-clip-dialog { position: fixed; padding: 0; margin: auto; width: min(calc(var(--mp-clip-w, 960px) + 300px), calc(100vw - 64px)); max-width: none; max-height: calc(100vh - 64px); border: 1px solid var(--line); border-radius: 16px; background: var(--ground); color: var(--ink); overflow: hidden; box-shadow: 0 30px 90px rgba(0, 0, 0, 0.6); }
.mp-clip-dialog[open] { display: grid; grid-template-columns: minmax(0, 1fr) 300px; }
.mp-clip-dialog::backdrop { background: rgba(0, 0, 0, 0.6); }
.mp-clip-stage { display: flex; align-items: center; justify-content: center; min-width: 0; background: #1b1b1e; }
.mp-clip-stage video { width: 100%; aspect-ratio: var(--mp-clip-ratio, 16 / 9); object-fit: contain; display: block; }
.mp-clip-info { position: relative; display: flex; flex-direction: column; gap: 10px; min-width: 0; padding: 76px 22px 22px; border-left: 1px solid var(--line); }
.mp-clip-close { position: absolute; right: 14px; top: 14px; }
.mp-clip-btn { width: 44px; height: 44px; display: inline-flex; align-items: center; justify-content: center; padding: 0; border-radius: 999px; border: 1px solid var(--line-strong); background: transparent; color: var(--ink); cursor: pointer; }
.mp-clip-btn:hover { border-color: var(--accent); }
.mp-clip-author { margin: 0; font-size: 17px; font-weight: 600; line-height: 1.35; color: var(--ink); text-wrap: balance; overflow-wrap: anywhere; }
.mp-clip-meta { margin: 0; font-size: 14px; line-height: 1.5; color: var(--ink-2); }
.mp-clip-range { margin: 0; font-family: var(--font-mono); font-size: 13px; line-height: 1.6; color: var(--ink-3); }
.mp-clip-actions { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 6px; }
.mp-clip-nav { margin-top: auto; display: flex; align-items: center; gap: 8px; }
.mp-clip-count { margin-left: 6px; font-family: var(--font-mono); font-size: 13px; color: var(--ink-3); font-variant-numeric: tabular-nums; }

/* 分数和价钱：双尺寸 SVG + 收起的对比表 */
.mp-charts-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 480px), 1fr)); gap: 24px; }
.mp-chart-card { margin: 0; padding: 22px 24px 18px; border: 1px solid var(--line); border-radius: 16px; background: var(--paper); display: flex; flex-direction: column; gap: 10px; min-width: 0; }
.mp-chart-cap { display: flex; flex-direction: column; gap: 2px; }
.mp-chart-title { font-size: 17px; font-weight: 600; color: var(--ink); line-height: 1.35; }
.mp-chart-sub { font-size: 14px; color: var(--ink-3); line-height: 1.45; }
.mp-svg { width: 100%; height: auto; display: block; }
.c-narrow { display: none; }

.mp-details-box { border: 1px solid var(--line); border-radius: 14px; padding: 0 20px; background: transparent; min-width: 0; }
.mp-details-box > summary { cursor: pointer; padding: 14px 0; font-weight: 600; font-size: 16px; color: var(--ink); list-style: none; display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.mp-details-box > summary::-webkit-details-marker { display: none; }
.mp-details-box > summary::after { content: "+"; font-family: var(--font-mono); font-weight: 500; color: var(--ink-3); flex-shrink: 0; }
.mp-details-box[open] > summary::after { content: "–"; }
.mp-details-body { padding: 4px 0 20px; display: flex; flex-direction: column; gap: 16px; min-width: 0; }

.mp-table-wrap { overflow-x: auto; border: 1px solid var(--line); border-radius: 14px; }
.mp-table { width: 100%; border-collapse: collapse; font-size: 15px; line-height: 1.45; font-variant-numeric: tabular-nums; }
.mp-compare-table { min-width: 540px; }
.mp-table thead tr { background: var(--paper); }
.mp-table th, .mp-table td { padding: 11px 16px; text-align: left; border-bottom: 1px solid var(--line); vertical-align: top; }
.mp-table thead th, .mp-table thead td { font-weight: 500; color: var(--ink-3); }
.mp-table tbody th { font-weight: 500; color: var(--ink); }
.mp-table tbody tr:last-child th, .mp-table tbody tr:last-child td { border-bottom: 0; }
.mp-table th.is-cur-head { color: var(--ink); font-weight: 600; background: #111821; box-shadow: inset 0 2px 0 var(--accent); }
.mp-table td.is-cur { background: #111821; }
.mp-table td.is-best { color: var(--accent); font-weight: 600; }
.mp-table thead th a { color: var(--ink-2); }
.mp-table thead th a:hover { color: var(--accent); }

/* 提示词怎么写 + 多少钱与要注意 */
.mp-col-stack { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
.mp-tips-list { margin: 0; padding: 0; list-style: none; border-top: 1px solid var(--line); }
.mp-tips-list li { display: flex; flex-direction: column; gap: 3px; padding: 14px 0; border-bottom: 1px solid var(--line); }
.mp-tip-lead { font-weight: 600; color: var(--ink); font-size: 16px; line-height: 1.45; }
.mp-tip-desc { color: var(--ink-2); font-size: 15px; line-height: 1.6; }
.mp-tip-desc code, .mp-tip-lead code { font-family: var(--font-mono); font-size: 0.9em; background: var(--line-soft); padding: 1px 5px; border-radius: 5px; }
.mp-prompt-card { padding: 22px 24px; border-radius: 16px; background: var(--paper); border: 1px solid var(--line); display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.mp-prompt-title { margin: 0; font-weight: 600; font-size: 16px; color: var(--ink); line-height: 1.45; }
.mp-prompt-meta { font-weight: 400; font-size: 14px; color: var(--ink-3); }
.mp-prompt-code { margin: 0; padding: 0; background: transparent; border: 0; border-radius: 0; max-height: none; font-family: var(--font-mono); font-size: 13px; line-height: 1.7; color: #d8d3c9; white-space: pre-wrap; overflow-wrap: anywhere; }
.mp-prompt-actions { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; }
.mp-btn-copy { font: 600 14px var(--font-ui); color: var(--ground); background: var(--ink); border: 0; border-radius: 999px; padding: 8px 16px; cursor: pointer; }
.mp-btn-copy:hover { background: #ffffff; }
.mp-btn-copy .copy-done { display: none; }
.mp-btn-copy[data-copied] .copy-idle { display: none; }
.mp-btn-copy[data-copied] .copy-done { display: inline; color: var(--ground); }
.mp-btn-open { font-size: 14px; font-weight: 500; border: 1px solid var(--line-strong); border-radius: 999px; padding: 7px 15px; text-decoration: none; color: var(--ink); }
.mp-btn-open:hover { border-color: var(--accent); color: var(--ink); }
.mp-more-prompts { display: grid; gap: 14px; }

.mp-price-col { display: flex; flex-direction: column; gap: 16px; min-width: 0; }
.mp-vendor-head { margin: 0; font-size: 15px; font-weight: 600; color: var(--ink-2); }
.mp-caution-col { display: flex; flex-direction: column; gap: 12px; min-width: 0; padding-top: 56px; }
.mp-caution-col.is-standalone { padding-top: 0; max-width: 760px; }
.mp-caution-head { margin: 0; font-weight: 600; font-size: 17px; color: var(--ink); }
.mp-caution-list { margin: 0; padding-left: 20px; display: flex; flex-direction: column; gap: 8px; color: #d8d3c9; font-size: 15px; line-height: 1.65; }

/* 常见问题双列 */
.mp-faq-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 480px), 1fr)); gap: 0 40px; }
.mp-faq-item { border-bottom: 1px solid var(--line); padding: 4px 0 12px; }
.mp-faq-item summary { cursor: pointer; font-weight: 600; font-size: 16px; padding: 10px 0; color: var(--ink); list-style: none; display: flex; justify-content: space-between; align-items: baseline; gap: 12px; }
.mp-faq-item summary::-webkit-details-marker { display: none; }
.mp-faq-item summary::after { content: "+"; font-family: var(--font-mono); font-weight: 500; color: var(--ink-3); flex-shrink: 0; }
.mp-faq-item[open] summary::after { content: "–"; }
.mp-faq-item p { margin: 4px 0 0; color: #d8d3c9; font-size: 15px; line-height: 1.65; }

/* 页底下载横条 + 一行出处 + 手机底栏 */
.mp-band { margin-top: 88px; border-top: 1px solid var(--line); background: var(--paper); }
.mp-band-inner { max-width: 1280px; margin: 0 auto; padding: 56px 32px 36px; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 440px), 1fr)); gap: 32px; align-items: center; }
.mp-band-copy { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
.mp-band-title { margin: 0; font-family: var(--font-serif); font-weight: 700; font-size: 32px; line-height: 1.3; color: var(--ink); }
.mp-band-sub { margin: 0; color: var(--ink-2); font-size: 16px; line-height: 1.6; }
.mp-band-actions { display: flex; gap: 12px; flex-wrap: wrap; justify-content: flex-start; }
.mp-sources { max-width: 1280px; margin: 0 auto; padding: 0 32px 32px; overflow-wrap: anywhere; }
.mp-sources .attribution { margin: 0; background: none; border: 0; border-radius: 0; padding: 0; font-size: 13px; line-height: 1.6; color: var(--ink-3); }
.mp-sources .attribution a { color: var(--ink-2); }

.mp-phonebar { display: none; position: fixed; left: 0; right: 0; bottom: 0; z-index: 15; gap: 10px; padding: 10px 16px calc(10px + env(safe-area-inset-bottom, 0px)); background: rgba(11, 11, 12, 0.94); backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px); border-top: 1px solid var(--line); opacity: 0; pointer-events: none; transform: translateY(100%); transition: opacity .18s ease, transform .18s ease; }
.mp-phonebar.is-stuck { opacity: 1; pointer-events: auto; transform: translateY(0); }
.mp-phonebar .mp-phone-dl { flex: 1; text-align: center; background: var(--ink); color: var(--ground); font-weight: 600; font-size: 15px; padding: 11px 14px; border-radius: 999px; text-decoration: none; }
.mp-phonebar .mp-phone-gh { flex: 0 0 auto; text-align: center; border: 1px solid var(--line-strong); color: var(--ink); font-size: 14px; font-weight: 500; padding: 10px 16px; border-radius: 999px; text-decoration: none; }

@media (max-width: 960px) {
  .mp-hero, .mp-hero.is-band { grid-template-columns: 1fr; gap: 28px; align-items: start; }
  .mp-hero.is-single .mp-hero-copy, .mp-hero.is-single .mp-hero-aside, .mp-hero.is-single .mp-works { grid-column: 1; grid-row: auto; }
  .mp-caution-col { padding-top: 0; }
}
@media (max-width: 640px) {
  .mp-shell { gap: 56px; }
  .mp-hero.is-single .mp-works { order: -1; }
  .mp-wall { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
  .mp-clip, .mp-clip.is-span-2, .mp-clip.is-span-3 { grid-column: auto; }
  .mp-clip:first-child:nth-last-child(odd) { grid-column: 1 / -1; }
  .mp-clip-dialog { width: 100vw; height: 100dvh; max-height: none; border-radius: 0; border: 0; }
  .mp-clip-dialog[open] { display: flex; flex-direction: column; }
  .mp-clip-stage { order: 1; }
  .mp-clip-info { position: static; order: 2; border-left: 0; padding: 18px 20px 20px; flex: 1; }
  .mp-clip-close { position: absolute; right: 12px; top: 12px; z-index: 2; }
  .mp-clip-close .mp-clip-btn { background: rgba(11, 11, 12, 0.72); }
  .mp-h1 { font-size: 44px; }
  .mp-lede { font-size: 18px; }
  .mp-stats { gap: 18px 24px; }
  .mp-stat-val { font-size: 22px; }
  .mp-toc { margin: -28px 0; }
  .mp-sec-head h2 { font-size: 28px; }
  .mp-chart-card { padding: 18px 16px 14px; }
  .c-wide { display: none; }
  .c-narrow { display: block; }
  .mp-prompt-card { padding: 18px 16px; }
  .mp-details-box { padding: 0 14px; }
  .mp-band { margin-top: 56px; }
  .mp-band-inner { padding-block: 40px 24px; gap: 20px; }
  .mp-band-title { font-size: 26px; }
  .mp-sources { padding-bottom: 24px; }
  .mp-phonebar { display: flex; }
}
@media (max-width: 560px) {
  .mp-shell { padding-inline: 20px; }
  .mp-band-inner { padding-inline: 20px; }
  .mp-sources { padding-inline: 20px; }
}
`

const skillAndPromptOnlyCss = `
.group-anchors a.is-active { border-color: var(--ink); background: var(--ink); color: var(--ground); font-weight: 600; }
.group-anchors a.is-active span { color: var(--ground); }
.skill-stage-bar { position: sticky; top: var(--header-stuck); z-index: 12; background: rgba(11, 11, 12, 0.94); backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px); border-top: 1px solid var(--line); border-bottom: 1px solid var(--line); padding-block: 12px; }
.skill-stage-bar .group-anchors { margin-top: 0; }
.stage-count { font-family: var(--font-mono, var(--font-ui)); font-size: 15px; color: var(--ink-3); font-variant-numeric: tabular-nums; }
.stage-intro { margin: 8px 0 0; font-size: 15px; color: var(--ink-3); line-height: 1.6; max-width: 48em; }
.prompt-explain { margin: 0 0 10px; font-size: 15px; color: var(--ink-2); line-height: 1.65; }
.skill-lang-links { margin-top: 14px; font-size: 15px; }
`

const skillRefsAndFoldCss = `
.card-grid[data-folded="true"] > .lib-card:nth-child(n+7) { display: none; }
.stage-more-wrap { margin-top: 24px; }
.stage-more { min-height: 44px; padding-inline: 22px; transition: border-color .16s ease, color .16s ease, transform .1s ease; }
.stage-more:active { transform: scale(0.98); }

/* 技能页「里面的资料」：左侧吸顶分组目录（手机端收成下拉），右侧正文与文档页同宽同字号（760px / 17px）。 */
.skill-refs { padding-block: 44px; border-top: 1px solid var(--line); }
.ref-mobile-bar { display: none; margin-top: 18px; min-width: 0; max-width: 100%; }
.ref-select { display: block; width: 100%; max-width: 100%; min-width: 0; min-height: 44px; padding: 10px 14px; border: 1px solid var(--line-strong); border-radius: 10px; background: var(--paper); color: var(--ink); font: 500 15px/1.4 var(--font-ui); text-overflow: ellipsis; }
.ref-reader { margin-top: 24px; display: grid; grid-template-columns: 272px minmax(0, 760px); gap: 40px; align-items: start; justify-content: start; }
.ref-toc { position: sticky; top: calc(var(--header-stuck) + 16px); max-height: calc(100vh - var(--header-stuck) - 40px); overflow-y: auto; padding-right: 12px; border-right: 1px solid var(--line); }
.ref-group + .ref-group { margin-top: 18px; padding-top: 14px; border-top: 1px solid var(--line-soft); }
.ref-group-title { margin: 0 0 8px; font-size: 15px; font-weight: 600; color: var(--ink); line-height: 1.4; }
.ref-toc ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
.ref-toc li { scroll-margin-top: calc(var(--header-stuck) + 16px); }
.ref-toc-link { display: block; padding: 7px 10px; border-radius: 8px; font-size: 14px; line-height: 1.45; color: var(--ink-3); text-decoration: none; overflow-wrap: anywhere; transition: background .15s ease, color .15s ease; }
.ref-toc-link:hover { color: var(--ink); background: var(--line-soft); }
.ref-toc-link.is-active { color: var(--ink); background: var(--paper); font-weight: 600; box-shadow: inset 2px 0 0 var(--accent); }
.ref-pane { min-width: 0; max-width: 760px; scroll-margin-top: calc(var(--header-stuck) + 16px); }
.ref-pane-head { padding-bottom: 14px; border-bottom: 1px solid var(--line); }
.ref-pane-title { margin: 0; font-size: clamp(22px, 2.4vw, 28px); line-height: 1.3; color: var(--ink); }
.skill-refs-single .ref-pane-title { margin-top: 18px; padding-bottom: 14px; border-bottom: 1px solid var(--line); }
.ref-lang-tag { display: inline-block; margin: 14px 0 0; padding: 2px 10px; border-radius: 999px; border: 1px solid var(--line-strong); font-size: 15px; line-height: 1.5; color: var(--ink-2); }
.ref-pane-body { margin-top: 20px; overflow-wrap: break-word; }
.ref-pane-body[aria-busy="true"] { opacity: 0.55; transition: opacity .15s ease; }
.ref-code-link { text-decoration: none; }
.ref-code-link code { color: var(--accent); border-bottom: 1px dashed rgba(125, 180, 255, 0.45); transition: background .15s ease; }
.ref-code-link:hover code { background: var(--accent-soft); }
@media (max-width: 960px) {
  .ref-mobile-bar { display: block; }
  .ref-reader { grid-template-columns: minmax(0, 1fr); gap: 0; margin-top: 18px; }
  .ref-toc { display: none; }
}
@media (max-width: 760px) {
  .ref-pane-body { font-size: 16px; }
  .ref-pane-body table td, .ref-pane-body table th { min-width: 14em; }
}
`

export function libraryCss() {
  return baseCss + libraryOnlyCss
}

export function skillAndPromptCss() {
  return baseCss + libraryOnlyCss + skillAndPromptOnlyCss
}

export function skillPageCss() {
  return baseCss + libraryOnlyCss + skillAndPromptOnlyCss + skillRefsAndFoldCss
}
