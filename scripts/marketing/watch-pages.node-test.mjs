import assert from 'node:assert/strict'
import test from 'node:test'
import { lessons } from './watch-lessons.mjs'
import { shared } from './content.mjs'
import { routeFromOutputPath } from './routes.mjs'
import { descriptionInRange } from './seo-limits.mjs'
import { lessonIndex, lessonLink, lessonTracks, watchPages } from './watch-pages.mjs'

test('Bilingual video routes, player sources, captions and structured data agree', () => {
  const captions = new Map(lessonTracks().map(({ relativePath, contents }) => [relativePath, contents]))
  const routes = new Set()
  const mediaSpec = {
    'ai-unboxing': {
      'zh-CN': ['assets-mention-reference', 40.5, 720, 1280, 5, 24, '00:00.042', '00:39.958'],
      en: ['assets-mention-reference', 40.5, 720, 1280, 5, 22, '00:00.042', '00:40.042'],
    },
    'sound-bridge': ['timeline-send-to', 22.25, 864, 1080, 0, 10, '00:00.000', '00:22.125'],
    'camera-angle': {
      'zh-CN': ['storyboard-table', 100, 1280, 720, 6, 45, '00:00.250'],
      en: ['storyboard-table', 112, 1280, 720, 6, 51, '00:00.250'],
    },
    'nudge-over': ['storyboard-table', 89, 720, 1280, 4, 20],
    'first-cut': {
      'zh-CN': ['agent-breakdown', 133, 1920, 1080, 8, 21, '00:00.000', '02:09.333'],
    },
  }
  // 清单里第一项是看片总页，这条只核单片页。
  for (const page of watchPages().slice(1)) for (const locale of Object.keys(page.output)) {
    const html = page.render(locale, shared)
    const route = routeFromOutputPath(page.output[locale])
    const url = shared.siteUrl + route
    assert.ok(!routes.has(route))
    routes.add(route)
    assert.ok(lessonIndex(shared.siteUrl).includes(url))
    const slug = route.split('/').at(-1)
    const spec = mediaSpec[slug]
    const [feature, seconds, width, height, nParts, nCues, first = '00:00.000', endCue] = Array.isArray(spec) ? spec : spec[locale]
    assert.ok(lessonLink(feature, locale).includes('href="' + route + '"'))
    // 整包页：片子在 R2、没有人说话，所以没有练习区、字幕轨和逐字稿。
    const breakdown = Boolean(lessons.find(row => row.slug === slug).breakdown)
    assert.equal((html.match(/class="lesson-replay"/g) ?? []).length, breakdown ? 0 : 1)
    assert.equal((html.match(/<details><summary>/g) ?? []).length, breakdown ? 0 : 1)
    assert.equal((html.match(/<video /g) ?? []).length, 1)
    assert.ok(html.includes('rel="canonical" href="' + url + '"'))
    assert.ok(html.includes('href="' + (locale === 'en' ? '/en' : '') + '/quickstart"'))
    assert.ok(html.includes('controls playsinline'))
    assert.equal(html.includes('<details class="lesson-reader" hidden>'), width > height)
    assert.equal((html.match(/class="lesson-words"/g) ?? []).length, nCues)
    assert.ok(!html.includes('content="undefined"'))
    assert.ok(html.match(/property="og:image:alt" content="[^"]{6,}"/))
    const graph = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]+?)<\/script>/)[1])['@graph']
    const media = graph.filter((node) => node['@type'] === 'VideoObject')
    assert.equal(media.length, 1)
    const [video] = media
    assert.equal(video.mainEntityOfPage['@id'], url)
    assert.equal(video.inLanguage, locale)
    assert.ok(descriptionInRange(video.description), video.description)
    assert.equal(video.duration, 'PT' + seconds + 'S')
    if (seconds >= 30) {
      assert.equal(video.hasPart.length, nParts)
      assert.equal(video.hasPart[0].startOffset, 0)
      assert.equal(video.hasPart.at(-1).endOffset, seconds)
      for (let i = 0; i < video.hasPart.length; i++) {
        const clip = video.hasPart[i]
        assert.equal(clip['@type'], 'Clip')
        assert.ok(clip.name.length > 1)
        assert.ok(clip.endOffset > clip.startOffset)
        if (i) assert.equal(video.hasPart[i - 1].endOffset, clip.startOffset)
        assert.equal(clip.url, url + '?t=' + clip.startOffset)
        assert.ok(html.includes('data-cue="' + clip.startOffset + '"'))
      }
    } else {
      assert.equal(video.hasPart, undefined)
    }
    assert.ok(html.includes('width="' + width + '" height="' + height + '"'))
    assert.equal(video.uploadDate, lessons.find(row => row.slug === slug)[locale].publishedAt)
    assert.ok(Number.isFinite(Date.parse(video.uploadDate)))
    const src = new URL(video.contentUrl).pathname
    const poster = new URL(video.thumbnailUrl).pathname
    assert.ok(html.includes('src="' + src + '"'))
    assert.ok(html.includes('poster="' + poster + '"'))
    const row = lessons.find(entry => entry.slug === slug)
    const vttPath = row.video ? '/assets/video/watch/' + slug + (locale === 'en' ? '-en' : '-zh') + '.vtt' : src.slice(0, -4) + '.vtt'
    assert.ok(html.includes('src="' + vttPath + '" srclang="' + locale + '"'))
    const vtt = captions.get('marketing' + vttPath)
    assert.ok(vtt.startsWith('WEBVTT\n\n' + first + ' --> '))
    const endSec = String(Math.round(seconds * 1000) % 60000).padStart(5, '0')
    const durationTag = String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + endSec.slice(0, 2) + '.' + endSec.slice(2)
    assert.ok(vtt.includes('--> ' + (endCue ?? durationTag)))
    assert.equal(vtt.trim().split('\n\n').length - 1, nCues)
    let last = '00:00.000'
    for (const cue of vtt.trim().split('\n\n').slice(1)) {
      const [start, end] = cue.split('\n')[0].split(' --> ')
      assert.ok(start >= last)
      assert.ok(end > start)
      const [minutes, seconds] = start.split(':').map(Number)
      assert.ok(html.includes('href="?t=' + (60 * minutes + seconds) + '"'))
      last = end
      const text = cue.split('\n')[1]
      const escaped = text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
      if (breakdown) assert.ok(html.replaceAll('<wbr>', '').includes('<h3 class="lesson-words">' + escaped + '</h3>'), text)
      else {
        assert.ok(video.transcript.includes(text))
        assert.ok(html.includes('<span class="lesson-words">' + text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;') + '</span></li>'))
      }
    }
    assert.equal(last, endCue ?? durationTag)
    assert.ok(last <= durationTag)
    if (slug === 'ai-unboxing') {
      assert.ok(html.includes('class="lesson-prompt"'))
      assert.ok(html.includes('two fixed black dot eyes') || html.includes('Two fixed black dot eyes'))
    }
  }
  const expectedRoutes = Object.values(mediaSpec).reduce((sum, spec) => sum + (Array.isArray(spec) ? 2 : Object.keys(spec).length), 0)
  assert.equal(routes.size, expectedRoutes)
  assert.equal(captions.size, routes.size)
})


