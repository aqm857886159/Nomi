// 模型页作品墙（方案 A）：转存的静音循环短片，站内 <video> 直放，不嵌任何第三方播放器。
// 条数怎么排见 clips.mjs 的 wallRowCounts；点开是页面内的原生 <dialog>（作者、出处、原帖链接、声音开关）。
import { note } from '../note.mjs'
import { escapeAttr, escapeText, externalAttrs } from '../shell.mjs'
import { CLIP_MAX_UPSCALE, clipPosterSrc, clipPreviewSrc, clipSrc, formatClipRange, wallRowCounts, wallSpan } from './clips.mjs'

const LABELS = {
  'zh-CN': {
    open: '看原帖 ↗', close: '关闭', prev: '上一条', next: '下一条', play: '放大播放：', soundOn: '开声音', soundOff: '关声音',
    range: (r) => `截自原帖 ${r}`,
    foot: '截自原帖 · 版权归作者',
    footBorrowed: (name) => `以下是 ${name} 的作品 · 截自原帖 · 版权归作者`,
    heading: '大家用它做了什么',
    headingBorrowed: (name) => `大家用 ${name} 做了什么`,
  },
  en: {
    open: 'View original ↗', close: 'Close', prev: 'Previous', next: 'Next', play: 'Play larger: ', soundOn: 'Sound on', soundOff: 'Sound off',
    range: (r) => `Clipped from the post at ${r}`,
    foot: 'Clipped from the original posts · © the creators',
    footBorrowed: (name) => `Works made with ${name} · clipped from the original posts · © the creators`,
    heading: 'What people made with it',
    headingBorrowed: (name) => `What people made with ${name}`,
  },
}

const icon = (d) => `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`
const I_CLOSE = icon('<path d="M6 6l12 12M18 6L6 18"/>')
const I_PREV = icon('<path d="M15 5l-7 7 7 7"/>')
const I_NEXT = icon('<path d="M9 5l7 7-7 7"/>')

function metaLine(work) {
  return [work.platformLabel, work.heatLabel, work.publishedAt].filter(Boolean).join(' · ')
}

export function renderTile({ clip, work }, index, locale, spanClass, { label } = {}) {
  const t = LABELS[locale]
  const author = work.authorDisplay || work.author
  const data = [
    ['index', index], ['w', clip.width], ['h', clip.height], ['author', author], ['meta', metaLine(work)],
    ['range', t.range(formatClipRange(clip))], ['url', work.url], ['src', clipSrc(clip.id)], ['poster', clipPosterSrc(clip.id)],
  ].map(([k, v]) => `data-${k}="${escapeAttr(String(v))}"`).join(' ')
  return `<button type="button" class="mp-clip${spanClass}" data-clip ${data} aria-label="${escapeAttr(`${t.play}${label || author}`)}"><video muted loop playsinline preload="none" width="${clip.width}" height="${clip.height}" poster="${escapeAttr(clipPosterSrc(clip.id))}" src="${escapeAttr(clipPreviewSrc(clip.id))}" tabindex="-1" aria-hidden="true"></video>${label ? '' : `<span class="mp-clip-chip">${escapeText(author)}</span>`}</button>`
}

export function renderDialog(locale) {
  const t = LABELS[locale]
  const btn = (label, svg, attr) => `<button type="button" class="mp-clip-btn" aria-label="${escapeAttr(label)}" ${attr}>${svg}</button>`
  return `<dialog class="mp-clip-dialog" id="mp-clip-dialog" data-board="model.work-open" aria-label="${escapeAttr(t.heading)}">
  <div class="mp-clip-stage"><video loop playsinline muted data-dialog-video></video></div>
  <div class="mp-clip-info">
    <div class="mp-clip-close">${btn(t.close, I_CLOSE, 'data-close')}</div>
    <p class="mp-clip-author" data-f="author"></p>
    <p data-f="meta"></p>
    <p data-f="range"></p>
    <div class="actions">
      <a class="button" data-f="url" href="#" ${externalAttrs}>${escapeText(t.open)}</a>
      <button type="button" class="button" data-sound aria-pressed="false" data-on="${escapeAttr(t.soundOn)}" data-off="${escapeAttr(t.soundOff)}">${escapeText(t.soundOn)}</button>
    </div>
    <div class="mp-clip-nav">${btn(t.prev, I_PREV, 'data-prev')}${btn(t.next, I_NEXT, 'data-next')}<span class="mp-clip-count" data-f="count"></span></div>
  </div>
</dialog>`
}

