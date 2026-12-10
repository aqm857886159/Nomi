// 三个库页面的样式：只用官网共用的 token（styles.mjs 的 baseCss），卡片画成 Nomi 画布上的节点。页底下载条在 baseCss。
import { baseCss } from '../styles.mjs'

const libraryOnlyCss = `
.lib-hero { padding-block: 44px 12px; }
.crumbs ol { list-style: none; margin: 0 0 18px; padding: 0; display: flex; flex-wrap: wrap; gap: 6px; font-family: var(--font-mono, var(--font-ui)); font-size: 12px; letter-spacing: 0.03em; color: var(--ink-4); }
.crumbs li + li::before { content: "/"; margin-right: 6px; color: var(--ink-4); }
.crumbs a { text-decoration: none; color: var(--ink-3); }
.crumbs a:hover { color: var(--ink); }
.lib-title { font-size: clamp(34px, 4.4vw, 56px); }
.group-anchors { margin-top: 28px; display: flex; flex-wrap: wrap; gap: 8px; }
.group-anchors a { display: inline-flex; align-items: center; gap: 8px; padding: 7px 14px; border: 1px solid var(--line); border-radius: 999px; background: var(--paper); font-family: var(--font-ui); font-size: 14px; text-decoration: none; color: var(--ink-2); transition: border-color .16s ease, color .16s ease, background .16s ease; }
.group-anchors a span { font-family: var(--font-mono, var(--font-ui)); font-size: 11px; color: var(--accent); font-variant-numeric: tabular-nums; }
.group-anchors a:hover { border-color: var(--accent); color: var(--ink); background: var(--bg-soft, #1A1A1D); }

.lib-section { padding-block: 40px; scroll-margin-top: 64px; }
.section-head { display: flex; align-items: baseline; gap: 12px; }
.section-head h2 { margin: 0; font-size: clamp(24px, 2.6vw, 32px); }
.section-head .count { font-family: var(--font-mono, var(--font-ui)); font-size: 13px; color: var(--accent); font-variant-numeric: tabular-nums; }
.section-note { margin: 10px 0 0; color: var(--ink-3); max-width: 44em; font-size: 15px; }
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
.card-meta { margin: auto 0 0; padding-top: 8px; font-family: var(--font-mono, var(--font-ui)); font-size: 11px; color: var(--ink-4); }

/* 模型页：左边讲，右边一张档案卡（像 App 里的模型档案）。 */
.model-hero { padding-block: 44px 24px; }
.model-hero-grid { display: grid; grid-template-columns: minmax(0, 6fr) minmax(0, 5fr); gap: 48px; align-items: start; }
@media (max-width: 900px) { .model-hero-grid { grid-template-columns: 1fr; gap: 28px; } }
.model-title { font-size: clamp(40px, 5vw, 64px); }
.model-dates { margin: 14px 0 0; font-family: var(--font-mono, var(--font-ui)); font-size: 12px; color: var(--ink-4); }
.hero-actions { margin-top: 26px; display: flex; flex-wrap: wrap; gap: 12px; }
.spec-card { background: var(--paper); border: 1px solid var(--line); border-radius: var(--radius-lg); box-shadow: 0 24px 56px rgba(0, 0, 0, 0.45), 0 0 60px rgba(125, 180, 255, 0.07); padding: 20px 22px 18px; }
.spec-head { margin: 0 0 8px; font-family: var(--font-mono, var(--font-ui)); font-size: 11px; font-weight: 500; letter-spacing: 0.08em; text-transform: uppercase; color: var(--accent); }
.spec-rows { margin: 0; }
.spec-rows div { display: grid; grid-template-columns: 7.5em minmax(0, 1fr); gap: 12px; padding: 10px 0; border-top: 1px solid var(--line-soft); }
.spec-rows div:first-child { border-top: 0; }
.spec-rows dt { font-size: 14px; color: var(--ink-3); }
.spec-rows dd { margin: 0; display: flex; flex-wrap: wrap; row-gap: 2px; font-size: 14px; color: var(--ink); font-variant-numeric: tabular-nums; }
.spec-rows dd span { max-width: 100%; }
.spec-rows dd span:not(:last-child)::after { content: "·"; margin: 0 7px; color: var(--ink-4); }
.spec-note { margin: 10px 0 0; font-size: 12px; color: var(--ink-4); line-height: 1.6; }

/* 正文排版：模型介绍与技能正文共用。 */
.prose-wrap { max-width: 760px; }
.prose { font-size: 17px; line-height: 1.8; color: var(--ink-2); min-width: 0; }
.prose h2 { margin: 40px 0 12px; font-size: 26px; line-height: 1.3; color: var(--ink); scroll-margin-top: 80px; }
.prose h2:first-child { margin-top: 0; }
.prose h3 { margin: 28px 0 8px; font-size: 19px; color: var(--ink); scroll-margin-top: 80px; }
.prose h4 { margin: 20px 0 6px; font-size: 17px; color: var(--ink); }
.prose p, .prose ul, .prose ol { margin: 12px 0 0; }
.prose ul, .prose ol { padding-left: 1.3em; }
.prose li + li { margin-top: 6px; }
.prose strong { color: var(--ink); }
.prose a { color: var(--accent); }
.prose code { font-family: var(--font-mono); font-size: 0.88em; background: var(--line-soft); padding: 1px 5px; border-radius: 5px; }
.prose pre { margin: 16px 0 0; background: var(--paper); border: 1px solid var(--line); border-radius: var(--radius); padding: 14px 16px; overflow-x: auto; font-size: 14px; line-height: 1.7; white-space: pre-wrap; overflow-wrap: anywhere; }
.prose pre code { background: none; padding: 0; font-size: inherit; }
.prose table { display: block; width: 100%; overflow-x: auto; border-collapse: collapse; margin-top: 16px; font-size: 15px; }
.prose th, .prose td { border-bottom: 1px solid var(--line); padding: 8px 10px; text-align: left; vertical-align: top; }
.prose th { color: var(--ink); font-weight: 700; }
.prose blockquote { margin: 16px 0 0; padding: 2px 0 2px 16px; border-left: 3px solid var(--accent); color: var(--ink-3); }
.prose hr { border: 0; border-top: 1px solid var(--line); margin: 28px 0; }
.source-list { font-size: 15px; }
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
.skill-preview figcaption { margin-top: 8px; font-family: var(--font-mono, var(--font-ui)); font-size: 12px; color: var(--ink-4); }
.skill-body { padding-block: 32px; }
.skill-layout { display: grid; grid-template-columns: 220px minmax(0, 760px); gap: 48px; justify-content: start; }
.skill-layout.no-toc { grid-template-columns: minmax(0, 760px); }
@media (max-width: 960px) { .skill-layout { grid-template-columns: minmax(0, 1fr); gap: 20px; } .toc { position: static; } }
.skill-main { min-width: 0; }
.skill-main .attribution { margin-top: 36px; }
.toc { position: sticky; top: 84px; align-self: start; font-family: var(--font-ui); font-size: 13px; }
.toc p { margin: 0 0 8px; font-weight: 600; color: var(--ink-3); }
.toc ol { list-style: none; margin: 0; padding: 0; border-left: 1px solid var(--line); }
.toc li a { display: block; padding: 4px 0 4px 12px; color: var(--ink-3); text-decoration: none; line-height: 1.5; }
.toc li a:hover { color: var(--ink); }

/* 效果、表情预设、合集：一条一块，可复制。 */
.effect-list { padding-block: 28px; }
.effect-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 20px; margin-top: 18px; }
.effect-entry { display: flex; flex-direction: column; min-width: 0; background: var(--paper); border: 1px solid var(--line); border-radius: var(--radius); overflow: hidden; scroll-margin-top: 80px; }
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
.copy-button { position: absolute; right: 8px; bottom: 8px; font-family: var(--font-mono, var(--font-ui)); font-size: 11px; font-weight: 600; padding: 5px 12px; border-radius: 999px; border: 1px solid var(--line); background: var(--paper); color: var(--ink-2); cursor: pointer; }
.copy-button:hover { border-color: var(--accent); color: var(--ink); }
.copy-done { display: none; }
.copy-button[data-copied] .copy-idle { display: none; }
.copy-button[data-copied] .copy-done { display: inline; color: var(--accent); }
.effect-open { align-self: flex-start; margin-top: 4px; font-family: var(--font-ui); font-size: 13px; font-weight: 500; color: var(--accent); text-decoration: none; }
.effect-open:hover { text-decoration: underline; }
.collection-list { display: grid; gap: 18px; margin-top: 24px; }
.collection-entry { scroll-margin-top: 80px; }
.collection-entry h3 { margin: 0 0 8px; font-size: 16px; line-height: 1.4; }

/* 出处与许可证。 */
.attribution { margin-top: 20px; background: var(--paper); border: 1px solid var(--line); border-radius: var(--radius); padding: 14px 18px; font-size: 14px; }
.attribution dl { margin: 0; display: grid; gap: 6px; }
.attribution dl div { display: grid; grid-template-columns: 8em minmax(0, 1fr); gap: 12px; }
@media (max-width: 560px) { .attribution dl div { grid-template-columns: 1fr; gap: 0; } }
.attribution dt { color: var(--ink-4); }
.attribution dd { margin: 0; color: var(--ink-2); overflow-wrap: anywhere; }
.attribution a { color: var(--accent); }
.attribution > a { display: inline-block; margin-top: 10px; font-family: var(--font-ui); font-size: 13px; }
.license-text { margin-top: 10px; }
.license-text summary { cursor: pointer; font-family: var(--font-ui); font-size: 13px; color: var(--ink-3); }
.license-text pre { margin: 8px 0 0; max-height: 240px; overflow: auto; font-size: 12px; white-space: pre-wrap; background: var(--ground); padding: 10px 12px; border-radius: 8px; }

/* 旗舰模型页：APIMart 价格卡、三步实操截图与规格对照表 */
.spotlight-price { margin-top: 28px; background: var(--paper); border: 1px solid var(--line); border-radius: var(--radius-lg); padding: 20px 22px; }
.spotlight-price .price-table { margin-top: 12px; }
.spotlight-price .price-scroll { overflow-x: auto; border: 1px solid var(--line-soft); border-radius: 12px; background: var(--ground); }
.spotlight-price table { width: 100%; border-collapse: collapse; text-align: left; }
.spotlight-price th, .spotlight-price td { padding: 14px 16px; border-bottom: 1px solid var(--line-soft); vertical-align: middle; font-size: 15px; }
.spotlight-price tbody tr:last-child th, .spotlight-price tbody tr:last-child td { border-bottom: 0; }
.spotlight-price thead th { font-family: var(--font-mono, var(--font-ui)); font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; color: var(--ink-3); }
.spotlight-price .price-official { color: var(--ink-3); white-space: nowrap; }
.spotlight-price .price-apimart { color: var(--accent); font-weight: 600; white-space: nowrap; font-variant-numeric: tabular-nums; }
.spotlight-price .price-unit { display: block; margin-top: 3px; font-size: 12px; color: var(--ink-3); font-weight: 400; }
.spotlight-price .price-note { margin: 12px 0 0; font-family: var(--font-mono, var(--font-ui)); font-size: 12px; color: var(--ink-3); }
.spotlight-price-link { margin: 10px 0 0; font-size: 14px; }
.spotlight-price-link a { color: var(--accent); text-decoration: none; font-weight: 500; }
.spotlight-price-link a:hover { text-decoration: underline; }
.spotlight-steps { margin: 14px 0 0; padding-left: 1.3em; display: grid; gap: 8px; }
.spotlight-shot { margin: 22px 0 0; border-radius: var(--radius-lg); overflow: hidden; border: 1px solid var(--line); box-shadow: 0 24px 60px rgba(0, 0, 0, 0.5), 0 0 80px rgba(125, 180, 255, 0.08); background: var(--paper); }
.spotlight-shot img { width: 100%; height: auto; display: block; }
.spotlight-compare { margin-top: 14px; overflow-x: auto; border: 1px solid var(--line); border-radius: var(--radius); background: var(--paper); }
.spotlight-compare table { margin-top: 0; display: table; width: 100%; }
.spotlight-compare tr.is-current { background: var(--accent-soft); }

/* 模型页 SEO 结构块：直接结论、适用/避坑、评测与实测能力、可复制案例、FAQ、同代对比与横幅 */
.model-verdict { margin-top: 22px; padding: 14px 18px; border-left: 3px solid var(--accent); background: var(--paper); border-radius: 0 var(--radius) var(--radius) 0; border-top: 1px solid var(--line); border-right: 1px solid var(--line); border-bottom: 1px solid var(--line); }
.model-verdict-label { margin: 0; font-family: var(--font-mono, var(--font-ui)); font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; color: var(--accent); }
.model-verdict p:last-child { margin: 6px 0 0; font-size: 15px; line-height: 1.65; color: var(--ink); }
.model-cta-note { margin: 14px 0 0; font-family: var(--font-mono, var(--font-ui)); font-size: 12px; line-height: 1.6; color: var(--ink-3); }

.tradeoff-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; margin-top: 16px; }
@media (max-width: 760px) { .tradeoff-grid { grid-template-columns: 1fr; } }
.tradeoff-card { background: var(--paper); border: 1px solid var(--line); border-radius: var(--radius); padding: 16px 18px; }
.tradeoff-card.is-best { border-color: rgb(125 180 255 / 0.38); }
.tradeoff-card h3 { margin: 0; font-family: var(--font-ui); font-size: 15px; font-weight: 600; color: var(--ink); }
.tradeoff-card.is-best h3 { color: var(--accent); }
.tradeoff-card ul { margin: 10px 0 0; padding-left: 1.25em; font-size: 15px; line-height: 1.65; color: var(--ink-2); }

.cap-strip { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 10px; margin-top: 14px; }
@media (max-width: 760px) { .cap-strip { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
.cap-pill { background: var(--paper); border: 1px solid var(--line); border-radius: var(--radius); padding: 10px 12px; min-width: 0; }
.cap-pill span { display: block; font-family: var(--font-mono, var(--font-ui)); font-size: 11px; color: var(--ink-4); letter-spacing: 0.04em; text-transform: uppercase; }
.cap-pill strong { display: block; margin-top: 4px; font-size: 14px; font-weight: 600; color: var(--ink); overflow-wrap: anywhere; }

.eval-scroll { margin-top: 14px; overflow-x: auto; border: 1px solid var(--line); border-radius: var(--radius); background: var(--paper); }
.eval-scroll table { margin-top: 0; display: table; width: 100%; border-collapse: collapse; font-size: 14px; }
.eval-scroll th, .eval-scroll td { padding: 12px 14px; border-bottom: 1px solid var(--line-soft); text-align: left; vertical-align: top; }
.eval-scroll th:nth-child(2), .eval-scroll td:nth-child(2) { white-space: nowrap; font-variant-numeric: tabular-nums; }
.eval-scroll th:nth-child(3), .eval-scroll td:nth-child(3) { min-width: 155px; }
.eval-scroll tbody tr:last-child th, .eval-scroll tbody tr:last-child td { border-bottom: 0; }
.eval-scroll thead th { font-family: var(--font-mono, var(--font-ui)); font-size: 11px; letter-spacing: 0.06em; text-transform: uppercase; color: var(--ink-3); }
.eval-note { margin: 10px 0 0; font-family: var(--font-mono, var(--font-ui)); font-size: 12px; color: var(--ink-4); line-height: 1.6; }

.case-grid { display: grid; gap: 16px; margin-top: 16px; }
.case-card { background: var(--paper); border: 1px solid var(--line); border-radius: var(--radius); padding: 18px; min-width: 0; }
.case-card h3 { margin: 0; font-size: 18px; line-height: 1.4; color: var(--ink); }
.case-meta { margin: 8px 0 0; display: flex; flex-wrap: wrap; gap: 8px; align-items: center; font-size: 13px; color: var(--ink-3); }
.case-chip { font-family: var(--font-mono, var(--font-ui)); font-size: 11px; padding: 2px 9px; border-radius: 999px; background: var(--accent-soft); color: var(--accent); }

.model-faq { margin-top: 16px; }
.model-faq .faq-item { border-top: 1px solid var(--line); padding-block: 14px; }
.model-faq .faq-item:last-child { border-bottom: 1px solid var(--line); }
.model-faq .faq-item summary { cursor: pointer; font-weight: 600; font-size: 16px; line-height: 1.5; list-style: none; display: flex; justify-content: space-between; align-items: baseline; gap: 16px; color: var(--ink); }
.model-faq .faq-item summary::-webkit-details-marker { display: none; }
.model-faq .faq-item summary::after { content: "+"; font-family: var(--font-mono, var(--font-ui)); font-weight: 500; color: var(--accent); flex-shrink: 0; }
.model-faq .faq-item[open] summary::after { content: "–"; }
.model-faq .faq-item p { margin: 8px 0 0; font-size: 15px; line-height: 1.7; color: var(--ink-2); }

.peer-grid { margin-top: 14px; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
@media (max-width: 640px) { .peer-grid { grid-template-columns: 1fr; } }
.peer-card { display: flex; flex-direction: column; gap: 4px; padding: 14px 16px; border: 1px solid var(--line); border-radius: var(--radius); background: var(--paper); text-decoration: none; color: inherit; transition: border-color .16s ease, transform .16s ease; }
.peer-card:hover { border-color: var(--accent); transform: translateY(-1px); }
.peer-card strong { font-size: 15px; color: var(--ink); }
.peer-card span { font-size: 13px; color: var(--ink-3); line-height: 1.5; }
.peer-compare-link { display: inline-flex; align-items: center; gap: 8px; margin-top: 14px; font-size: 14px; font-weight: 500; color: var(--accent); text-decoration: none; }
.peer-compare-link:hover { text-decoration: underline; }

.compare-banner { margin-top: 24px; padding: 18px 22px; border: 1px solid rgb(125 180 255 / 0.35); border-radius: var(--radius-lg); background: var(--paper); display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 16px 24px; }
.compare-banner strong { display: block; font-size: 17px; color: var(--ink); }
.compare-banner p { margin: 4px 0 0; font-size: 14px; color: var(--ink-2); max-width: 52em; }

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
.compare-note { margin: 12px 0 0; font-family: var(--font-mono, var(--font-ui)); font-size: 12px; color: var(--ink-3); line-height: 1.6; }
.compare-faq-list { margin-top: 22px; }
.compare-faq-list .faq-item { border-top: 1px solid var(--line); padding-block: 16px; }
.compare-faq-list .faq-item:last-child { border-bottom: 1px solid var(--line); }
.compare-faq-list .faq-item summary { cursor: pointer; font-weight: 600; font-size: 17px; line-height: 1.5; list-style: none; display: flex; justify-content: space-between; align-items: baseline; gap: 16px; color: var(--ink); }
.compare-faq-list .faq-item summary::-webkit-details-marker { display: none; }
.compare-faq-list .faq-item summary::after { content: "+"; font-family: var(--font-mono, var(--font-ui)); font-weight: 500; color: var(--accent); flex-shrink: 0; }
.compare-faq-list .faq-item[open] summary::after { content: "–"; }
.compare-faq-list .faq-item p { margin: 10px 0 0; color: var(--ink-2); font-size: 15px; line-height: 1.75; max-width: 56em; }
`

export function libraryCss() {
  return baseCss + libraryOnlyCss
}
