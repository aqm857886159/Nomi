// 官网样式：A 稿「片场暗房」（D-1207-site-style-a；样张 nomi_growth/site/2026-12-07-style-a/style-a-board.dc.html）。
// 只有暗色一套：近黑底、暖白字、Nomi 蓝 #7DB4FF 做唯一强调色；标题用宋体衬线（Noto Serif SC），正文 Inter + 系统黑体，
// 小标签用等宽（JetBrains Mono）。全站共用这一份 token、页头页脚、按钮与下载弹窗；各页只追加自己的版块样式。
// 换行规则的唯一主人：下面 body 上那一条 `text-wrap: balance`（会继承，全站文字自动带上）。
// 不用 pretty：Chromium 的 pretty 对中文只避免末行剩 1 个字，剩 2 个字照样出现（12-13 实测：不加 70 处、全 pretty 41、全 balance 16）；
// 超过 6 行的段落 Chromium 自动退回普通换行。别在各个选择器上再单独写 text-wrap；
// 唯一例外是下载那三步（.mac-install-guide）：窄屏上照着做的说明要排到边再换行。
// 三语页面顶栏有两个语言链接，提早使用同一套紧凑间距。
const compactNav = `{
  .site-header .nav, .nav-actions { gap: 8px; }
  .wordmark { font-size: 20px; }
  .locale { font-size: 13px; }
  .nav-actions .button.small { padding: 8px 10px; font-size: 13px; }
  .menu-toggle { padding: 6px 10px; font-size: 13px; }
}`
export const multilingualNavCss = `
@media (max-width: 480px) ${compactNav}
@media (max-width: 360px) {
  .site-header .nav { padding-inline: 10px; }
  .site-header .nav, .nav-actions { gap: 5px; }
  .nav-actions .button.small, .menu-toggle { padding-inline: 7px; }
}
`
export const japaneseTypography = `
:root {
  --font-serif: "Noto Serif JP", "Hiragino Mincho ProN", "Yu Mincho", serif;
  --font-ui: Inter, "Hiragino Sans", "Yu Gothic", system-ui, sans-serif;
}
`

