// One bilingual record owns the watch page, captions, feature link and machine-readable summary.
import { contentByLocale } from './content.mjs'
import { localizedRoutes, outputPathFromRoute } from './routes.mjs'
import { renderBreadcrumbs } from './library/common.mjs'
import { libraryCss } from './library/styles.mjs'
import { buildMetadata } from './metadata.mjs'
import { escapeAttr, escapeText, localizedPath, otherLocale, renderDocument } from './shell.mjs'
import { lessons } from './watch-lessons.mjs'

const lessonLocales = (item) => Object.keys(localizedRoutes(lessonPath(item))).filter((locale) => item[locale])

// One projection owns the local edit, including genuine silent gaps between captions.
function lessonTimeline(item, locale) {
  const copy = item[locale]
  const { cues, chapters = [], times, endAt } = copy
  const invalid = message => { throw new Error(item.slug + ' (' + locale + '): ' + message) }
  if (!Array.isArray(times) || !Array.isArray(cues) || times.length !== cues.length + 1 || !cues.length) invalid('missing caption')
  if (cues.some(text => !text?.trim() || /[\r\n]|-->/.test(text))) invalid('invalid cue text')
  if (!copy.publishedAt || !Number.isFinite(Date.parse(copy.publishedAt))) invalid('missing publication date')
  if (!Number.isInteger(item.width) || !Number.isInteger(item.height) || item.width < 1 || item.height < 1) invalid('invalid dimensions')
  const seconds = times.map(cueSeconds)
  const duration = seconds.at(-1)
  const ends = cues.map((_, i) => endAt?.[i] ?? times[i + 1])
  if (seconds.some(time => !Number.isFinite(time) || time < 0)) invalid('invalid timestamp')
  ends.forEach((end, i) => {
    const stop = cueSeconds(end)
    if (!(seconds[i] < stop && stop <= seconds[i + 1])) invalid('caption boundary ' + i)
  })
  if (chapters.some(([index, name]) => !Number.isInteger(index) || index < 0 || !name?.trim())) invalid('invalid chapter')
  const offsets = chapters.map(([index]) => index === 0 ? 0 : seconds[index])
  if (offsets.length && offsets[0] !== 0) invalid('missing opening chapter')
  if (offsets.some((time, i) => !(time < duration) || (i && time <= offsets[i - 1]))) invalid('chapter order')
  if (copy.replay?.some(([index]) => !(seconds[index] < duration))) invalid('replay outside the edit')
  return { times, ends, seconds, duration, offsets }
}

