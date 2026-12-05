import assert from 'node:assert/strict'
import http from 'node:http'
import { test } from 'node:test'
import { capRequestBody, startResponsesObserver, summarizeRequest, terminalOf } from './_responsesObserver.mjs'

const frame = (type, payload) => `event: ${type}\ndata: ${JSON.stringify({ type, ...payload })}\n\n`

test('terminalOf reads model, reasoning echo, usage and output types from the terminal frame only', () => {
  const sse = frame('response.created', { response: { model: 'early', usage: null } })
    + frame('response.output_text.delta', { delta: 'hi' })
    + frame('response.completed', { response: { status: 'completed', model: 'gpt-6.1-sol-2026', reasoning: { effort: 'high', summary: 'auto' },
      usage: { output_tokens: 300, output_tokens_details: { reasoning_tokens: 256 } },
      output: [{ type: 'reasoning', encrypted_content: 'abc', summary: [{ type: 'summary_text', text: 'plan' }] }, { type: 'message' }] } })
  const terminal = terminalOf(sse)
  assert.equal(terminal.model, 'gpt-6.1-sol-2026')
  assert.deepEqual(terminal.reasoning, { effort: 'high', summary: 'auto' })
  assert.equal(terminal.usage.output_tokens_details.reasoning_tokens, 256)
  assert.deepEqual(terminal.outputTypes, ['reasoning', 'message'])
  assert.deepEqual(terminal.reasoningItems, [{ encrypted: 3, summaryChars: 4 }])
})

test('terminalOf returns null when the stream never reached a terminal frame', () => {
  assert.equal(terminalOf(frame('response.created', { response: {} })), null)
})

test('summarizeRequest keeps the small top-level fields and drops the prompt text', () => {
  const { parsed, summary } = summarizeRequest(JSON.stringify({ model: 'gpt-6.1-sol', input: [{ role: 'user', content: 'secret script text' }, { type: 'reasoning' }],
    tools: [{}, {}], reasoning: { effort: 'high', summary: 'auto' }, include: ['reasoning.encrypted_content'] }))
  assert.equal(parsed.model, 'gpt-6.1-sol')
  assert.deepEqual(summary.reasoning, { effort: 'high', summary: 'auto' })
  assert.deepEqual(summary.inputTypes, ['message:user', 'reasoning'])
  assert.equal(summary.tools, 2)
  assert.ok(!JSON.stringify(summary).includes('secret script text'))
})

test('capRequestBody only fills a missing max_output_tokens and leaves reasoning untouched', () => {
  const sent = { model: 'm', reasoning: { effort: 'high', summary: 'auto' }, include: ['reasoning.encrypted_content'] }
  const raw = Buffer.from(JSON.stringify(sent))
  assert.deepEqual(capRequestBody(raw, null, sent), { body: raw, capped: null })
  const capped = capRequestBody(raw, 16000, sent)
  assert.equal(capped.capped, 16000)
  assert.deepEqual(JSON.parse(capped.body.toString('utf8')), { ...sent, max_output_tokens: 16000 })
  const own = { ...sent, max_output_tokens: 900 }
  assert.equal(capRequestBody(Buffer.from(JSON.stringify(own)), 16000, own).capped, null)
})

test('the observer forwards headers upstream but never records them, and streams the body back unchanged', async () => {
  let seenAuth = null
  const sse = frame('response.completed', { response: { status: 'completed', model: 'm', usage: { output_tokens: 1, output_tokens_details: { reasoning_tokens: 0 } }, output: [] } })
  const upstream = http.createServer((req, res) => {
    seenAuth = req.headers.authorization
    req.resume()
    req.on('end', () => { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.end(sse) })
  })
  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve))
  const observer = await startResponsesObserver({ target: `http://127.0.0.1:${upstream.address().port}`, brainPath: /\/responses$/ })
  try {
    const reply = await fetch(`${observer.origin}/v1/responses`, { method: 'POST', headers: { authorization: 'Bearer sk-test-not-a-secret', 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'm', input: [], reasoning: { effort: 'high' } }) })
    assert.equal(await reply.text(), sse)
    assert.equal(seenAuth, 'Bearer sk-test-not-a-secret')
    const report = observer.report()
    assert.equal(report.length, 1)
    assert.deepEqual(report[0].request.reasoning, { effort: 'high' })
    assert.equal(report[0].terminal.usage.output_tokens_details.reasoning_tokens, 0)
    assert.ok(!JSON.stringify(report).includes('sk-test-not-a-secret'))
  } finally {
    await observer.close()
    await new Promise((resolve) => upstream.close(resolve))
  }
})