test('Lesson navigation lists only translated languages and points to an existing model page', () => {
  for (const page of watchPages()) {
    const isSingleZh = page.output['zh-CN']?.endsWith('/watch/first-cut.html')
    assert.deepEqual(Object.keys(page.output), isSingleZh ? ['zh-CN'] : ['zh-CN', 'en'])
    for (const locale of Object.keys(page.output)) {
      const html = page.render(locale, shared)
      assert.equal(/href="[^"]*\/ja\/watch\//.test(html), false)
      if (isSingleZh) {
        assert.equal(html.includes('/en/watch/first-cut'), false)
        assert.ok(html.includes('href="/en/watch"'))
      }
      if (page.output.en?.endsWith('ai-unboxing.html')) {
        const prefix = locale === 'en' ? '/en' : ''
        assert.ok(html.includes('href="' + prefix + '/models/minimax-h3"'))
        for (const frame of [0, 24, 48]) {
          assert.ok(html.includes('href="/assets/video/watch/reach-' + frame + '.mp4"'))
          assert.ok(html.includes('src="/assets/video/watch/reach-' + frame + '.jpg"'))
        }
      }
    }
  }
  assert.equal(lessonLink('assets-mention-reference', 'ja'), '')
})


// The two language edits can have different chapters' offsets, durations and cue counts.
test('A change of language keeps the action while preserving the local edit and captions', () => {
  const original = lessons[0]
  const shot = {
    ...original,
    slug: 'local-camera-check',
    width: 1280,
    height: 720,
    'zh-CN': { ...original['zh-CN'], times: ['00:00.000', '00:41.750', '01:40.000'], endAt: {}, cues: ['门口', '机位'], chapters: [[0, '门口'], [1, '机位']], replay: undefined },
    en: {
      ...original.en, endAt: {},
      times: ['00:00.000', '00:26.000', '00:53.708', '01:52.000'],
      cues: ['The door', 'An extra beat', 'The camera'],
      chapters: [[0, 'The door'], [2, 'The camera']],
      replay: undefined,
    },
  }
  lessons.push(shot)
  try {
    const page = watchPages().at(-1)
    const zh = page.render('zh-CN', shared)
    const en = page.render('en', shared)
    const cues = lessonTracks().find(({ relativePath }) => relativePath.endsWith('/local-camera-check-en.vtt')).contents
    assert.ok(zh.includes('"PT100S"'))
    assert.ok(en.includes('"PT112S"'))
    assert.ok(zh.includes('data-cue="41.75"') && en.includes('data-cue="53.708"'))
    assert.ok(zh.includes('data-alternate="53.708"') && en.includes('data-alternate="41.75"'))
    assert.ok(cues.includes('00:53.708 --> 01:52.000\nThe camera'))
    // 横版片子整宽放在标题下面，不塞进「左片右字」的两栏；竖版才进两栏。
    const inPair = (html) => html.slice(0, html.indexOf('class="lesson-reel"')).includes('<div class="pair">')
    assert.ok(!inPair(zh) && !inPair(en))
    const vertical = watchPages().find((row) => row.output.en?.endsWith('/watch/' + lessons[0].slug + '.html'))
    assert.ok(inPair(vertical.render('zh-CN', shared)))
    assert.ok(en.includes('width="1280" height="720"'))
  } finally {
    lessons.pop()
  }
})