const lessonPath = (lesson) => '/watch/' + lesson.slug
function cueSeconds(time) {
  if (typeof time !== 'string' || !/^\d{2}:[0-5]\d\.\d{3}$/.test(time)) return NaN
  const [minutes, seconds] = time.split(':').map(Number)
  return minutes * 60 + seconds
}
const timelineJs = `(() => {
  const player = document.getElementById('lesson')
  if (!player) return
  const cues = [...document.querySelectorAll('.lesson-transcript a[data-cue]')]
  const chapters = [...document.querySelectorAll('.lesson-chapters a[data-cue]')]
  const links = document.querySelectorAll('a[data-cue]')
  const asNumber = element => Number(element.dataset.cue)
  const reader = document.querySelector('.lesson-reader')
  let displayed = null
  const line = reader?.querySelector('p')
  const highlight = (items, t) => {
    const current = items.findLast(row => asNumber(row) <= t && (!row.dataset.end || t < Number(row.dataset.end)))
    for (const row of items) {
      if (row === current) {
        if (!row.hasAttribute('aria-current')) row.setAttribute('aria-current', 'time')
      } else if (row.hasAttribute('aria-current')) row.removeAttribute('aria-current')
    }
    return current
  }
  const update = () => {
    const cue = highlight(cues, player.currentTime)
    if (reader?.open) {
      const words = cue?.closest('li').querySelector('.lesson-words').textContent ?? ''
      const text = words.replace(/([。！？])(?=[^」”])/g, '$1\\n').replace(/([.!?]) (?=[A-Z])/g, '$1\\n')
      line.classList.toggle('lesson-reader-start', !text && player.paused && player.currentTime === 0)
      if (displayed !== text) {
        displayed = text
        line.replaceChildren(...(text ? text.split('\\n') : []).map(sentence => {
          const span = document.createElement('span')
          span.textContent = sentence
          return span
        }))
      }
    }
    highlight(chapters, player.currentTime)
  }
  if (reader) {
    reader.hidden = false
    const track = player.textTracks[0]
    track?.addEventListener('cuechange', update)
    reader.addEventListener('toggle', () => {
      if (reader.open && track?.mode === 'disabled') track.mode = 'hidden'
      update()
    })
  }
  player.addEventListener('timeupdate', update)
  player.addEventListener('seeked', update)
  player.addEventListener('play', update)
  const seek = (value, play) => {
    if (!value || !value.trim()) return
    const seconds = Number(value)
    if (!Number.isFinite(seconds) || seconds < 0 || seconds >= player.duration) return
    player.currentTime = seconds
    if (play) {
      player.focus({ preventScroll: true })
      const rect = player.getBoundingClientRect()
      if (rect.top < 0 || rect.bottom > innerHeight) player.scrollIntoView({ block: 'center', behavior: 'instant' })
      player.play().catch(() => {})
    }
    update()
  }
  const readTime = () => seek(new URLSearchParams(location.search).get('t'), false)
  if (player.readyState >= 1) readTime()
  else player.addEventListener('loadedmetadata', readTime, { once: true })
  for (const link of links) link.addEventListener('click', event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button !== 0) return
    event.preventDefault()
    if (player.readyState < 1) {
      player.addEventListener('loadedmetadata', () => seek(link.dataset.cue, true), { once: true })
      player.load()
    } else seek(link.dataset.cue, true)
    if (location.protocol !== 'file:') {
      const url = new URL(location.href)
      url.searchParams.set('t', link.dataset.cue)
      history.replaceState(null, '', url)
    }
  })
  const correspondingTime = time => {
    if (!chapters.length) return time
    const index = chapters.findLastIndex(row => asNumber(row) <= time)
    const cue = chapters[index]
    const next = chapters[index + 1]
    const from = asNumber(cue)
    const to = next ? asNumber(next) : Number(player.dataset.duration)
    const mappedFrom = Number(cue.dataset.alternate)
    const mappedTo = Number(next ? next.dataset.alternate : player.dataset.alternate)
    const t = Math.max(0, Math.min(1, (time - from) / (to - from)))
    return Math.min(mappedTo - 0.001, mappedFrom + t * (mappedTo - mappedFrom))
  }
  const alternates = document.querySelectorAll('a[data-locale-choice]')
  for (const alternate of alternates) alternate.addEventListener('click', () => {
    const url = new URL(alternate.href)
    if (player.currentTime > 0 && player.currentTime < player.duration) url.searchParams.set('t', correspondingTime(player.currentTime).toFixed(3))
    else url.searchParams.delete('t')
    alternate.href = url.href
  })
})()`
const mediaStem = (lesson, locale) => '/assets/video/watch/' + lesson.slug + (locale === 'en' ? '-en' : '-zh')

export function lessonTracks() {
  return lessons.flatMap((item) => lessonLocales(item).map((locale) => {
    const { cues } = item[locale]
    const { times, ends } = lessonTimeline(item, locale)
    const lines = cues.map((cue, i) => times[i] + ' --> ' + ends[i] + '\n' + cue)
    return { relativePath: 'marketing' + mediaStem(item, locale) + '.vtt', contents: 'WEBVTT\n\n' + lines.join('\n\n') + '\n' }
  }))
}

export function lessonLink(feature, locale) {
  return lessons.filter(row => row.feature === feature && row[locale]).map(item => {
    const seconds = Math.round(lessonTimeline(item, locale).duration)
    const label = (locale === 'en' ? 'Watch ' + seconds + 's · ' : '看 ' + seconds + ' 秒演示 · ') + item[locale].short
    return '<a class="feature-link" href="' + localizedPath(locale, lessonPath(item)) + '">' + escapeText(label) + ' →</a>'
  }).join('')
}

