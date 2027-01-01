// 只随有作者案例的详情页输出。版心、字号、断点和首屏画幅沿用官网模板。
export const guideCss = `
.cg-player { position: relative; }
.cg-player .mp-clip { display: block; width: 100%; }
.cg-motion {
  position: absolute; top: var(--space-3); right: var(--space-3); z-index: 2;
  display: grid; place-items: center; width: var(--space-5); height: var(--space-5);
  border: 1px solid color-mix(in srgb, var(--fg-primary) 36%, transparent);
  border-radius: 50%; color: var(--fg-primary); cursor: pointer;
  background: color-mix(in srgb, var(--bg-canvas) 64%, transparent);
}
.cg-motion:hover { background: var(--bg-canvas); }
.cg-listen {
  position: absolute; bottom: var(--space-3); left: var(--space-3); z-index: 2;
  display: inline-flex; align-items: center; gap: var(--space-2); min-height: var(--space-5);
  padding: var(--space-2) var(--space-3); cursor: pointer;
  color: var(--fg-primary); font: var(--type-caption-strong);
  border: 1px solid color-mix(in srgb, var(--fg-primary) 36%, transparent); border-radius: var(--radius-control);
  background: color-mix(in srgb, var(--bg-canvas) 86%, transparent);
}
.cg-listen:hover, .cg-listen[aria-pressed="true"] { background: var(--bg-canvas); color: var(--accent); }
.cg-motion .cg-play, .cg-motion.paused .cg-pause { display: none; }
.cg-motion.paused .cg-play { display: block; }
.cg-hero .film-banner-words { pointer-events: none; }
.cg-hero .film-banner-words a { pointer-events: auto; }
.cg-hero .mp-clip video { object-position: center 42%; }
.cg-hero .lede { color: var(--fg-primary); }
.cg-hero .crumbs { margin-bottom: var(--space-3); }
.cg-hero .film-banner-words .actions { justify-content: center; }
.cg-credit, .cg-pricing-source, .cg-sources {
  display: flex; align-items: center; gap: var(--space-3); flex-wrap: wrap;
  color: var(--fg-secondary); font: var(--type-caption);
}
.cg-credit { gap: var(--space-2) var(--space-3); margin-top: var(--space-3); font-variant-numeric: tabular-nums; }
.cg-hero .cg-credit { justify-content: center; margin-top: var(--space-4); }
.cg-credit a, .cg-section td a, .cg-section th a, .cg-pricing-source a, .cg-sources a { color: var(--accent); }
.cg-section a:hover, .cg-sources a:hover, .cg-credit a:hover { text-decoration: underline; }
.cg-hero + .jump-bar .jump { justify-content: safe center; }
.cg-section h2 { scroll-margin-top: var(--space-6); }
.cg-section .section-intro { margin-top: var(--space-3); }
.cg-limits { text-align: center; font: var(--type-body-strong); }
.cg-voice { margin-inline: 0; align-items: center; }
.cg-voice blockquote { margin: var(--space-3) 0; }
.cg-voice .cg-line + .cg-line { margin-top: var(--space-1); }
.cg-voice figcaption > p { color: var(--fg-secondary); }
.cg-references { padding-top: var(--space-4); border-top: 1px solid var(--border-subtle); text-align: center; }
.cg-references summary { color: var(--fg-secondary); font: var(--type-caption-strong); cursor: pointer; }
.cg-section .table-wrap, .cg-section .faq { margin-top: var(--space-4); }
.cg-prompts, .cg-steps, .cg-works { margin-top: var(--space-5); }
.cg-prompts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-5) var(--space-4); }
.cg-prompt { min-width: 0; }
.cg-prompt figure { margin: 0; }
.cg-prompt video, .cg-steps img { display: block; width: 100%; height: auto; border-radius: var(--radius-card); background: var(--bg-surface); }
.cg-prompt .cg-credit { margin-block: var(--space-2) var(--space-3); }
.cg-exercise { grid-column: 1 / -1; align-items: center; }
.cg-exercise > figure { width: 100%; max-width: var(--rail-toc); justify-self: center; }
.cg-exercise .meta { margin: 0 0 var(--space-2); }
.cg-prompt .prompt-block { margin-top: var(--space-3); }
.cg-prompt .prompt-text { padding: var(--space-3) var(--space-3) var(--space-6); }
.cg-steps { list-style: none; padding: 0; display: grid; gap: var(--space-5); }
.cg-steps li { align-items: center; }
.cg-steps figure { margin: 0; }
.cg-steps li + li { border-top: 1px solid var(--border-subtle); padding-top: var(--space-5); }
.cg-steps li > div > span { display: block; color: var(--accent); font: var(--type-caption-strong); margin-bottom: var(--space-3); }
.cg-steps [data-enlarge] { display: block; padding: 0; border: 0; width: 100%; background: transparent; cursor: zoom-in; }
.cg-zoom { position: fixed; margin: auto; width: calc(100vw - var(--space-5)); max-width: none; max-height: calc(100dvh - var(--space-5)); padding: var(--space-3); border: 1px solid var(--border-subtle); border-radius: var(--radius-card); color: var(--fg-primary); background: var(--bg-canvas); }
.cg-zoom::backdrop { background: color-mix(in srgb, var(--bg-canvas) 88%, transparent); }
.cg-zoom form { display: flex; justify-content: flex-end; margin-bottom: var(--space-2); }
.cg-zoom div { overflow: auto; max-height: calc(100dvh - var(--space-7) - var(--space-5)); }
.cg-zoom img { width: auto; height: auto; max-width: 100%; max-height: calc(100dvh - var(--space-7) - var(--space-5)); margin: auto; display: block; }
.cg-section .actions { justify-content: center; margin-top: var(--space-4); }
.cg-work { display: flex; flex-direction: column; margin: 0; min-width: 0; }
.cg-works { gap: var(--space-5) var(--space-4); }
.cg-work.is-span-3 { grid-column: span 3; }
.cg-work.is-span-2 { grid-column: span 2; }
.cg-work.is-vertical .mp-clip { aspect-ratio: 9 / 16; }
.mp-clip-dialog.is-vertical .mp-clip-stage video { max-height: calc(100dvh - var(--space-6)); }
.cg-work figcaption { margin-top: var(--space-3); display: flex; flex: 1; flex-direction: column; }
.cg-work p, .cg-prompt p, .cg-steps p, .cg-versions p { color: var(--fg-secondary); margin-top: var(--space-2); }
.cg-work .cg-credit { margin-top: auto; padding-top: var(--space-3); }
.cg-versions { display: grid; grid-template-columns: 1fr 2fr; align-items: center; gap: var(--space-4); margin-block: var(--space-5) var(--space-4); padding: var(--space-4); background: var(--bg-surface); border-radius: var(--radius-card); scroll-margin-top: var(--space-6); }
.cg-versions h3 { color: var(--accent); }
.cg-versions p { margin-top: 0; }
.cg-basis, .cg-reference { font: var(--type-body); color: var(--fg-secondary); }
.cg-reference { margin-block: var(--space-4) var(--space-3); }
[data-guide-rate] { color: var(--fg-primary); font-variant-numeric: tabular-nums; white-space: nowrap; }
.cg-pricing-source { justify-content: space-between; }
.cg-pricing-source .note { margin: 0; }
.cg-section .cmp-table { width: 100%; }
.cg-reviews small { display: block; color: var(--fg-secondary); margin-top: var(--space-1); }
.cg-sources { justify-content: center; padding-block: var(--space-4) var(--space-5); gap: var(--space-3) var(--space-5); }
@media (min-width: 761px) {
  .cg-work.pair { display: grid; grid-column: 1 / -1; align-items: center; }
  .cg-work.pair .cg-player { width: 100%; }
  .cg-work.pair.is-vertical .cg-player { max-width: var(--rail-toc); justify-self: center; }
  .cg-work.pair figcaption { margin: 0; }
  .mp-clip-dialog.is-vertical { width: min(calc((100dvh - var(--space-6)) * 9 / 16 + var(--rail-toc)), calc(100vw - var(--space-6))); }
  .cg-reviews th:first-child { width: 23%; }
  .cg-reviews td:first-of-type { width: 32%; }
  .cg-compare td:last-child { width: 35%; }
  .cg-hero .film-banner-words { padding-block: var(--space-7) var(--space-5); background: linear-gradient(to top, var(--bg-canvas), color-mix(in srgb, var(--bg-canvas) 80%, transparent) 60%, transparent); }
}
@media (max-width: 760px) {
  .cg-prompts, .cg-works, .cg-versions, .cg-voice { grid-template-columns: minmax(0, 1fr); }
  .cg-voice { gap: var(--space-3); }
  .cg-zoom img { max-width: none; max-height: none; width: max(100%, var(--track-prose)); }
  .cg-exercise { gap: var(--space-3); }
  .mp-clip-dialog.is-vertical .mp-clip-stage video { max-height: 65dvh; }
  .cg-works .cg-work { grid-column: span 1; }
  .cg-steps { gap: var(--space-4); }
  .cg-steps li { gap: var(--space-3); }
  .cg-steps li > div > span { float: left; margin: var(--space-1) var(--space-3) 0 0; }
  .cg-versions { gap: var(--space-2); padding: var(--space-3); }
  .cg-hero .film-banner-words { padding-top: var(--space-6); background: linear-gradient(to bottom, transparent, var(--bg-canvas) var(--space-7)); }
  /* 手机首屏的导航往画面里压了一截，原声按钮在导航上方再留一格。 */
  .cg-hero .cg-listen { bottom: calc(var(--space-7) - var(--space-6) + var(--space-3)); }
  .cg-hero + .jump-bar { position: static; padding-block: var(--space-2); }
  .cg-hero + .jump-bar .jump { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); }
  .cg-hero + .jump-bar .jump a { grid-column: span 4; padding-inline: var(--space-1); justify-content: center; }
  .cg-hero + .jump-bar .jump:has(a:nth-child(7)) a:nth-child(n+4) { grid-column: span 3; }
  .cg-section h2 { scroll-margin-top: 0; }
  .cg-hero .crumbs { margin-bottom: var(--space-2); }
  .cg-hero .cg-credit { gap: var(--space-2); }
  .cg-motion { top: var(--space-2); right: var(--space-2); }
}
@media (max-width: 359px) {
  .cg-hero + .jump-bar .jump:has(a:nth-child(7)) a:nth-child(n+4) { grid-column: span 6; }
}
`