/** 全站共用：设计 token、排版、按钮、页头、页脚、下载选项、弹窗、页底下载条。 */
export const baseCss = `
:root {
  --ground: #0b0b0c;
  --paper: #141416;
  --ink: #f2efe8;
  --ink-2: #b9b4aa;
  --ink-3: #8e897f;
  --ink-4: #858076;
  --line: #24231f;
  --line-soft: #1e1d1a;
  --line-strong: #3a3833;
  --accent: #7db4ff;
  --accent-soft: rgb(125 180 255 / 0.12);
  --shadow-node: 0 0 0 1px var(--line);
  --shadow-window: 0 0 0 1px var(--line), 0 30px 90px rgb(0 0 0 / 0.6);
  --font-serif: "Noto Serif SC", "Noto Serif SC Fallback", "Songti SC", "STSong", "SimSun", serif;
  --font-ui: "Inter", "Inter Fallback", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif;
  --font-mono: "JetBrains Mono", ui-monospace, "SF Mono", Menlo, Consolas, monospace;
  --radius: 10px;
  --radius-lg: 16px;
  color-scheme: dark;
}
/* 字体换上之前先用本机字顶着：宋体汉字都是一个全角宽；标题里的拉丁字母走 Georgia，按 Noto Serif SC 的字宽与上下沿缩放（本机量过）；Arial 按 Inter 的字宽缩放。换字时不跳行。 */
@font-face { font-family: "Noto Serif SC Fallback"; src: local("Songti SC Bold"), local("STSongti-SC-Bold"), local("SimSun"), local("Noto Serif CJK SC Bold"); font-weight: 700; size-adjust: 100%; }
@font-face { font-family: "Noto Serif SC Fallback"; src: local("Georgia Bold"), local("Georgia-Bold"); font-weight: 700; size-adjust: 98.6%; ascent-override: 92%; descent-override: 25.4%; line-gap-override: 0%; unicode-range: U+0000-00FF, U+2010-2027; }
@font-face { font-family: "Inter Fallback"; src: local("Arial"), local("Liberation Sans"); size-adjust: 105.9%; ascent-override: 91.5%; descent-override: 22.8%; line-gap-override: 0%; }
* { box-sizing: border-box; }
[hidden] { display: none !important; }
html { scroll-behavior: smooth; -webkit-text-size-adjust: 100%; }
@media (prefers-reduced-motion: reduce) { html { scroll-behavior: auto; } }
body { text-wrap: balance; margin: 0; background: var(--ground); color: var(--ink); font-family: var(--font-ui); font-size: 16px; line-height: 1.7; -webkit-font-smoothing: antialiased; }
body.modal-open { overflow: hidden; }
a { color: inherit; }
a:hover { color: var(--accent); }
img, video { max-width: 100%; display: block; }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; border-radius: 6px; }
.visually-hidden { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }
.skip-link { position: absolute; left: 16px; top: -48px; z-index: 50; background: var(--ink); color: var(--ground); padding: 8px 14px; border-radius: 8px; }
.skip-link:focus { top: 12px; }
.wrap { width: 100%; max-width: 1280px; margin: 0 auto; padding-inline: 32px; }
@media (max-width: 560px) { .wrap { padding-inline: 20px; } }

h1, h2, .wordmark { font-family: var(--font-serif); font-weight: 700; }
.eyebrow { margin: 0; font-family: var(--font-mono); font-size: 13px; letter-spacing: 0.14em; color: var(--ink-3); text-transform: uppercase; }
.display { margin: 14px 0 0; letter-spacing: -0.01em; font-size: clamp(40px, 5.4vw, 72px); line-height: 1.12; }
.title-line { display: block; }
.display em { font-style: normal; color: var(--accent); }
.lede { margin: 22px 0 0; font-size: 19px; line-height: 1.7; color: var(--ink-2); max-width: 40em; }
h2 { margin: 10px 0 0; font-size: clamp(32px, 4vw, 56px); line-height: 1.2; }
.body { margin: 16px 0 0; color: var(--ink-2); font-size: 17px; line-height: 1.75; max-width: 34em; }

.button {
  display: inline-flex; align-items: center; justify-content: center; gap: 8px;
  font-family: var(--font-ui); font-weight: 600; font-size: 16px; line-height: 1;
  padding: 15px 28px; border-radius: 999px; text-decoration: none; cursor: pointer; border: 1px solid transparent;
  background: none; color: var(--ink);
  transition: transform 140ms cubic-bezier(.2,.7,.3,1), background-color 140ms, border-color 140ms;
}
.button:active { transform: translateY(1px); }
.button.primary { background: var(--ink); color: var(--ground); }
.button.primary:hover { background: #ffffff; color: var(--ground); }
.button.quiet { border-color: var(--line-strong); font-weight: 500; }
.button.quiet:hover { border-color: var(--ink-3); color: var(--ink); }
.button.small { padding: 10px 18px; font-size: 15px; }

/* 顶栏滚下去还在：top 取负数，停住时只收掉一部分上下留白，首屏位置一点不动。 */
.site-header { position: sticky; top: -12px; z-index: 30; background: var(--ground); }
:root { --header-stuck: 74px; }
html { scroll-padding-top: var(--header-stuck); }
.site-header .nav { display: flex; align-items: center; gap: 28px; padding-block: 24px; }
.wordmark { font-size: 22px; line-height: 1; text-decoration: none; color: var(--ink); flex-shrink: 0; }
.nav-links { display: flex; gap: 28px; font-size: 15px; color: var(--ink-2); margin-left: auto; }
.nav-links a { text-decoration: none; white-space: nowrap; }
.nav-links a[aria-current="page"] { color: var(--ink); }
.nav-actions { display: flex; align-items: center; gap: 16px; flex-shrink: 0; }
.locale { font-size: 14px; color: var(--ink-3); text-decoration: none; white-space: nowrap; }
.menu-toggle { display: none; font-family: var(--font-ui); font-size: 14px; background: none; border: 1px solid var(--line-strong); border-radius: 999px; padding: 8px 14px; color: var(--ink); cursor: pointer; }
/* 英文导航最宽（七项），要 1060px 才放得下；以下收成「菜单」按钮，中英文用同一个断点。 */
@media (max-width: 1060px) {
  .menu-toggle { display: inline-flex; }
  .site-header .nav { position: relative; gap: 12px; padding-block: 16px; }
  :root { --header-stuck: 60px; }
  .site-header { top: -6px; }
  .nav-actions { margin-left: auto; gap: 10px; }
  .nav-links { display: none; position: absolute; top: 100%; left: 0; right: 0; z-index: 20; flex-direction: column; gap: 0; background: var(--ground); border-bottom: 1px solid var(--line); padding: 8px 20px 16px; }
  .nav-links.open { display: flex; }
  .nav-links a { padding: 10px 0; font-size: 16px; }
}
@media (max-width: 380px) ${compactNav}

.block { padding-block: 120px; border-top: 1px solid var(--line-soft); }
@media (max-width: 760px) { .block { padding-block: 72px; } }
.block-head { max-width: 44rem; }

.download-band { padding-block: 120px; border-top: 1px solid var(--line-soft); }
@media (max-width: 760px) { .download-band { padding-block: 72px; } }
.download-band-inner { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 24px 40px; }
.download-band h2 { margin: 0; font-size: clamp(28px, 3.2vw, 44px); }

.footer { border-top: 1px solid var(--line-soft); padding-block: 40px 56px; font-size: 14px; color: var(--ink-3); }
.footer .wrap { display: flex; flex-wrap: wrap; gap: 12px 28px; align-items: center; }
.footer a { text-decoration: none; }
.footer-links { display: flex; flex-wrap: wrap; gap: 12px 22px; }

.download-options { display: grid; gap: 8px; margin-top: 14px; }
.download-option { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 12px 14px; border: 1px solid var(--line); border-radius: var(--radius); background: var(--paper); text-decoration: none; }
.download-option:hover { border-color: var(--line-strong); color: var(--ink); }
.download-option strong { display: block; font-size: 15px; }
.download-option small { display: block; color: var(--ink-3); font-size: 12px; }
.download-option > span:last-child { color: var(--accent); font-family: var(--font-mono); font-size: 12px; white-space: nowrap; }
.mac-install-guide { margin-top: 18px; padding: 14px 16px; border-radius: var(--radius); background: var(--paper); border: 1px solid var(--line); font-size: 14px; color: var(--ink-2); text-wrap: wrap; }
.mac-install-guide p, .mac-install-guide ol { margin: 8px 0 0; }
.mac-install-guide ol { padding-left: 20px; }
.mac-install-command { display: block; margin-top: 8px; padding: 8px 10px; border-radius: 8px; background: var(--ground); border: 1px solid var(--line); font-family: var(--font-mono); font-size: 13px; white-space: pre-wrap; overflow-wrap: anywhere; }
.mac-install-copy { display: flex; align-items: flex-start; gap: 8px; }
.mac-install-copy .mac-install-command { flex: 1; min-width: 0; }
.copy-button { margin-top: 8px; font-family: var(--font-mono); font-size: 11px; font-weight: 600; padding: 5px 12px; border-radius: 999px; border: 1px solid var(--line); background: var(--paper); color: var(--ink-2); cursor: pointer; }
.copy-button:hover { border-color: var(--accent); color: var(--ink); }
.copy-done { display: none; }
.copy-button[data-copied] .copy-idle { display: none; }
.copy-button[data-copied] .copy-done { display: inline; color: var(--accent); }
.download-fallback { padding-block: 40px; }

dialog { width: min(560px, calc(100vw - 32px)); max-height: calc(100vh - 48px); border: 1px solid var(--line); border-radius: var(--radius-lg); padding: 0; background: var(--ground); color: var(--ink); box-shadow: var(--shadow-window); }
dialog::backdrop { background: rgb(0 0 0 / 0.6); }
.dialog-head { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 14px 18px; border-bottom: 1px solid var(--line); }
.dialog-close { background: none; border: 0; font-size: 22px; line-height: 1; cursor: pointer; color: var(--ink-3); padding: 4px 8px; }
.dialog-body { padding: 16px 18px 20px; overflow-y: auto; }
/* 安装包开下之后：标题换成「开始下载了」，第一次打开那三步排到最前。 */
#download-dialog:not([data-started]) .when-started, #download-dialog[data-started] .when-choosing { display: none; }
#download-dialog[data-started] .download-dialog-body { display: flex; flex-direction: column; }
#download-dialog[data-started] .mac-install-guide { order: -1; margin-top: 0; font-size: 15px; color: var(--ink); }
#download-title:focus { outline: none; }
#download-dialog:not([data-started]) .download-switch > summary { display: none; }
.download-switch > summary { margin-top: 12px; font-size: 13px; color: var(--ink-3); cursor: pointer; }
.note { margin: 0; font-size: 13px; line-height: 1.6; color: var(--ink-3); }
.note a { color: var(--ink-2); }

/* 两栏只有两个外壳。.pair = 图文行：两栏内容块竖直居中对齐。.cols = 长内容并排（价格表+注意事项这类各自很长的栏）：顶对齐。图文两栏的外壳：两栏等高（外框上沿、下沿对齐），≤768px 单栏。图是界面截图时放进 .pair-panel：垫底面板撑满栏高，截图在里面居中、不裁切。 */
.pair { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 64px; align-items: stretch; }
.pair.flip > :first-child { order: 2; }
.pair > * { min-width: 0; display: flex; flex-direction: column; justify-content: center; }
.cols { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 440px), 1fr)); gap: 40px; align-items: start; }
.pair-panel { flex: 1; display: flex; align-items: center; justify-content: center; padding: 24px; background: var(--paper); border: 1px solid var(--line); border-radius: var(--radius-lg); }
.pair-panel img { width: 100%; height: auto; border-radius: 10px; }
@media (max-width: 768px) { .pair { grid-template-columns: 1fr; gap: 40px; } .pair.flip > :first-child { order: 0; } }
`