// 上手页、模型页通向分镜课的固定入口：指第一课，其余两课沿「下一课」走得到。没有这门语言的课就不给。
export function lessonEntry(locale) {
  const first = lessons[0]
  return first[locale] ? { path: lessonPath(first), label: locale === 'en' ? 'Storyboarding lessons' : '分镜课' } : null
}

// 模型对比总表的固定入口（上手页、没有分数区的模型页共用）。放这里而不是 library/data.mjs：
// 快速上手页的依赖链不能带第三方包（发版刷新在没有 node_modules 的目录里渲染它）。
export const compareEntry = (locale) => ({ path: '/models/compare', label: locale === 'en' ? 'Model comparison' : '模型对比总表' })

export function lessonIndex(base, detailed = false) {
  return lessons.map((item) => {
    const path = lessonPath(item)
    const link = '- [' + item.en.title + '](' + base + '/en' + path + ') · [' + item['zh-CN'].title + '](' + base + path + ')'
    return detailed ? link + '\n  ' + item.en.answer + ' ' + item.en.steps[2] : link
  }).join('\n')
}

function renderWatch(item, locale, runtimeFacts) {
  const zh = locale === 'zh-CN'
  const content = contentByLocale[locale]
  const copy = item[locale]
  const other = lessons[(lessons.indexOf(item) + 1) % lessons.length]
  const { times, ends, duration, offsets } = lessonTimeline(item, locale)
  const alternate = lessonTimeline(item, otherLocale(locale))
  if (alternate.offsets.length !== offsets.length || (!offsets.length && duration !== alternate.duration)) {
    throw new Error('Missing corresponding chapters for ' + item.slug)
  }
  const { width, height } = item
  const aspect = width > height ? ' lesson-wide' : width / height > 0.65 ? ' lesson-portrait' : ''
  const to = (path) => localizedPath(locale, path)
  const path = to(lessonPath(item))
  const stem = mediaStem(item, locale)
  const crumbs = [
    { name: zh ? '首页' : 'Home', path: '/' },
    { name: zh ? '功能' : 'Features', path: '/features' },
    { name: copy.short, path: lessonPath(item) },
  ]
  const { siteUrl } = runtimeFacts
  const chapters = (copy.chapters ?? []).map(([, name], i) => {
    const startOffset = offsets[i]
    const endOffset = offsets[i + 1] ?? duration
    return { '@type': 'Clip', name, startOffset, endOffset, url: siteUrl + path + '?t=' + startOffset }
  })
  const graph = [{
    '@type': 'VideoObject', '@id': siteUrl + path + '#lesson',
    name: copy.title, description: copy.description,
    thumbnailUrl: siteUrl + stem + '.jpg', contentUrl: siteUrl + stem + '.mp4',
    uploadDate: copy.publishedAt, duration: 'PT' + duration + 'S', inLanguage: locale,
    transcript: copy.cues.join(zh ? '' : ' '), mainEntityOfPage: { '@id': siteUrl + path },
    ...(duration >= 30 && chapters.length ? { hasPart: chapters } : {}),
  }]
  const metadata = buildMetadata(locale, {
    path, htmlLang: content.htmlLang, ogLocale: content.ogLocale, image: stem + '.jpg',
    meta: { title: copy.title + (zh ? '｜Nomi 分镜课' : ' | Nomi Storyboarding'), description: copy.description, imageAlt: copy.alt },
    alternates: localizedRoutes(lessonPath(item)),
    breadcrumbs: crumbs.map((crumb) => ({ ...crumb, path: to(crumb.path) })), graph,
  }, runtimeFacts)
  const cueLink = (seconds, name, otherStart) => {
    const counterpart = otherStart === undefined ? '' : ' data-alternate="' + otherStart + '"'
    const mm = String(Math.floor(seconds / 60)).padStart(2, '0')
    const ss = String(Math.floor(seconds % 60)).padStart(2, '0')
    return '<a data-cue="' + seconds + '"' + counterpart + ' href="?t=' + seconds + '"><time datetime="PT' + seconds + 'S">' + mm + ':' + ss + '</time>' + escapeText(name) + '</a>'
  }
  const chapterList = chapters.length
    ? '<div class="lesson-chapters" role="group" aria-label="' + (zh ? '跳到这一段' : 'Jump to a chapter') + '">' +
      chapters.map((row, i) => cueLink(row.startOffset, row.name, alternate.offsets[i])).join('') + '</div>'
    : ''
  const examples = item.examples ? `<section class="lesson-cuts">
    <h2>${zh ? '哪一剪会让手跳一下？' : 'Which cut makes the hand jump?'}</h2>
    <p>${escapeText(copy.comparison)}</p>
    <ul>${item.examples.map(example => {
      const [name, alt] = example[locale]
      const file = '/assets/video/watch/' + example.file
      const durationLabel = example.seconds + (zh ? ' 秒' : 's')
      return '<li><a href="' + file + '.mp4"><img src="' + file + '.jpg" alt="' + escapeAttr(alt) + '" width="424" height="424" loading="lazy">' +
        escapeText(name) + ' · ' + durationLabel + '</a></li>'
    }).join('')}</ul>
  </section>` : ''
  const practice = copy.replay ? `<section class="lesson-practice">
    <h2>${escapeText(copy.practice)}</h2>
    <p>${escapeText(copy.challenge)}</p>
    <div class="lesson-replay">${copy.replay.map(([i, title]) => cueLink(cueSeconds(times[i]), title)).join('')}</div>
    <details><summary>${zh ? '看完再对答案' : 'Compare notes after watching'}</summary><p>${escapeText(copy.reveal)}</p></details>
  </section>` : ''
  const prompt = item.prompt
    ? '<details class="lesson-prompt"><summary>' + escapeText(copy.promptLabel) + '</summary><p lang="en">' + escapeText(item.prompt) + '</p></details>'
    : ''
  const steps = copy.steps.map((step) => '<li>' + escapeText(step) + '</li>').join('')
  const transcript = copy.cues.map((cue, i) => {
    const seconds = cueSeconds(times[i])
    const chapter = chapters.find((row) => row.startOffset === seconds)
    const label = (zh ? '从这里播放，' : 'Play from ') + times[i] + ' ' + (chapter?.name ?? cue)
    const end = cueSeconds(ends[i])
    const link = '<a data-cue="' + seconds + '" data-end="' + end + '" href="?t=' + seconds + '" aria-label="' + escapeAttr(label) + '">' + times[i].slice(0, 7) + '</a>'
    return '<li><span>' + link + '</span><span class="lesson-words">' + escapeText(cue) + '</span></li>'
  }).join('')
  const reader = width > height
    ? '<details class="lesson-reader" hidden><summary>' + (zh ? '在画面下方显示大字字幕' : 'Show large captions below the video') +
      '</summary><p aria-live="off" data-empty="' + (zh ? '播放时，字幕会出现在这里。' : 'Play the video to see captions here.') + '"></p></details>'
    : ''
  const main = `<article class="wrap lesson">
  ${renderBreadcrumbs(crumbs, locale)}
  <div class="cols lesson-layout${aspect}">
    <div class="lesson-reel">
      <video id="lesson" controls playsinline preload="metadata" width="${width}" height="${height}" data-duration="${duration}" data-alternate="${alternate.duration}" poster="${stem}.jpg" src="${stem}.mp4" aria-label="${escapeAttr(copy.title)}">
        <track kind="captions" src="${stem}.vtt" srclang="${locale}" label="${zh ? '简体中文' : 'English'}" />
        <a href="${stem}.mp4">${zh ? '观看视频' : 'Play video'}</a>
      </video>
      ${reader}
    </div>
    <div class="lesson-copy">
      <p class="lesson-label">${zh ? 'NOMI 分镜课　/　' + Math.round(duration) + ' 秒' : 'NOMI STORYBOARDING　/　' + Math.round(duration) + ' SEC'}</p>
      <h1>${escapeText(copy.title)}</h1>
      <p class="lesson-answer">${escapeText(copy.answer)}</p>
      ${chapterList}
      <h2>${zh ? '跟着试一次' : 'Try it yourself'}</h2>
      <ol class="lesson-steps">${steps}</ol>
      <div class="lesson-actions">
        <a class="button primary" href="${to('/quickstart')}">${zh ? '开始使用 Nomi' : 'Get started with Nomi'} →</a>
        <a href="${to(copy.target)}">${escapeText(copy.related)}</a>
      </div>
    </div>
  </div>
  ${practice}
  ${examples}
  ${prompt}
  <section class="lesson-transcript">
    <h2>${escapeText(copy.transcriptTitle)}</h2>
    <ol>${transcript}</ol>
    <p>${escapeText(copy.credit)}</p>
    <a href="${to(lessonPath(other))}">${zh ? '下一课' : 'Next lesson'} · ${escapeText(other[locale].title)} →</a>
  </section>
</article>`.replace(/^[ \t]+$/gm, '')
  return renderDocument({
    locale, pageKey: 'watch', runtimeFacts, metadata, css: libraryCss() + lessonCss, main,
    alternateHref: localizedPath(otherLocale(locale), lessonPath(item)),
    extraScripts: [timelineJs],
  })
}

