import assert from 'node:assert/strict'
import test from 'node:test'
import { dryTrials, summarizeFilm } from './short-film.mjs'
import { meteredModel, firstDifference, probeDelays, probeInput } from './short-film-metrics.mjs'
import { captureFilm, joinReceipts, recordedBodies } from './short-film-capture.mjs'

test('one image, three distinct real clips, two separate edits and no raw text in the report', () => {
  const runs = dryTrials()
  const report = summarizeFilm(runs)
  assert.equal(report.mode, 'rehearsal')
  assert.equal(report.samples.length, 3)
  assert.equal(new Set(report.media).size, 4)
  assert.equal(report.model, meteredModel)
  assert.equal(report.medians.turns.length, 3)
  assert.equal(report.medians.edits.requests, 2)
  assert.equal(report.medians.all.requests, 3)
  assert.equal(report.medians.all.billedUsd, null)
  assert.ok(report.medians.all.usageUsd > 0)
  assert.ok(report.medians.all.cacheRead > 0)
  assert.ok(report.medians.all.waste.missedTokens > 0)
  assert.doesNotMatch(JSON.stringify(report), /base64|做一条|content|快了|faster/)
  assert.throws(() => summarizeFilm(runs.slice(0, 2)), /three/)
  assert.throws(() => summarizeFilm([runs[0], runs[0], runs[0]]), /duplicate/)
  for (const [change, reason] of [
    [run => { run.turns[1].timeline = run.turns[0].timeline }, /second shot/],
    [run => { run.turns[2].timeline = run.turns[1].timeline }, /title/],
    [run => { run.turns[1].timeline = run.turns[2].timeline }, /title/],
    [run => { run.turns[1].timeline.textClips.find(t => t.style === 'caption').endFrame++ }, /caption/],
    [run => { run.turns[0].requests[0].body.messages.unshift({ role: 'user', content: 'earlier failure' }) }, /history/],
    [run => { run.turns[0].firstVisibleAt = null }, /visible/],
    [run => { run.turns[1].requests[0].assistant.model = 'another-model' }, /model/],
    [run => { delete run.turns[1].requests[0].assistant.usage.cost.total }, /cost/],
    [run => { run.turns[2].requests[0].assistant.usage.cacheRead = -2 }, /usage/],
    [run => { run.media[1] = '0'.repeat(64) }, /media/],
  ]) {
    const other = structuredClone(runs)
    change(other[1])
    assert.throws(() => summarizeFilm(other), reason)
  }
  const start = runs[0].turns[0].sentAt
  for (const [i, offset] of [123, 40, 63].entries()) runs[i].turns[0].firstVisibleAt = runs[i].turns[0].sentAt + offset
  assert.equal(summarizeFilm(runs).medians.all.firstTextMs, 63)
  assert.equal(runs[0].turns[0].sentAt, start)
})

test('append is not a rewrite, compare system, tools and every old message in Unicode characters', () => {
  const a = { systemInstruction: { parts: [{ text: 'SETUP' }] }, tools: [{ name: 'read' }],
    contents: [{ role: 'user', parts: [{ text: '🌺产品图' }] }] }
  const b = structuredClone(a)
  b.contents.push({ role: 'model', parts: [{ text: 'done' }] })
  assert.equal(firstDifference(a, b), null)
  b.contents[0].parts[0].text = '🌺产物图'
  const delta = firstDifference(a, b)
  assert.equal(delta.field, 'contents[0].parts[0].text')
  assert.equal(delta.char, 2)
  assert.doesNotMatch(JSON.stringify(delta), /产|🌺/)
  b.tools[0].name = 'write'
  assert.equal(firstDifference(a, b).field, 'tools[0].name')
  b.systemInstruction.parts[0].text = 'changed'
  assert.equal(firstDifference(a, b).field, 'systemInstruction.parts[0].text')
  assert.ok(firstDifference(a, { ...a, contents: [] }))
})

test('ten sends, measured end-to-start gaps, no send on excess reservation and stop on bad usage', async () => {
  let now = 0
  const bodies = []
  const input = probeInput()
  const options = { ...input, rehearsal: true, now: () => now, sleep: async ms => { now += ms },
    send: async payload => {
      bodies.push(payload)
      now += 100
      return { prompt_tokens: 3000, completion_tokens: 1, prompt_cache_hit_tokens: bodies.length % 2 ? 0 : 2500 }
    } }
  await assert.rejects(probeDelays({ ...options, rehearsal: false }), /authorized/)
  assert.equal(bodies.length, 0)
  const result = await probeDelays(options)
  assert.deepEqual(result.pairs.map(row => row.gapMs), [0, 500, 1000, 2000, 5000])
  assert.equal(new Set(bodies).size, 1)
  assert.equal(bodies.length, 10)
  assert.equal(result.pairs[4].second.cacheRead, 2500)
  await assert.rejects(probeDelays({ ...options, body: { ...input.body, messages: [{ role: 'user', content: 'x'.repeat(500_000) }] } }), /cap_exceeded/)
  assert.equal(bodies.length, 10)
  await assert.rejects(probeDelays({ ...options, send: async () => { bodies.push('bad'); return {} } }), /usage/)
  assert.equal(bodies.length, 11)
})

test('native Gemini reports missing cache separately from zero, using identical requests', async () => {
  const seen = []
  const result = await probeDelays({ ...probeInput(meteredModel, 'gemini'), rehearsal: true,
    now: () => 0, sleep: async () => {}, send: async wire => {
      seen.push(wire)
      return { promptTokenCount: 2000, candidatesTokenCount: 1, ...(seen.length % 2 ? {} : { cachedContentTokenCount: 0 }) }
    } })
  assert.equal(result.pairs[0].first.cacheRead, null)
  assert.equal(result.pairs[0].second.cacheRead, 0)
  assert.equal(new Set(seen).size, 1)
})

test('an export is required, and truncated logs or unpaired responses cannot stand in for full receipts', () => {
  assert.throws(() => captureFilm({}), /authorized/)
  const request = { kind: 'allowed-request', url: 'https://example.invalid/v1/chat/completions', method: 'POST',
    body: { text: '{"messages":[]}', truncated: false } }
  const entries = [{ type: 'compaction' }, { type: 'message', message: { role: 'assistant' } }]
  const bodies = recordedBodies([request])
  assert.equal(joinReceipts(entries, bodies)[0].afterCompaction, true)
  assert.throws(() => joinReceipts(entries, bodies.concat(bodies)), /count/)
  assert.throws(() => joinReceipts(entries, []), /truncated/)
  request.body.truncated = true
  assert.throws(() => recordedBodies([request]), /truncated/)
})