/**
 * 作品区三种形态：0 条没有；1 条放进首屏右栏（mode: 'single'）；2 条及以上是首屏文字下方的整张网格（mode: 'wall'）。
 * 返回的 html 里 h2#cases 是给读屏和旧锚点留的（视觉上不显示）。
 */
export function renderWorksZone(selection, locale) {
  const clips = selection.clips ?? []
  if (clips.length === 0) return { mode: 'none', html: '' }
  const t = LABELS[locale]
  const heading = selection.borrowed && selection.ownerName ? t.headingBorrowed(selection.ownerName) : t.heading
  const foot = selection.borrowed && selection.ownerName ? t.footBorrowed(selection.ownerName) : t.foot
  const head = `<h2 id="cases" class="visually-hidden">${escapeText(heading)}</h2>`
  const footHtml = note(escapeText(foot))

  if (clips.length === 1) {
    return {
      mode: 'single',
      html: `<div class="mp-works is-single" aria-labelledby="cases" data-board="model.works-wall" data-works-count="1">${head}${renderTile(clips[0], 0, locale, '')}${footHtml}${renderDialog(locale)}</div>`,
    }
  }

  let index = 0
  const tiles = wallRowCounts(clips.length).flatMap((perRow) =>
    Array.from({ length: perRow }, () => renderTile(clips[index], index++, locale, ` is-span-${wallSpan(perRow)}`)),
  )
  return {
    mode: 'wall',
    html: `<div class="mp-works is-wall" role="region" aria-labelledby="cases" data-board="model.works-wall" data-works-count="${clips.length}">${head}<div class="mp-wall" data-wall>${tiles.join('')}</div>${footHtml}${renderDialog(locale)}</div>`,
  }
}

/** 宫格只放预览版（无音轨、宽 640），同时播的条数有上限，按露出面积最大挑；点开才加载带声音的成片。 */
export const WALL_MAX_PLAYING = 4
export const WALL_MAX_PLAYING_NARROW = 2
export const WALL_NARROW_PX = 768