export function watchPages() {
  return lessons.map((item) => ({
    output: Object.fromEntries(lessonLocales(item).map((locale) => [locale, outputPathFromRoute(localizedPath(locale, lessonPath(item)))])),
    render: (locale, runtimeFacts) => renderWatch(item, locale, runtimeFacts),
  }))
}

const lessonCss = `
.lesson { max-width: 1160px; padding-block: 32px 76px; }
.lesson-reel video { display:block; width:100%; height:auto; border-radius:var(--radius-lg); background:var(--paper); box-shadow:var(--shadow-window); }
.lesson-reader {margin-top:8px;}
.lesson-reader summary {cursor:pointer;color:var(--accent);font:500 15px/1.45 var(--font-ui);padding:12px 0;}
.lesson-reader p {min-height:4.35em;margin:0;text-align:center;color:var(--ink);font:600 clamp(20px,3.25vw,25px)/1.45 var(--font-ui);}
.lesson-reader p span {display:block;text-wrap:balance;}
.lesson-reader .lesson-reader-start:empty::before {content:attr(data-empty);font-size:16px;font-weight:400;color:var(--ink-2);}
.lesson-label,.lesson-transcript span:first-child { color:var(--accent); font: 500 15px/1.6 var(--font-mono); letter-spacing:.06em; }
.lesson-copy h1 { font-size:clamp(36px,4.1vw,60px); line-height:1.14; letter-spacing:-.025em; margin:14px 0 20px; }
.lesson-answer { color:var(--ink); font-size:clamp(17px,1.5vw,21px); line-height:1.6; }
.lesson h2 { font-size:24px; margin:26px 0 12px; }
.lesson-steps { padding-left:1.4em; }
.lesson-steps li::marker { color:var(--accent); font-family:var(--font-mono); }
.lesson li:not(.crumbs li) { margin-bottom:10px; padding-left:6px; color:var(--ink-2); line-height:1.65; }
.lesson-actions { display:flex; flex-wrap:wrap; gap:20px; align-items:center; margin-top:28px; }
.lesson-actions a:not(.button), .lesson-transcript a { color:var(--accent); text-underline-offset:4px; }
.lesson-transcript { margin-top:52px; border-top:1px solid var(--line-strong); }
.lesson-transcript ol { padding:0; list-style:none; }
.lesson-transcript li { display:grid; grid-template-columns:94px 1fr; }
.lesson-transcript li a { display:inline-block; padding-bottom:6px; font-variant-numeric:tabular-nums; }
.lesson-reel video:focus-visible, .lesson-transcript a:focus-visible {outline:3px solid var(--accent);outline-offset:4px;}
.lesson-transcript p { margin:18px 0 24px; font-size:15px; color:var(--ink-3); }
@media(max-width:768px) {
  .lesson {padding-top:16px;}
  .lesson-layout {gap:24px;}
  .lesson-reel {margin-inline:auto;}
  .lesson-copy h1 {font-size:clamp(30px,8vw,40px);}
  .lesson-transcript {margin-top:34px;}
}
.lesson-layout > * { min-width:0; }
.lesson-cuts { margin-top:24px; }
.lesson-cuts ul { display:grid; gap:clamp(10px,2vw,24px); grid-template-columns:repeat(3,minmax(0,1fr)); padding:0; max-width:760px; list-style:none; }
.lesson .lesson-cuts ul li { margin:0; padding:0; }
.lesson-cuts img {display:block;width:100%;height:auto;border-radius:var(--radius);margin-bottom:8px;}
.lesson-cuts a {display:block;color:var(--ink);font-weight:600;text-underline-offset:3px;}
.lesson-cuts a:hover {color:var(--accent);}
@media(max-width:580px){.lesson-cuts ul {grid-template-columns:1fr;}.lesson-cuts a{display:flex;gap:16px;align-items:center;}.lesson-cuts img{max-width:104px;margin-bottom:0;}}
.lesson-prompt { margin-top: 24px; overflow-wrap: anywhere; }
.lesson-prompt summary { font-weight: 650; cursor:pointer; }
.lesson-prompt p { line-height:1.65; }
.lesson-reel video { max-height:75svh; object-fit:contain; }
.lesson-chapters,.lesson-replay { display:flex; gap:8px; flex-wrap:wrap; margin:22px 0; align-items:center; }
.lesson-chapters a,.lesson-replay a { display:inline-flex; align-items:center; gap:8px; padding:9px 14px; min-height:44px; line-height:1.4; color:var(--ink); background:var(--paper); font-size:15px; border:1px solid var(--line-strong); border-radius:var(--radius); text-decoration:none; }
.lesson-chapters time,.lesson-replay time { color:var(--accent); font:500 13px/1.4 var(--font-mono); }
.lesson-chapters a:hover,.lesson-replay a:hover,.lesson-chapters a[aria-current] { border-color:var(--accent); background:var(--accent-soft); }
.lesson-actions {margin-block:20px 30px;}
.lesson-practice {margin:32px 0 0;padding:clamp(18px,3vw,32px);border:1px solid var(--line-strong);border-radius:var(--radius-lg);background:var(--paper);}
.lesson-practice h2 {margin:0 0 12px;}
.lesson-practice p {max-width:68ch; margin:8px 0; color:var(--ink-2);}
.lesson-practice .lesson-replay a {background:var(--ground);}
.lesson-practice summary {color:var(--accent);cursor:pointer;width:fit-content;padding-block:9px;}
.lesson-practice summary:focus-visible {outline-offset:2px;}
.lesson-transcript ol {max-width:940px;}
.lesson-transcript li {align-items:baseline;padding:6px 12px;border-radius:var(--radius);margin:0;overflow-wrap:anywhere;}
.lesson .lesson-transcript li:not(.crumbs li) {padding-left:12px;margin-bottom:0;}
.lesson .lesson-transcript li:has([aria-current]) {background:var(--accent-soft);color:var(--ink);}
.lesson-transcript a[data-cue] {min-height:40px;display:inline-flex;align-items:center;text-decoration:none;}
.lesson-transcript a[data-cue]:hover { text-decoration:underline; }
.lesson-transcript a[aria-current] {font-weight:700;}
.lesson-stage {margin-top:0;}
.lesson-transcript a, .lesson a {overflow-wrap:anywhere;}
@media(min-width:769px) { .lesson-layout {grid-template-columns:minmax(245px,min(39%,40svh)) minmax(0,1fr);gap:clamp(32px,5vw,74px);} .lesson-reel {position:sticky;top:100px;} }
@media(max-width:768px) {
  .lesson-reel {width:min(100%,34svh);min-width:min(100%,200px);}
  .lesson-wide .lesson-reel {width:100%;}
  .lesson-portrait .lesson-reel {width:min(100%,45svh);}
  .lesson-chapters a,.lesson-replay a {font-size:14px;padding:10px 12px;}
  .lesson-copy .lesson-answer {font-size:17px;}
  .lesson-actions {gap:14px;}
  .lesson-transcript li {grid-template-columns:84px minmax(0,1fr);padding-right:8px;}
  .lesson .lesson-transcript li:not(.crumbs li) {padding-left:8px;}
  .lesson-practice {margin-top:8px;}
}
@media(min-width:769px) {
  .lesson-wide {grid-template-columns:minmax(0,1.45fr) minmax(270px,1fr);gap:clamp(24px,4vw,52px);}
  .lesson-portrait {grid-template-columns:minmax(0,0.9fr) minmax(0,1fr);}
}
`
