import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { siteTokensCss } from '../lib/siteStyleRules.mjs'
import { contentByLocale, homeShot } from './content.mjs'

// 分享卡（1200×630，og:image / twitter:image 用）：和首页首屏同一句大标题、同一句小字、同一张画面，用同一份底子。
// 首页改主句或换首屏画面，重新跑 scripts/render-marketing-social-previews.mjs 即可。
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const dataUri = (relativePath, mediaType) => `data:${mediaType};base64,${fs.readFileSync(path.join(root, relativePath)).toString('base64')}`
const CARD_LOCALES = new Set(['zh-CN', 'en'])

const escape = (value) => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')

export function renderSocialCard(locale) {
  const content = contentByLocale[locale]
  if (!content || !CARD_LOCALES.has(locale)) throw new Error(`Unknown social-card locale: ${locale}`)
  const picture = dataUri(`marketing${homeShot('hero', locale).src}`, 'image/webp')
  const logo = dataUri('marketing/assets/nomi-logo.svg', 'image/svg+xml')
  return `<!doctype html>
<html lang="${escape(content.htmlLang)}">
<head><meta charset="utf-8" />
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600&display=block" />
<style>
${siteTokensCss()}
* { box-sizing: border-box; }
html, body { margin: 0; width: 1200px; height: 630px; overflow: hidden; }
body { background: var(--bg-canvas); color: var(--fg-primary); font-family: var(--font-sans); }
main { display: flex; flex-direction: column; height: 100%; padding: var(--space-5) var(--space-6) 0; }
.brand { display: flex; align-items: center; gap: var(--space-2); font-size: var(--text-lead); font-weight: 600; }
.brand img { width: var(--space-5); height: var(--space-5); }
h1 { margin: var(--space-4) 0 0; font-size: var(--text-hero); font-weight: 600; line-height: var(--leading-tight); letter-spacing: -0.02em; }
p { margin: var(--space-3) 0 var(--space-5); color: var(--fg-secondary); font-size: var(--text-lead); line-height: var(--leading-body); }
.shot { flex: 1; min-height: 0; border: 1px solid var(--border-subtle); border-bottom: 0; border-radius: var(--radius-card) var(--radius-card) 0 0; background: url("${picture}") top center / cover; }
</style></head>
<body><main>
  <div class="brand"><img src="${logo}" alt="" />Nomi</div>
  <h1>${content.hero.titleLines.map(escape).join(locale === 'en' ? '<br />' : '')}</h1>
  <p>${escape(content.hero.lede)}</p>
  <div class="shot"></div>
</main></body></html>`
}
