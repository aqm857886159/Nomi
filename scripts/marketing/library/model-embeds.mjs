// 模型页官方播放器与嵌入卡片（B站官方外链 iframe、YouTube lite-youtube-embed facade、X 官方 blockquote + 近视口 widgets.js、以及 GitHub 白名单许可证固定 40 位提交号 jsDelivr 演示媒体）。
// 不下载、不转存、不直链任何第三方封面或视频。
import { escapeAttr, escapeText, externalAttrs } from '../shell.mjs'

export const LITE_YT_CSS_HREF = '/assets/vendor/lite-yt-embed-0.4.0.css'
export const LITE_YT_JS_HREF = '/assets/vendor/lite-yt-embed-0.4.0.js'

export function liteYoutubeHeadTags() {
  return `<link rel="stylesheet" href="${LITE_YT_CSS_HREF}" />
<script src="${LITE_YT_JS_HREF}" defer></script>`
}

export function xEmbedObserverJs() {
  return `(() => {
  const targets = document.querySelectorAll('[data-official-embed="x"]')
  if (!targets.length) return
  let loaded = false
  const loadWidgets = () => {
    if (loaded) return
    loaded = true
    const script = document.createElement('script')
    script.src = 'https://platform.twitter.com/widgets.js'
    script.async = true
    script.charset = 'utf-8'
    document.head.appendChild(script)
  }
  if (!('IntersectionObserver' in window)) {
    loadWidgets()
    return
  }
  const io = new IntersectionObserver((entries) => {
    if (entries.some((entry) => entry.isIntersecting)) {
      io.disconnect()
      loadWidgets()
    }
  }, { rootMargin: '40px 0px' })
  targets.forEach((node) => io.observe(node))
})()`
}

export function phonebarObserverJs() {
  return `(() => {
  const bar = document.querySelector('.mp-phonebar')
  const heroActions = document.querySelector('.mp-hero .mp-actions')
  const band = document.getElementById('in-nomi')
  if (!bar || !heroActions) return
  const sync = () => {
    const pastHero = heroActions.getBoundingClientRect().bottom < 0
    const atBand = band ? band.getBoundingClientRect().top < window.innerHeight - 24 : false
    bar.classList.toggle('is-stuck', pastHero && !atBand)
  }
  sync()
  window.addEventListener('scroll', sync, { passive: true })
  window.addEventListener('resize', sync, { passive: true })
})()`
}

function renderWorkMetaLine(work, locale) {
  const isZh = locale === 'zh-CN'
  const seeLabel = isZh ? '看原帖 ↗' : 'Open original ↗'
  const parts = [work.authorDisplay, work.heatLabel, work.shortDate]
    .filter(Boolean)
    .map((part) => escapeText(part))
  parts.push(`<a href="${escapeAttr(work.url)}" ${externalAttrs}>${escapeText(seeLabel)}</a>`)
  return parts.join(' · ')
}