/** 首页与各单片展示页共用的画面壳 CSS（纯色底 + 1px 细线，无装饰外光；不包含在 quickstart 的 baseCss 中）。 */
export const filmFrameCss = `
.film-frame { position: relative; aspect-ratio: 16 / 9; border-radius: 16px; overflow: hidden; background: var(--ground); border: 1px solid var(--line); }
.film-frame[data-film-src] { cursor: pointer; }
@media (max-width: 560px) { .film-frame { border-radius: 12px; } }
.film-frame img, .film-frame video { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.film-frame video.film-video { object-fit: contain; background: #0b0b0c; }
.film-loop { opacity: 0; transition: opacity 400ms; }
.film-loop.playing { opacity: 1; }
`

/** 单片全宽展示块与开放画布演示说明样式（供 /features、/pricing、/skills、/prompts 共用）。 */
export const filmShowcaseCss = `${filmFrameCss}
.film-showcase { padding-block: 80px; border-bottom: 1px solid var(--line-soft); }
@media (max-width: 768px) { .film-showcase { padding-block: 48px; } }
.film-showcase-copy { margin-top: 28px; max-width: 46rem; display: flex; flex-direction: column; gap: 12px; }
.film-showcase-copy h2 { margin: 0; font-size: clamp(28px, 3.2vw, 44px); line-height: 1.18; letter-spacing: -0.018em; }
html[lang="en"] .film-showcase-copy h2 { line-height: 1.12; letter-spacing: -0.025em; }
.film-showcase-copy .body { margin: 0; color: var(--ink-2); font-size: 17px; line-height: 1.8; max-width: 42em; }
html[lang="en"] .film-showcase-copy .body { line-height: 1.65; }
.film-showcase-actions { margin-top: 8px; display: flex; flex-wrap: wrap; align-items: center; gap: 12px 24px; }
.film-showcase-actions .feature-link, .film-showcase-actions .feature-link + .feature-link { margin-top: 0; }
.film-watch {
  display: inline-flex; align-items: center; gap: 8px; min-height: 44px;
  padding: 10px 18px; border: 1px solid var(--line-strong); border-radius: 999px;
  font-family: var(--font-ui); font-size: 14px; font-weight: 500; line-height: 1.2;
  color: var(--ink); text-decoration: none;
  transition: transform 100ms ease-out, border-color 160ms ease, color 160ms ease;
}
.film-watch:hover { border-color: var(--accent); color: var(--accent); }
.film-watch:active { transform: scale(0.97); }
@media (prefers-reduced-motion: reduce) { .film-watch:active { transform: none; } }
.film-watch svg { flex: none; }
.film-disclosure-band { padding-block: 16px 36px; }
.film-disclosure { margin-top: 40px; padding: 20px 0 0; border: 0; border-top: 1px solid var(--line-soft); border-radius: 0; background: none; }
.film-disclosure-band .film-disclosure { margin-top: 0; }
.film-disclosure p { margin: 0; font-size: 15px; line-height: 1.65; color: var(--ink-3); }
.film-earth-credits { margin-top: 12px; font-size: 15px; color: var(--ink-3); }
.film-earth-credits summary { cursor: pointer; font-size: 14px; color: var(--ink-2); }
.film-earth-credits ul { margin: 8px 0 0; padding-left: 1.2em; display: grid; gap: 4px; }
.film-earth-credits p { margin-top: 8px; }
.film-earth-credits a { color: var(--ink-2); }
`

