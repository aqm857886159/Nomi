import assert from 'node:assert/strict'
import test from 'node:test'
import * as film from './short-film.mjs'
import { compareShortFilmReports, createShortFilmCap } from './short-film-cap.mjs'
import { defaultModel, digest, prompts } from './short-film-metrics.mjs'

// Small in-memory projects. No file, profile, ffprobe or browser required.
function fixture(n) {
  const image = Buffer.from('still')
  const contents = []
  const turns = prompts.map((prompt, i) => {
    const cut = i ? 30 : 0
    const clips = [0, 1, 2].map(j => ({
      sourceNodeId: 'clip-' + j, frameCount: 150, offsetStartFrame: 0, offsetEndFrame: j === 1 ? cut : 0,
      startFrame: j * 150 - (j === 2 ? cut : 0), endFrame: (j + 1) * 150 - (j ? cut : 0),
    }))
    const textClips = [
      { id: 'a', text: 'detail', style: 'caption', startFrame: 150, endFrame: 300 - cut },
      { id: 'b', text: 'end', style: 'title', startFrame: 360 - cut, endFrame: 450 - cut,
        scale: i === 2 ? 1.3 : 1, position: { x: 0.5, y: i === 2 ? 0.22 : 0.1 } },
    ]
    const timeline = { tracks: [{ type: 'video', clips }], textClips, aspect: '9:16', fps: 30 }
    const sentAt = i * 1000
    const parts = [{ text: prompt }]
    if (!i) parts.push({ inlineData: { mimeType: 'image/webp', data: image.toString('base64') } })
    contents.push({ role: 'user', parts })
    const usage = { input: 90, cacheRead: 10, output: 1, cacheWrite: 0,
      cost: { total: 0.001, input: 0.001, output: 0, cacheRead: 0, cacheWrite: 0 } }
    const assistant = { role: 'assistant', timestamp: sentAt, model: defaultModel, provider: 'apimart', usage }
    const post = (index, summary = false) => ({
      body: { contents: summary ? [{ role: 'user', parts: [{ text: 'summary' }] }] : structuredClone(contents) },
      startedAt: sentAt + index * 20, endedAt: sentAt + index * 20 + 10, protocol: 'gemini', cacheReported: true,
      ...(summary ? { summary: { type: 'compaction', usage } } : { assistant }),
    })
    const requests = i === 2 ? [post(0, true), post(1)] : [post(0)]
    if (!i) {
      contents.push({ role: 'user', parts: [{ functionResponse: { name: 'look', response: { ok: true } } }] })
      requests.push(post(1))
    }
    contents.push({ role: 'model', parts: [{ text: 'reply' }] })
    return { prompt, sentAt, firstVisibleAt: sentAt + [80, 50, 70][n], endedAt: sentAt + 160, savedAt: sentAt + 170, timeline, requests }
  })
  return { mode: 'rehearsal', via: 'rehearsal-vendor', revision: 'a'.repeat(40), session: digest('test-' + n),
    media: [digest(image), ...['1', '2', '3'].map(digest)], turns }
}
const projects = () => [0, 1, 2].map(fixture)

test('a numeric quote cannot enable the real route, even before the first trial', () => {
  const route = { provider: 'apimart', modelKey: defaultModel, protocol: 'gemini', via: 'fetch' }
  assert.throws(() => createShortFilmCap({ ...route, upperMicroUsd: 1 }), /unproven/)
})

test('one batch for the film, a separate continuation with the exact opening history', async () => {
  const result = await film.rehearseSeries('short-film', projects())
  assert.equal(result.medians.all.firstTextMs, 70)
  assert.equal(result.medians.all.requests, 5)
  assert.equal(result.medians.all.summaryRequests, 1)
  assert.equal(result.budget.reservedMicroUsd, 15)
  assert.deepEqual(result.samples.flatMap(s => s.posts.map(p => p.seq)), Array.from({ length: 15 }, (_, i) => i + 1))
  const mid = await film.rehearseSeries('mid-chat', projects())
  assert.equal(mid.medians.turns.length, 2)
  assert.equal(mid.medians.all.requests, 3)
  assert.deepEqual(mid.samples[0].posts.map(p => p.turn), [1, 2, 2])
  assert.equal(mid.budget.reservedMicroUsd, 9)
  assert.match(mid.historyDigest, /^[a-f0-9]{64}$/)
  assert.equal(compareShortFilmReports(result, mid).label, '不可比')
})

test('synthetic photo and control carry distinct evidence, no raw content or invented charge', async () => {
  const photo = await film.rehearseSeries('phone-photo')
  const control = await film.rehearseSeries('photo-control')
  assert.equal(photo.mode, 'rehearsal')
  assert.equal(photo.via, 'rehearsal-vendor')
  assert.equal(photo.budget.status, 'complete')
  assert.equal(photo.budget.billedUsd, null)
  assert.equal(photo.medians.all.billedUsd, null)
  assert.equal(photo.medians.turns.length, 2)
  assert.equal(photo.samples.length, 3)
  assert.equal(photo.samples[0].posts[0].openingImageBytes, 4_000_000)
  assert.ok(photo.samples[0].posts[0].requestBytes > 5_333_336)
  assert.ok(photo.samples.every(s => s.posts.at(-1).sameOpeningImage === true))
  assert.ok(control.samples.every(s => s.posts.every(p => p.imageBytes === 0)))
  assert.equal(compareShortFilmReports(photo, control).label, '不可比')
  assert.doesNotMatch(JSON.stringify(photo), /inlineData|浴室|requestBody|base64|PRIVATE|faster/)

  const other = structuredClone(photo)
  other.revision = 'b'.repeat(40)
  other.samples.forEach((s, i) => {
    s.session = digest('other-' + i)
    other.budget.trials[i].session = s.session
  })
  assert.equal(compareShortFilmReports(photo, other).label, '可比')
  for (const change of [
    r => { delete r.source }, r => { delete r.via }, r => { r.model = 'old' },
    r => { r.samples[0].via = 'fetch' }, r => { r.samples[1].posts[1].sameOpeningImage = false },
    r => { r.samples[0].posts[0].cacheRead = null }, r => { r.samples[2].posts[0].seq = 1 },
    r => { r.budget.trials[2].attempts.pop() }, r => { r.budget.status = 'stopped' },
    r => { r.medians.all.wallMs++ }, r => { delete r.samples[1].posts[0].endedMs },
    r => { delete r.medians }, r => { r.budget.totalCapMicroUsd++ }, r => { r.budget.trials.reverse() },
    r => { r.samples.pop() }, r => { r.samples[1].session = r.samples[0].session },
    r => { r.revision = photo.revision }, r => { r.samples[0].all.billedUsd = 0 },
  ]) {
    const copy = structuredClone(other)
    change(copy)
    assert.equal(compareShortFilmReports(photo, copy).label, '不可比', String(change))
  }
})

test('do not replace incomplete runs, relabel imports, or collapse incompatible starting histories', async () => {
  assert.equal(typeof film.rehearseSeries, 'function')
  for (const change of [
    rows => rows.pop(), rows => { delete rows[0].via }, rows => { rows[0].via = 'fetch' },
    rows => { rows[2].turns[2].requests[0].cacheReported = false },
    rows => { rows[0].turns[1].requests[0].body.contents.at(-2).parts[0].text = 'earlier failure' },
    rows => { rows[0].turns[1].timeline = rows[0].turns[0].timeline },
  ]) {
    const rows = projects()
    change(rows)
    await assert.rejects(film.rehearseSeries('mid-chat', rows))
  }
  await assert.rejects(film.rehearseSeries('fetch', projects()))
})