test('Editing lessons reject a bad caption, a displaced chapter and a missing translation anchor', () => {
  const original = lessons.find(row => row.slug === 'camera-angle')
  for (const [change, message] of [
    [copy => { delete copy.publishedAt }, /publication date/],
    [copy => { copy.times[4] = '00:73.500' }, /invalid timestamp/],
    [copy => { copy.cues[2] = ' ' }, /invalid cue text/],
    [copy => { copy.cues.pop() }, /missing caption/],
    [copy => { copy.endAt[3] = '10:00.000' }, /caption boundary/],
    [copy => { copy.chapters[2][0] = 0 }, /chapter order/],
    [copy => { copy.chapters.pop() }, /Missing corresponding chapters/],
  ]) {
    const row = structuredClone(original)
    change(row.en)
    lessons.push(row)
    try {
      assert.throws(() => watchPages().at(-1).render('en', shared), message)
    } finally {
      lessons.pop()
    }
  }
})


test('The pack page loads nothing until play and keeps the large raw pack out of the first screen', () => {
  const page = watchPages().find((row) => row.output.en?.endsWith('nudge-over.html'))
  for (const locale of ['zh-CN', 'en']) {
    const html = page.render(locale, shared)
    assert.ok(html.includes('preload="none"'))
    assert.ok(html.includes('<track kind="chapters"'))
    const from = html.indexOf('class="page-hero')
    const hero = html.slice(from, html.indexOf('</header>', from))
    assert.ok(hero.includes('href="/clips/nudge-over-pack.zip" download'))
    assert.ok(!hero.includes('nudge-over-raw-clips'))
    assert.equal((html.match(/href="\/clips\/nudge-over-raw-clips\.zip"/g) ?? []).length, 1)
  }
})
