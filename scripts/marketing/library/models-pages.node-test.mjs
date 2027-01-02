import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { cleanupTestTemp, makeTempDir } from '../../_test-temp.mjs'
import { MODEL_PRICING_BY_SLUG, renderAllPricesTable } from '../prices.mjs'
import { renderDocument } from '../shell.mjs'
import { formatBenchmarkMetric, formatCompareBenchmarks, getBenchmark, getBenchmarkSnapshot } from './benchmarks.mjs'
import { frontProblems, loadFront, splitEditorial } from './editorial.mjs'
import { CHART_TEXT_PX } from './model-charts.mjs'
import { creditedClips, guideFaqs } from './creator-guide.mjs'
import { modelLaunches } from './launches.mjs'
import { renderWorksZone, worksWallClientJs } from './model-works-wall.mjs'
import { modelMetaDescription, modelPages, renderModelDetail as renderDetail, specRows } from './models-pages.mjs'
import { withoutBreakMarks } from '../html-scan.mjs'
import { shared } from '../content.mjs'
import { loadSiteData } from './data.mjs'
import { rankWorksForLocale, resolveFactOwner, selectWorksForLocale } from './works.mjs'

const model = (facts = {}) => ({
  slug: 'alpha',
  kind: 'video',
  vendors: [{ key: 'kie', name: 'Kie.ai', authType: 'bearer' }, { key: 'comfyui', name: 'ComfyUI', authType: 'none' }],
  facts: { intents: ['text', 'single'], references: { image_ref: 2 }, resolutions: ['1080P', '4k'], aspectRatios: ['16:9'], durationSeconds: { min: 4, max: 12 }, audio: true, variants: [], ...facts },
})
const row = (rows, label) => rows.find(([name]) => name === label)?.[1]

// 只管断行的记号不算字：比的是读者念到的那句话
const renderModelDetail = (...args) => withoutBreakMarks(renderDetail(...args))

test('模型库能按版本和网址找到同一张 Seedance 样页，不把比较对象当成它的版本', () => {
  const index = modelPages(loadSiteData()).find((p) => p.output.en === 'marketing/en/models.html')
  for (const locale of ['zh-CN', 'en']) {
    const html = index.render(locale, { ...shared, version: '0.25.2' })
    const url = `${locale === 'en' ? '/en' : ''}/models/seedance-2-0`
    const cards = [...html.matchAll(/<a [^>]*href="([^"]+)" [^>]*data-find="([^"]*)"/g)]
    const hits = (query) => cards.filter(([, , words]) => query.toLowerCase().split(' ').every((word) => words.includes(word))).map(([, href]) => href)
    for (const term of ['Seedance 2.0 Fast', 'Seedance 2.0 Mini', 'seedance2.0', 'seedance-2.0', 'seedance-2-0', locale === 'en' ? 'Seedance 2.0 Standard' : 'Seedance 2.0 标准版']) {
      assert.deepEqual(hits(term), [url], `${locale} ${term}`)
    }
    for (const other of ['Kling', 'Seedance 2.5']) assert.ok(!hits(other).includes(url))
  }
})