/** 只有首页用：首屏、宣传片位、01 价格 / 02 是你的 / 03 好用三段、社区。 */
const homeCss = `
.locale-hint { position: fixed; right: 16px; bottom: calc(16px + env(safe-area-inset-bottom)); z-index: 40; display: flex; align-items: center; gap: 2px; padding: 4px 4px 4px 16px; background: var(--paper); border: 1px solid var(--line-strong); border-radius: 999px; box-shadow: var(--shadow-window); font-size: 14px; }
.locale-hint[hidden] { display: none; }
.locale-hint a { color: var(--ink); font-weight: 500; white-space: nowrap; }
.locale-hint button { width: 32px; height: 32px; border: 0; border-radius: 999px; background: none; color: var(--ink-3); font-size: 18px; line-height: 1; cursor: pointer; }
.locale-hint button:hover { color: var(--ink); background: var(--line); }
.hero { padding: 72px 0 48px; text-align: center; }
.hero .wrap { display: flex; flex-direction: column; align-items: center; gap: 28px; }
.hero h1 { margin: 0; font-size: clamp(40px, 6.4vw, 88px); line-height: 1.12; letter-spacing: -0.01em; max-width: 14em; }
.hero .lede { margin: 0; }
.hero-actions { display: flex; flex-wrap: wrap; gap: 14px; justify-content: center; }
.hero-actions .button svg { flex: none; }
.hero .note { margin-top: -8px; }
.film-slot { padding-bottom: 120px; }
@media (max-width: 760px) { .film-slot { padding-bottom: 72px; } }
${filmFrameCss}
.live-slot { position: relative; }
[data-live-demo] > iframe.live-demo { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; opacity: 0; transition: opacity 400ms; }
[data-live-demo] > iframe.live-demo.ready { opacity: 1; }
.section-label { margin: 0; font-family: var(--font-mono); font-size: 13px; letter-spacing: 0.14em; color: var(--accent); }
.shot { margin: 0; border-radius: 14px; overflow: hidden; box-shadow: 0 0 0 1px var(--line); background: var(--paper); }
.shot img { width: 100%; height: auto; }
.stack { display: flex; flex-direction: column; gap: 20px; }
.stack > * { margin: 0; }
.section-head { max-width: 760px; }
.pair .body { max-width: 30em; }
.price-scroll { border: 1px solid var(--line); border-radius: 16px; overflow-x: auto; }
.price-table table { width: 100%; border-collapse: collapse; font-size: 16px; }
.price-table th, .price-table td { padding: 18px 22px; text-align: left; vertical-align: top; }
.price-table thead th { font-family: var(--font-mono); font-size: 12px; letter-spacing: 0.08em; font-weight: 500; color: var(--ink-3); }
.price-table tbody tr { border-top: 1px solid var(--line-soft); }
.price-table tbody th { font-weight: 400; color: var(--ink); }
.price-official { color: var(--ink-3); white-space: nowrap; }
.price-apimart { color: var(--accent); font-weight: 600; white-space: nowrap; font-variant-numeric: tabular-nums; }
.price-unit { display: block; margin-top: 4px; font-size: 13px; color: var(--ink-3); }
@media (max-width: 560px) { .price-table table { font-size: 15px; } .price-table th, .price-table td { padding: 14px 12px; } }
.price-table .note { margin-top: 14px; }
.ways { margin-top: 48px; display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 20px; }
.way { display: flex; flex-direction: column; gap: 16px; padding: 28px; background: var(--paper); border: 1px solid var(--line); border-radius: 16px; }
.way h3 { margin: 0; font-size: 20px; font-weight: 600; line-height: 1.4; }
.way p { margin: 0; font-size: 15px; line-height: 1.7; color: var(--ink-2); }
.way img { width: 100%; height: auto; border-radius: 10px; margin-top: auto; }
.repo-box { display: block; margin-top: auto; padding: 18px; border: 1px dashed var(--line-strong); border-radius: 10px; font-family: var(--font-mono); font-size: 13px; color: var(--ink-2); text-decoration: none; overflow-wrap: anywhere; }
.flow-shot { margin: 28px 0 0; border-radius: 16px; overflow: hidden; box-shadow: 0 0 0 1px var(--line), 0 30px 90px rgb(0 0 0 / 0.6); }
.flow-shot img { width: 100%; height: auto; }
.more-link { display: inline-block; margin-top: 24px; font-size: 15px; color: var(--accent); text-decoration: none; }
.more-link:hover { text-decoration: underline; }
.more-links { display: flex; flex-wrap: wrap; gap: 10px 24px; margin-top: 24px; }
.more-links .more-link { margin-top: 0; }
.link-row { margin-top: 28px; display: flex; flex-wrap: wrap; gap: 12px; }
.link-row .button { font-size: 15px; padding: 11px 20px; }
.qr-row { display: grid; grid-template-columns: repeat(2, minmax(0, 208px)); gap: 16px; width: 100%; max-width: 432px; min-width: 0; }
.qr-card { margin: 0; background: #ffffff; border-radius: var(--radius); padding: 16px 12px 14px; display: flex; flex-direction: column; align-items: center; text-align: center; min-width: 0; }
.qr-card img { width: 100%; max-width: 176px; height: auto; aspect-ratio: 1; }
.qr-card figcaption { display: grid; gap: 2px; margin-top: 8px; font-size: 13px; line-height: 1.4; color: #4a463f; overflow-wrap: anywhere; }
.qr-card strong { font-size: 15px; font-weight: 600; color: #15130f; }
.qr-card .qr-lapsed { display: none; }
.qr-row[data-expired="true"] { grid-template-columns: minmax(0, 272px); }
.qr-row[data-expired="true"] [data-group-qr], .qr-row[data-expired="true"] .qr-card .qr-live { display: none; }
.qr-row[data-expired="true"] .qr-card .qr-lapsed { display: grid; }
.qr-row[data-expired="true"] .qr-card img { max-width: 240px; }
.teams { margin-top: 40px; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 16px 32px; padding: 24px 28px; border: 1px solid var(--line); border-radius: 16px; background: var(--paper); }
.teams h3 { margin: 0; font-size: 18px; font-weight: 600; }
.teams p { margin: 4px 0 0; color: var(--ink-2); font-size: 15px; }
.teams .link-row { margin-top: 0; align-items: center; }
.teams-wechat { font-size: 15px; color: var(--ink-2); }
`