export function renderWorkMediaFrame(work, locale, { hero = false } = {}) {
  const isZh = locale === 'zh-CN'
  const boxClass = hero ? 'mp-player-box is-hero' : 'mp-player-box'

  if (work.platform === 'bilibili') {
    const bvid = work.platformId?.bvid ?? ''
    const src = `https://player.bilibili.com/player.html?bvid=${encodeURIComponent(bvid)}&autoplay=0`
    return `<div class="${boxClass}" data-official-player="bilibili"><iframe src="${escapeAttr(src)}" title="${escapeAttr(work.readBack)}" loading="lazy" scrolling="no" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div>`
  }

  if (work.platform === 'youtube') {
    const videoId = work.platformId?.videoId ?? ''
    const playVerb = isZh ? '播放' : 'Play'
    const badgeText = hero && work.heatLabel
      ? `YouTube · ${work.heatLabel}`
      : 'YouTube'
    return `<div class="${boxClass}" data-official-player="youtube"><lite-youtube videoid="${escapeAttr(videoId)}" playlabel="${escapeAttr(`${playVerb}: ${work.readBack}`)}" params="rel=0"></lite-youtube><span class="mp-yt-badge${hero ? ' is-hero' : ''}" aria-hidden="true">${escapeText(badgeText)}</span></div>`
  }

  if (work.platform === 'github' && work.media) {
    if (work.media.type === 'image') {
      return `<div class="${boxClass}" data-official-player="github"><img src="${escapeAttr(work.media.url)}" alt="${escapeAttr(work.readBack)}" loading="lazy" decoding="async" /></div>`
    }
    return `<div class="${boxClass}" data-official-player="github"><video controls preload="none" playsinline src="${escapeAttr(work.media.url)}"></video></div>`
  }

  // X 官方嵌入（blockquote + 近视口加载 widgets.js；断网或脚本被拦时退回原帖文字与链接）
  return `<div class="mp-x-embed" data-official-embed="x"><blockquote class="twitter-tweet" data-theme="dark" data-dnt="true"><p>${escapeText(work.readBack)}</p>&mdash; ${escapeText(work.author)} <a href="${escapeAttr(work.url)}" ${externalAttrs}>${escapeText(work.publishedAt)}</a></blockquote></div>`
}

export function renderHeroWorkFigure(work, locale) {
  if (!work) return ''
  if (work.platform === 'x') {
    return `<figure class="mp-herofig" data-board="model.hero-work">${renderWorkMediaFrame(work, locale, { hero: true })}</figure>`
  }
  return `<figure class="mp-herofig" data-board="model.hero-work">
  ${renderWorkMediaFrame(work, locale, { hero: true })}
  <figcaption class="mp-herocap">
    <span class="mp-work-title">${escapeText(work.readBack)}</span>
    <span class="mp-work-meta">${renderWorkMetaLine(work, locale)}</span>
  </figcaption>
</figure>`
}

function renderWallCard(work, locale) {
  if (work.platform === 'x') {
    return renderWorkMediaFrame(work, locale)
  }
  return `<article class="mp-work-card">
  ${renderWorkMediaFrame(work, locale)}
  <p class="mp-work-title">${escapeText(work.readBack)}</p>
  <p class="mp-work-meta">${renderWorkMetaLine(work, locale)}</p>
</article>`
}

export function renderWorksWallSection(selection, locale) {
  const { wallMedia, wallX, checkedAt } = selection
  if (!wallMedia.length && !wallX.length) return ''
  const isZh = locale === 'zh-CN'
  const heading = selection.borrowed && selection.ownerName
    ? (isZh ? `大家用 ${selection.ownerName} 做了什么` : `What people made with ${selection.ownerName}`)
    : (isZh ? '大家用它做了什么' : 'What people made with it')
  const mediaRow = wallMedia.length
    ? `<div class="mp-wall-grid" data-works-media-grid>${wallMedia.map((w) => renderWallCard(w, locale)).join('\n')}</div>`
    : ''
  const xRow = wallX.length
    ? `<div class="mp-wall-grid mp-wall-x" data-works-x-grid>${wallX.map((w) => renderWallCard(w, locale)).join('\n')}</div>`
    : ''
  const dateLabel = checkedAt ?? '2026-12-12'
  const footnote = isZh
    ? `作品归原作者，在页面里用各平台官方播放器直接播，Nomi 不转存；热度读于 ${dateLabel}。所在网络打不开某个平台时，那一格显示原帖文字和链接。`
    : `Works belong to their creators and play right here in each platform’s official player; Nomi stores no copies. Counts read ${dateLabel}. When a platform is unreachable on your network, that slot falls back to the original post text and link.`

  return `<section class="mp-sec" aria-labelledby="cases" data-board="model.works-wall">
  <div class="mp-sec-head"><h2 id="cases">${escapeText(heading)}</h2></div>
  ${mediaRow}
  ${xRow}
  <p class="mp-sec-foot">${escapeText(footnote)}</p>
</section>`
}