export function worksWallClientJs() {
  return `(() => {
  const tiles = [...document.querySelectorAll('[data-clip]')]
  const previews = [...tiles, ...document.querySelectorAll('[data-demo]')]
  const dialog = document.getElementById('mp-clip-dialog')
  if (!tiles.length || !dialog) return
  const saveData = Boolean(navigator.connection && navigator.connection.saveData)
  const still = saveData || window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const stage = dialog.querySelector('[data-dialog-video]')
  const field = (name) => dialog.querySelector('[data-f="' + name + '"]')
  const sound = dialog.querySelector('[data-sound]')
  const area = new Map()
  let current = 0
  const paused = new Set(still ? previews : [])
  // 页面只允许用户刚选中的一条发声。退出视口或整段播完，回到静音预览。
  let listening
  const stopSound = () => {
    if (!listening) return
    const { button, video } = listening
    listening = null
    video.muted = true
    video.loop = true
    button.setAttribute('aria-pressed', 'false')
    button.querySelector('span').textContent = button.dataset.play
  }
  const limit = () => (window.innerWidth <= ${WALL_NARROW_PX} ? ${WALL_MAX_PLAYING_NARROW} : ${WALL_MAX_PLAYING})
  const settle = () => {
    const winners = new Set()
    if (!dialog.open && !document.hidden && !document.querySelector('[data-zoom][open]')) {
      ;[...area.entries()].filter(([tile, a]) => a > 0 && !paused.has(tile)).sort((a, b) => b[1] - a[1]).slice(0, limit()).forEach(([tile]) => winners.add(tile))
    }
    if (listening && !winners.has(listening.tile)) {
      const { tile } = listening
      if (winners.size && area.get(tile) > 0 && !paused.has(tile)) {
        // 密集片墙中，用户亲自点开的片段优先于更靠近视口中心的自动预览。
        if (winners.size >= limit()) winners.delete([...winners].at(-1))
        winners.add(tile)
      } else stopSound()
    }
    previews.forEach((tile) => {
      const video = tile.querySelector('video')
      if (winners.has(tile)) video.play().catch(() => {})
      else video.pause()
    })
  }
  const io = new IntersectionObserver((entries) => {
    for (const entry of entries) area.set(entry.target, entry.isIntersecting ? entry.intersectionRect.width * entry.intersectionRect.height : 0)
    settle()
  }, { threshold: [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1] })
  const watch = () => previews.forEach((tile) => { io.unobserve(tile); io.observe(tile) })
  window.addEventListener('resize', settle, { passive: true })
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) setMuted(true)
    settle()
  })
  const zoom = document.querySelector('[data-zoom]')
  if (zoom) {
    document.querySelectorAll('[data-enlarge]').forEach((btn) => btn.addEventListener('click', () => {
      const image = btn.querySelector('img').cloneNode()
      image.loading = 'eager'
      zoom.querySelector('div').replaceChildren(image)
      zoom.showModal()
      document.body.classList.add('mp-lock')
      settle()
    }))
    zoom.addEventListener('click', (e) => { if (e.target === zoom) zoom.close() })
    zoom.addEventListener('close', () => {
      document.body.classList.remove('mp-lock')
      zoom.querySelector('div').replaceChildren()
      settle()
    })
  }
  document.querySelectorAll('[data-motion]').forEach((btn) => {
    const tile = previews.find((t) => t.dataset.index === btn.dataset.motion)
    if (!tile) return
    if (still) { btn.classList.add('paused'); btn.setAttribute('aria-label', btn.dataset.play) }
    btn.addEventListener('click', () => {
      if (paused.has(tile)) paused.delete(tile)
      else paused.add(tile)
      btn.setAttribute('aria-label', paused.has(tile) ? btn.dataset.play : btn.dataset.pause)
      btn.classList.toggle('paused', paused.has(tile))
      settle()
    })
  })
  document.querySelectorAll('[data-listen]').forEach((button) => {
    const box = button.parentElement
    const tile = box.matches('[data-demo]') ? box : box.querySelector('[data-clip]')
    const video = tile.querySelector('video')
    const motion = box.querySelector('[data-motion]')
    button.addEventListener('click', () => {
      const wasPlaying = listening?.tile === tile
      stopSound()
      if (wasPlaying) return
      paused.delete(tile)
      motion.classList.remove('paused')
      motion.setAttribute('aria-label', motion.dataset.pause)
      const request = { tile, button, video }
      listening = request
      if (tile.dataset.src && video.getAttribute('src') !== tile.dataset.src) video.src = tile.dataset.src
      else video.currentTime = 0
      video.muted = false
      video.loop = false
      button.setAttribute('aria-pressed', 'true')
      button.querySelector('span').textContent = button.dataset.mute
      video.play().catch(() => { if (listening === request) stopSound() })
    })
    video.addEventListener('ended', () => {
      if (listening?.tile !== tile) return
      stopSound()
      if (still) motion.click()
      else settle()
    })
  })
  const setMuted = (muted) => {
    stage.muted = muted
    sound.setAttribute('aria-pressed', String(!muted))
    sound.textContent = muted ? sound.dataset.on : sound.dataset.off
  }
  const show = (index) => {
    current = (index + tiles.length) % tiles.length
    const d = tiles[current].dataset
    dialog.classList.toggle('is-vertical', Number(d.h) > Number(d.w))
    dialog.style.setProperty('--mp-clip-w', Math.round(Number(d.w) * ${CLIP_MAX_UPSCALE}) + 'px')
    dialog.style.setProperty('--mp-clip-ratio', d.w + ' / ' + d.h)
    field('author').textContent = d.author
    field('meta').textContent = d.meta
    field('range').textContent = d.range
    field('url').href = d.url
    field('count').textContent = (current + 1) + ' / ' + tiles.length
    stage.controls = true
    stage.poster = d.poster
    stage.src = d.src
    setMuted(true)
    stage.play().catch(() => {})
  }
  tiles.forEach((tile, index) => tile.addEventListener('click', () => {
    stopSound()
    previews.forEach((t) => t.querySelector('video').pause())
    show(index)
    document.body.classList.add('mp-lock')
    dialog.showModal()
  }))
  dialog.addEventListener('close', () => {
    stage.pause()
    stage.removeAttribute('src')
    stage.load()
    document.body.classList.remove('mp-lock')
    settle()
  })
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close()
    else if (event.target.closest('[data-close]')) dialog.close()
    else if (event.target.closest('[data-prev]')) show(current - 1)
    else if (event.target.closest('[data-next]')) show(current + 1)
    else if (event.target.closest('[data-sound]')) {
      if (stage.muted) stage.currentTime = 0
      setMuted(!stage.muted)
      if (!stage.muted) stage.play().catch(() => setMuted(true))
    }
  })
  stage.addEventListener('volumechange', () => {
    sound.setAttribute('aria-pressed', String(!stage.muted))
    sound.textContent = stage.muted ? sound.dataset.on : sound.dataset.off
  })
  dialog.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowLeft') show(current - 1)
    else if (event.key === 'ArrowRight') show(current + 1)
  })
  watch()
})()`
}