test('Seedance 两种语言各保留一个正式网址，模型介绍、创作者作品和实测都有独立来源', () => {
  const pages = modelPages(loadSiteData())
  const guide = modelLaunches().guides.get('seedance-2-0')
  for (const locale of ['zh-CN', 'en']) {
    const path = `marketing/${locale === 'en' ? 'en/' : ''}models/seedance-2-0.html`
    const matches = pages.filter((p) => p.output[locale] === path)
    assert.equal(matches.length, 1)
    const rendered = matches[0].render(locale, { ...shared, version: '0.26.0' })
    const html = withoutBreakMarks(rendered)
    const graph = JSON.parse(/<script type="application\/ld\+json">([\s\S]+?)<\/script>/.exec(html)[1])['@graph']
    const citations = graph.find((e) => e['@type'] === 'TechArticle').citation
    const questions = graph.find((e) => e['@type'] === 'FAQPage').mainEntity
    assert.equal(questions.length, 11)
    const lede = /<p class="lede">(.+?)<\/p>/.exec(html)[1]
    assert.match(lede, locale === 'zh-CN' ? /字节跳动.+AI 视频模型.+4–15 秒.+有声/ : /ByteDance.+AI video model.+4–15 seconds.+sound/)
    for (const question of questions) assert.doesNotMatch(question.acceptedAnswer.text, /\{\w+\}/)
    const clips = [...html.matchAll(/<button [^>]*data-clip data-index="(\d+)"[^>]*data-url="([^"]+)"[^>]*><video muted loop/g)]
    assert.equal(clips.length, 1 + guide.features.length + guide.cases.length)
    assert.ok(guide.cases.length >= 5)
    assert.deepEqual(clips.map((m) => Number(m[1])), clips.map((_, n) => n))
    const authors = clips.map(([tag]) => /data-author="([^"]+)"/.exec(tag)[1])
    assert.ok(authors.every((a) => authors.filter((other) => a === other).length <= 2))
    assert.ok(clips.some(([tag]) => {
      const [, width, height] = /data-w="(\d+)" data-h="(\d+)"/.exec(tag)
      return Number(height) > Number(width)
    }))
    const videos = [...html.matchAll(/<video\b[^>]*\bposter="([^"]+)"/g)].map(([, poster]) => poster)
    assert.equal(videos.length, clips.length + guide.prompts.length + 1)
    assert.equal([...html.matchAll(/<button [^>]*data-listen\b/g)].length, videos.length, '每段原声在页内可听')
    for (const { id } of guide.prompts) {
      assert.ok(html.includes(`data-src="/clips/${id}.mp4"`))
      assert.ok(html.includes(`src="/clips/${id}.preview.mp4"`))
    }
    assert.equal(new Set(videos).size, videos.length, '首屏、作品、提示词和模型介绍不得复用一条片')
    assert.equal([...html.matchAll(/data-demo data-index="/g)].length, 3)
    assert.equal([...html.matchAll(/data-copy="guide-prompt-\d+"/g)].length, 3)
    assert.match(html, /\/clips\/film-seedance-2-0-mini-foam\.mp4/)
    const how = /<ol class="cg-steps">([\s\S]+?)<\/ol>/.exec(html)[1]
    assert.equal([...how.matchAll(/<img /g)].length, 3)
    assert.doesNotMatch(how, /target="_blank"|<h3>[^<]*APIMart/i)
    assert.match(how, locale === 'zh-CN' ? /以 APIMart 为例/ : /example shows APIMart/i)
    assert.doesNotMatch(html, /接入自己的 APIMart|Connect your APIMart key|去官方演示听原声|Official demos with sound|静音节选|silent excerpts/i)
    assert.ok(questions.every(({ acceptedAnswer: { text } }) => !/APIMart/i.test(text)))
    for (const key of ['step-connect', 'canvas-refs', 'send-price']) {
      assert.ok(how.includes(`/assets/home/${key}-${locale === 'zh-CN' ? 'zh' : 'en'}.webp`))
    }
    const prices = [...html.matchAll(/<span data-guide-rate="[^"]+" data-rate-row="([^"]+)" data-checked="[^"]+">([^<]+)<\/span>/g)]
    assert.deepEqual(Object.fromEntries(prices.map(([, id, value]) => [id, value])), {
      'seedance-2-0-720p': '$0.142',
      'seedance-2-0-fast-720p': '$0.0856',
      'seedance-2-0-mini-720p': '$0.039',
      'seedance-2-5-720p': '$0.216',
      'kling-3-720p-audio': '$0.1008',
    })
    assert.equal(prices.length, 5)
    const pricingHtml = renderAllPricesTable(locale, slug => `/${slug}`)
    const pricingRows = [...pricingHtml.matchAll(/<tr>[^\n]*?<\/tr>/g)].map(([row]) => row)
    for (const [, id, value] of prices.filter(([, id]) => !id.includes('-fast-') && !id.includes('-mini-'))) {
      const slug = id === 'kling-3-720p-audio' ? 'kling-3-0' : id.replace('-720p', '')
      assert.ok(pricingRows.some(row => row.includes(`href="/${slug}"`) && row.includes(`<td class="price-apimart">${value}<`)), `${locale} ${id}`)
    }
    const about = /<section [^>]*aria-labelledby="overview">([\s\S]+?)<\/section>/.exec(html)?.[1]
    assert.ok(about && html.indexOf('data-board="model.sticky-toc"') < html.indexOf(about) && html.indexOf(about) < html.indexOf('id="prompts"'))
    assert.match(about, locale === 'zh-CN' ? /字节跳动.+2026 年 2 月 12 日/ : /ByteDance.+February 12, 2026/)
    assert.match(about, /Seedance 1\.5 Pro/)
    assert.match(about, locale === 'zh-CN' ? /文字、图片、视频和音频/ : /text, images, video and audio/)
    assert.match(about, locale === 'zh-CN' ? /香水瓶.+全能参考/ : /perfume bottle.+“Reference”/)
    assert.match(rendered.replaceAll('<wbr>', ''), /<p class="section-intro"><span class="turn">[^<]*(?:香水瓶|perfume bottle)[^<]*[？?]<\/span>/, '介绍里的问答沿用全站短句断行')
    assert.match(about, locale === 'zh-CN' ? /9 张图片.+3 段视频.+3 段音频/ : /9 images.+3 videos.+3 audio clips/)
    assert.match(about, locale === 'zh-CN' ? /对白、环境声和背景音乐.+口型.+失真/ : /dialogue, ambient sound and background music.+lip sync.+distort/i)
    assert.match(about, /<button [^>]*data-listen/)
    assert.doesNotMatch(about, /href="https:\/\/seed\.bytedance\.com/)
    assert.ok(questions.some(({ acceptedAnswer: { text } }) => ['9:16', '21:9'].every((ratio) => text.includes(ratio))))
    const features = [...about.matchAll(/<figure\b[^>]*>([\s\S]+?)<\/figure>/g)]
    assert.equal(features.length, 5)
    for (const [i, [, card]] of features.entries()) {
      assert.equal([...card.matchAll(/<video /g)].length, 1)
      assert.ok(card.includes(guide.features[i].label[locale]) && guide.features[i].note[locale].split('\n').every((line) => card.includes(line)))
      assert.ok(card.includes(`href="${clips[i + 1][2]}"`))
    }
    assert.doesNotMatch(/<section [^>]*aria-labelledby="price">([\s\S]+?)<\/section>/.exec(html)[1], /1\.5 Pro/)
    assert.doesNotMatch(html, /href="(?:\/en)?\/models\/seedance-2-0-(?:fast|mini)"/)
    const selection = selectWorksForLocale('seedance-2-0', locale)
    const promptClips = guide.prompts.map((example) => selection.clips.find((item) => item.clip.id === example.id))
    assert.equal(promptClips.length, 2)
    const creators = [...clips.map((m) => m[2]), ...promptClips.map(({ work }) => work.url)]
    assert.equal(new Set(creators).size, videos.length - 1)
    for (const url of [...creators, ...guide.reviews.map((r) => r.url)]) {
      assert.ok(html.includes(`href="${url}"`) && citations.includes(url), url)
    }
    for (const slug of ['seedance2_0', 'blog/official-launch-of-seedance-2-0', 'blog/sound-and-vision-all-in-one-take-the-official-release-of-seedance-1-5-pro']) {
      const url = `https://seed.bytedance.com/${locale === 'zh-CN' ? 'zh' : 'en'}/${slug}`
      const official = /<details class="cg-references">([\s\S]+?)<\/details>/.exec(html)?.[1]
      assert.ok(official?.includes(`href="${url}"`) && citations.includes(url))
    }
    assert.doesNotMatch(about, /(?:src|poster)="https?:\/\//)
    assert.doesNotMatch(html, /\bkie\b|data-launch-pending/i)
  }
})

test('案例不能重复或缺署名，问答用模型目录的时长、分辨率和参考图上限', () => {
  const guide = modelLaunches().guides.get('seedance-2-0')
  const selection = selectWorksForLocale('seedance-2-0', 'en')
  assert.throws(() => creditedClips({ ...guide, features: [] }, selection), /模型介绍/)
  assert.throws(() => creditedClips({ ...guide, features: [guide.cases[0], ...guide.features] }, selection), /只能出现一次/)
  assert.throws(() => creditedClips({ ...guide, cases: [guide.hero] }, selection), /只能出现一次/)
  const prompt = guide.prompts[0]
  assert.throws(() => creditedClips({ ...guide, prompts: [{ ...prompt, id: guide.hero.id }] }, selection), /只能出现一次/)
  assert.throws(() => creditedClips({ ...guide, prompts: [{ ...prompt, text: '  ' }] }, selection), /提示词/)
  const repeated = structuredClone(selection)
  const source = (id) => repeated.clips.find((item) => item.clip.id === id).work
  source(prompt.id).url = source(guide.cases[0].id).url
  assert.throws(() => creditedClips(guide, repeated), /原作只能出现一次/)
  const missing = structuredClone(selection)
  missing.clips[0].work.author = ''
  assert.throws(() => creditedClips(guide, missing), /署名/)
  assert.throws(() => creditedClips({ ...guide, cases: [] }, selection), /双语说明/)
  for (const entry of [guide.hero, ...guide.features, ...guide.cases, ...guide.prompts]) {
    const silent = structuredClone(selection)
    silent.clips.find((item) => item.clip.id === entry.id).clip.hasAudio = false
    assert.throws(() => creditedClips(guide, silent), /音轨/)
  }
  const facts = model({ durationByVendor: { apimart: { min: 4, max: 15 } }, resolutionsByVendor: { apimart: ['720p'] } }).facts
  const answer = (a) => guideFaqs([{ q: '?', a }], facts, 'en')[0].a
  assert.equal(answer('{seconds}, {resolution}, {image_ref}'), '4–12 s, 1080p, 4K, 2', '通用问答从目录读取，不能把一种渠道的范围写成全模型的限制')
  assert.equal(answer('{ratios}'), '16:9')
  assert.throws(() => answer('{missing}'), /missing/)
})

test('meta description: an explicit description wins over the headline', () => {
  const editorial = { headline: '一句话定位，五十个字以内就够了。'.repeat(1), description: '这是专门写给搜索结果的描述，比一句话定位更完整，长度正好落在五十到一百六十个字符之间，说明这个模型是什么、适合谁。' }
  assert.equal(modelMetaDescription(model(), editorial, 'zh-CN'), editorial.description)
})

test('meta description: a headline under 50 characters gets a capability sentence from the same data as the capability card', () => {
  const zh = modelMetaDescription(model(), { headline: '谷歌 Imagen 4 的快速档，专注纯文生图，速度快，适合大批量出图。' }, 'zh-CN')
  assert.match(zh, /适合大批量出图。在 Nomi 里能做：文生视频、首帧生视频。$/)
  assert.ok([...zh].length >= 50 && [...zh].length <= 160)
  const en = modelMetaDescription(model({ intents: ['text'] }), { headline: 'A fast, light video model for quick drafts.' }, 'en')
  assert.match(en, /quick drafts\. In Nomi: Text to video\.$/)
})

test('meta description: a headline in range is used as written', () => {
  const headline = 'ByteDance’s video model that generates multi-shot clips of up to 30 seconds with sound, taking up to 30 reference images.'
  assert.equal(modelMetaDescription(model(), { headline }, 'en'), headline)
})

test('red: a headline over 160 characters fails the build instead of being cut in half', () => {
  assert.throws(() => modelMetaDescription(model(), { headline: 'x'.repeat(161) }, 'en'), /不在 50–160 之内：alpha\.en（在介绍前言里写一条 description）/)
})

test('capability card: duration options come out sorted and unique, ranges stay ranges', () => {
  const sorted = row(specRows(model({ durationSeconds: { options: ['3', '5', '10', '4', '6', '8', '4'] } }), 'zh-CN'), '时长')
  assert.deepEqual(sorted, ['3 秒', '4 秒', '5 秒', '6 秒', '8 秒', '10 秒'])
  assert.deepEqual(row(specRows(model(), 'en'), 'Duration'), ['4–12 s'])
  assert.equal(row(specRows(model({ durationSeconds: null }), 'en'), 'Duration'), undefined, 'no duration row when the profile gives none')
})

test('capability card: aspect ratios are written out, pixel-size lists collapse to a count, auto and adaptive merge', () => {
  const zh = row(specRows(model({ aspectRatios: ['auto', '1:1', '16:9', 'adaptive', 'auto_1k', '512:512', '416:624', '4096:4096', '27:16'] }), 'zh-CN'), '画幅')
  assert.deepEqual(zh, ['自适应', '1:1', '16:9', '27:16', '3 种固定像素尺寸'])
  const onlySizes = row(specRows(model({ aspectRatios: ['1344:768', '768:1344'] }), 'en'), 'Aspect ratio')
  assert.deepEqual(onlySizes, ['2 fixed pixel sizes'])
  assert.equal(row(specRows(model({ aspectRatios: [] }), 'en'), 'Aspect ratio'), undefined)
})

test('capability card: only providers that connect with an API key are listed, and the rows keep their order', () => {
  const rows = specRows(model(), 'en')
  assert.deepEqual(row(rows, 'Connect via'), ['Kie.ai'])
  assert.equal(rows[0][0], 'Modes')
  assert.equal(rows.at(-1)[0], 'Connect via')
  assert.deepEqual(row(rows, 'Resolution'), ['1080p', '4K'], 'resolutions are normalised and sorted')
})

test('the public video specifications preserve the documented APIMart channel scope', () => {
  const { models } = JSON.parse(readFileSync(new URL('../../../marketing/data/site-data.json', import.meta.url), 'utf8'))
  const get = (slug) => models.find((entry) => entry.slug === slug)
  assert.ok(get('seedance-2-5').facts.resolutions.includes('4k'))
  assert.deepEqual(get('kling-3-0').facts.resolutions, ['720p', '1080p', '4K'])
  assert.equal(get('kling-3-0').facts.audio, true)
  assert.equal(get('wan-3-0').facts.audio, true)
  const h3 = get('minimax-h3').facts
  assert.equal(h3.audio, true)
  assert.deepEqual([h3.references.image_ref, h3.references.video_ref, h3.references.audio_ref], [9, 3, 3])
  const ext = get('veo-3-1')
  assert.deepEqual(ext.facts.fixedDurationByVendor, { apimart: 8 })
  assert.ok(!ext.facts.audioVendors.includes('apimart'))
  for (const locale of ['en', 'zh-CN']) {
    const rendered = specRows(ext, locale).flat(2).join(' ')
    assert.match(rendered, /APIMart · 8/i)
  }
  for (const slug of ['veo3-1-fast-official', 'veo3-1-quality-official']) {
    assert.deepEqual(get(slug).facts.durationSeconds.options, ['4', '6', '8'])
    assert.equal(get(slug).facts.audio, true)
  }
})

test('modelPages includes bilingual /models/compare and model detail renders HowTo JSON-LD cleanly for legacy pages', () => {
  const data = loadSiteData()
  const runtimeFacts = { ...shared, version: '0.24.1' }
  const pages = modelPages(data)
  assert.ok(pages.some((entry) => entry.output['zh-CN'] === 'marketing/models/compare.html' && entry.output.en === 'marketing/en/models/compare.html'))
  const comparePage = pages.find((entry) => entry.output.en === 'marketing/en/models/compare.html')
  const compareHtml = comparePage.render('en', runtimeFacts)
  assert.match(compareHtml, /id="video-matrix"/)
  assert.match(compareHtml, /id="image-matrix"/)
  assert.match(compareHtml, /"@type":"FAQPage"/)
  assert.match(compareHtml, /"@type":"ItemList"/)

  const legacyModel = data.models.find((entry) => entry.slug === 'flux-1-krea')
  if (legacyModel) {
    const html = renderModelDetail('en', runtimeFacts, data, legacyModel)
    assert.match(html, /"@type":"TechArticle"/)
    assert.ok(!html.includes('"@type":"HowTo"'), 'v2 retires HowTo JSON-LD block in favor of one-line download band')
    assert.ok(html.includes('id="evaluation"'), 'v2 preserves #evaluation legacy anchor even when unbenchmarked')
    assert.ok(html.includes('id="cases"'), 'v2 preserves #cases legacy anchor even when 0 works exist')
    assert.ok(!html.includes('"@type":"FAQPage"'))
  }
})

test('benchmark formatters render exact numeric scores, intervals, sample counts, anchor, unlisted states, and snapshot lookups', () => {
  assert.equal(
    formatBenchmarkMetric({ benchmark: 'aa-video-i2v', date: '2026-12-12', rank: 1, rankRange: [1, 3], elo: 1158, ci: 13, votes: 6870, summary: 'x' }, 'zh-CN'),
    '#1（区间 1–3） · 1,158 ± 13 Elo（95% CI 1,145–1,171） · 6,870 样本',
  )
  assert.equal(
    formatBenchmarkMetric({ benchmark: 'higgsfield-video', date: '2026-12-12', rank: 1, elo: 1202.6, ciLow: 1196.7, ciHigh: 1208.0, winRate: 67.97, votes: 43858, summary: 'x' }, 'en'),
    '#1 · 1,202.6 Elo (95% CI 1,196.7–1,208.0) · 67.97% win rate · 43,858 votes',
  )
  assert.equal(
    formatBenchmarkMetric({ benchmark: 'higgsfield-video', summary: 'snapshot lookup' }, 'en', 'happywan'),
    '#1 · 1,201.7 Elo (95% CI 1,195.7–1,208.8) · 68.04% win rate · 44,499 votes',
  )
  assert.equal(
    formatBenchmarkMetric({ benchmark: 'aa-video-t2v', date: '2026-12-12', rank: 28, rankRange: [28, 29], elo: 1000, anchor: true, votes: 8891, summary: 'x' }, 'en'),
    '#28 (range 28–29) · 1,000 Elo (anchor) · 8,891 samples',
  )
  assert.equal(
    formatBenchmarkMetric({ benchmark: 'aa-video-t2v', status: 'unlisted', summary: 'x' }, 'zh-CN'),
    '截至 2026-12-12 暂无收录',
  )
  const compareText = formatCompareBenchmarks([
    { benchmark: 'aa-video-i2v', summary: 'x' },
    { benchmark: 'aa-video-t2v', summary: 'x' },
  ], 'zh-CN', 'magi-2')
  assert.equal(compareText, 'AA-Video-I2V v2.1 #2（1,158 ± 13 Elo）；AA-Video-T2V v2.1 #12（1,147 ± 12 Elo）（2026-12-12 核）')

  const editingBench = getBenchmark('aa-video-editing')
  assert.equal(editingBench?.name, 'Artificial Analysis AA-Video-Editing v1.2')
  assert.equal(editingBench?.shortName, 'AA-Video-Editing v1.2')
  const editCompare = formatCompareBenchmarks([
    { benchmark: 'aa-video-editing', date: '2026-12-12', rank: 1, elo: 1217, ci: 9, votes: 11793, summary: 'x' },
  ], 'zh-CN')
  assert.equal(editCompare, 'AA-Video-Editing v1.2 #1（1,217 ± 9 Elo）（2026-12-12 核）')
})

test('works ranking: zh-CN orders Bilibili -> YouTube -> X -> GitHub and en orders YouTube -> Bilibili -> X -> GitHub, descending by heat, while excluding TapNow', () => {
  const sampleWorks = [
    {
      platform: 'youtube',
      url: 'https://www.youtube.com/watch?v=tapnowpromo1',
      author: 'TapNow Official',
      publishedAt: '2026-12-10',
      metrics: { views: 9_999_999 },
      readBack: 'TapNow competitor promo clip that must be stripped',
      checkedAt: '2026-12-12',
    },
    {
      platform: 'x',
      url: 'https://x.com/creator_low/status/1000001',
      author: 'Creator Low (@creator_low)',
      publishedAt: '2026-12-10',
      metrics: { likes: 120 },
      readBack: 'Low likes X post',
      checkedAt: '2026-12-12',
    },
    {
      platform: 'x',
      url: 'https://x.com/creator_high/status/1000002',
      author: 'Creator High (@creator_high)',
      publishedAt: '2026-12-11',
      metrics: { likes: 980 },
      readBack: 'High likes X post',
      checkedAt: '2026-12-12',
      via: { name: 'Awesome Collection', url: 'https://github.com/EvoLinkAI/awesome-happywan-video-use-cases' },
    },
    {
      platform: 'youtube',
      url: 'https://www.youtube.com/watch?v=ytLow000001',
      author: 'Studio One',
      publishedAt: '2026-12-08',
      metrics: { views: 45_000 },
      readBack: 'YouTube lower views',
      checkedAt: '2026-12-12',
    },
    {
      platform: 'youtube',
      url: 'https://www.youtube.com/watch?v=ytHigh00002',
      author: 'Studio Two',
      publishedAt: '2026-12-09',
      metrics: { views: 309_000 },
      readBack: 'YouTube higher views',
      checkedAt: '2026-12-12',
    },
    {
      platform: 'bilibili',
      url: 'https://www.bilibili.com/video/BV1111111111',
      author: 'UP主乙',
      publishedAt: '2026-12-08',
      metrics: { views: 52_000 },
      readBack: 'B站低播放',
      checkedAt: '2026-12-12',
    },
    {
      platform: 'bilibili',
      url: 'https://www.bilibili.com/video/BV1222222222',
      author: 'UP主甲',
      publishedAt: '2026-12-09',
      metrics: { views: 377_000 },
      readBack: 'B站高播放',
      checkedAt: '2026-12-12',
    },
    {
      platform: 'github',
      url: 'https://github.com/open-creator/demo-project',
      author: 'open-creator',
      publishedAt: '2026-12-10',
      license: 'MIT',
      metrics: { stars: 420 },
      media: {
        url: 'https://cdn.jsdelivr.net/gh/open-creator/demo-project@0123456789abcdef0123456789abcdef01234567/demo.mp4',
        type: 'video',
        license: 'MIT',
      },
      readBack: 'Pinned MIT repo demo clip',
      checkedAt: '2026-12-12',
    },
  ]

  const zhRanked = rankWorksForLocale(sampleWorks, 'zh-CN')
  assert.ok(!zhRanked.some((w) => /tapnow/i.test(w.author)), 'TapNow author must be excluded')
  assert.deepEqual(
    zhRanked.map((w) => w.url),
    [
      'https://www.bilibili.com/video/BV1222222222',
      'https://www.bilibili.com/video/BV1111111111',
      'https://www.youtube.com/watch?v=ytHigh00002',
      'https://www.youtube.com/watch?v=ytLow000001',
      'https://x.com/creator_high/status/1000002',
      'https://x.com/creator_low/status/1000001',
      'https://github.com/open-creator/demo-project',
    ],
  )

  const enRanked = rankWorksForLocale(sampleWorks, 'en')
  assert.ok(!enRanked.some((w) => /tapnow/i.test(w.author)), 'TapNow author must be excluded in en too')
  assert.deepEqual(
    enRanked.map((w) => w.url),
    [
      'https://www.youtube.com/watch?v=ytHigh00002',
      'https://www.youtube.com/watch?v=ytLow000001',
      'https://www.bilibili.com/video/BV1222222222',
      'https://www.bilibili.com/video/BV1111111111',
      'https://x.com/creator_high/status/1000002',
      'https://x.com/creator_low/status/1000001',
      'https://github.com/open-creator/demo-project',
    ],
  )
})

// 造一份只有 1 条片段的清单夹具（挂在该模型真实的第一条作品上），好让作品区在页上出现、锁标题
function withFixtureClip(slug, run) {
  const { ownerSlug } = resolveFactOwner(slug, { locale: 'zh-CN' })
  const workUrl = selectWorksForLocale(slug, 'zh-CN').items[0].url
  const dir = makeTempDir('fixture-clips')
  try {
    writeFileSync(
      `${dir}/${ownerSlug}.json`,
      JSON.stringify({ slug: ownerSlug, clips: [{ id: 'fixture-clip-1', workUrl, start: 0, end: 8, width: 1280, height: 720, bytes: 1, sha256: 'a'.repeat(64), posterSha256: 'b'.repeat(64) }] }),
    )
    return run(pathToFileURL(`${dir}/`))
  } finally {
    cleanupTestTemp(dir)
  }
}

test('model with zero works omits hero figure, omits works wall, and omits works from sticky TOC', () => {
  const data = loadSiteData()
  const runtimeFacts = { ...shared, version: '0.25.0' }
  const emptyDir = makeTempDir('empty-works')
  try {
    const happywan = data.models.find((m) => m.slug === 'happywan')
    const html = renderModelDetail('zh-CN', runtimeFacts, data, happywan, {
      worksDir: pathToFileURL(`${emptyDir}/`),
    })
    const hero = /<section class="page-hero"[^>]*data-board="model\.hero">([\s\S]*?)<\/section>/.exec(html)?.[1] ?? ''
    assert.ok(hero.includes('data-board="model.hero-copy"'), 'hero copy still renders')
    assert.ok(!/<(?:img|video|figure)\b|class="pair"/.test(hero), 'zero works -> text-only hero, no empty media column')
    assert.ok(!html.includes('data-board="model.works-wall"'), 'zero works -> no works wall section')
    const toc = /data-board="model\.sticky-toc">([\s\S]*?)<\/nav>/.exec(html)?.[1] ?? ''
    assert.ok(toc.includes('href="#prompts"'), 'sticky TOC renders')
    assert.ok(!toc.includes('href="#cases"'), 'zero works -> sticky TOC omits #cases')
    assert.ok(html.includes('<span id="cases" class="anchor-alias"'), 'zero works -> legacy #cases deep-link alias stays alive on #prompts')
  } finally {
    cleanupTestTemp(emptyDir)
  }
})

test('rank chart SVG numbers match the benchmark snapshot row for row', () => {
  const data = loadSiteData()
  const runtimeFacts = { ...shared, version: '0.25.0' }
  const happywan = data.models.find((m) => m.slug === 'happywan')
  const html = renderModelDetail('zh-CN', runtimeFacts, data, happywan)
  const snapshot = getBenchmarkSnapshot('higgsfield-video')
  const chartBlock = /<figure class="card mp-chart-card" data-benchmark-chart="higgsfield-video">([\s\S]*?)<\/figure>/.exec(html)?.[1] ?? ''
  const wideBlock = /<div class="c-wide">([\s\S]*?)<\/div>/.exec(chartBlock)?.[1] ?? ''
  const groups = [...wideBlock.matchAll(/<g(?: class="is-cur")? data-rank="(\d+)" data-elo="([^"]+)"( data-current-model="true")?>/g)]
  assert.equal(groups.length, snapshot.rows.length, 'chart plots all 8 rows of higgsfield-video snapshot')
  groups.forEach((m, idx) => {
    const snapRow = snapshot.rows[idx]
    assert.equal(Number(m[1]), snapRow.rank)
    assert.equal(Number(m[2]), snapRow.elo)
    if (snapRow.slug === 'happywan') {
      assert.equal(m[3], ' data-current-model="true"')
    }
  })
})

test('deleting a model from the pricing map removes its hero amount, scatter point, and price table without rendering $0', () => {
  const data = loadSiteData()
  const runtimeFacts = { ...shared, version: '0.25.0' }
  const happywan = data.models.find((m) => m.slug === 'happywan')

  const withPriceHtml = renderModelDetail('zh-CN', runtimeFacts, data, happywan)
  assert.ok(withPriceHtml.includes('$1.71'), 'baseline HappyWan renders $1.71')
  assert.ok(withPriceHtml.includes('data-scatter-slug="happywan"'), 'baseline scatter plots HappyWan')
  assert.ok(withPriceHtml.includes('data-model-price-table'), 'baseline renders price table')

  const withoutHappywan = { ...MODEL_PRICING_BY_SLUG }
  delete withoutHappywan.happywan
  const creditsOnly = renderModelDetail('zh-CN', runtimeFacts, data, happywan, { pricingMap: withoutHappywan })
  assert.ok(creditsOnly.includes('data-vendor-price-table="metaso"') && creditsOnly.includes('href="#price"'))
  assert.ok(!creditsOnly.includes('$1.71') && !creditsOnly.includes('data-hero-price-stat'))
  assert.ok(!creditsOnly.includes('data-scatter-slug="happywan"'))
  const noPriceHtml = renderModelDetail('zh-CN', runtimeFacts, data, happywan, { pricingMap: withoutHappywan, metasoPricingMap: {} })
  assert.ok(!noPriceHtml.includes('$1.71'), 'removed price entry -> $1.71 disappears')
  assert.ok(!noPriceHtml.includes('data-hero-price-stat'), 'removed price entry -> hero price stat disappears')
  assert.ok(!noPriceHtml.includes('data-scatter-slug="happywan"'), 'removed price entry -> scatter dot for HappyWan disappears')
  assert.ok(!noPriceHtml.includes('data-model-price-table'), 'removed price entry -> price table disappears')
  const toc = /data-board="model\.sticky-toc">([\s\S]*?)<\/nav>/.exec(noPriceHtml)?.[1] ?? ''
  assert.ok(toc.includes('href="#prompts"'), 'sticky TOC renders')
  assert.ok(!toc.includes('href="#price"'), 'removed price entry -> sticky TOC omits #price')
  assert.ok(!/\$\s*0(?:\.0+)?(?!\.\d|\d)/.test(noPriceHtml.replace(/\$0<\/text>/g, '')), 'never falls back to $0 or $0.00 for missing model price')
})

test('writing digits in evaluation[].summary fails check-site-editorial gate', () => {
  const validZh = readFileSync(new URL('../../../marketing/content/models/happywan.zh-CN.md', import.meta.url), 'utf8')
  const tamperedZh = validZh.replace(
    /^(\s*summary:\s*).+$/m,
    '$1"在盲测榜单排第 1，得分 1203 Elo。"',
  )
  assert.notEqual(tamperedZh, validZh)
  const parts = splitEditorial(tamperedZh)
  const problems = frontProblems(loadFront(parts.frontText), { today: new Date('2026-12-12T00:00:00Z') })
  assert.ok(
    problems.some((p) => p.includes('summary 不许写数字或名次')),
    `expected editorial gate to reject digits in summary, got: ${problems.join('; ')}`,
  )
})

function createMinimalInlineScriptContext() {
  const appended = []
  const makeFakeNode = () => ({
    href: 'https://nomi.example/en/models/happywan',
    dataset: {},
    classList: { add() {}, remove() {}, toggle() { return false }, contains() { return false } },
    addEventListener() {},
    setAttribute() {},
    querySelector() { return null },
    querySelectorAll() { return [] },
    getBoundingClientRect() { return { top: 600, bottom: 200 } },
  })
  const document = {
    querySelectorAll() { return [makeFakeNode()] },
    querySelector() { return null },
    getElementById() { return null },
    addEventListener() {},
    createElement(tag) { return { tagName: String(tag).toUpperCase() } },
    head: {
      appendChild(node) {
        appended.push(node)
        return node
      },
    },
    body: {
      classList: { add() {}, remove() {} },
    },
  }
  const location = {
    href: 'https://nomi.example/models/happywan',
    pathname: '/models/happywan',
    search: '',
    hash: '',
  }
  const window = {
    document,
    location,
    innerHeight: 900,
    addEventListener() {},
  }
  const context = vm.createContext({
    window,
    document,
    location,
    navigator: { platform: 'MacIntel', userAgent: 'Mozilla/5.0' },
    history: { replaceState() {} },
    localStorage: { getItem() { return null }, setItem() {} },
    URL,
    URLSearchParams,
    setTimeout,
    clearTimeout,
  })
  return { context, appended }
}

test('inline <script> elements on a model page execute cleanly in node:vm; renderDocument rejects string extraScript', () => {
  const data = loadSiteData()
  const runtimeFacts = { ...shared, version: '0.25.0' }
  const happywan = data.models.find((m) => m.slug === 'happywan')
  const html = renderModelDetail('zh-CN', runtimeFacts, data, happywan)

  const inlineScripts = [...html.matchAll(/<script(?![^>]*\b(?:src|type)=)[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1])
  assert.ok(inlineScripts.length >= 2, `expected separate inline <script> elements, got ${inlineScripts.length}`)

  const { context } = createMinimalInlineScriptContext()
  for (const code of inlineScripts) {
    vm.runInContext(code, context)
  }
  // renderDocument 源头不再接受字符串 extraScript
  assert.throws(
    () =>
      renderDocument({
        locale: 'zh-CN',
        pageKey: 'models',
        runtimeFacts,
        metadata: {
          title: 't',
          description: 'd',
          canonical: 'https://nomi.example/models',
          alternates: [],
          openGraph: { locale: 'zh_CN', title: 't', description: 'd', image: 'https://nomi.example/og.png', imageAlt: 'a' },
          jsonLd: {},
        },
        css: '',
        main: '<p>ok</p>',
        alternateHref: '/en/models',
        extraScript: '(() => {})()',
      }),
    /extraScripts/,
  )
})

test('hero subtitle strips redundant leading maker-model prefix and appends snapshot top-3 rank sentence', () => {
  const data = loadSiteData()
  const runtimeFacts = { ...shared, version: '0.25.0' }
  const getLede = (slug, locale) => {
    const m = data.models.find((item) => item.slug === slug)
    const html = renderModelDetail(locale, runtimeFacts, data, m)
    return /<p class="lede">([\s\S]*?)<\/p>/.exec(html)?.[1] ?? ''
  }

  assert.equal(getLede('happywan', 'zh-CN'), '一次出 45 秒、带声音的多镜头视频。Higgsfield 视频盲测总榜第 1。')
  assert.equal(getLede('happywan', 'en'), 'Up to 45 seconds of multi-shot video with sound in one pass. #1 on Higgsfield Video Arena.')

  const seedanceZh = getLede('seedance-2-5', 'zh-CN')
  assert.ok(!seedanceZh.startsWith('字节跳动'), `expected maker prefix stripped, got: ${seedanceZh}`)
  assert.ok(seedanceZh.endsWith('Higgsfield 视频盲测总榜第 2。'), `expected top-3 rank sentence, got: ${seedanceZh}`)

  const viduZh = getLede('vidu-q3', 'zh-CN')
  assert.ok(!viduZh.startsWith('生数科技'), `expected maker prefix stripped, got: ${viduZh}`)
  assert.ok(!/第\s*\d/.test(viduZh), `unranked model must not get a rank sentence, got: ${viduZh}`)

  const klingZh = getLede('kling-3-0', 'zh-CN')
  assert.ok(!klingZh.startsWith('快手'), `expected maker prefix stripped, got: ${klingZh}`)
  assert.ok(!/第\s*\d/.test(klingZh), `non-top-3 model (#30) must not get a rank sentence, got: ${klingZh}`)
})

test('comparison table excludes sameModelAs variants and picks the two closest distinct rival makers on the same leaderboard', () => {
  const data = loadSiteData()
  const runtimeFacts = { ...shared, version: '0.25.0' }
  const happywan = data.models.find((m) => m.slug === 'happywan')
  const html = renderModelDetail('zh-CN', runtimeFacts, data, happywan)
  const summary = /<details class="fold" data-board="model\.compare-details">\s*<summary>([\s\S]*?)<\/summary>/.exec(html)?.[1] ?? ''
  assert.equal(summary, '看对比表：HappyWan · Seedance 2.5 · MAGI-2')
  assert.ok(!summary.includes('HappyWan Prime'))

  const nb3 = data.models.find((m) => m.slug === 'nano-banana-3')
  const nb3Html = renderModelDetail('zh-CN', runtimeFacts, data, nb3)
  const nb3Summary = /<details class="fold" data-board="model\.compare-details">\s*<summary>([\s\S]*?)<\/summary>/.exec(nb3Html)?.[1] ?? ''
  assert.ok(!nb3Summary.includes('Nano Banana 3 Ext'), `must exclude sameModelAs variant, got: ${nb3Summary}`)
})

test('scatter plot SVG labels do not overlap across all rendered model pages', () => {
  const data = loadSiteData()
  const runtimeFacts = { ...shared, version: '0.25.0' }
  const estWidth = (text, fs) => {
    let w = 0
    for (const ch of text) {
      if (/[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/u.test(ch)) w += fs * 1.0
      else if (ch === ' ' || ch === '.' || ch === '·') w += fs * 0.35
      else w += fs * 0.58
    }
    return w
  }
  let checkedSvgs = 0
  for (const locale of ['zh-CN', 'en']) {
    for (const model of data.models) {
      let html
      try {
        html = renderModelDetail(locale, runtimeFacts, data, model)
      } catch (err) {
        if (String(err?.message).includes('没有介绍的模型不出详情页')) continue
        throw err
      }
      const scatterFig = /<figure class="card mp-chart-card" data-price-scatter="[^"]+">([\s\S]*?)<\/figure>/.exec(html)?.[1]
      if (!scatterFig) continue
      for (const svgMatch of scatterFig.matchAll(/<svg\b[^>]*>([\s\S]*?)<\/svg>/g)) {
        checkedSvgs += 1
        const boxes = []
        for (const gMatch of svgMatch[1].matchAll(/<g(?: class="is-cur")? data-scatter-slug="([^"]+)">([\s\S]*?)<\/g>/g)) {
          const tMatch = /<text x="([^"]+)" y="([^"]+)"[^>]*text-anchor="([^"]+)"[^>]*>([\s\S]*?)<\/text>/.exec(gMatch[2])
          assert.ok(tMatch, `${model.slug} (${locale}) scatter group missing text`)
          const lx = Number(tMatch[1])
          const ly = Number(tMatch[2])
          const fs = CHART_TEXT_PX
          const anchor = tMatch[3]
          const rawText = tMatch[4].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
          const w = estWidth(rawText, fs)
          const left = anchor === 'start' ? lx : anchor === 'end' ? lx - w : lx - w / 2
          const right = left + w
          const top = ly - fs + 2
          const bottom = ly + 2
          for (const prev of boxes) {
            const xOverlap = Math.max(0, Math.min(right, prev.right) - Math.max(left, prev.left))
            const yOverlap = Math.max(0, Math.min(bottom, prev.bottom) - Math.max(top, prev.top))
            assert.equal(
              xOverlap * yOverlap,
              0,
              `${model.slug} (${locale}) scatter labels overlap: "${rawText}" vs "${prev.text}"`,
            )
          }
          boxes.push({ text: rawText, left, right, top, bottom })
        }
      }
    }
  }
  assert.ok(checkedSvgs >= 30, `expected at least 30 scatter SVGs checked across zh-CN/en video models, got ${checkedSvgs}`)
})

test('non-variant pages (happywan, seedance-2-5, nano-banana-3) keep hero lede, works wall heading, and chart subtitles character-for-character identical', () => {
  const data = loadSiteData()
  const runtimeFacts = { ...shared, version: '0.25.0' }
  const expected = {
    happywan: {
      'zh-CN': {
        lede: '一次出 45 秒、带声音的多镜头视频。Higgsfield 视频盲测总榜第 1。',
        wall: '大家用它做了什么',
        subs: ['当前模型第 1 · 盲测胜率 68%', '10 秒 1080P 预估价 · Higgsfield 视频盲测总榜'],
      },
      en: {
        lede: 'Up to 45 seconds of multi-shot video with sound in one pass. #1 on Higgsfield Video Arena.',
        wall: 'What people made with it',
        subs: ['#1 overall · 68% blind win rate', '10 s · 1080p est. · Higgsfield Video Arena'],
      },
    },
    'seedance-2-5': {
      'zh-CN': {
        lede: '一次生成最长 30 秒、带声音的多镜头片段，一次最多参考 30 张图、10 段视频、10 段音频。Higgsfield 视频盲测总榜第 2。',
        wall: '大家用它做了什么',
        subs: ['当前模型第 2 · 盲测胜率 55%', '10 秒 1080P 预估价 · Higgsfield 视频盲测总榜'],
      },
      en: {
        lede: 'Generates multi-shot clips of up to 30 seconds with sound, taking up to 30 reference images, 10 videos and 10 audio clips at once. #2 on Higgsfield Video Arena.',
        wall: 'What people made with it',
        subs: ['#2 overall · 55% blind win rate', '10 s · 1080p est. · Higgsfield Video Arena'],
      },
    },
    'nano-banana-3': {
      'zh-CN': {
        lede: '支持 1K–8K 分辨率、14 张参考图与品牌级精准色值排版控制。Higgsfield 图片盲测总榜第 2。',
        wall: '大家用它做了什么',
        subs: ['当前模型第 2 · 盲测胜率 57%', '当前模型第 5（共 87 款参评模型）'],
      },
      en: {
        lede: '1K–8K output, 14 reference images, and exact HEX color/font control. #2 on Higgsfield Image Arena.',
        wall: 'What people made with it',
        subs: ['#2 overall · 57% blind win rate', '#5 of 87 evaluated models'],
      },
    },
  }

  for (const [slug, byLocale] of Object.entries(expected)) {
    const m = data.models.find((item) => item.slug === slug)
    for (const [locale, lock] of Object.entries(byLocale)) {
      const html = withFixtureClip(slug, (clipsDir) => renderModelDetail(locale, runtimeFacts, data, m, { clipsDir }))
      const lede = /<p class="lede">([\s\S]*?)<\/p>/.exec(html)?.[1] ?? ''
      const wall = /<h2 id="cases" class="visually-hidden">([\s\S]*?)<\/h2>/.exec(html)?.[1] ?? ''
      const subs = [...html.matchAll(/<span class="mp-chart-sub">([\s\S]*?)<\/span>/g)].map((x) => x[1])
      assert.equal(lede, lock.lede, `${slug} (${locale}) lede drifted`)
      assert.equal(wall, lock.wall, `${slug} (${locale}) works wall title drifted`)
      assert.deepEqual(subs, lock.subs, `${slug} (${locale}) chart subtitles drifted`)
    }
  }
})

test('borrowed benchmark ranks on variant pages name the true tested model in hero subtitle and chart subtitles (never "当前模型")', () => {
  const data = loadSiteData()
  const runtimeFacts = { ...shared, version: '0.25.0' }
  const inspectPage = (slug, locale) => {
    const m = data.models.find((item) => item.slug === slug)
    const html = renderModelDetail(locale, runtimeFacts, data, m)
    const lede = /<p class="lede">([\s\S]*?)<\/p>/.exec(html)?.[1] ?? ''
    const rankChartBlocks = [...html.matchAll(/<figure class="card mp-chart-card" data-benchmark-chart="[^"]+">([\s\S]*?)<\/figure>/g)].map((x) => x[1])
    const rankSubs = rankChartBlocks.map((b) => /<span class="mp-chart-sub">([\s\S]*?)<\/span>/.exec(b)?.[1] ?? '')
    return { html, lede, rankChartBlocks, rankSubs }
  }

  const hwpZh = inspectPage('happywan-prime', 'zh-CN')
  assert.ok(
    hwpZh.lede.endsWith('榜单测的是 HappyWan：Higgsfield 视频盲测总榜第 1。'),
    `expected happywan-prime zh lede to attribute rank to HappyWan, got: ${hwpZh.lede}`,
  )
  assert.deepEqual(hwpZh.rankSubs, ['HappyWan 第 1 · 盲测胜率 68%'])
  assert.ok(!hwpZh.html.includes('当前模型'), 'happywan-prime zh must never say 当前模型')
  assert.ok(!hwpZh.rankChartBlocks[0].includes('data-current-model="true"'), 'borrowed rank SVG row must not tag data-current-model="true"')
  assert.ok(hwpZh.rankChartBlocks[0].includes('data-borrowed-model="happywan"'))

  const hwpEn = inspectPage('happywan-prime', 'en')
  assert.ok(
    hwpEn.lede.endsWith('Ranked as HappyWan: #1 on Higgsfield Video Arena.'),
    `expected happywan-prime en lede to attribute rank to HappyWan, got: ${hwpEn.lede}`,
  )
  assert.deepEqual(hwpEn.rankSubs, ['HappyWan #1 · 68% blind win rate'])

  const nb3ExtZh = inspectPage('nano-banana-3-ext', 'zh-CN')
  assert.ok(
    nb3ExtZh.lede.endsWith('榜单测的是 Nano Banana 3：Higgsfield 图片盲测总榜第 2。'),
    `expected nano-banana-3-ext zh lede to attribute rank to Nano Banana 3, got: ${nb3ExtZh.lede}`,
  )
  assert.deepEqual(nb3ExtZh.rankSubs, [
    'Nano Banana 3 第 2 · 盲测胜率 57%',
    'Nano Banana 3 第 5（共 87 款参评模型）',
  ])
  assert.ok(!nb3ExtZh.html.includes('当前模型'), 'nano-banana-3-ext zh must never say 当前模型')

  const nb3ExtEn = inspectPage('nano-banana-3-ext', 'en')
  assert.ok(
    nb3ExtEn.lede.endsWith('Ranked as Nano Banana 3: #2 on Higgsfield Image Arena.'),
    `expected nano-banana-3-ext en lede to attribute rank to Nano Banana 3, got: ${nb3ExtEn.lede}`,
  )
  assert.deepEqual(nb3ExtEn.rankSubs, [
    'Nano Banana 3 #2 · 57% blind win rate',
    'Nano Banana 3 #5 of 87 evaluated models',
  ])

  const klingTurboZh = inspectPage('kling-3-0-turbo', 'zh-CN')
  assert.deepEqual(klingTurboZh.rankSubs, ['可灵 3.0 第 30 · 1,000 Elo 固定基准锚点'])
  assert.ok(!klingTurboZh.html.includes('当前模型'))
  const klingTurboEn = inspectPage('kling-3-0-turbo', 'en')
  assert.deepEqual(klingTurboEn.rankSubs, ['Kling 3.0 #30 · 1,000 Elo fixed anchor baseline'])
})

test('all 7 sameModelAs variant pages name their parent model in the works wall title across zh-CN and en, and resolveFactOwner covers nano-banana-2-1-ext', async () => {
  const data = loadSiteData()
  const runtimeFacts = { ...shared, version: '0.25.0' }
  const expectedOwners = {
    'happywan-prime': { 'zh-CN': 'HappyWan', en: 'HappyWan' },
    'imagen-4-fast': { 'zh-CN': 'Imagen 4 Ultra', en: 'Imagen 4 Ultra' },
    'kling-3-0-turbo': { 'zh-CN': '可灵 3.0', en: 'Kling 3.0' },
    'minimax-h3-max': { 'zh-CN': 'MiniMax H3', en: 'MiniMax H3' },
    'nano-banana-2-lite': { 'zh-CN': 'Nano Banana 2', en: 'Nano Banana 2' },
    'nano-banana-3-ext': { 'zh-CN': 'Nano Banana 3', en: 'Nano Banana 3' },
    'veo3-1-fast-official': { 'zh-CN': 'Veo 3.1', en: 'Veo 3.1' },
  }

  for (const [slug, ownerNames] of Object.entries(expectedOwners)) {
    const m = data.models.find((item) => item.slug === slug)
    const zhHtml = withFixtureClip(slug, (clipsDir) => renderModelDetail('zh-CN', runtimeFacts, data, m, { clipsDir }))
    const enHtml = withFixtureClip(slug, (clipsDir) => renderModelDetail('en', runtimeFacts, data, m, { clipsDir }))
    const zhWall = /<h2 id="cases" class="visually-hidden">([\s\S]*?)<\/h2>/.exec(zhHtml)?.[1] ?? ''
    const enWall = /<h2 id="cases" class="visually-hidden">([\s\S]*?)<\/h2>/.exec(enHtml)?.[1] ?? ''
    assert.equal(zhWall, `大家用 ${ownerNames['zh-CN']} 做了什么`, `${slug} zh works wall title must name parent`)
    assert.equal(enWall, `What people made with ${ownerNames.en}`, `${slug} en works wall title must name parent`)
  }

  const worksMod = await import('./works.mjs')
  const benchMod = await import('./benchmarks.mjs')
  const chartsMod = await import('./model-charts.mjs')
  const detailMod = await import('./model-detail-sections.mjs')
  assert.equal(typeof worksMod.resolveFactOwner, 'function', 'resolveFactOwner must exist')
  assert.deepEqual(worksMod.resolveFactOwner('nano-banana-2-1-ext', { locale: 'en' }), {
    ownerSlug: 'nano-banana-2-1',
    ownerName: 'Nano Banana 2.1',
    borrowed: true,
  })
  assert.deepEqual(worksMod.resolveFactOwner('happywan', { locale: 'zh-CN' }), {
    ownerSlug: 'happywan',
    ownerName: 'HappyWan',
    borrowed: false,
  })
  const nb21EvalsZh = benchMod.resolveModelEvaluations([], 'nano-banana-2-1-ext', { locale: 'zh-CN' })
  assert.equal(nb21EvalsZh.length, 3)
  assert.ok(nb21EvalsZh.every((e) => e.borrowed === true && e.ownerSlug === 'nano-banana-2-1' && e.ownerName === 'Nano Banana 2.1'))
  const nb21ChartZh = chartsMod.renderRankChartFigure('higgsfield-image', 'nano-banana-2-1-ext', 'zh-CN')
  assert.match(nb21ChartZh, /Nano Banana 2\.1 第 4 · 盲测胜率 51%/)
  assert.ok(!nb21ChartZh.includes('当前模型'))
  // Top-3 synthetic check when a borrowed rank is <= 3
  const top3BorrowedLedeEn = detailMod.formatHeroLede(
    { headline: 'Extended tier for high-volume image generation.' },
    [{ ...nb21EvalsZh.find((e) => e.benchmark === 'higgsfield-image'), rank: 3 }],
    'en',
  )
  assert.equal(
    top3BorrowedLedeEn,
    'Extended tier for high-volume image generation. Ranked as Nano Banana 2.1: #3 on Higgsfield Image Arena.',
  )
})

test('wallRowCounts: ceil(n/3) rows, every row filled, shorter rows on top, for 1..11 clips', async () => {
  const { wallRowCounts } = await import('./clips.mjs')
  const expected = { 1: [1], 2: [2], 3: [3], 4: [2, 2], 5: [2, 3], 6: [3, 3], 7: [2, 2, 3], 8: [2, 3, 3], 9: [3, 3, 3], 10: [2, 2, 3, 3], 11: [2, 3, 3, 3] }
  for (const [n, rows] of Object.entries(expected)) assert.deepEqual(wallRowCounts(Number(n)), rows, `n=${n}`)
})

test('works zone renders the three hero shapes: none, single (beside the copy), wall (band + grid)', () => {
  const clip = (i) => ({ clip: { id: `c-${i}`, width: 1280, height: 720, start: 2, end: 10 }, work: { author: `A${i}`, url: `https://x.com/a/status/${i}`, platformLabel: 'X', publishedAt: '2026-08-06' } })
  assert.equal(renderWorksZone({ clips: [] }, 'zh-CN').mode, 'none')
  const single = renderWorksZone({ clips: [clip(1)] }, 'en')
  assert.equal(single.mode, 'single')
  assert.match(single.html, /data-works-count="1"/)
  const wall = renderWorksZone({ clips: [1, 2, 3, 4, 5].map(clip) }, 'zh-CN')
  assert.equal(wall.mode, 'wall')
  assert.equal([...wall.html.matchAll(/is-span-3/g)].length, 2)
  assert.equal([...wall.html.matchAll(/is-span-2/g)].length, 3)
  assert.doesNotMatch(wall.html, /<iframe|已静音/)
  assert.match(worksWallClientJs(), /IntersectionObserver/)
})

test('minimax-h3 separates APIMart (15 s USD) and Metaso (30 s credits) tables and localizes vendor names on English pages', () => {
  const data = loadSiteData()
  const runtimeFacts = { ...shared, version: '0.25.0' }
  const h3 = data.models.find((entry) => entry.slug === 'minimax-h3')
  assert.ok(h3?.facts?.durationByVendor?.apimart)
  assert.ok(h3?.facts?.durationByVendor?.metaso)
  assert.ok(h3?.facts?.resolutionsByVendor?.apimart)
  assert.ok(h3?.facts?.resolutionsByVendor?.metaso)

  const zhHtml = renderModelDetail('zh-CN', runtimeFacts, data, h3)
  const enHtml = renderModelDetail('en', runtimeFacts, data, h3)
  for (const [locale, html] of [['zh-CN', zhHtml], ['en', enHtml]]) {
    const outerMatch = /<article\b[^>]*\bdata-model-price-table\b[^>]*>([\s\S]*?)<\/article>/.exec(html)
    assert.ok(outerMatch, `${locale} minimax-h3 price table must render`)
    const outer = outerMatch[0]
    const metasoMatch = /<details\b[^>]*\bdata-vendor-price-table="metaso"[^>]*>([\s\S]*?)<\/details>/.exec(outer)
    assert.ok(metasoMatch, `${locale} minimax-h3 must render Metaso disclosure`)
    const apimartOnly = outer.replace(metasoMatch[0], '')
    assert.ok(apimartOnly.includes('$0.86') && apimartOnly.includes('$1.37'), `${locale} APIMart table must keep 15 s prices`)
    assert.ok(!apimartOnly.includes('$1.71') && !apimartOnly.includes('$2.74'), `${locale} APIMart table must never show 30 s prices`)
    assert.ok(!/30\s?(?:秒|s)\b/.test(apimartOnly), `${locale} APIMart table must not show 30 s column`)
    assert.ok(metasoMatch[0].includes('2026-12-15'), `${locale} Metaso block must carry 2026-12-15 date`)
    assert.ok(metasoMatch[0].includes('6.82') && metasoMatch[0].includes('409.20') && metasoMatch[0].includes('612.00'))
    assert.match(metasoMatch[0], /<th scope="row">2K<\/th>[\s\S]*?<td>—<\/td><\/tr>/)
  }

  assert.ok(enHtml.includes('Metaso AI'), 'English minimax-h3 detail must render Metaso AI')
  assert.ok(!/秘塔/.test(enHtml), 'English minimax-h3 detail must not leak Chinese vendor name')
  const pages = modelPages(data)
  const enIndexHtml = pages.find((p) => p.output.en === 'marketing/en/models.html').render('en', runtimeFacts)
  const enCompareHtml = pages.find((p) => p.output.en === 'marketing/en/models/compare.html').render('en', runtimeFacts)
  assert.ok(enIndexHtml.includes('Metaso AI') && !/秘塔/.test(enIndexHtml), 'English /models index must use Metaso AI')
  assert.ok(enCompareHtml.includes('Metaso\u00a0AI') && !/秘塔/.test(enCompareHtml), 'English /models/compare must use Metaso AI')
})

test('the download step names the requested model without requiring one provider’s key', () => {
  const data = loadSiteData()
  for (const slug of ['seedance-2-0', 'flux-1-krea']) {
    const entry = data.models.find((item) => item.slug === slug)
    for (const locale of ['zh-CN', 'en']) {
      const html = renderModelDetail(locale, { ...shared, version: '0.26.0' }, data, entry)
      const step = /<p>([^<]*(?:Nomi 开源，不收订阅费|Nomi is open source and subscription-free)[^<]*)<\/p>/.exec(html)?.[1]
      assert.ok(step, slug)
      assert.match(step, locale === 'en' ? /^Download → .+ → .+on the canvas/ : /^下载 → .+ → 在画布里选/)
      assert.equal(step.split(' → ').length, 3)
      for (const provider of entry.vendors) assert.ok(!step.includes(provider.name + ' Key'))
    }
  }
})
