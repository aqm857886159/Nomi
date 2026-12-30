import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { contentByLocale } from './content.mjs'

// 分享卡（1200×630，og:image / twitter:image 用）：A 稿「片场暗房」（D-1207-site-style-a），跟首页首屏同一句主张、同一张海报。
// 主句直接读 content.mjs 的 hero.titleLines（唯一来源），首页改主句，重新跑 scripts/render-marketing-social-previews.mjs 即可。
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const dataUri = (relativePath, mediaType) => `data:${mediaType};base64,${fs.readFileSync(path.join(root, relativePath)).toString('base64')}`

const points = {
  'zh-CN': ['同样的模型，价格更低', '用你自己的 Key、中转站或本地 ComfyUI', '剧本到成片，一张画布'],
  en: ['Same models, lower prices', 'Your own key, relay or local ComfyUI', 'Script to finished film on one canvas'],
}

const escape = (value) => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')

export function renderSocialCard(locale) {
  const content = contentByLocale[locale]
  if (!content || !points[locale]) throw new Error(`Unknown social-card locale: ${locale}`)
  const title = content.hero.titleLines
  const poster = dataUri(`marketing/assets/home-2026-12-07/poster-${locale === 'zh-CN' ? 'zh' : 'en'}.webp`, 'image/webp')
  const serifText = [...new Set([...`Nomi${title.join('')}`].filter((char) => char.trim()))].join('')
  const fonts = `https://fonts.googleapis.com/css2?family=Noto+Serif+SC:wght@700&display=block&text=${encodeURIComponent(serifText)}`
  return `<!doctype html>
<html lang="${escape(content.htmlLang)}">
<head><meta charset="utf-8" />
<link rel="stylesheet" href="${escape(fonts)}" />
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500&family=JetBrains+Mono:wght@500&display=block" />
<style>
*{box-sizing:border-box}html,body{margin:0;width:1200px;height:630px;overflow:hidden}
body{background:#0b0b0c;color:#f2efe8;font-family:Inter,"PingFang SC",sans-serif}
.card{position:relative;width:100%;height:100%;padding:56px 64px;background:radial-gradient(900px 520px at 88% 70%,rgb(125 180 255 / .16),transparent 70%)}
.wordmark{font:700 30px/1 "Noto Serif SC","Songti SC",serif}
.eyebrow{margin:58px 0 0;font:500 13px/1 "JetBrains Mono",Menlo,monospace;letter-spacing:.14em;color:#8e897f}
h1{margin:22px 0 0;max-width:600px;font:700 ${locale === 'en' ? '58px/1.08' : '60px/1.14'} "Noto Serif SC","Songti SC",serif;letter-spacing:${locale === 'en' ? '-.01em' : '0'}}
ul{position:absolute;left:64px;bottom:56px;margin:0;padding:0;list-style:none;display:grid;gap:10px;font-size:19px;color:#b9b4aa}
li{display:flex;align-items:center;gap:12px}li::before{content:"";width:6px;height:6px;border-radius:50%;background:#7db4ff}
.frame{position:absolute;left:680px;top:150px;width:640px;aspect-ratio:16/9;border-radius:18px;overflow:hidden;box-shadow:0 0 0 1px #3a3833,0 30px 90px rgb(125 180 255 / .22)}
.frame img{display:block;width:100%;height:100%;object-fit:cover}
</style></head>
<body><main class="card">
  <div class="wordmark">Nomi</div>
  <p class="eyebrow">${escape(content.hero.eyebrow)}</p>
  <h1>${title.map(escape).join('<br />')}</h1>
  <ul>${points[locale].map((point) => `<li>${escape(point)}</li>`).join('')}</ul>
  <div class="frame"><img src="${poster}" alt="" /></div>
</main></body></html>`
}
