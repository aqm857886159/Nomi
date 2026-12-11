import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { formatBenchmarkMetric, formatCompareBenchmarks, getBenchmark } from './benchmarks.mjs'
import { modelMetaDescription, modelPages, renderModelDetail, specRows } from './models-pages.mjs'
import { shared } from '../content.mjs'
import { loadSiteData } from './data.mjs'

const model = (facts = {}) => ({
  slug: 'alpha',
  kind: 'video',
  vendors: [{ key: 'kie', name: 'Kie.ai', authType: 'bearer' }, { key: 'comfyui', name: 'ComfyUI', authType: 'none' }],
  facts: { intents: ['text', 'single'], references: { image_ref: 2 }, resolutions: ['1080P', '4k'], aspectRatios: ['16:9'], durationSeconds: { min: 4, max: 12 }, audio: true, variants: [], ...facts },
})
const row = (rows, label) => rows.find(([name]) => name === label)?.[1]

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
    assert.match(html, /"@type":"HowTo"/)
    assert.ok(!html.includes('id="evaluation"'))
    assert.ok(!html.includes('"@type":"FAQPage"'))
  }
})

test('benchmark formatters render exact numeric scores, intervals, sample counts, anchor, and unlisted states', () => {
  assert.equal(
    formatBenchmarkMetric({ benchmark: 'aa-video-i2v', date: '2026-12-12', rank: 1, rankRange: [1, 3], elo: 1158, ci: 13, votes: 6870, summary: 'x' }, 'zh-CN'),
    '#1（区间 1–3） · 1,158 ± 13 Elo（95% CI 1,145–1,171） · 6,870 样本',
  )
  assert.equal(
    formatBenchmarkMetric({ benchmark: 'higgsfield-video', date: '2026-12-12', rank: 1, elo: 1202.6, ciLow: 1196.7, ciHigh: 1208.0, winRate: 67.97, votes: 43858, summary: 'x' }, 'en'),
    '#1 · 1,202.6 Elo (95% CI 1,196.7–1,208.0) · 67.97% win rate · 43,858 votes',
  )
  assert.equal(
    formatBenchmarkMetric({ benchmark: 'aa-video-t2v', date: '2026-12-12', rank: 28, rankRange: [28, 29], elo: 1000, anchor: true, votes: 8891, summary: 'x' }, 'en'),
    '#28 (range 28–29) · 1,000 Elo (anchor) · 8,891 samples',
  )
  assert.equal(
    formatBenchmarkMetric({ benchmark: 'aa-video-t2v', date: '2026-12-12', status: 'unlisted', summary: 'x' }, 'zh-CN'),
    '截至 2026-12-12 暂无收录',
  )
  const compareText = formatCompareBenchmarks([
    { benchmark: 'aa-video-i2v', date: '2026-12-12', rank: 1, rankRange: [1, 3], elo: 1158, ci: 13, votes: 6870, summary: 'x' },
    { benchmark: 'aa-video-t2v', date: '2026-12-12', rank: 7, rankRange: [5, 12], elo: 1150, ci: 12, votes: 6326, summary: 'x' },
  ], 'zh-CN')
  assert.equal(compareText, 'AA-Video-I2V v2.1 #1（1,158 ± 13 Elo）；AA-Video-T2V v2.1 #7（1,150 ± 12 Elo）（2026-12-12 核）')

  const editingBench = getBenchmark('aa-video-editing')
  assert.equal(editingBench?.name, 'Artificial Analysis AA-Video-Editing v1.2')
  assert.equal(editingBench?.shortName, 'AA-Video-Editing v1.2')
  const editCompare = formatCompareBenchmarks([
    { benchmark: 'aa-video-editing', date: '2026-12-12', rank: 1, elo: 1217, ci: 9, votes: 11793, summary: 'x' },
  ], 'zh-CN')
  assert.equal(editCompare, 'AA-Video-Editing v1.2 #1（1,217 ± 9 Elo）（2026-12-12 核）')
})