/** 只有快速上手用：步骤、截图、常见问题。 */
const quickstartCss = `
.qs-hero { padding-block: 64px 12px; }
.steps { list-style: none; margin: 0; padding: 0; counter-reset: step; }
.step { counter-increment: step; padding-block: 44px; border-top: 1px solid var(--line); }
.step-label { margin: 0; font-family: var(--font-mono); font-size: 12px; letter-spacing: 0.08em; text-transform: uppercase; color: var(--accent); }
.step-label::before { content: counter(step, decimal-leading-zero) " / "; }
.step h2 { margin-top: 8px; font-size: 26px; line-height: 1.3; }
.step p { margin: 10px 0 0; color: var(--ink-2); }
.qs-steps .shot { border-radius: var(--radius-lg); overflow: hidden; border: 1px solid var(--line); box-shadow: 0 24px 60px rgba(0, 0, 0, 0.5), 0 0 80px rgba(125, 180, 255, 0.08); background: var(--paper); }
.qs-steps .shot img { width: 100%; height: auto; display: block; }
.latest { margin: 0; font-family: var(--font-mono); font-size: 12px; color: var(--accent); }
.faq-head { margin-top: 48px; }
.faq { margin-top: 12px; }
.faq details { border-top: 1px solid var(--line); padding-block: 18px; }
.faq details:last-child { border-bottom: 1px solid var(--line); }
.faq summary { cursor: pointer; font-weight: 600; font-size: 17px; list-style: none; display: flex; justify-content: space-between; gap: 16px; }
.faq summary::-webkit-details-marker { display: none; }
.faq summary::after { content: "+"; font-family: var(--font-mono); font-weight: 500; color: var(--accent); }
.faq details[open] summary::after { content: "–"; }
.faq p { margin: 10px 0 0; color: var(--ink-2); max-width: 44em; }
.routes { margin-top: 16px; display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 14px; }
.route { background: var(--paper); border: 1px solid var(--line); border-radius: var(--radius); padding: 18px 20px; transition: border-color .16s ease; }
.route:hover { border-color: var(--accent); }
.route h3 { margin: 0; font-size: 17px; line-height: 1.4; }
.route p { margin: 6px 0 0; font-size: 15px; color: var(--ink-2); }
.route a { display: inline-block; margin-top: 10px; font-size: 14px; font-weight: 500; color: var(--accent); text-decoration: none; }
.next-links { margin-top: 16px; display: flex; flex-wrap: wrap; gap: 10px; }
.next-links .button { font-size: 15px; padding: 11px 20px; }
`

/** 每页只带自己用得到的样式（评审：快速上手曾把首页的样式整份带上）。 */
export function pageCss(pageKey) {
  return baseCss + (pageKey === 'home' ? homeCss : quickstartCss)
}
